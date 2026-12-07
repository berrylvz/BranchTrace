use super::backup::{
    create_sqlite_backup, export_json_backup, get_storage_info, import_json_backup,
};
use super::demo::{create_demo_database_file, populate_demo_data};
use super::plans::{
    add_projects_to_plan_on, carry_over_daily_plan_on, get_daily_plan_on,
    remove_project_from_plan_on, reorder_daily_plan_on,
};
use super::projects::{
    archive_expired_completed_projects_on, archive_project, create_project, get_project_detail,
    get_project_progress_month, get_project_tree, get_project_tree_on, move_project,
    preview_auto_archive_completed_on, rename_project, reorder_project_siblings, restore_project,
    set_all_projects_expanded, set_project_expanded, set_project_progress, set_project_progress_on,
    set_project_terminal, set_project_terminal_on, unarchive_project, update_project_terminal_date,
    update_project_terminal_date_on,
};
use super::reminders::{
    complete_reminder, complete_reminder_on, create_reminder, create_reminder_on,
    reorder_reminders, update_reminder_completed_date,
};
use super::repo::{project_record_by_id, tree_order};
use super::schema::{initialize_connection, initialize_in_memory};
use super::settings::{get_app_settings, reset_app_settings, set_theme_mode, update_app_settings};
use super::support::{
    app_today, clock_context, clock_context_for, clock_context_for_at, date_string,
    format_backup_stamp_in_tz, format_offset_label, local_today, now_utc, parse_date,
    today_in_time_zone_at, validate_time_zone, SYSTEM_TIME_ZONE,
};
use super::trash::{
    empty_trash, hard_delete_project_tx, list_trash, permanently_delete_trash_entry,
    preview_expired_trash_at, preview_project_trash, purge_expired_trash_at, restore_trash_entry,
    trash_project, trash_reminder,
};
use super::views::{
    apply_short_ids, get_daily_range_on, get_daily_week, get_daily_week_on, get_month_calendar,
    get_month_calendar_on,
};
use super::worker::DbHandle;
use crate::models::{
    AccentColor, ApiError, AppSettings, AppSettingsPatch, CalendarDisplayMode, DateFormat,
    DefaultProjectFilter, DisplayDensity, ErrorCode, FontScale, ItemStatus, ProjectDailyItem,
    ProjectRecord, RangeBreakdownMode, RangePreset, ReducedMotion, StartupView, TerminalStatus,
    ThemeMode, WeekStartDay,
};
use chrono::{Datelike, Duration, NaiveDate, Utc};
use rusqlite::{params, Connection};
use uuid::Uuid;

#[test]
fn parse_date_requires_real_iso_calendar_date() {
    assert!(parse_date("2026-02-28").is_ok());
    assert!(parse_date("2026-02-30").is_err());
    assert!(parse_date("+262142-12-31").is_err());
    assert!(parse_date("2026-2-3").is_err());
}

#[test]
fn project_tree_is_depth_first_and_sort_stable() {
    let root = ProjectRecord {
        id: "root".into(),
        parent_id: None,
        title: "Root".into(),
        status: ItemStatus::Active,
        completed_date: None,
        canceled_date: None,
        archived_at: None,
        archive_exempt: false,
        sort_order: 1024,
        version: 0,
        is_expanded: true,
    };
    let child = ProjectRecord {
        id: "child".into(),
        parent_id: Some("root".into()),
        title: "Child".into(),
        status: ItemStatus::Active,
        completed_date: None,
        canceled_date: None,
        archived_at: None,
        archive_exempt: false,
        sort_order: 1024,
        version: 0,
        is_expanded: true,
    };
    let sibling = ProjectRecord {
        id: "sibling".into(),
        parent_id: None,
        title: "Sibling".into(),
        status: ItemStatus::Active,
        completed_date: None,
        canceled_date: None,
        archived_at: None,
        archive_exempt: false,
        sort_order: 2048,
        version: 0,
        is_expanded: true,
    };
    let ordered = tree_order(&[sibling, child, root]);
    assert_eq!(
        ordered
            .iter()
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>(),
        vec!["root", "child", "sibling"]
    );
}

#[test]
fn duplicate_daily_items_receive_unique_prefixes() {
    let make = |id: &str| ProjectDailyItem {
        project_id: id.into(),
        title: "同名".into(),
        parent_path: vec!["父".into()],
        short_id: None,
        status: ItemStatus::Active,
        progressed_same_day: None,
    };
    let mut completed = vec![make("abcdef01-0000")];
    let mut progressed = vec![make("abcdef02-0000")];
    let mut planned = vec![];
    apply_short_ids(&mut completed, &mut progressed, &mut planned);
    assert_ne!(completed[0].short_id, progressed[0].short_id);
    assert_eq!(completed[0].short_id.as_deref(), Some("abcdef01"));
    assert_eq!(progressed[0].short_id.as_deref(), Some("abcdef02"));
}

#[test]
fn project_and_daily_operations_round_trip() {
    let mut connection = test_connection();
    let root_id = create_project(&mut connection, "目标", None).unwrap().id;
    let today = date_string(local_today());
    let progressed =
        set_project_progress(&mut connection, &root_id, Some(today.clone()), true, 0).unwrap();
    let completed = set_project_terminal(
        &mut connection,
        &root_id,
        progressed.version,
        TerminalStatus::Completed,
    )
    .unwrap();
    assert_eq!(completed.status, ItemStatus::Completed);
    let restored = restore_project(&mut connection, &root_id, completed.version).unwrap();
    assert_eq!(restored.status, ItemStatus::Active);

    let reminder_id = create_reminder(&mut connection, "回顾", &today).unwrap().id;
    let week = clock_context();
    let daily = get_daily_week(&connection, &week.week_start).unwrap();
    assert_eq!(daily.days.len(), 7);
    let done = complete_reminder(&mut connection, &reminder_id, 0).unwrap();
    assert_eq!(done.status, ItemStatus::Completed);
}

#[test]
fn trash_restore_and_permanent_delete_round_trip() {
    let mut connection = test_connection();
    let root_id = create_project(&mut connection, "父", None).unwrap().id;
    let child_id = create_project(&mut connection, "子", Some(root_id.clone()))
        .unwrap()
        .id;
    assert!(!child_id.is_empty());
    let entry_id = trash_project(&mut connection, &root_id).unwrap().id;
    assert!(get_project_tree(&connection).unwrap().is_empty());
    let restored = restore_trash_entry(&mut connection, &entry_id).unwrap();
    assert_eq!(restored.restored_count, 2);

    let entry_id = trash_project(&mut connection, &root_id).unwrap().id;
    let deleted = permanently_delete_trash_entry(&mut connection, &entry_id).unwrap();
    assert_eq!(deleted.deleted_project_count, 2);
    assert!(get_project_tree(&connection).unwrap().is_empty());
}

#[test]
fn bulk_expansion_updates_hidden_and_terminal_projects_without_business_changes() {
    let mut connection = test_connection();
    let root = expansion_test_project(&mut connection, "父", None);
    let child = expansion_test_project(&mut connection, "子", Some(&root));
    expansion_test_project(&mut connection, "孙", Some(&child));
    let completed = expansion_test_project(&mut connection, "完成", None);
    let canceled = expansion_test_project(&mut connection, "取消", None);
    set_project_terminal(&mut connection, &completed, 0, TerminalStatus::Completed).unwrap();
    set_project_terminal(&mut connection, &canceled, 0, TerminalStatus::Canceled).unwrap();
    set_project_progress(&mut connection, &root, None, true, 0).unwrap();
    let trashed = expansion_test_project(&mut connection, "回收站父", None);
    let trashed_child = expansion_test_project(&mut connection, "回收站子", Some(&trashed));
    trash_project(&mut connection, &trashed).unwrap();

    let original = expansion_test_snapshot(&connection);
    let mut collapsed = original.clone();
    for project in collapsed.as_array_mut().unwrap() {
        project["isExpanded"] = serde_json::json!(false);
    }
    let projects = set_all_projects_expanded(&mut connection, false).unwrap();
    assert_eq!(serde_json::to_value(projects).unwrap(), collapsed);
    for id in [&trashed, &trashed_child] {
        assert!(
            project_record_by_id(&connection, id, true)
                .unwrap()
                .unwrap()
                .is_expanded
        );
    }

    set_project_expanded(&mut connection, &root, true).unwrap();
    assert!(
        !project_record_by_id(&connection, &child, false)
            .unwrap()
            .unwrap()
            .is_expanded
    );
    set_all_projects_expanded(&mut connection, false).unwrap();
    set_all_projects_expanded(&mut connection, false).unwrap();
    assert_eq!(expansion_test_snapshot(&connection), collapsed);
    set_all_projects_expanded(&mut connection, true).unwrap();
    set_all_projects_expanded(&mut connection, true).unwrap();
    assert_eq!(expansion_test_snapshot(&connection), original);
}

