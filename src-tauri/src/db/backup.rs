use super::settings::{
    get_app_settings, get_time_zone, validate_app_settings, write_app_settings_tx,
};
use super::support::{
    db_error, format_backup_stamp_in_tz, now_utc, parse_date, query_all, validate_title,
    with_write_tx,
};
use crate::models::{
    ApiError, BackupPlanEntryRecord, BackupProgressRecord, BackupProjectRecord,
    BackupReminderRecord, BackupSnapshotDto, BackupTrashEntryRecord, ErrorCode,
    ImportBackupResultDto, ItemStatus, SqliteBackupResultDto, StorageInfoDto, TrashKind,
};
use chrono::Utc;
use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub(super) const BACKUP_FORMAT: &str = "branchtrace-backup";
pub(super) const BACKUP_SCHEMA_VERSION: i64 = 3;

fn backups_dir_for(db_path: &Path) -> PathBuf {
    db_path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .map(|dir| dir.join("backups"))
        .unwrap_or_else(|| PathBuf::from("backups"))
}

fn sqlite_total_size_bytes(db_path: &Path) -> u64 {
    let mut total = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);
    let base = db_path.as_os_str();
    for suffix in ["-wal", "-shm"] {
        let mut sidecar = base.to_os_string();
        sidecar.push(suffix);
        total = total.saturating_add(
            std::fs::metadata(PathBuf::from(sidecar))
                .map(|m| m.len())
                .unwrap_or(0),
        );
    }
    total
}

pub(crate) fn get_storage_info(
    connection: &Connection,
    db_path: Option<&Path>,
) -> Result<StorageInfoDto, ApiError> {
    let project_count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM projects WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    let active_project_count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM projects WHERE deleted_at IS NULL AND status='active'",
            [],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    let archived_project_count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM projects WHERE deleted_at IS NULL AND archived_at IS NOT NULL",
            [],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    let progress_record_count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM progress_records pr JOIN projects p ON p.id=pr.project_id WHERE p.deleted_at IS NULL",
            [],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    let reminder_count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM reminders WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    let plan_entry_count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM daily_plan_entries e JOIN projects p ON p.id=e.project_id WHERE p.deleted_at IS NULL",
            [],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    let trash_count: i64 = connection
        .query_row("SELECT COUNT(*) FROM trash_entries", [], |row| row.get(0))
        .map_err(db_error)?;
    let schema_version: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(db_error)?;

    let (db_path_str, backups_dir_str, db_size_bytes) = match db_path {
        Some(path) => (
            path.display().to_string(),
            backups_dir_for(path).display().to_string(),
            sqlite_total_size_bytes(path),
        ),
        None => (String::new(), String::new(), 0),
    };

    Ok(StorageInfoDto {
        db_path: db_path_str,
        backups_dir: backups_dir_str,
        db_size_bytes,
        project_count,
        active_project_count,
        archived_project_count,
        progress_record_count,
        reminder_count,
        plan_entry_count,
        trash_count,
        schema_version,
    })
}

pub(crate) fn create_sqlite_backup(
    connection: &Connection,
    db_path: &Path,
    prefix: &str,
) -> Result<SqliteBackupResultDto, ApiError> {
    let dir = backups_dir_for(db_path);
    std::fs::create_dir_all(&dir).map_err(|error| {
        ApiError::new(
            ErrorCode::DbError,
            format!("Unable to create backups directory: {error}"),
        )
    })?;

    let time_zone = get_time_zone(connection)?;
    let stamp = format_backup_stamp_in_tz(&time_zone, Utc::now());
    let short_id = &Uuid::new_v4().simple().to_string()[..6];
    let target = dir.join(format!("{prefix}-{stamp}-{short_id}.sqlite3"));
    let target_str = target.to_str().ok_or_else(|| {
        ApiError::new(
            ErrorCode::DbError,
            "Backup path contains non-UTF-8 characters",
        )
    })?;

    connection
        .execute("VACUUM INTO ?1", params![target_str])
        .map_err(db_error)?;

    let size_bytes = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
    Ok(SqliteBackupResultDto {
        path: target.display().to_string(),
        size_bytes,
        created_at: now_utc(),
    })
}

