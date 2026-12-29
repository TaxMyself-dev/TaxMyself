-- Pair-specific decisions. Live suggestions are computed from current open rows.
CREATE TABLE IF NOT EXISTS evidence_decisions (
  owner_uid VARBINARY(255) NOT NULL,
  business_number VARBINARY(128) NOT NULL,
  transaction_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  decision ENUM('accept','dismiss','auto') NOT NULL,
  reason VARCHAR(512) CHARACTER SET utf8mb4 NOT NULL,
  decided_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY(owner_uid, business_number, transaction_id, document_id),
  KEY evidence_document(owner_uid, document_id, decision)
) ENGINE=InnoDB;
