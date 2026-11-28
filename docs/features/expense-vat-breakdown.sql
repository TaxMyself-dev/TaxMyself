-- Mixed-VAT inbound expenses. Null preserves unknown/legacy values; no historical rewrite.
ALTER TABLE extracted_document ADD COLUMN vatTaxableBase decimal(12,2) NULL DEFAULT NULL;
ALTER TABLE extracted_document ADD COLUMN vatExemptAmount decimal(12,2) NULL DEFAULT NULL;
ALTER TABLE expense ADD COLUMN documentVatAmount decimal(12,2) NULL DEFAULT NULL;
ALTER TABLE expense ADD COLUMN vatTaxableBase decimal(12,2) NULL DEFAULT NULL;
ALTER TABLE expense ADD COLUMN vatExemptAmount decimal(12,2) NULL DEFAULT NULL;
