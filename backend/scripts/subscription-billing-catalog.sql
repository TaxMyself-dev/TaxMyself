-- Apply to the explicitly selected environment before deploying the new code.
-- This is schema-only. Existing accounts receive the public default; any
-- accountant catalog assignment is an explicit, audited admin operation.
ALTER TABLE subscription
  ADD COLUMN billing_catalog ENUM('PUBLIC', 'REFERRAL') NOT NULL DEFAULT 'PUBLIC';
