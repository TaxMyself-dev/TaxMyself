-- Additive schema for the simple expense-review physical evidence declaration.
-- Apply once before running the updated application. No existing evidence is inferred.
ALTER TABLE slim_transactions ADD COLUMN hasPhysicalDocument tinyint NOT NULL DEFAULT 0;
ALTER TABLE expense ADD COLUMN hasPhysicalDocumentSnapshot tinyint NOT NULL DEFAULT 0;