pub(crate) fn export_json_backup(
    connection: &Connection,
    app_version: &str,
) -> Result<BackupSnapshotDto, ApiError> {
    let projects = query_all(
        connection,
        "SELECT p.id,p.parent_id,p.title,p.status,p.completed_date,p.canceled_date,p.archived_at,p.archive_exempt,p.sort_order,p.version,COALESCE(u.is_expanded,1),p.created_at,p.updated_at,p.deleted_at,p.trash_entry_id
         FROM projects p
         LEFT JOIN project_ui_states u ON u.project_id=p.id
         ORDER BY p.sort_order,p.id",
        [],
        |row| {
            let archive_exempt: i64 = row.get(7)?;
            let expanded: i64 = row.get(10)?;
            Ok(BackupProjectRecord {
                id: row.get(0)?,
                parent_id: row.get(1)?,
                title: row.get(2)?,
                status: row.get(3)?,
                completed_date: row.get(4)?,
                canceled_date: row.get(5)?,
                archived_at: row.get(6)?,
                archive_exempt: archive_exempt != 0,
                sort_order: row.get(8)?,
                version: row.get(9)?,
                is_expanded: expanded != 0,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
                deleted_at: row.get(13)?,
                trash_entry_id: row.get(14)?,
            })
        },
    )?;

    let progress_records = query_all(
        connection,
        "SELECT project_id,progress_date,created_at FROM progress_records ORDER BY progress_date,project_id",
        [],
        |row| {
            Ok(BackupProgressRecord {
                project_id: row.get(0)?,
                progress_date: row.get(1)?,
                created_at: row.get(2)?,
            })
        },
    )?;

    let reminders = query_all(
        connection,
        "SELECT id,title,scheduled_date,status,completed_date,completed_action_at,canceled_date,sort_order,version,created_at,updated_at,deleted_at,trash_entry_id
         FROM reminders
         ORDER BY scheduled_date,sort_order,id",
        [],
        |row| {
            Ok(BackupReminderRecord {
                id: row.get(0)?,
                title: row.get(1)?,
                scheduled_date: row.get(2)?,
                status: row.get(3)?,
                completed_date: row.get(4)?,
                completed_action_at: row.get(5)?,
                canceled_date: row.get(6)?,
                sort_order: row.get(7)?,
                version: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
                deleted_at: row.get(11)?,
                trash_entry_id: row.get(12)?,
            })
        },
    )?;

    let daily_plan_entries = query_all(
        connection,
        "SELECT project_id,plan_date,sort_order,created_at
         FROM daily_plan_entries
         ORDER BY plan_date,sort_order,project_id",
        [],
        |row| {
            Ok(BackupPlanEntryRecord {
                project_id: row.get(0)?,
                plan_date: row.get(1)?,
                sort_order: row.get(2)?,
                created_at: row.get(3)?,
            })
        },
    )?;

    let trash_entries = query_all(
        connection,
        "SELECT id,kind,root_entity_id,title_snapshot,affected_count,deleted_at
         FROM trash_entries
         ORDER BY deleted_at,id",
        [],
        |row| {
            Ok(BackupTrashEntryRecord {
                id: row.get(0)?,
                kind: row.get(1)?,
                root_entity_id: row.get(2)?,
                title_snapshot: row.get(3)?,
                affected_count: row.get(4)?,
                deleted_at: row.get(5)?,
            })
        },
    )?;

    let settings = get_app_settings(connection)?;

    Ok(BackupSnapshotDto {
        format: BACKUP_FORMAT.to_string(),
        schema_version: BACKUP_SCHEMA_VERSION,
        exported_at: now_utc(),
        app_version: app_version.to_string(),
        projects,
        progress_records,
        reminders,
        daily_plan_entries,
        trash_entries,
        settings,
    })
}

fn require_non_empty(value: &str, label: &str) -> Result<(), ApiError> {
    if value.trim().is_empty() {
        return Err(ApiError::new(
            ErrorCode::InvalidInput,
            format!("Backup contains an empty {label}"),
        ));
    }
    Ok(())
}

