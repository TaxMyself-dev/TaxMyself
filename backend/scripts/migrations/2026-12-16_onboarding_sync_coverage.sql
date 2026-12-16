ALTER TABLE user_sync_state
  ADD COLUMN fullCoverageRunId varchar(36) NULL,
  ADD COLUMN fullCoverageFrom date NULL,
  ADD COLUMN fullCoverageTo date NULL;
