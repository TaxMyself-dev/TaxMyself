-- Approved for keepintax-dev only. Run via scripts/migrate-support.js, never app boot.
-- Additive DDL; no existing domain tables or data are modified.
CREATE TABLE IF NOT EXISTS support_cases (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  channel_id VARCHAR(191) NOT NULL,
  contact_id VARCHAR(191) NOT NULL,
  is_current TINYINT NOT NULL DEFAULT 1,
  current_contact VARCHAR(191) GENERATED ALWAYS AS (CASE WHEN is_current = 1 THEN contact_id ELSE NULL END) STORED,
  category VARCHAR(24) NULL,
  handling_status VARCHAR(24) NOT NULL DEFAULT 'NEW',
  assignee_id VARCHAR(191) NULL,
  state_json JSON NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 0,
  verified_account_id VARCHAR(128) NULL,
  verified_until DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY ux_support_current (channel_id, current_contact),
  KEY ix_support_contact (channel_id, contact_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS support_events (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  channel_id VARCHAR(191) NOT NULL,
  contact_id VARCHAR(191) NOT NULL,
  event_key VARCHAR(191) NOT NULL,
  event_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  event_type VARCHAR(32) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY ux_support_event (channel_id, event_key),
  KEY ix_support_event_case (case_id, created_at),
  CONSTRAINT fk_support_event_case FOREIGN KEY (case_id) REFERENCES support_cases(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS support_outbox (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotency_key VARCHAR(191) NOT NULL,
  effect VARCHAR(40) NOT NULL,
  case_version INT UNSIGNED NOT NULL,
  effect_index TINYINT UNSIGNED NOT NULL,
  payload_json JSON NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_until DATETIME(3) NULL,
  delivered_at DATETIME(3) NULL,
  provider_message_id VARCHAR(191) NULL,
  last_error_code VARCHAR(40) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY ux_support_outbox_key (idempotency_key),
  UNIQUE KEY ux_support_outbox_lease (lease_token),
  KEY ix_support_outbox_pending (status, next_attempt_at),
  KEY ix_support_outbox_case (case_id, created_at),
  CONSTRAINT fk_support_outbox_case FOREIGN KEY (case_id) REFERENCES support_cases(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS support_otp_challenges (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id VARCHAR(128) NOT NULL,
  code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME(3) NOT NULL,
  resend_after DATETIME(3) NOT NULL,
  sent_at DATETIME(3) NULL,
  consumed_at DATETIME(3) NULL,
  invalidated_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_support_otp_case (case_id, created_at),
  KEY ix_support_otp_account (account_id, created_at),
  CONSTRAINT fk_support_otp_case FOREIGN KEY (case_id) REFERENCES support_cases(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
