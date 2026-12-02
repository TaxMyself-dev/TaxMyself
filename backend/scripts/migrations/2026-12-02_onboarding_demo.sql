-- DEV only. Applied explicitly by onboarding-demo.ts --schema after SELECT DATABASE().
CREATE TABLE IF NOT EXISTS demo_connection_attempt (
  id varchar(128) NOT NULL PRIMARY KEY,
  owner_uid varchar(255) NOT NULL,
  fixture_key varchar(32) NOT NULL,
  business_number varchar(32) NOT NULL,
  record_kind varchar(16) NOT NULL,
  generation int NOT NULL DEFAULT 0,
  payload json NOT NULL,
  created_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX ix_demo_connection_owner (owner_uid, record_kind)
) ENGINE=InnoDB;
