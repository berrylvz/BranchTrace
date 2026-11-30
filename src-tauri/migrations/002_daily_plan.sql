-- BranchTrace (枝迹) / SQLite Schema / migration v2
-- Adds daily_plan_entries for daily project planning.

BEGIN IMMEDIATE;

CREATE TABLE daily_plan_entries (
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    plan_date    TEXT NOT NULL CHECK (
        length(plan_date) = 10 AND
        plan_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    sort_order   INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_at   TEXT NOT NULL,
    PRIMARY KEY (project_id, plan_date)
);
CREATE INDEX idx_plan_by_date ON daily_plan_entries(plan_date, sort_order, project_id);

PRAGMA user_version = 2;
COMMIT;
