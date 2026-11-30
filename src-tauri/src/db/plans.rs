use super::repo::{
    load_progress_map, load_project_records, load_reminder_records, project_parent_paths,
    require_project,
};
use super::support::{
    app_today, check_reorder_membership, date_string, db_error, now_utc, parse_date, query_all,
    with_write_tx,
};
use super::views::{
    apply_short_ids_refs, bucket_reminders, make_project_daily_item,
    sort_cross_day_completed_reminders, sort_overdue_reminders, sort_planned_reminders,
    sort_project_daily_items, DayReminderBuckets,
};
use crate::models::{
    ApiError, CarryOverResultDto, DailyPlanDto, DailyPlanItemDto, ErrorCode, ItemStatus,
    ProjectDailyItem, ProjectRecord, ReminderDailyItem,
};
use chrono::{Duration, NaiveDate};
use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};

struct SingleDayReminderBucket {
    planned: Vec<ReminderDailyItem>,
    cross_day_completed: Vec<ReminderDailyItem>,
}

impl DayReminderBuckets for SingleDayReminderBucket {
    fn planned_mut(&mut self) -> &mut Vec<ReminderDailyItem> {
        &mut self.planned
    }

    fn cross_day_completed_mut(&mut self) -> &mut Vec<ReminderDailyItem> {
        &mut self.cross_day_completed
    }
}

fn resolve_plan_date(
    requested_date: Option<String>,
    today: NaiveDate,
) -> Result<(NaiveDate, String), ApiError> {
    match requested_date {
        Some(value) => {
            let parsed = parse_date(&value)?;
            Ok((parsed, value))
        }
        None => Ok((today, date_string(today))),
    }
}

fn ensure_plan_date_editable(date: NaiveDate, today: NaiveDate) -> Result<(), ApiError> {
    if date < today {
        return Err(ApiError::new(
            ErrorCode::ScheduleInPast,
            "Cannot modify daily plan for a past date",
        ));
    }
    Ok(())
}

fn next_plan_sort_base(connection: &Connection, date: &str) -> Result<i64, ApiError> {
    connection
        .query_row(
            "SELECT COALESCE(MAX(sort_order), 0) FROM daily_plan_entries WHERE plan_date=?1",
            params![date],
            |row| row.get(0),
        )
        .map_err(db_error)
}

fn count_carry_over_candidates(
    connection: &Connection,
    from_date: &str,
    to_date: &str,
) -> Result<i64, ApiError> {
    connection
        .query_row(
            "SELECT COUNT(*)
             FROM daily_plan_entries e
             JOIN projects p ON p.id = e.project_id
             WHERE e.plan_date = ?1
               AND p.deleted_at IS NULL
               AND p.status = 'active'
               AND NOT EXISTS (
                   SELECT 1 FROM progress_records pr
                   WHERE pr.project_id = e.project_id AND pr.progress_date = ?1
               )
               AND NOT EXISTS (
                   SELECT 1 FROM daily_plan_entries e2
                   WHERE e2.project_id = e.project_id AND e2.plan_date = ?2
               )",
            params![from_date, to_date],
            |row| row.get(0),
        )
        .map_err(db_error)
}

