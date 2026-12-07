use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fmt;

#[derive(Debug)]
struct InvalidEnumValue(String);

impl fmt::Display for InvalidEnumValue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for InvalidEnumValue {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    NotFound,
    InvalidTitle,
    InvalidDate,
    InvalidInput,
    FutureDateForbidden,
    ScheduleInPast,
    TerminalDateBeforeProgress,
    InvalidStatusTransition,
    VersionConflict,
    InvalidParent,
    ReorderMembershipMismatch,
    ParentInTrash,
    DbBusy,
    DbError,
    MigrationError,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl ApiError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn with_details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemStatus {
    Active,
    Completed,
    Canceled,
}

impl ItemStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Completed => "completed",
            Self::Canceled => "canceled",
        }
    }
}

impl ToSql for ItemStatus {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(ToSqlOutput::from(self.as_str()))
    }
}

impl FromSql for ItemStatus {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "active" => Ok(Self::Active),
            "completed" => Ok(Self::Completed),
            "canceled" => Ok(Self::Canceled),
            other => Err(FromSqlError::Other(Box::new(InvalidEnumValue(format!(
                "Invalid status value in database: {other}"
            ))))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TerminalStatus {
    Completed,
    Canceled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ReminderDisplayType {
    Planned,
    Completed,
    Overdue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrashKind {
    Project,
    Reminder,
}

impl TrashKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Project => "project",
            Self::Reminder => "reminder",
        }
    }

    pub fn parse(value: &str) -> Result<Self, ApiError> {
        match value {
            "project" => Ok(Self::Project),
            "reminder" => Ok(Self::Reminder),
            _ => Err(ApiError::new(
                ErrorCode::InvalidInput,
                "Invalid trash category",
            )),
        }
    }
}

impl ToSql for TrashKind {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(ToSqlOutput::from(self.as_str()))
    }
}

impl FromSql for TrashKind {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "project" => Ok(Self::Project),
            "reminder" => Ok(Self::Reminder),
            other => Err(FromSqlError::Other(Box::new(InvalidEnumValue(format!(
                "Invalid trash kind in database: {other}"
            ))))),
        }
    }
}

macro_rules! string_setting_enum {
    (
        $name:ident,
        $err_msg:literal,
        $( $variant:ident => $str_val:literal ),+ $(,)?
    ) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        pub enum $name {
            $(
                #[serde(rename = $str_val)]
                $variant,
            )+
        }

        impl $name {
            pub const fn as_str(self) -> &'static str {
                match self {
                    $( Self::$variant => $str_val, )+
                }
            }

            pub fn parse(value: &str) -> Result<Self, ApiError> {
                match value {
                    $( $str_val => Ok(Self::$variant), )+
                    _ => Err(ApiError::new(ErrorCode::InvalidInput, $err_msg)),
                }
            }
        }

        impl ToSql for $name {
            fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
                Ok(ToSqlOutput::from(self.as_str()))
            }
        }

        impl FromSql for $name {
            fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
                let raw = value.as_str()?;
                Self::parse(raw).map_err(|_| {
                    FromSqlError::Other(Box::new(InvalidEnumValue(format!(
                        "{}: {raw}",
                        $err_msg
                    ))))
                })
            }
        }
    };
}

string_setting_enum!(
    ThemeMode,
    "Invalid theme mode",
    Light => "light",
    Dark => "dark",
    System => "system",
);

string_setting_enum!(
    AccentColor,
    "Invalid accent color",
    Forest => "forest",
    Ocean => "ocean",
    Indigo => "indigo",
    Amber => "amber",
    Plum => "plum",
);

string_setting_enum!(
    DisplayDensity,
    "Invalid display density",
    Comfortable => "comfortable",
    Compact => "compact",
);

string_setting_enum!(
    FontScale,
    "Invalid font scale",
    Sm => "sm",
    Md => "md",
    Lg => "lg",
);

