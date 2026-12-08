-- Apply manually before deploying the owner setup form. No application boot migration.
-- Additive canonical profile field: retains the same facts/history/version/forgetting lifecycle.
SET @has_materials = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='agent_onboarding_profiles' AND COLUMN_NAME='materials');
SET @materials_sql = IF(@has_materials=0, 'ALTER TABLE agent_onboarding_profiles ADD COLUMN materials TEXT NULL', 'SELECT 1');
PREPARE onboarding_setup_migration FROM @materials_sql;
EXECUTE onboarding_setup_migration;
DEALLOCATE PREPARE onboarding_setup_migration;

SET @has_usage = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='bill' AND COLUMN_NAME='usageType');
SET @usage_sql = IF(@has_usage=0, 'ALTER TABLE bill ADD COLUMN usageType VARCHAR(16) NOT NULL DEFAULT ''unknown''', 'SELECT 1');
PREPARE onboarding_usage_migration FROM @usage_sql;
EXECUTE onboarding_usage_migration;
DEALLOCATE PREPARE onboarding_usage_migration;
