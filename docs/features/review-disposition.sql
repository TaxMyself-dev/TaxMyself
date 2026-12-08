-- Dev first; production applies this explicitly after deployment coordination.
-- No financial data is added to slim_transactions.
ALTER TABLE slim_transactions ADD COLUMN reviewDisposition varchar(16) NULL DEFAULT NULL;
ALTER TABLE slim_transactions ADD COLUMN reviewDispositionDocumentId int NULL DEFAULT NULL;
