-- Card installment metadata. Apply separately before the backend rollout.
-- Existing rows stay nullable until refreshed. No data or history backfill.
SET @schedule_columns = CONCAT_WS(', ',
  IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'full_transactions_cache' AND COLUMN_NAME = 'purchaseDate'),
    NULL, 'ADD COLUMN purchaseDate DATE NULL'),
  IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'full_transactions_cache' AND COLUMN_NAME = 'chargeDate'),
    NULL, 'ADD COLUMN chargeDate DATE NULL'),
  IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'full_transactions_cache' AND COLUMN_NAME = 'installmentNumber'),
    NULL, 'ADD COLUMN installmentNumber INT UNSIGNED NULL'),
  IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'full_transactions_cache' AND COLUMN_NAME = 'installmentCount'),
    NULL, 'ADD COLUMN installmentCount INT UNSIGNED NULL'),
  IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'full_transactions_cache' AND COLUMN_NAME = 'installmentSeriesKey'),
    NULL, 'ADD COLUMN installmentSeriesKey CHAR(64) NULL')
);
SET @schedule_sql = IF(@schedule_columns = '', 'SELECT 1',
  CONCAT('ALTER TABLE full_transactions_cache ', @schedule_columns));
PREPARE schedule_statement FROM @schedule_sql;
EXECUTE schedule_statement;
DEALLOCATE PREPARE schedule_statement;
