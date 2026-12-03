#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod db;
mod menu;
mod models;

use db::{clock_context_for, DbHandle};
pub use db::{create_demo_database_file, DemoSeedSummary};
use menu::{build_app_menu, focus_main_window, MenuState};
pub use models::{ApiError, ErrorCode};
use models::{
    AppSettings, AppSettingsPatch, BackupSnapshotDto, CarryOverResultDto, ClockContext,
    CompletedArchivePreviewDto, CompletedArchiveResultDto, DailyPlanDto, DailyRangeDto,
    DailyWeekDto, DeleteResult, ImportBackupResultDto, MonthCalendarDto, PreviewResult,
    ProjectDetailDto, ProjectDto, ReminderDto, RestoreResult, SqliteBackupResultDto,
    StorageInfoDto, TerminalStatus, TrashEntryDto, TrashPurgePreviewDto, TrashPurgeResultDto,
    WeekStartDay,
};
use rusqlite::Connection;
use serde::Serialize;
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use tauri::{Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub struct AppState {
    pub db: Result<DbHandle, ApiError>,
    pub db_path: Option<PathBuf>,
    closing: AtomicBool,
    zoom_percent: AtomicU32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPlatformInfo {
    pub os: &'static str,
    pub reduce_transparency: bool,
    pub vibrancy_active: bool,
}

fn current_os_name() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        "web"
    }
}

fn read_system_reduce_transparency() -> bool {
    #[cfg(target_os = "macos")]
    {
        Command::new("defaults")
            .args(["read", "com.apple.universalaccess", "reduceTransparency"])
            .output()
            .ok()
            .filter(|out| out.status.success())
            .map(|out| String::from_utf8_lossy(&out.stdout).trim() == "1")
            .unwrap_or(false)
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

fn emit_data_changed(app: &tauri::AppHandle, scope: &str) {
    let _ = app.emit("app-data-changed", scope);
}

fn apply_zoom_action(app: &tauri::AppHandle, state: &AppState, action: &str) -> f64 {
    let current = state.zoom_percent.load(Ordering::SeqCst);
    let next = match action {
        "in" => (current + 10).min(200),
        "out" => current.saturating_sub(10).max(80),
        "reset" => 100,
        _ => current,
    };
    state.zoom_percent.store(next, Ordering::SeqCst);
    let factor = f64::from(next) / 100.0;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_zoom(factor);
    }
    factor
}

fn open_or_focus_settings_window(
    app: &tauri::AppHandle,
    section: Option<&str>,
) -> Result<(), ApiError> {
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        if let Some(sec) = section {
            let _ = window.emit("settings-navigate", sec);
        }
        return Ok(());
    }

    let url = match section {
        Some(sec) if !sec.is_empty() => format!("index.html?window=settings&section={sec}"),
        _ => "index.html?window=settings".to_string(),
    };

    let builder = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App(url.into()))
        .title("BranchTrace Settings")
        .inner_size(760.0, 600.0)
        .min_inner_size(580.0, 460.0)
        .resizable(true)
        .minimizable(false)
        .maximizable(false)
        .center();

    builder.build().map_err(|error| {
        ApiError::new(
            ErrorCode::DbError,
            format!("Unable to open Settings window: {error}"),
        )
    })?;
    Ok(())
}

impl AppState {
    pub fn shutdown(&self) {
        if let Ok(db) = &self.db {
            db.shutdown();
        }
    }
}

async fn call_db<T, F>(state: &tauri::State<'_, AppState>, operation: F) -> Result<T, ApiError>
where
    T: Send + 'static,
    F: FnOnce(&mut Connection) -> Result<T, ApiError> + Send + 'static,
{
    let db = state.db.as_ref().map_err(Clone::clone)?;
    db.call(operation).await
}

#[tauri::command]
async fn get_clock_context(state: tauri::State<'_, AppState>) -> Result<ClockContext, ApiError> {
    let (week_start_day, time_zone) = match &state.db {
        Ok(db) => db
            .call(|conn| {
                let week_start = db::settings::get_week_start_day(conn)?;
                let tz = db::settings::get_time_zone(conn)?;
                Ok((week_start, tz))
            })
            .await
            .unwrap_or_else(|_| (WeekStartDay::Monday, "system".to_string())),
        Err(_) => (WeekStartDay::Monday, "system".to_string()),
    };
    Ok(clock_context_for(week_start_day, &time_zone))
}

#[tauri::command]
async fn get_project_tree(state: tauri::State<'_, AppState>) -> Result<Vec<ProjectDto>, ApiError> {
    call_db(&state, |conn| db::projects::get_project_tree(conn)).await
}

#[tauri::command]
async fn get_project_detail(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<ProjectDetailDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::get_project_detail(conn, &project_id)
    })
    .await
}

