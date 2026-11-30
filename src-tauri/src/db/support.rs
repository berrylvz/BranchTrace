use crate::models::{ApiError, ClockContext, ErrorCode, WeekStartDay};
use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use rusqlite::{
    Connection, ErrorCode as SqliteErrorCode, Params, Row, Transaction, TransactionBehavior,
};

pub const SYSTEM_TIME_ZONE: &str = "system";

fn begin_immediate(connection: &mut Connection) -> Result<Transaction<'_>, ApiError> {
    connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)
}

pub(super) fn with_write_tx<T>(
    connection: &mut Connection,
    operation: impl FnOnce(&Transaction<'_>) -> Result<T, ApiError>,
) -> Result<T, ApiError> {
    let tx = begin_immediate(connection)?;
    let result = operation(&tx)?;
    tx.commit().map_err(db_error)?;
    Ok(result)
}

pub(super) fn query_all<T>(
    connection: &Connection,
    sql: &str,
    params: impl Params,
    mapper: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>, ApiError> {
    let mut statement = connection.prepare(sql).map_err(db_error)?;
    let rows = statement.query_map(params, mapper).map_err(db_error)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)
}

pub(super) fn db_error(error: rusqlite::Error) -> ApiError {
    match &error {
        rusqlite::Error::SqliteFailure(code, _)
            if code.code == SqliteErrorCode::DatabaseBusy
                || code.code == SqliteErrorCode::DatabaseLocked =>
        {
            ApiError::new(
                ErrorCode::DbBusy,
                "Database is currently busy. Please try again shortly.",
            )
        }
        _ => ApiError::new(
            ErrorCode::DbError,
            format!("Database operation failed: {error}"),
        ),
    }
}

pub(super) fn now_utc() -> String {
    Utc::now().to_rfc3339()
}

pub(crate) fn validate_time_zone(raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ApiError::new(
            ErrorCode::InvalidInput,
            "Time zone cannot be empty",
        ));
    }
    if trimmed.eq_ignore_ascii_case(SYSTEM_TIME_ZONE) {
        return Ok(SYSTEM_TIME_ZONE.to_string());
    }
    let tz = jiff::tz::TimeZone::get(trimmed).map_err(|_| {
        ApiError::new(
            ErrorCode::InvalidInput,
            format!("Invalid IANA time zone: {trimmed}"),
        )
    })?;
    Ok(tz.iana_name().unwrap_or(trimmed).to_string())
}

fn resolve_time_zone(setting: &str) -> jiff::tz::TimeZone {
    let trimmed = setting.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case(SYSTEM_TIME_ZONE) {
        return jiff::tz::TimeZone::system();
    }
    jiff::tz::TimeZone::get(trimmed).unwrap_or_else(|_| jiff::tz::TimeZone::system())
}

fn utc_to_zoned(now: DateTime<Utc>, time_zone_setting: &str) -> jiff::Zoned {
    let timestamp = jiff::Timestamp::new(now.timestamp(), now.timestamp_subsec_nanos() as i32)
        .unwrap_or_else(|_| jiff::Timestamp::now());
    timestamp.to_zoned(resolve_time_zone(time_zone_setting))
}

pub(super) fn format_offset_label(offset_seconds: i32) -> String {
    if offset_seconds == 0 {
        return "UTC".to_string();
    }
    let sign = if offset_seconds >= 0 { '+' } else { '-' };
    let total_minutes = offset_seconds.abs() / 60;
    let hours = total_minutes / 60;
    let minutes = total_minutes % 60;
    if minutes == 0 {
        format!("UTC{sign}{hours}")
    } else {
        format!("UTC{sign}{hours}:{minutes:02}")
    }
}

pub(super) fn today_in_time_zone_at(time_zone_setting: &str, now: DateTime<Utc>) -> NaiveDate {
    let zoned = utc_to_zoned(now, time_zone_setting);
    let date = zoned.date();
    NaiveDate::from_ymd_opt(date.year() as i32, date.month() as u32, date.day() as u32)
        .expect("jiff civil date is always a valid NaiveDate")
}

pub(super) fn app_today(connection: &Connection) -> NaiveDate {
    let setting =
        super::settings::get_time_zone(connection).unwrap_or_else(|_| SYSTEM_TIME_ZONE.to_string());
    today_in_time_zone_at(&setting, Utc::now())
}

pub(super) fn format_backup_stamp_in_tz(time_zone_setting: &str, now: DateTime<Utc>) -> String {
    let zoned = utc_to_zoned(now, time_zone_setting);
    let dt = zoned.datetime();
    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        dt.year(),
        dt.month(),
        dt.day(),
        dt.hour(),
        dt.minute(),
        dt.second()
    )
}

