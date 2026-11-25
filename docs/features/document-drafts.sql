-- Document drafts: apply manually before running the document-drafts release.
-- No data/numbering/journal changes. Existing OAuth DRAFT rows remain handled by the legacy flow.
CREATE TABLE IF NOT EXISTS document_draft (
  id INT NOT NULL AUTO_INCREMENT,
  ownerFirebaseId VARCHAR(128) NOT NULL,
  businessNumber VARCHAR(50) NOT NULL,
  docType ENUM('GENERAL','RECEIPT','TAX_INVOICE','TAX_INVOICE_RECEIPT','TRANSACTION_INVOICE','CREDIT_INVOICE','PRICE_QUOTE','WORK_ORDER','JOURNAL_ENTRY') NOT NULL,
  payload JSON NOT NULL,
  editorState JSON NULL,
  schemaVersion INT NOT NULL DEFAULT 1,
  version INT NOT NULL DEFAULT 1,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  source VARCHAR(16) NOT NULL DEFAULT 'USER',
  createdBy VARCHAR(128) NOT NULL,
  updatedBy VARCHAR(128) NOT NULL,
  documentId INT NULL,
  createdAt DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updatedAt DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  INDEX ix_document_draft_owner_business_status_updated (ownerFirebaseId, businessNumber, status, updatedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
