CREATE TABLE IF NOT EXISTS agent_auto_audit_events (
  id bigint unsigned NOT NULL AUTO_INCREMENT,
  owner_uid varchar(128) NOT NULL,
  run_id char(36) NOT NULL,
  business_number varchar(32) NULL,
  event varchar(32) NOT NULL,
  transaction_id bigint unsigned NULL,
  outcome varchar(24) NULL,
  sub_category_id bigint unsigned NULL,
  elapsed_ms bigint unsigned NULL,
  created_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY agent_auto_audit_owner_time (owner_uid, created_at, id),
  KEY agent_auto_audit_run (run_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
