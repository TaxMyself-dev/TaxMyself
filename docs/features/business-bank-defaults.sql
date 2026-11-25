-- Business-owned transfer defaults. Approved 2026-11-25; NOT applied by this task.
-- Run manually on the intended database before boot/deployment.
SET @bank_defaults_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'business' AND column_name = 'transferDetails'),
  'SELECT 1',
  'ALTER TABLE `business` ADD COLUMN `transferDetails` JSON NULL'
);
PREPARE bank_defaults_stmt FROM @bank_defaults_sql;
EXECUTE bank_defaults_stmt;
DEALLOCATE PREPARE bank_defaults_stmt;