#[tauri::command]
async fn get_project_progress_month(
    state: tauri::State<'_, AppState>,
    project_id: String,
    month: String,
) -> Result<Vec<String>, ApiError> {
    call_db(&state, move |conn| {
        db::projects::get_project_progress_month(conn, &project_id, &month)
    })
    .await
}

#[tauri::command]
async fn create_project(
    state: tauri::State<'_, AppState>,
    title: String,
    parent_id: Option<String>,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::create_project(conn, &title, parent_id)
    })
    .await
}

#[tauri::command]
async fn rename_project(
    state: tauri::State<'_, AppState>,
    project_id: String,
    title: String,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::rename_project(conn, &project_id, &title, expected_version)
    })
    .await
}

#[tauri::command]
async fn set_project_expanded(
    state: tauri::State<'_, AppState>,
    project_id: String,
    is_expanded: bool,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::set_project_expanded(conn, &project_id, is_expanded)
    })
    .await
}

#[tauri::command]
async fn set_all_projects_expanded(
    state: tauri::State<'_, AppState>,
    is_expanded: bool,
) -> Result<Vec<ProjectDto>, ApiError> {
    call_db(&state, move |conn| {
        db::projects::set_all_projects_expanded(conn, is_expanded)
    })
    .await
}

#[tauri::command]
async fn reorder_project_siblings(
    state: tauri::State<'_, AppState>,
    parent_id: Option<String>,
    ordered_ids: Vec<String>,
) -> Result<Vec<ProjectDto>, ApiError> {
    call_db(&state, move |conn| {
        db::projects::reorder_project_siblings(conn, parent_id, ordered_ids)
    })
    .await
}

#[tauri::command]
async fn move_project(
    state: tauri::State<'_, AppState>,
    project_id: String,
    target_parent_id: Option<String>,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::move_project(conn, &project_id, target_parent_id, expected_version)
    })
    .await
}

#[tauri::command]
async fn set_project_progress(
    state: tauri::State<'_, AppState>,
    project_id: String,
    date: Option<String>,
    present: bool,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::set_project_progress(conn, &project_id, date, present, expected_version)
    })
    .await
}

#[tauri::command]
async fn complete_project(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::set_project_terminal(
            conn,
            &project_id,
            expected_version,
            TerminalStatus::Completed,
        )
    })
    .await
}

#[tauri::command]
async fn cancel_project(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::set_project_terminal(
            conn,
            &project_id,
            expected_version,
            TerminalStatus::Canceled,
        )
    })
    .await
}

#[tauri::command]
async fn restore_project(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::restore_project(conn, &project_id, expected_version)
    })
    .await
}

#[tauri::command]
async fn update_project_terminal_date(
    state: tauri::State<'_, AppState>,
    project_id: String,
    date: String,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::update_project_terminal_date(conn, &project_id, &date, expected_version)
    })
    .await
}

#[tauri::command]
async fn archive_project(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::archive_project(conn, &project_id, expected_version)
    })
    .await
}

#[tauri::command]
async fn unarchive_project(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected_version: i64,
) -> Result<ProjectDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::unarchive_project(conn, &project_id, expected_version)
    })
    .await
}

#[tauri::command]
async fn preview_auto_archive_completed(
    state: tauri::State<'_, AppState>,
    retention_days: i64,
) -> Result<CompletedArchivePreviewDto, ApiError> {
    call_db(&state, move |conn| {
        db::projects::preview_auto_archive_completed(conn, retention_days)
    })
    .await
}

