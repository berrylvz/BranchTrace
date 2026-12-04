use super::repo::{
    load_progress_map, load_project_records, load_reminder_records, project_parent_paths,
    reminder_dto, tree_order, ProgressMap,
};
use super::settings::get_week_start_day;
use super::support::{app_today, date_string, parse_date, parse_month, query_all};
use crate::models::{
    ApiError, DailyDayDto, DailyRangeDto, DailyWeekDto, ErrorCode, ItemStatus, MonthCalendarDto,
    MonthDayDto, ProjectDailyItem, ProjectRecord, ReminderDailyItem, ReminderDisplayType,
    ReminderRecord, WeekStartDay,
};
use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::{params, Connection};
use std::collections::HashMap;

pub(super) const MAX_DAILY_RANGE_DAYS: i64 = 30;

pub(super) trait DayReminderBuckets {
    fn planned_mut(&mut self) -> &mut Vec<ReminderDailyItem>;
    fn cross_day_completed_mut(&mut self) -> &mut Vec<ReminderDailyItem>;
}

trait DayProjectBuckets {
    fn completed_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem>;
    fn progressed_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem>;
    fn planned_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem>;
}

impl DayReminderBuckets for DailyDayDto {
    fn planned_mut(&mut self) -> &mut Vec<ReminderDailyItem> {
        &mut self.planned_reminders
    }

    fn cross_day_completed_mut(&mut self) -> &mut Vec<ReminderDailyItem> {
        &mut self.cross_day_completed_reminders
    }
}

impl DayProjectBuckets for DailyDayDto {
    fn completed_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem> {
        &mut self.completed_projects
    }

    fn progressed_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem> {
        &mut self.progressed_projects
    }

    fn planned_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem> {
        &mut self.planned_projects
    }
}

impl DayReminderBuckets for MonthDayDto {
    fn planned_mut(&mut self) -> &mut Vec<ReminderDailyItem> {
        &mut self.planned_reminders
    }

    fn cross_day_completed_mut(&mut self) -> &mut Vec<ReminderDailyItem> {
        &mut self.cross_day_completed_reminders
    }
}

impl DayProjectBuckets for MonthDayDto {
    fn completed_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem> {
        &mut self.completed_projects
    }

    fn progressed_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem> {
        &mut self.progressed_projects
    }

    fn planned_projects_mut(&mut self) -> &mut Vec<ProjectDailyItem> {
        &mut self.planned_projects
    }
}

fn month_range_error() -> ApiError {
    ApiError::new(
        ErrorCode::InvalidDate,
        "Month range is outside supported dates",
    )
}

fn build_week_dates(week_start: &str) -> Result<Vec<String>, ApiError> {
    let start = parse_date(week_start)?;
    if start.weekday().number_from_monday() != 1 {
        return Err(ApiError::new(
            ErrorCode::InvalidDate,
            "Week start date must be a Monday",
        ));
    }
    let mut dates = Vec::with_capacity(7);
    for offset in 0..7 {
        let day = start
            .checked_add_signed(Duration::days(offset))
            .ok_or_else(|| {
                ApiError::new(
                    ErrorCode::InvalidDate,
                    "Week range is outside supported dates",
                )
            })?;
        dates.push(date_string(day));
    }
    Ok(dates)
}

fn build_range_dates(start_date: &str, end_date: &str) -> Result<Vec<String>, ApiError> {
    let start = parse_date(start_date)?;
    let end = parse_date(end_date)?;
    if start > end {
        return Err(ApiError::new(
            ErrorCode::InvalidDate,
            "Start date must be on or before end date",
        ));
    }
    let total_days = (end - start).num_days() + 1;
    if total_days > MAX_DAILY_RANGE_DAYS {
        return Err(ApiError::new(
            ErrorCode::InvalidDate,
            "Date range cannot exceed 30 days",
        ));
    }
    let mut dates = Vec::with_capacity(total_days as usize);
    for offset in 0..total_days {
        let day = start
            .checked_add_signed(Duration::days(offset))
            .ok_or_else(|| {
                ApiError::new(
                    ErrorCode::InvalidDate,
                    "Date range is outside supported dates",
                )
            })?;
        dates.push(date_string(day));
    }
    Ok(dates)
}

