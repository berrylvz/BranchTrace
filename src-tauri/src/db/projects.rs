use super::repo::{
    load_planned_project_ids_on_date, load_progress_map, load_project_progress_dates,
    load_project_progress_month, load_project_records, load_upcoming_plan_dates, next_project_sort,
    project_dto, project_dto_by_id, project_dto_from_dates, project_parent_path,
    project_record_by_id, require_project, require_project_version, tree_order,
};
use super::settings::validate_completed_project_auto_archive_days;
use super::support::{
    app_today, check_reorder_membership, check_version, date_string, db_error, now_utc, parse_date,
    parse_month, validate_title, with_write_tx,
};
use crate::models::{
    ApiError, CompletedArchivePreviewDto, CompletedArchiveResultDto, ErrorCode, ItemStatus,
    ProjectDetailDto, ProjectDto, ProjectRecord, TerminalStatus,
};
use chrono::{Duration, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

fn ensure_terminal_date_not_before_progress(
    tx: &Transaction<'_>,
    project_id: &str,
    terminal_date: &str,
) -> Result<(), ApiError> {
    let latest: Option<String> = tx
        .query_row(
            "SELECT MAX(progress_date) FROM progress_records WHERE project_id=?1",
            params![project_id],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    if let Some(last) = latest.as_deref().filter(|last| *last > terminal_date) {
        return Err(ApiError::new(
            ErrorCode::TerminalDateBeforeProgress,
            format!(
                "End date cannot be earlier than the latest progress date ({last}). Remove later progress entries first."
            ),
        )
        .with_details(serde_json::json!({ "latestProgressDate": last })));
    }
    Ok(())
}

pub(super) fn get_project_tree_on(
    connection: &Connection,
    today: NaiveDate,
) -> Result<Vec<ProjectDto>, ApiError> {
    let records = load_project_records(connection, false)?;
    let progress = load_progress_map(connection)?;
    let ordered = tree_order(&records);
    let today_str = date_string(today);
    let planned_today_ids = load_planned_project_ids_on_date(connection, &today_str)?;
    Ok(ordered
        .iter()
        .map(|record| project_dto(record, &progress, &planned_today_ids, &today_str))
        .collect())
}

pub(crate) fn get_project_tree(connection: &Connection) -> Result<Vec<ProjectDto>, ApiError> {
    get_project_tree_on(connection, app_today(connection))
}

pub(crate) fn get_project_detail(
    connection: &Connection,
    project_id: &str,
) -> Result<ProjectDetailDto, ApiError> {
    let records = load_project_records(connection, false)?;
    let by_id: HashMap<&str, &ProjectRecord> = records
        .iter()
        .map(|record| (record.id.as_str(), record))
        .collect();
    let record = by_id
        .get(project_id)
        .copied()
        .ok_or_else(|| ApiError::new(ErrorCode::NotFound, "Project not found"))?;
    let dates = load_project_progress_dates(connection, project_id)?;
    let parent_path = project_parent_path(record, &by_id)?;
    let today_str = date_string(app_today(connection));
    let upcoming_plan_dates = load_upcoming_plan_dates(connection, project_id, &today_str)?;
    let planned_today = upcoming_plan_dates.iter().any(|date| date == &today_str);
    Ok(ProjectDetailDto {
        project: project_dto_from_dates(record, &dates, &today_str, planned_today),
        parent_path,
        progress_dates: dates,
        upcoming_plan_dates,
    })
}

pub(crate) fn get_project_progress_month(
    connection: &Connection,
    project_id: &str,
    month: &str,
) -> Result<Vec<String>, ApiError> {
    parse_month(month)?;
    require_project(connection, project_id)?;
    load_project_progress_month(connection, project_id, month)
}

pub(crate) fn create_project(
    connection: &mut Connection,
    title: &str,
    parent_id: Option<String>,
) -> Result<ProjectDto, ApiError> {
    let title = validate_title(title)?;
    let today_str = date_string(app_today(connection));
    with_write_tx(connection, |tx| {
        if let Some(parent) = parent_id.as_deref() {
            let parent_record = project_record_by_id(tx, parent, false)?.ok_or_else(|| {
                ApiError::new(
                    ErrorCode::InvalidParent,
                    "Parent project does not exist or is in Trash",
                )
            })?;
            if parent_record.archived_at.is_some() {
                return Err(ApiError::new(
                    ErrorCode::InvalidParent,
                    "Unarchive the parent project before adding subprojects",
                ));
            }
        }
        let sort_order = next_project_sort(tx, parent_id.as_deref())?;
        let id = Uuid::new_v4().to_string();
        let now = now_utc();
        tx.execute(
            "INSERT INTO projects(id,parent_id,title,status,sort_order,version,created_at,updated_at) VALUES(?1,?2,?3,'active',?4,0,?5,?5)",
            params![id, parent_id, title, sort_order, now],
        )
        .map_err(db_error)?;
        tx.execute(
            "INSERT INTO project_ui_states(project_id,is_expanded) VALUES(?1,1)",
            params![id],
        )
        .map_err(db_error)?;
        project_dto_by_id(tx, &id, &today_str)
    })
}

pub(crate) fn rename_project(
    connection: &mut Connection,
    project_id: &str,
    title: &str,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    let title = validate_title(title)?;
    let today_str = date_string(app_today(connection));
    with_write_tx(connection, |tx| {
        require_project_version(tx, project_id, expected_version)?;
        let now = now_utc();
        tx.execute(
            "UPDATE projects SET title=?1,version=version+1,updated_at=?2 WHERE id=?3 AND deleted_at IS NULL",
            params![title, now, project_id],
        )
        .map_err(db_error)?;
        project_dto_by_id(tx, project_id, &today_str)
    })
}

pub(crate) fn set_project_expanded(
    connection: &mut Connection,
    project_id: &str,
    is_expanded: bool,
) -> Result<ProjectDto, ApiError> {
    let today_str = date_string(app_today(connection));
    with_write_tx(connection, |tx| {
        require_project(tx, project_id)?;
        tx.execute(
            "INSERT INTO project_ui_states(project_id,is_expanded) VALUES(?1,?2) ON CONFLICT(project_id) DO UPDATE SET is_expanded=excluded.is_expanded",
            params![project_id, is_expanded],
        )
        .map_err(db_error)?;
        project_dto_by_id(tx, project_id, &today_str)
    })
}

pub(crate) fn set_all_projects_expanded(
    connection: &mut Connection,
    is_expanded: bool,
) -> Result<Vec<ProjectDto>, ApiError> {
    let today = app_today(connection);
    with_write_tx(connection, |tx| {
        tx.execute(
            "INSERT INTO project_ui_states(project_id,is_expanded) SELECT id,?1 FROM projects WHERE deleted_at IS NULL ON CONFLICT(project_id) DO UPDATE SET is_expanded=excluded.is_expanded",
            params![is_expanded],
        )
        .map_err(db_error)?;
        get_project_tree_on(tx, today)
    })
}

pub(crate) fn reorder_project_siblings(
    connection: &mut Connection,
    parent_id: Option<String>,
    ordered_ids: Vec<String>,
) -> Result<Vec<ProjectDto>, ApiError> {
    let today_str = date_string(app_today(connection));
    with_write_tx(connection, |tx| {
        let records = load_project_records(tx, false)?;
        let current: Vec<String> = records
            .iter()
            .filter(|record| record.parent_id == parent_id && record.archived_at.is_none())
            .map(|record| record.id.clone())
            .collect();
        check_reorder_membership(
            &current,
            &ordered_ids,
            "Reorder list must include all projects in the same level",
        )?;
        let now = now_utc();
        for (index, id) in ordered_ids.iter().enumerate() {
            tx.execute(
                "UPDATE projects SET sort_order=?1,version=version+1,updated_at=?2 WHERE id=?3 AND deleted_at IS NULL",
                params![(index as i64 + 1) * 1024, now, id],
            )
            .map_err(db_error)?;
        }
        let progress = load_progress_map(tx)?;
        let planned_today_ids = load_planned_project_ids_on_date(tx, &today_str)?;
        let mut result = Vec::new();
        for id in ordered_ids {
            if let Some(record) = project_record_by_id(tx, &id, false)? {
                result.push(project_dto(
                    &record,
                    &progress,
                    &planned_today_ids,
                    &today_str,
                ));
            }
        }
        Ok(result)
    })
}

pub(crate) fn move_project(
    connection: &mut Connection,
    project_id: &str,
    target_parent_id: Option<String>,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    let today_str = date_string(app_today(connection));
    with_write_tx(connection, |tx| {
        let records = load_project_records(tx, false)?;
        let by_id: HashMap<&str, &ProjectRecord> = records
            .iter()
            .map(|record| (record.id.as_str(), record))
            .collect();
        let source = by_id
            .get(project_id)
            .copied()
            .ok_or_else(|| ApiError::new(ErrorCode::NotFound, "Project not found"))?;
        check_version(expected_version, source.version)?;
        if source.archived_at.is_some() {
            return Err(ApiError::new(
                ErrorCode::InvalidStatusTransition,
                "Unarchive the project before moving it",
            ));
        }
        if let Some(target) = target_parent_id.as_deref() {
            let target_record = by_id.get(target).copied().ok_or_else(|| {
                ApiError::new(
                    ErrorCode::InvalidParent,
                    "Target project does not exist or is in Trash",
                )
            })?;
            if target_record.archived_at.is_some() {
                return Err(ApiError::new(
                    ErrorCode::InvalidParent,
                    "Unarchive the target parent project before moving projects into it",
                ));
            }
            let mut current = Some(target);
            let mut visited = HashSet::new();
            while let Some(id) = current {
                if id == project_id {
                    return Err(ApiError::new(
                        ErrorCode::InvalidParent,
                        "Cannot move a project into itself or its descendants",
                    ));
                }
                if !visited.insert(id) {
                    return Err(ApiError::new(
                        ErrorCode::DbError,
                        "Project tree contains a cycle",
                    ));
                }
                current = by_id.get(id).and_then(|record| record.parent_id.as_deref());
            }
        }
        let sort_order = next_project_sort(tx, target_parent_id.as_deref())?;
        tx.execute(
            "UPDATE projects SET parent_id=?1,sort_order=?2,version=version+1,updated_at=?3 WHERE id=?4 AND deleted_at IS NULL",
            params![target_parent_id, sort_order, now_utc(), project_id],
        )
        .map_err(db_error)?;
        project_dto_by_id(tx, project_id, &today_str)
    })
}

pub(super) fn set_project_progress_on(
    connection: &mut Connection,
    project_id: &str,
    requested_date: Option<String>,
    present: bool,
    expected_version: i64,
    today: NaiveDate,
) -> Result<ProjectDto, ApiError> {
    let today_str = date_string(today);
    with_write_tx(connection, |tx| {
        let record = require_project_version(tx, project_id, expected_version)?;
        let (parsed, date) = match requested_date {
            Some(value) => (parse_date(&value)?, value),
            None => (today, today_str.clone()),
        };
        let now = now_utc();
        let changed = if present {
            if record.status != ItemStatus::Active {
                return Err(ApiError::new(
                    ErrorCode::InvalidStatusTransition,
                    "Cannot log new progress for a completed or canceled project",
                ));
            }
            if parsed > today {
                return Err(ApiError::new(
                    ErrorCode::FutureDateForbidden,
                    "Cannot log progress for a future date",
                ));
            }
            tx.execute(
                "INSERT OR IGNORE INTO progress_records(project_id,progress_date,created_at) VALUES(?1,?2,?3)",
                params![project_id, date, now],
            )
            .map_err(db_error)?
                > 0
        } else {
            tx.execute(
                "DELETE FROM progress_records WHERE project_id=?1 AND progress_date=?2",
                params![project_id, date],
            )
            .map_err(db_error)?
                > 0
        };
        if changed {
            tx.execute(
                "UPDATE projects SET version=version+1,updated_at=?1 WHERE id=?2",
                params![now, project_id],
            )
            .map_err(db_error)?;
        }
        project_dto_by_id(tx, project_id, &today_str)
    })
}

pub(crate) fn set_project_progress(
    connection: &mut Connection,
    project_id: &str,
    requested_date: Option<String>,
    present: bool,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    let today = app_today(connection);
    set_project_progress_on(
        connection,
        project_id,
        requested_date,
        present,
        expected_version,
        today,
    )
}

pub(super) fn set_project_terminal_on(
    connection: &mut Connection,
    project_id: &str,
    expected_version: i64,
    target: TerminalStatus,
    today: NaiveDate,
) -> Result<ProjectDto, ApiError> {
    let today_str = date_string(today);
    with_write_tx(connection, |tx| {
        let record = require_project_version(tx, project_id, expected_version)?;
        if record.status != ItemStatus::Active {
            return Err(ApiError::new(
                ErrorCode::InvalidStatusTransition,
                "Only active projects can be completed or canceled",
            ));
        }
        ensure_terminal_date_not_before_progress(tx, project_id, &today_str)?;
        let now = now_utc();
        match target {
            TerminalStatus::Completed => {
                tx.execute(
                    "UPDATE projects SET status='completed',completed_date=?1,canceled_date=NULL,archived_at=NULL,archive_exempt=0,version=version+1,updated_at=?2 WHERE id=?3",
                    params![today_str, now, project_id],
                )
                .map_err(db_error)?;
            }
            TerminalStatus::Canceled => {
                tx.execute(
                    "UPDATE projects SET status='canceled',completed_date=NULL,canceled_date=?1,archived_at=NULL,archive_exempt=0,version=version+1,updated_at=?2 WHERE id=?3",
                    params![today_str, now, project_id],
                )
                .map_err(db_error)?;
            }
        }
        project_dto_by_id(tx, project_id, &today_str)
    })
}

pub(crate) fn set_project_terminal(
    connection: &mut Connection,
    project_id: &str,
    expected_version: i64,
    target: TerminalStatus,
) -> Result<ProjectDto, ApiError> {
    let today = app_today(connection);
    set_project_terminal_on(connection, project_id, expected_version, target, today)
}

pub(super) fn unarchive_archived_ancestors_tx(
    tx: &Transaction<'_>,
    project_id: &str,
    now: &str,
) -> Result<(), ApiError> {
    let mut visited = HashSet::new();
    visited.insert(project_id.to_string());
    let mut current_parent: Option<String> = tx
        .query_row(
            "SELECT parent_id FROM projects WHERE id=?1 AND deleted_at IS NULL",
            params![project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?
        .flatten();

    while let Some(parent_id) = current_parent {
        if !visited.insert(parent_id.clone()) {
            break;
        }
        let parent_row: Option<(Option<String>, Option<String>)> = tx
            .query_row(
                "SELECT parent_id, archived_at FROM projects WHERE id=?1 AND deleted_at IS NULL",
                params![parent_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(db_error)?;
        let Some((next_parent, archived_at)) = parent_row else {
            break;
        };
        if archived_at.is_some() {
            tx.execute(
                "UPDATE projects SET archived_at=NULL,version=version+1,updated_at=?1 WHERE id=?2 AND deleted_at IS NULL",
                params![now, parent_id],
            )
            .map_err(db_error)?;
        }
        current_parent = next_parent;
    }
    Ok(())
}

pub(crate) fn restore_project(
    connection: &mut Connection,
    project_id: &str,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    let today_str = date_string(app_today(connection));
    with_write_tx(connection, |tx| {
        let record = require_project_version(tx, project_id, expected_version)?;
        if record.status == ItemStatus::Active {
            return Err(ApiError::new(
                ErrorCode::InvalidStatusTransition,
                "Project is already active",
            ));
        }
        let now = now_utc();
        tx.execute(
            "UPDATE projects SET status='active',completed_date=NULL,canceled_date=NULL,archived_at=NULL,archive_exempt=0,version=version+1,updated_at=?1 WHERE id=?2",
            params![now, project_id],
        )
        .map_err(db_error)?;
        unarchive_archived_ancestors_tx(tx, project_id, &now)?;
        project_dto_by_id(tx, project_id, &today_str)
    })
}

pub(super) fn update_project_terminal_date_on(
    connection: &mut Connection,
    project_id: &str,
    date: &str,
    expected_version: i64,
    today: NaiveDate,
) -> Result<ProjectDto, ApiError> {
    let requested = parse_date(date)?;
    let today_str = date_string(today);
    with_write_tx(connection, |tx| {
        let record = require_project_version(tx, project_id, expected_version)?;
        if record.status == ItemStatus::Active {
            return Err(ApiError::new(
                ErrorCode::InvalidStatusTransition,
                "Active projects do not have an end date",
            ));
        }
        if requested > today {
            return Err(ApiError::new(
                ErrorCode::FutureDateForbidden,
                "End date cannot be in the future",
            ));
        }
        ensure_terminal_date_not_before_progress(tx, project_id, date)?;
        let now = now_utc();
        match record.status {
            ItemStatus::Completed => {
                tx.execute(
                    "UPDATE projects SET completed_date=?1,version=version+1,updated_at=?2 WHERE id=?3",
                    params![date, now, project_id],
                )
                .map_err(db_error)?;
            }
            ItemStatus::Canceled => {
                tx.execute(
                    "UPDATE projects SET canceled_date=?1,version=version+1,updated_at=?2 WHERE id=?3",
                    params![date, now, project_id],
                )
                .map_err(db_error)?;
            }
            ItemStatus::Active => unreachable!("active status rejected above"),
        }
        project_dto_by_id(tx, project_id, &today_str)
    })
}

pub(crate) fn update_project_terminal_date(
    connection: &mut Connection,
    project_id: &str,
    date: &str,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    let today = app_today(connection);
    update_project_terminal_date_on(connection, project_id, date, expected_version, today)
}

pub(crate) fn archive_project(
    connection: &mut Connection,
    project_id: &str,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    let today_str = date_string(app_today(connection));
    with_write_tx(connection, |tx| {
        let record = require_project_version(tx, project_id, expected_version)?;
        if record.status != ItemStatus::Completed {
            return Err(ApiError::new(
                ErrorCode::InvalidStatusTransition,
                "Only completed projects can be archived",
            ));
        }
        if record.archived_at.is_some() {
            return Err(ApiError::new(
                ErrorCode::InvalidStatusTransition,
                "Project is already archived",
            ));
        }

        let records = load_project_records(tx, false)?;
        let mut children_by_parent: HashMap<&str, Vec<&ProjectRecord>> = HashMap::new();
        for item in &records {
            if let Some(pid) = item.parent_id.as_deref() {
                children_by_parent.entry(pid).or_default().push(item);
            }
        }

        let mut to_archive: Vec<String> = vec![project_id.to_string()];
        let mut visited: HashSet<&str> = HashSet::new();
        visited.insert(project_id);
        let mut stack: Vec<&str> = vec![project_id];
        while let Some(current_id) = stack.pop() {
            if let Some(children) = children_by_parent.get(current_id) {
                for child in children {
                    if !visited.insert(child.id.as_str()) {
                        continue;
                    }
                    if child.archived_at.is_none() {
                        if child.status != ItemStatus::Completed {
                            return Err(ApiError::new(
                                ErrorCode::InvalidStatusTransition,
                                "Cannot archive a project while it has active or canceled subprojects",
                            ));
                        }
                        to_archive.push(child.id.clone());
                    }
                    stack.push(child.id.as_str());
                }
            }
        }

        let now = now_utc();
        for id in &to_archive {
            tx.execute(
                "UPDATE projects SET archived_at=?1,archive_exempt=0,version=version+1,updated_at=?1 WHERE id=?2 AND deleted_at IS NULL",
                params![now, id],
            )
            .map_err(db_error)?;
        }

        project_dto_by_id(tx, project_id, &today_str)
    })
}

pub(crate) fn unarchive_project(
    connection: &mut Connection,
    project_id: &str,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    let today_str = date_string(app_today(connection));
    with_write_tx(connection, |tx| {
        let record = require_project_version(tx, project_id, expected_version)?;
        if record.archived_at.is_none() {
            return Err(ApiError::new(
                ErrorCode::InvalidStatusTransition,
                "Project is not archived",
            ));
        }
        let now = now_utc();
        tx.execute(
            "UPDATE projects SET archived_at=NULL,archive_exempt=1,version=version+1,updated_at=?1 WHERE id=?2 AND deleted_at IS NULL",
            params![now, project_id],
        )
        .map_err(db_error)?;
        unarchive_archived_ancestors_tx(tx, project_id, &now)?;
        project_dto_by_id(tx, project_id, &today_str)
    })
}

struct AutoArchivePlan {
    cutoff_date: String,
    eligible_ids: Vec<String>,
    eligible_root_count: i64,
    eligible_subproject_count: i64,
    protected_parent_count: i64,
}

fn compute_auto_archive_plan(
    records: &[ProjectRecord],
    retention_days: i64,
    today: NaiveDate,
) -> AutoArchivePlan {
    if retention_days <= 0 {
        return AutoArchivePlan {
            cutoff_date: date_string(today),
            eligible_ids: Vec::new(),
            eligible_root_count: 0,
            eligible_subproject_count: 0,
            protected_parent_count: 0,
        };
    }

    let cutoff_date = date_string(today - Duration::days(retention_days));
    let mut by_id: HashMap<&str, &ProjectRecord> = HashMap::with_capacity(records.len());
    let mut children_by_parent: HashMap<Option<&str>, Vec<&ProjectRecord>> = HashMap::new();
    for record in records {
        by_id.insert(record.id.as_str(), record);
        children_by_parent
            .entry(record.parent_id.as_deref())
            .or_default()
            .push(record);
    }

    let mut post_order: Vec<&str> = Vec::with_capacity(records.len());
    let mut visited: HashSet<&str> = HashSet::with_capacity(records.len());
    let mut stack: Vec<(&str, bool)> = Vec::new();
    for record in records {
        let is_root = record
            .parent_id
            .as_deref()
            .is_none_or(|parent_id| !by_id.contains_key(parent_id));
        if is_root {
            stack.push((record.id.as_str(), false));
        }
    }
    while let Some((id, expanded)) = stack.pop() {
        if expanded {
            post_order.push(id);
            continue;
        }
        if !visited.insert(id) {
            continue;
        }
        stack.push((id, true));
        if let Some(children) = children_by_parent.get(&Some(id)) {
            for child in children {
                if !visited.contains(child.id.as_str()) {
                    stack.push((child.id.as_str(), false));
                }
            }
        }
    }
    // Defensive pass for any malformed cyclic components so no row is skipped.
    for record in records {
        if visited.insert(record.id.as_str()) {
            post_order.push(record.id.as_str());
        }
    }

    let mut subtree_ready: HashMap<&str, bool> = HashMap::with_capacity(records.len());
    let mut eligible_ids: Vec<String> = Vec::new();
    let mut eligible_root_count: i64 = 0;
    let mut eligible_subproject_count: i64 = 0;
    let mut protected_parent_count: i64 = 0;

    for id in post_order {
        let record = by_id[id];
        let self_eligible = record.status == ItemStatus::Completed
            && record.archived_at.is_none()
            && !record.archive_exempt
            && record
                .completed_date
                .as_deref()
                .is_some_and(|date| date <= cutoff_date.as_str());
        let all_children_ready = children_by_parent
            .get(&Some(id))
            .map(|children| {
                children.iter().all(|child| {
                    child.archived_at.is_some()
                        || subtree_ready
                            .get(child.id.as_str())
                            .copied()
                            .unwrap_or(false)
                })
            })
            .unwrap_or(true);
        let ready = (record.archived_at.is_some() || self_eligible) && all_children_ready;
        subtree_ready.insert(id, ready);

        if self_eligible {
            if all_children_ready {
                eligible_ids.push(record.id.clone());
                if record.parent_id.is_none() {
                    eligible_root_count += 1;
                } else {
                    eligible_subproject_count += 1;
                }
            } else {
                protected_parent_count += 1;
            }
        }
    }

    AutoArchivePlan {
        cutoff_date,
        eligible_ids,
        eligible_root_count,
        eligible_subproject_count,
        protected_parent_count,
    }
}

pub(super) fn preview_auto_archive_completed_on(
    connection: &Connection,
    retention_days: i64,
    today: NaiveDate,
) -> Result<CompletedArchivePreviewDto, ApiError> {
    let retention_days = validate_completed_project_auto_archive_days(retention_days)?;
    let records = load_project_records(connection, false)?;
    let plan = compute_auto_archive_plan(&records, retention_days, today);
    Ok(CompletedArchivePreviewDto {
        retention_days,
        cutoff_date: plan.cutoff_date,
        eligible_project_count: plan.eligible_ids.len() as i64,
        eligible_root_count: plan.eligible_root_count,
        eligible_subproject_count: plan.eligible_subproject_count,
        protected_parent_count: plan.protected_parent_count,
    })
}

pub(crate) fn preview_auto_archive_completed(
    connection: &Connection,
    retention_days: i64,
) -> Result<CompletedArchivePreviewDto, ApiError> {
    let today = app_today(connection);
    preview_auto_archive_completed_on(connection, retention_days, today)
}

pub(super) fn archive_expired_completed_projects_on(
    connection: &mut Connection,
    retention_days: i64,
    today: NaiveDate,
) -> Result<CompletedArchiveResultDto, ApiError> {
    let retention_days = validate_completed_project_auto_archive_days(retention_days)?;
    if retention_days <= 0 {
        return Ok(CompletedArchiveResultDto {
            archived_project_count: 0,
            cutoff_date: date_string(today),
        });
    }
    with_write_tx(connection, |tx| {
        let records = load_project_records(tx, false)?;
        let plan = compute_auto_archive_plan(&records, retention_days, today);
        if !plan.eligible_ids.is_empty() {
            let now = now_utc();
            for id in &plan.eligible_ids {
                tx.execute(
                    "UPDATE projects SET archived_at=?1,version=version+1,updated_at=?1 WHERE id=?2 AND deleted_at IS NULL AND archived_at IS NULL",
                    params![now, id],
                )
                .map_err(db_error)?;
            }
        }
        Ok(CompletedArchiveResultDto {
            archived_project_count: plan.eligible_ids.len() as i64,
            cutoff_date: plan.cutoff_date,
        })
    })
}

pub(crate) fn archive_expired_completed_projects(
    connection: &mut Connection,
    retention_days: i64,
) -> Result<CompletedArchiveResultDto, ApiError> {
    let today = app_today(connection);
    archive_expired_completed_projects_on(connection, retention_days, today)
}