pub(super) fn get_daily_plan_on(
    connection: &Connection,
    requested_date: Option<String>,
    today: NaiveDate,
) -> Result<DailyPlanDto, ApiError> {
    let (target_date, date_str) = resolve_plan_date(requested_date, today)?;
    let today_str = date_string(today);
    let editable = target_date >= today;

    let records = load_project_records(connection, false)?;
    let by_id: HashMap<&str, &ProjectRecord> = records
        .iter()
        .map(|record| (record.id.as_str(), record))
        .collect();
    let paths = project_parent_paths(&records)?;
    let progress = load_progress_map(connection)?;

    let plan_rows = query_all(
        connection,
        "SELECT e.project_id, e.sort_order
         FROM daily_plan_entries e
         JOIN projects p ON p.id = e.project_id
         WHERE e.plan_date = ?1 AND p.deleted_at IS NULL
         ORDER BY e.sort_order, e.project_id",
        params![date_str],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
    )?;

    let mut planned_ids: HashSet<String> = HashSet::with_capacity(plan_rows.len());
    let mut items: Vec<DailyPlanItemDto> = Vec::with_capacity(plan_rows.len());
    for (project_id, sort_order) in plan_rows {
        let Some(&record) = by_id.get(project_id.as_str()) else {
            continue;
        };
        planned_ids.insert(project_id.clone());
        let progressed_on_date = progress
            .get(&project_id)
            .is_some_and(|dates| dates.iter().any(|d| d == &date_str));
        items.push(DailyPlanItemDto {
            project: make_project_daily_item(record, &paths, None),
            project_version: record.version,
            sort_order,
            progressed_on_date,
        });
    }

    let mut unplanned_progressed: Vec<ProjectDailyItem> = Vec::new();
    for record in &records {
        if planned_ids.contains(&record.id) {
            continue;
        }
        let has_progress = progress
            .get(&record.id)
            .is_some_and(|dates| dates.iter().any(|d| d == &date_str));
        if has_progress {
            unplanned_progressed.push(make_project_daily_item(record, &paths, None));
        }
    }
    sort_project_daily_items(&mut unplanned_progressed);

    {
        let mut short_id_refs: Vec<&mut ProjectDailyItem> = items
            .iter_mut()
            .map(|item| &mut item.project)
            .chain(unplanned_progressed.iter_mut())
            .collect();
        apply_short_ids_refs(&mut short_id_refs);
    }

    let mut buckets = [SingleDayReminderBucket {
        planned: Vec::new(),
        cross_day_completed: Vec::new(),
    }];
    let mut day_indexes = HashMap::with_capacity(1);
    day_indexes.insert(date_str.clone(), 0usize);
    let reminder_records = load_reminder_records(connection)?;
    let mut overdue = bucket_reminders(&mut buckets, reminder_records, &today_str, &day_indexes);
    let [mut day_bucket] = buckets;
    sort_planned_reminders(&mut day_bucket.planned);
    sort_cross_day_completed_reminders(&mut day_bucket.cross_day_completed);
    let mut reminders = day_bucket.planned;
    reminders.extend(day_bucket.cross_day_completed);

    let overdue_reminders = if date_str == today_str {
        sort_overdue_reminders(&mut overdue);
        overdue
    } else {
        Vec::new()
    };

    let carry_over_candidate_count = if date_str == today_str {
        match today.checked_sub_signed(Duration::days(1)) {
            Some(yesterday) => {
                count_carry_over_candidates(connection, &date_string(yesterday), &date_str)?
            }
            None => 0,
        }
    } else {
        0
    };

    Ok(DailyPlanDto {
        date: date_str,
        today: today_str,
        editable,
        items,
        unplanned_progressed,
        reminders,
        overdue_reminders,
        carry_over_candidate_count,
    })
}

pub(crate) fn get_daily_plan(
    connection: &Connection,
    requested_date: Option<String>,
) -> Result<DailyPlanDto, ApiError> {
    get_daily_plan_on(connection, requested_date, app_today(connection))
}

pub(super) fn add_projects_to_plan_on(
    connection: &mut Connection,
    requested_date: Option<String>,
    project_ids: Vec<String>,
    today: NaiveDate,
) -> Result<DailyPlanDto, ApiError> {
    let (target_date, date_str) = resolve_plan_date(requested_date, today)?;
    ensure_plan_date_editable(target_date, today)?;

    let mut unique_ids = Vec::with_capacity(project_ids.len());
    let mut seen = HashSet::with_capacity(project_ids.len());
    for id in project_ids {
        if seen.insert(id.clone()) {
            unique_ids.push(id);
        }
    }

    with_write_tx(connection, |tx| {
        for project_id in &unique_ids {
            let record = require_project(tx, project_id)?;
            if record.status != ItemStatus::Active {
                return Err(ApiError::new(
                    ErrorCode::InvalidStatusTransition,
                    "Only active projects can be added to a daily plan",
                ));
            }
        }

        let existing: HashSet<String> = query_all(
            tx,
            "SELECT project_id FROM daily_plan_entries WHERE plan_date=?1",
            params![date_str],
            |row| row.get::<_, String>(0),
        )?
        .into_iter()
        .collect();

        let mut next_sort = next_plan_sort_base(tx, &date_str)?;
        let now = now_utc();
        for project_id in &unique_ids {
            if existing.contains(project_id) {
                continue;
            }
            next_sort += 1024;
            tx.execute(
                "INSERT INTO daily_plan_entries(project_id, plan_date, sort_order, created_at) VALUES(?1, ?2, ?3, ?4)",
                params![project_id, date_str, next_sort, now],
            )
            .map_err(db_error)?;
        }

        get_daily_plan_on(tx, Some(date_str.clone()), today)
    })
}

pub(crate) fn add_projects_to_plan(
    connection: &mut Connection,
    requested_date: Option<String>,
    project_ids: Vec<String>,
) -> Result<DailyPlanDto, ApiError> {
    let today = app_today(connection);
    add_projects_to_plan_on(connection, requested_date, project_ids, today)
}