#[tauri::command]
async fn archive_expired_completed_projects(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    retention_days: i64,
) -> Result<CompletedArchiveResultDto, ApiError> {
    let result = call_db(&state, move |conn| {
        db::projects::archive_expired_completed_projects(conn, retention_days)
    })
    .await?;
    emit_data_changed(&app, "projects");
    Ok(result)
}

#[tauri::command]
async fn get_reminder(
    state: tauri::State<'_, AppState>,
    reminder_id: String,
) -> Result<ReminderDto, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::get_reminder(conn, &reminder_id)
    })
    .await
}

#[tauri::command]
async fn create_reminder(
    state: tauri::State<'_, AppState>,
    title: String,
    scheduled_date: String,
) -> Result<ReminderDto, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::create_reminder(conn, &title, &scheduled_date)
    })
    .await
}

#[tauri::command]
async fn rename_reminder(
    state: tauri::State<'_, AppState>,
    reminder_id: String,
    title: String,
    expected_version: i64,
) -> Result<ReminderDto, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::rename_reminder(conn, &reminder_id, &title, expected_version)
    })
    .await
}

#[tauri::command]
async fn update_reminder_schedule(
    state: tauri::State<'_, AppState>,
    reminder_id: String,
    scheduled_date: String,
    expected_version: i64,
) -> Result<ReminderDto, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::update_reminder_schedule(
            conn,
            &reminder_id,
            &scheduled_date,
            expected_version,
        )
    })
    .await
}

#[tauri::command]
async fn complete_reminder(
    state: tauri::State<'_, AppState>,
    reminder_id: String,
    expected_version: i64,
) -> Result<ReminderDto, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::complete_reminder(conn, &reminder_id, expected_version)
    })
    .await
}

#[tauri::command]
async fn cancel_reminder(
    state: tauri::State<'_, AppState>,
    reminder_id: String,
    expected_version: i64,
) -> Result<ReminderDto, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::cancel_reminder(conn, &reminder_id, expected_version)
    })
    .await
}

#[tauri::command]
async fn restore_reminder(
    state: tauri::State<'_, AppState>,
    reminder_id: String,
    expected_version: i64,
) -> Result<ReminderDto, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::restore_reminder(conn, &reminder_id, expected_version)
    })
    .await
}

#[tauri::command]
async fn update_reminder_completed_date(
    state: tauri::State<'_, AppState>,
    reminder_id: String,
    date: String,
    expected_version: i64,
) -> Result<ReminderDto, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::update_reminder_completed_date(conn, &reminder_id, &date, expected_version)
    })
    .await
}

#[tauri::command]
async fn reorder_reminders(
    state: tauri::State<'_, AppState>,
    scheduled_date: String,
    ordered_ids: Vec<String>,
) -> Result<Vec<ReminderDto>, ApiError> {
    call_db(&state, move |conn| {
        db::reminders::reorder_reminders(conn, &scheduled_date, ordered_ids)
    })
    .await
}

#[tauri::command]
async fn get_daily_week(
    state: tauri::State<'_, AppState>,
    week_start: String,
) -> Result<DailyWeekDto, ApiError> {
    call_db(&state, move |conn| {
        db::views::get_daily_week(conn, &week_start)
    })
    .await
}

#[tauri::command]
async fn get_daily_range(
    state: tauri::State<'_, AppState>,
    start_date: String,
    end_date: String,
) -> Result<DailyRangeDto, ApiError> {
    call_db(&state, move |conn| {
        db::views::get_daily_range(conn, &start_date, &end_date)
    })
    .await
}

#[tauri::command]
async fn get_month_calendar(
    state: tauri::State<'_, AppState>,
    month: String,
) -> Result<MonthCalendarDto, ApiError> {
    call_db(&state, move |conn| {
        db::views::get_month_calendar(conn, &month)
    })
    .await
}

#[tauri::command]
async fn get_daily_plan(
    state: tauri::State<'_, AppState>,
    date: Option<String>,
) -> Result<DailyPlanDto, ApiError> {
    call_db(&state, move |conn| db::plans::get_daily_plan(conn, date)).await
}

#[tauri::command]
async fn add_projects_to_plan(
    state: tauri::State<'_, AppState>,
    date: Option<String>,
    project_ids: Vec<String>,
) -> Result<DailyPlanDto, ApiError> {
    call_db(&state, move |conn| {
        db::plans::add_projects_to_plan(conn, date, project_ids)
    })
    .await
}

