-- Apply manually before deploying the feature. No existing prices are changed.
ALTER TABLE subscription ADD COLUMN custom_plan_prices JSON NULL;
-- NULL: legacy global personal pricing; []: plan-specific mode with no overrides.
-- Entries: {"planId": 1, "amountIncludingVatAgorot": 7900}.
