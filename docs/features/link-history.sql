-- Append only. No retrospective reconstruction of earlier links or user intent.
CREATE TABLE IF NOT EXISTS evidence_link_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_uid VARBINARY(255) NOT NULL,
  business_number VARBINARY(128) NOT NULL,
  transaction_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  action ENUM('auto','manual','unlink','undo') NOT NULL,
  reason VARCHAR(512) CHARACTER SET utf8mb4 NULL,
  note VARCHAR(1000) CHARACTER SET utf8mb4 NULL,
  score INT NULL,
  previous_link VARCHAR(32) CHARACTER SET ascii NULL,
  undo_hash BINARY(32) NULL,
  supplier_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  merchant_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY(id),
  KEY link_tx(owner_uid,transaction_id,id),
  KEY link_doc(owner_uid,document_id,id),
  KEY link_pair(owner_uid,transaction_id,document_id,id),
  KEY link_feedback(owner_uid,action,id)
) ENGINE=InnoDB;