#[tauri::command]
async fn remove_project_from_plan(
    state: tauri::State<'_, AppState>,
    date: Option<String>,
    project_id: String,
) -> Result<DailyPlanDto, ApiError> {
    call_db(&state, move |conn| {
        db::plans::remove_project_from_plan(conn, date, &project_id)
    })
    .await
}

#[tauri::command]
async fn reorder_daily_plan(
    state: tauri::State<'_, AppState>,
    date: Option<String>,
    project_ids: Vec<String>,
) -> Result<DailyPlanDto, ApiError> {
    call_db(&state, move |conn| {
        db::plans::reorder_daily_plan(conn, date, project_ids)
    })
    .await
}

#[tauri::command]
async fn carry_over_daily_plan(
    state: tauri::State<'_, AppState>,
    from_date: String,
    to_date: Option<String>,
) -> Result<CarryOverResultDto, ApiError> {
    call_db(&state, move |conn| {
        db::plans::carry_over_daily_plan(conn, &from_date, to_date)
    })
    .await
}

#[tauri::command]
async fn preview_project_trash(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<PreviewResult, ApiError> {
    call_db(&state, move |conn| {
        db::trash::preview_project_trash(conn, &project_id)
    })
    .await
}

#[tauri::command]
async fn trash_project(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<TrashEntryDto, ApiError> {
    call_db(&state, move |conn| {
        db::trash::trash_project(conn, &project_id)
    })
    .await
}

#[tauri::command]
async fn trash_reminder(
    state: tauri::State<'_, AppState>,
    reminder_id: String,
) -> Result<TrashEntryDto, ApiError> {
    call_db(&state, move |conn| {
        db::trash::trash_reminder(conn, &reminder_id)
    })
    .await
}

#[tauri::command]
async fn list_trash(
    state: tauri::State<'_, AppState>,
    kind: String,
) -> Result<Vec<TrashEntryDto>, ApiError> {
    call_db(&state, move |conn| db::trash::list_trash(conn, &kind)).await
}

#[tauri::command]
async fn restore_trash_entry(
    state: tauri::State<'_, AppState>,
    entry_id: String,
) -> Result<RestoreResult, ApiError> {
    call_db(&state, move |conn| {
        db::trash::restore_trash_entry(conn, &entry_id)
    })
    .await
}

#[tauri::command]
async fn permanently_delete_trash_entry(
    state: tauri::State<'_, AppState>,
    entry_id: String,
) -> Result<DeleteResult, ApiError> {
    call_db(&state, move |conn| {
        db::trash::permanently_delete_trash_entry(conn, &entry_id)
    })
    .await
}

#[tauri::command]
async fn empty_trash(
    state: tauri::State<'_, AppState>,
    kind: String,
) -> Result<DeleteResult, ApiError> {
    call_db(&state, move |conn| db::trash::empty_trash(conn, &kind)).await
}

#[tauri::command]
async fn preview_expired_trash(
    state: tauri::State<'_, AppState>,
    retention_days: i64,
) -> Result<TrashPurgePreviewDto, ApiError> {
    call_db(&state, move |conn| {
        db::trash::preview_expired_trash(conn, retention_days)
    })
    .await
}

#[tauri::command]
async fn purge_expired_trash(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    retention_days: i64,
) -> Result<TrashPurgeResultDto, ApiError> {
    let result = call_db(&state, move |conn| {
        db::trash::purge_expired_trash(conn, retention_days)
    })
    .await?;
    emit_data_changed(&app, "trash");
    Ok(result)
}

#[tauri::command]
async fn get_app_settings(state: tauri::State<'_, AppState>) -> Result<AppSettings, ApiError> {
    call_db(&state, |conn| db::settings::get_app_settings(conn)).await
}

#[tauri::command]
async fn set_theme_mode(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    mode: String,
) -> Result<AppSettings, ApiError> {
    let result = call_db(&state, move |conn| {
        db::settings::set_theme_mode(conn, &mode)
    })
    .await?;
    emit_data_changed(&app, "settings");
    Ok(result)
}

#[tauri::command]
async fn update_app_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    patch: AppSettingsPatch,
) -> Result<AppSettings, ApiError> {
    let scope = if patch.time_zone.is_some() {
        "all"
    } else if patch.week_start_day.is_some() {
        "calendar-prefs"
    } else {
        "settings"
    };
    let result = call_db(&state, move |conn| {
        db::settings::update_app_settings(conn, patch)
    })
    .await?;
    emit_data_changed(&app, scope);
    Ok(result)
}

#[tauri::command]
async fn reset_app_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<AppSettings, ApiError> {
    let result = call_db(&state, |conn| db::settings::reset_app_settings(conn)).await?;
    emit_data_changed(&app, "all");
    Ok(result)
}

#[tauri::command]
async fn get_storage_info(state: tauri::State<'_, AppState>) -> Result<StorageInfoDto, ApiError> {
    let db_path = state.db_path.clone();
    call_db(&state, move |conn| {
        db::backup::get_storage_info(conn, db_path.as_deref())
    })
    .await
}

#[tauri::command]
fn open_data_folder(
    state: tauri::State<'_, AppState>,
    subfolder: Option<String>,
) -> Result<(), ApiError> {
    let db_path = state
        .db_path
        .as_ref()
        .ok_or_else(|| ApiError::new(ErrorCode::DbError, "Database path is unavailable"))?;
    let mut target = db_path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    if let Some(sub) = subfolder.as_deref() {
        if sub == "backups" {
            target = target.join("backups");
            let _ = std::fs::create_dir_all(&target);
        } else if !sub.is_empty() {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                "Unsupported data subfolder",
            ));
        }
    }

    #[cfg(target_os = "linux")]
    let mut command = {
        let mut cmd = Command::new("xdg-open");
        cmd.arg(&target);
        cmd
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = Command::new("open");
        cmd.arg(&target);
        cmd
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = Command::new("explorer");
        cmd.arg(&target);
        cmd
    };

    command.spawn().map_err(|error| {
        ApiError::new(
            ErrorCode::DbError,
            format!("Unable to open data folder: {error}"),
        )
    })?;
    Ok(())
}