fn validate_and_order_projects<'a>(
    projects: &'a [BackupProjectRecord],
    trash_kinds: &HashMap<&str, TrashKind>,
) -> Result<Vec<&'a BackupProjectRecord>, ApiError> {
    let mut by_id: HashMap<&str, &BackupProjectRecord> = HashMap::with_capacity(projects.len());
    for project in projects {
        require_non_empty(&project.id, "project id")?;
        validate_title(&project.title)?;
        require_non_empty(&project.created_at, "project createdAt")?;
        require_non_empty(&project.updated_at, "project updatedAt")?;
        if project.sort_order < 0 || project.version < 0 {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("Invalid sortOrder or version on project {}", project.id),
            ));
        }
        if by_id.insert(project.id.as_str(), project).is_some() {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("Duplicate project id in backup: {}", project.id),
            ));
        }

        match project.status {
            ItemStatus::Active => {
                if project.completed_date.is_some() || project.canceled_date.is_some() {
                    return Err(ApiError::new(
                        ErrorCode::InvalidInput,
                        format!("Active project {} cannot have an end date", project.id),
                    ));
                }
            }
            ItemStatus::Completed => {
                let date = project.completed_date.as_deref().ok_or_else(|| {
                    ApiError::new(
                        ErrorCode::InvalidInput,
                        format!("Completed project {} is missing completedDate", project.id),
                    )
                })?;
                parse_date(date)?;
                if project.canceled_date.is_some() {
                    return Err(ApiError::new(
                        ErrorCode::InvalidInput,
                        format!("Completed project {} cannot have canceledDate", project.id),
                    ));
                }
            }
            ItemStatus::Canceled => {
                let date = project.canceled_date.as_deref().ok_or_else(|| {
                    ApiError::new(
                        ErrorCode::InvalidInput,
                        format!("Canceled project {} is missing canceledDate", project.id),
                    )
                })?;
                parse_date(date)?;
                if project.completed_date.is_some() {
                    return Err(ApiError::new(
                        ErrorCode::InvalidInput,
                        format!("Canceled project {} cannot have completedDate", project.id),
                    ));
                }
            }
        }

        if let Some(archived_at) = project.archived_at.as_deref() {
            require_non_empty(archived_at, "project archivedAt")?;
            if project.status != ItemStatus::Completed {
                return Err(ApiError::new(
                    ErrorCode::InvalidInput,
                    format!("Only completed project {} can have archivedAt", project.id),
                ));
            }
        }

        match (
            project.deleted_at.as_deref(),
            project.trash_entry_id.as_deref(),
        ) {
            (None, None) => {}
            (Some(deleted_at), Some(trash_id)) => {
                require_non_empty(deleted_at, "project deletedAt")?;
                match trash_kinds.get(trash_id) {
                    Some(TrashKind::Project) => {}
                    _ => {
                        return Err(ApiError::new(
                            ErrorCode::InvalidInput,
                            format!(
                                "Project {} references missing or mismatched trash entry {trash_id}",
                                project.id
                            ),
                        ));
                    }
                }
            }
            _ => {
                return Err(ApiError::new(
                    ErrorCode::InvalidInput,
                    format!(
                        "Project {} must have both deletedAt and trashEntryId or neither",
                        project.id
                    ),
                ));
            }
        }
    }

    for project in projects {
        if let Some(parent_id) = project.parent_id.as_deref() {
            if parent_id == project.id {
                return Err(ApiError::new(
                    ErrorCode::InvalidParent,
                    format!("Project {} cannot be its own parent", project.id),
                ));
            }
            if !by_id.contains_key(parent_id) {
                return Err(ApiError::new(
                    ErrorCode::InvalidParent,
                    format!(
                        "Project {} references missing parent {parent_id}",
                        project.id
                    ),
                ));
            }
            if project.deleted_at.is_none() && project.archived_at.is_none() {
                if let Some(parent) = by_id.get(parent_id) {
                    if parent.deleted_at.is_none() && parent.archived_at.is_some() {
                        return Err(ApiError::new(
                            ErrorCode::InvalidInput,
                            format!(
                                "Unarchived project {} cannot have archived parent {parent_id}",
                                project.id
                            ),
                        ));
                    }
                }
            }
        }
    }

    // Topological sort (parents before children) + cycle detection
    let mut children: HashMap<Option<&str>, Vec<&BackupProjectRecord>> = HashMap::new();
    for project in projects {
        children
            .entry(project.parent_id.as_deref())
            .or_default()
            .push(project);
    }

    let mut ordered = Vec::with_capacity(projects.len());
    let mut stack: Vec<&BackupProjectRecord> = children.remove(&None).unwrap_or_default();
    stack.reverse();

    while let Some(node) = stack.pop() {
        ordered.push(node);
        if let Some(mut kids) = children.remove(&Some(node.id.as_str())) {
            kids.reverse();
            stack.extend(kids);
        }
    }

    if ordered.len() != projects.len() {
        return Err(ApiError::new(
            ErrorCode::InvalidParent,
            "Backup project tree contains a cycle",
        ));
    }

    Ok(ordered)
}

