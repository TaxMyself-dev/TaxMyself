-- 2026-11-29: approved correction, SYSTEM business/suppliers is recognized.
-- Run this standalone block only, NOT the historical cumulative cutover.sql.
-- Prepared locally; no database execution performed.
-- Existing snapshots/journals, CLIENT/ACCOUNTANT overrides and account law stay unchanged.
-- Boot seeding is create-only, so deployment alone cannot repair an existing mapping.
--
-- Preflight: expect exactly one row, old_code 60000 (repair) or 60010 (already fixed),
-- and target_code 60010, target_active 1, target_recognition RECOGNIZED.
-- If any condition differs, stop and review the catalog instead of broadening the UPDATE.
SELECT sc.id AS sub_category_id, c.name AS category_name, sc.name AS sub_category_name,
       old_account.code AS old_code, sc.isActive, sc.isPrivate,
       target.code AS target_code, target.isActive AS target_active,
       target.recognitionType AS target_recognition, target.vatPercent, target.taxPercent
FROM sub_category sc
JOIN category c ON c.id = sc.categoryId
LEFT JOIN booking_account old_account ON old_account.id = sc.accountId
LEFT JOIN booking_account target ON target.chartOwnerKey = 'SYSTEM'
  AND target.ownerType = 'SYSTEM' AND target.code = '60010'
WHERE sc.chartOwnerKey = 'SYSTEM' AND sc.ownerType = 'SYSTEM'
  AND c.chartOwnerKey = 'SYSTEM' AND c.ownerType = 'SYSTEM'
  AND c.type = 'EXPENSE' AND c.name = 'עסק' AND sc.name = 'ספקים';

START TRANSACTION;

UPDATE sub_category sc
JOIN category c ON c.id = sc.categoryId
JOIN booking_account old_account ON old_account.id = sc.accountId
  AND old_account.chartOwnerKey = 'SYSTEM' AND old_account.ownerType = 'SYSTEM'
  AND old_account.code = '60000'
JOIN booking_account target ON target.chartOwnerKey = 'SYSTEM'
  AND target.ownerType = 'SYSTEM' AND target.code = '60010'
  AND target.isActive = 1 AND target.type = 'expense'
  AND target.recognitionType = 'RECOGNIZED'
SET sc.accountId = target.id, sc.updatedAt = CURRENT_TIMESTAMP
WHERE sc.chartOwnerKey = 'SYSTEM' AND sc.ownerType = 'SYSTEM'
  AND sc.isActive = 1 AND sc.isPrivate = 0
  AND c.chartOwnerKey = 'SYSTEM' AND c.ownerType = 'SYSTEM'
  AND c.type = 'EXPENSE' AND c.isActive = 1
  AND c.name = 'עסק' AND sc.name = 'ספקים';

SELECT ROW_COUNT() AS updated_supplier_mappings;
COMMIT;

-- Verify: expect exactly one active, non-private row, account_code 60010,
-- recognitionType RECOGNIZED. A repeat run updates zero rows.
SELECT sc.id, sc.name, sc.isActive, sc.isPrivate, ba.code AS account_code,
       ba.recognitionType, ba.vatPercent, ba.taxPercent
FROM sub_category sc
JOIN category c ON c.id = sc.categoryId
JOIN booking_account ba ON ba.id = sc.accountId
WHERE sc.chartOwnerKey = 'SYSTEM' AND sc.ownerType = 'SYSTEM'
  AND c.chartOwnerKey = 'SYSTEM' AND c.ownerType = 'SYSTEM'
  AND c.type = 'EXPENSE' AND c.name = 'עסק' AND sc.name = 'ספקים';
