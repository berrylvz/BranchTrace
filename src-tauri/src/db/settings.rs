use super::support::{db_error, query_all, validate_time_zone, with_write_tx, SYSTEM_TIME_ZONE};
use crate::models::{
    AccentColor, ApiError, AppSettings, AppSettingsPatch, CalendarDisplayMode, DateFormat,
    DefaultProjectFilter, DisplayDensity, ErrorCode, FontScale, RangeBreakdownMode, RangePreset,
    ReducedMotion, StartupView, ThemeMode, WeekStartDay,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use std::collections::HashMap;

const KEY_THEME_MODE: &str = "theme_mode";
const KEY_ACCENT_COLOR: &str = "accent_color";
const KEY_DISPLAY_DENSITY: &str = "display_density";
const KEY_FONT_SCALE: &str = "font_scale";
const KEY_REDUCED_MOTION: &str = "reduced_motion";
const KEY_DEFAULT_STARTUP_VIEW: &str = "default_startup_view";
const KEY_DEFAULT_PROJECT_FILTER: &str = "default_project_filter";
const KEY_INACTIVE_THRESHOLD_DAYS: &str = "inactive_threshold_days";
const KEY_ACTIVITY_TIMELINE_DAYS: &str = "activity_timeline_days";
const KEY_WEEK_START_DAY: &str = "week_start_day";
const KEY_DATE_FORMAT: &str = "date_format";
const KEY_TIME_ZONE: &str = "time_zone";
const KEY_DEFAULT_MONTH_DISPLAY_MODE: &str = "default_month_display_mode";
const KEY_DEFAULT_RANGE_PRESET: &str = "default_range_preset";
const KEY_DEFAULT_RANGE_BREAKDOWN: &str = "default_range_breakdown";
const KEY_RANGE_HIDE_EMPTY_DAYS: &str = "range_hide_empty_days";
const KEY_OVERDUE_BANNER_DEFAULT_EXPANDED: &str = "overdue_banner_default_expanded";
const KEY_SINGLE_KEY_SHORTCUTS: &str = "single_key_shortcuts";
const KEY_UNDO_TOAST_DURATION_MS: &str = "undo_toast_duration_ms";
const KEY_AUTO_CHECK_UPDATES: &str = "auto_check_updates";
const KEY_TRASH_AUTO_CLEAN_DAYS: &str = "trash_auto_clean_days";
const KEY_COMPLETED_PROJECT_AUTO_ARCHIVE_DAYS: &str = "completed_project_auto_archive_days";

fn validate_inactive_threshold_days(value: i64) -> Result<i64, ApiError> {
    match value {
        7 | 14 | 30 => Ok(value),
        _ => Err(ApiError::new(
            ErrorCode::InvalidInput,
            "Inactivity threshold must be 7, 14, or 30 days",
        )),
    }
}

fn validate_activity_timeline_days(value: i64) -> Result<i64, ApiError> {
    match value {
        7 | 14 | 21 => Ok(value),
        _ => Err(ApiError::new(
            ErrorCode::InvalidInput,
            "Activity timeline window must be 7, 14, or 21 days",
        )),
    }
}

fn validate_undo_toast_duration_ms(value: i64) -> Result<i64, ApiError> {
    match value {
        3500 | 5000 | 8000 => Ok(value),
        _ => Err(ApiError::new(
            ErrorCode::InvalidInput,
            "Undo notification duration must be 3500, 5000, or 8000 ms",
        )),
    }
}

pub(super) fn validate_trash_auto_clean_days(value: i64) -> Result<i64, ApiError> {
    match value {
        0 | 30 | 90 => Ok(value),
        _ => Err(ApiError::new(
            ErrorCode::InvalidInput,
            "Trash auto-clean retention must be 0 (never), 30, or 90 days",
        )),
    }
}

pub(super) fn validate_completed_project_auto_archive_days(value: i64) -> Result<i64, ApiError> {
    match value {
        0 | 30 | 90 => Ok(value),
        _ => Err(ApiError::new(
            ErrorCode::InvalidInput,
            "Completed project auto-archive retention must be 0 (never), 30, or 90 days",
        )),
    }
}

pub(super) fn validate_app_settings(settings: &AppSettings) -> Result<(), ApiError> {
    validate_inactive_threshold_days(settings.inactive_threshold_days)?;
    validate_activity_timeline_days(settings.activity_timeline_days)?;
    validate_time_zone(&settings.time_zone)?;
    validate_undo_toast_duration_ms(settings.undo_toast_duration_ms)?;
    validate_trash_auto_clean_days(settings.trash_auto_clean_days)?;
    validate_completed_project_auto_archive_days(settings.completed_project_auto_archive_days)?;
    Ok(())
}

fn parse_bool(raw: Option<&String>, default: bool) -> bool {
    match raw.map(String::as_str) {
        Some("true") | Some("1") => true,
        Some("false") | Some("0") => false,
        _ => default,
    }
}

fn upsert_kv(tx: &Transaction<'_>, key: &str, value: &str) -> Result<(), ApiError> {
    tx.execute(
        "INSERT INTO app_settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, value],
    )
    .map_err(db_error)?;
    Ok(())
}

pub(super) fn write_app_settings_tx(
    tx: &Transaction<'_>,
    settings: &AppSettings,
) -> Result<(), ApiError> {
    validate_app_settings(settings)?;
    let normalized_time_zone = validate_time_zone(&settings.time_zone)?;
    let pairs: [(&str, String); 22] = [
        (KEY_THEME_MODE, settings.theme_mode.as_str().to_string()),
        (KEY_ACCENT_COLOR, settings.accent_color.as_str().to_string()),
        (
            KEY_DISPLAY_DENSITY,
            settings.display_density.as_str().to_string(),
        ),
        (KEY_FONT_SCALE, settings.font_scale.as_str().to_string()),
        (
            KEY_REDUCED_MOTION,
            settings.reduced_motion.as_str().to_string(),
        ),
        (
            KEY_DEFAULT_STARTUP_VIEW,
            settings.default_startup_view.as_str().to_string(),
        ),
        (
            KEY_DEFAULT_PROJECT_FILTER,
            settings.default_project_filter.as_str().to_string(),
        ),
        (
            KEY_INACTIVE_THRESHOLD_DAYS,
            settings.inactive_threshold_days.to_string(),
        ),
        (
            KEY_ACTIVITY_TIMELINE_DAYS,
            settings.activity_timeline_days.to_string(),
        ),
        (
            KEY_WEEK_START_DAY,
            settings.week_start_day.as_str().to_string(),
        ),
        (KEY_DATE_FORMAT, settings.date_format.as_str().to_string()),
        (KEY_TIME_ZONE, normalized_time_zone),
        (
            KEY_DEFAULT_MONTH_DISPLAY_MODE,
            settings.default_month_display_mode.as_str().to_string(),
        ),
        (
            KEY_DEFAULT_RANGE_PRESET,
            settings.default_range_preset.as_str().to_string(),
        ),
        (
            KEY_DEFAULT_RANGE_BREAKDOWN,
            settings.default_range_breakdown.as_str().to_string(),
        ),
        (
            KEY_RANGE_HIDE_EMPTY_DAYS,
            settings.range_hide_empty_days.to_string(),
        ),
        (
            KEY_OVERDUE_BANNER_DEFAULT_EXPANDED,
            settings.overdue_banner_default_expanded.to_string(),
        ),
        (
            KEY_SINGLE_KEY_SHORTCUTS,
            settings.single_key_shortcuts.to_string(),
        ),
        (
            KEY_UNDO_TOAST_DURATION_MS,
            settings.undo_toast_duration_ms.to_string(),
        ),
        (
            KEY_AUTO_CHECK_UPDATES,
            settings.auto_check_updates.to_string(),
        ),
        (
            KEY_TRASH_AUTO_CLEAN_DAYS,
            settings.trash_auto_clean_days.to_string(),
        ),
        (
            KEY_COMPLETED_PROJECT_AUTO_ARCHIVE_DAYS,
            settings.completed_project_auto_archive_days.to_string(),
        ),
    ];
    for (key, value) in pairs {
        upsert_kv(tx, key, &value)?;
    }
    Ok(())
}

pub(crate) fn get_app_settings(connection: &Connection) -> Result<AppSettings, ApiError> {
    let rows = query_all(
        connection,
        "SELECT key, value FROM app_settings",
        [],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    )?;
    let map: HashMap<String, String> = rows.into_iter().collect();
    let defaults = AppSettings::default();

    Ok(AppSettings {
        theme_mode: map
            .get(KEY_THEME_MODE)
            .and_then(|v| ThemeMode::parse(v).ok())
            .unwrap_or(defaults.theme_mode),
        accent_color: map
            .get(KEY_ACCENT_COLOR)
            .and_then(|v| AccentColor::parse(v).ok())
            .unwrap_or(defaults.accent_color),
        display_density: map
            .get(KEY_DISPLAY_DENSITY)
            .and_then(|v| DisplayDensity::parse(v).ok())
            .unwrap_or(defaults.display_density),
        font_scale: map
            .get(KEY_FONT_SCALE)
            .and_then(|v| FontScale::parse(v).ok())
            .unwrap_or(defaults.font_scale),
        reduced_motion: map
            .get(KEY_REDUCED_MOTION)
            .and_then(|v| ReducedMotion::parse(v).ok())
            .unwrap_or(defaults.reduced_motion),
        default_startup_view: map
            .get(KEY_DEFAULT_STARTUP_VIEW)
            .and_then(|v| StartupView::parse(v).ok())
            .unwrap_or(defaults.default_startup_view),
        default_project_filter: map
            .get(KEY_DEFAULT_PROJECT_FILTER)
            .and_then(|v| DefaultProjectFilter::parse(v).ok())
            .unwrap_or(defaults.default_project_filter),
        inactive_threshold_days: map
            .get(KEY_INACTIVE_THRESHOLD_DAYS)
            .and_then(|v| v.parse::<i64>().ok())
            .and_then(|v| validate_inactive_threshold_days(v).ok())
            .unwrap_or(defaults.inactive_threshold_days),
        activity_timeline_days: map
            .get(KEY_ACTIVITY_TIMELINE_DAYS)
            .and_then(|v| v.parse::<i64>().ok())
            .and_then(|v| validate_activity_timeline_days(v).ok())
            .unwrap_or(defaults.activity_timeline_days),
        week_start_day: map
            .get(KEY_WEEK_START_DAY)
            .and_then(|v| WeekStartDay::parse(v).ok())
            .unwrap_or(defaults.week_start_day),
        date_format: map
            .get(KEY_DATE_FORMAT)
            .and_then(|v| DateFormat::parse(v).ok())
            .unwrap_or(defaults.date_format),
        time_zone: map
            .get(KEY_TIME_ZONE)
            .and_then(|v| validate_time_zone(v).ok())
            .unwrap_or(defaults.time_zone),
        default_month_display_mode: map
            .get(KEY_DEFAULT_MONTH_DISPLAY_MODE)
            .and_then(|v| CalendarDisplayMode::parse(v).ok())
            .unwrap_or(defaults.default_month_display_mode),
        default_range_preset: map
            .get(KEY_DEFAULT_RANGE_PRESET)
            .and_then(|v| RangePreset::parse(v).ok())
            .unwrap_or(defaults.default_range_preset),
        default_range_breakdown: map
            .get(KEY_DEFAULT_RANGE_BREAKDOWN)
            .and_then(|v| RangeBreakdownMode::parse(v).ok())
            .unwrap_or(defaults.default_range_breakdown),
        range_hide_empty_days: parse_bool(
            map.get(KEY_RANGE_HIDE_EMPTY_DAYS),
            defaults.range_hide_empty_days,
        ),
        overdue_banner_default_expanded: parse_bool(
            map.get(KEY_OVERDUE_BANNER_DEFAULT_EXPANDED),
            defaults.overdue_banner_default_expanded,
        ),
        single_key_shortcuts: parse_bool(
            map.get(KEY_SINGLE_KEY_SHORTCUTS),
            defaults.single_key_shortcuts,
        ),
        undo_toast_duration_ms: map
            .get(KEY_UNDO_TOAST_DURATION_MS)
            .and_then(|v| v.parse::<i64>().ok())
            .and_then(|v| validate_undo_toast_duration_ms(v).ok())
            .unwrap_or(defaults.undo_toast_duration_ms),
        auto_check_updates: parse_bool(
            map.get(KEY_AUTO_CHECK_UPDATES),
            defaults.auto_check_updates,
        ),
        trash_auto_clean_days: map
            .get(KEY_TRASH_AUTO_CLEAN_DAYS)
            .and_then(|v| v.parse::<i64>().ok())
            .and_then(|v| validate_trash_auto_clean_days(v).ok())
            .unwrap_or(defaults.trash_auto_clean_days),
        completed_project_auto_archive_days: map
            .get(KEY_COMPLETED_PROJECT_AUTO_ARCHIVE_DAYS)
            .and_then(|v| v.parse::<i64>().ok())
            .and_then(|v| validate_completed_project_auto_archive_days(v).ok())
            .unwrap_or(defaults.completed_project_auto_archive_days),
    })
}

pub(crate) fn get_week_start_day(connection: &Connection) -> Result<WeekStartDay, ApiError> {
    let raw: Option<String> = connection
        .query_row(
            "SELECT value FROM app_settings WHERE key=?1",
            params![KEY_WEEK_START_DAY],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    Ok(raw
        .as_deref()
        .and_then(|v| WeekStartDay::parse(v).ok())
        .unwrap_or(WeekStartDay::Monday))
}

pub(crate) fn get_time_zone(connection: &Connection) -> Result<String, ApiError> {
    let raw: Option<String> = connection
        .query_row(
            "SELECT value FROM app_settings WHERE key=?1",
            params![KEY_TIME_ZONE],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    Ok(raw
        .as_deref()
        .and_then(|v| validate_time_zone(v).ok())
        .unwrap_or_else(|| SYSTEM_TIME_ZONE.to_string()))
}

pub(crate) fn get_trash_auto_clean_days(connection: &Connection) -> Result<i64, ApiError> {
    let raw: Option<String> = connection
        .query_row(
            "SELECT value FROM app_settings WHERE key=?1",
            params![KEY_TRASH_AUTO_CLEAN_DAYS],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    Ok(raw
        .as_deref()
        .and_then(|v| v.parse::<i64>().ok())
        .and_then(|v| validate_trash_auto_clean_days(v).ok())
        .unwrap_or(0))
}

pub(crate) fn get_completed_project_auto_archive_days(
    connection: &Connection,
) -> Result<i64, ApiError> {
    let raw: Option<String> = connection
        .query_row(
            "SELECT value FROM app_settings WHERE key=?1",
            params![KEY_COMPLETED_PROJECT_AUTO_ARCHIVE_DAYS],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    Ok(raw
        .as_deref()
        .and_then(|v| v.parse::<i64>().ok())
        .and_then(|v| validate_completed_project_auto_archive_days(v).ok())
        .unwrap_or(AppSettings::default().completed_project_auto_archive_days))
}

pub(crate) fn set_theme_mode(
    connection: &mut Connection,
    mode: &str,
) -> Result<AppSettings, ApiError> {
    let theme_mode = ThemeMode::parse(mode)?;
    with_write_tx(connection, |tx| {
        upsert_kv(tx, KEY_THEME_MODE, theme_mode.as_str())
    })?;
    get_app_settings(connection)
}

pub(crate) fn update_app_settings(
    connection: &mut Connection,
    patch: AppSettingsPatch,
) -> Result<AppSettings, ApiError> {
    let mut writes: Vec<(&'static str, String)> = Vec::new();

    if let Some(raw) = patch.theme_mode {
        writes.push((KEY_THEME_MODE, ThemeMode::parse(&raw)?.as_str().to_string()));
    }
    if let Some(raw) = patch.accent_color {
        writes.push((
            KEY_ACCENT_COLOR,
            AccentColor::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(raw) = patch.display_density {
        writes.push((
            KEY_DISPLAY_DENSITY,
            DisplayDensity::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(raw) = patch.font_scale {
        writes.push((KEY_FONT_SCALE, FontScale::parse(&raw)?.as_str().to_string()));
    }
    if let Some(raw) = patch.reduced_motion {
        writes.push((
            KEY_REDUCED_MOTION,
            ReducedMotion::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(raw) = patch.default_startup_view {
        writes.push((
            KEY_DEFAULT_STARTUP_VIEW,
            StartupView::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(raw) = patch.default_project_filter {
        writes.push((
            KEY_DEFAULT_PROJECT_FILTER,
            DefaultProjectFilter::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(days) = patch.inactive_threshold_days {
        writes.push((
            KEY_INACTIVE_THRESHOLD_DAYS,
            validate_inactive_threshold_days(days)?.to_string(),
        ));
    }
    if let Some(days) = patch.activity_timeline_days {
        writes.push((
            KEY_ACTIVITY_TIMELINE_DAYS,
            validate_activity_timeline_days(days)?.to_string(),
        ));
    }
    if let Some(raw) = patch.week_start_day {
        writes.push((
            KEY_WEEK_START_DAY,
            WeekStartDay::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(raw) = patch.date_format {
        writes.push((
            KEY_DATE_FORMAT,
            DateFormat::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(raw) = patch.time_zone {
        writes.push((KEY_TIME_ZONE, validate_time_zone(&raw)?));
    }
    if let Some(raw) = patch.default_month_display_mode {
        writes.push((
            KEY_DEFAULT_MONTH_DISPLAY_MODE,
            CalendarDisplayMode::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(raw) = patch.default_range_preset {
        writes.push((
            KEY_DEFAULT_RANGE_PRESET,
            RangePreset::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(raw) = patch.default_range_breakdown {
        writes.push((
            KEY_DEFAULT_RANGE_BREAKDOWN,
            RangeBreakdownMode::parse(&raw)?.as_str().to_string(),
        ));
    }
    if let Some(flag) = patch.range_hide_empty_days {
        writes.push((KEY_RANGE_HIDE_EMPTY_DAYS, flag.to_string()));
    }
    if let Some(flag) = patch.overdue_banner_default_expanded {
        writes.push((KEY_OVERDUE_BANNER_DEFAULT_EXPANDED, flag.to_string()));
    }
    if let Some(flag) = patch.single_key_shortcuts {
        writes.push((KEY_SINGLE_KEY_SHORTCUTS, flag.to_string()));
    }
    if let Some(ms) = patch.undo_toast_duration_ms {
        writes.push((
            KEY_UNDO_TOAST_DURATION_MS,
            validate_undo_toast_duration_ms(ms)?.to_string(),
        ));
    }
    if let Some(flag) = patch.auto_check_updates {
        writes.push((KEY_AUTO_CHECK_UPDATES, flag.to_string()));
    }
    if let Some(days) = patch.trash_auto_clean_days {
        writes.push((
            KEY_TRASH_AUTO_CLEAN_DAYS,
            validate_trash_auto_clean_days(days)?.to_string(),
        ));
    }
    if let Some(days) = patch.completed_project_auto_archive_days {
        writes.push((
            KEY_COMPLETED_PROJECT_AUTO_ARCHIVE_DAYS,
            validate_completed_project_auto_archive_days(days)?.to_string(),
        ));
    }

    if !writes.is_empty() {
        with_write_tx(connection, |tx| {
            for (key, value) in &writes {
                upsert_kv(tx, key, value)?;
            }
            Ok(())
        })?;
    }

    get_app_settings(connection)
}

pub(crate) fn reset_app_settings(connection: &mut Connection) -> Result<AppSettings, ApiError> {
    let defaults = AppSettings::default();
    with_write_tx(connection, |tx| {
        tx.execute("DELETE FROM app_settings", [])
            .map_err(db_error)?;
        write_app_settings_tx(tx, &defaults)
    })?;
    get_app_settings(connection)
}