#[tauri::command]
async fn create_sqlite_backup(
    state: tauri::State<'_, AppState>,
) -> Result<SqliteBackupResultDto, ApiError> {
    let db_path = state
        .db_path
        .clone()
        .ok_or_else(|| ApiError::new(ErrorCode::DbError, "Database path is unavailable"))?;
    call_db(&state, move |conn| {
        db::backup::create_sqlite_backup(conn, &db_path, "branchtrace-backup")
    })
    .await
}

#[tauri::command]
async fn export_json_backup(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<BackupSnapshotDto, ApiError> {
    let version = app.package_info().version.to_string();
    call_db(&state, move |conn| {
        db::backup::export_json_backup(conn, &version)
    })
    .await
}

#[tauri::command]
async fn import_json_backup(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    snapshot: BackupSnapshotDto,
) -> Result<ImportBackupResultDto, ApiError> {
    let db_path = state.db_path.clone();
    let result = call_db(&state, move |conn| {
        db::backup::import_json_backup(conn, db_path.as_deref(), snapshot)
    })
    .await?;
    emit_data_changed(&app, "all");
    Ok(result)
}

#[tauri::command]
fn open_settings_window(app: tauri::AppHandle, section: Option<String>) -> Result<(), ApiError> {
    open_or_focus_settings_window(&app, section.as_deref())
}

#[tauri::command]
fn set_window_title(window: tauri::WebviewWindow, title: String) {
    let _ = window.set_title(&title);
}

#[tauri::command]
fn sync_menu_state(
    app: tauri::AppHandle,
    undo_label: Option<String>,
    redo_label: Option<String>,
    sidebar_visible: bool,
) {
    if let Some(menu_state) = app.try_state::<MenuState>() {
        menu_state.sync(
            undo_label.as_deref(),
            redo_label.as_deref(),
            sidebar_visible,
        );
    }
}

#[tauri::command]
fn adjust_zoom(app: tauri::AppHandle, state: tauri::State<'_, AppState>, action: String) -> f64 {
    apply_zoom_action(&app, &state, &action)
}

#[tauri::command]
fn get_desktop_platform_info() -> DesktopPlatformInfo {
    let reduce_transparency = read_system_reduce_transparency();
    DesktopPlatformInfo {
        os: current_os_name(),
        reduce_transparency,
        vibrancy_active: cfg!(target_os = "macos") && !reduce_transparency,
    }
}

#[tauri::command]
fn relaunch_app(app: tauri::AppHandle, state: tauri::State<'_, AppState>) {
    if state.closing.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.hide();
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    std::thread::spawn(move || {
        if let Some(app_state) = app.try_state::<AppState>() {
            app_state.shutdown();
        }
        app.restart();
    });
}

fn startup_error(mut error: ApiError, db_path: Option<&PathBuf>) -> ApiError {
    let mut details = serde_json::Map::new();
    details.insert("startupError".to_string(), serde_json::Value::Bool(true));
    if let Some(path) = db_path {
        details.insert(
            "dbPath".to_string(),
            serde_json::Value::String(path.display().to_string()),
        );
    }
    error.details = Some(serde_json::Value::Object(details));
    error
}

const DB_PATH_ENV: &str = "BRANCHTRACE_DB_PATH";

fn resolve_db_path_from(
    override_path: Option<OsString>,
    default_dir: impl FnOnce() -> Result<PathBuf, ApiError>,
) -> Result<PathBuf, ApiError> {
    if let Some(raw) = override_path {
        if !raw.to_string_lossy().trim().is_empty() {
            return Ok(PathBuf::from(raw));
        }
    }
    Ok(default_dir()?.join("branchtrace.sqlite3"))
}

fn initialize_db(app: &tauri::App) -> (Option<PathBuf>, Result<DbHandle, ApiError>) {
    let db_path = match resolve_db_path_from(std::env::var_os(DB_PATH_ENV), || {
        app.path().app_data_dir().map_err(|error| {
            startup_error(
                ApiError::new(
                    ErrorCode::DbError,
                    format!("Unable to resolve application data directory: {error}"),
                ),
                None,
            )
        })
    }) {
        Ok(path) => path,
        Err(error) => return (None, Err(error)),
    };
    if let Some(parent) = db_path.parent().filter(|dir| !dir.as_os_str().is_empty()) {
        if let Err(error) = std::fs::create_dir_all(parent) {
            return (
                Some(db_path.clone()),
                Err(startup_error(
                    ApiError::new(
                        ErrorCode::DbError,
                        format!("Unable to create database directory: {error}"),
                    ),
                    Some(&db_path),
                )),
            );
        }
    }
    let handle =
        DbHandle::start(db_path.clone()).map_err(|error| startup_error(error, Some(&db_path)));
    if let Ok(ref db) = handle {
        let _ = db.enqueue(|conn| {
            if let Ok(archive_days) = db::settings::get_completed_project_auto_archive_days(conn) {
                if archive_days > 0 {
                    let _ = db::projects::archive_expired_completed_projects(conn, archive_days);
                }
            }
            if let Ok(retention_days) = db::settings::get_trash_auto_clean_days(conn) {
                if retention_days > 0 {
                    let _ = db::trash::purge_expired_trash(conn, retention_days);
                }
            }
        });
    }
    (Some(db_path), handle)
}

#[cfg(test)]
mod lib_tests {
    use super::resolve_db_path_from;
    use std::ffi::OsString;
    use std::path::PathBuf;

    #[test]
    fn resolve_db_path_prefers_non_empty_override() {
        let custom = resolve_db_path_from(Some(OsString::from("/tmp/custom-demo.sqlite3")), || {
            Ok(PathBuf::from("/default/app-data"))
        })
        .unwrap();
        assert_eq!(custom, PathBuf::from("/tmp/custom-demo.sqlite3"));

        let fallback_none =
            resolve_db_path_from(None, || Ok(PathBuf::from("/default/app-data"))).unwrap();
        assert_eq!(
            fallback_none,
            PathBuf::from("/default/app-data/branchtrace.sqlite3")
        );

        let fallback_blank = resolve_db_path_from(Some(OsString::from("   ")), || {
            Ok(PathBuf::from("/default/app-data"))
        })
        .unwrap();
        assert_eq!(
            fallback_blank,
            PathBuf::from("/default/app-data/branchtrace.sqlite3")
        );
    }
}

pub fn run() {
    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    let app = builder
        .setup(|app| {
            let (db_path, db) = initialize_db(app);
            app.manage(AppState {
                db,
                db_path,
                closing: AtomicBool::new(false),
                zoom_percent: AtomicU32::new(100),
            });

            if let Ok((app_menu, menu_state)) = build_app_menu(app.handle()) {
                let _ = app.set_menu(app_menu);
                app.manage(menu_state);
            }

            #[cfg(target_os = "macos")]
            if !read_system_reduce_transparency() {
                if let Some(main_window) = app.get_webview_window("main") {
                    use tauri::window::{Effect, EffectState, EffectsBuilder};
                    let effects = EffectsBuilder::new()
                        .effect(Effect::Sidebar)
                        .state(EffectState::FollowsWindowActiveState)
                        .build();
                    let _ = main_window.set_effects(effects);
                }
            }

            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "menu:settings" => {
                    let _ = open_or_focus_settings_window(app, None);
                }
                "menu:check-updates" => {
                    let _ = open_or_focus_settings_window(app, Some("updates"));
                }
                "menu:zoom-in" => {
                    if let Some(state) = app.try_state::<AppState>() {
                        apply_zoom_action(app, &state, "in");
                    }
                }
                "menu:zoom-out" => {
                    if let Some(state) = app.try_state::<AppState>() {
                        apply_zoom_action(app, &state, "out");
                    }
                }
                "menu:zoom-reset" => {
                    if let Some(state) = app.try_state::<AppState>() {
                        apply_zoom_action(app, &state, "reset");
                    }
                }
                _ => {
                    focus_main_window(app);
                    if let Some(main_window) = app.get_webview_window("main") {
                        let _ = main_window.emit("menu-action", id);
                    }
                }
            }
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" {
                    return;
                }
                api.prevent_close();
                let app_handle = window.app_handle().clone();
                let should_shutdown = app_handle
                    .try_state::<AppState>()
                    .map(|state| !state.closing.swap(true, Ordering::SeqCst))
                    .unwrap_or(true);
                if !should_shutdown {
                    return;
                }
                if let Some(settings_window) = app_handle.get_webview_window("settings") {
                    let _ = settings_window.close();
                }
                let _ = window.hide();
                std::thread::spawn(move || {
                    if let Some(state) = app_handle.try_state::<AppState>() {
                        state.shutdown();
                    }
                    app_handle.exit(0);
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_clock_context,
            get_project_tree,
            get_project_detail,
            get_project_progress_month,
            create_project,
            rename_project,
            set_project_expanded,
            set_all_projects_expanded,
            reorder_project_siblings,
            move_project,
            set_project_progress,
            complete_project,
            cancel_project,
            restore_project,
            update_project_terminal_date,
            archive_project,
            unarchive_project,
            preview_auto_archive_completed,
            archive_expired_completed_projects,
            get_reminder,
            create_reminder,
            rename_reminder,
            update_reminder_schedule,
            complete_reminder,
            cancel_reminder,
            restore_reminder,
            update_reminder_completed_date,
            reorder_reminders,
            get_daily_week,
            get_daily_range,
            get_month_calendar,
            get_daily_plan,
            add_projects_to_plan,
            remove_project_from_plan,
            reorder_daily_plan,
            carry_over_daily_plan,
            preview_project_trash,
            trash_project,
            trash_reminder,
            list_trash,
            restore_trash_entry,
            permanently_delete_trash_entry,
            empty_trash,
            preview_expired_trash,
            purge_expired_trash,
            get_app_settings,
            set_theme_mode,
            update_app_settings,
            reset_app_settings,
            get_storage_info,
            open_data_folder,
            create_sqlite_backup,
            export_json_backup,
            import_json_backup,
            relaunch_app,
            open_settings_window,
            set_window_title,
            sync_menu_state,
            adjust_zoom,
            get_desktop_platform_info
        ])
        .build(tauri::generate_context!())
        .expect("Failed to start BranchTrace");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.shutdown();
            }
        }
    });
}