pub(super) fn remove_project_from_plan_on(
    connection: &mut Connection,
    requested_date: Option<String>,
    project_id: &str,
    today: NaiveDate,
) -> Result<DailyPlanDto, ApiError> {
    let (target_date, date_str) = resolve_plan_date(requested_date, today)?;
    ensure_plan_date_editable(target_date, today)?;

    with_write_tx(connection, |tx| {
        tx.execute(
            "DELETE FROM daily_plan_entries WHERE plan_date=?1 AND project_id=?2",
            params![date_str, project_id],
        )
        .map_err(db_error)?;
        get_daily_plan_on(tx, Some(date_str.clone()), today)
    })
}

pub(crate) fn remove_project_from_plan(
    connection: &mut Connection,
    requested_date: Option<String>,
    project_id: &str,
) -> Result<DailyPlanDto, ApiError> {
    let today = app_today(connection);
    remove_project_from_plan_on(connection, requested_date, project_id, today)
}

pub(super) fn reorder_daily_plan_on(
    connection: &mut Connection,
    requested_date: Option<String>,
    project_ids: Vec<String>,
    today: NaiveDate,
) -> Result<DailyPlanDto, ApiError> {
    let (target_date, date_str) = resolve_plan_date(requested_date, today)?;
    ensure_plan_date_editable(target_date, today)?;

    with_write_tx(connection, |tx| {
        let current = query_all(
            tx,
            "SELECT e.project_id
             FROM daily_plan_entries e
             JOIN projects p ON p.id = e.project_id
             WHERE e.plan_date = ?1 AND p.deleted_at IS NULL
             ORDER BY e.sort_order, e.project_id",
            params![date_str],
            |row| row.get::<_, String>(0),
        )?;
        check_reorder_membership(
            &current,
            &project_ids,
            "Reorder list must include all planned projects for this date",
        )?;

        for (index, project_id) in project_ids.iter().enumerate() {
            tx.execute(
                "UPDATE daily_plan_entries SET sort_order=?1 WHERE plan_date=?2 AND project_id=?3",
                params![(index as i64 + 1) * 1024, date_str, project_id],
            )
            .map_err(db_error)?;
        }

        get_daily_plan_on(tx, Some(date_str.clone()), today)
    })
}

pub(crate) fn reorder_daily_plan(
    connection: &mut Connection,
    requested_date: Option<String>,
    project_ids: Vec<String>,
) -> Result<DailyPlanDto, ApiError> {
    let today = app_today(connection);
    reorder_daily_plan_on(connection, requested_date, project_ids, today)
}

pub(super) fn carry_over_daily_plan_on(
    connection: &mut Connection,
    from_date: &str,
    to_date: Option<String>,
    today: NaiveDate,
) -> Result<CarryOverResultDto, ApiError> {
    let from_parsed = parse_date(from_date)?;
    let (to_parsed, to_str) = resolve_plan_date(to_date, today)?;
    ensure_plan_date_editable(to_parsed, today)?;
    if from_parsed >= to_parsed {
        return Err(ApiError::new(
            ErrorCode::InvalidDate,
            "Source date must be earlier than target date",
        ));
    }

    with_write_tx(connection, |tx| {
        let candidates = query_all(
            tx,
            "SELECT e.project_id
             FROM daily_plan_entries e
             JOIN projects p ON p.id = e.project_id
             WHERE e.plan_date = ?1
               AND p.deleted_at IS NULL
               AND p.status = 'active'
               AND NOT EXISTS (
                   SELECT 1 FROM progress_records pr
                   WHERE pr.project_id = e.project_id AND pr.progress_date = ?1
               )
               AND NOT EXISTS (
                   SELECT 1 FROM daily_plan_entries e2
                   WHERE e2.project_id = e.project_id AND e2.plan_date = ?2
               )
             ORDER BY e.sort_order, e.project_id",
            params![from_date, to_str],
            |row| row.get::<_, String>(0),
        )?;

        let mut next_sort = next_plan_sort_base(tx, &to_str)?;
        let now = now_utc();
        for project_id in &candidates {
            next_sort += 1024;
            tx.execute(
                "INSERT INTO daily_plan_entries(project_id, plan_date, sort_order, created_at) VALUES(?1, ?2, ?3, ?4)",
                params![project_id, to_str, next_sort, now],
            )
            .map_err(db_error)?;
        }

        let plan = get_daily_plan_on(tx, Some(to_str.clone()), today)?;
        Ok(CarryOverResultDto {
            carried_count: candidates.len() as i64,
            plan,
        })
    })
}

pub(crate) fn carry_over_daily_plan(
    connection: &mut Connection,
    from_date: &str,
    to_date: Option<String>,
) -> Result<CarryOverResultDto, ApiError> {
    let today = app_today(connection);
    carry_over_daily_plan_on(connection, from_date, to_date, today)
}
