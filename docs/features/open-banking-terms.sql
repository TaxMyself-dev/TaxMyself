-- Prepared locally only. Apply ONLY to a separately approved target before deploying
-- the backend requiring terms acceptance. Do not execute the whole historical cutover.
-- No customer/bank data, backfill, existing-table mutation or runtime schema creation.
CREATE TABLE IF NOT EXISTS open_banking_terms_acceptance (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_uid VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  document_version VARCHAR(64) NOT NULL,
  connection_role VARCHAR(16) NOT NULL,
  accepted_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_banking_terms_owner_time (owner_uid, accepted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Before release, an authorized operator must verify the exact table definition
-- (IF NOT EXISTS does not repair a mismatched existing table), access rights,
-- and successful persistence on the separately authorized target.
