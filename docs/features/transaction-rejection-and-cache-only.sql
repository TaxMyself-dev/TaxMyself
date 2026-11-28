-- Apply with the matching code release. Do not execute historic cutover.sql.
-- Existing expense/document financial data and slim classification are retained.
-- No inference of past rejection from isRecognized (which describes catalog law).
ALTER TABLE slim_transactions ADD COLUMN isRejected tinyint NOT NULL DEFAULT 0;
ALTER TABLE slim_transactions DROP COLUMN merchantNameSnapshot;
ALTER TABLE slim_transactions DROP COLUMN transactionDateSnapshot;
ALTER TABLE slim_transactions DROP COLUMN amountSnapshot;
ALTER TABLE slim_transactions DROP COLUMN currencySnapshot;
ALTER TABLE slim_transactions DROP COLUMN ilsAmountSnapshot;