string_setting_enum!(
    ReducedMotion,
    "Invalid reduced motion preference",
    System => "system",
    On => "on",
    Off => "off",
);

string_setting_enum!(
    StartupView,
    "Invalid default startup view",
    Project => "project",
    Today => "today",
    CalendarMonth => "calendar-month",
    CalendarRange => "calendar-range",
    Last => "last",
);

string_setting_enum!(
    DefaultProjectFilter,
    "Invalid default project filter",
    All => "all",
    Active => "active",
    NotLoggedToday => "not-logged-today",
);

string_setting_enum!(
    WeekStartDay,
    "Invalid week start day",
    Monday => "monday",
    Sunday => "sunday",
);

string_setting_enum!(
    DateFormat,
    "Invalid date format",
    EnShort => "en-short",
    Iso => "iso",
    Slash => "slash",
);

string_setting_enum!(
    CalendarDisplayMode,
    "Invalid calendar display mode",
    Both => "both",
    Planned => "planned",
    Actual => "actual",
);

string_setting_enum!(
    RangePreset,
    "Invalid range preset",
    Last7 => "last-7",
    ThisWeek => "this-week",
    Last14 => "last-14",
    Last30 => "last-30",
);

string_setting_enum!(
    RangeBreakdownMode,
    "Invalid range breakdown mode",
    Projects => "projects",
    Days => "days",
);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub theme_mode: ThemeMode,
    pub accent_color: AccentColor,
    pub display_density: DisplayDensity,
    pub font_scale: FontScale,
    pub reduced_motion: ReducedMotion,
    pub default_startup_view: StartupView,
    pub default_project_filter: DefaultProjectFilter,
    pub inactive_threshold_days: i64,
    pub activity_timeline_days: i64,
    pub week_start_day: WeekStartDay,
    pub date_format: DateFormat,
    pub time_zone: String,
    pub default_month_display_mode: CalendarDisplayMode,
    pub default_range_preset: RangePreset,
    pub default_range_breakdown: RangeBreakdownMode,
    pub range_hide_empty_days: bool,
    pub overdue_banner_default_expanded: bool,
    pub single_key_shortcuts: bool,
    pub undo_toast_duration_ms: i64,
    pub auto_check_updates: bool,
    pub trash_auto_clean_days: i64,
    pub completed_project_auto_archive_days: i64,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme_mode: ThemeMode::System,
            accent_color: AccentColor::Forest,
            display_density: DisplayDensity::Comfortable,
            font_scale: FontScale::Md,
            reduced_motion: ReducedMotion::System,
            default_startup_view: StartupView::Project,
            default_project_filter: DefaultProjectFilter::All,
            inactive_threshold_days: 14,
            activity_timeline_days: 7,
            week_start_day: WeekStartDay::Monday,
            date_format: DateFormat::EnShort,
            time_zone: "system".to_string(),
            default_month_display_mode: CalendarDisplayMode::Both,
            default_range_preset: RangePreset::Last7,
            default_range_breakdown: RangeBreakdownMode::Projects,
            range_hide_empty_days: false,
            overdue_banner_default_expanded: false,
            single_key_shortcuts: true,
            undo_toast_duration_ms: 5000,
            auto_check_updates: true,
            trash_auto_clean_days: 0,
            completed_project_auto_archive_days: 30,
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsPatch {
    pub theme_mode: Option<String>,
    pub accent_color: Option<String>,
    pub display_density: Option<String>,
    pub font_scale: Option<String>,
    pub reduced_motion: Option<String>,
    pub default_startup_view: Option<String>,
    pub default_project_filter: Option<String>,
    pub inactive_threshold_days: Option<i64>,
    pub activity_timeline_days: Option<i64>,
    pub week_start_day: Option<String>,
    pub date_format: Option<String>,
    pub time_zone: Option<String>,
    pub default_month_display_mode: Option<String>,
    pub default_range_preset: Option<String>,
    pub default_range_breakdown: Option<String>,
    pub range_hide_empty_days: Option<bool>,
    pub overdue_banner_default_expanded: Option<bool>,
    pub single_key_shortcuts: Option<bool>,
    pub undo_toast_duration_ms: Option<i64>,
    pub auto_check_updates: Option<bool>,
    pub trash_auto_clean_days: Option<i64>,
    pub completed_project_auto_archive_days: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfoDto {
    pub db_path: String,
    pub backups_dir: String,
    pub db_size_bytes: u64,
    pub project_count: i64,
    pub active_project_count: i64,
    pub archived_project_count: i64,
    pub progress_record_count: i64,
    pub reminder_count: i64,
    pub plan_entry_count: i64,
    pub trash_count: i64,
    pub schema_version: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupProjectRecord {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub status: ItemStatus,
    pub completed_date: Option<String>,
    pub canceled_date: Option<String>,
    #[serde(default)]
    pub archived_at: Option<String>,
    #[serde(default)]
    pub archive_exempt: bool,
    pub sort_order: i64,
    pub version: i64,
    pub is_expanded: bool,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub trash_entry_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupProgressRecord {
    pub project_id: String,
    pub progress_date: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupReminderRecord {
    pub id: String,
    pub title: String,
    pub scheduled_date: String,
    pub status: ItemStatus,
    pub completed_date: Option<String>,
    pub completed_action_at: Option<String>,
    pub canceled_date: Option<String>,
    pub sort_order: i64,
    pub version: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub trash_entry_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupTrashEntryRecord {
    pub id: String,
    pub kind: TrashKind,
    pub root_entity_id: String,
    pub title_snapshot: String,
    pub affected_count: i64,
    pub deleted_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPlanEntryRecord {
    pub project_id: String,
    pub plan_date: String,
    pub sort_order: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSnapshotDto {
    pub format: String,
    pub schema_version: i64,
    pub exported_at: String,
    pub app_version: String,
    pub projects: Vec<BackupProjectRecord>,
    pub progress_records: Vec<BackupProgressRecord>,
    pub reminders: Vec<BackupReminderRecord>,
    #[serde(default)]
    pub daily_plan_entries: Vec<BackupPlanEntryRecord>,
    pub trash_entries: Vec<BackupTrashEntryRecord>,
    #[serde(default)]
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqliteBackupResultDto {
    pub path: String,
    pub size_bytes: u64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportBackupResultDto {
    pub project_count: i64,
    pub progress_record_count: i64,
    pub reminder_count: i64,
    pub plan_entry_count: i64,
    pub trash_entry_count: i64,
    pub safety_backup_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashPurgePreviewDto {
    pub retention_days: i64,
    pub expired_project_entries: i64,
    pub expired_reminder_entries: i64,
    pub total_expired_entries: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashPurgeResultDto {
    pub deleted_project_count: i64,
    pub deleted_reminder_count: i64,
    pub purged_entry_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletedArchivePreviewDto {
    pub retention_days: i64,
    pub cutoff_date: String,
    pub eligible_project_count: i64,
    pub eligible_root_count: i64,
    pub eligible_subproject_count: i64,
    pub protected_parent_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletedArchiveResultDto {
    pub archived_project_count: i64,
    pub cutoff_date: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClockContext {
    pub today: String,
    pub week_start: String,
    pub time_zone_label: String,
    pub time_zone_id: String,
    pub time_zone_offset: String,
    pub configured_time_zone: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDto {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub status: ItemStatus,
    pub completed_date: Option<String>,
    pub canceled_date: Option<String>,
    pub archived_at: Option<String>,
    pub sort_order: i64,
    pub version: i64,
    pub is_expanded: bool,
    pub recent_progress_dates: Vec<String>,
    pub progress_count: i64,
    pub progressed_today: bool,
    pub planned_today: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetailDto {
    #[serde(flatten)]
    pub project: ProjectDto,
    pub parent_path: Vec<String>,
    pub progress_dates: Vec<String>,
    pub upcoming_plan_dates: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderDto {
    pub id: String,
    pub title: String,
    pub scheduled_date: String,
    pub status: ItemStatus,
    pub completed_date: Option<String>,
    pub completed_action_at: Option<String>,
    pub canceled_date: Option<String>,
    pub sort_order: i64,
    pub version: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDailyItem {
    pub project_id: String,
    pub title: String,
    pub parent_path: Vec<String>,
    pub short_id: Option<String>,
    pub status: ItemStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progressed_same_day: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderDailyItem {
    pub reminder: ReminderDto,
    pub display_type: ReminderDisplayType,
    pub is_planned_and_completed_same_day: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyDayDto {
    pub date: String,
    pub completed_projects: Vec<ProjectDailyItem>,
    pub progressed_projects: Vec<ProjectDailyItem>,
    pub planned_projects: Vec<ProjectDailyItem>,
    pub planned_reminders: Vec<ReminderDailyItem>,
    pub overdue_reminders: Vec<ReminderDailyItem>,
    pub cross_day_completed_reminders: Vec<ReminderDailyItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyWeekDto {
    pub week_start: String,
    pub today: String,
    pub days: Vec<DailyDayDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyRangeDto {
    pub start_date: String,
    pub end_date: String,
    pub today: String,
    pub overdue_reminders: Vec<ReminderDailyItem>,
    pub days: Vec<DailyDayDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthDayDto {
    pub date: String,
    pub in_current_month: bool,
    pub completed_project_count: i64,
    pub progressed_project_count: i64,
    pub completed_projects: Vec<ProjectDailyItem>,
    pub progressed_projects: Vec<ProjectDailyItem>,
    pub planned_projects: Vec<ProjectDailyItem>,
    pub planned_reminders: Vec<ReminderDailyItem>,
    pub cross_day_completed_reminders: Vec<ReminderDailyItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthCalendarDto {
    pub month: String,
    pub grid_start: String,
    pub grid_end: String,
    pub today: String,
    pub overdue_reminders: Vec<ReminderDailyItem>,
    pub days: Vec<MonthDayDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyPlanItemDto {
    pub project: ProjectDailyItem,
    pub project_version: i64,
    pub sort_order: i64,
    pub progressed_on_date: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyPlanDto {
    pub date: String,
    pub today: String,
    pub editable: bool,
    pub items: Vec<DailyPlanItemDto>,
    pub unplanned_progressed: Vec<ProjectDailyItem>,
    pub reminders: Vec<ReminderDailyItem>,
    pub overdue_reminders: Vec<ReminderDailyItem>,
    pub carry_over_candidate_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CarryOverResultDto {
    pub carried_count: i64,
    pub plan: DailyPlanDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntryDto {
    pub id: String,
    pub kind: TrashKind,
    pub root_entity_id: String,
    pub title_snapshot: String,
    pub deleted_at: String,
    pub affected_count_at_delete: i64,
    pub current_descendant_count: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResult {
    pub active_node_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub kind: TrashKind,
    pub restored_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteResult {
    pub deleted_project_count: i64,
    pub deleted_reminder_count: i64,
}

#[derive(Debug, Clone)]
pub struct ProjectRecord {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub status: ItemStatus,
    pub completed_date: Option<String>,
    pub canceled_date: Option<String>,
    pub archived_at: Option<String>,
    pub archive_exempt: bool,
    pub sort_order: i64,
    pub version: i64,
    pub is_expanded: bool,
}

#[derive(Debug, Clone)]
pub struct ReminderRecord {
    pub id: String,
    pub title: String,
    pub scheduled_date: String,
    pub status: ItemStatus,
    pub completed_date: Option<String>,
    pub completed_action_at: Option<String>,
    pub canceled_date: Option<String>,
    pub sort_order: i64,
    pub version: i64,
}
