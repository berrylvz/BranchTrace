-- BranchTrace (枝迹) / SQLite Schema / migration v3
-- Adds archived_at and archive_exempt columns to projects for archiving completed (sub)projects
-- while preserving calendar, summary, and historical daily plan records.

BEGIN IMMEDIATE;

ALTER TABLE projects ADD COLUMN archived_at TEXT;
ALTER TABLE projects ADD COLUMN archive_exempt INTEGER NOT NULL DEFAULT 0
    CHECK (archive_exempt IN (0, 1));

CREATE INDEX idx_projects_archived ON projects(archived_at)
    WHERE deleted_at IS NULL;

PRAGMA user_version = 3;
COMMIT;