fn build_month_grid(
    month: &str,
    week_start_day: WeekStartDay,
) -> Result<
    (
        NaiveDate,
        NaiveDate,
        Vec<MonthDayDto>,
        HashMap<String, usize>,
    ),
    ApiError,
> {
    let first_day = parse_month(month)?;
    let next_month_first = if first_day.month() == 12 {
        NaiveDate::from_ymd_opt(first_day.year() + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(first_day.year(), first_day.month() + 1, 1)
    }
    .ok_or_else(month_range_error)?;
    let last_day = next_month_first
        .checked_sub_signed(Duration::days(1))
        .ok_or_else(month_range_error)?;
    let (leading_days, trailing_days) = match week_start_day {
        WeekStartDay::Monday => (
            first_day.weekday().num_days_from_monday() as i64,
            (6 - last_day.weekday().num_days_from_monday()) as i64,
        ),
        WeekStartDay::Sunday => (
            first_day.weekday().num_days_from_sunday() as i64,
            (6 - last_day.weekday().num_days_from_sunday()) as i64,
        ),
    };
    let grid_start = first_day
        .checked_sub_signed(Duration::days(leading_days))
        .ok_or_else(month_range_error)?;
    let grid_end = last_day
        .checked_add_signed(Duration::days(trailing_days))
        .ok_or_else(month_range_error)?;

    let total_days = (grid_end - grid_start).num_days() + 1;
    let mut days = Vec::with_capacity(total_days as usize);
    let mut day_indexes = HashMap::with_capacity(total_days as usize);
    for offset in 0..total_days {
        let current = grid_start
            .checked_add_signed(Duration::days(offset))
            .ok_or_else(month_range_error)?;
        let iso = date_string(current);
        day_indexes.insert(iso.clone(), days.len());
        days.push(MonthDayDto {
            in_current_month: iso.starts_with(month),
            date: iso,
            completed_project_count: 0,
            progressed_project_count: 0,
            completed_projects: Vec::new(),
            progressed_projects: Vec::new(),
            planned_projects: Vec::new(),
            planned_reminders: Vec::new(),
            cross_day_completed_reminders: Vec::new(),
        });
    }
    Ok((grid_start, grid_end, days, day_indexes))
}

pub(super) fn make_project_daily_item(
    record: &ProjectRecord,
    paths: &HashMap<String, Vec<String>>,
    progressed_same_day: Option<bool>,
) -> ProjectDailyItem {
    ProjectDailyItem {
        project_id: record.id.clone(),
        title: record.title.clone(),
        parent_path: paths.get(&record.id).cloned().unwrap_or_default(),
        short_id: None,
        status: record.status,
        progressed_same_day,
    }
}

fn populate_day_projects<D: DayProjectBuckets>(
    days: &mut [D],
    day_indexes: &HashMap<String, usize>,
    ordered_records: &[ProjectRecord],
    progress: &ProgressMap,
    paths: &HashMap<String, Vec<String>>,
) {
    let mut completed_positions: HashMap<(usize, &str), usize> = HashMap::new();
    for record in ordered_records {
        if record.status == ItemStatus::Completed {
            if let Some(&index) = record
                .completed_date
                .as_deref()
                .and_then(|date| day_indexes.get(date))
            {
                let item = make_project_daily_item(record, paths, Some(false));
                let completed = days[index].completed_projects_mut();
                completed_positions.insert((index, record.id.as_str()), completed.len());
                completed.push(item);
            }
        }
        let Some(project_dates) = progress.get(&record.id) else {
            continue;
        };
        for progress_date in project_dates {
            let Some(&index) = day_indexes.get(progress_date) else {
                continue;
            };
            if let Some(&position) = completed_positions.get(&(index, record.id.as_str())) {
                days[index].completed_projects_mut()[position].progressed_same_day = Some(true);
            } else {
                days[index]
                    .progressed_projects_mut()
                    .push(make_project_daily_item(record, paths, None));
            }
        }
    }
}

fn load_plan_entries_between(
    connection: &Connection,
    start_date: &str,
    end_date: &str,
) -> Result<Vec<(String, String)>, ApiError> {
    query_all(
        connection,
        "SELECT e.project_id, e.plan_date
         FROM daily_plan_entries e
         JOIN projects p ON p.id = e.project_id
         WHERE e.plan_date BETWEEN ?1 AND ?2 AND p.deleted_at IS NULL
         ORDER BY e.plan_date, e.sort_order, e.project_id",
        params![start_date, end_date],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    )
}

fn populate_day_plans<D: DayProjectBuckets>(
    days: &mut [D],
    day_indexes: &HashMap<String, usize>,
    records: &[ProjectRecord],
    paths: &HashMap<String, Vec<String>>,
    plan_entries: &[(String, String)],
) {
    if plan_entries.is_empty() {
        return;
    }
    let by_id: HashMap<&str, &ProjectRecord> = records
        .iter()
        .map(|record| (record.id.as_str(), record))
        .collect();
    for (project_id, plan_date) in plan_entries {
        let Some(&index) = day_indexes.get(plan_date) else {
            continue;
        };
        let Some(&record) = by_id.get(project_id.as_str()) else {
            continue;
        };
        days[index]
            .planned_projects_mut()
            .push(make_project_daily_item(record, paths, None));
    }
}

pub(super) fn bucket_reminders<D: DayReminderBuckets>(
    days: &mut [D],
    reminders: Vec<ReminderRecord>,
    today_str: &str,
    day_indexes: &HashMap<String, usize>,
) -> Vec<ReminderDailyItem> {
    let mut overdue = Vec::new();
    for record in reminders {
        let reminder = reminder_dto(&record);
        if let Some(&index) = day_indexes.get(&record.scheduled_date) {
            days[index].planned_mut().push(ReminderDailyItem {
                reminder: reminder.clone(),
                display_type: ReminderDisplayType::Planned,
                is_planned_and_completed_same_day: record.status == ItemStatus::Completed
                    && record.completed_date.as_deref() == Some(record.scheduled_date.as_str()),
            });
        }
        if record.status == ItemStatus::Completed {
            if let Some(completed_date) = record
                .completed_date
                .as_deref()
                .filter(|date| *date != record.scheduled_date.as_str())
            {
                if let Some(&index) = day_indexes.get(completed_date) {
                    days[index]
                        .cross_day_completed_mut()
                        .push(ReminderDailyItem {
                            reminder: reminder.clone(),
                            display_type: ReminderDisplayType::Completed,
                            is_planned_and_completed_same_day: false,
                        });
                }
            }
        }
        if record.status == ItemStatus::Active && record.scheduled_date.as_str() < today_str {
            overdue.push(ReminderDailyItem {
                reminder,
                display_type: ReminderDisplayType::Overdue,
                is_planned_and_completed_same_day: false,
            });
        }
    }
    overdue
}

pub(super) fn sort_project_daily_items(items: &mut [ProjectDailyItem]) {
    items.sort_by(|a, b| a.title.cmp(&b.title).then(a.project_id.cmp(&b.project_id)));
}

pub(super) fn sort_planned_reminders(items: &mut [ReminderDailyItem]) {
    items.sort_by(|a, b| {
        a.reminder
            .sort_order
            .cmp(&b.reminder.sort_order)
            .then(a.reminder.id.cmp(&b.reminder.id))
    });
}

pub(super) fn sort_overdue_reminders(items: &mut [ReminderDailyItem]) {
    items.sort_by(|a, b| {
        a.reminder
            .scheduled_date
            .cmp(&b.reminder.scheduled_date)
            .then(a.reminder.sort_order.cmp(&b.reminder.sort_order))
            .then(a.reminder.id.cmp(&b.reminder.id))
    });
}

pub(super) fn sort_cross_day_completed_reminders(items: &mut [ReminderDailyItem]) {
    items.sort_by(|a, b| {
        a.reminder
            .completed_action_at
            .cmp(&b.reminder.completed_action_at)
            .then(a.reminder.id.cmp(&b.reminder.id))
    });
}

fn build_daily_days_on(
    connection: &Connection,
    dates: Vec<String>,
    today: NaiveDate,
) -> Result<(String, Vec<ReminderDailyItem>, Vec<DailyDayDto>), ApiError> {
    let today_str = date_string(today);
    let records = load_project_records(connection, false)?;
    let ordered_records = tree_order(&records);
    let progress = load_progress_map(connection)?;
    let paths = project_parent_paths(&records)?;

    let mut days: Vec<DailyDayDto> = dates
        .iter()
        .map(|date| DailyDayDto {
            date: date.clone(),
            completed_projects: Vec::new(),
            progressed_projects: Vec::new(),
            planned_projects: Vec::new(),
            planned_reminders: Vec::new(),
            overdue_reminders: Vec::new(),
            cross_day_completed_reminders: Vec::new(),
        })
        .collect();
    let plan_entries = match (dates.first(), dates.last()) {
        (Some(start), Some(end)) => load_plan_entries_between(connection, start, end)?,
        _ => Vec::new(),
    };
    let day_indexes: HashMap<String, usize> = dates
        .into_iter()
        .enumerate()
        .map(|(index, date)| (date, index))
        .collect();
    let today_index = day_indexes.get(&today_str).copied();

    populate_day_projects(&mut days, &day_indexes, &ordered_records, &progress, &paths);
    populate_day_plans(&mut days, &day_indexes, &records, &paths, &plan_entries);

    let reminders = load_reminder_records(connection)?;
    let mut overdue = bucket_reminders(&mut days, reminders, &today_str, &day_indexes);
    sort_overdue_reminders(&mut overdue);
    if let Some(index) = today_index {
        days[index].overdue_reminders = overdue.clone();
    }

    for day in &mut days {
        sort_project_daily_items(&mut day.completed_projects);
        sort_project_daily_items(&mut day.progressed_projects);
        sort_planned_reminders(&mut day.planned_reminders);
        sort_overdue_reminders(&mut day.overdue_reminders);
        sort_cross_day_completed_reminders(&mut day.cross_day_completed_reminders);
        apply_short_ids(
            &mut day.completed_projects,
            &mut day.progressed_projects,
            &mut day.planned_projects,
        );
    }

    Ok((today_str, overdue, days))
}

pub(super) fn get_daily_week_on(
    connection: &Connection,
    week_start: &str,
    today: NaiveDate,
) -> Result<DailyWeekDto, ApiError> {
    let dates = build_week_dates(week_start)?;
    let (today_str, _overdue, days) = build_daily_days_on(connection, dates, today)?;

    Ok(DailyWeekDto {
        week_start: week_start.to_string(),
        today: today_str,
        days,
    })
}

pub(crate) fn get_daily_week(
    connection: &Connection,
    week_start: &str,
) -> Result<DailyWeekDto, ApiError> {
    get_daily_week_on(connection, week_start, app_today(connection))
}

pub(super) fn get_daily_range_on(
    connection: &Connection,
    start_date: &str,
    end_date: &str,
    today: NaiveDate,
) -> Result<DailyRangeDto, ApiError> {
    let dates = build_range_dates(start_date, end_date)?;
    let (today_str, overdue_reminders, days) = build_daily_days_on(connection, dates, today)?;

    Ok(DailyRangeDto {
        start_date: start_date.to_string(),
        end_date: end_date.to_string(),
        today: today_str,
        overdue_reminders,
        days,
    })
}

pub(crate) fn get_daily_range(
    connection: &Connection,
    start_date: &str,
    end_date: &str,
) -> Result<DailyRangeDto, ApiError> {
    get_daily_range_on(connection, start_date, end_date, app_today(connection))
}

pub(super) fn get_month_calendar_on(
    connection: &Connection,
    month: &str,
    today: NaiveDate,
) -> Result<MonthCalendarDto, ApiError> {
    let week_start_day = get_week_start_day(connection)?;
    let (grid_start, grid_end, mut days, day_indexes) = build_month_grid(month, week_start_day)?;
    let grid_start_str = date_string(grid_start);
    let grid_end_str = date_string(grid_end);
    let records = load_project_records(connection, false)?;
    let ordered_records = tree_order(&records);
    let progress = load_progress_map(connection)?;
    let paths = project_parent_paths(&records)?;
    populate_day_projects(&mut days, &day_indexes, &ordered_records, &progress, &paths);
    let plan_entries = load_plan_entries_between(connection, &grid_start_str, &grid_end_str)?;
    populate_day_plans(&mut days, &day_indexes, &records, &paths, &plan_entries);

    let today_str = date_string(today);
    let reminders = load_reminder_records(connection)?;
    let mut overdue_reminders = bucket_reminders(&mut days, reminders, &today_str, &day_indexes);

    for day in &mut days {
        sort_project_daily_items(&mut day.completed_projects);
        sort_project_daily_items(&mut day.progressed_projects);
        apply_short_ids(
            &mut day.completed_projects,
            &mut day.progressed_projects,
            &mut day.planned_projects,
        );
        day.completed_project_count = day.completed_projects.len() as i64;
        day.progressed_project_count = day.progressed_projects.len() as i64;
        sort_planned_reminders(&mut day.planned_reminders);
        sort_cross_day_completed_reminders(&mut day.cross_day_completed_reminders);
    }
    sort_overdue_reminders(&mut overdue_reminders);

    Ok(MonthCalendarDto {
        month: month.to_string(),
        grid_start: grid_start_str,
        grid_end: grid_end_str,
        today: today_str,
        overdue_reminders,
        days,
    })
}

pub(crate) fn get_month_calendar(
    connection: &Connection,
    month: &str,
) -> Result<MonthCalendarDto, ApiError> {
    get_month_calendar_on(connection, month, app_today(connection))
}

pub(super) fn apply_short_ids_refs(items: &mut [&mut ProjectDailyItem]) {
    let mut groups: HashMap<(Vec<String>, String), Vec<String>> = HashMap::new();
    for item in items.iter() {
        let ids = groups
            .entry((item.parent_path.clone(), item.title.clone()))
            .or_default();
        if !ids.contains(&item.project_id) {
            ids.push(item.project_id.clone());
        }
    }
    for item in items.iter_mut() {
        let key = (item.parent_path.clone(), item.title.clone());
        let Some(ids) = groups.get(&key) else {
            continue;
        };
        if ids.len() <= 1 {
            continue;
        }
        let id_chars: Vec<char> = item.project_id.chars().collect();
        let mut chosen = item.project_id.clone();
        for length in 1..=id_chars.len() {
            let prefix: String = id_chars.iter().take(length).collect();
            let matches = ids
                .iter()
                .filter(|other| other.chars().take(length).collect::<String>() == prefix)
                .count();
            if matches == 1 {
                chosen = prefix;
                break;
            }
        }
        item.short_id = Some(chosen);
    }
}

pub(super) fn apply_short_ids(
    completed: &mut [ProjectDailyItem],
    progressed: &mut [ProjectDailyItem],
    planned: &mut [ProjectDailyItem],
) {
    let mut refs: Vec<&mut ProjectDailyItem> = completed
        .iter_mut()
        .chain(progressed.iter_mut())
        .chain(planned.iter_mut())
        .collect();
    apply_short_ids_refs(&mut refs);
}