#[cfg(test)]
pub(super) fn local_today() -> NaiveDate {
    today_in_time_zone_at(SYSTEM_TIME_ZONE, Utc::now())
}

pub(super) fn clock_context_for_at(
    week_start_day: WeekStartDay,
    time_zone_setting: &str,
    now: DateTime<Utc>,
) -> ClockContext {
    let configured =
        validate_time_zone(time_zone_setting).unwrap_or_else(|_| SYSTEM_TIME_ZONE.to_string());
    let zoned = utc_to_zoned(now, &configured);
    let date = zoned.date();
    let today = NaiveDate::from_ymd_opt(date.year() as i32, date.month() as u32, date.day() as u32)
        .expect("jiff civil date is always a valid NaiveDate");
    let offset = match week_start_day {
        WeekStartDay::Monday => today.weekday().num_days_from_monday() as i64,
        WeekStartDay::Sunday => today.weekday().num_days_from_sunday() as i64,
    };
    let week_start = today - Duration::days(offset);
    let offset_label = format_offset_label(zoned.offset().seconds());
    let time_zone_id = zoned
        .time_zone()
        .iana_name()
        .map(str::to_string)
        .unwrap_or_else(|| offset_label.clone());
    let time_zone_label = if time_zone_id == "UTC" || time_zone_id == offset_label {
        offset_label.clone()
    } else {
        format!("{time_zone_id} ({offset_label})")
    };
    ClockContext {
        today: today.format("%Y-%m-%d").to_string(),
        week_start: week_start.format("%Y-%m-%d").to_string(),
        time_zone_label,
        time_zone_id,
        time_zone_offset: offset_label,
        configured_time_zone: configured,
    }
}

pub fn clock_context_for(week_start_day: WeekStartDay, time_zone_setting: &str) -> ClockContext {
    clock_context_for_at(week_start_day, time_zone_setting, Utc::now())
}

#[cfg(test)]
pub fn clock_context() -> ClockContext {
    clock_context_for(WeekStartDay::Monday, SYSTEM_TIME_ZONE)
}

pub(super) fn parse_date(value: &str) -> Result<NaiveDate, ApiError> {
    let bytes = value.as_bytes();
    let valid_shape = bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| index == 4 || index == 7 || byte.is_ascii_digit());
    if !valid_shape {
        return Err(ApiError::new(
            ErrorCode::InvalidDate,
            format!("Invalid date: {value}"),
        ));
    }
    let parsed = NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| ApiError::new(ErrorCode::InvalidDate, format!("Invalid date: {value}")))?;
    if parsed.format("%Y-%m-%d").to_string() != value {
        return Err(ApiError::new(
            ErrorCode::InvalidDate,
            format!("Invalid date: {value}"),
        ));
    }
    Ok(parsed)
}

pub(super) fn parse_month(value: &str) -> Result<NaiveDate, ApiError> {
    if value.len() != 7 {
        return Err(ApiError::new(
            ErrorCode::InvalidDate,
            "Month must use YYYY-MM format",
        ));
    }
    parse_date(&format!("{value}-01"))
}

pub(super) fn date_string(value: NaiveDate) -> String {
    value.format("%Y-%m-%d").to_string()
}

pub(super) fn validate_title(title: &str) -> Result<String, ApiError> {
    let trimmed = title.trim();
    let length = trimmed.chars().count();
    if length == 0 || length > 500 {
        return Err(ApiError::new(
            ErrorCode::InvalidTitle,
            "Title cannot be empty and must be 500 characters or fewer",
        ));
    }
    Ok(trimmed.to_string())
}

fn version_error(expected: i64, actual: i64) -> ApiError {
    ApiError::new(
        ErrorCode::VersionConflict,
        "This item was modified elsewhere. Please refresh and try again.",
    )
    .with_details(serde_json::json!({ "expectedVersion": expected, "actualVersion": actual }))
}

pub(super) fn check_version(expected: i64, actual: i64) -> Result<(), ApiError> {
    if expected == actual {
        Ok(())
    } else {
        Err(version_error(expected, actual))
    }
}

pub(super) fn check_reorder_membership(
    current: &[String],
    ordered_ids: &[String],
    message: &str,
) -> Result<(), ApiError> {
    let mut expected = current.to_vec();
    let mut supplied = ordered_ids.to_vec();
    expected.sort();
    supplied.sort();
    if expected != supplied {
        return Err(ApiError::new(ErrorCode::ReorderMembershipMismatch, message));
    }
    Ok(())
}
