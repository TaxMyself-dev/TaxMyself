-- One-time cutover after classification_started, BEFORE deploying the new worker.
-- Drain writers and back up agent_auto_preferences first. Run on each installation.
-- The new index is also a replay guard: stop immediately on any SQL error.
-- Never infer a new start from registration, banking access or a legacy opt-in.
-- After applying, verify no disabled+started rows remain before resuming writers.
-- If interrupted after CREATE INDEX, finish just the UPDATE while still drained.
-- Keep enabled, notice_seen and consent_version for rollback compatibility only.
-- Do not reapply this migration after the new runtime starts writing schedules.
-- A separately approved follow-up may retire the legacy columns and old index
-- after every writer and diagnostic has been upgraded and backups are verified.
CREATE INDEX idx_auto_started_due
  ON agent_auto_preferences (classification_started,next_scan_at,owner_uid);

-- Require a fresh initial start for previously disabled accounts. Leave all
-- existing classifications, unresolved questions and historic fields intact.
UPDATE agent_auto_preferences
SET classification_started=FALSE, version=version+1, changed_at=NOW(3)
WHERE enabled=FALSE AND classification_started=TRUE;
