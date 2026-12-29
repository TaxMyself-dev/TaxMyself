-- Additive MySQL migration. Apply before starting any upgraded process.
CREATE TABLE IF NOT EXISTS onboarding_sessions (
  owner_uid VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  session_key CHAR(36) NOT NULL,
  business_number VARCHAR(32) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  run_ids JSON NOT NULL,
  expected_mailboxes JSON NOT NULL,
  launched_at VARCHAR(32) NULL,
  worker_scope VARCHAR(20) NULL,
  saving TINYINT(1) NOT NULL DEFAULT 0,
  saving_run VARCHAR(128) NULL,
  saving_failed TINYINT(1) NOT NULL DEFAULT 0,
  saving_touched_at DATETIME(3) NULL,
  state VARCHAR(16) NOT NULL DEFAULT 'setup',
  acknowledged TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_onboarding_key (session_key),
  KEY ix_onboarding_recovery (state,worker_scope,updated_at)
) ENGINE=InnoDB;