#[test]
fn bulk_expansion_creates_missing_ui_states_and_accepts_empty_trees() {
    let mut connection = test_connection();
    assert!(set_all_projects_expanded(&mut connection, false)
        .unwrap()
        .is_empty());
    let root = expansion_test_project(&mut connection, "父", None);
    let child = expansion_test_project(&mut connection, "子", Some(&root));
    connection
        .execute(
            "DELETE FROM project_ui_states WHERE project_id=?1",
            params![root],
        )
        .unwrap();
    set_project_expanded(&mut connection, &child, false).unwrap();
    set_all_projects_expanded(&mut connection, false).unwrap();
    assert!(expansion_test_snapshot(&connection)
        .as_array()
        .unwrap()
        .iter()
        .all(|project| project["isExpanded"] == false));
    assert_eq!(
        connection
            .query_row("SELECT COUNT(*) FROM project_ui_states", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        2
    );
    set_all_projects_expanded(&mut connection, true).unwrap();
    assert!(expansion_test_snapshot(&connection)
        .as_array()
        .unwrap()
        .iter()
        .all(|project| project["isExpanded"] == true));
}

#[test]
fn bulk_expansion_rolls_back_earlier_rows_when_a_later_write_fails() {
    let mut connection = test_connection();
    let root = expansion_test_project(&mut connection, "父", None);
    expansion_test_project(&mut connection, "子", Some(&root));
    let original = expansion_test_snapshot(&connection);
    // FAIL retains earlier statement writes; the surrounding transaction must undo them.
    connection
        .execute_batch(
            "CREATE TEMP TRIGGER fail_bulk_expansion BEFORE INSERT ON project_ui_states
             WHEN NEW.is_expanded=0 AND EXISTS(SELECT 1 FROM project_ui_states WHERE is_expanded=0)
             BEGIN SELECT RAISE(FAIL, 'injected expansion failure'); END;",
        )
        .unwrap();
    let error = set_all_projects_expanded(&mut connection, false).unwrap_err();
    assert_eq!(error.code, ErrorCode::DbError);
    assert_eq!(expansion_test_snapshot(&connection), original);
    connection
        .execute_batch("DROP TRIGGER fail_bulk_expansion;")
        .unwrap();
    set_all_projects_expanded(&mut connection, false).unwrap();
    assert!(expansion_test_snapshot(&connection)
        .as_array()
        .unwrap()
        .iter()
        .all(|project| project["isExpanded"] == false));
}

#[test]
fn bulk_expansion_persists_when_the_database_is_reopened() {
    let path =
        std::env::temp_dir().join(format!("branchtrace-expansion-{}.sqlite3", Uuid::new_v4()));
    {
        let mut connection = initialize_connection(&path).unwrap();
        let root = expansion_test_project(&mut connection, "父", None);
        expansion_test_project(&mut connection, "子", Some(&root));
        set_all_projects_expanded(&mut connection, false).unwrap();
    }
    {
        let mut connection = initialize_connection(&path).unwrap();
        assert!(expansion_test_snapshot(&connection)
            .as_array()
            .unwrap()
            .iter()
            .all(|project| project["isExpanded"] == false));
        set_all_projects_expanded(&mut connection, true).unwrap();
    }
    {
        let connection = initialize_connection(&path).unwrap();
        assert!(expansion_test_snapshot(&connection)
            .as_array()
            .unwrap()
            .iter()
            .all(|project| project["isExpanded"] == true));
    }
    std::fs::remove_file(path).unwrap();
}

fn expansion_test_project(
    connection: &mut Connection,
    title: &str,
    parent_id: Option<&str>,
) -> String {
    create_project(connection, title, parent_id.map(str::to_string))
        .unwrap()
        .id
}

fn expansion_test_snapshot(connection: &Connection) -> serde_json::Value {
    serde_json::to_value(get_project_tree(connection).unwrap()).unwrap()
}

#[test]
fn deep_project_tree_can_be_deleted_leaf_first() {
    let mut connection = test_connection();
    let depth = 1100;
    let mut parent: Option<String> = None;
    for index in 0..depth {
        let id = format!("deep-{index}");
        connection.execute("INSERT INTO projects(id,parent_id,title,status,sort_order,version,created_at,updated_at) VALUES(?1,?2,?3,'active',?4,0,?5,?5)", params![id, parent, id, index as i64, "2026-01-01T00:00:00Z"]).unwrap();
        parent = Some(id);
    }
    let tx = connection.transaction().unwrap();
    let count = hard_delete_project_tx(&tx, "deep-0").unwrap();
    tx.commit().unwrap();
    assert_eq!(count, depth as i64);
    assert_eq!(
        connection
            .query_row("SELECT COUNT(*) FROM projects", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn tree_order_handles_deep_trees_and_cycles_iteratively() {
    let depth = 10_000usize;
    let mut records = Vec::with_capacity(depth + 2);
    for index in 0..depth {
        records.push(ProjectRecord {
            id: format!("node-{index}"),
            parent_id: if index == 0 {
                None
            } else {
                Some(format!("node-{}", index - 1))
            },
            title: format!("Node {index}"),
            status: ItemStatus::Active,
            completed_date: None,
            canceled_date: None,
            archived_at: None,
            archive_exempt: false,
            sort_order: 1024,
            version: 0,
            is_expanded: true,
        });
    }
    records.push(ProjectRecord {
        id: "cycle-a".into(),
        parent_id: Some("cycle-b".into()),
        title: "Cycle A".into(),
        status: ItemStatus::Active,
        completed_date: None,
        canceled_date: None,
        archived_at: None,
        archive_exempt: false,
        sort_order: 1024,
        version: 0,
        is_expanded: true,
    });
    records.push(ProjectRecord {
        id: "cycle-b".into(),
        parent_id: Some("cycle-a".into()),
        title: "Cycle B".into(),
        status: ItemStatus::Active,
        completed_date: None,
        canceled_date: None,
        archived_at: None,
        archive_exempt: false,
        sort_order: 1024,
        version: 0,
        is_expanded: true,
    });
    let ordered = tree_order(&records);
    assert_eq!(ordered.len(), depth + 2);
    assert_eq!(ordered[0].id, "node-0");
    assert_eq!(ordered[depth - 1].id, format!("node-{}", depth - 1));
}

#[test]
fn db_handle_shutdown_drains_queued_writes_and_rejects_after_close() {
    let path =
        std::env::temp_dir().join(format!("branchtrace-shutdown-{}.sqlite3", Uuid::new_v4()));
    let handle = DbHandle::start(path.clone()).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let created_id = runtime.block_on(async {
        handle
            .call(|conn| create_project(conn, "关闭前写入", None))
            .await
            .unwrap()
            .id
    });
    handle.shutdown();
    handle.shutdown();

    let after_close = runtime.block_on(handle.call(|conn| get_project_tree(conn)));
    assert!(after_close.is_err());

    let connection = initialize_connection(&path).unwrap();
    assert!(project_record_by_id(&connection, &created_id, false)
        .unwrap()
        .is_some());
    drop(connection);
    let _ = std::fs::remove_file(&path);
}

#[test]
fn db_handle_start_preserves_original_error_code_on_init_failure() {
    let future_path =
        std::env::temp_dir().join(format!("branchtrace-future-{}.sqlite3", Uuid::new_v4()));
    {
        let connection = Connection::open(&future_path).unwrap();
        connection
            .execute_batch("PRAGMA user_version = 99;")
            .unwrap();
    }
    let error = match DbHandle::start(future_path.clone()) {
        Ok(_) => panic!("expected migration error"),
        Err(error) => error,
    };
    assert_eq!(error.code, ErrorCode::MigrationError);
    let _ = std::fs::remove_file(&future_path);

    let dir_path = std::env::temp_dir().join(format!("branchtrace-dir-{}", Uuid::new_v4()));
    std::fs::create_dir(&dir_path).unwrap();
    let open_error = match DbHandle::start(dir_path.clone()) {
        Ok(_) => panic!("expected db open error when path is a directory"),
        Err(error) => error,
    };
    assert_eq!(open_error.code, ErrorCode::DbError);
    let _ = std::fs::remove_dir(&dir_path);
}

#[test]
fn nested_trash_batches_preserve_child_batch_on_parent_restore_and_clean_on_hard_delete() {
    let mut connection = test_connection();
    let parent_id = expansion_test_project(&mut connection, "父项目", None);
    let child_id = expansion_test_project(&mut connection, "子项目", Some(&parent_id));

    let child_entry = trash_project(&mut connection, &child_id).unwrap();
    assert_eq!(child_entry.affected_count_at_delete, 1);

    let preview = preview_project_trash(&connection, &parent_id).unwrap();
    assert_eq!(preview.active_node_count, 1);

    let parent_entry = trash_project(&mut connection, &parent_id).unwrap();
    assert_eq!(parent_entry.affected_count_at_delete, 1);
    assert_eq!(parent_entry.current_descendant_count, Some(2));

    let child_restore_err = restore_trash_entry(&mut connection, &child_entry.id).unwrap_err();
    assert_eq!(child_restore_err.code, ErrorCode::ParentInTrash);

    let restored = restore_trash_entry(&mut connection, &parent_entry.id).unwrap();
    assert_eq!(restored.restored_count, 1);
    let projects = get_project_tree(&connection).unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].id, parent_id);

    let parent_entry_2 = trash_project(&mut connection, &parent_id).unwrap();
    let deleted = permanently_delete_trash_entry(&mut connection, &parent_entry_2.id).unwrap();
    assert_eq!(deleted.deleted_project_count, 2);
    assert!(list_trash(&connection, "project").unwrap().is_empty());
    let fk_violations: i64 = connection
        .prepare("PRAGMA foreign_key_check")
        .unwrap()
        .query_map([], |_| Ok(1))
        .unwrap()
        .count() as i64;
    assert_eq!(fk_violations, 0);
}

#[test]
fn version_conflict_blocks_stale_undo_after_newer_edit() {
    let mut connection = test_connection();
    let project_id = expansion_test_project(&mut connection, "可撤销项目", None);
    let completed =
        set_project_terminal(&mut connection, &project_id, 0, TerminalStatus::Completed).unwrap();
    rename_project(
        &mut connection,
        &project_id,
        "改名后项目",
        completed.version,
    )
    .unwrap();
    let error = restore_project(&mut connection, &project_id, completed.version).unwrap_err();
    assert_eq!(error.code, ErrorCode::VersionConflict);
}

#[test]
fn update_reminder_completed_date_preserves_completed_action_at() {
    let mut connection = test_connection();
    let today = local_today();
    let today_str = date_string(today);
    let yesterday_str = date_string(today - Duration::days(1));
    let reminder = create_reminder(&mut connection, "提醒事项", &today_str).unwrap();
    let completed = complete_reminder(&mut connection, &reminder.id, reminder.version).unwrap();
    let original_action_at = completed.completed_action_at.clone();
    assert!(original_action_at.is_some());

    let updated = update_reminder_completed_date(
        &mut connection,
        &completed.id,
        &yesterday_str,
        completed.version,
    )
    .unwrap();
    assert_eq!(
        updated.completed_date.as_deref(),
        Some(yesterday_str.as_str())
    );
    assert_eq!(updated.completed_action_at, original_action_at);
}

#[test]
fn month_calendar_builds_full_week_grid_and_aggregates_projects_and_reminders() {
    let mut connection = test_connection();
    let today = local_today();
    let today_str = date_string(today);
    let month_key = today_str[..7].to_string();
    let yesterday_str = date_string(today - Duration::days(1));
    let tomorrow_str = date_string(today + Duration::days(1));
    let overdue_past_str = date_string(today - Duration::days(45));

    let parent_project = expansion_test_project(&mut connection, "Parent", None);
    let completed_and_progressed =
        expansion_test_project(&mut connection, "Alpha", Some(parent_project.as_str()));
    let duplicate_done = expansion_test_project(&mut connection, "Duplicate", None);
    let duplicate_progressed = expansion_test_project(&mut connection, "Duplicate", None);
    let progressed_only = expansion_test_project(&mut connection, "Beta", None);
    set_project_progress(
        &mut connection,
        &completed_and_progressed,
        Some(today_str.clone()),
        true,
        0,
    )
    .unwrap();
    set_project_terminal(
        &mut connection,
        &completed_and_progressed,
        1,
        TerminalStatus::Completed,
    )
    .unwrap();
    set_project_terminal(
        &mut connection,
        &duplicate_done,
        0,
        TerminalStatus::Completed,
    )
    .unwrap();
    set_project_progress(
        &mut connection,
        &duplicate_progressed,
        Some(today_str.clone()),
        true,
        0,
    )
    .unwrap();
    set_project_progress(
        &mut connection,
        &progressed_only,
        Some(today_str.clone()),
        true,
        0,
    )
    .unwrap();

    let today_reminder = create_reminder(&mut connection, "Today task", &today_str).unwrap();
    let tomorrow_reminder = create_reminder(&mut connection, "Early done", &tomorrow_str).unwrap();
    complete_reminder(
        &mut connection,
        &tomorrow_reminder.id,
        tomorrow_reminder.version,
    )
    .unwrap();

    connection
        .execute(
            "INSERT INTO reminders(id,title,scheduled_date,status,sort_order,version,created_at,updated_at) VALUES(?1,?2,?3,'active',1024,0,?4,?4)",
            params!["overdue-1", "Past due", overdue_past_str, now_utc()],
        )
        .unwrap();
    connection
        .execute(
            "INSERT INTO reminders(id,title,scheduled_date,status,sort_order,version,created_at,updated_at) VALUES(?1,?2,?3,'active',1024,0,?4,?4)",
            params!["overdue-2", "Yesterday due", yesterday_str, now_utc()],
        )
        .unwrap();

    let calendar = get_month_calendar(&connection, &month_key).unwrap();

    assert_eq!(calendar.month, month_key);
    assert_eq!(calendar.today, today_str);
    assert_eq!(calendar.days.len() % 7, 0);
    assert!(calendar.days.len() >= 28 && calendar.days.len() <= 42);
    assert_eq!(
        parse_date(&calendar.grid_start)
            .unwrap()
            .weekday()
            .number_from_monday(),
        1
    );
    assert_eq!(
        parse_date(&calendar.grid_end)
            .unwrap()
            .weekday()
            .number_from_monday(),
        7
    );

    let today_cell = calendar
        .days
        .iter()
        .find(|day| day.date == today_str)
        .expect("today must be in current month grid");
    assert!(today_cell.in_current_month);
    assert_eq!(today_cell.completed_project_count, 2);
    assert_eq!(today_cell.progressed_project_count, 2);
    assert_eq!(today_cell.completed_projects.len(), 2);
    assert_eq!(today_cell.progressed_projects.len(), 2);
    assert_eq!(today_cell.completed_projects[0].title, "Alpha");
    assert_eq!(
        today_cell.completed_projects[0].parent_path,
        vec!["Parent".to_string()]
    );
    assert_eq!(
        today_cell.completed_projects[0].progressed_same_day,
        Some(true)
    );
    assert_eq!(today_cell.completed_projects[1].title, "Duplicate");
    assert_eq!(
        today_cell.completed_projects[1].progressed_same_day,
        Some(false)
    );
    assert_eq!(today_cell.progressed_projects[0].title, "Beta");
    assert_eq!(today_cell.progressed_projects[1].title, "Duplicate");
    assert!(today_cell.completed_projects[1].short_id.is_some());
    assert!(today_cell.progressed_projects[1].short_id.is_some());
    assert_ne!(
        today_cell.completed_projects[1].short_id,
        today_cell.progressed_projects[1].short_id
    );
    assert_eq!(today_cell.planned_reminders.len(), 1);
    assert_eq!(
        today_cell.planned_reminders[0].reminder.id,
        today_reminder.id
    );
    assert_eq!(today_cell.cross_day_completed_reminders.len(), 1);
    assert_eq!(
        today_cell.cross_day_completed_reminders[0].reminder.id,
        tomorrow_reminder.id
    );

    assert_eq!(calendar.overdue_reminders.len(), 2);
    assert_eq!(calendar.overdue_reminders[0].reminder.id, "overdue-1");
    assert_eq!(calendar.overdue_reminders[1].reminder.id, "overdue-2");

    // Verify December-to-January cross-year month boundary and invalid input rejection.
    let dec = get_month_calendar(&connection, "2026-12").unwrap();
    assert_eq!(dec.grid_start, "2026-11-30");
    assert_eq!(dec.grid_end, "2027-01-03");
    assert_eq!(dec.days.len(), 35);
    assert!(!dec.days[0].in_current_month);
    assert!(dec.days[1].in_current_month);
    assert!(!dec.days[34].in_current_month);

    assert_eq!(
        get_month_calendar(&connection, "2026-13").unwrap_err().code,
        ErrorCode::InvalidDate
    );
}

#[test]
fn reorder_projects_and_reminders_validate_membership_and_persist_order() {
    let mut connection = test_connection();
    let first = expansion_test_project(&mut connection, "First", None);
    let second = expansion_test_project(&mut connection, "Second", None);

    let err = reorder_project_siblings(&mut connection, None, vec![first.clone()]).unwrap_err();
    assert_eq!(err.code, ErrorCode::ReorderMembershipMismatch);

    let items =
        reorder_project_siblings(&mut connection, None, vec![second.clone(), first.clone()])
            .unwrap();
    assert_eq!(
        items.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
        vec![second.as_str(), first.as_str()]
    );

    let today_str = date_string(local_today());
    let r1 = create_reminder(&mut connection, "R1", &today_str)
        .unwrap()
        .id;
    let r2 = create_reminder(&mut connection, "R2", &today_str)
        .unwrap()
        .id;
    let err =
        reorder_reminders(&mut connection, &today_str, vec![r1.clone(), r1.clone()]).unwrap_err();
    assert_eq!(err.code, ErrorCode::ReorderMembershipMismatch);

    let items =
        reorder_reminders(&mut connection, &today_str, vec![r2.clone(), r1.clone()]).unwrap();
    assert_eq!(
        items.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        vec![r2.as_str(), r1.as_str()]
    );
}

#[test]
fn terminal_date_update_rejects_dates_before_latest_progress() {
    let mut connection = test_connection();
    let today = local_today();
    let today_str = date_string(today);
    let yesterday_str = date_string(today - Duration::days(1));

    let project_id = expansion_test_project(&mut connection, "Progress guarded", None);
    set_project_progress(&mut connection, &project_id, Some(today_str), true, 0).unwrap();
    let completed =
        set_project_terminal(&mut connection, &project_id, 1, TerminalStatus::Completed).unwrap();

    let err = update_project_terminal_date(
        &mut connection,
        &project_id,
        &yesterday_str,
        completed.version,
    )
    .unwrap_err();
    assert_eq!(err.code, ErrorCode::TerminalDateBeforeProgress);
}

#[test]
fn empty_trash_and_theme_settings_round_trip_and_reject_invalid_inputs() {
    let mut connection = test_connection();
    let today_str = date_string(local_today());
    let p_id = expansion_test_project(&mut connection, "Trash me", None);
    let r_id = create_reminder(&mut connection, "Trash reminder", &today_str)
        .unwrap()
        .id;
    trash_project(&mut connection, &p_id).unwrap();
    trash_reminder(&mut connection, &r_id).unwrap();

    assert_eq!(
        list_trash(&connection, "unknown").unwrap_err().code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        empty_trash(&mut connection, "unknown").unwrap_err().code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        set_theme_mode(&mut connection, "sepia").unwrap_err().code,
        ErrorCode::InvalidInput
    );

    let deleted_projects = empty_trash(&mut connection, "project").unwrap();
    assert_eq!(deleted_projects.deleted_project_count, 1);
    assert_eq!(deleted_projects.deleted_reminder_count, 0);

    let deleted_reminders = empty_trash(&mut connection, "reminder").unwrap();
    assert_eq!(deleted_reminders.deleted_project_count, 0);
    assert_eq!(deleted_reminders.deleted_reminder_count, 1);

    assert_eq!(
        get_app_settings(&connection).unwrap().theme_mode,
        ThemeMode::System
    );
    assert_eq!(
        set_theme_mode(&mut connection, "dark").unwrap().theme_mode,
        ThemeMode::Dark
    );
    assert_eq!(
        get_app_settings(&connection).unwrap().theme_mode,
        ThemeMode::Dark
    );

    let serialized = serde_json::to_value(ApiError::new(ErrorCode::InvalidInput, "bad")).unwrap();
    assert_eq!(serialized["code"], "INVALID_INPUT");
}

#[test]
fn midnight_rollover_updates_progressed_today_overdue_and_date_guards_consistently() {
    let mut connection = test_connection();
    let dec_31 = NaiveDate::from_ymd_opt(2026, 12, 31).unwrap();
    let jan_01 = NaiveDate::from_ymd_opt(2027, 1, 1).unwrap();

    let project = create_project(&mut connection, "Year-end goal", None).unwrap();
    let progressed = set_project_progress_on(
        &mut connection,
        &project.id,
        None,
        true,
        project.version,
        dec_31,
    )
    .unwrap();
    assert!(progressed.progressed_today);

    // Future date rejected before midnight.
    let future_err = set_project_progress_on(
        &mut connection,
        &project.id,
        Some("2027-01-01".to_string()),
        true,
        progressed.version,
        dec_31,
    )
    .unwrap_err();
    assert_eq!(future_err.code, ErrorCode::FutureDateForbidden);

    let reminder =
        create_reminder_on(&mut connection, "Close books", "2026-12-31", dec_31).unwrap();

    // Before midnight: progressedToday is true, reminder is planned (not overdue).
    let tree_before = get_project_tree_on(&connection, dec_31).unwrap();
    assert!(tree_before[0].progressed_today);
    let week_before = get_daily_week_on(&connection, "2026-12-28", dec_31).unwrap();
    let dec_31_col = week_before
        .days
        .iter()
        .find(|d| d.date == "2026-12-31")
        .unwrap();
    assert_eq!(dec_31_col.planned_reminders.len(), 1);
    assert!(dec_31_col.overdue_reminders.is_empty());
    let dec_cal = get_month_calendar_on(&connection, "2026-12", dec_31).unwrap();
    assert!(dec_cal.overdue_reminders.is_empty());

    // After midnight on 2027-01-01: progressedToday flips false, reminder becomes overdue.
    let tree_after = get_project_tree_on(&connection, jan_01).unwrap();
    assert!(!tree_after[0].progressed_today);
    assert_eq!(tree_after[0].progress_count, 1);

    let past_err =
        create_reminder_on(&mut connection, "Too late", "2026-12-31", jan_01).unwrap_err();
    assert_eq!(past_err.code, ErrorCode::ScheduleInPast);

    let week_after = get_daily_week_on(&connection, "2026-12-28", jan_01).unwrap();
    let jan_01_col = week_after
        .days
        .iter()
        .find(|d| d.date == "2027-01-01")
        .unwrap();
    assert_eq!(jan_01_col.overdue_reminders.len(), 1);
    assert_eq!(jan_01_col.overdue_reminders[0].reminder.id, reminder.id);

    let jan_cal = get_month_calendar_on(&connection, "2027-01", jan_01).unwrap();
    assert_eq!(jan_cal.overdue_reminders.len(), 1);
    let dec_31_cell = jan_cal
        .days
        .iter()
        .find(|d| d.date == "2026-12-31")
        .unwrap();
    assert!(!dec_31_cell.in_current_month);
    assert_eq!(dec_31_cell.progressed_project_count, 1);

    // Completing the overdue reminder on 2027-01-01 moves it to cross-day completed.
    complete_reminder_on(&mut connection, &reminder.id, reminder.version, jan_01).unwrap();
    let week_done = get_daily_week_on(&connection, "2026-12-28", jan_01).unwrap();
    let jan_01_done = week_done
        .days
        .iter()
        .find(|d| d.date == "2027-01-01")
        .unwrap();
    assert!(jan_01_done.overdue_reminders.is_empty());
    assert_eq!(jan_01_done.cross_day_completed_reminders.len(), 1);
    assert_eq!(
        jan_01_done.cross_day_completed_reminders[0].reminder.id,
        reminder.id
    );
}

#[test]
fn detail_and_daily_week_reject_corrupted_project_cycles_consistently() {
    let connection = test_connection();
    connection
        .execute_batch(
            "PRAGMA foreign_keys = OFF;
             INSERT INTO projects(id,parent_id,title,status,sort_order,version,created_at,updated_at)
             VALUES ('cyc-a','cyc-b','A','active',1024,0,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z'),
                    ('cyc-b','cyc-a','B','active',2048,0,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');
             PRAGMA foreign_keys = ON;",
        )
        .unwrap();
    assert_eq!(
        get_project_detail(&connection, "cyc-a").unwrap_err().code,
        ErrorCode::DbError
    );
    assert_eq!(
        get_daily_week(&connection, "2026-01-05").unwrap_err().code,
        ErrorCode::DbError
    );
}

#[test]
fn project_progress_month_and_list_trash_return_targeted_results() {
    let mut connection = test_connection();
    let p1 = create_project(&mut connection, "Alpha", None).unwrap();
    let p2 = create_project(&mut connection, "Beta", Some(p1.id.clone())).unwrap();
    let feb = NaiveDate::from_ymd_opt(2026, 2, 28).unwrap();
    let p1 = set_project_progress_on(
        &mut connection,
        &p1.id,
        Some("2026-01-31".into()),
        true,
        p1.version,
        feb,
    )
    .unwrap();
    let p1 = set_project_progress_on(
        &mut connection,
        &p1.id,
        Some("2026-02-01".into()),
        true,
        p1.version,
        feb,
    )
    .unwrap();
    set_project_progress_on(
        &mut connection,
        &p1.id,
        Some("2026-02-15".into()),
        true,
        p1.version,
        feb,
    )
    .unwrap();
    set_project_progress_on(
        &mut connection,
        &p2.id,
        Some("2026-02-10".into()),
        true,
        p2.version,
        feb,
    )
    .unwrap();

    assert_eq!(
        get_project_progress_month(&connection, &p1.id, "2026-02").unwrap(),
        vec!["2026-02-01", "2026-02-15"]
    );
    assert_eq!(
        get_project_progress_month(&connection, &p1.id, "2026-01").unwrap(),
        vec!["2026-01-31"]
    );

    trash_project(&mut connection, &p1.id).unwrap();
    let entries = list_trash(&connection, "project").unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].current_descendant_count, Some(2));
}

#[test]
fn demo_seed_populates_all_showcase_features_across_anchor_dates() {
    let anchors = [
        NaiveDate::from_ymd_opt(2026, 11, 23).unwrap(), // Monday
        NaiveDate::from_ymd_opt(2026, 11, 29).unwrap(), // Sunday
        NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),   // Cross-year boundary
        NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(),   // Non-leap Feb boundary
        NaiveDate::from_ymd_opt(2028, 3, 1).unwrap(),   // Leap year Feb boundary
    ];

    for anchor in anchors {
        let mut connection = test_connection();
        let summary = populate_demo_data(&mut connection, anchor).unwrap();
        assert_eq!(summary.anchor_today, date_string(anchor));
        assert_eq!(summary.visible_project_count, 26);
        assert_eq!(summary.trashed_project_count, 6);
        assert_eq!(summary.visible_reminder_count, 18);
        assert_eq!(summary.trashed_reminder_count, 3);
        assert_eq!(summary.project_trash_entry_count, 4);
        assert_eq!(summary.reminder_trash_entry_count, 3);

        let integrity: String = connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");

        let tree = get_project_tree_on(&connection, anchor).unwrap();
        assert_eq!(tree.len(), 26);
        assert!(tree.iter().any(|p| p.status == ItemStatus::Active));
        assert!(tree.iter().any(|p| p.status == ItemStatus::Completed));
        assert!(tree.iter().any(|p| p.status == ItemStatus::Canceled));
        assert!(tree.iter().any(|p| !p.is_expanded));
        assert!(tree.iter().any(|p| p.progressed_today));
        assert!(tree
            .iter()
            .any(|p| p.status == ItemStatus::Active && !p.progressed_today));
        assert!(tree.iter().any(|p| p.progress_count > 3));

        // Parent-child status independence: active children under both completed and canceled parents.
        let by_id: std::collections::HashMap<&str, _> =
            tree.iter().map(|p| (p.id.as_str(), p)).collect();
        assert!(tree.iter().any(|child| {
            child.status == ItemStatus::Active
                && child
                    .parent_id
                    .as_deref()
                    .and_then(|pid| by_id.get(pid))
                    .is_some_and(|parent| parent.status == ItemStatus::Completed)
        }));
        assert!(tree.iter().any(|child| {
            child.status == ItemStatus::Active
                && child
                    .parent_id
                    .as_deref()
                    .and_then(|pid| by_id.get(pid))
                    .is_some_and(|parent| parent.status == ItemStatus::Canceled)
        }));

        // Weekly view on current week must highlight same-day completed+progressed,
        // duplicate-path short IDs, overdue reminders, and both late & early cross-day completions.
        let week_start =
            date_string(anchor - Duration::days(anchor.weekday().num_days_from_monday() as i64));
        let week = get_daily_week_on(&connection, &week_start, anchor).unwrap();
        let today_str = date_string(anchor);
        let today_col = week.days.iter().find(|d| d.date == today_str).unwrap();

        assert!(today_col
            .completed_projects
            .iter()
            .any(|item| item.progressed_same_day == Some(true)));
        assert!(today_col
            .completed_projects
            .iter()
            .any(|item| item.progressed_same_day == Some(false)));

        let checklist_done = today_col
            .completed_projects
            .iter()
            .find(|item| item.title == "Release Checklist")
            .unwrap();
        let checklist_prog = today_col
            .progressed_projects
            .iter()
            .find(|item| item.title == "Release Checklist")
            .unwrap();
        assert_eq!(checklist_done.short_id.as_deref(), Some("a4c1f"));
        assert_eq!(checklist_prog.short_id.as_deref(), Some("a4c1e"));

        assert_eq!(today_col.planned_reminders.len(), 3);
        assert!(today_col
            .planned_reminders
            .iter()
            .any(|r| r.is_planned_and_completed_same_day));
        assert!(today_col
            .planned_reminders
            .iter()
            .any(|r| r.reminder.status == ItemStatus::Canceled));
        assert_eq!(today_col.overdue_reminders.len(), 3);
        assert_eq!(today_col.cross_day_completed_reminders.len(), 2);
        assert_eq!(
            today_col.cross_day_completed_reminders[0].reminder.title,
            "Send architecture review notes"
        );
        assert_eq!(
            today_col.cross_day_completed_reminders[1].reminder.title,
            "Prepare sprint retrospective slides"
        );
        assert!(
            today_col.cross_day_completed_reminders[1]
                .reminder
                .completed_date
                .as_deref()
                .unwrap()
                < today_col.cross_day_completed_reminders[1]
                    .reminder
                    .scheduled_date
                    .as_str()
        );

        // Monthly view must expose cross-month overdue reminders and deduplicated project counts.
        let current_month = today_str[..7].to_string();
        let month = get_month_calendar_on(&connection, &current_month, anchor).unwrap();
        assert_eq!(month.overdue_reminders.len(), 3);
        assert_eq!(
            month.overdue_reminders[0].reminder.title,
            "Renew annual SSL certificate"
        );
        let today_cell = month.days.iter().find(|d| d.date == today_str).unwrap();
        assert_eq!(today_cell.completed_project_count, 2);
        assert!(today_cell.progressed_project_count >= 5);
        assert_eq!(
            today_cell.completed_projects.len() as i64,
            today_cell.completed_project_count
        );
        assert_eq!(
            today_cell.progressed_projects.len() as i64,
            today_cell.progressed_project_count
        );
        assert!(today_cell
            .completed_projects
            .iter()
            .any(|p| p.progressed_same_day == Some(true)));
        assert!(today_cell
            .completed_projects
            .iter()
            .any(|p| p.short_id.as_deref() == Some("a4c1f")));
        assert!(today_cell
            .progressed_projects
            .iter()
            .any(|p| p.short_id.as_deref() == Some("a4c1e")));

        // Nested project trash isolation & overdue reminder restore.
        let project_trash = list_trash(&connection, "project").unwrap();
        assert_eq!(project_trash.len(), 4);
        let parent_entry = project_trash
            .iter()
            .find(|e| e.title_snapshot == "Old Mobile Companion Idea")
            .unwrap();
        let child_entry = project_trash
            .iter()
            .find(|e| e.title_snapshot == "Push Notification Spike")
            .unwrap();
        assert_eq!(parent_entry.affected_count_at_delete, 2);
        assert_eq!(parent_entry.current_descendant_count, Some(3));
        assert_eq!(child_entry.affected_count_at_delete, 1);
        assert_eq!(child_entry.current_descendant_count, Some(1));

        assert_eq!(
            restore_trash_entry(&mut connection, &child_entry.id)
                .unwrap_err()
                .code,
            ErrorCode::ParentInTrash
        );
        let restored_parent = restore_trash_entry(&mut connection, &parent_entry.id).unwrap();
        assert_eq!(restored_parent.restored_count, 2);
        let remaining_trash = list_trash(&connection, "project").unwrap();
        assert!(remaining_trash.iter().any(|e| e.id == child_entry.id));

        let reminder_trash = list_trash(&connection, "reminder").unwrap();
        assert_eq!(reminder_trash.len(), 3);
        let overdue_trashed = reminder_trash
            .iter()
            .find(|e| e.title_snapshot == "Confirm venue deposit")
            .unwrap();
        restore_trash_entry(&mut connection, &overdue_trashed.id).unwrap();
        let updated_month = get_month_calendar_on(&connection, &current_month, anchor).unwrap();
        assert_eq!(updated_month.overdue_reminders.len(), 4);
    }
}

#[test]
fn demo_seed_refuses_non_empty_db_and_overwrite_without_force() {
    let mut connection = test_connection();
    create_project(&mut connection, "Existing User Project", None).unwrap();
    let anchor = NaiveDate::from_ymd_opt(2026, 11, 23).unwrap();
    assert_eq!(
        populate_demo_data(&mut connection, anchor)
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );

    let temp_dir = std::env::temp_dir().join(format!("branchtrace-demo-guard-{}", Uuid::new_v4()));
    let db_path = temp_dir.join("demo.sqlite3");
    create_demo_database_file(&db_path, anchor, false).unwrap();
    assert_eq!(
        create_demo_database_file(&db_path, anchor, false)
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );
    create_demo_database_file(&db_path, anchor, true).unwrap();
    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn create_demo_database_file_produces_standalone_loadable_db() {
    let temp_dir = std::env::temp_dir().join(format!("branchtrace-demo-file-{}", Uuid::new_v4()));
    let db_path = temp_dir.join("branchtrace-demo.sqlite3");
    let anchor = local_today();

    let summary = create_demo_database_file(&db_path, anchor, false).unwrap();
    assert_eq!(summary.visible_project_count, 26);
    assert!(db_path.exists());
    assert!(!temp_dir.join("branchtrace-demo.sqlite3-wal").exists());
    assert!(!temp_dir.join("branchtrace-demo.sqlite3-shm").exists());

    // Open through the exact same DbHandle worker the desktop application uses.
    let handle = DbHandle::start(db_path.clone()).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let projects = handle.call(|conn| get_project_tree(conn)).await.unwrap();
        assert_eq!(projects.len(), 26);
        let week_start = clock_context().week_start;
        let week = handle
            .call(move |conn| get_daily_week(conn, &week_start))
            .await
            .unwrap();
        assert_eq!(week.days.len(), 7);
        let settings = handle.call(|conn| get_app_settings(conn)).await.unwrap();
        assert_eq!(settings.theme_mode, ThemeMode::System);
    });
    handle.shutdown();

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn daily_range_validates_bounds_and_aggregates_projects_reminders_and_global_overdue() {
    let mut connection = test_connection();
    let today = local_today();
    let early = today - Duration::days(17);
    let mid = today - Duration::days(7);
    let cross_scheduled = today - Duration::days(9);
    let early_str = date_string(early);
    let mid_str = date_string(mid);
    let cross_scheduled_str = date_string(cross_scheduled);

    let p1 = create_project(&mut connection, "Core Goal", None).unwrap();
    let p1 = set_project_progress_on(
        &mut connection,
        &p1.id,
        Some(early_str.clone()),
        true,
        p1.version,
        early,
    )
    .unwrap();
    let p1 = set_project_progress_on(
        &mut connection,
        &p1.id,
        Some(mid_str.clone()),
        true,
        p1.version,
        mid,
    )
    .unwrap();
    let p1 = set_project_terminal(
        &mut connection,
        &p1.id,
        p1.version,
        TerminalStatus::Completed,
    )
    .unwrap();
    update_project_terminal_date(&mut connection, &p1.id, &mid_str, p1.version).unwrap();

    let overdue_r =
        create_reminder_on(&mut connection, "Past due item", &early_str, early).unwrap();
    let cross_r = create_reminder_on(
        &mut connection,
        "Done next day",
        &cross_scheduled_str,
        early,
    )
    .unwrap();
    complete_reminder_on(&mut connection, &cross_r.id, cross_r.version, mid).unwrap();

    // 1-day range works
    let one_day = get_daily_range_on(&mut connection, &mid_str, &mid_str, today).unwrap();
    assert_eq!(one_day.days.len(), 1);
    assert_eq!(one_day.days[0].completed_projects.len(), 1);
    assert_eq!(
        one_day.days[0].completed_projects[0].progressed_same_day,
        Some(true)
    );
    assert_eq!(one_day.days[0].cross_day_completed_reminders.len(), 1);
    // Global overdue reminders are included even when today is outside the selected range.
    assert_eq!(one_day.overdue_reminders.len(), 1);
    assert_eq!(one_day.overdue_reminders[0].reminder.id, overdue_r.id);

    // Full 30-day cross-year range succeeds (Dec 15 .. Jan 13 = 30 inclusive days)
    let thirty_days =
        get_daily_range_on(&mut connection, "2026-12-15", "2027-01-13", today).unwrap();
    assert_eq!(thirty_days.days.len(), 30);
    assert_eq!(thirty_days.days.first().unwrap().date, "2026-12-15");
    assert_eq!(thirty_days.days.last().unwrap().date, "2027-01-13");
    assert_eq!(thirty_days.overdue_reminders.len(), 1);

    // 31-day range is rejected
    assert_eq!(
        get_daily_range_on(&mut connection, "2026-11-01", "2026-12-01", today)
            .unwrap_err()
            .code,
        ErrorCode::InvalidDate
    );

    // Reversed range is rejected
    assert_eq!(
        get_daily_range_on(&mut connection, "2026-11-20", "2026-11-19", today)
            .unwrap_err()
            .code,
        ErrorCode::InvalidDate
    );

    // Invalid date is rejected
    assert_eq!(
        get_daily_range_on(&mut connection, "2026-02-30", "2026-03-01", today)
            .unwrap_err()
            .code,
        ErrorCode::InvalidDate
    );
}

#[test]
fn app_settings_update_validation_and_reset_round_trip() {
    let mut connection = test_connection();
    let defaults = get_app_settings(&connection).unwrap();
    assert_eq!(defaults, AppSettings::default());

    let updated = update_app_settings(
        &mut connection,
        AppSettingsPatch {
            theme_mode: Some("dark".into()),
            accent_color: Some("ocean".into()),
            display_density: Some("compact".into()),
            font_scale: Some("lg".into()),
            reduced_motion: Some("on".into()),
            default_startup_view: Some("calendar-range".into()),
            default_project_filter: Some("active".into()),
            inactive_threshold_days: Some(30),
            activity_timeline_days: Some(21),
            week_start_day: Some("sunday".into()),
            date_format: Some("iso".into()),
            time_zone: Some("Asia/Shanghai".into()),
            default_month_display_mode: Some("planned".into()),
            default_range_preset: Some("this-week".into()),
            default_range_breakdown: Some("days".into()),
            range_hide_empty_days: Some(true),
            overdue_banner_default_expanded: Some(true),
            single_key_shortcuts: Some(false),
            undo_toast_duration_ms: Some(8000),
            auto_check_updates: Some(false),
            trash_auto_clean_days: Some(90),
            completed_project_auto_archive_days: Some(90),
        },
    )
    .unwrap();

    assert_eq!(updated.theme_mode, ThemeMode::Dark);
    assert_eq!(updated.accent_color, AccentColor::Ocean);
    assert_eq!(updated.display_density, DisplayDensity::Compact);
    assert_eq!(updated.font_scale, FontScale::Lg);
    assert_eq!(updated.reduced_motion, ReducedMotion::On);
    assert_eq!(updated.default_startup_view, StartupView::CalendarRange);
    assert_eq!(updated.default_project_filter, DefaultProjectFilter::Active);
    assert_eq!(updated.inactive_threshold_days, 30);
    assert_eq!(updated.activity_timeline_days, 21);
    assert_eq!(updated.week_start_day, WeekStartDay::Sunday);
    assert_eq!(updated.date_format, DateFormat::Iso);
    assert_eq!(updated.time_zone, "Asia/Shanghai");
    assert_eq!(
        updated.default_month_display_mode,
        CalendarDisplayMode::Planned
    );
    assert_eq!(updated.default_range_preset, RangePreset::ThisWeek);
    assert_eq!(updated.default_range_breakdown, RangeBreakdownMode::Days);
    assert!(updated.range_hide_empty_days);
    assert!(updated.overdue_banner_default_expanded);
    assert!(!updated.single_key_shortcuts);
    assert_eq!(updated.undo_toast_duration_ms, 8000);
    assert!(!updated.auto_check_updates);
    assert_eq!(updated.trash_auto_clean_days, 90);
    assert_eq!(updated.completed_project_auto_archive_days, 90);
    assert_eq!(get_app_settings(&connection).unwrap(), updated);

    // Invalid inputs must fail without modifying persisted settings.
    assert_eq!(
        update_app_settings(
            &mut connection,
            AppSettingsPatch {
                accent_color: Some("neon".into()),
                ..Default::default()
            },
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        update_app_settings(
            &mut connection,
            AppSettingsPatch {
                activity_timeline_days: Some(10),
                ..Default::default()
            },
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        update_app_settings(
            &mut connection,
            AppSettingsPatch {
                trash_auto_clean_days: Some(15),
                ..Default::default()
            },
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(get_app_settings(&connection).unwrap(), updated);

    let reset = reset_app_settings(&mut connection).unwrap();
    assert_eq!(reset, AppSettings::default());
    assert_eq!(
        get_app_settings(&connection).unwrap(),
        AppSettings::default()
    );
}

#[test]
fn month_calendar_and_clock_context_respect_sunday_week_start() {
    let mut connection = test_connection();
    update_app_settings(
        &mut connection,
        AppSettingsPatch {
            week_start_day: Some("sunday".into()),
            ..Default::default()
        },
    )
    .unwrap();

    // Dec 2026: 2026-12-01 is Tuesday -> Sunday-start grid runs 2026-11-29 (Sun) .. 2027-01-02 (Sat)
    let dec = get_month_calendar(&connection, "2026-12").unwrap();
    assert_eq!(dec.grid_start, "2026-11-29");
    assert_eq!(dec.grid_end, "2027-01-02");
    assert_eq!(dec.days.len(), 35);
    assert_eq!(
        parse_date(&dec.grid_start)
            .unwrap()
            .weekday()
            .num_days_from_sunday(),
        0
    );
    assert_eq!(
        parse_date(&dec.grid_end)
            .unwrap()
            .weekday()
            .num_days_from_sunday(),
        6
    );

    let sun_clock = clock_context_for(WeekStartDay::Sunday, SYSTEM_TIME_ZONE);
    assert_eq!(
        parse_date(&sun_clock.week_start)
            .unwrap()
            .weekday()
            .num_days_from_sunday(),
        0
    );
}

#[test]
fn expired_trash_preview_and_purge_respect_retention_and_nested_batches() {
    let mut connection = test_connection();
    let now = Utc::now();
    let old_ts = (now - Duration::days(45)).to_rfc3339();
    let fresh_ts = (now - Duration::days(5)).to_rfc3339();
    let today_str = date_string(local_today());

    let parent = create_project(&mut connection, "Old Parent", None).unwrap();
    let child = create_project(&mut connection, "Old Child", Some(parent.id.clone())).unwrap();
    let recent_proj = create_project(&mut connection, "Fresh Project", None).unwrap();
    let old_rem = create_reminder(&mut connection, "Old Reminder", &today_str).unwrap();
    let fresh_rem = create_reminder(&mut connection, "Fresh Reminder", &today_str).unwrap();

    let child_trash = trash_project(&mut connection, &child.id).unwrap();
    let parent_trash = trash_project(&mut connection, &parent.id).unwrap();
    let recent_proj_trash = trash_project(&mut connection, &recent_proj.id).unwrap();
    let old_rem_trash = trash_reminder(&mut connection, &old_rem.id).unwrap();
    let fresh_rem_trash = trash_reminder(&mut connection, &fresh_rem.id).unwrap();

    for old_id in [&child_trash.id, &parent_trash.id, &old_rem_trash.id] {
        connection
            .execute(
                "UPDATE trash_entries SET deleted_at=?1 WHERE id=?2",
                params![old_ts, old_id],
            )
            .unwrap();
    }
    for fresh_id in [&recent_proj_trash.id, &fresh_rem_trash.id] {
        connection
            .execute(
                "UPDATE trash_entries SET deleted_at=?1 WHERE id=?2",
                params![fresh_ts, fresh_id],
            )
            .unwrap();
    }

    let preview = preview_expired_trash_at(&connection, 30, now).unwrap();
    assert_eq!(preview.expired_project_entries, 2);
    assert_eq!(preview.expired_reminder_entries, 1);
    assert_eq!(preview.total_expired_entries, 3);

    let purged = purge_expired_trash_at(&mut connection, 30, now).unwrap();
    assert_eq!(purged.deleted_project_count, 2);
    assert_eq!(purged.deleted_reminder_count, 1);
    assert_eq!(list_trash(&connection, "project").unwrap().len(), 1);
    assert_eq!(list_trash(&connection, "reminder").unwrap().len(), 1);

    let fk_violations: i64 = connection
        .prepare("PRAGMA foreign_key_check")
        .unwrap()
        .query_map([], |_| Ok(1))
        .unwrap()
        .count() as i64;
    assert_eq!(fk_violations, 0);
}

#[test]
fn storage_info_sqlite_vacuum_backup_and_json_export_import_round_trip() {
    let temp_dir = std::env::temp_dir().join(format!("branchtrace-backup-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).unwrap();
    let db_path = temp_dir.join("branchtrace.sqlite3");

    let mut connection = initialize_connection(&db_path).unwrap();
    let anchor = local_today();
    populate_demo_data(&mut connection, anchor).unwrap();
    update_app_settings(
        &mut connection,
        AppSettingsPatch {
            accent_color: Some("indigo".into()),
            week_start_day: Some("sunday".into()),
            ..Default::default()
        },
    )
    .unwrap();

    let info = get_storage_info(&connection, Some(&db_path)).unwrap();
    assert_eq!(info.project_count, 26);
    assert_eq!(info.reminder_count, 18);
    assert_eq!(info.plan_entry_count, 13);
    assert_eq!(info.trash_count, 7);
    assert_eq!(info.archived_project_count, 0);
    assert_eq!(info.schema_version, 3);
    assert!(info.db_size_bytes > 0);

    // SQLite VACUUM INTO snapshot must be standalone and loadable through DbHandle.
    let sqlite_backup = create_sqlite_backup(&connection, &db_path, "test-snapshot").unwrap();
    let backup_path = std::path::PathBuf::from(&sqlite_backup.path);
    assert!(backup_path.exists());
    assert!(sqlite_backup.size_bytes > 0);
    let snapshot_handle = DbHandle::start(backup_path.clone()).unwrap();
    snapshot_handle.shutdown();

    // JSON export -> mutate DB -> JSON import round-trip + pre-restore safety snapshot.
    let exported = export_json_backup(&connection, "1.1.0").unwrap();
    assert_eq!(exported.format, "branchtrace-backup");
    assert_eq!(exported.projects.len(), 32);
    assert_eq!(exported.reminders.len(), 21);
    assert_eq!(exported.trash_entries.len(), 7);
    assert_eq!(exported.settings.accent_color, AccentColor::Indigo);
    assert_eq!(exported.settings.week_start_day, WeekStartDay::Sunday);

    // Corrupt backup (self-parent cycle) must be rejected without losing existing data.
    let mut bad_snapshot = exported.clone();
    bad_snapshot.projects[0].parent_id = Some(bad_snapshot.projects[0].id.clone());
    assert_eq!(
        import_json_backup(&mut connection, Some(&db_path), bad_snapshot)
            .unwrap_err()
            .code,
        ErrorCode::InvalidParent
    );
    assert_eq!(get_project_tree(&connection).unwrap().len(), 26);

    // Mutate DB, then restore from valid exported JSON snapshot.
    create_project(&mut connection, "Temporary Extra Project", None).unwrap();
    reset_app_settings(&mut connection).unwrap();
    assert_eq!(get_project_tree(&connection).unwrap().len(), 27);

    let imported = import_json_backup(&mut connection, Some(&db_path), exported).unwrap();
    assert_eq!(imported.project_count, 32);
    assert_eq!(imported.reminder_count, 21);
    assert_eq!(imported.plan_entry_count, 13);
    assert_eq!(imported.trash_entry_count, 7);
    assert!(imported.safety_backup_path.is_some());
    assert!(std::path::Path::new(imported.safety_backup_path.as_ref().unwrap()).exists());
    assert_eq!(get_project_tree(&connection).unwrap().len(), 26);
    assert_eq!(
        get_app_settings(&connection).unwrap().accent_color,
        AccentColor::Indigo
    );
    assert_eq!(
        get_app_settings(&connection).unwrap().week_start_day,
        WeekStartDay::Sunday
    );

    drop(connection);
    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn migration_upgrades_v1_database_to_v2_preserving_data() {
    let temp_dir = std::env::temp_dir().join(format!("branchtrace-v1-upgrade-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).unwrap();
    let db_path = temp_dir.join("v1.sqlite3");

    // Seed a pure v1 database using only 001_initial.sql.
    {
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        conn.execute_batch(include_str!("../../migrations/001_initial.sql"))
            .unwrap();
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 1);
        let now = now_utc();
        conn.execute(
            "INSERT INTO projects(id,parent_id,title,status,sort_order,version,created_at,updated_at) VALUES(?1,NULL,?2,'active',1024,0,?3,?3)",
            params!["p-v1", "Legacy v1 Project", now],
        )
        .unwrap();
    }

    // Opening via initialize_connection runs migrations 002 & 003 without losing v1 data.
    let mut upgraded = initialize_connection(&db_path).unwrap();
    let version: i64 = upgraded
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert_eq!(version, 3);

    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let tree = get_project_tree_on(&upgraded, today).unwrap();
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].id, "p-v1");
    assert!(!tree[0].planned_today);

    let plan = add_projects_to_plan_on(&mut upgraded, None, vec!["p-v1".into()], today).unwrap();
    assert_eq!(plan.items.len(), 1);
    assert!(get_project_tree_on(&upgraded, today).unwrap()[0].planned_today);

    drop(upgraded);
    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn add_projects_to_plan_is_idempotent_and_appends_sort_order() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let p1 = create_project(&mut connection, "Alpha", None).unwrap();
    let p2 = create_project(&mut connection, "Beta", None).unwrap();
    let p3 = create_project(&mut connection, "Gamma", None).unwrap();

    let first = add_projects_to_plan_on(
        &mut connection,
        None,
        vec![p1.id.clone(), p2.id.clone(), p1.id.clone()],
        today,
    )
    .unwrap();
    assert_eq!(first.date, "2026-11-30");
    assert!(first.editable);
    assert_eq!(
        first
            .items
            .iter()
            .map(|i| i.project.project_id.as_str())
            .collect::<Vec<_>>(),
        vec![p1.id.as_str(), p2.id.as_str()]
    );
    assert_eq!(first.items[0].sort_order, 1024);
    assert_eq!(first.items[1].sort_order, 2048);

    // Re-adding p1 + adding p3 preserves existing sort order and appends p3 at the end.
    let second = add_projects_to_plan_on(
        &mut connection,
        Some("2026-11-30".into()),
        vec![p1.id.clone(), p3.id.clone()],
        today,
    )
    .unwrap();
    assert_eq!(
        second
            .items
            .iter()
            .map(|i| i.project.project_id.as_str())
            .collect::<Vec<_>>(),
        vec![p1.id.as_str(), p2.id.as_str(), p3.id.as_str()]
    );
    assert_eq!(second.items[2].sort_order, 3072);

    // Planning for a future date is allowed and editable.
    let tomorrow_plan = add_projects_to_plan_on(
        &mut connection,
        Some("2026-12-01".into()),
        vec![p2.id.clone()],
        today,
    )
    .unwrap();
    assert!(tomorrow_plan.editable);
    assert_eq!(tomorrow_plan.items.len(), 1);

    // ProjectDto::planned_today reflects today's plan only.
    let tree = get_project_tree_on(&connection, today).unwrap();
    assert!(tree.iter().find(|p| p.id == p1.id).unwrap().planned_today);
    let after_remove = remove_project_from_plan_on(&mut connection, None, &p1.id, today).unwrap();
    assert_eq!(after_remove.items.len(), 2);
    assert!(
        !get_project_tree_on(&connection, today)
            .unwrap()
            .iter()
            .find(|p| p.id == p1.id)
            .unwrap()
            .planned_today
    );
}

#[test]
fn add_to_plan_rejects_past_date_and_terminal_or_deleted_projects() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let active = create_project(&mut connection, "Active", None).unwrap();
    let completed = create_project(&mut connection, "Done", None).unwrap();
    set_project_terminal_on(
        &mut connection,
        &completed.id,
        completed.version,
        TerminalStatus::Completed,
        today,
    )
    .unwrap();
    let trashed = create_project(&mut connection, "Trashed", None).unwrap();
    trash_project(&mut connection, &trashed.id).unwrap();

    // Past date rejected for add, remove, and reorder.
    assert_eq!(
        add_projects_to_plan_on(
            &mut connection,
            Some("2026-11-29".into()),
            vec![active.id.clone()],
            today
        )
        .unwrap_err()
        .code,
        ErrorCode::ScheduleInPast
    );
    assert_eq!(
        remove_project_from_plan_on(
            &mut connection,
            Some("2026-11-29".into()),
            &active.id,
            today
        )
        .unwrap_err()
        .code,
        ErrorCode::ScheduleInPast
    );
    assert_eq!(
        reorder_daily_plan_on(&mut connection, Some("2026-11-29".into()), vec![], today)
            .unwrap_err()
            .code,
        ErrorCode::ScheduleInPast
    );

    // Terminal project rejected.
    assert_eq!(
        add_projects_to_plan_on(&mut connection, None, vec![completed.id], today)
            .unwrap_err()
            .code,
        ErrorCode::InvalidStatusTransition
    );

    // Soft-deleted project rejected.
    assert_eq!(
        add_projects_to_plan_on(&mut connection, None, vec![trashed.id], today)
            .unwrap_err()
            .code,
        ErrorCode::NotFound
    );

    // Reading a past date succeeds and marks editable = false.
    let past = get_daily_plan_on(&connection, Some("2026-11-29".into()), today).unwrap();
    assert!(!past.editable);
}

#[test]
fn plan_entries_hidden_when_project_trashed_and_back_on_restore() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let p1 = create_project(&mut connection, "Keep", None).unwrap();
    let p2 = create_project(&mut connection, "Trash Me", None).unwrap();

    add_projects_to_plan_on(
        &mut connection,
        None,
        vec![p1.id.clone(), p2.id.clone()],
        today,
    )
    .unwrap();

    let trash_entry = trash_project(&mut connection, &p2.id).unwrap();
    let plan_while_trashed = get_daily_plan_on(&connection, None, today).unwrap();
    assert_eq!(plan_while_trashed.items.len(), 1);
    assert_eq!(plan_while_trashed.items[0].project.project_id, p1.id);

    restore_trash_entry(&mut connection, &trash_entry.id).unwrap();
    let plan_after_restore = get_daily_plan_on(&connection, None, today).unwrap();
    assert_eq!(plan_after_restore.items.len(), 2);
    assert_eq!(plan_after_restore.items[1].project.project_id, p2.id);
}

#[test]
fn hard_delete_project_cascades_plan_entries() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let p = create_project(&mut connection, "Cascade", None).unwrap();
    add_projects_to_plan_on(&mut connection, None, vec![p.id.clone()], today).unwrap();

    let trash_entry = trash_project(&mut connection, &p.id).unwrap();
    permanently_delete_trash_entry(&mut connection, &trash_entry.id).unwrap();

    let remaining: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM daily_plan_entries WHERE project_id=?1",
            params![p.id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(remaining, 0);
}

#[test]
fn project_detail_lists_upcoming_plan_dates_and_updates_on_removal() {
    let mut connection = test_connection();
    let today = app_today(&connection);
    let yesterday = today - Duration::days(1);
    let tomorrow = today + Duration::days(1);
    let next_week = today + Duration::days(7);

    let p = create_project(&mut connection, "Planned Subproject", None).unwrap();

    // Past plan entry should not appear in upcoming_plan_dates.
    add_projects_to_plan_on(
        &mut connection,
        Some(date_string(yesterday)),
        vec![p.id.clone()],
        yesterday,
    )
    .unwrap();
    // Add future dates out of order plus today.
    add_projects_to_plan_on(
        &mut connection,
        Some(date_string(next_week)),
        vec![p.id.clone()],
        today,
    )
    .unwrap();
    add_projects_to_plan_on(&mut connection, None, vec![p.id.clone()], today).unwrap();
    add_projects_to_plan_on(
        &mut connection,
        Some(date_string(tomorrow)),
        vec![p.id.clone()],
        today,
    )
    .unwrap();

    let detail = get_project_detail(&connection, &p.id).unwrap();
    assert!(detail.project.planned_today);
    assert_eq!(
        detail.upcoming_plan_dates,
        vec![
            date_string(today),
            date_string(tomorrow),
            date_string(next_week),
        ]
    );

    // Removing a future planned date updates upcoming_plan_dates while keeping others.
    remove_project_from_plan_on(&mut connection, Some(date_string(tomorrow)), &p.id, today)
        .unwrap();
    let updated = get_project_detail(&connection, &p.id).unwrap();
    assert!(updated.project.planned_today);
    assert_eq!(
        updated.upcoming_plan_dates,
        vec![date_string(today), date_string(next_week)]
    );
}

#[test]
fn reorder_daily_plan_requires_exact_id_set_and_persists_group_order() {
    let path =
        std::env::temp_dir().join(format!("branchtrace-plan-order-{}.sqlite3", Uuid::new_v4()));
    let mut connection = initialize_connection(&path).unwrap();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let p1 = create_project(&mut connection, "First", None).unwrap();
    let p2 = create_project(&mut connection, "Second", None).unwrap();
    let logged = create_project(&mut connection, "Logged", None).unwrap();
    let extra = create_project(&mut connection, "Extra", None).unwrap();

    add_projects_to_plan_on(
        &mut connection,
        None,
        vec![p1.id.clone(), logged.id.clone(), p2.id.clone()],
        today,
    )
    .unwrap();
    set_project_progress_on(
        &mut connection,
        &logged.id,
        None,
        true,
        logged.version,
        today,
    )
    .unwrap();

    // Subset or extra ID must fail with ReorderMembershipMismatch.
    assert_eq!(
        reorder_daily_plan_on(&mut connection, None, vec![p1.id.clone()], today)
            .unwrap_err()
            .code,
        ErrorCode::ReorderMembershipMismatch
    );
    assert_eq!(
        reorder_daily_plan_on(
            &mut connection,
            None,
            vec![p1.id.clone(), logged.id.clone(), p2.id.clone(), extra.id],
            today
        )
        .unwrap_err()
        .code,
        ErrorCode::ReorderMembershipMismatch
    );

    reorder_daily_plan_on(
        &mut connection,
        None,
        vec![p2.id.clone(), logged.id.clone(), p1.id.clone()],
        today,
    )
    .unwrap();
    drop(connection);

    let connection = initialize_connection(&path).unwrap();
    let reopened = get_daily_plan_on(&connection, None, today).unwrap();
    assert_eq!(
        reopened
            .items
            .iter()
            .map(|item| (item.project.project_id.as_str(), item.progressed_on_date))
            .collect::<Vec<_>>(),
        vec![
            (p2.id.as_str(), false),
            (logged.id.as_str(), true),
            (p1.id.as_str(), false)
        ]
    );
    drop(connection);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn carry_over_skips_progressed_terminal_and_already_planned() {
    let mut connection = test_connection();
    let yesterday = NaiveDate::from_ymd_opt(2026, 11, 29).unwrap();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();

    let progressed = create_project(&mut connection, "Progressed Yesterday", None).unwrap();
    let completed = create_project(&mut connection, "Completed Project", None).unwrap();
    let already_today = create_project(&mut connection, "Already Planned Today", None).unwrap();
    let missed_a = create_project(&mut connection, "Missed A", None).unwrap();
    let missed_b = create_project(&mut connection, "Missed B", None).unwrap();

    // Plan all 5 on yesterday.
    add_projects_to_plan_on(
        &mut connection,
        Some("2026-11-29".into()),
        vec![
            progressed.id.clone(),
            completed.id.clone(),
            already_today.id.clone(),
            missed_a.id.clone(),
            missed_b.id.clone(),
        ],
        yesterday,
    )
    .unwrap();
    // Log progress for `progressed` on yesterday.
    set_project_progress_on(
        &mut connection,
        &progressed.id,
        Some("2026-11-29".into()),
        true,
        progressed.version,
        yesterday,
    )
    .unwrap();
    // Complete `completed` on today.
    set_project_terminal_on(
        &mut connection,
        &completed.id,
        completed.version,
        TerminalStatus::Completed,
        today,
    )
    .unwrap();
    // Already plan `already_today` on today.
    add_projects_to_plan_on(&mut connection, None, vec![already_today.id.clone()], today).unwrap();

    // Today's plan reports exactly 2 carry-over candidates (missed_a, missed_b).
    let before = get_daily_plan_on(&connection, None, today).unwrap();
    assert_eq!(before.carry_over_candidate_count, 2);

    // Invalid date ordering rejected.
    assert_eq!(
        carry_over_daily_plan_on(
            &mut connection,
            "2026-11-30",
            Some("2026-11-30".into()),
            today
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidDate
    );
    assert_eq!(
        carry_over_daily_plan_on(
            &mut connection,
            "2026-11-28",
            Some("2026-11-29".into()),
            today
        )
        .unwrap_err()
        .code,
        ErrorCode::ScheduleInPast
    );

    let result = carry_over_daily_plan_on(&mut connection, "2026-11-29", None, today).unwrap();
    assert_eq!(result.carried_count, 2);
    assert_eq!(result.plan.carry_over_candidate_count, 0);
    assert_eq!(
        result
            .plan
            .items
            .iter()
            .map(|i| i.project.project_id.as_str())
            .collect::<Vec<_>>(),
        vec![
            already_today.id.as_str(),
            missed_a.id.as_str(),
            missed_b.id.as_str(),
        ]
    );
}

#[test]
fn daily_plan_reports_unplanned_progress_and_overdue_reminders() {
    let mut connection = test_connection();
    let yesterday = NaiveDate::from_ymd_opt(2026, 11, 29).unwrap();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();

    let planned = create_project(&mut connection, "Planned", None).unwrap();
    let unplanned = create_project(&mut connection, "Unplanned", None).unwrap();
    add_projects_to_plan_on(&mut connection, None, vec![planned.id.clone()], today).unwrap();

    let planned = set_project_progress_on(
        &mut connection,
        &planned.id,
        None,
        true,
        planned.version,
        today,
    )
    .unwrap();
    set_project_progress_on(
        &mut connection,
        &unplanned.id,
        None,
        true,
        unplanned.version,
        today,
    )
    .unwrap();

    create_reminder_on(&mut connection, "Overdue task", "2026-11-29", yesterday).unwrap();
    create_reminder_on(&mut connection, "Today task", "2026-11-30", today).unwrap();

    let today_plan = get_daily_plan_on(&connection, None, today).unwrap();
    assert_eq!(today_plan.items.len(), 1);
    assert!(today_plan.items[0].progressed_on_date);
    assert_eq!(today_plan.items[0].project_version, planned.version);
    assert_eq!(today_plan.unplanned_progressed.len(), 1);
    assert_eq!(today_plan.unplanned_progressed[0].project_id, unplanned.id);
    assert_eq!(today_plan.reminders.len(), 1);
    assert_eq!(today_plan.overdue_reminders.len(), 1);

    // Overdue reminders are only returned when viewing today.
    let tomorrow_plan = get_daily_plan_on(&connection, Some("2026-12-01".into()), today).unwrap();
    assert!(tomorrow_plan.overdue_reminders.is_empty());
}

#[test]
fn backup_roundtrip_v2_includes_plan_entries_and_imports_v1_backup() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let p = create_project(&mut connection, "Planned Work", None).unwrap();
    add_projects_to_plan_on(&mut connection, None, vec![p.id.clone()], today).unwrap();
    update_app_settings(
        &mut connection,
        AppSettingsPatch {
            default_startup_view: Some("today".into()),
            ..Default::default()
        },
    )
    .unwrap();

    let exported = export_json_backup(&connection, "1.2.0").unwrap();
    assert_eq!(exported.schema_version, 3);
    assert_eq!(exported.daily_plan_entries.len(), 1);
    assert_eq!(exported.settings.default_startup_view, StartupView::Today);

    // Import into a clean DB preserves daily plan entries and StartupView::Today.
    let mut fresh = test_connection();
    let result = import_json_backup(&mut fresh, None, exported.clone()).unwrap();
    assert_eq!(result.plan_entry_count, 1);
    let plan = get_daily_plan_on(&fresh, None, today).unwrap();
    assert_eq!(plan.items.len(), 1);
    assert_eq!(plan.items[0].project.project_id, p.id);
    assert_eq!(
        get_app_settings(&fresh).unwrap().default_startup_view,
        StartupView::Today
    );

    // Simulate a v1 backup JSON (schemaVersion = 1, no dailyPlanEntries field).
    let mut v1_value = serde_json::to_value(&exported).unwrap();
    let obj = v1_value.as_object_mut().unwrap();
    obj.insert("schemaVersion".into(), serde_json::json!(1));
    obj.remove("dailyPlanEntries");
    let v1_snapshot: crate::models::BackupSnapshotDto = serde_json::from_value(v1_value).unwrap();

    let v1_result = import_json_backup(&mut fresh, None, v1_snapshot).unwrap();
    assert_eq!(v1_result.plan_entry_count, 0);
    assert!(get_daily_plan_on(&fresh, None, today)
        .unwrap()
        .items
        .is_empty());
}

#[test]
fn migration_upgrades_v2_database_to_v3_preserving_data() {
    let temp_dir = std::env::temp_dir().join(format!("branchtrace-v2-upgrade-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).unwrap();
    let db_path = temp_dir.join("v2.sqlite3");

    {
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        conn.execute_batch(include_str!("../../migrations/001_initial.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../../migrations/002_daily_plan.sql"))
            .unwrap();
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 2);
        let now = now_utc();
        conn.execute(
            "INSERT INTO projects(id,parent_id,title,status,completed_date,sort_order,version,created_at,updated_at) VALUES(?1,NULL,?2,'completed','2026-10-01',1024,0,?3,?3)",
            params!["p-v2", "Legacy Completed Project", now],
        )
        .unwrap();
    }

    let upgraded = initialize_connection(&db_path).unwrap();
    let version: i64 = upgraded
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert_eq!(version, 3);

    let record = project_record_by_id(&upgraded, "p-v2", false)
        .unwrap()
        .unwrap();
    assert_eq!(record.archived_at, None);
    assert!(!record.archive_exempt);

    drop(upgraded);
    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn auto_archive_completed_projects_enforces_strict_subtree_safety_and_preserves_calendar_history() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let old_date = NaiveDate::from_ymd_opt(2026, 10, 20).unwrap(); // 41 days ago
    let cutoff_exact = NaiveDate::from_ymd_opt(2026, 10, 31).unwrap(); // 30 days ago
    let recent_date = NaiveDate::from_ymd_opt(2026, 11, 10).unwrap(); // 20 days ago

    // 1) Standalone old completed root -> eligible
    let old_root = create_project(&mut connection, "Old Root", None).unwrap();
    set_project_progress_on(
        &mut connection,
        &old_root.id,
        Some("2026-10-18".into()),
        true,
        old_root.version,
        today,
    )
    .unwrap();
    let old_root = set_project_terminal_on(
        &mut connection,
        &old_root.id,
        old_root.version + 1,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();

    // 2) Active root with old completed subproject + recent completed subproject + old canceled subproject
    let active_parent = create_project(&mut connection, "Active Parent", None).unwrap();
    let old_child =
        create_project(&mut connection, "Old Sub", Some(active_parent.id.clone())).unwrap();
    let old_child = set_project_terminal_on(
        &mut connection,
        &old_child.id,
        old_child.version,
        TerminalStatus::Completed,
        cutoff_exact,
    )
    .unwrap();
    let recent_child = create_project(
        &mut connection,
        "Recent Sub",
        Some(active_parent.id.clone()),
    )
    .unwrap();
    let recent_child = set_project_terminal_on(
        &mut connection,
        &recent_child.id,
        recent_child.version,
        TerminalStatus::Completed,
        recent_date,
    )
    .unwrap();
    let old_canceled = create_project(
        &mut connection,
        "Old Canceled",
        Some(active_parent.id.clone()),
    )
    .unwrap();
    let old_canceled = set_project_terminal_on(
        &mut connection,
        &old_canceled.id,
        old_canceled.version,
        TerminalStatus::Canceled,
        old_date,
    )
    .unwrap();

    // 3) Old completed parent with an active child -> parent is protected
    let protected_active_parent =
        create_project(&mut connection, "Old Parent With Active Child", None).unwrap();
    let protected_active_parent = set_project_terminal_on(
        &mut connection,
        &protected_active_parent.id,
        protected_active_parent.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    let active_descendant = create_project(
        &mut connection,
        "Still Active Child",
        Some(protected_active_parent.id.clone()),
    )
    .unwrap();

    // 4) Old completed parent with one recent completed child + one old completed child:
    //    old child archives individually, parent stays protected until recent child ages out.
    let protected_recent_parent =
        create_project(&mut connection, "Old Parent With Recent Child", None).unwrap();
    let protected_recent_parent = set_project_terminal_on(
        &mut connection,
        &protected_recent_parent.id,
        protected_recent_parent.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    let child_recent = create_project(
        &mut connection,
        "Child Recent",
        Some(protected_recent_parent.id.clone()),
    )
    .unwrap();
    let child_recent = set_project_terminal_on(
        &mut connection,
        &child_recent.id,
        child_recent.version,
        TerminalStatus::Completed,
        recent_date,
    )
    .unwrap();
    let child_old = create_project(
        &mut connection,
        "Child Old",
        Some(protected_recent_parent.id.clone()),
    )
    .unwrap();
    let child_old = set_project_terminal_on(
        &mut connection,
        &child_old.id,
        child_old.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();

    // 5) Old completed parent where ALL children are old completed -> whole subtree archives!
    let full_old_parent = create_project(&mut connection, "Full Old Tree", None).unwrap();
    let full_old_parent = set_project_terminal_on(
        &mut connection,
        &full_old_parent.id,
        full_old_parent.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    let full_old_child = create_project(
        &mut connection,
        "Full Old Child",
        Some(full_old_parent.id.clone()),
    )
    .unwrap();
    let full_old_child = set_project_terminal_on(
        &mut connection,
        &full_old_child.id,
        full_old_child.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();

    let preview = preview_auto_archive_completed_on(&connection, 30, today).unwrap();
    assert_eq!(preview.cutoff_date, "2026-10-31");
    // Eligible: old_root (root), old_child (sub), child_old (sub), full_old_parent (root), full_old_child (sub)
    assert_eq!(preview.eligible_project_count, 5);
    assert_eq!(preview.eligible_root_count, 2);
    assert_eq!(preview.eligible_subproject_count, 3);
    // Protected parents: protected_active_parent, protected_recent_parent
    assert_eq!(preview.protected_parent_count, 2);

    // Retention 0 returns empty preview & archives nothing.
    let disabled = preview_auto_archive_completed_on(&connection, 0, today).unwrap();
    assert_eq!(disabled.eligible_project_count, 0);

    let archived = archive_expired_completed_projects_on(&mut connection, 30, today).unwrap();
    assert_eq!(archived.archived_project_count, 5);
    assert_eq!(archived.cutoff_date, "2026-10-31");

    let tree = get_project_tree_on(&connection, today).unwrap();
    let is_archived = |id: &str| {
        tree.iter()
            .find(|p| p.id == id)
            .unwrap()
            .archived_at
            .is_some()
    };
    assert!(is_archived(&old_root.id));
    assert!(is_archived(&old_child.id));
    assert!(is_archived(&child_old.id));
    assert!(is_archived(&full_old_parent.id));
    assert!(is_archived(&full_old_child.id));

    assert!(!is_archived(&active_parent.id));
    assert!(!is_archived(&recent_child.id));
    assert!(!is_archived(&old_canceled.id));
    assert!(!is_archived(&protected_active_parent.id));
    assert!(!is_archived(&active_descendant.id));
    assert!(!is_archived(&protected_recent_parent.id));
    assert!(!is_archived(&child_recent.id));

    // Calendar month & range history MUST still include archived projects and their progress logs!
    let oct = get_month_calendar_on(&connection, "2026-10", today).unwrap();
    let oct_20 = oct.days.iter().find(|d| d.date == "2026-10-20").unwrap();
    assert!(oct_20
        .completed_projects
        .iter()
        .any(|p| p.project_id == old_root.id));
    let oct_18 = oct.days.iter().find(|d| d.date == "2026-10-18").unwrap();
    assert!(oct_18
        .progressed_projects
        .iter()
        .any(|p| p.project_id == old_root.id));

    // Once child_recent ages past 30 days (on 2026-12-10), both child_recent AND protected_recent_parent archive!
    let later = NaiveDate::from_ymd_opt(2026, 12, 10).unwrap();
    let second_pass = archive_expired_completed_projects_on(&mut connection, 30, later).unwrap();
    assert_eq!(second_pass.archived_project_count, 3); // recent_child, child_recent, protected_recent_parent
    assert!(
        project_record_by_id(&connection, &protected_recent_parent.id, false)
            .unwrap()
            .unwrap()
            .archived_at
            .is_some()
    );
}

#[test]
fn manual_archive_unarchive_exemption_restore_and_invariants() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
    let old_date = NaiveDate::from_ymd_opt(2026, 10, 15).unwrap();

    let parent = create_project(&mut connection, "Parent", None).unwrap();
    let child = create_project(&mut connection, "Child", Some(parent.id.clone())).unwrap();

    // Active project cannot be archived.
    assert_eq!(
        archive_project(&mut connection, &parent.id, parent.version)
            .unwrap_err()
            .code,
        ErrorCode::InvalidStatusTransition
    );

    // Completed parent with active child cannot be archived manually.
    let parent = set_project_terminal_on(
        &mut connection,
        &parent.id,
        parent.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    assert_eq!(
        archive_project(&mut connection, &parent.id, parent.version)
            .unwrap_err()
            .code,
        ErrorCode::InvalidStatusTransition
    );

    // Complete child too -> manual archive of parent cascades to child.
    let child = set_project_terminal_on(
        &mut connection,
        &child.id,
        child.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    let parent = archive_project(&mut connection, &parent.id, parent.version).unwrap();
    assert!(parent.archived_at.is_some());
    let child_after = project_record_by_id(&connection, &child.id, false)
        .unwrap()
        .unwrap();
    assert!(child_after.archived_at.is_some());

    // Creating a child under or moving into an archived project is rejected.
    assert_eq!(
        create_project(&mut connection, "Blocked Child", Some(parent.id.clone()))
            .unwrap_err()
            .code,
        ErrorCode::InvalidParent
    );
    let mover = create_project(&mut connection, "Mover", None).unwrap();
    assert_eq!(
        move_project(
            &mut connection,
            &mover.id,
            Some(parent.id.clone()),
            mover.version
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidParent
    );
    assert_eq!(
        move_project(&mut connection, &parent.id, None, parent.version)
            .unwrap_err()
            .code,
        ErrorCode::InvalidStatusTransition
    );

    // Unarchiving child marks child archive_exempt = true AND unarchives archived parent ancestor.
    let unarchived_child =
        unarchive_project(&mut connection, &child.id, child_after.version).unwrap();
    assert!(unarchived_child.archived_at.is_none());
    let parent_after_unarchive = project_record_by_id(&connection, &parent.id, false)
        .unwrap()
        .unwrap();
    assert!(parent_after_unarchive.archived_at.is_none());
    assert!(!parent_after_unarchive.archive_exempt);
    assert!(
        project_record_by_id(&connection, &child.id, false)
            .unwrap()
            .unwrap()
            .archive_exempt
    );

    // Subsequent auto-archive skips BOTH exempt child AND its parent (strict subtree safety)!
    let preview = preview_auto_archive_completed_on(&connection, 30, today).unwrap();
    assert_eq!(preview.eligible_project_count, 0);
    assert_eq!(preview.protected_parent_count, 1);
    let run = archive_expired_completed_projects_on(&mut connection, 30, today).unwrap();
    assert_eq!(run.archived_project_count, 0);

    // Restoring to active clears archive_exempt so future completion re-enters auto-archive lifecycle.
    let active_child =
        restore_project(&mut connection, &child.id, unarchived_child.version).unwrap();
    assert_eq!(active_child.status, ItemStatus::Active);
    assert!(
        !project_record_by_id(&connection, &child.id, false)
            .unwrap()
            .unwrap()
            .archive_exempt
    );
    let recompleted = set_project_terminal_on(
        &mut connection,
        &child.id,
        active_child.version,
        TerminalStatus::Completed,
        today,
    )
    .unwrap();
    let _ = update_project_terminal_date_on(
        &mut connection,
        &child.id,
        "2026-10-15",
        recompleted.version,
        today,
    )
    .unwrap();
    let eligible_again = preview_auto_archive_completed_on(&connection, 30, today).unwrap();
    assert_eq!(eligible_again.eligible_project_count, 2);
}

#[test]
fn reorder_siblings_and_trash_restore_respect_archived_projects() {
    let mut connection = test_connection();
    let old_date = NaiveDate::from_ymd_opt(2026, 10, 1).unwrap();

    let a = create_project(&mut connection, "Alpha", None).unwrap();
    let b = create_project(&mut connection, "Beta Archived", None).unwrap();
    let c = create_project(&mut connection, "Gamma", None).unwrap();

    let b = set_project_terminal_on(
        &mut connection,
        &b.id,
        b.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    let _b = archive_project(&mut connection, &b.id, b.version).unwrap();

    // Reordering visible siblings [c, a] succeeds even though archived sibling `b` exists at the same level.
    let reordered =
        reorder_project_siblings(&mut connection, None, vec![c.id.clone(), a.id.clone()]).unwrap();
    assert_eq!(reordered.len(), 2);
    assert_eq!(reordered[0].id, c.id);
    assert_eq!(reordered[1].id, a.id);

    // Trashing a child, archiving its completed parent, then restoring child from Trash unarchives the parent.
    let parent = create_project(&mut connection, "Parent Done", None).unwrap();
    let child = create_project(&mut connection, "Child Trashed", Some(parent.id.clone())).unwrap();
    let trash_entry = trash_project(&mut connection, &child.id).unwrap();
    let parent = set_project_terminal_on(
        &mut connection,
        &parent.id,
        parent.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    let parent = archive_project(&mut connection, &parent.id, parent.version).unwrap();
    assert!(parent.archived_at.is_some());

    restore_trash_entry(&mut connection, &trash_entry.id).unwrap();
    let parent_after = project_record_by_id(&connection, &parent.id, false)
        .unwrap()
        .unwrap();
    assert!(parent_after.archived_at.is_none());
}

#[test]
fn time_zone_validation_dateline_today_dst_and_backup_stamp() {
    assert_eq!(validate_time_zone("system").unwrap(), "system");
    assert_eq!(validate_time_zone("UTC").unwrap(), "UTC");
    assert_eq!(
        validate_time_zone("Asia/Shanghai").unwrap(),
        "Asia/Shanghai"
    );
    assert_eq!(
        validate_time_zone("America/Los_Angeles").unwrap(),
        "America/Los_Angeles"
    );
    assert_eq!(
        validate_time_zone("Not/A_Real_Zone").unwrap_err().code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        validate_time_zone("   ").unwrap_err().code,
        ErrorCode::InvalidInput
    );

    assert_eq!(format_offset_label(0), "UTC");
    assert_eq!(format_offset_label(8 * 3600), "UTC+8");
    assert_eq!(format_offset_label(-7 * 3600), "UTC-7");
    assert_eq!(format_offset_label(5 * 3600 + 30 * 60), "UTC+5:30");

    // 2026-06-15T22:30:00Z -> 2026-06-15 15:30 PDT (UTC-7) in Los Angeles, 2026-06-16 06:30 CST (UTC+8) in Shanghai.
    let summer_utc = chrono::DateTime::parse_from_rfc3339("2026-06-15T22:30:00Z")
        .unwrap()
        .with_timezone(&Utc);
    assert_eq!(
        today_in_time_zone_at("America/Los_Angeles", summer_utc),
        NaiveDate::from_ymd_opt(2026, 6, 15).unwrap()
    );
    assert_eq!(
        today_in_time_zone_at("Asia/Shanghai", summer_utc),
        NaiveDate::from_ymd_opt(2026, 6, 16).unwrap()
    );
    assert_eq!(
        format_backup_stamp_in_tz("Asia/Shanghai", summer_utc),
        "20260616-063000"
    );
    let la_summer = clock_context_for_at(WeekStartDay::Monday, "America/Los_Angeles", summer_utc);
    assert_eq!(la_summer.today, "2026-06-15");
    assert_eq!(la_summer.time_zone_id, "America/Los_Angeles");
    assert_eq!(la_summer.time_zone_offset, "UTC-7");
    assert_eq!(la_summer.configured_time_zone, "America/Los_Angeles");

    // Winter DST check: 2026-01-15T22:30:00Z -> America/Los_Angeles is PST (UTC-8).
    let winter_utc = chrono::DateTime::parse_from_rfc3339("2026-01-15T22:30:00Z")
        .unwrap()
        .with_timezone(&Utc);
    let la_winter = clock_context_for_at(WeekStartDay::Monday, "America/Los_Angeles", winter_utc);
    assert_eq!(la_winter.time_zone_offset, "UTC-8");
}

#[test]
fn configured_time_zone_drives_app_today_and_validation() {
    let mut connection = test_connection();
    update_app_settings(
        &mut connection,
        AppSettingsPatch {
            time_zone: Some("Pacific/Kiritimati".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let expected_today = today_in_time_zone_at("Pacific/Kiritimati", Utc::now());
    assert_eq!(app_today(&connection), expected_today);

    // Invalid time zone patch fails cleanly without changing stored setting.
    assert_eq!(
        update_app_settings(
            &mut connection,
            AppSettingsPatch {
                time_zone: Some("Mars/Olympus_Mons".into()),
                ..Default::default()
            },
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        get_app_settings(&connection).unwrap().time_zone,
        "Pacific/Kiritimati"
    );
}

#[test]
fn backup_v3_roundtrip_preserves_archive_and_timezone_and_imports_v2_backup() {
    let mut connection = test_connection();
    let old_date = NaiveDate::from_ymd_opt(2026, 10, 10).unwrap();
    let p_archived = create_project(&mut connection, "Archived Done", None).unwrap();
    let p_archived = set_project_terminal_on(
        &mut connection,
        &p_archived.id,
        p_archived.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    let p_archived = archive_project(&mut connection, &p_archived.id, p_archived.version).unwrap();

    let p_exempt = create_project(&mut connection, "Unarchived Exempt", None).unwrap();
    let p_exempt = set_project_terminal_on(
        &mut connection,
        &p_exempt.id,
        p_exempt.version,
        TerminalStatus::Completed,
        old_date,
    )
    .unwrap();
    let p_exempt = archive_project(&mut connection, &p_exempt.id, p_exempt.version).unwrap();
    let _p_exempt = unarchive_project(&mut connection, &p_exempt.id, p_exempt.version).unwrap();

    update_app_settings(
        &mut connection,
        AppSettingsPatch {
            time_zone: Some("Asia/Tokyo".into()),
            completed_project_auto_archive_days: Some(90),
            ..Default::default()
        },
    )
    .unwrap();

    let exported = export_json_backup(&connection, "1.3.0").unwrap();
    assert_eq!(exported.schema_version, 3);
    assert_eq!(exported.settings.time_zone, "Asia/Tokyo");
    assert_eq!(exported.settings.completed_project_auto_archive_days, 90);

    let mut fresh = test_connection();
    import_json_backup(&mut fresh, None, exported.clone()).unwrap();
    let restored_archived = project_record_by_id(&fresh, &p_archived.id, false)
        .unwrap()
        .unwrap();
    assert!(restored_archived.archived_at.is_some());
    assert!(!restored_archived.archive_exempt);
    let restored_exempt = project_record_by_id(&fresh, &p_exempt.id, false)
        .unwrap()
        .unwrap();
    assert!(restored_exempt.archived_at.is_none());
    assert!(restored_exempt.archive_exempt);
    let restored_settings = get_app_settings(&fresh).unwrap();
    assert_eq!(restored_settings.time_zone, "Asia/Tokyo");
    assert_eq!(restored_settings.completed_project_auto_archive_days, 90);
    assert_eq!(
        get_storage_info(&fresh, None)
            .unwrap()
            .archived_project_count,
        1
    );

    // Reject backup with invalid archive invariant (active project carrying archivedAt).
    let mut bad = exported.clone();
    bad.projects[0].status = ItemStatus::Active;
    bad.projects[0].completed_date = None;
    bad.projects[0].archived_at = Some(now_utc());
    assert_eq!(
        import_json_backup(&mut fresh, None, bad).unwrap_err().code,
        ErrorCode::InvalidInput
    );

    // Simulate a legacy v2 backup JSON missing archivedAt, archiveExempt, timeZone, completedProjectAutoArchiveDays.
    let mut v2_value = serde_json::to_value(&exported).unwrap();
    let obj = v2_value.as_object_mut().unwrap();
    obj.insert("schemaVersion".into(), serde_json::json!(2));
    for proj in obj
        .get_mut("projects")
        .unwrap()
        .as_array_mut()
        .unwrap()
        .iter_mut()
    {
        let p_obj = proj.as_object_mut().unwrap();
        p_obj.remove("archivedAt");
        p_obj.remove("archiveExempt");
    }
    let s_obj = obj.get_mut("settings").unwrap().as_object_mut().unwrap();
    s_obj.remove("timeZone");
    s_obj.remove("completedProjectAutoArchiveDays");
    let v2_snapshot: crate::models::BackupSnapshotDto = serde_json::from_value(v2_value).unwrap();
    import_json_backup(&mut fresh, None, v2_snapshot).unwrap();
    let v2_settings = get_app_settings(&fresh).unwrap();
    assert_eq!(v2_settings.time_zone, "system");
    assert_eq!(v2_settings.completed_project_auto_archive_days, 30);
}

#[test]
fn month_calendar_includes_future_plan_entries_in_sort_order() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 6, 10).unwrap();
    let future_date = "2026-06-15";

    let parent = create_project(&mut connection, "Alpha", None).unwrap();
    let child_a = create_project(&mut connection, "First Child", Some(parent.id.clone())).unwrap();
    let child_b = create_project(&mut connection, "Second Child", Some(parent.id.clone())).unwrap();

    add_projects_to_plan_on(
        &mut connection,
        Some(future_date.into()),
        vec![child_b.id.clone(), child_a.id.clone()],
        today,
    )
    .unwrap();

    let cal = get_month_calendar_on(&connection, "2026-06", today).unwrap();
    let day = cal.days.iter().find(|d| d.date == future_date).unwrap();
    let ids: Vec<&str> = day
        .planned_projects
        .iter()
        .map(|item| item.project_id.as_str())
        .collect();
    assert_eq!(ids, vec![child_b.id.as_str(), child_a.id.as_str()]);
    assert_eq!(day.planned_projects[0].parent_path, vec!["Alpha"]);

    // Reorder and verify calendar respects the new sort_order.
    reorder_daily_plan_on(
        &mut connection,
        Some(future_date.into()),
        vec![child_a.id.clone(), child_b.id.clone()],
        today,
    )
    .unwrap();
    let cal_after = get_month_calendar_on(&connection, "2026-06", today).unwrap();
    let day_after = cal_after
        .days
        .iter()
        .find(|d| d.date == future_date)
        .unwrap();
    let ids_after: Vec<&str> = day_after
        .planned_projects
        .iter()
        .map(|item| item.project_id.as_str())
        .collect();
    assert_eq!(ids_after, vec![child_a.id.as_str(), child_b.id.as_str()]);
}

#[test]
fn month_calendar_includes_past_plan_entries_and_archived_projects() {
    let mut connection = test_connection();
    let past = NaiveDate::from_ymd_opt(2026, 5, 10).unwrap();
    let today = NaiveDate::from_ymd_opt(2026, 6, 10).unwrap();

    let p = create_project(&mut connection, "Archived Planned", None).unwrap();
    add_projects_to_plan_on(
        &mut connection,
        Some("2026-05-10".into()),
        vec![p.id.clone()],
        past,
    )
    .unwrap();
    let p = set_project_progress_on(
        &mut connection,
        &p.id,
        Some("2026-05-10".into()),
        true,
        p.version,
        past,
    )
    .unwrap();
    let p = set_project_terminal_on(
        &mut connection,
        &p.id,
        p.version,
        TerminalStatus::Completed,
        past,
    )
    .unwrap();
    let _p = archive_project(&mut connection, &p.id, p.version).unwrap();

    let cal = get_month_calendar_on(&connection, "2026-05", today).unwrap();
    let day = cal.days.iter().find(|d| d.date == "2026-05-10").unwrap();
    assert_eq!(day.planned_projects.len(), 1);
    assert_eq!(day.planned_projects[0].project_id, p.id);
    // Same project in both completed and planned must NOT get a bogus short_id.
    assert_eq!(day.planned_projects[0].short_id, None);
    assert_eq!(day.completed_projects[0].short_id, None);
}

#[test]
fn month_calendar_excludes_soft_deleted_planned_projects() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 6, 10).unwrap();
    let future_date = "2026-06-18";

    let keep = create_project(&mut connection, "Keep", None).unwrap();
    let drop_me = create_project(&mut connection, "Drop", None).unwrap();
    add_projects_to_plan_on(
        &mut connection,
        Some(future_date.into()),
        vec![keep.id.clone(), drop_me.id.clone()],
        today,
    )
    .unwrap();
    trash_project(&mut connection, &drop_me.id).unwrap();

    let cal = get_month_calendar_on(&connection, "2026-06", today).unwrap();
    let day = cal.days.iter().find(|d| d.date == future_date).unwrap();
    let ids: Vec<&str> = day
        .planned_projects
        .iter()
        .map(|item| item.project_id.as_str())
        .collect();
    assert_eq!(ids, vec![keep.id.as_str()]);
}

#[test]
fn daily_range_includes_planned_projects() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 6, 10).unwrap();
    let p = create_project(&mut connection, "Range Planned", None).unwrap();
    add_projects_to_plan_on(
        &mut connection,
        Some("2026-06-12".into()),
        vec![p.id.clone()],
        today,
    )
    .unwrap();

    let range = get_daily_range_on(&connection, "2026-06-10", "2026-06-14", today).unwrap();
    let day = range.days.iter().find(|d| d.date == "2026-06-12").unwrap();
    assert_eq!(day.planned_projects.len(), 1);
    assert_eq!(day.planned_projects[0].project_id, p.id);

    let week = get_daily_week_on(&connection, "2026-06-08", today).unwrap();
    let week_day = week.days.iter().find(|d| d.date == "2026-06-12").unwrap();
    assert_eq!(week_day.planned_projects.len(), 1);
    assert_eq!(week_day.planned_projects[0].project_id, p.id);
}

#[test]
fn planned_projects_share_short_ids_with_progress_items() {
    let mut connection = test_connection();
    let today = NaiveDate::from_ymd_opt(2026, 6, 10).unwrap();
    let date_str = "2026-06-10";

    let parent = create_project(&mut connection, "Group", None).unwrap();
    let p1 = create_project(&mut connection, "Duplicate", Some(parent.id.clone())).unwrap();
    let p2 = create_project(&mut connection, "Duplicate", Some(parent.id.clone())).unwrap();

    // p1 is progressed today; p2 is planned today (without progress).
    set_project_progress_on(
        &mut connection,
        &p1.id,
        Some(date_str.into()),
        true,
        p1.version,
        today,
    )
    .unwrap();
    add_projects_to_plan_on(
        &mut connection,
        Some(date_str.into()),
        vec![p2.id.clone()],
        today,
    )
    .unwrap();

    let cal = get_month_calendar_on(&connection, "2026-06", today).unwrap();
    let day = cal.days.iter().find(|d| d.date == date_str).unwrap();
    assert_eq!(day.progressed_projects.len(), 1);
    assert_eq!(day.planned_projects.len(), 1);
    assert!(day.progressed_projects[0].short_id.is_some());
    assert!(day.planned_projects[0].short_id.is_some());
    assert_ne!(
        day.progressed_projects[0].short_id,
        day.planned_projects[0].short_id
    );
}

fn test_connection() -> Connection {
    initialize_in_memory().unwrap()
}