pub(crate) fn import_json_backup(
    connection: &mut Connection,
    db_path: Option<&Path>,
    snapshot: BackupSnapshotDto,
) -> Result<ImportBackupResultDto, ApiError> {
    if snapshot.format != BACKUP_FORMAT {
        return Err(ApiError::new(
            ErrorCode::InvalidInput,
            format!("Unsupported backup format: {}", snapshot.format),
        ));
    }
    if !(1..=BACKUP_SCHEMA_VERSION).contains(&snapshot.schema_version) {
        return Err(ApiError::new(
            ErrorCode::InvalidInput,
            format!(
                "Unsupported backup schema version: {}",
                snapshot.schema_version
            ),
        ));
    }
    validate_app_settings(&snapshot.settings)?;

    let mut trash_kinds: HashMap<&str, TrashKind> =
        HashMap::with_capacity(snapshot.trash_entries.len());
    let mut trash_kind_roots: HashSet<(TrashKind, &str)> =
        HashSet::with_capacity(snapshot.trash_entries.len());
    for entry in &snapshot.trash_entries {
        require_non_empty(&entry.id, "trash entry id")?;
        require_non_empty(&entry.root_entity_id, "trash entry rootEntityId")?;
        require_non_empty(&entry.title_snapshot, "trash entry titleSnapshot")?;
        require_non_empty(&entry.deleted_at, "trash entry deletedAt")?;
        if entry.affected_count < 1 {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("Invalid affectedCount on trash entry {}", entry.id),
            ));
        }
        if trash_kinds.insert(entry.id.as_str(), entry.kind).is_some() {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("Duplicate trash entry id: {}", entry.id),
            ));
        }
        if !trash_kind_roots.insert((entry.kind, entry.root_entity_id.as_str())) {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("Duplicate trash root reference: {}", entry.root_entity_id),
            ));
        }
    }

    let ordered_projects = validate_and_order_projects(&snapshot.projects, &trash_kinds)?;
    let project_ids: HashSet<&str> = ordered_projects.iter().map(|p| p.id.as_str()).collect();

    let mut progress_keys: HashSet<(&str, &str)> =
        HashSet::with_capacity(snapshot.progress_records.len());
    for record in &snapshot.progress_records {
        if !project_ids.contains(record.project_id.as_str()) {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!(
                    "Progress record references missing project {}",
                    record.project_id
                ),
            ));
        }
        parse_date(&record.progress_date)?;
        require_non_empty(&record.created_at, "progress createdAt")?;
        if !progress_keys.insert((record.project_id.as_str(), record.progress_date.as_str())) {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!(
                    "Duplicate progress record for {} on {}",
                    record.project_id, record.progress_date
                ),
            ));
        }
    }

    let mut plan_keys: HashSet<(&str, &str)> =
        HashSet::with_capacity(snapshot.daily_plan_entries.len());
    for entry in &snapshot.daily_plan_entries {
        if !project_ids.contains(entry.project_id.as_str()) {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!(
                    "Daily plan entry references missing project {}",
                    entry.project_id
                ),
            ));
        }
        parse_date(&entry.plan_date)?;
        if entry.sort_order < 0 {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!(
                    "Invalid sortOrder on daily plan entry for {} on {}",
                    entry.project_id, entry.plan_date
                ),
            ));
        }
        require_non_empty(&entry.created_at, "daily plan entry createdAt")?;
        if !plan_keys.insert((entry.project_id.as_str(), entry.plan_date.as_str())) {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!(
                    "Duplicate daily plan entry for {} on {}",
                    entry.project_id, entry.plan_date
                ),
            ));
        }
    }

    let mut reminder_ids: HashSet<&str> = HashSet::with_capacity(snapshot.reminders.len());
    for reminder in &snapshot.reminders {
        require_non_empty(&reminder.id, "reminder id")?;
        validate_title(&reminder.title)?;
        parse_date(&reminder.scheduled_date)?;
        require_non_empty(&reminder.created_at, "reminder createdAt")?;
        require_non_empty(&reminder.updated_at, "reminder updatedAt")?;
        if reminder.sort_order < 0 || reminder.version < 0 {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("Invalid sortOrder or version on reminder {}", reminder.id),
            ));
        }
        if !reminder_ids.insert(reminder.id.as_str()) {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("Duplicate reminder id in backup: {}", reminder.id),
            ));
        }

        match reminder.status {
            ItemStatus::Active => {
                if reminder.completed_date.is_some()
                    || reminder.completed_action_at.is_some()
                    || reminder.canceled_date.is_some()
                {
                    return Err(ApiError::new(
                        ErrorCode::InvalidInput,
                        format!(
                            "Active reminder {} cannot have terminal fields",
                            reminder.id
                        ),
                    ));
                }
            }
            ItemStatus::Completed => {
                let completed_date = reminder.completed_date.as_deref().ok_or_else(|| {
                    ApiError::new(
                        ErrorCode::InvalidInput,
                        format!(
                            "Completed reminder {} is missing completedDate",
                            reminder.id
                        ),
                    )
                })?;
                parse_date(completed_date)?;
                let action_at = reminder.completed_action_at.as_deref().ok_or_else(|| {
                    ApiError::new(
                        ErrorCode::InvalidInput,
                        format!(
                            "Completed reminder {} is missing completedActionAt",
                            reminder.id
                        ),
                    )
                })?;
                require_non_empty(action_at, "reminder completedActionAt")?;
                if reminder.canceled_date.is_some() {
                    return Err(ApiError::new(
                        ErrorCode::InvalidInput,
                        format!(
                            "Completed reminder {} cannot have canceledDate",
                            reminder.id
                        ),
                    ));
                }
            }
            ItemStatus::Canceled => {
                let canceled_date = reminder.canceled_date.as_deref().ok_or_else(|| {
                    ApiError::new(
                        ErrorCode::InvalidInput,
                        format!("Canceled reminder {} is missing canceledDate", reminder.id),
                    )
                })?;
                parse_date(canceled_date)?;
                if reminder.completed_date.is_some() || reminder.completed_action_at.is_some() {
                    return Err(ApiError::new(
                        ErrorCode::InvalidInput,
                        format!(
                            "Canceled reminder {} cannot have completion fields",
                            reminder.id
                        ),
                    ));
                }
            }
        }

        match (
            reminder.deleted_at.as_deref(),
            reminder.trash_entry_id.as_deref(),
        ) {
            (None, None) => {}
            (Some(deleted_at), Some(trash_id)) => {
                require_non_empty(deleted_at, "reminder deletedAt")?;
                match trash_kinds.get(trash_id) {
                    Some(TrashKind::Reminder) => {}
                    _ => {
                        return Err(ApiError::new(
                            ErrorCode::InvalidInput,
                            format!(
                                "Reminder {} references missing or mismatched trash entry {trash_id}",
                                reminder.id
                            ),
                        ));
                    }
                }
            }
            _ => {
                return Err(ApiError::new(
                    ErrorCode::InvalidInput,
                    format!(
                        "Reminder {} must have both deletedAt and trashEntryId or neither",
                        reminder.id
                    ),
                ));
            }
        }
    }

    for entry in &snapshot.trash_entries {
        match entry.kind {
            TrashKind::Project => {
                if !project_ids.contains(entry.root_entity_id.as_str()) {
                    return Err(ApiError::new(
                        ErrorCode::InvalidInput,
                        format!(
                            "Project trash entry {} references missing project {}",
                            entry.id, entry.root_entity_id
                        ),
                    ));
                }
            }
            TrashKind::Reminder => {
                if !reminder_ids.contains(entry.root_entity_id.as_str()) {
                    return Err(ApiError::new(
                        ErrorCode::InvalidInput,
                        format!(
                            "Reminder trash entry {} references missing reminder {}",
                            entry.id, entry.root_entity_id
                        ),
                    ));
                }
            }
        }
    }

    // Create a safety SQLite snapshot before replacing an on-disk database.
    let safety_backup_path = match db_path {
        Some(path) => Some(create_sqlite_backup(connection, path, "pre-restore")?.path),
        None => None,
    };

    with_write_tx(connection, |tx| {
        tx.execute("DELETE FROM daily_plan_entries", [])
            .map_err(db_error)?;
        tx.execute("DELETE FROM progress_records", [])
            .map_err(db_error)?;
        tx.execute("DELETE FROM project_ui_states", [])
            .map_err(db_error)?;
        tx.execute(
            "UPDATE projects SET parent_id=NULL,deleted_at=NULL,trash_entry_id=NULL",
            [],
        )
        .map_err(db_error)?;
        tx.execute("DELETE FROM projects", []).map_err(db_error)?;
        tx.execute("DELETE FROM reminders", []).map_err(db_error)?;
        tx.execute("DELETE FROM trash_entries", [])
            .map_err(db_error)?;
        tx.execute("DELETE FROM app_settings", [])
            .map_err(db_error)?;

        for entry in &snapshot.trash_entries {
            tx.execute(
                "INSERT INTO trash_entries(id,kind,root_entity_id,title_snapshot,affected_count,deleted_at) VALUES(?1,?2,?3,?4,?5,?6)",
                params![
                    entry.id,
                    entry.kind,
                    entry.root_entity_id,
                    entry.title_snapshot,
                    entry.affected_count,
                    entry.deleted_at
                ],
            )
            .map_err(db_error)?;
        }

        for project in &ordered_projects {
            tx.execute(
                "INSERT INTO projects(id,parent_id,title,status,completed_date,canceled_date,archived_at,archive_exempt,sort_order,version,created_at,updated_at,deleted_at,trash_entry_id) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                params![
                    project.id,
                    project.parent_id,
                    project.title.trim(),
                    project.status,
                    project.completed_date,
                    project.canceled_date,
                    project.archived_at,
                    if project.archive_exempt { 1 } else { 0 },
                    project.sort_order,
                    project.version,
                    project.created_at,
                    project.updated_at,
                    project.deleted_at,
                    project.trash_entry_id
                ],
            )
            .map_err(db_error)?;
            tx.execute(
                "INSERT INTO project_ui_states(project_id,is_expanded) VALUES(?1,?2)",
                params![project.id, if project.is_expanded { 1 } else { 0 }],
            )
            .map_err(db_error)?;
        }

        for record in &snapshot.progress_records {
            tx.execute(
                "INSERT INTO progress_records(project_id,progress_date,created_at) VALUES(?1,?2,?3)",
                params![record.project_id, record.progress_date, record.created_at],
            )
            .map_err(db_error)?;
        }

        for entry in &snapshot.daily_plan_entries {
            tx.execute(
                "INSERT INTO daily_plan_entries(project_id,plan_date,sort_order,created_at) VALUES(?1,?2,?3,?4)",
                params![
                    entry.project_id,
                    entry.plan_date,
                    entry.sort_order,
                    entry.created_at
                ],
            )
            .map_err(db_error)?;
        }

        for reminder in &snapshot.reminders {
            tx.execute(
                "INSERT INTO reminders(id,title,scheduled_date,status,completed_date,completed_action_at,canceled_date,sort_order,version,created_at,updated_at,deleted_at,trash_entry_id) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                params![
                    reminder.id,
                    reminder.title.trim(),
                    reminder.scheduled_date,
                    reminder.status,
                    reminder.completed_date,
                    reminder.completed_action_at,
                    reminder.canceled_date,
                    reminder.sort_order,
                    reminder.version,
                    reminder.created_at,
                    reminder.updated_at,
                    reminder.deleted_at,
                    reminder.trash_entry_id
                ],
            )
            .map_err(db_error)?;
        }

        write_app_settings_tx(tx, &snapshot.settings)?;

        let mut fk_stmt = tx.prepare("PRAGMA foreign_key_check").map_err(db_error)?;
        let mut fk_rows = fk_stmt.query([]).map_err(db_error)?;
        if fk_rows.next().map_err(db_error)?.is_some() {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                "Imported backup failed foreign key integrity check",
            ));
        }

        Ok(())
    })?;

    Ok(ImportBackupResultDto {
        project_count: snapshot.projects.len() as i64,
        progress_record_count: snapshot.progress_records.len() as i64,
        reminder_count: snapshot.reminders.len() as i64,
        plan_entry_count: snapshot.daily_plan_entries.len() as i64,
        trash_entry_count: snapshot.trash_entries.len() as i64,
        safety_backup_path,
    })
}
