-- Apply before deploying automatic document matching.
ALTER TABLE slim_transactions MODIFY COLUMN billId INT NULL,
  MODIFY COLUMN classificationType ENUM('RULE', 'ONE_TIME') NULL;
