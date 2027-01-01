-- ============================================================================
-- KeepInTax categories/accounting redesign — cumulative cutover script
-- ============================================================================
-- Single source of truth for every schema/data change the redesign makes.
-- Appended to at the end of every phase (see plan rule 2). Rehearsed against
-- a fresh production dump before the real cutover (see plan's cutover
-- checklist). Idempotent where possible.
--
-- Target at cutover time: production `keepintax-prod`.
-- Rehearsed throughout development against: local `keepintax_prodcopy`
-- (restored from _prod_dump/keepintax-prod.sql).
-- ============================================================================


-- ============================================================================
-- SECTION 1 (Phase 0.4) — protective UNIQUE constraints ahead of Phase 2's
-- catalog migration.
--
-- Verified against keepintax_prodcopy on 2026-07-10 (see
-- docs/redesign/production-baseline.md): ZERO duplicate rows under either
-- constraint today, so both apply cleanly with no data cleanup needed.
-- Query 3 (duplicate catalog rows) from categories-audit.md §8 found nothing
-- to clean — D14's "zero duplicate catalog rows" finding confirmed.
-- ============================================================================

ALTER TABLE `default_sub_category`
  ADD CONSTRAINT `uq_default_sub_category_name`
  UNIQUE (`categoryName`, `subCategoryName`);

-- Full-width composite (4x varchar(255) utf8mb4 = 4080 bytes) exceeds
-- InnoDB's 3072-byte max key length. Prefix the two free-text columns —
-- every observed categoryName/subCategoryName is a short Hebrew word/phrase
-- (well under 50 chars); 191 chars is the conventional utf8mb4-safe prefix
-- length. firebaseId/businessNumber are also prefixed generously (both are
-- short fixed-format identifiers in practice) to keep total key width safe.
ALTER TABLE `user_sub_category`
  ADD CONSTRAINT `uq_user_sub_category_name`
  UNIQUE (`firebaseId`(64), `businessNumber`(32), `categoryName`(191), `subCategoryName`(191));

-- Verification (run after applying, expect 0 rows from both):
-- SELECT categoryName, subCategoryName, COUNT(*) c FROM default_sub_category
--   GROUP BY categoryName, subCategoryName HAVING c > 1;
-- SELECT firebaseId, businessNumber, categoryName, subCategoryName, COUNT(*) c
--   FROM user_sub_category
--   GROUP BY firebaseId, businessNumber, categoryName, subCategoryName HAVING c > 1;


-- ============================================================================
-- SECTION 2 (Phase 0.3 / D12.4) — dedupe `business.businessNumber` and add
-- the missing UNIQUE constraint.
--
-- Superseded by the actual Session 8 investigation and moved to the end of
-- this file under "PHASE 0.3 / D12.4 - UNIQUE(businessNumber) on business
-- (Session 8)" — see that section for the real decision (delete id=5, not
-- id=12; index named `ux_business_number`, matching business.entity.ts).
-- This placeholder previously staged the wrong id and a differently-named
-- constraint from before the D12.4 investigation happened; removed
-- 2026-07-13 so a full run of this file doesn't delete BOTH business rows
-- under 314719279 (Section 2's DELETE id=12 followed by the end section's
-- guarded DELETE id=5, which still matches after Section 2 runs).
-- ============================================================================


-- ============================================================================
-- SECTION 3 (Phase 1.4) — chart renumbering: new accounting_section/
-- booking_account/account_code_migration tables, the new 16-section/59-account
-- chart seeded from chart.seed.ts, and the renumbering of the 9 old account
-- codes with live journal_line/journal_entry data (D14), including the
-- D14/D15-approved special case (business 204245724's six מקדמות ביטוח לאומי
-- journal lines -> the new 90300 technical account, not the generic
-- 5000->60000 mapping — see intentional-diffs.md Correction #1).
--
-- Full script: backend/scripts/migrations/2026-07-10_chart_renumber.sql
-- (embedded verbatim below — this file stays the single cumulative source of
-- truth per the plan's execution rules). Seed rows generated verbatim from
-- chart.seed.ts via backend/scripts/migrations/2026-07-10_generate-chart-seed-sql.ts
-- — do not hand-edit the INSERT blocks below without regenerating.
--
-- Rehearsed against keepintax_prodcopy on 2026-07-10, from a FRESH re-import
-- of _prod_dump/keepintax-prod.sql (matches the cutover checklist's "final
-- rehearsal must run the exact file that will run in production"). Verified
-- clean:
--   - Before: 12 distinct accountCode values in journal_line (302 rows);
--     account 5000 = exactly 6 rows, all 6 = the registered Bituach Leumi
--     journal_entry ids (10000145/158/167/173/186/203); grand totals
--     debit=322369.66, credit=323869.66, amountForTax=274247.09.
--   - After: old codes (4000,5000,5100,5200,5300,5400,5600,5700,6100) ABSENT;
--     new codes' per-code sums match the old codes' pre-migration sums
--     exactly; all 6 Bituach Leumi rows read 90300; account 5000 has 0 rows
--     remaining; grand totals UNCHANGED (debit=322369.66, credit=323869.66,
--     amountForTax=274247.09) — renumbering never touched money.
--   - accounting_section = 16 rows, booking_account = 59 rows,
--     account_code_migration = 50 rows.
--   - 0 orphaned journal_line.accountCode values (every code resolves to a
--     real booking_account row).
--   - journal_entry.counterAccountCode was '1100' on all 122 rows both
--     before and after — the generic renumbering UPDATE against it is a
--     verified no-op on this data (kept per D14, guards future/other data).
-- ============================================================================

-- ============================================================================
-- Migration: chart_renumber (Phase 1.4 — categories/accounting redesign)
-- Date: 2026-07-10
-- Scope: create accounting_section / account_code_migration, rename+extend
--        default_booking_account -> booking_account, seed the new 16-section/
--        59-account chart from chart.seed.ts, then renumber the 9 old account
--        codes with live journal_line/journal_entry data (D14), including the
--        D14/D15-approved special case: business 204245724's six Bituach-Leumi
--        journal lines move to the new 90300 technical account instead of the
--        generic 5000->60000 mapping (see intentional-diffs.md Correction #1).
--
-- Target at cutover time: production `keepintax-prod`.
-- Rehearsed against: local `keepintax_prodcopy`
-- (restored from _prod_dump/keepintax-prod.sql).
--
-- *** TRANSACTION SAFETY NOTE ***
-- MySQL DDL (CREATE TABLE / ALTER TABLE / RENAME TABLE / TRUNCATE, and the
-- dynamic PREPARE/EXECUTE index-drop block) each cause an implicit COMMIT —
-- Sections A and B below are NOT transactional, regardless of any
-- START TRANSACTION wrapping. If the script fails partway through Section A
-- or B, the recovery path is restoring from backup (or re-importing the dump
-- on keepintax_prodcopy), NOT a ROLLBACK — there is nothing to roll back.
-- Section C and D (the data UPDATEs against live journal_line/journal_entry)
-- run no DDL and ARE wrapped in a real START TRANSACTION / COMMIT, so a
-- failure there rolls back cleanly.
-- Run section by section in phpMyAdmin, checking each section's verification
-- SELECTs before continuing (per the plan's cutover checklist).
-- ============================================================================


-- ============================================================================
-- PRE-FLIGHT VERIFICATION (run manually, review output, before Section A)
-- ============================================================================
-- Baseline account-code distribution + money totals. Amounts must be
-- byte-identical after the whole script runs — renumbering only ever
-- rewrites account codes, never touches debit/credit/amountForTax.
-- SELECT accountCode, COUNT(*) c, SUM(debit) d, SUM(credit) cr, SUM(amountForTax) aft
--   FROM journal_line GROUP BY accountCode ORDER BY accountCode;
--
-- SELECT SUM(debit) d, SUM(credit) cr, SUM(amountForTax) aft FROM journal_line;
--
-- Confirms the 6 target Bituach Leumi entries and their business (D15).
-- SELECT id, issuerBusinessNumber, description FROM journal_entry
--   WHERE id IN (10000145,10000158,10000167,10000173,10000186,10000203);
--
-- Must equal exactly 6 — the D14 premise the whole special-case rests on.
-- SELECT COUNT(*) FROM journal_line WHERE accountCode='5000';
--
-- GUARD — must be 0. If this returns any rows, the "all live account-5000
-- usage IS the Bituach Leumi case" premise no longer holds: STOP, do not run
-- Section C/D, re-investigate (plan rule 5).
-- SELECT COUNT(*) FROM journal_line jl JOIN journal_entry je ON je.id = jl.journalEntryId
--   WHERE jl.accountCode='5000'
--   AND je.id NOT IN (10000145,10000158,10000167,10000173,10000186,10000203);
--
-- Pre-migration table state.
-- SELECT COUNT(*) FROM default_booking_account;
-- SHOW TABLES LIKE '%booking_account%';
-- ============================================================================


-- ============================================================================
-- SECTION A (NOT transactional — DDL auto-commits) — new tables + extend
-- booking_account
-- ============================================================================

CREATE TABLE `accounting_section` (
  `id`              INT           NOT NULL AUTO_INCREMENT,
  `code`            VARCHAR(255)  NOT NULL,
  `name`            VARCHAR(255)  NOT NULL,
  `ownerType`       ENUM('SYSTEM','ACCOUNTANT','CLIENT') NOT NULL DEFAULT 'SYSTEM',
  `chartOwnerKey`   VARCHAR(255)  NOT NULL DEFAULT 'SYSTEM',
  `accountantId`    VARCHAR(255)  NULL     DEFAULT NULL,
  `userId`          VARCHAR(255)  NULL     DEFAULT NULL,
  `businessNumber`  VARCHAR(255)  NULL     DEFAULT NULL,
  `visibilityScope` ENUM('SYSTEM_DEFAULT','ALL_ACCOUNTANT_CLIENTS','SPECIFIC_CLIENT') NULL DEFAULT NULL,
  `displayOrder`    INT           NULL     DEFAULT NULL,
  `isActive`        TINYINT(1)    NOT NULL DEFAULT 1,
  `createdAt`       DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt`       DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_accounting_section_owner_code` (`chartOwnerKey`, `code`)
-- Collation matches the DB's actual standard (MySQL 8 default), verified via
-- information_schema.TABLES against every existing table (journal_line,
-- journal_entry, booking_account, default_sub_category all utf8mb4_0900_ai_ci)
-- — utf8mb4_unicode_ci would collide with existing-table joins/subqueries.
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `account_code_migration` (
  `id`        INT          NOT NULL AUTO_INCREMENT,
  `oldCode`   VARCHAR(255) NOT NULL,
  `newCode`   VARCHAR(255) NOT NULL,
  `source`    ENUM('accountCode','subAccountCode') NOT NULL,
  `createdAt` DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_account_code_migration_oldCode` (`oldCode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Rename the D1.2 renamed entity's table (DefaultBookingAccount/
-- default_booking_account -> BookingAccount/booking_account).
RENAME TABLE `default_booking_account` TO `booking_account`;

-- Extend with the D1/D5-revised "card carries the full accounting law" columns.
ALTER TABLE `booking_account`
  ADD COLUMN `sectionId`        INT           NULL     DEFAULT NULL AFTER `displayOrder`,
  ADD COLUMN `code6111`         VARCHAR(255)  NULL     DEFAULT NULL AFTER `sectionId`,
  ADD COLUMN `vatPercent`       DECIMAL(5,2)  NULL     DEFAULT NULL AFTER `code6111`,
  ADD COLUMN `taxPercent`       DECIMAL(5,2)  NULL     DEFAULT NULL AFTER `vatPercent`,
  ADD COLUMN `reductionPercent` DECIMAL(5,2)  NULL     DEFAULT NULL AFTER `taxPercent`,
  ADD COLUMN `isEquipment`      TINYINT(1)    NULL     DEFAULT NULL AFTER `reductionPercent`,
  ADD COLUMN `recognitionType`  ENUM('RECOGNIZED','NOT_RECOGNIZED','NOT_APPLICABLE') NULL DEFAULT NULL AFTER `isEquipment`,
  ADD COLUMN `reportScope`      ENUM('pnl','annual','technical') NOT NULL DEFAULT 'pnl' AFTER `recognitionType`,
  ADD COLUMN `ownerType`        ENUM('SYSTEM','ACCOUNTANT','CLIENT') NOT NULL DEFAULT 'SYSTEM' AFTER `reportScope`,
  ADD COLUMN `chartOwnerKey`    VARCHAR(255)  NOT NULL DEFAULT 'SYSTEM' AFTER `ownerType`,
  ADD COLUMN `accountantId`     VARCHAR(255)  NULL     DEFAULT NULL AFTER `chartOwnerKey`,
  ADD COLUMN `userId`           VARCHAR(255)  NULL     DEFAULT NULL AFTER `accountantId`,
  ADD COLUMN `businessNumber`   VARCHAR(255)  NULL     DEFAULT NULL AFTER `userId`,
  ADD COLUMN `visibilityScope`  ENUM('SYSTEM_DEFAULT','ALL_ACCOUNTANT_CLIENTS','SPECIFIC_CLIENT') NULL DEFAULT NULL AFTER `businessNumber`,
  ADD COLUMN `isActive`         TINYINT(1)    NOT NULL DEFAULT 1 AFTER `visibilityScope`;

-- Drop the old bare UNIQUE(code) index. The pre-rename entity declared it via
-- `@Column({ unique: true })` (no literal name), so TypeORM auto-generated an
-- `IDX_<hash>` name we can't hardcode — look it up, then drop it by name.
SET @old_unique_idx := (
  SELECT INDEX_NAME FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'booking_account'
    AND COLUMN_NAME = 'code' AND NON_UNIQUE = 0 AND SEQ_IN_INDEX = 1
    AND INDEX_NAME <> 'PRIMARY'
  LIMIT 1
);
SET @drop_idx_sql := CONCAT('ALTER TABLE `booking_account` DROP INDEX `', @old_unique_idx, '`');
PREPARE stmt FROM @drop_idx_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

ALTER TABLE `booking_account`
  ADD UNIQUE KEY `uq_booking_account_owner_code` (`chartOwnerKey`, `code`);

-- The old chart (1000-6300, ~30 rows, DEFAULT_ACCOUNTS from account.seed.ts)
-- is structurally superseded by the new 59-row chart (merges, new codes, new
-- law columns) — there is no 1:1 row correspondence to UPDATE in place, so we
-- replace wholesale. No FK references booking_account.id anywhere in the
-- schema (verified against every entity in backend/src), so this is safe.
TRUNCATE TABLE `booking_account`;


-- ============================================================================
-- SECTION B (NOT transactional — follows Section A's DDL, see note above) —
-- seed the new chart. Generated verbatim from chart.seed.ts's
-- ACCOUNTING_SECTIONS / CHART_ACCOUNTS / ACCOUNT_CODE_MIGRATION exports via
-- backend/scripts/migrations/2026-07-10_generate-chart-seed-sql.ts — do not
-- hand-edit below without regenerating, to avoid drift from the
-- already-reviewed-and-approved chart (docs/redesign/phase1-chart-review.md).
-- ============================================================================

-- accounting_section (16 rows) --
INSERT INTO `accounting_section`
  (`code`, `name`, `ownerType`, `chartOwnerKey`, `accountantId`, `userId`, `businessNumber`, `visibilityScope`, `displayOrder`, `isActive`)
VALUES
  ('40000', 'הכנסות', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1),
  ('40010', 'הכנסות פטורות', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 2, 1),
  ('60100', 'הוצאות משרד', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 3, 1),
  ('60200', 'רכב ותחבורה', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 4, 1),
  ('60300', 'תקשורת', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 5, 1),
  ('60400', 'תוכנות ושירותי ענן', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 6, 1),
  ('60500', 'שיווק ופרסום', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 7, 1),
  ('60600', 'ייעוץ ושירותים מקצועיים', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 8, 1),
  ('60700', 'הנהלת חשבונות', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 9, 1),
  ('60800', 'שכר', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 10, 1),
  ('60900', 'ספרות מקצועית', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 11, 1),
  ('61000', 'כיבוד', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 12, 1),
  ('61100', 'עמלות ודמי כרטיס', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 13, 1),
  ('60000', 'הוצאות בלתי מזוהות', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 14, 1),
  ('61200', 'הוצאות מימון', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 15, 1),
  ('61300', 'פחת', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 16, 1);

-- booking_account (59 rows, unchanged count — 90500/90600 and the 5 new
-- §3f ANNUAL cards are NOT here; they're added in Section 4b below with
-- explicit ids, alongside the existing 90500/90600 insert, to avoid
-- colliding with Section 4b's sub_category rows that already reference
-- those ids literally) — sectionId resolved by subquery on the
-- just-inserted sections. Every row below carries `reportScope` explicitly
-- (added 2026-07-14 model change, see phase1-chart-review.md §3e/§5):
-- 'pnl' default, 'technical' on the 90100-90400 rows. `recognitionType` on
-- those same rows changed from NULL to 'NOT_APPLICABLE' in the same pass
-- (it predates the enum's third value) --
INSERT INTO `booking_account`
  (`code`, `name`, `type`, `pnlCategory`, `displayOrder`, `sectionId`, `code6111`, `vatPercent`, `taxPercent`, `reductionPercent`, `isEquipment`, `recognitionType`, `reportScope`, `ownerType`, `chartOwnerKey`, `accountantId`, `userId`, `businessNumber`, `visibilityScope`, `isActive`)
VALUES
  ('1000', 'חשבון מעבר', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('1100', 'בנק', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('1110', 'מזומן', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('1120', 'כרטיס אשראי / סליקה', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('1200', 'לקוחות כלליים', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('2000', 'ספקים כלליים', 'liability', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('2100', 'כרטיסי אשראי לתשלום', 'liability', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('2400', 'מע"מ עסקאות', 'liability', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('2410', 'מע"מ תשומות', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('40000', 'הכנסות', 'income', 'הכנסות', 1, (SELECT id FROM `accounting_section` WHERE `code` = '40000' AND `chartOwnerKey` = 'SYSTEM'), NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('40010', 'הכנסות פטורות', 'income', 'הכנסות פטורות', 2, (SELECT id FROM `accounting_section` WHERE `code` = '40010' AND `chartOwnerKey` = 'SYSTEM'), NULL, NULL, NULL, NULL, NULL, NULL, 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60000', 'הוצאות לא מוכרות', 'expense', 'הוצאות בלתי מזוהות', 14, (SELECT id FROM `accounting_section` WHERE `code` = '60000' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 0, 0, 0, 'NOT_RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60010', 'ספקים — כללי (הוצאה מוכרת)', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60000' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60100', 'הוצאות משרד', 'expense', 'הוצאות משרד', 3, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60200', 'רכב ותחבורה', 'expense', 'רכב ותחבורה', 4, (SELECT id FROM `accounting_section` WHERE `code` = '60200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 66.67, 45, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60300', 'תקשורת', 'expense', 'תקשורת', 5, (SELECT id FROM `accounting_section` WHERE `code` = '60300' AND `chartOwnerKey` = 'SYSTEM'), NULL, 25, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60400', 'תוכנות ושירותי ענן', 'expense', 'תוכנות ושירותי ענן', 6, (SELECT id FROM `accounting_section` WHERE `code` = '60400' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60500', 'שיווק ופרסום', 'expense', 'שיווק ופרסום', 7, (SELECT id FROM `accounting_section` WHERE `code` = '60500' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60600', 'ייעוץ ושירותים מקצועיים', 'expense', 'ייעוץ ושירותים מקצועיים', 8, (SELECT id FROM `accounting_section` WHERE `code` = '60600' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60700', 'הנהלת חשבונות', 'expense', 'הנהלת חשבונות', 9, (SELECT id FROM `accounting_section` WHERE `code` = '60700' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60800', 'שכר', 'expense', 'שכר', 10, (SELECT id FROM `accounting_section` WHERE `code` = '60800' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60900', 'ספרות מקצועית', 'expense', 'ספרות מקצועית', 11, (SELECT id FROM `accounting_section` WHERE `code` = '60900' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61000', 'כיבוד', 'expense', 'כיבוד', 12, (SELECT id FROM `accounting_section` WHERE `code` = '61000' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 80, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61010', 'מתנות מוכרות', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '61000' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61100', 'עמלות ודמי כרטיס', 'expense', 'עמלות ודמי כרטיס', 13, (SELECT id FROM `accounting_section` WHERE `code` = '61100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61200', 'הוצאות מימון', 'expense', 'הוצאות מימון', 15, (SELECT id FROM `accounting_section` WHERE `code` = '61200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61300', 'פחת', 'expense', 'פחת', 16, (SELECT id FROM `accounting_section` WHERE `code` = '61300' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 0, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60110', 'ארנונה', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60120', 'גז', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60130', 'ועד בית', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60140', 'חשמל', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60150', 'מים', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60160', 'תחזוקה', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60170', 'שכירות משרד', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60180', 'שליחויות', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60210', 'ביטוח רכב', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 45, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60220', 'דלק', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 66.67, 45, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60230', 'חניה', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 66.67, 45, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60240', 'טיפולים', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 66.67, 45, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60250', 'כבישי אגרה', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 66.67, 45, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60260', 'מערכות', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 66.67, 45, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60270', 'תחבורה ציבורית', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 66.67, 45, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60310', 'אינטרנט', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60300' AND `chartOwnerKey` = 'SYSTEM'), NULL, 25, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60320', 'טלפון קווי', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60300' AND `chartOwnerKey` = 'SYSTEM'), NULL, 25, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60330', 'פלאפון', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60300' AND `chartOwnerKey` = 'SYSTEM'), NULL, 25, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60410', 'תוכנות', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60400' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60610', 'ייעוץ והשתלמויות', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60600' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60620', 'ייעוץ מקצועי', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60600' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('60810', 'הוצאות שכר', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '60800' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61110', 'עמלות ודמי כרטיס (עסק)', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '61100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61120', 'עמלות ודמי כרטיס (בנק, אשראי ותנועות)', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '61100' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 25, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61210', 'ריבית', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '61200' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 100, 0, 0, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61310', 'מחשב', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '61300' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 0, 33.33, 1, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61320', 'ריהוט', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '61300' AND `chartOwnerKey` = 'SYSTEM'), NULL, 100, 0, 7, 1, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('61330', 'רכב', 'expense', NULL, NULL, (SELECT id FROM `accounting_section` WHERE `code` = '61300' AND `chartOwnerKey` = 'SYSTEM'), NULL, 0, 0, 15, 1, 'RECOGNIZED', 'pnl', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('90100', 'מקדמות מס הכנסה', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'NOT_APPLICABLE', 'technical', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('90200', 'גביית מע"מ', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'NOT_APPLICABLE', 'technical', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('90300', 'מקדמות ביטוח לאומי', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'NOT_APPLICABLE', 'technical', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  ('90400', 'מס במקור שנוכה מלקוחות', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'NOT_APPLICABLE', 'technical', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1);

-- account_code_migration (50 rows) --
INSERT INTO `account_code_migration` (`oldCode`, `newCode`, `source`)
VALUES
  ('4000', '40000', 'accountCode'),
  ('4010', '40010', 'accountCode'),
  ('5000', '60000', 'accountCode'),
  ('5100', '60100', 'accountCode'),
  ('5200', '60200', 'accountCode'),
  ('5300', '60300', 'accountCode'),
  ('5400', '60400', 'accountCode'),
  ('5500', '60500', 'accountCode'),
  ('5600', '60600', 'accountCode'),
  ('5700', '60700', 'accountCode'),
  ('5800', '60800', 'accountCode'),
  ('5900', '60900', 'accountCode'),
  ('6000', '61000', 'accountCode'),
  ('6100', '61100', 'accountCode'),
  ('6200', '61200', 'accountCode'),
  ('6300', '61300', 'accountCode'),
  ('5101', '60110', 'subAccountCode'),
  ('5102', '60120', 'subAccountCode'),
  ('5104', '60130', 'subAccountCode'),
  ('5105', '60140', 'subAccountCode'),
  ('5106', '60150', 'subAccountCode'),
  ('5110', '60160', 'subAccountCode'),
  ('5108', '60170', 'subAccountCode'),
  ('5109', '60180', 'subAccountCode'),
  ('5201', '60210', 'subAccountCode'),
  ('5202', '60220', 'subAccountCode'),
  ('5203', '60230', 'subAccountCode'),
  ('5204', '60240', 'subAccountCode'),
  ('5205', '60250', 'subAccountCode'),
  ('5206', '60260', 'subAccountCode'),
  ('5207', '60270', 'subAccountCode'),
  ('5301', '60310', 'subAccountCode'),
  ('5302', '60320', 'subAccountCode'),
  ('5303', '60330', 'subAccountCode'),
  ('5401', '60410', 'subAccountCode'),
  ('5601', '60610', 'subAccountCode'),
  ('5602', '60620', 'subAccountCode'),
  ('5801', '60810', 'subAccountCode'),
  ('6101', '61110', 'subAccountCode'),
  ('6102', '61120', 'subAccountCode'),
  ('6201', '61210', 'subAccountCode'),
  ('6301', '61310', 'subAccountCode'),
  ('6302', '61320', 'subAccountCode'),
  ('6303', '61330', 'subAccountCode'),
  ('5103', '60100', 'subAccountCode'),
  ('5107', '60000', 'subAccountCode'),
  ('5501', '60500', 'subAccountCode'),
  ('5701', '60700', 'subAccountCode'),
  ('5901', '60900', 'subAccountCode'),
  ('6001', '61000', 'subAccountCode');


-- ============================================================================
-- SECTION C+D — data renumbering, wrapped in a real transaction (no DDL
-- below this point, so this one actually rolls back cleanly on failure).
-- ============================================================================

START TRANSACTION;

-- SECTION C — D14/D15 special case: business 204245724's six מקדמות ביטוח
-- לאומי journal lines (currently on account 5000) move to the 90300 technical
-- account, NOT the generic 60000 mapping (intentional-diffs.md Correction #1).
-- Double-filtered (journalEntryId list AND accountCode='5000') so this can
-- never accidentally touch an unrelated row.
UPDATE `journal_line`
SET `accountCode` = '90300'
WHERE `accountCode` = '5000'
  AND `journalEntryId` IN (10000145, 10000158, 10000167, 10000173, 10000186, 10000203);

-- SECTION D — generic renumbering via the migration map for the remaining 8
-- live codes (5000's generic 60000 mapping now matches 0 rows, since Section
-- C already moved all of account 5000's live usage to 90300 — this is by
-- design, not a bug; kept so the code path guards any future/other data on
-- 5000, per D14).
UPDATE `journal_line` jl
JOIN `account_code_migration` m ON m.`oldCode` = jl.`accountCode`
SET jl.`accountCode` = m.`newCode`;

UPDATE `journal_entry` je
JOIN `account_code_migration` m ON m.`oldCode` = je.`counterAccountCode`
SET je.`counterAccountCode` = m.`newCode`;

COMMIT;


-- ============================================================================
-- POST-MIGRATION VERIFICATION (run manually, review output)
-- ============================================================================
-- Old codes (4000,5000,5100,5200,5300,5400,5600,5700,6100) must be ABSENT;
-- sums per new code must equal the old code's pre-migration sums exactly
-- (except 5000, which splits entirely into 90300 — nothing remains on 60000).
-- SELECT accountCode, COUNT(*) c, SUM(debit) d, SUM(credit) cr, SUM(amountForTax) aft
--   FROM journal_line GROUP BY accountCode ORDER BY accountCode;
--
-- Grand totals must match the PRE-FLIGHT totals exactly — renumbering never
-- touches money.
-- SELECT SUM(debit) d, SUM(credit) cr, SUM(amountForTax) aft FROM journal_line;
--
-- All 6 rows must now read 90300.
-- SELECT accountCode FROM journal_line
--   WHERE journalEntryId IN (10000145,10000158,10000167,10000173,10000186,10000203);
--
-- Expect 16 / 59 / 50.
-- SELECT COUNT(*) FROM accounting_section;
-- SELECT COUNT(*) FROM booking_account;
-- SELECT COUNT(*) FROM account_code_migration;
--
-- Every posted code now resolves to a real chart row — expect 0.
-- SELECT COUNT(*) FROM journal_line WHERE accountCode NOT IN (SELECT code FROM booking_account);
-- ============================================================================


-- ============================================================================
-- SECTION 4 (Phase 2.1/2.2) — category/sub_category tables + catalog data
-- migration.
--
-- SECTION 4a below is the schema DDL (NOT transactional — MySQL DDL
-- auto-commits), embedded verbatim from
-- backend/scripts/migrations/2026-07-12_catalog_migration_schema.sql — do
-- not hand-edit here without regenerating from that file. Verified
-- column-for-column against backend/src/bookkeeping/category.entity.ts and
-- sub-category.entity.ts (2026-07-12).
--
-- SECTION 4b (the category/sub_category/booking_account DATA — a real
-- transaction) is appended separately once
-- backend/scripts/migrations/2026-07-12_catalog_migration.ts's MODE=apply
-- has actually run and its results are read back — see that section for
-- why (variant-card codes are allocated dynamically, not statically
-- derivable like Phase 1's chart).
-- ============================================================================

-- ============================================================================
-- SECTION 4a (NOT transactional — DDL auto-commits)
-- ============================================================================

CREATE TABLE `category` (
  `id`                     INT           NOT NULL AUTO_INCREMENT,
  `name`                   VARCHAR(255)  NOT NULL,
  `type`                   ENUM('EXPENSE','INCOME') NOT NULL,
  `defaultRecognitionType` ENUM('RECOGNIZED','NOT_RECOGNIZED') NULL DEFAULT NULL,
  `ownerType`              ENUM('SYSTEM','ACCOUNTANT','CLIENT') NOT NULL DEFAULT 'SYSTEM',
  `chartOwnerKey`          VARCHAR(255)  NOT NULL DEFAULT 'SYSTEM',
  `accountantId`           VARCHAR(255)  NULL     DEFAULT NULL,
  `userId`                 VARCHAR(255)  NULL     DEFAULT NULL,
  `businessNumber`         VARCHAR(255)  NULL     DEFAULT NULL,
  `visibilityScope`        ENUM('SYSTEM_DEFAULT','ALL_ACCOUNTANT_CLIENTS','SPECIFIC_CLIENT') NULL DEFAULT NULL,
  `isDefault`              TINYINT(1)    NOT NULL DEFAULT 0,
  `isActive`               TINYINT(1)    NOT NULL DEFAULT 1,
  `createdByUserId`        VARCHAR(255)  NULL     DEFAULT NULL,
  `createdAt`              DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt`              DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_category_owner_name_type` (`chartOwnerKey`, `name`, `type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `sub_category` (
  `id`                INT           NOT NULL AUTO_INCREMENT,
  `categoryId`        INT           NOT NULL,
  `name`              VARCHAR(255)  NOT NULL,
  `isPrivate`         TINYINT(1)    NOT NULL DEFAULT 0,
  `accountId`         INT           NULL     DEFAULT NULL,
  `necessity`         ENUM('MANDATORY','IMPORTANT','OPTIONAL') NOT NULL DEFAULT 'IMPORTANT',
  `ownerType`         ENUM('SYSTEM','ACCOUNTANT','CLIENT') NOT NULL DEFAULT 'SYSTEM',
  `chartOwnerKey`     VARCHAR(255)  NOT NULL DEFAULT 'SYSTEM',
  `accountantId`      VARCHAR(255)  NULL     DEFAULT NULL,
  `userId`            VARCHAR(255)  NULL     DEFAULT NULL,
  `businessNumber`    VARCHAR(255)  NULL     DEFAULT NULL,
  `visibilityScope`   ENUM('SYSTEM_DEFAULT','ALL_ACCOUNTANT_CLIENTS','SPECIFIC_CLIENT') NULL DEFAULT NULL,
  `approvalStatus`    ENUM('APPROVED','PENDING_ACCOUNTANT_APPROVAL','MISSING_ACCOUNTING_MAPPING','REJECTED') NOT NULL DEFAULT 'APPROVED',
  `approvedByUserId`  VARCHAR(255)  NULL     DEFAULT NULL,
  `approvedAt`        DATETIME      NULL     DEFAULT NULL,
  `rejectedByUserId`  VARCHAR(255)  NULL     DEFAULT NULL,
  `rejectedAt`        DATETIME      NULL     DEFAULT NULL,
  `rejectionReason`   TEXT          NULL     DEFAULT NULL,
  `isDefault`         TINYINT(1)    NOT NULL DEFAULT 0,
  `isActive`          TINYINT(1)    NOT NULL DEFAULT 1,
  `createdByUserId`   VARCHAR(255)  NULL     DEFAULT NULL,
  `createdAt`         DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt`         DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sub_category_owner_category_name` (`chartOwnerKey`, `categoryId`, `name`),
  KEY `idx_sub_category_categoryId` (`categoryId`),
  KEY `idx_sub_category_accountId` (`accountId`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Verification (run after applying, expect both to exist with 0 rows):
-- SHOW COLUMNS FROM `category`;
-- SHOW COLUMNS FROM `sub_category`;
-- SELECT COUNT(*) FROM `category`;
-- SELECT COUNT(*) FROM `sub_category`;

-- ============================================================================
-- SECTION 4b — category/sub_category/booking_account DATA, wrapped in a real
-- transaction (no DDL). Embedded verbatim from the readback of an actual
-- MODE=apply run of 2026-07-12_catalog_migration.ts against
-- keepintax_prodcopy (2026-07-12), generated by
-- backend/scripts/migrations/2026-07-12_generate-catalog-migration-sql.ts —
-- do not hand-edit without regenerating. Explicit `id` values are included
-- (this DB's tables were empty at insert time; AUTO_INCREMENT will need
-- resetting or the ids re-verified free before running against a DB where
-- these tables already have rows — not the case for a fresh production
-- cutover run against empty category/sub_category tables).
--
-- Passed full verification (backend/scripts/verify-phase2-catalog-migration.ts,
-- 2026-07-12): 14 category / 96 sub_category / 2 new booking_account rows;
-- zero duplicate rows under either UNIQUE constraint; zero orphaned
-- sub_category.accountId references; zero PRIVATE rows carrying an
-- accountId; and the resolution-parity hard gate — 21 of 22 distinct
-- (category,subCategory,firebaseId,businessNumber) pairs referenced by the
-- 85 live `expense` rows resolve identically through CatalogService as
-- through the old resolver mapped via account_code_migration (16 of those
-- are exact matches, the other 5 are Phase 1.3's intentional parent→child
-- refinements — e.g. "דלק" now resolves to the granular 60220 rather than
-- the old flat parent 60200, since subAccountCode never existed in
-- production to carry that distinction before); the 22nd pair (עסק/מקדמות
-- ביטוח לאומי, business 204245724) is the registered D14/D15 exception,
-- resolving to 90300 rather than the generic 60000 mapping, exactly as
-- required.
-- ============================================================================

START TRANSACTION;

-- booking_account (7 rows total): the original 2 this-session technical
-- accounts (90500/90600, Phase 2.2, explicit ids 62/63 that the
-- sub_category INSERT below already references) plus 5 new §3f ANNUAL
-- cards (added 2026-07-14, explicit ids 64-68 continuing the sequence).
-- `reportScope` column added and 90500/90600's `recognitionType` corrected
-- from NULL to 'NOT_APPLICABLE' in the same pass as Section B — see
-- phase1-chart-review.md §3e/§3f/§5. Codes/law for the 5 new rows match
-- chart.seed.ts's CHART_ACCOUNTS exactly: zero law, sectionId NULL,
-- allocated sequentially from the SYSTEM expense ceiling 61330. --
INSERT INTO `booking_account` (`id`, `code`, `name`, `type`, `pnlCategory`, `displayOrder`, `sectionId`, `code6111`, `vatPercent`, `taxPercent`, `reductionPercent`, `isEquipment`, `recognitionType`, `reportScope`, `ownerType`, `chartOwnerKey`, `accountantId`, `userId`, `businessNumber`, `visibilityScope`, `isActive`) VALUES
  (62, '90500', 'תנועות פנימיות בין חשבונות', 'asset', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'NOT_APPLICABLE', 'technical', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  (63, '90600', 'פרעון הלוואות (קרן)', 'liability', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'NOT_APPLICABLE', 'technical', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  (64, '61340', 'תרומות מוכרות', 'expense', NULL, NULL, NULL, NULL, 0, 0, 0, 0, 'NOT_APPLICABLE', 'annual', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  (65, '61350', 'ביטוח חיים', 'expense', NULL, NULL, NULL, NULL, 0, 0, 0, 0, 'NOT_APPLICABLE', 'annual', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  (66, '61360', 'ביטוח אובדן כושר עבודה', 'expense', NULL, NULL, NULL, NULL, 0, 0, 0, 0, 'NOT_APPLICABLE', 'annual', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  (67, '61370', 'הפקדה לפנסיה', 'expense', NULL, NULL, NULL, NULL, 0, 0, 0, 0, 'NOT_APPLICABLE', 'annual', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1),
  (68, '61380', 'הפקדה לקרן השתלמות', 'expense', NULL, NULL, NULL, NULL, 0, 0, 0, 0, 'NOT_APPLICABLE', 'annual', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1);

-- category (14 rows) --
INSERT INTO `category` (`id`, `name`, `type`, `defaultRecognitionType`, `ownerType`, `chartOwnerKey`, `accountantId`, `userId`, `businessNumber`, `visibilityScope`, `isDefault`, `isActive`, `createdByUserId`) VALUES
  (1, 'דיור והוצאות הבית', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (2, 'אוכל וצריכה שוטפת', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (3, 'רכב ותחבורה', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (4, 'קניות', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (5, 'ילדים ומשפחה', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (6, 'בריאות וביטוחים', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (7, 'פנאי וחופשות', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (8, 'עסק', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (9, 'בנק, אשראי ותנועות', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (10, 'החזרי מס ודוח שנתי', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (11, 'שונות', 'EXPENSE', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (12, 'הכנסות', 'INCOME', NULL, 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 1, 1, NULL),
  (13, 'חומרי גלם וציוד לאפיה', 'EXPENSE', NULL, 'CLIENT', 'CLIENT_308360981', NULL, 'yzLUGK0UBTchyasx6WREYs7S0Ni1', '308360981', NULL, 0, 1, 'yzLUGK0UBTchyasx6WREYs7S0Ni1'),
  (14, 'חריגים', 'EXPENSE', NULL, 'CLIENT', 'CLIENT_204245724', NULL, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3', '204245724', NULL, 0, 1, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3');

-- sub_category (96 rows) — `reportScope` column removed 2026-07-14 (field
-- moved to booking_account, see phase1-chart-review.md §5); the 5 SYSTEM
-- ANNUAL rows (ids 51/52/73/74/75) now carry a real accountId (67/68/64/65/66,
-- the new §3f cards) instead of NULL, matching catalog.seed.ts's
-- SYSTEM_SUB_CATEGORIES (already updated) and CatalogService.createSubCategory
-- (ANNUAL is no longer special-cased to skip account resolution). Two
-- CLIENT-scoped rows (ids 90 "ביטוח חיים"/CLIENT_200866028, 92 "תרומה"/
-- CLIENT_200866028) are STILL accountId=NULL with no matching card — left
-- as-is deliberately, not touched by this pass: fixing them correctly would
-- mean allocating brand-new CLIENT-scoped cards (an actual code-allocation
-- decision), not a straight repoint at an existing SYSTEM card, so this is
-- flagged for Elazar rather than improvised (plan rule 5). --
INSERT INTO `sub_category` (`id`, `categoryId`, `name`, `isPrivate`, `accountId`, `necessity`, `ownerType`, `chartOwnerKey`, `accountantId`, `userId`, `businessNumber`, `visibilityScope`, `approvalStatus`, `approvedByUserId`, `approvedAt`, `rejectedByUserId`, `rejectedAt`, `rejectionReason`, `isDefault`, `isActive`, `createdByUserId`) VALUES
  (1, 1, 'שכירות', 0, 14, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (2, 1, 'משכנתא', 0, 14, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (3, 1, 'ארנונה', 0, 28, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (4, 1, 'ועד בית', 0, 30, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (5, 1, 'חשמל', 0, 31, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (6, 1, 'מים', 0, 32, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (7, 1, 'גז', 0, 29, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (8, 1, 'אינטרנט', 0, 43, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (9, 1, 'טלפון קווי', 0, 44, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (10, 1, 'תחזוקה', 0, 33, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (11, 1, 'גינה', 0, 14, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (12, 2, 'סופרמרקט', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (13, 2, 'משלוחים', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (14, 2, 'פארם', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (15, 3, 'דלק', 0, 37, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (16, 3, 'ביטוח רכב', 0, 36, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (17, 3, 'טיפולים', 0, 39, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (18, 3, 'חניה', 0, 38, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (19, 3, 'כבישי אגרה', 0, 40, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (20, 3, 'מערכות', 0, 41, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (21, 3, 'תחבורה ציבורית', 0, 42, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (22, 4, 'ביגוד', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (23, 4, 'אלקטרוניקה', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (24, 4, 'ריהוט', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (25, 4, 'מתנות', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (26, 4, 'כללי', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (27, 5, 'גן', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (28, 5, 'בית ספר', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (29, 5, 'חוגים', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (30, 5, 'בייביסיטר', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (31, 6, 'רופא', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (32, 6, 'תרופות', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (33, 6, 'בדיקות', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (34, 6, 'ביטוח בריאות', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (35, 7, 'מסעדות', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (36, 7, 'נופש', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (37, 7, 'ספורט', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (38, 7, 'בילויים', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (39, 8, 'הוצאות משרד', 0, 14, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (40, 8, 'תוכנות', 0, 46, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (41, 8, 'שיווק ופרסום', 0, 18, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (42, 8, 'הנהלת חשבונות', 0, 20, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (43, 8, 'רואה חשבון', 0, 20, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (44, 8, 'ספקים', 0, 12, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (45, 8, 'ייעוץ והשתלמויות', 0, 47, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (46, 8, 'ספרות מקצועית', 0, 22, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (47, 8, 'כיבוד', 0, 23, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (48, 8, 'מקדמות ביטוח לאומי', 0, 58, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (49, 8, 'מקדמות מס הכנסה', 0, 56, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (50, 8, 'גביית מע"מ', 0, 57, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (51, 10, 'הפקדה לפנסיה', 0, 67, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (52, 10, 'הפקדה לקרן השתלמות', 0, 68, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (53, 8, 'עמלות ודמי כרטיס', 0, 25, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (54, 8, 'הוצאות שכר', 0, 49, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (55, 9, 'ריבית', 0, 52, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (56, 9, 'עמלות ודמי כרטיס', 0, 25, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (57, 9, 'חיוב אשראי חודשי', 0, 62, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (58, 9, 'משיכת מזומן', 0, 62, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (59, 9, 'פרעון הלוואה', 0, 63, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (60, 9, 'בין חשבונותי', 0, 62, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (61, 9, 'ביט', 0, 62, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (62, 9, 'פייבוקס', 0, 62, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (63, 12, 'הכנסה עסקית', 0, 10, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (64, 12, 'משכורת', 0, 10, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (65, 12, 'זיכוי כרטיס אשראי', 0, 10, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (66, 12, 'מילואים', 0, 10, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (67, 12, 'דמי לידה', 0, 10, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (68, 12, 'אפליקציית תשלום', 0, 10, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (69, 1, 'פלאפון', 0, 45, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (70, 11, 'שונות', 0, 12, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (71, 5, 'מעון', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (72, 6, 'קופת חולים', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (73, 10, 'תרומות מוכרות', 0, 64, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (74, 10, 'ביטוח חיים', 0, 65, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (75, 10, 'ביטוח אובדן כושר עבודה', 0, 66, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (76, 7, 'ספרות וקריאה', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (77, 7, 'שירותי סטרימינג', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (78, 12, 'קצבת ילדים', 0, 10, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (79, 8, 'שכירות משרד', 0, 34, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (80, 8, 'שליחויות', 0, 35, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (81, 8, 'ייעוץ מקצועי', 0, 48, 'IMPORTANT', 'SYSTEM', 'SYSTEM', NULL, NULL, NULL, NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL),
  (82, 2, 'מכולת רמגש', 1, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_204245724', NULL, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3', '204245724', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3'),
  (83, 2, 'מכולת נוב', 1, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_204245724', NULL, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3', '204245724', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3'),
  (84, 2, 'בשרים', 1, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_204245724', NULL, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3', '204245724', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3'),
  (85, 2, 'איסוף עצמי', 1, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_308360981', NULL, 'yzLUGK0UBTchyasx6WREYs7S0Ni1', '308360981', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'yzLUGK0UBTchyasx6WREYs7S0Ni1'),
  (86, 13, 'קונדיטוריה', 0, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_308360981', NULL, 'yzLUGK0UBTchyasx6WREYs7S0Ni1', '308360981', NULL, 'MISSING_ACCOUNTING_MAPPING', NULL, NULL, NULL, NULL, NULL, 0, 1, 'yzLUGK0UBTchyasx6WREYs7S0Ni1'),
  (87, 1, 'מיסי ישוב', 0, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_204245724', NULL, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3', '204245724', NULL, 'MISSING_ACCOUNTING_MAPPING', NULL, NULL, NULL, NULL, NULL, 0, 1, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3'),
  (88, 7, 'אופנוע', 1, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_204245724', NULL, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3', '204245724', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3'),
  (89, 14, 'שיפוץ נוב', 0, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_204245724', NULL, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3', '204245724', NULL, 'MISSING_ACCOUNTING_MAPPING', NULL, NULL, NULL, NULL, NULL, 0, 1, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3'),
  (90, 6, 'ביטוח חיים', 0, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_200866028', NULL, 'AF9LT37vCLZZX7boMLUyFwYZ2u23', '200866028', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'AF9LT37vCLZZX7boMLUyFwYZ2u23'),
  (91, 1, 'מיסי ישוב ומים', 0, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_200866028', NULL, 'AF9LT37vCLZZX7boMLUyFwYZ2u23', '200866028', NULL, 'MISSING_ACCOUNTING_MAPPING', NULL, NULL, NULL, NULL, NULL, 0, 1, 'AF9LT37vCLZZX7boMLUyFwYZ2u23'),
  (92, 11, 'תרומה', 0, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_200866028', NULL, 'AF9LT37vCLZZX7boMLUyFwYZ2u23', '200866028', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'AF9LT37vCLZZX7boMLUyFwYZ2u23'),
  (93, 8, 'מקדמות ביטוח לאומי', 0, 58, 'IMPORTANT', 'CLIENT', 'CLIENT_204245724', NULL, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3', '204245724', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'JpIEJt3lSDMsI9uG67Etqx4ZbuC3'),
  (94, 2, 'משנת', 1, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_207550344', NULL, 'FVVORr3iRiPQYnpTmm0ODylzj2s1', '207550344', NULL, 'APPROVED', NULL, NULL, NULL, NULL, NULL, 0, 1, 'FVVORr3iRiPQYnpTmm0ODylzj2s1'),
  (95, 12, 'מלגה', 0, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_322253238', NULL, 'nVtdyGPipFXFgGr4Mp2wLfpW8Nw2', '322253238', NULL, 'MISSING_ACCOUNTING_MAPPING', NULL, NULL, NULL, NULL, NULL, 0, 1, 'nVtdyGPipFXFgGr4Mp2wLfpW8Nw2'),
  (96, 12, 'העברה בין חשבונות', 0, NULL, 'IMPORTANT', 'CLIENT', 'CLIENT_322253238', NULL, 'nVtdyGPipFXFgGr4Mp2wLfpW8Nw2', '322253238', NULL, 'MISSING_ACCOUNTING_MAPPING', NULL, NULL, NULL, NULL, NULL, 0, 1, 'nVtdyGPipFXFgGr4Mp2wLfpW8Nw2');

COMMIT;

-- ============================================================================
-- POST-MIGRATION VERIFICATION (run manually, review output)
-- ============================================================================
-- Expect 14 / 96 / 7.
-- SELECT COUNT(*) FROM category;
-- SELECT COUNT(*) FROM sub_category;
-- SELECT COUNT(*) FROM booking_account WHERE code IN ('90500','90600','61340','61350','61360','61370','61380');
--
-- Zero duplicates under either UNIQUE constraint.
-- SELECT chartOwnerKey, name, type, COUNT(*) c FROM category GROUP BY 1,2,3 HAVING c > 1;
-- SELECT chartOwnerKey, categoryId, name, COUNT(*) c FROM sub_category GROUP BY 1,2,3 HAVING c > 1;
--
-- Every accountId resolves to a real booking_account row — expect 0.
-- SELECT COUNT(*) FROM sub_category WHERE accountId IS NOT NULL AND accountId NOT IN (SELECT id FROM booking_account);
--
-- The 5 SYSTEM ANNUAL sub_categories now resolve to real §3f cards, not
-- accountId=NULL (2026-07-14 model change) — expect 5 rows, each with its
-- own distinct accountCode among 61340/61350/61360/61370/61380.
-- SELECT sc.name, ba.code FROM sub_category sc JOIN booking_account ba ON ba.id = sc.accountId
--   WHERE sc.chartOwnerKey = 'SYSTEM' AND ba.reportScope = 'annual' ORDER BY ba.code;
--
-- No PRIVATE row carries an accountId (D5) — expect 0.
-- SELECT COUNT(*) FROM sub_category WHERE isPrivate = 1 AND accountId IS NOT NULL;
--
-- Full resolution-parity re-run: backend/scripts/verify-phase2-catalog-migration.ts
-- ============================================================================


-- ============================================================================
-- SECTION 5 (Phase 2.6, D13) — flat catalog seeder reconciliation.
--
-- NO NEW SQL IN THIS SECTION. `CatalogSeedService` (backend/src/bookkeeping/
-- catalog-seed.service.ts, replacing AccountSeedService) seeds
-- accounting_section + booking_account from chart.seed.ts and the SYSTEM
-- category/sub_category catalog from catalog.seed.ts, on every backend boot
-- (idempotent: sections/accounts are find-or-create/update by
-- (chartOwnerKey, code); category/sub_category rows are create-if-missing
-- only, never touching an existing row).
--
-- Verified against `keepintax_prodcopy` (2026-07-12, MODE=review then
-- MODE=apply via backend/scripts/migrations/2026-07-12_run-catalog-seeder.ts):
-- running the seeder is a CONFIRMED NO-OP — every one of its 16 sections /
-- 61 accounts / 12 SYSTEM categories / 81 SYSTEM sub_categories already
-- matches, byte-for-byte, what Section 3 (Phase 1.4 chart renumber) and
-- Sections 4a/4b (Phase 2.2 catalog migration) above already wrote. This is
-- the intended relationship, not a coincidence: catalog.seed.ts's SYSTEM_
-- SUB_CATEGORIES array is a portable, name-keyed restatement of the exact
-- same reviewed data in docs/redesign/phase2-catalog-review.md that Section
-- 4b's literal INSERTs encode by id — two representations of one
-- Elazar-approved source, not two independent ones.
--
-- Cutover ordering implication (Elazar, Phase 2.4 plan review): Sections
-- 3/4a/4b MUST run (they create the rows) BEFORE the new backend code
-- (carrying CatalogSeedService) is deployed and boots — matching the
-- checklist's existing order (run cutover.sql fully, THEN deploy). Once
-- deployed, CatalogSeedService's own boot-time run reproduces the identical
-- no-op confirmed here, and continues to keep the catalog consistent on
-- every subsequent boot (e.g. after Phase 7 drops the old four tables and
-- AccountSeedService no longer exists to do this job).
--
-- If a future cutover rehearsal on a FRESH database shows this section is
-- NOT a no-op (report at
--   DB_DATABASE=<db> NODE_ENV=production SKIP_BOOT_SEED=true \
--     npx ts-node -r tsconfig-paths/register scripts/migrations/2026-07-12_run-catalog-seeder.ts
-- ), catalog.seed.ts has drifted from Sections 4a/4b — investigate before
-- trusting either one at cutover.
-- ============================================================================


-- ============================================================================
-- SECTION 6 (Phase 3) — FK backfill & expense snapshots (D6/D7/D8).
--
-- Rehearsed against `keepintax_prodcopy` on 2026-07-13 (fresh from the
-- Section 1-5 state, no incident this session). Order matters: 6a (schema)
-- MUST run before 6b (FK constraint — needs the column to exist) and 6c
-- (data — needs every column to exist); 6c MUST run before 6b at cutover
-- time too (the FK constraint would reject any pre-existing NULL row, but
-- since every expense.subCategoryId is backfilled non-NULL by 6c first,
-- ordering 6b after 6c is what was actually rehearsed and is what's
-- reproduced here).
--
-- Sub-sections:
--   6a — D6 schema: rename expense.taxPercent/vatPercent/isEquipment/
--        reductionPercent to their *Snapshot names (RENAME COLUMN,
--        preserves type/data, no copy needed per D6); add the FK/snapshot/
--        description/approval columns to expense; add subCategoryId to
--        supplier/classified_transactions/extracted_document (display-only,
--        no FK — same no-real-FK precedent as sub_category.categoryId/
--        accountId); add extracted_document.document_kind (D8).
--   6b — the one REAL DB constraint D6 calls out explicitly:
--        fk_expense_sub_category (expense.subCategoryId -> sub_category.id,
--        ON DELETE SET NULL — sub_category rows are soft-deleted in normal
--        operation, this is a guard against the unlikely hard-delete case,
--        not a cascade-delete mechanism).
--   6c — literal backfill data, generated by
--        backend/scripts/migrations/2026-07-13_generate-phase3-sql.ts
--        against keepintax_prodcopy post-apply (same "bake in the exact
--        values, don't re-resolve live at cutover time" precedent as
--        Section 4b): expense.subCategoryId/snapshot columns/description/
--        approvalStatus for all 85 rows (100% resolved — D14's "zero
--        orphans" held exactly, see docs/redesign/orphan-resolution.md);
--        journal_entry.description backfill (idempotent WHERE-guarded — 0
--        rows actually changed this run, every EXPENSE-referenced entry
--        already carried a non-empty description); supplier (11/11),
--        classified_transactions (195/196 — 1 legacy rule's category/
--        subCategory pair didn't resolve, left NULL, not a hard stop per
--        plan since these are display-only pointers), extracted_document
--        subCategoryId (33/33) + documentKind (33/33, all EXPENSE_INVOICE
--        — every OCR'd doc in this dataset is either already confirmed to
--        an Expense or a plain invoice/receipt/tax_invoice_receipt type).
--
-- CAUTION — id-drift risk (same known characteristic as Section 4b, not new
-- here): the subCategoryId values below are the sub_category.id's produced
-- by THIS rehearsal's Section 4b run. Section 4b already bakes in specific
-- literal ids too, so as long as cutover.sql's Sections 3/4a/4b/5/6 run
-- together in one pass against a fresh dump (as the cutover checklist
-- requires — "full rehearsal... run the complete cutover.sql on it
-- end-to-end"), the ids stay self-consistent. If Section 4b is ever
-- regenerated independently before cutover (e.g. because the catalog
-- changed), Section 6c MUST be regenerated too via
-- 2026-07-13_generate-phase3-sql.ts — do not hand-edit one without the
-- other.
--
-- Verification this session: backend/scripts/verify-phase3-backfill.ts
-- (all checks green) + a fresh generate-baseline-reports.ts +
-- compare-baseline-reports.ts run (zero un-registered diffs — Phase 3
-- touches no journal_entry/journal_line values, so this was expected, and
-- confirmed empirically rather than assumed).
-- ============================================================================

-- ---- 6a: schema (backend/scripts/migrations/2026-07-13_phase3_schema.sql) ----

-- ============================================================================
-- Phase 3.1 — D6 schema: expense FK/snapshot/description/approval columns,
-- plus subCategoryId shadow pointers on supplier/classified_transactions/
-- extracted_document and extracted_document.document_kind (D8).
--
-- Two-step, matching the established chart_renumber/catalog_migration
-- pattern: this DDL runs FIRST (raw connection, no NestJS boot — the app's
-- entities already declare the renamed/new columns, so booting against the
-- pre-DDL schema would 1054 on the very first Expense query). The data
-- backfill (2026-07-13_phase3_backfill.ts) runs second, once these columns
-- exist.
--
-- `RENAME COLUMN` (MySQL 8.0.8+; this DB is 8.0.37 per schema-drift.md)
-- preserves the column's existing type/precision exactly — no data copy,
-- matching D6's explicit "rename-in-place ... no data copy needed".
-- ============================================================================

ALTER TABLE `expense`
  RENAME COLUMN `taxPercent` TO `taxPercentSnapshot`,
  RENAME COLUMN `vatPercent` TO `vatPercentSnapshot`,
  RENAME COLUMN `isEquipment` TO `isEquipmentSnapshot`,
  RENAME COLUMN `reductionPercent` TO `reductionPercentSnapshot`;

ALTER TABLE `expense`
  ADD COLUMN `subCategoryId` int NULL DEFAULT NULL,
  ADD COLUMN `sectionIdSnapshot` int NULL DEFAULT NULL,
  ADD COLUMN `sectionCodeSnapshot` varchar(255) NULL DEFAULT NULL,
  ADD COLUMN `sectionNameSnapshot` varchar(255) NULL DEFAULT NULL,
  ADD COLUMN `accountIdSnapshot` int NULL DEFAULT NULL,
  ADD COLUMN `accountCodeSnapshot` varchar(255) NULL DEFAULT NULL,
  ADD COLUMN `accountNameSnapshot` varchar(255) NULL DEFAULT NULL,
  ADD COLUMN `code6111Snapshot` varchar(255) NULL DEFAULT NULL,
  ADD COLUMN `description` varchar(255) NULL DEFAULT NULL,
  ADD COLUMN `approvalStatus` ENUM('PENDING','APPROVED','REJECTED','MISSING_ACCOUNTING_MAPPING','NOT_AN_EXPENSE') NULL DEFAULT NULL,
  ADD COLUMN `approvedByUserId` varchar(255) NULL DEFAULT NULL,
  ADD COLUMN `approvedAt` datetime NULL DEFAULT NULL,
  ADD COLUMN `classificationOverrideByUserId` varchar(255) NULL DEFAULT NULL,
  ADD COLUMN `classificationOverrideAt` datetime NULL DEFAULT NULL;

ALTER TABLE `supplier`
  ADD COLUMN `subCategoryId` int NULL DEFAULT NULL;

ALTER TABLE `classified_transactions`
  ADD COLUMN `subCategoryId` int NULL DEFAULT NULL;

ALTER TABLE `extracted_document`
  ADD COLUMN `sub_category_id` int NULL DEFAULT NULL,
  ADD COLUMN `document_kind` varchar(32) NULL DEFAULT NULL;

-- Verification (run after applying, before the backfill script):
--   SHOW COLUMNS FROM expense LIKE '%Snapshot';               -- expect 4 renamed + none dropped
--   SHOW COLUMNS FROM expense LIKE 'subCategoryId';           -- expect 1 row
--   SHOW COLUMNS FROM expense LIKE 'approvalStatus';          -- expect 1 row, type enum(...)
--   SHOW COLUMNS FROM supplier LIKE 'subCategoryId';          -- expect 1 row
--   SHOW COLUMNS FROM classified_transactions LIKE 'subCategoryId'; -- expect 1 row
--   SHOW COLUMNS FROM extracted_document LIKE 'sub_category_id'; -- expect 1 row
--   SHOW COLUMNS FROM extracted_document LIKE 'document_kind';   -- expect 1 row
--   SELECT COUNT(*) FROM expense;  -- expect 85 (D14), unchanged by a pure schema ALTER

-- ---- 6b: FK constraint (backend/scripts/migrations/2026-07-13_phase3_fk.sql) ----

-- ============================================================================
-- Phase 3.5 — real FK constraint on expense.subCategoryId (D6 explicitly
-- calls this one out as "real DB constraint", unlike the display-only
-- subCategoryId pointers on supplier/classified_transactions/
-- extracted_document, which stay plain nullable ints with no enforced FK —
-- same no-real-FK precedent already established for sub_category's own
-- categoryId/accountId pointers).
--
-- Run ONLY after 2026-07-13_phase3_backfill.ts MODE=apply has completed and
-- verified 0 NULL expense.subCategoryId rows (confirmed: 85/85 backfilled,
-- see docs/redesign/orphan-resolution.md).
--
-- ON DELETE SET NULL: sub_category rows are soft-deleted (isActive=false)
-- in normal operation (CatalogService.deleteSubCategory) — a hard delete is
-- not a designed path, but SET NULL is the safe choice if one ever happens,
-- consistent with this FK being a referential-integrity guard, not a
-- cascade-delete mechanism (an expense must never disappear because a
-- catalog row was removed).
-- ============================================================================

ALTER TABLE `expense`
  ADD CONSTRAINT `fk_expense_sub_category`
    FOREIGN KEY (`subCategoryId`) REFERENCES `sub_category` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Verification (run after applying, expect the constraint listed):
--   SHOW CREATE TABLE expense;
--   SELECT COUNT(*) FROM expense WHERE subCategoryId IS NOT NULL AND subCategoryId NOT IN (SELECT id FROM sub_category); -- expect 0 (would have blocked the ALTER anyway)

-- ---- 6c: data backfill (backend/scripts/migrations/2026-07-13_phase3_data.sql) ----

START TRANSACTION;
-- Generated by backend/scripts/migrations/2026-07-13_generate-phase3-sql.ts
-- against keepintax_prodcopy, 2026-07-14T22:22:59.432Z

-- expense (85 rows)
UPDATE `expense` SET subCategoryId=15, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/דלק', approvalStatus='APPROVED' WHERE id=1;
UPDATE `expense` SET subCategoryId=15, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/דלק', approvalStatus='APPROVED' WHERE id=2;
UPDATE `expense` SET subCategoryId=93, sectionIdSnapshot=NULL, sectionCodeSnapshot=NULL, sectionNameSnapshot=NULL, accountIdSnapshot=58, accountCodeSnapshot='90300', accountNameSnapshot='מקדמות ביטוח לאומי', code6111Snapshot=NULL, description='עסק/מקדמות ביטוח לאומי', approvalStatus='APPROVED' WHERE id=3;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=4;
UPDATE `expense` SET subCategoryId=93, sectionIdSnapshot=NULL, sectionCodeSnapshot=NULL, sectionNameSnapshot=NULL, accountIdSnapshot=58, accountCodeSnapshot='90300', accountNameSnapshot='מקדמות ביטוח לאומי', code6111Snapshot=NULL, description='עסק/מקדמות ביטוח לאומי', approvalStatus='APPROVED' WHERE id=5;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=6;
UPDATE `expense` SET subCategoryId=93, sectionIdSnapshot=NULL, sectionCodeSnapshot=NULL, sectionNameSnapshot=NULL, accountIdSnapshot=58, accountCodeSnapshot='90300', accountNameSnapshot='מקדמות ביטוח לאומי', code6111Snapshot=NULL, description='עסק/מקדמות ביטוח לאומי', approvalStatus='APPROVED' WHERE id=7;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=8;
UPDATE `expense` SET subCategoryId=8, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/אינטרנט', approvalStatus='APPROVED' WHERE id=9;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=10;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=11;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=12;
UPDATE `expense` SET subCategoryId=20, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/מערכות', approvalStatus='APPROVED' WHERE id=13;
UPDATE `expense` SET subCategoryId=18, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/חניה', approvalStatus='APPROVED' WHERE id=14;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=15;
UPDATE `expense` SET subCategoryId=18, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/חניה', approvalStatus='APPROVED' WHERE id=16;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=17;
UPDATE `expense` SET subCategoryId=8, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/אינטרנט', approvalStatus='APPROVED' WHERE id=18;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=19;
UPDATE `expense` SET subCategoryId=20, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/מערכות', approvalStatus='APPROVED' WHERE id=20;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=21;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=22;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=23;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=24;
UPDATE `expense` SET subCategoryId=3, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='דיור והוצאות הבית/ארנונה', approvalStatus='APPROVED' WHERE id=25;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=26;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=27;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=28;
UPDATE `expense` SET subCategoryId=15, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/דלק', approvalStatus='APPROVED' WHERE id=29;
UPDATE `expense` SET subCategoryId=3, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='דיור והוצאות הבית/ארנונה', approvalStatus='APPROVED' WHERE id=30;
UPDATE `expense` SET subCategoryId=15, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/דלק', approvalStatus='APPROVED' WHERE id=31;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=32;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=33;
UPDATE `expense` SET subCategoryId=93, sectionIdSnapshot=NULL, sectionCodeSnapshot=NULL, sectionNameSnapshot=NULL, accountIdSnapshot=58, accountCodeSnapshot='90300', accountNameSnapshot='מקדמות ביטוח לאומי', code6111Snapshot=NULL, description='עסק/מקדמות ביטוח לאומי', approvalStatus='APPROVED' WHERE id=34;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=35;
UPDATE `expense` SET subCategoryId=93, sectionIdSnapshot=NULL, sectionCodeSnapshot=NULL, sectionNameSnapshot=NULL, accountIdSnapshot=58, accountCodeSnapshot='90300', accountNameSnapshot='מקדמות ביטוח לאומי', code6111Snapshot=NULL, description='עסק/מקדמות ביטוח לאומי', approvalStatus='APPROVED' WHERE id=36;
UPDATE `expense` SET subCategoryId=53, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='עסק/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=37;
UPDATE `expense` SET subCategoryId=5, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='דיור והוצאות הבית/חשמל', approvalStatus='APPROVED' WHERE id=38;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=39;
UPDATE `expense` SET subCategoryId=8, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/אינטרנט', approvalStatus='APPROVED' WHERE id=40;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=41;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=42;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=43;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=44;
UPDATE `expense` SET subCategoryId=20, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/מערכות', approvalStatus='APPROVED' WHERE id=45;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=46;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=47;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=48;
UPDATE `expense` SET subCategoryId=18, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/חניה', approvalStatus='APPROVED' WHERE id=49;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=50;
UPDATE `expense` SET subCategoryId=8, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/אינטרנט', approvalStatus='APPROVED' WHERE id=51;
UPDATE `expense` SET subCategoryId=5, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='דיור והוצאות הבית/חשמל', approvalStatus='APPROVED' WHERE id=52;
UPDATE `expense` SET subCategoryId=20, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/מערכות', approvalStatus='APPROVED' WHERE id=53;
UPDATE `expense` SET subCategoryId=18, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/חניה', approvalStatus='APPROVED' WHERE id=54;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=55;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=56;
UPDATE `expense` SET subCategoryId=45, sectionIdSnapshot=8, sectionCodeSnapshot='60600', sectionNameSnapshot='ייעוץ ושירותים מקצועיים', accountIdSnapshot=19, accountCodeSnapshot='60600', accountNameSnapshot='ייעוץ ושירותים מקצועיים', code6111Snapshot=NULL, description='עסק/ייעוץ והשתלמויות', approvalStatus='APPROVED' WHERE id=57;
UPDATE `expense` SET subCategoryId=15, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/דלק', approvalStatus='APPROVED' WHERE id=58;
UPDATE `expense` SET subCategoryId=42, sectionIdSnapshot=9, sectionCodeSnapshot='60700', sectionNameSnapshot='הנהלת חשבונות', accountIdSnapshot=20, accountCodeSnapshot='60700', accountNameSnapshot='הנהלת חשבונות', code6111Snapshot=NULL, description='עסק/הנהלת חשבונות', approvalStatus='APPROVED' WHERE id=59;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=60;
UPDATE `expense` SET subCategoryId=18, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/חניה', approvalStatus='APPROVED' WHERE id=61;
UPDATE `expense` SET subCategoryId=56, sectionIdSnapshot=13, sectionCodeSnapshot='61100', sectionNameSnapshot='עמלות ודמי כרטיס', accountIdSnapshot=25, accountCodeSnapshot='61100', accountNameSnapshot='עמלות ודמי כרטיס', code6111Snapshot=NULL, description='בנק, אשראי ותנועות/עמלות ודמי כרטיס', approvalStatus='APPROVED' WHERE id=62;
UPDATE `expense` SET subCategoryId=40, sectionIdSnapshot=6, sectionCodeSnapshot='60400', sectionNameSnapshot='תוכנות ושירותי ענן', accountIdSnapshot=17, accountCodeSnapshot='60400', accountNameSnapshot='תוכנות ושירותי ענן', code6111Snapshot=NULL, description='עסק/תוכנות', approvalStatus='APPROVED' WHERE id=63;
UPDATE `expense` SET subCategoryId=40, sectionIdSnapshot=6, sectionCodeSnapshot='60400', sectionNameSnapshot='תוכנות ושירותי ענן', accountIdSnapshot=17, accountCodeSnapshot='60400', accountNameSnapshot='תוכנות ושירותי ענן', code6111Snapshot=NULL, description='עסק/תוכנות', approvalStatus='APPROVED' WHERE id=64;
UPDATE `expense` SET subCategoryId=40, sectionIdSnapshot=6, sectionCodeSnapshot='60400', sectionNameSnapshot='תוכנות ושירותי ענן', accountIdSnapshot=17, accountCodeSnapshot='60400', accountNameSnapshot='תוכנות ושירותי ענן', code6111Snapshot=NULL, description='עסק/תוכנות', approvalStatus='APPROVED' WHERE id=65;
UPDATE `expense` SET subCategoryId=93, sectionIdSnapshot=NULL, sectionCodeSnapshot=NULL, sectionNameSnapshot=NULL, accountIdSnapshot=58, accountCodeSnapshot='90300', accountNameSnapshot='מקדמות ביטוח לאומי', code6111Snapshot=NULL, description='עסק/מקדמות ביטוח לאומי', approvalStatus='APPROVED' WHERE id=66;
UPDATE `expense` SET subCategoryId=69, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/פלאפון', approvalStatus='APPROVED' WHERE id=67;
UPDATE `expense` SET subCategoryId=8, sectionIdSnapshot=5, sectionCodeSnapshot='60300', sectionNameSnapshot='תקשורת', accountIdSnapshot=16, accountCodeSnapshot='60300', accountNameSnapshot='תקשורת', code6111Snapshot=NULL, description='דיור והוצאות הבית/אינטרנט', approvalStatus='APPROVED' WHERE id=68;
UPDATE `expense` SET subCategoryId=79, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='עסק/שכירות משרד', approvalStatus='APPROVED' WHERE id=75;
UPDATE `expense` SET subCategoryId=20, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/מערכות', approvalStatus='APPROVED' WHERE id=76;
UPDATE `expense` SET subCategoryId=20, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/מערכות', approvalStatus='APPROVED' WHERE id=77;
UPDATE `expense` SET subCategoryId=20, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/מערכות', approvalStatus='APPROVED' WHERE id=78;
UPDATE `expense` SET subCategoryId=80, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='עסק/שליחויות', approvalStatus='APPROVED' WHERE id=79;
UPDATE `expense` SET subCategoryId=80, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='עסק/שליחויות', approvalStatus='APPROVED' WHERE id=80;
UPDATE `expense` SET subCategoryId=80, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='עסק/שליחויות', approvalStatus='APPROVED' WHERE id=81;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=82;
UPDATE `expense` SET subCategoryId=19, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/כבישי אגרה', approvalStatus='APPROVED' WHERE id=83;
UPDATE `expense` SET subCategoryId=15, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/דלק', approvalStatus='APPROVED' WHERE id=84;
UPDATE `expense` SET subCategoryId=81, sectionIdSnapshot=8, sectionCodeSnapshot='60600', sectionNameSnapshot='ייעוץ ושירותים מקצועיים', accountIdSnapshot=19, accountCodeSnapshot='60600', accountNameSnapshot='ייעוץ ושירותים מקצועיים', code6111Snapshot=NULL, description='עסק/ייעוץ מקצועי', approvalStatus='APPROVED' WHERE id=85;
UPDATE `expense` SET subCategoryId=81, sectionIdSnapshot=8, sectionCodeSnapshot='60600', sectionNameSnapshot='ייעוץ ושירותים מקצועיים', accountIdSnapshot=19, accountCodeSnapshot='60600', accountNameSnapshot='ייעוץ ושירותים מקצועיים', code6111Snapshot=NULL, description='עסק/ייעוץ מקצועי', approvalStatus='APPROVED' WHERE id=86;
UPDATE `expense` SET subCategoryId=15, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/דלק', approvalStatus='APPROVED' WHERE id=87;
UPDATE `expense` SET subCategoryId=15, sectionIdSnapshot=4, sectionCodeSnapshot='60200', sectionNameSnapshot='רכב ותחבורה', accountIdSnapshot=15, accountCodeSnapshot='60200', accountNameSnapshot='רכב ותחבורה', code6111Snapshot=NULL, description='רכב ותחבורה/דלק', approvalStatus='APPROVED' WHERE id=88;
UPDATE `expense` SET subCategoryId=39, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='עסק/הוצאות משרד', approvalStatus='APPROVED' WHERE id=89;
UPDATE `expense` SET subCategoryId=39, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='עסק/הוצאות משרד', approvalStatus='APPROVED' WHERE id=90;
UPDATE `expense` SET subCategoryId=79, sectionIdSnapshot=3, sectionCodeSnapshot='60100', sectionNameSnapshot='הוצאות משרד', accountIdSnapshot=14, accountCodeSnapshot='60100', accountNameSnapshot='הוצאות משרד', code6111Snapshot=NULL, description='עסק/שכירות משרד', approvalStatus='APPROVED' WHERE id=91;

-- journal_entry.description (85 EXPENSE-referenced rows — re-asserted idempotently; only rows that were NULL/empty actually changed this session)
UPDATE `journal_entry` SET description='EXPENSE # - אלרן תחנות' WHERE id=10000157 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - אלרן תחנות' WHERE id=10000142 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - ביטוח לאומי ספק הוק' WHERE id=10000145 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס ויזה' WHERE id=10000149 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - ביטוח לאומי ספק הוק' WHERE id=10000158 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס ויזה' WHERE id=10000164 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - ביטוח לאומי ספק הוק' WHERE id=10000167 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - וויקום מובייל בע"מ' WHERE id=10000143 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בזק הוראת קבע' WHERE id=10000146 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דרך ארץ הוראת קבע' WHERE id=10000147 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בנק לאומי-דמי כרטיס' WHERE id=10000148 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - רמי לוי תקשורת' WHERE id=10000150 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - איתוראן הו"ק בע"מ' WHERE id=10000153 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - פנגו חשבונית חודשית' WHERE id=10000154 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - כביש 6 חוצה צפון בע"' WHERE id=10000155 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - פנגו-חניונים' WHERE id=10000156 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - וויקום מובייל בע"מ' WHERE id=10000159 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בזק הוראת קבע' WHERE id=10000160 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בנק לאומי-דמי כרטיס' WHERE id=10000161 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - איתוראן הו"ק בע"מ' WHERE id=10000162 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - רמי לוי תקשורת' WHERE id=10000163 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - כביש 6 חוצה צפון בע"' WHERE id=10000168 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס ויזה' WHERE id=10000151 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס ויזה' WHERE id=10000165 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - מ.א. גולן' WHERE id=10000144 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - עמל.ערוץ יש  5' WHERE id=10000141 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס מסטר' WHERE id=10000152 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס מסטר' WHERE id=10000166 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - אלרן תחנות' WHERE id=10000184 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - מ.א. גולן' WHERE id=10000172 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - אלרן תחנות' WHERE id=10000170 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס מסטר' WHERE id=10000179 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס מסטר' WHERE id=10000191 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - ביטוח לאומי ספק הוק' WHERE id=10000173 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס ויזה' WHERE id=10000180 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - ביטוח לאומי ספק הוק' WHERE id=10000186 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס ויזה' WHERE id=10000192 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - חברת החשמל לישראל בע' WHERE id=10000169 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - וויקום מובייל בע"מ' WHERE id=10000171 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בזק הוראת קבע' WHERE id=10000174 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דרך ארץ הוראת קבע' WHERE id=10000175 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בנק לאומי-דמי כרטיס' WHERE id=10000176 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - רמי לוי תקשורת' WHERE id=10000178 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - כביש 6 חוצה צפון בע"' WHERE id=10000182 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - איתוראן הו"ק בע"מ' WHERE id=10000183 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - וויקום מובייל בע"מ' WHERE id=10000185 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דרך ארץ הוראת קבע' WHERE id=10000187 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בנק לאומי-דמי כרטיס' WHERE id=10000188 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - פנגו-חניונים' WHERE id=10000189 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - רמי לוי תקשורת' WHERE id=10000190 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בזק הוראת קבע' WHERE id=10000193 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - חברת החשמל לישראל בע' WHERE id=10000195 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - איתוראן הו"ק בע"מ' WHERE id=10000196 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - פנגו-חניונים' WHERE id=10000197 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס ויזה' WHERE id=10000181 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - דמי כרטיס ויזה' WHERE id=10000194 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - אביחי כרמל' WHERE id=10000177 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - אלרן תחנות כח בע"מ' WHERE id=10000200 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - הייפ איזי קאונט' WHERE id=10000198 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - כביש 6 חוצה צפון בע"' WHERE id=10000199 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - פנגו-חניונים' WHERE id=10000201 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - עמל.ערוץ יש 17' WHERE id=10000045 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - OPENAI *CHATGPT SUBS' WHERE id=10000046 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - OPENAI *CHATGPT SUBS' WHERE id=10000047 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - OPENAI *CHATGPT SUBS' WHERE id=10000048 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - ביטוח לאומי ספק הוק' WHERE id=10000203 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - וויקום מובייל בע"מ' WHERE id=10000202 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE # - בזק הוראת קבע' WHERE id=10000204 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #7826 - אביב שני פיתוח ובניה בע"מ' WHERE id=10000123 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #71791876 - איטורן' WHERE id=10000110 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #72202281 - איטורן' WHERE id=10000118 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #72712685 - איטורן' WHERE id=10000125 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #6-010157772101-068819 - דואר ישראל' WHERE id=10000111 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #26-010102603914-053074 - דואר ישראל' WHERE id=10000112 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #26-010102607800-054606 - דואר ישראל' WHERE id=10000126 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #1260-494678 - דרך ארץ הייווייז (1997) בע"מ - כביש 6' WHERE id=10000116 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #1264-517405 - דרך ארץ הייווייז (1997) בע"מ - כביש 6' WHERE id=10000124 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #017909901079052 - מנטה קמעונאות דרכים בע"מ - דלק ניות' WHERE id=10000122 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #3078 - משה רז משרד עו"ד זנוטריון' WHERE id=10000119 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #30024 - עם דין ייעוץ נדלן' WHERE id=10000121 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #037609036916116 - פז קמעונאות ואנרגיה בע"מ' WHERE id=10000114 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #050009901647288 - פז קמעונאות ואנרגיה בע"מ' WHERE id=10000117 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #10576128 - פרטנר תקשורת בע"מ' WHERE id=10000113 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #12017246 - פרטנר תקשורת בע"מ' WHERE id=10000120 AND (description IS NULL OR description = '');
UPDATE `journal_entry` SET description='EXPENSE #7814 - אביב שני פיתוח ובניה בע"מ' WHERE id=10000115 AND (description IS NULL OR description = '');

-- supplier (11 rows with a resolved subCategoryId)
UPDATE `supplier` SET subCategoryId=20 WHERE id=1;
UPDATE `supplier` SET subCategoryId=80 WHERE id=2;
UPDATE `supplier` SET subCategoryId=79 WHERE id=3;
UPDATE `supplier` SET subCategoryId=19 WHERE id=4;
UPDATE `supplier` SET subCategoryId=15 WHERE id=5;
UPDATE `supplier` SET subCategoryId=81 WHERE id=6;
UPDATE `supplier` SET subCategoryId=81 WHERE id=7;
UPDATE `supplier` SET subCategoryId=15 WHERE id=8;
UPDATE `supplier` SET subCategoryId=15 WHERE id=9;
UPDATE `supplier` SET subCategoryId=39 WHERE id=10;
UPDATE `supplier` SET subCategoryId=39 WHERE id=11;

-- classified_transactions (196 rows with a resolved subCategoryId)
UPDATE `classified_transactions` SET subCategoryId=84 WHERE id=1;
UPDATE `classified_transactions` SET subCategoryId=83 WHERE id=2;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=3;
UPDATE `classified_transactions` SET subCategoryId=19 WHERE id=4;
UPDATE `classified_transactions` SET subCategoryId=18 WHERE id=5;
UPDATE `classified_transactions` SET subCategoryId=20 WHERE id=6;
UPDATE `classified_transactions` SET subCategoryId=37 WHERE id=7;
UPDATE `classified_transactions` SET subCategoryId=8 WHERE id=8;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=9;
UPDATE `classified_transactions` SET subCategoryId=69 WHERE id=10;
UPDATE `classified_transactions` SET subCategoryId=76 WHERE id=11;
UPDATE `classified_transactions` SET subCategoryId=19 WHERE id=12;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=14;
UPDATE `classified_transactions` SET subCategoryId=56 WHERE id=15;
UPDATE `classified_transactions` SET subCategoryId=53 WHERE id=16;
UPDATE `classified_transactions` SET subCategoryId=93 WHERE id=17;
UPDATE `classified_transactions` SET subCategoryId=73 WHERE id=18;
UPDATE `classified_transactions` SET subCategoryId=73 WHERE id=19;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=20;
UPDATE `classified_transactions` SET subCategoryId=40 WHERE id=21;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=22;
UPDATE `classified_transactions` SET subCategoryId=58 WHERE id=23;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=24;
UPDATE `classified_transactions` SET subCategoryId=62 WHERE id=25;
UPDATE `classified_transactions` SET subCategoryId=56 WHERE id=26;
UPDATE `classified_transactions` SET subCategoryId=69 WHERE id=27;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=28;
UPDATE `classified_transactions` SET subCategoryId=77 WHERE id=29;
UPDATE `classified_transactions` SET subCategoryId=18 WHERE id=30;
UPDATE `classified_transactions` SET subCategoryId=73 WHERE id=31;
UPDATE `classified_transactions` SET subCategoryId=3 WHERE id=32;
UPDATE `classified_transactions` SET subCategoryId=87 WHERE id=33;
UPDATE `classified_transactions` SET subCategoryId=58 WHERE id=34;
UPDATE `classified_transactions` SET subCategoryId=42 WHERE id=35;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=36;
UPDATE `classified_transactions` SET subCategoryId=82 WHERE id=37;
UPDATE `classified_transactions` SET subCategoryId=5 WHERE id=38;
UPDATE `classified_transactions` SET subCategoryId=88 WHERE id=39;
UPDATE `classified_transactions` SET subCategoryId=53 WHERE id=42;
UPDATE `classified_transactions` SET subCategoryId=89 WHERE id=43;
UPDATE `classified_transactions` SET subCategoryId=89 WHERE id=44;
UPDATE `classified_transactions` SET subCategoryId=57 WHERE id=45;
UPDATE `classified_transactions` SET subCategoryId=57 WHERE id=46;
UPDATE `classified_transactions` SET subCategoryId=57 WHERE id=47;
UPDATE `classified_transactions` SET subCategoryId=60 WHERE id=48;
UPDATE `classified_transactions` SET subCategoryId=57 WHERE id=49;
UPDATE `classified_transactions` SET subCategoryId=89 WHERE id=50;
UPDATE `classified_transactions` SET subCategoryId=87 WHERE id=51;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=52;
UPDATE `classified_transactions` SET subCategoryId=72 WHERE id=53;
UPDATE `classified_transactions` SET subCategoryId=61 WHERE id=54;
UPDATE `classified_transactions` SET subCategoryId=82 WHERE id=55;
UPDATE `classified_transactions` SET subCategoryId=61 WHERE id=56;
UPDATE `classified_transactions` SET subCategoryId=53 WHERE id=57;
UPDATE `classified_transactions` SET subCategoryId=56 WHERE id=58;
UPDATE `classified_transactions` SET subCategoryId=64 WHERE id=59;
UPDATE `classified_transactions` SET subCategoryId=78 WHERE id=60;
UPDATE `classified_transactions` SET subCategoryId=89 WHERE id=61;
UPDATE `classified_transactions` SET subCategoryId=71 WHERE id=62;
UPDATE `classified_transactions` SET subCategoryId=57 WHERE id=63;
UPDATE `classified_transactions` SET subCategoryId=90 WHERE id=64;
UPDATE `classified_transactions` SET subCategoryId=3 WHERE id=65;
UPDATE `classified_transactions` SET subCategoryId=91 WHERE id=66;
UPDATE `classified_transactions` SET subCategoryId=28 WHERE id=67;
UPDATE `classified_transactions` SET subCategoryId=3 WHERE id=68;
UPDATE `classified_transactions` SET subCategoryId=92 WHERE id=69;
UPDATE `classified_transactions` SET subCategoryId=64 WHERE id=70;
UPDATE `classified_transactions` SET subCategoryId=64 WHERE id=71;
UPDATE `classified_transactions` SET subCategoryId=64 WHERE id=72;
UPDATE `classified_transactions` SET subCategoryId=66 WHERE id=73;
UPDATE `classified_transactions` SET subCategoryId=66 WHERE id=74;
UPDATE `classified_transactions` SET subCategoryId=78 WHERE id=75;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=76;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=77;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=78;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=79;
UPDATE `classified_transactions` SET subCategoryId=18 WHERE id=80;
UPDATE `classified_transactions` SET subCategoryId=18 WHERE id=81;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=82;
UPDATE `classified_transactions` SET subCategoryId=13 WHERE id=83;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=84;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=85;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=86;
UPDATE `classified_transactions` SET subCategoryId=78 WHERE id=87;
UPDATE `classified_transactions` SET subCategoryId=73 WHERE id=88;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=89;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=90;
UPDATE `classified_transactions` SET subCategoryId=70 WHERE id=91;
UPDATE `classified_transactions` SET subCategoryId=16 WHERE id=92;
UPDATE `classified_transactions` SET subCategoryId=69 WHERE id=93;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=94;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=95;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=96;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=97;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=98;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=99;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=100;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=101;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=102;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=103;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=104;
UPDATE `classified_transactions` SET subCategoryId=19 WHERE id=105;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=106;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=107;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=108;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=109;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=110;
UPDATE `classified_transactions` SET subCategoryId=18 WHERE id=111;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=112;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=113;
UPDATE `classified_transactions` SET subCategoryId=10 WHERE id=114;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=115;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=116;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=117;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=118;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=119;
UPDATE `classified_transactions` SET subCategoryId=73 WHERE id=120;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=121;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=122;
UPDATE `classified_transactions` SET subCategoryId=1 WHERE id=123;
UPDATE `classified_transactions` SET subCategoryId=1 WHERE id=124;
UPDATE `classified_transactions` SET subCategoryId=24 WHERE id=125;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=126;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=127;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=128;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=129;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=130;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=131;
UPDATE `classified_transactions` SET subCategoryId=26 WHERE id=132;
UPDATE `classified_transactions` SET subCategoryId=70 WHERE id=133;
UPDATE `classified_transactions` SET subCategoryId=26 WHERE id=134;
UPDATE `classified_transactions` SET subCategoryId=17 WHERE id=135;
UPDATE `classified_transactions` SET subCategoryId=26 WHERE id=136;
UPDATE `classified_transactions` SET subCategoryId=10 WHERE id=137;
UPDATE `classified_transactions` SET subCategoryId=36 WHERE id=138;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=139;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=140;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=141;
UPDATE `classified_transactions` SET subCategoryId=24 WHERE id=142;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=143;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=144;
UPDATE `classified_transactions` SET subCategoryId=14 WHERE id=145;
UPDATE `classified_transactions` SET subCategoryId=14 WHERE id=146;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=147;
UPDATE `classified_transactions` SET subCategoryId=14 WHERE id=148;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=149;
UPDATE `classified_transactions` SET subCategoryId=72 WHERE id=150;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=151;
UPDATE `classified_transactions` SET subCategoryId=24 WHERE id=152;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=153;
UPDATE `classified_transactions` SET subCategoryId=38 WHERE id=154;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=155;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=156;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=157;
UPDATE `classified_transactions` SET subCategoryId=61 WHERE id=158;
UPDATE `classified_transactions` SET subCategoryId=10 WHERE id=159;
UPDATE `classified_transactions` SET subCategoryId=12 WHERE id=160;
UPDATE `classified_transactions` SET subCategoryId=61 WHERE id=161;
UPDATE `classified_transactions` SET subCategoryId=32 WHERE id=162;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=163;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=164;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=165;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=166;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=167;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=168;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=169;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=170;
UPDATE `classified_transactions` SET subCategoryId=25 WHERE id=171;
UPDATE `classified_transactions` SET subCategoryId=15 WHERE id=172;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=173;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=174;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=175;
UPDATE `classified_transactions` SET subCategoryId=73 WHERE id=176;
UPDATE `classified_transactions` SET subCategoryId=17 WHERE id=177;
UPDATE `classified_transactions` SET subCategoryId=73 WHERE id=178;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=179;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=180;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=181;
UPDATE `classified_transactions` SET subCategoryId=22 WHERE id=182;
UPDATE `classified_transactions` SET subCategoryId=26 WHERE id=183;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=184;
UPDATE `classified_transactions` SET subCategoryId=35 WHERE id=185;
UPDATE `classified_transactions` SET subCategoryId=17 WHERE id=186;
UPDATE `classified_transactions` SET subCategoryId=16 WHERE id=187;
UPDATE `classified_transactions` SET subCategoryId=32 WHERE id=188;
UPDATE `classified_transactions` SET subCategoryId=17 WHERE id=189;
UPDATE `classified_transactions` SET subCategoryId=95 WHERE id=190;
UPDATE `classified_transactions` SET subCategoryId=65 WHERE id=191;
UPDATE `classified_transactions` SET subCategoryId=64 WHERE id=192;
UPDATE `classified_transactions` SET subCategoryId=96 WHERE id=193;
UPDATE `classified_transactions` SET subCategoryId=63 WHERE id=194;
UPDATE `classified_transactions` SET subCategoryId=63 WHERE id=195;
UPDATE `classified_transactions` SET subCategoryId=66 WHERE id=196;
UPDATE `classified_transactions` SET subCategoryId=63 WHERE id=197;
UPDATE `classified_transactions` SET subCategoryId=63 WHERE id=198;
UPDATE `classified_transactions` SET subCategoryId=48 WHERE id=200;

-- extracted_document (33 rows)
UPDATE `extracted_document` SET sub_category_id=19, document_kind='EXPENSE_INVOICE' WHERE id=1;
UPDATE `extracted_document` SET sub_category_id=19, document_kind='EXPENSE_INVOICE' WHERE id=2;
UPDATE `extracted_document` SET sub_category_id=81, document_kind='EXPENSE_INVOICE' WHERE id=3;
UPDATE `extracted_document` SET sub_category_id=15, document_kind='EXPENSE_INVOICE' WHERE id=4;
UPDATE `extracted_document` SET sub_category_id=15, document_kind='EXPENSE_INVOICE' WHERE id=5;
UPDATE `extracted_document` SET sub_category_id=20, document_kind='EXPENSE_INVOICE' WHERE id=6;
UPDATE `extracted_document` SET sub_category_id=20, document_kind='EXPENSE_INVOICE' WHERE id=7;
UPDATE `extracted_document` SET sub_category_id=20, document_kind='EXPENSE_INVOICE' WHERE id=8;
UPDATE `extracted_document` SET sub_category_id=69, document_kind='EXPENSE_INVOICE' WHERE id=9;
UPDATE `extracted_document` SET sub_category_id=69, document_kind='EXPENSE_INVOICE' WHERE id=10;
UPDATE `extracted_document` SET sub_category_id=1, document_kind='EXPENSE_INVOICE' WHERE id=11;
UPDATE `extracted_document` SET sub_category_id=81, document_kind='EXPENSE_INVOICE' WHERE id=12;
UPDATE `extracted_document` SET sub_category_id=15, document_kind='EXPENSE_INVOICE' WHERE id=13;
UPDATE `extracted_document` SET sub_category_id=80, document_kind='EXPENSE_INVOICE' WHERE id=14;
UPDATE `extracted_document` SET sub_category_id=80, document_kind='EXPENSE_INVOICE' WHERE id=15;
UPDATE `extracted_document` SET sub_category_id=80, document_kind='EXPENSE_INVOICE' WHERE id=16;
UPDATE `extracted_document` SET sub_category_id=79, document_kind='EXPENSE_INVOICE' WHERE id=17;
UPDATE `extracted_document` SET sub_category_id=19, document_kind='EXPENSE_INVOICE' WHERE id=18;
UPDATE `extracted_document` SET sub_category_id=19, document_kind='EXPENSE_INVOICE' WHERE id=19;
UPDATE `extracted_document` SET sub_category_id=81, document_kind='EXPENSE_INVOICE' WHERE id=20;
UPDATE `extracted_document` SET sub_category_id=15, document_kind='EXPENSE_INVOICE' WHERE id=21;
UPDATE `extracted_document` SET sub_category_id=15, document_kind='EXPENSE_INVOICE' WHERE id=22;
UPDATE `extracted_document` SET sub_category_id=20, document_kind='EXPENSE_INVOICE' WHERE id=23;
UPDATE `extracted_document` SET sub_category_id=20, document_kind='EXPENSE_INVOICE' WHERE id=24;
UPDATE `extracted_document` SET sub_category_id=20, document_kind='EXPENSE_INVOICE' WHERE id=25;
UPDATE `extracted_document` SET sub_category_id=69, document_kind='EXPENSE_INVOICE' WHERE id=26;
UPDATE `extracted_document` SET sub_category_id=69, document_kind='EXPENSE_INVOICE' WHERE id=27;
UPDATE `extracted_document` SET sub_category_id=79, document_kind='EXPENSE_INVOICE' WHERE id=28;
UPDATE `extracted_document` SET sub_category_id=81, document_kind='EXPENSE_INVOICE' WHERE id=29;
UPDATE `extracted_document` SET sub_category_id=15, document_kind='EXPENSE_INVOICE' WHERE id=30;
UPDATE `extracted_document` SET sub_category_id=80, document_kind='EXPENSE_INVOICE' WHERE id=31;
UPDATE `extracted_document` SET sub_category_id=80, document_kind='EXPENSE_INVOICE' WHERE id=32;
UPDATE `extracted_document` SET sub_category_id=80, document_kind='EXPENSE_INVOICE' WHERE id=33;

COMMIT;

-- ============================================================================
-- POST-PHASE-3 VERIFICATION (run manually, review output)
-- ============================================================================
-- Expect 0 from every one of these:
-- SELECT COUNT(*) FROM expense WHERE approvalStatus = 'APPROVED' AND subCategoryId IS NULL;
-- SELECT COUNT(*) FROM expense WHERE approvalStatus = 'APPROVED' AND (accountIdSnapshot IS NULL OR accountCodeSnapshot IS NULL);
-- SELECT COUNT(*) FROM expense WHERE description IS NULL;
-- SELECT COUNT(*) FROM expense WHERE approvalStatus IS NULL;
-- SELECT COUNT(*) FROM expense WHERE subCategoryId IS NOT NULL AND subCategoryId NOT IN (SELECT id FROM sub_category);
--
-- Expect the constraint listed:
-- SHOW CREATE TABLE expense;
--
-- D14/D15 spot-check — expect 0 (the 6 Bituach Leumi rows must snapshot onto
-- the 90300 technical account with no section):
-- SELECT COUNT(*) FROM expense WHERE category = 'עסק' AND subCategory = 'מקדמות ביטוח לאומי' AND (accountCodeSnapshot != '90300' OR sectionIdSnapshot IS NOT NULL);
--
-- Full automated re-run: backend/scripts/verify-phase3-backfill.ts, plus
-- generate-baseline-reports.ts + compare-baseline-reports.ts for the report-
-- reproduction check (Definition of Done per the master plan).
-- ============================================================================


-- ============================================================================
-- SECTION 7 (Phase 4.5, schema-drift.md Gap 3) — journal_entry.referenceId
-- nullability.
--
-- Gap 3 was flagged in Phase 0.6 (schema-drift.md) as a yes/no deferred to
-- "whichever phase actually introduces manual journal entries" — that was
-- Phase 4.5 (`BookkeepingService.createManualJournalEntry`, live since
-- Session 9, sets `referenceId: null` for MANUAL entries). The ALTER was
-- never actually appended to cutover.sql at that time — added here
-- 2026-07-13 during cutover review, before it ships to production as a real
-- gap: `journal_entry.referenceId` is still `int NOT NULL` in production, so
-- the first manual journal entry posted after cutover would fail with a
-- NOT NULL constraint violation.
--
-- No data changes needed: no MANUAL referenceType rows exist in production
-- today (schema-drift.md Gap 3), so no existing row has a value that would
-- conflict with the relaxed constraint.
-- ============================================================================

ALTER TABLE `journal_entry`
  MODIFY COLUMN `referenceId` bigint NULL;

-- Verification (run after applying, expect 1 row, Null = YES):
-- SHOW COLUMNS FROM journal_entry LIKE 'referenceId';
--
-- Expect 0 — confirms no existing row's referenceId is unexpectedly NULL
-- from anything other than a genuine MANUAL entry going forward.
-- SELECT COUNT(*) FROM journal_entry WHERE referenceId IS NULL AND referenceType <> 'MANUAL';


-- ============================================================================
-- PHASE 0.3 / D12.4 - UNIQUE(businessNumber) on business  (Session 8)
-- ============================================================================
-- STATUS 2026-09-06: this dedup has ALREADY BEEN APPLIED IN PRODUCTION -
-- business id 5 is deleted and id 12 survives holding 314719279 (verified
-- directly against production by Elazar). The DELETE below is therefore now
-- an expected NO-OP; it is left in place unchanged as the guard it always
-- was, so this file stays safe to run end-to-end against an older restore.
--
-- VERIFICATION FIRST (run manually, review output BEFORE the statements below):
-- production may have drifted since the dump. Expect ZERO groups now that the
-- 314719279 dedup is done - if ANY group appears, STOP and resolve it with
-- Elazar before proceeding. (Before 2026-09-06 this step expected exactly ONE
-- group, businessNumber 314719279 held by ids 5 and 12; that is now history.)
--
-- SELECT businessNumber, COUNT(*) AS n, GROUP_CONCAT(id) AS ids
--   FROM business
--   WHERE businessNumber IS NOT NULL AND businessNumber <> ''
--   GROUP BY businessNumber HAVING n > 1;

START TRANSACTION;

-- Elazar's decision (Session 8): delete business id=5 ("נגרות", user שמואל הראל,
-- EXEMPT, zero expenses/journal entries/documents); id=12 ("פוטובלוק שמואל",
-- LICENSED) keeps the number. Guarded by the businessNumber predicate so the
-- statement is a no-op if ids have drifted.
DELETE FROM business WHERE id = 5 AND businessNumber = '314719279';

-- Named unique index, matching business.entity.ts. Nullable column - MySQL
-- allows multiple NULLs under a UNIQUE index.
ALTER TABLE business ADD UNIQUE INDEX ux_business_number (businessNumber);

COMMIT;

-- Post-check: expect 0 rows deleted (the dedup was already applied in
-- production on/before 2026-09-06 - 1 row deleted only if you are running this
-- against an older restore that still has id 5), index present in
-- SHOW INDEX FROM business, and the duplicate SELECT above returns 0 rows.


-- ============================================================================
-- SECTION 8 (2026-07-18, Elazar) — close the "רכוש קבוע (פחת)" catalog gap.
--
-- NO NEW SQL IN THIS SECTION — same mechanism as Section 5. The three
-- depreciable-equipment cards (61310 מחשב / 61320 ריהוט / 61330 רכב, section
-- "פחת") already existed with zero sub_category rows pointing at them
-- (flagged in chart.seed.ts §61300 as "zero rows in prod"); a bug report
-- against the mannual-expense edit form's equipment checkbox surfaced this —
-- checking "רכוש קבוע" tried to classify under a category that had never
-- actually been seeded, and the frontend also failed to reset a stale
-- subCategory left over from whatever category was active before the
-- checkbox forced the swap (that frontend bug is fixed separately, not a
-- catalog change).
--
-- This session adds, to the reviewed source data:
--   - `chart.seed.ts` CHART_ACCOUNTS: one new card, code 61390 "רכישת משרד"
--     (office purchase — a capitalized asset, not a renumbered legacy one),
--     under section 61300. 61340-61380 in this block's anchor+10..+90 range
--     are already taken by the unrelated §3f ANNUAL technical accounts, so
--     61390 is the last free slot before the next block's anchor.
--     vatPercent=100, taxPercent=0, reductionPercent=2 (depreciation),
--     isEquipment=1, recognitionType=RECOGNIZED — taxPercent=0 matches the
--     other 3 equipment cards (capitalized assets are deducted via
--     depreciation, not directly).
--   - `catalog.seed.ts` SYSTEM_CATEGORIES: one new category, 'רכוש קבוע (פחת)'.
--   - `catalog.seed.ts` SYSTEM_SUB_CATEGORIES: four new sub-categories under
--     it — מחשב/ריהוט/רכב (pointing at the pre-existing 61310/61320/61330
--     cards) and רכישת משרד (pointing at the new 61390 card above).
--
-- Per `catalog-seed.service.ts`'s documented boot sequence, `seedAccounts()`
-- find-or-**creates** `booking_account` rows by (chartOwnerKey, code) — not
-- update-only — and `seedSystemCatalog()` find-or-creates `category` rows
-- and create-if-missing `sub_category` rows. So the next backend boot after
-- this code deploys (dev now; production at cutover, same ordering
-- requirement as Section 5: this boot must happen AFTER the rest of
-- cutover.sql has run) creates all 5 new rows (1 account + 1 category + 4
-- sub-categories) automatically — no manual INSERT needed, and this is
-- purely additive: no existing category/sub_category/booking_account name
-- collides with these, so no existing row is touched.
-- ============================================================================


-- ============================================================================
-- SECTION 9 (2026-08-06, Elazar) — blocking single-row save + supplier-
-- driven cascade in the report-review edit dialogs (new
-- reports/me/review/update-doc and update-tx endpoints).
--
-- Two new NULLable columns so a review row's classification can be
-- persisted onto its pending source row (extracted_document /
-- slim_transactions) BEFORE approval, instead of only living in-memory
-- until the user clicks approve:
--
--   - `extracted_document.vat_reporting_date` — this table had NO period
--     column at all before this section (only slim_transactions did).
--     Mirrors the property name already used everywhere else
--     (SlimTransaction/Expense/FullTransactionCache.vatReportingDate),
--     snake_case column name matching this entity's own convention
--     (supplier_id, sub_category_id, document_kind, ...).
--   - `slim_transactions.sub_category_id` — this table had no D1 thin-
--     pointer column at all before this section (Supplier and
--     extracted_document already do). snake_case column name, matching
--     this entity's own convention (supplier_id, document_kind, ...) and
--     the `@Column({ name: 'sub_category_id', ... })` mapping the entity
--     actually declares.
--
-- Both NULLable with no default-value backfill in this script — existing
-- rows simply read NULL (equivalent to "no pre-approval edit was ever
-- saved for this row yet", which is true for every row that predates this
-- feature). No data migration needed or included here.
-- ============================================================================

ALTER TABLE `extracted_document`
  ADD COLUMN `vat_reporting_date` varchar(255) NULL DEFAULT NULL;

ALTER TABLE `slim_transactions`
  ADD COLUMN `sub_category_id` int NULL DEFAULT NULL;

-- Verification (run after applying, expect 1 row from both):
--   SHOW COLUMNS FROM extracted_document LIKE 'vat_reporting_date';
--   SHOW COLUMNS FROM slim_transactions LIKE 'sub_category_id';
-- ============================================================================


-- ============================================================================
-- SECTION 10 (2026-08-21, Elazar) — professional electronic equipment.
--
-- NO NEW SQL IN THIS SECTION — same create-if-missing seed mechanism as
-- Sections 5 and 8. The reviewed flat seed now adds:
--   - booking_account 61400, "ציוד אלקטרוני מקצועי – פחת 15%",
--     SYSTEM-owned under section 61300 (פחת), code6111=3580,
--     vatPercent=100, taxPercent=0, reductionPercent=15, isEquipment=1,
--     recognitionType=RECOGNIZED;
--   - a same-named SYSTEM sub_category under "רכוש קבוע (פחת)"
--     pointing at account 61400.
--
-- Tax basis reviewed 2026-08-21: Schedule B, III(3)(יד)(1) of the Income
-- Tax (Depreciation) Regulations, 1941 sets 15% for electronic/computerized
-- equipment. This card deliberately excludes computers, which retain their
-- separate 61310 / 33.33% treatment.
-- ============================================================================


-- ============================================================================
-- SECTION 11 (2026-08-21, Elazar) — automatic prorated depreciation.
--
-- Adds a real activation date, an idempotency/audit row per equipment
-- expense+tax-year, and the DEPRECIATION journal reference type. Existing
-- equipment rows default activationDate to their purchase date. Journal
-- postings themselves are created by application code: activation year on
-- expense approval; later years by POST /reports/pnl-report-journal/prepare.
-- See docs/depreciation-posting-behavior.md for the locked behavior and edge
-- cases.
-- ============================================================================

ALTER TABLE `expense`
  ADD COLUMN `activationDate` date NULL DEFAULT NULL AFTER `date`;

UPDATE `expense`
SET `activationDate` = `date`
WHERE `isEquipmentSnapshot` = 1 AND `activationDate` IS NULL;

ALTER TABLE `journal_entry`
  MODIFY COLUMN `referenceType` ENUM(
    'RECEIPT', 'TAX_INVOICE', 'TAX_INVOICE_RECEIPT',
    'TRANSACTION_INVOICE', 'CREDIT_INVOICE', 'EXPENSE', 'PAYMENT',
    'MANUAL', 'VAT_PAYMENT', 'ADJUSTMENT', 'OPENING_BALANCE',
    'DEPRECIATION'
  ) NULL;

CREATE TABLE `asset_depreciation_posting` (
  `id` int NOT NULL AUTO_INCREMENT,
  `expenseId` int NOT NULL,
  `firebaseId` varchar(255) NOT NULL,
  `businessNumber` varchar(255) NOT NULL,
  `taxYear` int NOT NULL,
  `activationDateSnapshot` date NOT NULL,
  `originalCostSnapshot` decimal(12,2) NOT NULL,
  `depreciationRateSnapshot` decimal(5,2) NOT NULL,
  `activeDays` int NOT NULL,
  `daysInYear` int NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `sourceAccountCode` varchar(255) NOT NULL,
  `journalEntryNumber` int NULL DEFAULT NULL,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
    ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_asset_depreciation_expense_year` (`expenseId`, `taxYear`),
  KEY `ix_asset_depreciation_business_year` (`businessNumber`, `taxYear`),
  CONSTRAINT `fk_asset_depreciation_expense`
    FOREIGN KEY (`expenseId`) REFERENCES `expense` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Verification — first query must return 0; SHOW INDEX must include the
-- unique expense/year key.
-- SELECT COUNT(*) AS equipment_without_activation_date
-- FROM expense WHERE isEquipmentSnapshot = 1 AND activationDate IS NULL;
-- SHOW INDEX FROM asset_depreciation_posting;


-- ============================================================================
-- SECTION 12 (2026-08-28, Elazar) — reversible archive deletion.
--
-- Archive deletion no longer overwrites extracted_document.status. The
-- nullable timestamp hides a Drive-backed document while retaining its OCR
-- lifecycle, Expense link and accounting history; clearing it restores that
-- exact prior state. Existing rows remain visible because NULL means active.
-- ============================================================================

ALTER TABLE `extracted_document`
  ADD COLUMN `deleted_at` datetime NULL DEFAULT NULL AFTER `status`;

-- Verification (must return exactly one nullable datetime column):
-- SHOW COLUMNS FROM extracted_document LIKE 'deleted_at';


-- ============================================================================
-- SECTION 13 (2026-08-29, Elazar) -- preserve fractional supplier percentages.
--
-- Supplier percentages are a convenience cache only (D1). The application
-- now returns and writes the linked booking_account percentages, while these
-- columns retain the exact cached values instead of rounding 66.67 to 67.
-- Existing mapped suppliers are refreshed from their authoritative account.
-- ============================================================================

ALTER TABLE `supplier`
  MODIFY COLUMN `taxPercent` decimal(5,2) NOT NULL,
  MODIFY COLUMN `vatPercent` decimal(5,2) NOT NULL;

UPDATE `supplier` s
JOIN `sub_category` sc ON sc.`id` = s.`subCategoryId`
JOIN `booking_account` ba ON ba.`id` = sc.`accountId`
SET s.`taxPercent` = ba.`taxPercent`,
    s.`vatPercent` = ba.`vatPercent`
WHERE s.`subCategoryId` IS NOT NULL
  AND ba.`taxPercent` IS NOT NULL
  AND ba.`vatPercent` IS NOT NULL;

-- Verification: column Type values must be decimal(5,2), and the final query
-- must return zero rows.
-- SHOW COLUMNS FROM supplier WHERE Field IN ('taxPercent', 'vatPercent');
-- SELECT s.id, s.supplier, s.taxPercent, ba.taxPercent,
--        s.vatPercent, ba.vatPercent
-- FROM supplier s
-- JOIN sub_category sc ON sc.id = s.subCategoryId
-- JOIN booking_account ba ON ba.id = sc.accountId
-- WHERE s.taxPercent <> ba.taxPercent OR s.vatPercent <> ba.vatPercent;


-- ============================================================================
-- SECTION 14 (2026-08-30, Elazar) -- optional document rejection reason.
--
-- Review-screen rejection remains a soft lifecycle transition: the OCR row
-- and Drive file are retained. This nullable explanation is displayed in a
-- dedicated archive column. Existing rejected documents remain NULL.
-- ============================================================================

ALTER TABLE `extracted_document`
  ADD COLUMN `rejection_reason` varchar(500) NULL DEFAULT NULL AFTER `status`;

-- Verification (must return exactly one nullable varchar(500) column):
-- SHOW COLUMNS FROM extracted_document LIKE 'rejection_reason';


-- ============================================================================
-- SECTION 15 (2026-09-07, Elazar) -- separate VAT and annual-report periods.
--
-- vatReportingDate is now VAT-only. Annual income-tax membership is stored
-- independently so submitting an annual report never overwrites the VAT
-- period. Expense rows are backfilled from their current accounting date;
-- legacy transaction rows carrying a bare four-digit year are migrated out
-- of vatReportingDate without changing monthly/bimonthly VAT labels.
-- ============================================================================

ALTER TABLE `expense`
  ADD COLUMN `annualReportingYear` int NULL DEFAULT NULL AFTER `vatReportingDate`;

ALTER TABLE `slim_transactions`
  ADD COLUMN `annualReportingYear` int NULL DEFAULT NULL AFTER `vatReportingDate`;

ALTER TABLE `full_transactions_cache`
  ADD COLUMN `annualReportingYear` int NULL DEFAULT NULL AFTER `vatReportingDate`;

UPDATE `expense`
SET `annualReportingYear` = YEAR(`date`)
WHERE `annualReportingYear` IS NULL
  AND `date` IS NOT NULL;

UPDATE `slim_transactions`
SET `annualReportingYear` = CAST(`vatReportingDate` AS UNSIGNED),
    `vatReportingDate` = NULL
WHERE `vatReportingDate` REGEXP '^[0-9]{4}$';

UPDATE `full_transactions_cache`
SET `annualReportingYear` = CAST(`vatReportingDate` AS UNSIGNED),
    `vatReportingDate` = NULL
WHERE `vatReportingDate` REGEXP '^[0-9]{4}$';

-- Verification: all three columns must exist; no VAT-period field may retain
-- a bare annual year; every dated expense must have an annual reporting year.
-- SHOW COLUMNS FROM expense LIKE 'annualReportingYear';
-- SHOW COLUMNS FROM slim_transactions LIKE 'annualReportingYear';
-- SHOW COLUMNS FROM full_transactions_cache LIKE 'annualReportingYear';
-- SELECT COUNT(*) AS invalid_annual_labels
-- FROM slim_transactions WHERE vatReportingDate REGEXP '^[0-9]{4}$';
-- SELECT COUNT(*) AS invalid_cache_annual_labels
-- FROM full_transactions_cache WHERE vatReportingDate REGEXP '^[0-9]{4}$';
-- SELECT COUNT(*) AS expenses_without_annual_year
-- FROM expense WHERE date IS NOT NULL AND annualReportingYear IS NULL;


-- ============================================================================
-- SECTION 16 (2026-09-07, Elazar) -- harden VAT input equipment classification.
--
-- VAT input totals split account 2410 between ordinary inputs and fixed
-- assets. Legacy NULL values could make a line disappear from both buckets.
-- Recover the source expense snapshot where possible, then make the journal
-- field non-null so every 2410 line belongs to exactly one bucket.
-- ============================================================================

UPDATE `journal_line` jl
JOIN `journal_entry` je ON je.`id` = jl.`journalEntryId`
LEFT JOIN `expense` e
  ON e.`journalEntryNumber` = je.`entryNumber`
 AND CAST(e.`businessNumber` AS BINARY) = CAST(je.`issuerBusinessNumber` AS BINARY)
 AND CAST(e.`userId` AS BINARY) = CAST(je.`firebaseId` AS BINARY)
SET jl.`isEquipment` = COALESCE(e.`isEquipmentSnapshot`, 0)
WHERE jl.`isEquipment` IS NULL
  AND jl.`accountCode` = '2410';

UPDATE `journal_line`
SET `isEquipment` = 0
WHERE `isEquipment` IS NULL;

ALTER TABLE `journal_line`
  MODIFY COLUMN `isEquipment` tinyint NOT NULL DEFAULT 0;

-- Verification: both queries must return zero.
-- SELECT COUNT(*) AS null_equipment_flags
-- FROM journal_line WHERE isEquipment IS NULL;
-- SELECT COUNT(*) AS unbucketed_vat_lines
-- FROM journal_line WHERE accountCode = '2410' AND isEquipment IS NULL;


-- ============================================================================
-- SECTION 17 (2026-09-27, Elazar) -- complimentary full billing access.
--
-- This entitlement is intentionally independent of subscription status. An
-- administrator can grant all modules without a plan or payment, while the
-- default preserves every existing subscription's standard billing behavior.
-- The two audit event values record grants and revocations.
-- ============================================================================

ALTER TABLE `subscription`
  ADD COLUMN `billing_access_mode`
    enum('STANDARD','COMPLIMENTARY_FULL') NOT NULL DEFAULT 'STANDARD'
    AFTER `status`;

ALTER TABLE `billing_event`
  MODIFY COLUMN `event_type` enum(
    'CHECKOUT_CREATED',
    'WEBHOOK_RECEIVED',
    'PAYMENT_VERIFIED',
    'PAYMENT_SUCCESS',
    'PAYMENT_FAILED',
    'SUBSCRIPTION_ACTIVATED',
    'SUBSCRIPTION_CANCELED',
    'RENEWAL_SUCCESS',
    'RENEWAL_FAILED',
    'RETRY_SCHEDULED',
    'PLAN_CHANGE_REQUESTED',
    'PLAN_CHANGED',
    'PAYMENT_METHOD_UPDATE_REQUESTED',
    'PAYMENT_METHOD_UPDATED',
    'PAYMENT_METHOD_UPDATE_FAILED',
    'COUPON_REDEEMED',
    'PROMOTION_APPLIED',
    'DISCOUNT_APPLIED',
    'RECEIPT_FAILED',
    'DUPLICATE_PAYMENT_IGNORED',
    'BILLING_EXEMPTION_GRANTED',
    'BILLING_EXEMPTION_REVOKED'
  ) NOT NULL;

-- Verification: the first query must show STANDARD as the non-null default;
-- the second must include both BILLING_EXEMPTION_* enum values.
-- SHOW COLUMNS FROM subscription LIKE 'billing_access_mode';
-- SHOW COLUMNS FROM billing_event LIKE 'event_type';


-- ============================================================================
-- SECTION 18 (2026-10-02, Elazar) -- durable pending transaction archive.
--
-- Classified transactions awaiting approval must remain visible after the
-- nightly full_transactions_cache cleanup. Persist only the source display
-- fields needed by the archive/approval fallback; accounting remains deferred
-- until the existing explicit approval flow creates an Expense and journal.
-- ============================================================================

ALTER TABLE `slim_transactions`
  ADD COLUMN `merchantNameSnapshot` varchar(255) NULL DEFAULT NULL AFTER `businessNumber`,
  ADD COLUMN `transactionDateSnapshot` date NULL DEFAULT NULL AFTER `merchantNameSnapshot`,
  ADD COLUMN `amountSnapshot` decimal(10,2) NULL DEFAULT NULL AFTER `transactionDateSnapshot`,
  ADD COLUMN `currencySnapshot` varchar(3) NULL DEFAULT NULL AFTER `amountSnapshot`,
  ADD COLUMN `ilsAmountSnapshot` decimal(12,2) NULL DEFAULT NULL AFTER `currencySnapshot`,
  ADD INDEX `IDX_slim_archive_pending`
    (`userId`, `businessNumber`, `isRecognized`, `confirmed`, `matched_document_id`);

UPDATE `slim_transactions` s
JOIN `full_transactions_cache` c
  ON c.`userId` = s.`userId`
 AND c.`externalTransactionId` = s.`externalTransactionId`
SET s.`merchantNameSnapshot` = c.`merchantName`,
    s.`transactionDateSnapshot` = c.`transactionDate`,
    s.`amountSnapshot` = c.`amount`,
    s.`currencySnapshot` = UPPER(COALESCE(c.`currency`, 'ILS')),
    s.`ilsAmountSnapshot` = c.`ilsAmount`
WHERE s.`merchantNameSnapshot` IS NULL
   OR s.`transactionDateSnapshot` IS NULL
   OR s.`amountSnapshot` IS NULL;

-- Verification: the columns/index must exist. The last query lists legacy
-- classified pending rows whose cache data was already unavailable at cutover;
-- those rows become complete on their next bank sync before approval.
-- SHOW COLUMNS FROM slim_transactions LIKE '%Snapshot';
-- SHOW INDEX FROM slim_transactions WHERE Key_name = 'IDX_slim_archive_pending';
-- SELECT id, userId, externalTransactionId
-- FROM slim_transactions
-- WHERE isRecognized = 1 AND confirmed = 0
--   AND (merchantNameSnapshot IS NULL
--     OR transactionDateSnapshot IS NULL OR amountSnapshot IS NULL);

-- SECTION 19 (2026-10-07, Elazar) -- retire the Finsite integration.
--
-- Open Banking transaction ingestion now runs exclusively through Feezback.
-- The production-copy audit found no users linked to Finsite and no rows in
-- the legacy transactions table; the remaining Finsite rows are unreferenced
-- provider metadata. Remove the retired provider table and its two obsolete
-- identifier columns. The active Feezback identifier is stored as
-- externalTransactionId in slim_transactions/full_transactions_cache.
-- ============================================================================

DROP TABLE `finsite`;

ALTER TABLE `user`
  DROP COLUMN `finsiteId`;

ALTER TABLE `transactions`
  DROP COLUMN `finsiteId`;

-- Verification: all three queries must return zero rows.
-- SELECT TABLE_NAME FROM information_schema.TABLES
-- WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'finsite';
-- SELECT COLUMN_NAME FROM information_schema.COLUMNS
-- WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user'
--   AND COLUMN_NAME = 'finsiteId';
-- SELECT COLUMN_NAME FROM information_schema.COLUMNS
-- WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transactions'
--   AND COLUMN_NAME = 'finsiteId';

-- Billing sections appended after origin/main Sections 17, 18 and 19.
-- SECTION 20 (2026-09-17, Elazar) -- durable billing obligations and attempts.
--
-- Persistence foundation only. Existing checkout/renewal/recovery/webhook
-- runtime paths are not switched by this section. billing_event remains an
-- audit trail; the three new aggregate tables become the future coordination
-- source of truth when the runtime migration is delivered separately.
--
-- MySQL UNIQUE indexes permit multiple NULL values. Nullable active/satisfied
-- and provenance pointers therefore enforce one linked effect when populated
-- while allowing unrelated rows to remain NULL.
-- ============================================================================

SET @kt032_sql = IF(
  EXISTS(
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription'
      AND COLUMN_NAME = 'billing_anchor_day'
  ),
  'SELECT 1',
  'ALTER TABLE `subscription` ADD COLUMN `billing_anchor_day` tinyint NULL DEFAULT NULL AFTER `next_billing_date`'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription' AND COLUMN_NAME = 'active_payment_method_update_attempt_id'),
  'SELECT 1',
  'ALTER TABLE `subscription` ADD COLUMN `active_payment_method_update_attempt_id` int NULL DEFAULT NULL AFTER `payment_method_id`'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment_method' AND COLUMN_NAME = 'source_update_attempt_id'),
  'SELECT 1',
  'ALTER TABLE `payment_method` ADD COLUMN `source_update_attempt_id` int NULL DEFAULT NULL AFTER `card_expiry_year`'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment_method' AND COLUMN_NAME = 'cardcom_token_delete_at'),
  'SELECT 1',
  'ALTER TABLE `payment_method` ADD COLUMN `cardcom_token_delete_at` datetime NULL DEFAULT NULL AFTER `source_update_attempt_id`'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documents' AND COLUMN_NAME = 'billing_attempt_id'),
  'SELECT 1',
  'ALTER TABLE `documents` ADD COLUMN `billing_attempt_id` int NULL DEFAULT NULL AFTER `journalEntryId`'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

CREATE TABLE IF NOT EXISTS `billing_obligation` (
  `id` int NOT NULL AUTO_INCREMENT,
  `subscription_id` int NOT NULL,
  `firebase_id_snapshot` varchar(255) NOT NULL,
  `plan_id` int NOT NULL,
  `obligation_key` varchar(191) NOT NULL,
  `kind` enum('CHECKOUT','RECURRING_PERIOD') NOT NULL,
  `status` enum('OPEN','SATISFIED','CANCELED','MANUAL_REVIEW') NOT NULL DEFAULT 'OPEN',
  `period_start` date NOT NULL,
  `period_end` date NOT NULL,
  `amount_agorot` int NOT NULL,
  `amount_before_vat_agorot` int NOT NULL,
  `vat_amount_agorot` int NOT NULL,
  `currency` char(3) NOT NULL DEFAULT 'ILS',
  `active_attempt_id` int NULL DEFAULT NULL,
  `satisfied_attempt_id` int NULL DEFAULT NULL,
  `version` int NOT NULL DEFAULT 0,
  `satisfied_at` datetime NULL DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_billing_obligation_key` (`obligation_key`),
  UNIQUE KEY `ux_billing_obligation_active_attempt` (`active_attempt_id`),
  UNIQUE KEY `ux_billing_obligation_satisfied_attempt` (`satisfied_attempt_id`),
  KEY `ix_billing_obligation_subscription_status` (`subscription_id`, `status`),
  KEY `ix_billing_obligation_status_updated` (`status`, `updated_at`),
  CONSTRAINT `ck_billing_obligation_period` CHECK (`period_end` > `period_start`),
  CONSTRAINT `ck_billing_obligation_amounts` CHECK (
    `amount_agorot` >= 0 AND `amount_before_vat_agorot` >= 0
    AND `vat_amount_agorot` >= 0
    AND `amount_before_vat_agorot` + `vat_amount_agorot` = `amount_agorot`
  ),
  CONSTRAINT `fk_billing_obligation_subscription`
    FOREIGN KEY (`subscription_id`) REFERENCES `subscription` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_billing_obligation_plan`
    FOREIGN KEY (`plan_id`) REFERENCES `subscription_plan` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `billing_attempt` (
  `id` int NOT NULL AUTO_INCREMENT,
  `obligation_id` int NOT NULL,
  `attempt_number` int NOT NULL,
  `trigger` enum('CHECKOUT','RENEWAL','RECOVERY','MANUAL_RETRY') NOT NULL,
  `charge_mode` enum('TOKEN_TRANSACTION','LOW_PROFILE_HOSTED') NOT NULL,
  `status` enum('CREATED','AWAITING_CUSTOMER','PROCESSING','UNKNOWN','CAPTURED','COMPLETED','DECLINED','CANCELED','EXPIRED','MANUAL_REVIEW') NOT NULL DEFAULT 'CREATED',
  `payment_method_id` int NULL DEFAULT NULL,
  `cardcom_external_uniq_tran_id` varchar(25) NOT NULL,
  `cardcom_low_profile_id` varchar(255) NULL DEFAULT NULL,
  `hosted_payment_url` varchar(2048) NULL DEFAULT NULL,
  `provider_terminal_ref` varchar(100) NULL DEFAULT NULL,
  `cardcom_transaction_id` varchar(128) NULL DEFAULT NULL,
  `provider_response_code` int NULL DEFAULT NULL,
  `failure_category` varchar(64) NULL DEFAULT NULL,
  `plan_id` int NOT NULL,
  `amount_agorot` int NOT NULL,
  `amount_before_vat_agorot` int NOT NULL,
  `vat_amount_agorot` int NOT NULL,
  `currency` char(3) NOT NULL DEFAULT 'ILS',
  `receipt_doc_id` int NULL DEFAULT NULL,
  `lease_owner` varchar(191) NULL DEFAULT NULL,
  `lease_expires_at` datetime NULL DEFAULT NULL,
  `state_version` int NOT NULL DEFAULT 0,
  `next_action_at` datetime NULL DEFAULT NULL,
  `unknown_since` datetime NULL DEFAULT NULL,
  `submitted_at` datetime NULL DEFAULT NULL,
  `captured_at` datetime NULL DEFAULT NULL,
  `completed_at` datetime NULL DEFAULT NULL,
  `reconciliation_attempts` int NOT NULL DEFAULT 0,
  `last_reconciled_at` datetime NULL DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_billing_attempt_number` (`obligation_id`, `attempt_number`),
  UNIQUE KEY `ux_billing_attempt_external_uniq` (`cardcom_external_uniq_tran_id`),
  UNIQUE KEY `ux_billing_attempt_low_profile` (`cardcom_low_profile_id`),
  UNIQUE KEY `ux_billing_attempt_receipt` (`receipt_doc_id`),
  KEY `ix_billing_attempt_status_action` (`status`, `next_action_at`),
  KEY `ix_billing_attempt_lease_status` (`lease_expires_at`, `status`),
  KEY `ix_billing_attempt_obligation_status` (`obligation_id`, `status`),
  CONSTRAINT `ck_billing_attempt_number` CHECK (`attempt_number` > 0),
  CONSTRAINT `ck_billing_attempt_amounts` CHECK (
    `amount_agorot` >= 0 AND `amount_before_vat_agorot` >= 0
    AND `vat_amount_agorot` >= 0
    AND `amount_before_vat_agorot` + `vat_amount_agorot` = `amount_agorot`
  ),
  CONSTRAINT `fk_billing_attempt_obligation`
    FOREIGN KEY (`obligation_id`) REFERENCES `billing_obligation` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_billing_attempt_plan`
    FOREIGN KEY (`plan_id`) REFERENCES `subscription_plan` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_billing_attempt_payment_method`
    FOREIGN KEY (`payment_method_id`) REFERENCES `payment_method` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_billing_attempt_receipt`
    FOREIGN KEY (`receipt_doc_id`) REFERENCES `documents` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Circular pointers are added only after both aggregate tables exist.
SET @kt032_sql = IF(
  EXISTS(
    SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND CONSTRAINT_NAME = 'fk_billing_obligation_active_attempt'
  ),
  'SELECT 1',
  'ALTER TABLE `billing_obligation` ADD CONSTRAINT `fk_billing_obligation_active_attempt` FOREIGN KEY (`active_attempt_id`) REFERENCES `billing_attempt` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(
    SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND CONSTRAINT_NAME = 'fk_billing_obligation_satisfied_attempt'
  ),
  'SELECT 1',
  'ALTER TABLE `billing_obligation` ADD CONSTRAINT `fk_billing_obligation_satisfied_attempt` FOREIGN KEY (`satisfied_attempt_id`) REFERENCES `billing_attempt` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

CREATE TABLE IF NOT EXISTS `payment_method_update_attempt` (
  `id` int NOT NULL AUTO_INCREMENT,
  `public_token` varchar(191) NOT NULL,
  `subscription_id` int NOT NULL,
  `firebase_id_snapshot` varchar(255) NOT NULL,
  `status` enum('CREATED','AWAITING_CUSTOMER','VERIFYING','UNKNOWN','SUCCEEDED','FAILED','SUPERSEDED','EXPIRED','MANUAL_REVIEW') NOT NULL DEFAULT 'CREATED',
  `cardcom_low_profile_id` varchar(255) NULL DEFAULT NULL,
  `return_value_version` smallint NOT NULL DEFAULT 1,
  `previous_payment_method_id` int NULL DEFAULT NULL,
  `result_payment_method_id` int NULL DEFAULT NULL,
  `provider_response_code` int NULL DEFAULT NULL,
  `failure_category` varchar(64) NULL DEFAULT NULL,
  `lease_owner` varchar(191) NULL DEFAULT NULL,
  `lease_expires_at` datetime NULL DEFAULT NULL,
  `state_version` int NOT NULL DEFAULT 0,
  `next_action_at` datetime NULL DEFAULT NULL,
  `verification_attempts` int NOT NULL DEFAULT 0,
  `token_delete_at` datetime NULL DEFAULT NULL,
  `completed_at` datetime NULL DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_payment_method_update_public_token` (`public_token`),
  UNIQUE KEY `ux_payment_method_update_low_profile` (`cardcom_low_profile_id`),
  UNIQUE KEY `ux_payment_method_update_result` (`result_payment_method_id`),
  KEY `ix_payment_method_update_subscription_status` (`subscription_id`, `status`),
  KEY `ix_payment_method_update_status_action` (`status`, `next_action_at`),
  CONSTRAINT `fk_payment_method_update_subscription`
    FOREIGN KEY (`subscription_id`) REFERENCES `subscription` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_payment_method_update_previous_method`
    FOREIGN KEY (`previous_payment_method_id`) REFERENCES `payment_method` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_payment_method_update_result_method`
    FOREIGN KEY (`result_payment_method_id`) REFERENCES `payment_method` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment_method' AND INDEX_NAME = 'ux_payment_method_source_update_attempt'),
  'SELECT 1',
  'ALTER TABLE `payment_method` ADD UNIQUE KEY `ux_payment_method_source_update_attempt` (`source_update_attempt_id`)'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documents' AND INDEX_NAME = 'ux_documents_billing_attempt'),
  'SELECT 1',
  'ALTER TABLE `documents` ADD UNIQUE KEY `ux_documents_billing_attempt` (`billing_attempt_id`)'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_subscription_active_payment_method_update'),
  'SELECT 1',
  'ALTER TABLE `subscription` ADD CONSTRAINT `fk_subscription_active_payment_method_update` FOREIGN KEY (`active_payment_method_update_attempt_id`) REFERENCES `payment_method_update_attempt` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_payment_method_source_update_attempt'),
  'SELECT 1',
  'ALTER TABLE `payment_method` ADD CONSTRAINT `fk_payment_method_source_update_attempt` FOREIGN KEY (`source_update_attempt_id`) REFERENCES `payment_method_update_attempt` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_documents_billing_attempt'),
  'SELECT 1',
  'ALTER TABLE `documents` ADD CONSTRAINT `fk_documents_billing_attempt` FOREIGN KEY (`billing_attempt_id`) REFERENCES `billing_attempt` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

-- billing_event is audit-only. These nullable links correlate old/new events
-- without making event rows the coordination mechanism.
SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_event' AND COLUMN_NAME = 'billing_obligation_id'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD COLUMN `billing_obligation_id` int NULL DEFAULT NULL AFTER `payment_method_id`'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_event' AND COLUMN_NAME = 'billing_attempt_id'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD COLUMN `billing_attempt_id` int NULL DEFAULT NULL AFTER `billing_obligation_id`'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_event' AND COLUMN_NAME = 'payment_method_update_attempt_id'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD COLUMN `payment_method_update_attempt_id` int NULL DEFAULT NULL AFTER `billing_attempt_id`'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

-- Add each audit index and FK only when absent, so this additive section can
-- be safely resumed after a partial manual cutover.
SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_event' AND INDEX_NAME = 'ix_billing_event_obligation'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD KEY `ix_billing_event_obligation` (`billing_obligation_id`, `created_at`)'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_event' AND INDEX_NAME = 'ix_billing_event_attempt'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD KEY `ix_billing_event_attempt` (`billing_attempt_id`, `created_at`)'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_event' AND INDEX_NAME = 'ix_billing_event_payment_method_update'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD KEY `ix_billing_event_payment_method_update` (`payment_method_update_attempt_id`, `created_at`)'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_billing_event_obligation'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD CONSTRAINT `fk_billing_event_obligation` FOREIGN KEY (`billing_obligation_id`) REFERENCES `billing_obligation` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_billing_event_attempt'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD CONSTRAINT `fk_billing_event_attempt` FOREIGN KEY (`billing_attempt_id`) REFERENCES `billing_attempt` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_billing_event_payment_method_update'),
  'SELECT 1',
  'ALTER TABLE `billing_event` ADD CONSTRAINT `fk_billing_event_payment_method_update` FOREIGN KEY (`payment_method_update_attempt_id`) REFERENCES `payment_method_update_attempt` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

SET @kt032_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription' AND CONSTRAINT_NAME = 'ck_subscription_billing_anchor'),
  'SELECT 1',
  'ALTER TABLE `subscription` ADD CONSTRAINT `ck_subscription_billing_anchor` CHECK (`billing_anchor_day` IS NULL OR `billing_anchor_day` BETWEEN 1 AND 31)'
);
PREPARE kt032_stmt FROM @kt032_sql;
EXECUTE kt032_stmt;
DEALLOCATE PREPARE kt032_stmt;

-- Verification: all counts must be 1, all three tables must be empty before
-- runtime migration/backfill, and no SQL in this section initiates a charge.
-- SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_obligation';
-- SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_attempt';
-- SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment_method_update_attempt';
-- SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription' AND COLUMN_NAME = 'billing_anchor_day';
-- SELECT COUNT(*) FROM billing_obligation;
-- SELECT COUNT(*) FROM billing_attempt;
-- SELECT COUNT(*) FROM payment_method_update_attempt;
-- SHOW CREATE TABLE billing_obligation;
-- SHOW CREATE TABLE billing_attempt;
-- SHOW CREATE TABLE payment_method_update_attempt;

-- SECTION 21. KT-040: one payment attempt can settle several subscription periods.
-- Code/DDL approved by Elazar on 2026-10-05. NOT approved for execution.
-- Requires Section 20, stopped billing writers, and an explicitly approved DB.
-- Retain billing_attempt.obligation_id as the primary debt for owner routing
-- and attempt numbering; this link table is the complete frozen membership.
CREATE TABLE IF NOT EXISTS `billing_attempt_obligation` (
  `attempt_id` int NOT NULL,
  `obligation_id` int NOT NULL,
  PRIMARY KEY (`attempt_id`, `obligation_id`),
  KEY `ix_billing_attempt_obligation_debt` (`obligation_id`),
  CONSTRAINT `fk_billing_attempt_obligation_attempt` FOREIGN KEY (`attempt_id`)
    REFERENCES `billing_attempt` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_billing_attempt_obligation_debt` FOREIGN KEY (`obligation_id`)
    REFERENCES `billing_obligation` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB;

INSERT INTO `billing_attempt_obligation` (`attempt_id`, `obligation_id`)
SELECT a.id, a.obligation_id FROM billing_attempt a
WHERE NOT EXISTS (SELECT 1 FROM billing_attempt_obligation l
  WHERE l.attempt_id = a.id AND l.obligation_id = a.obligation_id);

-- Add FK-supporting non-unique indexes before removing the old UNIQUE indexes.
SET @kt040_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_obligation'
    AND INDEX_NAME = 'ix_billing_obligation_active_attempt'), 'SELECT 1',
  'ALTER TABLE billing_obligation ADD INDEX ix_billing_obligation_active_attempt (active_attempt_id)');
PREPARE kt040_stmt FROM @kt040_sql;
EXECUTE kt040_stmt;
DEALLOCATE PREPARE kt040_stmt;
SET @kt040_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_obligation'
    AND INDEX_NAME = 'ix_billing_obligation_satisfied_attempt'), 'SELECT 1',
  'ALTER TABLE billing_obligation ADD INDEX ix_billing_obligation_satisfied_attempt (satisfied_attempt_id)');
PREPARE kt040_stmt FROM @kt040_sql;
EXECUTE kt040_stmt;
DEALLOCATE PREPARE kt040_stmt;
SET @kt040_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_obligation'
    AND INDEX_NAME = 'ux_billing_obligation_active_attempt'),
  'ALTER TABLE billing_obligation DROP INDEX ux_billing_obligation_active_attempt', 'SELECT 1');
PREPARE kt040_stmt FROM @kt040_sql;
EXECUTE kt040_stmt;
DEALLOCATE PREPARE kt040_stmt;
SET @kt040_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_obligation'
    AND INDEX_NAME = 'ux_billing_obligation_satisfied_attempt'),
  'ALTER TABLE billing_obligation DROP INDEX ux_billing_obligation_satisfied_attempt', 'SELECT 1');
PREPARE kt040_stmt FROM @kt040_sql;
EXECUTE kt040_stmt;
DEALLOCATE PREPARE kt040_stmt;

-- Verification: first query must return zero; do not execute old Section 20's
-- empty-table assertions on an existing runtime database.
-- SELECT COUNT(*) FROM billing_attempt a LEFT JOIN billing_attempt_obligation l
--   ON l.attempt_id=a.id AND l.obligation_id=a.obligation_id WHERE l.attempt_id IS NULL;
-- SHOW CREATE TABLE billing_attempt_obligation;
-- SHOW INDEX FROM billing_obligation;

-- 2026-10-08: referral field already defined in referral-signup/production-migration.md.
-- Additive and resumable; also restores dev schema removed by older synchronize.
SET @kt054_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' AND COLUMN_NAME='referral_code'),
  'SELECT 1',
  'ALTER TABLE `user` ADD COLUMN `referral_code` VARCHAR(32) NULL DEFAULT NULL');
PREPARE kt054_stmt FROM @kt054_sql;
EXECUTE kt054_stmt;
DEALLOCATE PREPARE kt054_stmt;
SET @kt054_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' AND INDEX_NAME='ux_user_referral_code'),
  'SELECT 1',
  'ALTER TABLE `user` ADD UNIQUE INDEX `ux_user_referral_code` (`referral_code`)');
PREPARE kt054_stmt FROM @kt054_sql;
EXECUTE kt054_stmt;
DEALLOCATE PREPARE kt054_stmt;

-- SECTION 22 (2026-10-09): preserve enum values and append required billing values.
-- Preserve existing enum values and order; append required values only if absent.
SET @billing_enum_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='subscription' AND COLUMN_NAME='status');
SET @billing_enum_missing = (SELECT GROUP_CONCAT(QUOTE(enum_value) ORDER BY enum_order SEPARATOR ',')
 FROM JSON_TABLE('["TRIAL","TRIAL_EXPIRED","ACTIVE","PAST_DUE","CANCELED"]', '$[*]' COLUMNS (
 enum_order FOR ORDINALITY, enum_value VARCHAR(100) PATH '$')) AS required_values
 WHERE LOCATE(QUOTE(enum_value), @billing_enum_type)=0);
SET @billing_enum_sql = IF(@billing_enum_missing IS NULL, 'SELECT 1',
 CONCAT('ALTER TABLE `subscription` MODIFY COLUMN `status` ',
 LEFT(@billing_enum_type, CHAR_LENGTH(@billing_enum_type)-1), ',', @billing_enum_missing, ') NOT NULL',
 CONCAT(' DEFAULT ',QUOTE('TRIAL'))));
PREPARE billing_enum_stmt FROM @billing_enum_sql;
EXECUTE billing_enum_stmt;
DEALLOCATE PREPARE billing_enum_stmt;

-- SECTION 23 (2026-10-13): unified SHAAM OAuth and uniform-file submissions.
-- Code/DDL approved by Elazar for KT-063. NOT approved for execution here.
CREATE TABLE IF NOT EXISTS `shaam_connection` (
  `id` int NOT NULL AUTO_INCREMENT,
  `business_id` int NOT NULL,
  `product` enum('INVOICE_ALLOCATION','UNIFORM_FILE') NOT NULL,
  `environment` enum('tsandbox','production') NOT NULL,
  `access_token` text NULL,
  `refresh_token` text NULL,
  `expires_at` datetime NULL,
  `scopes` text NULL,
  `status` enum('ACTIVE','REAUTH_REQUIRED','REVOKED') NOT NULL DEFAULT 'ACTIVE',
  `connected_by_firebase_id` varchar(255) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_shaam_connection_business_product_env` (`business_id`,`product`,`environment`),
  KEY `ix_shaam_connection_status_expiry` (`status`,`expires_at`),
  CONSTRAINT `fk_shaam_connection_business` FOREIGN KEY (`business_id`) REFERENCES `business` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `shaam_oauth_state` (
  `id` int NOT NULL AUTO_INCREMENT,
  `state_hash` char(64) NOT NULL,
  `business_id` int NOT NULL,
  `actor_firebase_id` varchar(255) NOT NULL,
  `product` enum('INVOICE_ALLOCATION','UNIFORM_FILE') NOT NULL,
  `environment` enum('tsandbox','production') NOT NULL,
  `expires_at` datetime NOT NULL,
  `consumed_at` datetime NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_shaam_oauth_state_hash` (`state_hash`),
  KEY `ix_shaam_oauth_state_expiry` (`expires_at`),
  CONSTRAINT `fk_shaam_oauth_state_business` FOREIGN KEY (`business_id`) REFERENCES `business` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `uniform_file_submission` (
  `id` int NOT NULL AUTO_INCREMENT,
  `business_id` int NOT NULL,
  `business_number_snapshot` varchar(20) NOT NULL,
  `actor_firebase_id` varchar(255) NOT NULL,
  `environment` enum('tsandbox','production') NOT NULL,
  `period_start` date NOT NULL, `period_end` date NOT NULL,
  `representor_company_id` varchar(20) NULL,
  `state` enum('GENERATED','AUTH_REQUIRED','LINKS_RESERVED','INI_UPLOADED','PAIR_UPLOADED','PROCESSING','APPROVED','REJECTED','RETRYABLE_FAILURE','UNKNOWN_OUTCOME') NOT NULL DEFAULT 'GENERATED',
  `ini_status` enum('UPLOADED','APPROVED','REJECTED') NULL,
  `bkm_status` enum('UPLOADED','APPROVED','REJECTED') NULL,
  `ini_sha256` char(64) NOT NULL, `bkm_sha256` char(64) NOT NULL,
  `ini_byte_length` bigint unsigned NOT NULL, `bkm_byte_length` bigint unsigned NOT NULL,
  `shaam_unique_id` varchar(255) NULL,
  `ini_file_name` varchar(255) NULL, `bkm_file_name` varchar(255) NULL,
  `ini_file_unique_id` varchar(255) NULL, `bkm_file_unique_id` varchar(255) NULL,
  `error_category` varchar(64) NULL, `error_code` varchar(128) NULL, `error_message` varchar(1000) NULL,
  `retry_count` int unsigned NOT NULL DEFAULT 0,
  `generated_at` datetime NOT NULL, `uploaded_at` datetime NULL, `last_polled_at` datetime NULL, `completed_at` datetime NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_uniform_submission_artifact` (`environment`,`business_id`,`period_start`,`period_end`,`ini_sha256`,`bkm_sha256`),
  KEY `ix_uniform_submission_business_state` (`business_id`,`state`,`created_at`),
  CONSTRAINT `fk_uniform_submission_business` FOREIGN KEY (`business_id`) REFERENCES `business` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB;

-- Historical sandbox tokens are intentionally not migrated. The old browser-
-- token flow was never production-approved; users reconnect through the new
-- server-only connection. Drop columns only after all three new tables exist.
SET @kt063_sql = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='business' AND COLUMN_NAME='shaamAccessToken'), 'ALTER TABLE `business` DROP COLUMN `shaamAccessToken`', 'SELECT 1');
PREPARE kt063_stmt FROM @kt063_sql; EXECUTE kt063_stmt; DEALLOCATE PREPARE kt063_stmt;
SET @kt063_sql = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='business' AND COLUMN_NAME='shaamAccessTokenExp'), 'ALTER TABLE `business` DROP COLUMN `shaamAccessTokenExp`', 'SELECT 1');
PREPARE kt063_stmt FROM @kt063_sql; EXECUTE kt063_stmt; DEALLOCATE PREPARE kt063_stmt;
SET @kt063_sql = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='business' AND COLUMN_NAME='shaamRefreshToken'), 'ALTER TABLE `business` DROP COLUMN `shaamRefreshToken`', 'SELECT 1');
PREPARE kt063_stmt FROM @kt063_sql; EXECUTE kt063_stmt; DEALLOCATE PREPARE kt063_stmt;

-- Verification: table counts must be 1 and legacy-column count must be 0.
-- SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('shaam_connection','shaam_oauth_state','uniform_file_submission');
-- SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='business' AND COLUMN_NAME IN ('shaamAccessToken','shaamAccessTokenExp','shaamRefreshToken');
-- Preserve existing enum values and order; append required values only if absent.
SET @billing_enum_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_event' AND COLUMN_NAME='event_type');
SET @billing_enum_missing = (SELECT GROUP_CONCAT(QUOTE(enum_value) ORDER BY enum_order SEPARATOR ',')
 FROM JSON_TABLE('["CHECKOUT_CREATED","WEBHOOK_RECEIVED","PAYMENT_VERIFIED","PAYMENT_SUCCESS","PAYMENT_FAILED","SUBSCRIPTION_ACTIVATED","SUBSCRIPTION_CANCELED","RENEWAL_SUCCESS","RENEWAL_FAILED","RETRY_SCHEDULED","PLAN_CHANGE_REQUESTED","PLAN_CHANGED","PAYMENT_METHOD_UPDATE_REQUESTED","PAYMENT_METHOD_UPDATED","PAYMENT_METHOD_UPDATE_FAILED","COUPON_REDEEMED","PROMOTION_APPLIED","DISCOUNT_APPLIED","RECEIPT_FAILED","DUPLICATE_PAYMENT_IGNORED","BILLING_EXEMPTION_GRANTED","BILLING_EXEMPTION_REVOKED"]', '$[*]' COLUMNS (
 enum_order FOR ORDINALITY, enum_value VARCHAR(100) PATH '$')) AS required_values
 WHERE LOCATE(QUOTE(enum_value), @billing_enum_type)=0);
SET @billing_enum_sql = IF(@billing_enum_missing IS NULL, 'SELECT 1',
 CONCAT('ALTER TABLE `billing_event` MODIFY COLUMN `event_type` ',
 LEFT(@billing_enum_type, CHAR_LENGTH(@billing_enum_type)-1), ',', @billing_enum_missing, ') NOT NULL',
 ''));
PREPARE billing_enum_stmt FROM @billing_enum_sql;
EXECUTE billing_enum_stmt;
DEALLOCATE PREPARE billing_enum_stmt;

-- 2026-10-13: approved document PDF redesign + identity images. Prepared only.
-- Nullable metadata preserves existing rows and does not rewrite any documents.
SET @document_image_ddl = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='business' AND COLUMN_NAME='logoPath'), 'SELECT 1', 'ALTER TABLE `business` ADD COLUMN `logoPath` VARCHAR(255) NULL DEFAULT NULL');
PREPARE document_image_stmt FROM @document_image_ddl;
EXECUTE document_image_stmt;
DEALLOCATE PREPARE document_image_stmt;
SET @document_image_ddl = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' AND COLUMN_NAME='profileImagePath'), 'SELECT 1', 'ALTER TABLE `user` ADD COLUMN `profileImagePath` VARCHAR(255) NULL DEFAULT NULL');
PREPARE document_image_stmt FROM @document_image_ddl;
EXECUTE document_image_stmt;
DEALLOCATE PREPARE document_image_stmt;
-- SECTION 24 (2026-10-14): Invoice Information v2 allocation-number width.
-- The production portal schema permits confirmation_number up to 50 chars.
-- Widen only; never truncate existing values or shrink a wider future column.
SET @kt070_allocation_length = (SELECT CHARACTER_MAXIMUM_LENGTH
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='documents' AND COLUMN_NAME='allocationNum');
SET @kt070_sql = IF(COALESCE(@kt070_allocation_length, 0) >= 50, 'SELECT 1',
  'ALTER TABLE `documents` MODIFY COLUMN `allocationNum` VARCHAR(50) NULL');
PREPARE kt070_stmt FROM @kt070_sql;
EXECUTE kt070_stmt;
DEALLOCATE PREPARE kt070_stmt;

-- Verification: must return varchar(50) or a wider varchar.
-- SELECT COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
-- WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='documents' AND COLUMN_NAME='allocationNum';

-- Feezback optional spouse identity (approved 2026-10-15). Run once before deploying this feature.
ALTER TABLE `user` ADD COLUMN `hasSpouseFeezbackIdentity` tinyint NOT NULL DEFAULT 0;


-- 2026-10-20: optional spouse identity on permanent source records.
-- Apply once with application/sync writers paused and a verified backup.
-- DEV already applied; do not rerun there. Existing rows/consents remain intact.
-- Precondition: every sync row joins source by its original userId+sourceId;
-- abort if this query returns any rows, resolve ownership before proceeding:
-- SELECT ss.id FROM user_source_sync_state ss LEFT JOIN source s
--   ON s.userId=ss.userId AND s.sourceName=ss.sourceId WHERE s.id IS NULL;
ALTER TABLE source ADD COLUMN connectionRole enum('primary','spouse') NOT NULL DEFAULT 'primary';
ALTER TABLE user_source_sync_state ADD COLUMN sourceRecordId int NULL;
ALTER TABLE full_transactions_cache ADD COLUMN sourceRecordId int NULL;
UPDATE user_source_sync_state ss JOIN source s
  ON s.userId=ss.userId AND s.sourceName=ss.sourceId SET ss.sourceRecordId=s.id;
UPDATE full_transactions_cache c JOIN source s
  ON s.userId=c.userId AND s.sourceName=c.paymentIdentifier SET c.sourceRecordId=s.id;
ALTER TABLE source ADD UNIQUE INDEX UQ_source_user_type_name_role
  (userId,sourceType,sourceName,connectionRole), DROP INDEX IDX_source_userId_sourceName;
ALTER TABLE user_source_sync_state ADD UNIQUE INDEX UQ_source_sync_user_record
  (userId,sourceRecordId), DROP INDEX UQ_source_sync_user_source;
START TRANSACTION;
UPDATE source SET connectionRole=CASE WHEN RIGHT(sourceName,7)='_spouse' THEN 'spouse' ELSE 'primary' END,
  sourceName=CASE WHEN RIGHT(sourceName,7)='_spouse' THEN LEFT(sourceName,CHAR_LENGTH(sourceName)-7) ELSE sourceName END;
UPDATE user_source_sync_state ss JOIN source s ON s.id=ss.sourceRecordId AND s.userId=ss.userId
  SET ss.sourceId=s.sourceName;
UPDATE full_transactions_cache c JOIN source s ON s.id=c.sourceRecordId AND s.userId=c.userId
  SET c.paymentIdentifier=s.sourceName;
COMMIT;
ALTER TABLE user_source_sync_state MODIFY sourceRecordId int NOT NULL,
  ADD CONSTRAINT FK_sync_source_record FOREIGN KEY (sourceRecordId) REFERENCES source(id) ON DELETE RESTRICT;
ALTER TABLE full_transactions_cache ADD CONSTRAINT FK_cache_source_record
  FOREIGN KEY (sourceRecordId) REFERENCES source(id) ON DELETE RESTRICT;
-- Verify zero broken links; opaque externalTransactionId and slim state are unchanged.

-- SECTION 25 (2026-10-21): durable SHAAM invoice-allocation attempts (KT-085).
-- Prepared only. Do not deploy the application until this table exists.
CREATE TABLE IF NOT EXISTS `shaam_invoice_allocation_attempt` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `document_id` INT NOT NULL,
  `attempt_number` INT UNSIGNED NOT NULL,
  `request_id` CHAR(36) NOT NULL,
  `actor_firebase_id` VARCHAR(255) NOT NULL,
  `effective_firebase_id` VARCHAR(255) NOT NULL,
  `environment` VARCHAR(16) NOT NULL,
  `state` VARCHAR(32) NOT NULL,
  `payload_sha256` CHAR(64) NOT NULL,
  `lease_expires_at` DATETIME NULL DEFAULT NULL,
  `provider_http_status` SMALLINT UNSIGNED NULL DEFAULT NULL,
  `failure_category` VARCHAR(64) NULL DEFAULT NULL,
  `provider_error_code` VARCHAR(128) NULL DEFAULT NULL,
  `submitted_at` DATETIME NOT NULL,
  `unknown_since` DATETIME NULL DEFAULT NULL,
  `completed_at` DATETIME NULL DEFAULT NULL,
  `resolution_action` VARCHAR(32) NULL DEFAULT NULL,
  `resolution_evidence` VARCHAR(100) NULL DEFAULT NULL,
  `resolved_by_firebase_id` VARCHAR(255) NULL DEFAULT NULL,
  `resolved_at` DATETIME NULL DEFAULT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_shaam_allocation_attempt_number` (`document_id`, `attempt_number`),
  UNIQUE KEY `ux_shaam_allocation_request_id` (`request_id`),
  KEY `ix_shaam_allocation_document_state` (`document_id`, `state`, `created_at`),
  KEY `ix_shaam_allocation_state_created` (`state`, `created_at`),
  CONSTRAINT `fk_shaam_allocation_attempt_document`
    FOREIGN KEY (`document_id`) REFERENCES `documents` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB;

-- Verification: must return 1 before deploying KT-085.
-- SELECT COUNT(*) FROM information_schema.TABLES
-- WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shaam_invoice_allocation_attempt';

-- 2026-10-21 Admin refunds: approved/applied in keepintax-dev ONLY.
-- NOT APPROVED FOR PRODUCTION. This cumulative record is not an instruction to
-- run the full cutover. The idempotent dev runner is backend/scripts/migrate-admin-refunds.js.
-- Existing amounts remain positive on attempts; only REFUND_SUCCESS history is negative.
-- MySQL 8.0.37 disallows CHECK on cascading FK columns. Equivalent BEFORE triggers
-- enforce operation and refund-event invariants without changing FK actions.
-- This block describes the delta from the pre-refund schema; do not rerun on an
-- already prepared schema. The dev runner checks each object and preserves enum values.
/* DEV-ONLY DDL RECORD (intentionally non-executable in the cumulative production script)
ALTER TABLE billing_attempt
  ADD COLUMN operation enum('CHARGE','REFUND') NOT NULL DEFAULT 'CHARGE',
  ADD COLUMN source_payment_event_id int NULL,
  ADD COLUMN request_id varchar(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  ADD COLUMN requested_by_firebase_id varchar(255) NULL,
  ADD COLUMN refund_reason varchar(500) NULL,
  ADD COLUMN refund_provider_transaction_id varchar(128) GENERATED ALWAYS AS
    (CASE WHEN operation = 'REFUND' THEN cardcom_transaction_id ELSE NULL END) STORED,
  MODIFY COLUMN obligation_id int NULL,
  MODIFY COLUMN plan_id int NULL,
  MODIFY COLUMN `trigger` enum('CHECKOUT','RENEWAL','RECOVERY','MANUAL_RETRY','REFUND') NOT NULL,
  MODIFY COLUMN charge_mode enum('TOKEN_TRANSACTION','LOW_PROFILE_HOSTED','TRANSACTION_REFUND') NOT NULL,
  ADD UNIQUE KEY ux_billing_attempt_request (request_id),
  ADD KEY ix_billing_attempt_refund_source (source_payment_event_id,operation,status),
  ADD KEY ix_billing_attempt_operation_action (operation,status,next_action_at),
  ADD UNIQUE KEY ux_billing_attempt_refund_provider (provider_terminal_ref,refund_provider_transaction_id),
  ADD CONSTRAINT fk_billing_attempt_refund_source FOREIGN KEY (source_payment_event_id)
    REFERENCES billing_event(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE billing_event MODIFY COLUMN event_type enum(
  'CHECKOUT_CREATED','WEBHOOK_RECEIVED','PAYMENT_VERIFIED','PAYMENT_SUCCESS','PAYMENT_FAILED',
  'SUBSCRIPTION_ACTIVATED','SUBSCRIPTION_CANCELED','RENEWAL_SUCCESS','RENEWAL_FAILED',
  'RETRY_SCHEDULED','PLAN_CHANGE_REQUESTED','PLAN_CHANGED','PAYMENT_METHOD_UPDATE_REQUESTED',
  'PAYMENT_METHOD_UPDATED','PAYMENT_METHOD_UPDATE_FAILED','COUPON_REDEEMED','PROMOTION_APPLIED',
  'DISCOUNT_APPLIED','RECEIPT_FAILED','DUPLICATE_PAYMENT_IGNORED','BILLING_EXEMPTION_GRANTED',
  'BILLING_EXEMPTION_REVOKED','REFUND_REQUESTED','REFUND_SUCCESS','REFUND_FAILED','REFUND_RESOLUTION') NOT NULL;
ALTER TABLE billing_event
  ADD COLUMN refund_success_attempt_id int GENERATED ALWAYS AS
    (CASE WHEN event_type = 'REFUND_SUCCESS' THEN billing_attempt_id ELSE NULL END) VIRTUAL,
  ADD UNIQUE KEY ux_billing_event_refund_success (refund_success_attempt_id);
DELIMITER $$
CREATE TRIGGER ck_billing_attempt_operation_insert BEFORE INSERT ON billing_attempt FOR EACH ROW
BEGIN
  IF COALESCE((
    (NEW.operation = 'CHARGE' AND NEW.obligation_id IS NOT NULL AND NEW.plan_id IS NOT NULL
      AND NEW.source_payment_event_id IS NULL AND NEW.`trigger` <> 'REFUND' AND NEW.charge_mode <> 'TRANSACTION_REFUND')
    OR (NEW.operation = 'REFUND' AND NEW.obligation_id IS NULL AND NEW.source_payment_event_id IS NOT NULL
      AND NEW.request_id IS NOT NULL AND NEW.requested_by_firebase_id IS NOT NULL
      AND NEW.refund_reason IS NOT NULL AND CHAR_LENGTH(TRIM(NEW.refund_reason)) > 0
      AND NEW.provider_terminal_ref IS NOT NULL AND NEW.amount_agorot > 0
      AND NEW.`trigger` = 'REFUND' AND NEW.charge_mode = 'TRANSACTION_REFUND')
  ),0) = 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ck_billing_attempt_operation'; END IF;
END$$
CREATE TRIGGER ck_billing_attempt_operation_update BEFORE UPDATE ON billing_attempt FOR EACH ROW
BEGIN
  IF COALESCE((
    (NEW.operation = 'CHARGE' AND NEW.obligation_id IS NOT NULL AND NEW.plan_id IS NOT NULL
      AND NEW.source_payment_event_id IS NULL AND NEW.`trigger` <> 'REFUND' AND NEW.charge_mode <> 'TRANSACTION_REFUND')
    OR (NEW.operation = 'REFUND' AND NEW.obligation_id IS NULL AND NEW.source_payment_event_id IS NOT NULL
      AND NEW.request_id IS NOT NULL AND NEW.requested_by_firebase_id IS NOT NULL
      AND NEW.refund_reason IS NOT NULL AND CHAR_LENGTH(TRIM(NEW.refund_reason)) > 0
      AND NEW.provider_terminal_ref IS NOT NULL AND NEW.amount_agorot > 0
      AND NEW.`trigger` = 'REFUND' AND NEW.charge_mode = 'TRANSACTION_REFUND')
  ),0) = 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ck_billing_attempt_operation'; END IF;
END$$
CREATE TRIGGER ck_billing_event_refund_success_insert BEFORE INSERT ON billing_event FOR EACH ROW
BEGIN
  IF COALESCE((NEW.event_type <> 'REFUND_SUCCESS' OR (
    NEW.billing_attempt_id IS NOT NULL AND NEW.amount_agorot IS NOT NULL AND NEW.amount_agorot < 0
    AND NEW.amount_before_vat_agorot IS NOT NULL AND NEW.amount_before_vat_agorot <= 0
    AND NEW.vat_amount_agorot IS NOT NULL AND NEW.vat_amount_agorot <= 0
    AND NEW.amount_before_vat_agorot + NEW.vat_amount_agorot = NEW.amount_agorot)),0) = 0
    THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ck_billing_event_refund_success'; END IF;
END$$
CREATE TRIGGER ck_billing_event_refund_success_update BEFORE UPDATE ON billing_event FOR EACH ROW
BEGIN
  IF COALESCE((NEW.event_type <> 'REFUND_SUCCESS' OR (
    NEW.billing_attempt_id IS NOT NULL AND NEW.amount_agorot IS NOT NULL AND NEW.amount_agorot < 0
    AND NEW.amount_before_vat_agorot IS NOT NULL AND NEW.amount_before_vat_agorot <= 0
    AND NEW.vat_amount_agorot IS NOT NULL AND NEW.vat_amount_agorot <= 0
    AND NEW.amount_before_vat_agorot + NEW.vat_amount_agorot = NEW.amount_agorot)),0) = 0
    THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ck_billing_event_refund_success'; END IF;
END$$
DELIMITER ;
*/

-- 2026-10-22 Admin refunds production release preparation (REVIEW ONLY).
-- Owner requested SQL/runbook for approval, NOT execution, merge or deployment.
-- The approved dev-only delta above is unchanged. Do not execute the cumulative
-- cutover to release refunds. Standalone one-shot package preserves existing
-- enum values/order and includes approval/baseline guards plus four triggers:
-- backend/scripts/migrations/2026-10-22_admin_refunds_preflight.sql (read only)
-- backend/scripts/migrations/2026-10-22_admin_refunds_apply.sql (pending approval)
-- backend/scripts/migrations/2026-10-22_admin_refunds_verify.sql (read only)
-- Operator order, paused writers/backup, configuration and rollback limits:
-- docs/features/admin-refunds-release.md
-- No production access or DDL execution was performed during this preparation.
-- KT-091: explicit business proprietor (2026-10-22)
SET @kt091_add_proprietor_role = IF(
  EXISTS(
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'business' AND COLUMN_NAME = 'proprietorRole'
  ),
  'SELECT 1',
  'ALTER TABLE `business` ADD COLUMN `proprietorRole` ENUM(''PRIMARY'',''SPOUSE'') NOT NULL DEFAULT ''PRIMARY'' AFTER `firebaseId`'
);
PREPARE kt091_stmt FROM @kt091_add_proprietor_role;
EXECUTE kt091_stmt;
DEALLOCATE PREPARE kt091_stmt;

UPDATE `business` b
INNER JOIN `user` u ON u.`firebaseId` = b.`firebaseId`
SET b.`proprietorRole` = 'SPOUSE'
WHERE u.`isCompany` = 0
  AND u.`spouseId` IS NOT NULL
  AND u.`spouseId` <> ''
  AND b.`businessNumber` = u.`spouseId`
  AND (u.`id` IS NULL OR b.`businessNumber` <> u.`id`);

UPDATE `business` b
INNER JOIN `user` u ON u.`firebaseId` = b.`firebaseId`
SET b.`proprietorRole` = 'PRIMARY'
WHERE u.`isCompany` = 1;

SELECT b.`id`, b.`firebaseId`, b.`businessNumber`, b.`proprietorRole`
FROM `business` b
LEFT JOIN `user` u ON u.`firebaseId` = b.`firebaseId`
WHERE u.`firebaseId` IS NULL
   OR (b.`proprietorRole` = 'SPOUSE' AND (u.`isCompany` = 1 OR u.`spouseId` IS NULL OR u.`spouseId` = ''));


-- Feezback sync reliability (2026-11-01)
-- Prepared only. NOT executed by the application or by this task.
-- Apply this additive section before deploying the matching backend.
-- Take the normal schema backup first. Do not rerun the entire historical cutover.sql.
-- Preflight: must return zero rows; stop for investigation otherwise.
SELECT `status`, COUNT(*) AS rows_count FROM `user_source_sync_state`
WHERE `status` NOT IN ('not_synced', 'success', 'failed', 'skipped_direct') GROUP BY `status`;

ALTER TABLE `user_source_sync_state`
  MODIFY COLUMN `status` varchar(32) NOT NULL DEFAULT 'not_synced';

SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
  AND TABLE_NAME='source' AND COLUMN_NAME='metadataVerifiedAt')=0,
  'ALTER TABLE `source` ADD COLUMN `metadataVerifiedAt` datetime(3) NULL', 'SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;

SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
  AND TABLE_NAME='user_source_sync_state' AND COLUMN_NAME='consentVerifiedAt')=0,
  'ALTER TABLE `user_source_sync_state` ADD COLUMN `consentVerifiedAt` datetime(3) NULL', 'SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;

SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
  AND TABLE_NAME='user_sync_state' AND COLUMN_NAME='permissionsSnapshot')=0,
  'ALTER TABLE `user_sync_state` ADD COLUMN `permissionsSnapshot` json NULL', 'SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;

SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
  AND TABLE_NAME='feezback_webhook_events' AND COLUMN_NAME='processing_started_at')=0,
  'ALTER TABLE `feezback_webhook_events` ADD COLUMN `processing_started_at` datetime(3) NULL', 'SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;

-- Verification: inspect type/default/nullability against the matching entities.
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND
 ((TABLE_NAME='source' AND COLUMN_NAME='metadataVerifiedAt')
 OR (TABLE_NAME='user_source_sync_state' AND COLUMN_NAME IN ('status','consentVerifiedAt'))
 OR (TABLE_NAME='user_sync_state' AND COLUMN_NAME='permissionsSnapshot')
 OR (TABLE_NAME='feezback_webhook_events' AND COLUMN_NAME='processing_started_at'));
-- Rollback: revert code first; leave the wider status type and nullable columns in place.
-- Narrowing back to the old enum would reject skipped_direct and is not a safe rollback.


-- Feezback remove duplicate permission storage (2026-11-01)
-- Upgrade for the approved dev database; back up the old column before execution.
-- No permission list or source mapping is stored in the two operational fields.
-- Keep existing flow timestamps precise enough to distinguish attempts within one second.
ALTER TABLE `user_sync_state`
  MODIFY COLUMN `lastSourcesRefreshAt` timestamp(3) NULL DEFAULT NULL,
  MODIFY COLUMN `lastConsentInitiatedAt` timestamp(3) NULL DEFAULT NULL;

SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
  AND TABLE_NAME='user_sync_state' AND COLUMN_NAME='lastSourcesRefreshAttemptAt')=0,
  'ALTER TABLE `user_sync_state` ADD COLUMN `lastSourcesRefreshAttemptAt` datetime(3) NULL', 'SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;

SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
  AND TABLE_NAME='user_sync_state' AND COLUMN_NAME='sourcesRefreshFailureReason')=0,
  'ALTER TABLE `user_sync_state` ADD COLUMN `sourcesRefreshFailureReason` varchar(255) NULL', 'SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;

SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
  AND TABLE_NAME='user_sync_state' AND COLUMN_NAME='permissionsSnapshot')>0,
  'ALTER TABLE `user_sync_state` DROP COLUMN `permissionsSnapshot`', 'SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;

SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user_sync_state'
AND COLUMN_NAME IN ('lastSourcesRefreshAt','lastConsentInitiatedAt','lastSourcesRefreshAttemptAt','sourcesRefreshFailureReason','permissionsSnapshot');

-- Feezback current-pull membership (2026-11-01)
-- Apply only to an explicitly approved database before starting the matching backend.
-- Nullable operational run identifiers. No financial data or permission-list copy.
SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
 AND TABLE_NAME='user_sync_state' AND COLUMN_NAME='fullRunId')=0,
 'ALTER TABLE `user_sync_state` ADD COLUMN `fullRunId` varchar(36) NULL','SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;
SET @ob_ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
 AND TABLE_NAME='user_source_sync_state' AND COLUMN_NAME='resultRunId')=0,
 'ALTER TABLE `user_source_sync_state` ADD COLUMN `resultRunId` varchar(36) NULL','SELECT 1');
PREPARE ob_stmt FROM @ob_ddl; EXECUTE ob_stmt; DEALLOCATE PREPARE ob_stmt;
SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='user_sync_state' AND COLUMN_NAME='fullRunId')
 OR (TABLE_NAME='user_source_sync_state' AND COLUMN_NAME='resultRunId'));


-- 2026-11-04 Direct-card cashflow (manual, opt-in)
-- Direct-card cashflow preference. MANUAL application before starting this version.
-- No deletion of transactions, expenses, rules, documents or journal entries.
-- MySQL: run in the selected application database. Rerunnable.
DELIMITER $$
DROP PROCEDURE IF EXISTS kt_direct_card_cashflow$$
CREATE PROCEDURE kt_direct_card_cashflow()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' AND COLUMN_NAME='excludeDirectCardBankTransactionsFromCashflow') THEN
    ALTER TABLE `user` ADD COLUMN excludeDirectCardBankTransactionsFromCashflow tinyint NOT NULL DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' AND COLUMN_NAME='directCardNoticeDismissed') THEN
    ALTER TABLE `user` ADD COLUMN directCardNoticeDismissed tinyint NOT NULL DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='sub_category' AND COLUMN_NAME='systemKey') THEN
    ALTER TABLE sub_category ADD COLUMN systemKey varchar(64) NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='sub_category' AND INDEX_NAME='UQ_sub_category_system_key') THEN
    ALTER TABLE sub_category ADD UNIQUE INDEX UQ_sub_category_system_key (systemKey);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='full_transactions_cache' AND COLUMN_NAME='sub_category_id') THEN
    ALTER TABLE full_transactions_cache ADD COLUMN sub_category_id int NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='slim_transactions' AND COLUMN_NAME='sourceRecordId') THEN
    ALTER TABLE slim_transactions ADD COLUMN sourceRecordId int NULL;
  END IF;

  -- Do not silently repurpose an existing accounting/private classification.
  IF EXISTS (
    SELECT 1 FROM sub_category s INNER JOIN category c ON c.id=s.categoryId
    WHERE s.chartOwnerKey='SYSTEM' AND c.chartOwnerKey='SYSTEM'
      AND c.name='בנק, אשראי ותנועות' AND s.name='כרטיס דיירקט'
      AND (s.systemKey IS NULL OR s.systemKey<>'DIRECT_CARD_BANK_PAYMENT')
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Existing system Direct label needs manual catalog review';
  END IF;

  INSERT INTO category (name, type, ownerType, chartOwnerKey, visibilityScope, isDefault, isActive)
  SELECT 'בנק, אשראי ותנועות', 'EXPENSE', 'SYSTEM', 'SYSTEM', 'SYSTEM_DEFAULT', 1, 1
  WHERE NOT EXISTS (SELECT 1 FROM category WHERE chartOwnerKey='SYSTEM' AND name='בנק, אשראי ותנועות' AND type='EXPENSE');

  INSERT INTO sub_category
    (categoryId, name, systemKey, isPrivate, accountId, necessity, ownerType, chartOwnerKey, visibilityScope, approvalStatus, isDefault, isActive)
  SELECT c.id, 'כרטיס דיירקט', 'DIRECT_CARD_BANK_PAYMENT', 1, NULL, 'IMPORTANT', 'SYSTEM', 'SYSTEM', 'SYSTEM_DEFAULT', 'APPROVED', 1, 1
  FROM category c
  WHERE c.chartOwnerKey='SYSTEM' AND c.name='בנק, אשראי ותנועות' AND c.type='EXPENSE'
    AND NOT EXISTS (SELECT 1 FROM sub_category WHERE systemKey='DIRECT_CARD_BANK_PAYMENT');

  -- Preserve the stable sub-category ID when upgrading an already-applied version.
  UPDATE sub_category s INNER JOIN category c
    ON c.chartOwnerKey='SYSTEM' AND c.name='בנק, אשראי ותנועות' AND c.type='EXPENSE'
  SET s.categoryId=c.id
  WHERE s.systemKey='DIRECT_CARD_BANK_PAYMENT' AND s.chartOwnerKey='SYSTEM';

  -- Copy only existing stable classification IDs/provenance; never guess by merchant name.
  UPDATE full_transactions_cache c INNER JOIN slim_transactions s
    ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
  SET c.sub_category_id=s.sub_category_id;
  UPDATE slim_transactions s INNER JOIN full_transactions_cache c
    ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
  SET s.sourceRecordId=c.sourceRecordId
  WHERE s.sourceRecordId IS NULL;

  -- Linked legacy Direct cards must participate in the next normal retry.
  UPDATE user_source_sync_state
  SET status='not_synced', transactionCount=0, error=NULL
  WHERE type='card' AND status='skipped_direct';
END$$
CALL kt_direct_card_cashflow()$$
DROP PROCEDURE kt_direct_card_cashflow$$
DELIMITER ;

SELECT id, categoryId, name, systemKey, isPrivate, accountId, isActive
FROM sub_category WHERE systemKey='DIRECT_CARD_BANK_PAYMENT';
SELECT COUNT(*) AS opted_in_users FROM `user`
WHERE excludeDirectCardBankTransactionsFromCashflow=1;


-- KT-105 billing payer identity and provider diagnostics (2026-11-09)
-- Additive and rerunnable. No charges, status transitions or data backfill.
CREATE TABLE IF NOT EXISTS `billing_payer_profile` (
  `id` int NOT NULL AUTO_INCREMENT,
  `subscription_id` int NOT NULL,
  `full_name` varchar(255) NULL,
  `identity_number` varchar(32) NULL,
  `email` varchar(255) NULL,
  `phone` varchar(32) NULL,
  `business_number` varchar(32) NULL,
  `version` int NOT NULL DEFAULT 1,
  `verified_at` datetime NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ux_billing_payer_profile_subscription` (`subscription_id`),
  CONSTRAINT `fk_billing_payer_profile_subscription`
    FOREIGN KEY (`subscription_id`) REFERENCES `subscription` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB;

SET @kt105_sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_attempt'
    AND COLUMN_NAME='provider_description')=0,
  'ALTER TABLE billing_attempt ADD COLUMN provider_description varchar(500) NULL AFTER provider_response_code',
  'SELECT 1');
PREPARE kt105_stmt FROM @kt105_sql; EXECUTE kt105_stmt; DEALLOCATE PREPARE kt105_stmt;

SET @kt105_sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_attempt'
    AND COLUMN_NAME='payer_profile_version')=0,
  'ALTER TABLE billing_attempt ADD COLUMN payer_profile_version int NULL AFTER provider_description',
  'SELECT 1');
PREPARE kt105_stmt FROM @kt105_sql; EXECUTE kt105_stmt; DEALLOCATE PREPARE kt105_stmt;

SET @kt105_sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_attempt'
    AND COLUMN_NAME='payer_profile_snapshot')=0,
  'ALTER TABLE billing_attempt ADD COLUMN payer_profile_snapshot json NULL AFTER payer_profile_version',
  'SELECT 1');
PREPARE kt105_stmt FROM @kt105_sql; EXECUTE kt105_stmt; DEALLOCATE PREPARE kt105_stmt;

SET @kt105_sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_attempt'
    AND COLUMN_NAME='hosted_payment_url')=0,
  'ALTER TABLE billing_attempt ADD COLUMN hosted_payment_url varchar(2048) NULL AFTER cardcom_low_profile_id',
  'SELECT 1');
PREPARE kt105_stmt FROM @kt105_sql; EXECUTE kt105_stmt; DEALLOCATE PREPARE kt105_stmt;

SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE() AND
 ((TABLE_NAME='billing_payer_profile' AND COLUMN_NAME IN
   ('subscription_id','full_name','identity_number','email','phone','business_number','version','verified_at'))
  OR (TABLE_NAME='billing_attempt' AND COLUMN_NAME IN
   ('provider_description','payer_profile_version','payer_profile_snapshot','hosted_payment_url')))
ORDER BY TABLE_NAME,COLUMN_NAME;

-- KT-105 explicit one-off admin charge enum values (additive, rerunnable).
SET @kt105_enum_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_obligation' AND COLUMN_NAME='kind');
SET @kt105_enum_sql = IF(LOCATE(QUOTE('MANUAL_ONE_OFF'), @kt105_enum_type)>0, 'SELECT 1',
 CONCAT('ALTER TABLE billing_obligation MODIFY COLUMN kind ',
 LEFT(@kt105_enum_type, CHAR_LENGTH(@kt105_enum_type)-1), ',''MANUAL_ONE_OFF'') NOT NULL'));
PREPARE kt105_enum_stmt FROM @kt105_enum_sql; EXECUTE kt105_enum_stmt; DEALLOCATE PREPARE kt105_enum_stmt;
SET @kt105_enum_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_event' AND COLUMN_NAME='event_type');
SET @kt105_enum_sql = IF(LOCATE(QUOTE('OVERDUE_DEBT_CREATED'), @kt105_enum_type)>0, 'SELECT 1',
 CONCAT('ALTER TABLE billing_event MODIFY COLUMN event_type ',
 LEFT(@kt105_enum_type, CHAR_LENGTH(@kt105_enum_type)-1), ',''OVERDUE_DEBT_CREATED'') NOT NULL'));
PREPARE kt105_enum_stmt FROM @kt105_enum_sql; EXECUTE kt105_enum_stmt; DEALLOCATE PREPARE kt105_enum_stmt;
SET @kt105_enum_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_attempt' AND COLUMN_NAME='trigger');
SET @kt105_enum_sql = IF(LOCATE(QUOTE('MANUAL_ONE_OFF'), @kt105_enum_type)>0, 'SELECT 1',
 CONCAT('ALTER TABLE billing_attempt MODIFY COLUMN `trigger` ',
 LEFT(@kt105_enum_type, CHAR_LENGTH(@kt105_enum_type)-1), ',''MANUAL_ONE_OFF'') NOT NULL'));
PREPARE kt105_enum_stmt FROM @kt105_enum_sql; EXECUTE kt105_enum_stmt; DEALLOCATE PREPARE kt105_enum_stmt;
SET @kt105_enum_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='billing_event' AND COLUMN_NAME='event_type');
SET @kt105_enum_sql = IF(LOCATE(QUOTE('MANUAL_CHARGE_REQUESTED'), @kt105_enum_type)>0, 'SELECT 1',
 CONCAT('ALTER TABLE billing_event MODIFY COLUMN event_type ',
 LEFT(@kt105_enum_type, CHAR_LENGTH(@kt105_enum_type)-1), ',''MANUAL_CHARGE_REQUESTED'') NOT NULL'));
PREPARE kt105_enum_stmt FROM @kt105_enum_sql; EXECUTE kt105_enum_stmt; DEALLOCATE PREPARE kt105_enum_stmt;
-- 2026-11-05: Admin subscription price policies
-- Apply only this new section once after its standalone preflight and backup.
-- Do not run the complete historical cutover file. Use this section OR the standalone apply, never both.
-- Run manually on the explicitly selected, backed-up database before starting this version.
-- Additive only: existing users default to LIVE; legacy discounts and stored debts are untouched.
ALTER TABLE subscription
  ADD COLUMN price_policy VARCHAR(10) NOT NULL DEFAULT 'LIVE',
  ADD COLUMN frozen_plan_id INT NULL DEFAULT NULL,
  ADD COLUMN frozen_monthly_price_agorot INT NULL DEFAULT NULL,
  ADD COLUMN custom_monthly_price_agorot INT NULL DEFAULT NULL,
  ADD COLUMN custom_price_start_date DATE NULL DEFAULT NULL,
  ADD COLUMN custom_price_end_date DATE NULL DEFAULT NULL,
  ADD CONSTRAINT ck_subscription_price_policy CHECK (price_policy IN ('LIVE', 'FROZEN')),
  ADD CONSTRAINT ck_subscription_frozen_price CHECK (frozen_monthly_price_agorot IS NULL OR frozen_monthly_price_agorot BETWEEN 0 AND 100000000),
  ADD CONSTRAINT ck_subscription_custom_price CHECK (custom_monthly_price_agorot IS NULL OR custom_monthly_price_agorot BETWEEN 0 AND 100000000),
  ADD CONSTRAINT ck_subscription_custom_window CHECK (custom_price_start_date IS NULL OR custom_price_end_date IS NULL OR custom_price_start_date <= custom_price_end_date);

-- Composio managed Gmail: applied to DEV only with explicit approval on 2026-11-17.
-- PROD has not been modified. Preserve legacy columns; no data deletion.
-- For DEV reruns use backend/scripts/apply-composio-dev-schema.cjs; raw ALTER statements are not idempotent.
ALTER TABLE user_integrations
  ADD COLUMN connection_backend VARCHAR(32) NULL,
  ADD COLUMN connected_account_id VARCHAR(255) NULL,
  ADD COLUMN connection_verified_at DATETIME NULL,
  ADD COLUMN remote_disconnect_pending TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN retired_connected_account_ids JSON NULL,
  ADD UNIQUE INDEX ux_user_integrations_connected_account (connected_account_id);

ALTER TABLE oauth_states
  ADD COLUMN connected_account_id VARCHAR(255) NULL,
  ADD COLUMN target_integration_id INT NULL;

-- Protected PDF lifecycle: PREPARED ONLY, separate execution approval required (2026-11-19).
-- Prepared only. DO NOT apply without explicit DEV schema approval.
-- No ALTER of existing columns: sidecar tables keep disabled application paths compatible.
CREATE TABLE protected_documents (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 firebase_id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 business_number VARCHAR(255) NOT NULL,
 content_hash CHAR(64) NOT NULL,
 original_import_id INT NULL,
 original_drive_id VARCHAR(255) NULL,
 filename VARCHAR(512) NOT NULL,
 source VARCHAR(32) NOT NULL,
 metadata_json JSON NOT NULL,
 integration_id INT NULL,
 status VARCHAR(32) NOT NULL DEFAULT 'IMPORTING',
 current_operation_id CHAR(36) NULL,
 version INT NOT NULL DEFAULT 0,
 lease_token CHAR(36) NULL,
 lease_expires_at DATETIME(3) NULL,
 recovery_attempts INT NOT NULL DEFAULT 0,
 recovery_next_at DATETIME(3) NULL,
 error_code VARCHAR(64) NULL,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY ux_protected_owner_content(firebase_id,business_number,content_hash),
 UNIQUE KEY ux_protected_original_import(original_import_id),
 KEY ix_protected_business(firebase_id,business_number,status),
 KEY ix_protected_integration(firebase_id,integration_id,status),
 CONSTRAINT fk_protected_original_import FOREIGN KEY(original_import_id) REFERENCES imported_documents(id)
) ENGINE=InnoDB;
CREATE TABLE document_replacement_operations (
 id CHAR(36) NOT NULL PRIMARY KEY,
 protected_id INT NOT NULL,
 firebase_id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 business_number VARCHAR(255) NOT NULL,
 actor_id VARCHAR(255) NOT NULL,
 idempotency_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 content_hash CHAR(64) NOT NULL,
 filename VARCHAR(512) NOT NULL,
 size INT NOT NULL,
 candidate_drive_id VARCHAR(255) NULL,
 replacement_import_id INT NULL,
 status VARCHAR(32) NOT NULL DEFAULT 'RESERVED',
 processing_status VARCHAR(32) NOT NULL DEFAULT 'NOT_STARTED',
 expected_version INT NOT NULL,
 lease_token CHAR(36) NULL,
 lease_expires_at DATETIME(3) NULL,
 attempts INT NOT NULL DEFAULT 0,
 next_attempt_at DATETIME(3) NULL,
 error_code VARCHAR(64) NULL,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY ux_replacement_request(protected_id,idempotency_key),
 UNIQUE KEY ux_replacement_import(replacement_import_id),
 KEY ix_replacement_outbox(status,next_attempt_at,lease_expires_at),
 KEY ix_replacement_processing(status,processing_status,updated_at),
 CONSTRAINT fk_replacement_protected FOREIGN KEY(protected_id) REFERENCES protected_documents(id),
 CONSTRAINT fk_replacement_import FOREIGN KEY(replacement_import_id) REFERENCES imported_documents(id)
) ENGINE=InnoDB;
CREATE TABLE protected_pdf_import_runs (
 id CHAR(36) NOT NULL PRIMARY KEY,
 integration_id INT NOT NULL,
 firebase_id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 summary_json JSON NOT NULL,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 KEY ix_protected_run_owner(firebase_id,integration_id,created_at)
) ENGINE=InnoDB;


-- Gmail durable intake: PREPARED ONLY; separate schema approval required.
-- PREPARED ONLY. Requires separate approval before applying to any database.
CREATE TABLE email_import_runs (
 id CHAR(36) PRIMARY KEY, firebase_id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 business_number VARCHAR(255) NOT NULL, integration_id INT NOT NULL, sync_type VARCHAR(16) NOT NULL,
 query_text TEXT NOT NULL, from_date DATE NULL, to_date DATE NULL,
 scan_state VARCHAR(24) NOT NULL DEFAULT 'READY', pull_state VARCHAR(24) NOT NULL DEFAULT 'RUNNING',
 processing_state VARCHAR(24) NOT NULL DEFAULT 'WAITING', page_token TEXT NULL, page_history_json JSON NULL, scan_generation INT NOT NULL DEFAULT 0,
 lease_token CHAR(36) NULL, lease_expires_at DATETIME(3) NULL, next_attempt_at DATETIME(3) NULL,
 attempts INT NOT NULL DEFAULT 0, error_code VARCHAR(64) NULL, summary_json JSON NULL,
 started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), pull_finished_at DATETIME(3) NULL,
 processing_finished_at DATETIME(3) NULL, integration_finalized_at DATETIME(3) NULL, updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 KEY ix_email_runs_owner(firebase_id,integration_id), KEY ix_email_runs_due(pull_state,next_attempt_at,lease_expires_at)
) ENGINE=InnoDB;
CREATE TABLE email_import_items (
 id CHAR(36) PRIMARY KEY, run_id CHAR(36) NOT NULL, message_id VARCHAR(128) NOT NULL,
 part_path VARCHAR(160) NOT NULL, state VARCHAR(24) NOT NULL DEFAULT 'DISCOVERED', filename VARCHAR(512) NULL,
 mime_type VARCHAR(128) NULL, source_metadata_json JSON NULL, imported_document_id INT NULL, error_code VARCHAR(64) NULL,
 attempts INT NOT NULL DEFAULT 0, next_attempt_at DATETIME(3) NULL,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY ux_email_item(run_id,message_id,part_path), KEY ix_email_items_work(run_id,state,next_attempt_at),
 CONSTRAINT fk_email_item_run FOREIGN KEY(run_id) REFERENCES email_import_runs(id),
 CONSTRAINT fk_email_item_import FOREIGN KEY(imported_document_id) REFERENCES imported_documents(id)
) ENGINE=InnoDB;
ALTER TABLE imported_documents
 MODIFY drive_file_id VARCHAR(255) NULL, MODIFY drive_file_name VARCHAR(512) NULL, MODIFY drive_folder_id VARCHAR(255) NULL,
 ADD email_work_state VARCHAR(32) NOT NULL DEFAULT 'LEGACY', ADD email_decision VARCHAR(24) NULL,
 ADD email_policy_version VARCHAR(32) NULL, ADD email_decided_at DATETIME(3) NULL, ADD email_run_id CHAR(36) NULL,
 ADD email_lease_token CHAR(36) NULL, ADD email_lease_expires_at DATETIME(3) NULL,
 ADD email_next_at DATETIME(3) NULL, ADD email_attempts INT NOT NULL DEFAULT 0,
 ADD email_ai_attempt_id CHAR(36) NULL, ADD email_ai_state VARCHAR(24) NOT NULL DEFAULT 'NOT_SENT',
 ADD email_result_json JSON NULL, ADD email_claim_id INT NULL, ADD email_error_code VARCHAR(64) NULL,
 ADD email_upload_tag CHAR(36) NULL, ADD email_deleted_at DATETIME(3) NULL,
 ADD KEY ix_email_import_work(email_work_state,email_next_at,email_lease_expires_at);
-- extracted_document.document_type is VARCHAR(32) in the checked-in entity.
-- Verify the actual target column before applying; if ENUM, prepare a separate
-- explicit extension preserving every existing value. No automatic backfill/job.

-- Shared document AI queue (prepared only; separate authorization required)
-- PREPARED ONLY. Requires separate schema authorization. No backfill or existing-work migration.
CREATE TABLE IF NOT EXISTS document_processing_jobs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  identity_key CHAR(64) NOT NULL,
  owner VARCHAR(255) NOT NULL, business VARCHAR(255) NOT NULL, actor VARCHAR(255) NOT NULL,
  purpose VARCHAR(32) NOT NULL, source VARCHAR(32) NOT NULL, state VARCHAR(32) NOT NULL,
  content_hash CHAR(64) NOT NULL, filename VARCHAR(512) NOT NULL, mime_type VARCHAR(255) NOT NULL, size BIGINT NOT NULL,
  drive_file_id VARCHAR(255) NULL, drive_folder_id VARCHAR(255) NULL,
  provider VARCHAR(32) NOT NULL, model VARCHAR(100) NOT NULL, policy_version VARCHAR(100) NOT NULL, capacity_key VARCHAR(120) NOT NULL,
  interactive TINYINT NOT NULL DEFAULT 0, context_json JSON NULL, result_json JSON NULL, completion_json JSON NULL,
  claim_id INT NULL, attempt_id CHAR(36) NULL, lease_token CHAR(36) NULL, lease_expires_at DATETIME(3) NULL,
  attempts INT NOT NULL DEFAULT 0, completion_attempts INT NOT NULL DEFAULT 0, reserved_input BIGINT NOT NULL DEFAULT 0, reserved_output BIGINT NOT NULL DEFAULT 0,
  usage_json JSON NULL, timings_json JSON NULL, error_code VARCHAR(100) NULL,
  cleanup_state VARCHAR(16) NOT NULL DEFAULT 'PENDING', cleanup_attempts INT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  started_at DATETIME(3) NULL, ai_started_at DATETIME(3) NULL, finished_at DATETIME(3) NULL, next_at DATETIME(3) NULL, expires_at DATETIME(3) NULL,
  UNIQUE KEY ux_document_job_sequence (sequence), UNIQUE KEY ux_document_job_identity (identity_key),
  KEY ix_document_job_dispatch (capacity_key,state,next_at,sequence),
  KEY ix_document_job_tenant (owner,business,state,interactive,sequence), KEY ix_document_job_lease (state,lease_expires_at),
  KEY ix_document_job_cleanup (purpose,expires_at,cleanup_state)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS document_ai_capacity (
  capacity_key VARCHAR(120) NOT NULL PRIMARY KEY, state_json JSON NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

-- 2026-11-19: Automatic classification. Standalone guarded activation: backend/scripts/auto-classification-schema.cjs.
-- Do not execute this historic cumulative file to activate the feature.
-- Apply only after onboarding schema, first to an explicitly authorized isolated development DB.
-- Do not run the historic cumulative cutover script. No schema is applied on boot.
CREATE TABLE IF NOT EXISTS agent_auto_preferences (
 owner_uid varchar(128) PRIMARY KEY, enabled boolean NOT NULL DEFAULT false,
 version int NOT NULL DEFAULT 0, consent_version int NOT NULL DEFAULT 1,
 changed_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 scan_cursor bigint NOT NULL DEFAULT 0, next_scan_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 last_error varchar(100) NULL, notice_seen boolean NOT NULL DEFAULT false,
 INDEX idx_auto_due(enabled,next_scan_at)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS agent_auto_items (
 id varchar(36) PRIMARY KEY, owner_uid varchar(128) NOT NULL,
 external_id varchar(255) NOT NULL, business_number varchar(100) NOT NULL,
 state varchar(20) NOT NULL DEFAULT 'pending', attempts int NOT NULL DEFAULT 0,
 reason text NULL, question text NULL, answer text NULL, display_json json NOT NULL,
 rule_id int NULL, category varchar(255) NULL, sub_category varchar(255) NULL,
 retry_at datetime(3) NULL, read_at datetime(3) NULL,
 created_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 updated_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_auto_owner_tx(owner_uid,external_id),
 INDEX idx_auto_unread(owner_uid,read_at,state), INDEX idx_auto_inbox(owner_uid,updated_at,id), INDEX idx_auto_state(owner_uid,state,retry_at)
) ENGINE=InnoDB;
-- Explicit columns: NULL means historical source is unknown; never infer USER.
ALTER TABLE classified_transactions ADD COLUMN createdBySource varchar(10) NULL,
 ADD COLUMN updatedBySource varchar(10) NULL;
ALTER TABLE slim_transactions ADD COLUMN classificationSource varchar(10) NULL;

ALTER TABLE full_transactions_cache ADD COLUMN classificationSource varchar(10) NULL;


-- 2026-11-23: Outlook email message ID capacity (DEV application approved and verified).
-- Standalone source: docs/features/outlook-email.sql. No PROD application authorized.
-- Outlook message IDs: prepared and applied to DEV only on 2026-11-23.
-- Elazar explicitly approved keepintax-dev application; PROD is NOT authorized.
-- DEV application verified with the guarded helper; repeat only after live preflight.
-- Requires the existing durable intake schema; do not run the cumulative cutover file.
-- Preflight: verify message_id contains only ASCII, every value fits 512 characters,
-- and the table uses an InnoDB row format supporting a 3072-byte index key.
-- Preserve ux_email_item(run_id,message_id,part_path) without prefix truncation.
-- Conservative key payload: 36*4 + 512*1 + 160*4 = 1296 bytes (<3072).
-- ASCII binary collation preserves opaque case-sensitive Gmail/Outlook identities.
ALTER TABLE email_import_items
  MODIFY COLUMN message_id VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL;

-- 2026-11-24: email worker routing, prepared for DEV and production.
-- Only keepintax-dev execution authorized. No production execution performed.
-- Standalone reviewed source: docs/features/email-worker-scope.sql.
-- Nullable/no backfill. Deploy/configure all shared DEV workers before activation.
ALTER TABLE email_import_runs
  ADD COLUMN worker_scope VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  ADD INDEX ix_email_runs_scope_due (worker_scope,pull_state,next_attempt_at,started_at),
  ALGORITHM=INPLACE, LOCK=NONE;
-- Gmail business routing, 2026-11-22. Explicit preparation approval only.
-- Do not execute without separate database-change authorization. Apply once.
-- Same statements as backend/scripts/migrations/2026-11-22_gmail-business-routing.sql;
-- choose one execution path, never run both.
ALTER TABLE user_integrations ADD COLUMN email_routing_json JSON NULL;
ALTER TABLE imported_documents ADD COLUMN email_routing_json JSON NULL;
ALTER TABLE extracted_document ADD COLUMN email_routing_json JSON NULL;

-- Gmail pre-connect business selection, 2026-11-23. Development application
-- authorized; production execution still requires separate authorization.
-- Same as backend/scripts/migrations/2026-11-23_gmail-connect-business.sql: run once.
ALTER TABLE oauth_states ADD COLUMN business_number VARCHAR(32) NULL;

-- Document bank transfer details (2026-11-24)
-- Optional, document-owned bank transfer instructions (no payment/accounting effects).
-- Apply before deploying/booting this version; nullable preserves legacy documents.
-- Idempotent on MySQL versions without ADD COLUMN IF NOT EXISTS.
SET @transfer_details_ddl = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documents' AND COLUMN_NAME = 'transfer_details') = 0,
  'ALTER TABLE `documents` ADD COLUMN `transfer_details` JSON NULL',
  'SELECT 1');
PREPARE transfer_details_stmt FROM @transfer_details_ddl;
EXECUTE transfer_details_stmt;
DEALLOCATE PREPARE transfer_details_stmt;
-- Feezback lifecycle: opt-in; no production application authorized.
-- Apply explicitly before enabling FEEZBACK_LIFECYCLE_ENABLED. No existing table/data is changed.
CREATE TABLE IF NOT EXISTS feezback_lifecycle (
  firebase_id varchar(255) NOT NULL,
  evidence json NULL,
  entitlement_key varchar(500) NULL,
  next_check_at datetime NOT NULL,
  generation int NOT NULL DEFAULT 0,
  lease_token varchar(36) NULL,
  lease_until datetime NULL,
  attempts int NOT NULL DEFAULT 0,
  disconnect_requested tinyint NOT NULL DEFAULT 0,
  last_action varchar(40) NULL,
  last_error varchar(80) NULL,
  requested_by varchar(255) NULL,
  requested_at datetime NULL,
  PRIMARY KEY (firebase_id),
  KEY ix_feezback_lifecycle_due (next_check_at)
) ENGINE=InnoDB;

-- 2026-11-25: document drafts (additive, manual application)
-- Document drafts: apply manually before running the document-drafts release.
-- No data/numbering/journal changes. Existing OAuth DRAFT rows remain handled by the legacy flow.
CREATE TABLE IF NOT EXISTS document_draft (
  id INT NOT NULL AUTO_INCREMENT,
  ownerFirebaseId VARCHAR(128) NOT NULL,
  businessNumber VARCHAR(50) NOT NULL,
  docType ENUM('GENERAL','RECEIPT','TAX_INVOICE','TAX_INVOICE_RECEIPT','TRANSACTION_INVOICE','CREDIT_INVOICE','PRICE_QUOTE','WORK_ORDER','JOURNAL_ENTRY') NOT NULL,
  payload JSON NOT NULL,
  editorState JSON NULL,
  schemaVersion INT NOT NULL DEFAULT 1,
  version INT NOT NULL DEFAULT 1,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  source VARCHAR(16) NOT NULL DEFAULT 'USER',
  createdBy VARCHAR(128) NOT NULL,
  updatedBy VARCHAR(128) NOT NULL,
  documentId INT NULL,
  createdAt DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updatedAt DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  INDEX ix_document_draft_owner_business_status_updated (ownerFirebaseId, businessNumber, status, updatedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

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

-- Same as backend/scripts/migrations/2026-11-25_document-email-outbox.sql; choose one path.
-- Document recipient email outbox, 2026-11-25.
-- Explicitly approved for preparation ONLY. Do not execute without separate approval.
-- Apply once before enabling DOCUMENT_EMAIL_QUEUE_ENABLED=true.
-- No entity registration: TypeORM synchronize cannot create/change this table.
CREATE TABLE IF NOT EXISTS document_email_outbox (
  id int NOT NULL AUTO_INCREMENT,
  document_id int NOT NULL,
  payload json NOT NULL,
  state varchar(16) NOT NULL DEFAULT 'PENDING',
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at datetime(3) NOT NULL,
  lease_token varchar(36) NULL,
  lease_until datetime(3) NULL,
  last_error varchar(64) NULL,
  created_at datetime(3) NOT NULL,
  updated_at datetime(3) NOT NULL,
  sent_at datetime(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_document_email_document (document_id),
  UNIQUE KEY uq_document_email_lease (lease_token),
  KEY ix_document_email_due (state, next_attempt_at),
  KEY ix_document_email_lease_expiry (state, lease_until)
) ENGINE=InnoDB;

-- Legacy transactions retirement. Run only this block after deploying the
-- release that removes the Excel import, income lookup, and reset dependency.
-- Before dropping, export the legacy table if it has rows that must be kept
-- and verify that no foreign key in the target schema references it.
DROP TABLE IF EXISTS `transactions`;

-- Legacy subcategory retirement. Apply this block separately. In production,
-- wait for the Phase 7 rollback window and a release without the old entities.
-- Verify dependencies and take a backup of any rows to retain before running.
DROP TABLE IF EXISTS `default_sub_category`, `user_sub_category`;

-- Additive schema for the simple expense-review physical evidence declaration.
-- Apply once before running the updated application. No existing evidence is inferred.
ALTER TABLE slim_transactions ADD COLUMN hasPhysicalDocument tinyint NOT NULL DEFAULT 0;
ALTER TABLE expense ADD COLUMN hasPhysicalDocumentSnapshot tinyint NOT NULL DEFAULT 0;


-- Bank transaction rejection and cache-only financial data (2026-11-27)
-- Supersedes the earlier pending-archive snapshot columns.
-- Apply with the matching code release. Do not execute historic cutover.sql.
-- Existing expense/document financial data and slim classification are retained.
-- No inference of past rejection from isRecognized (which describes catalog law).
ALTER TABLE slim_transactions ADD COLUMN isRejected tinyint NOT NULL DEFAULT 0;
ALTER TABLE slim_transactions DROP COLUMN merchantNameSnapshot;
ALTER TABLE slim_transactions DROP COLUMN transactionDateSnapshot;
ALTER TABLE slim_transactions DROP COLUMN amountSnapshot;
ALTER TABLE slim_transactions DROP COLUMN currencySnapshot;
ALTER TABLE slim_transactions DROP COLUMN ilsAmountSnapshot;

-- Review routing: keep deferred/annual payments out of review across sync.
-- Dev first; production applies this explicitly after deployment coordination.
-- No financial data is added to slim_transactions.
ALTER TABLE slim_transactions ADD COLUMN reviewDisposition varchar(16) NULL DEFAULT NULL;
ALTER TABLE slim_transactions ADD COLUMN reviewDispositionDocumentId int NULL DEFAULT NULL;

-- Mixed-VAT inbound expenses. Null preserves unknown/legacy values; no historical rewrite.
ALTER TABLE extracted_document ADD COLUMN vatTaxableBase decimal(12,2) NULL DEFAULT NULL;
ALTER TABLE extracted_document ADD COLUMN vatExemptAmount decimal(12,2) NULL DEFAULT NULL;
ALTER TABLE expense ADD COLUMN documentVatAmount decimal(12,2) NULL DEFAULT NULL;
ALTER TABLE expense ADD COLUMN vatTaxableBase decimal(12,2) NULL DEFAULT NULL;
ALTER TABLE expense ADD COLUMN vatExemptAmount decimal(12,2) NULL DEFAULT NULL;

-- Standalone source: docs/features/recognized-suppliers-catalog.sql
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

-- 2026-12-01: approved profile summaries, independent of canonical fact versions.
-- Canonical memory: approved summaries are documents, not profile mutations.
CREATE TABLE IF NOT EXISTS agent_onboarding_summaries (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  owner_uid VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  business_number VARCHAR(100) COLLATE utf8mb4_bin NOT NULL,
  person_version INT UNSIGNED NOT NULL,
  business_version INT UNSIGNED NOT NULL,
  summary MEDIUMTEXT NOT NULL,
  approved_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY ix_onboarding_summary_owner (owner_uid,business_number,approved_at,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Idempotently retain all existing user-approved summaries, including stale ones.
INSERT IGNORE INTO agent_onboarding_summaries (id,owner_uid,business_number,person_version,business_version,summary,approved_at)
SELECT s.id,c.owner_uid,c.business_number,p.base_person_version,s.version,s.story,c.created_at
FROM agent_onboarding_story_versions s
JOIN agent_onboarding_changes c ON c.id=s.change_id
JOIN agent_onboarding_proposals p ON p.id=c.proposal_id AND p.owner_uid=c.owner_uid AND p.business_number=c.business_number
JOIN agent_onboarding_profiles profile ON profile.id=s.profile_id AND profile.owner_uid=c.owner_uid AND profile.scope_key=c.business_number
WHERE c.source_text='[onboarding-summary]' AND p.applied_at IS NOT NULL;

-- 2026-11-30: VAT-inclusive custom subscription price.
-- Apply this section once before starting the updated backend.
-- Existing prices retain their pre-VAT basis.
ALTER TABLE subscription
  ADD COLUMN custom_monthly_price_including_vat_agorot INT NULL DEFAULT NULL,
  ADD CONSTRAINT ck_subscription_custom_gross_price CHECK (
    custom_monthly_price_including_vat_agorot IS NULL OR
    (custom_monthly_price_including_vat_agorot BETWEEN 0 AND 100000000 AND custom_monthly_price_agorot IS NULL)
  );

-- Chat document/customer tool replay ledger (2026-11-26).
-- Apply manually before enabling the chat document tools. No automatic migration.
CREATE TABLE IF NOT EXISTS agent_document_operation (
 id varchar(64) NOT NULL PRIMARY KEY,
 result json NOT NULL
) ENGINE=InnoDB;

-- 2026-12-08: remove obsolete hosted-checkout URL persistence.
-- Explicit operator action only; no application startup migration.
-- Back up billing_attempt first. Stop old backend versions before DROP;
-- the new backend supports both schemas and never selects this column.
-- Do not replay the entire cumulative cutover on an existing deployment.
-- LowProfile IDs, payment attempts and transaction evidence are retained.
SET @hosted_url_cleanup_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'billing_attempt'
      AND COLUMN_NAME = 'hosted_payment_url'
  ),
  'ALTER TABLE billing_attempt DROP COLUMN hosted_payment_url',
  'SELECT ''hosted_payment_url already absent'' AS cleanup_result'
);
PREPARE hosted_url_cleanup_statement FROM @hosted_url_cleanup_sql;
EXECUTE hosted_url_cleanup_statement;
DEALLOCATE PREPARE hosted_url_cleanup_statement;
-- Expected: 0.
SELECT COUNT(*) AS obsolete_hosted_url_columns
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'billing_attempt'
  AND COLUMN_NAME = 'hosted_payment_url';

-- 2026-12-08: explicit plan catalog, required BEFORE starting the new backend.
-- Existing rows default to PUBLIC. Assign REFERRAL explicitly through admin;
-- no data backfill or change to existing paid prices is performed here.
SET @billing_catalog_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription'
      AND COLUMN_NAME = 'billing_catalog'
  ),
  'SELECT ''billing_catalog already present'' AS catalog_result',
  'ALTER TABLE subscription ADD COLUMN billing_catalog ENUM(''PUBLIC'', ''REFERRAL'') NOT NULL DEFAULT ''PUBLIC'''
);
PREPARE billing_catalog_statement FROM @billing_catalog_sql;
EXECUTE billing_catalog_statement;
DEALLOCATE PREPARE billing_catalog_statement;
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription'
  AND COLUMN_NAME = 'billing_catalog';

-- One-time private decision and its bank-cache projection. Existing rows keep catalog treatment.

SET @private_override_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'slim_transactions'
      AND COLUMN_NAME = 'privateOverride'
  ),
  'SELECT ''slim_transactions.privateOverride already present''',
  'ALTER TABLE slim_transactions ADD COLUMN privateOverride BOOLEAN NOT NULL DEFAULT FALSE'
);
PREPARE private_override_statement FROM @private_override_sql;
EXECUTE private_override_statement;
DEALLOCATE PREPARE private_override_statement;

SET @private_override_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'full_transactions_cache'
      AND COLUMN_NAME = 'privateOverride'
  ),
  'SELECT ''full_transactions_cache.privateOverride already present''',
  'ALTER TABLE full_transactions_cache ADD COLUMN privateOverride BOOLEAN NOT NULL DEFAULT FALSE'
);
PREPARE private_override_statement FROM @private_override_sql;
EXECUTE private_override_statement;
DEALLOCATE PREPARE private_override_statement;

-- Classification audit journal (install before releasing the audited backend).
CREATE TABLE IF NOT EXISTS agent_auto_audit_events (
  id bigint unsigned NOT NULL AUTO_INCREMENT,
  owner_uid varchar(128) NOT NULL,
  run_id char(36) NOT NULL,
  business_number varchar(32) NULL,
  event varchar(32) NOT NULL,
  transaction_id bigint unsigned NULL,
  outcome varchar(24) NULL,
  sub_category_id bigint unsigned NULL,
  elapsed_ms bigint unsigned NULL,
  created_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY agent_auto_audit_owner_time (owner_uid, created_at, id),
  KEY agent_auto_audit_run (run_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Persist the successful bank pull date range for its exact run.
ALTER TABLE user_sync_state
  ADD COLUMN fullCoverageRunId varchar(36) NULL,
  ADD COLUMN fullCoverageFrom date NULL,
  ADD COLUMN fullCoverageTo date NULL;

-- Persist the final decision and model explanation on each classification outcome.
ALTER TABLE agent_auto_audit_events
  ADD COLUMN decision_json json NULL;

-- HOME BETA BEGIN
CREATE TABLE IF NOT EXISTS home_beta_management (
  owner_uid VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  business_id INT NOT NULL,
  management ENUM('undecided','self','external','represented') NOT NULL DEFAULT 'undecided',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_uid, business_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS home_beta_estimate_rule (
  owner_uid VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  business_id INT NOT NULL,
  period_key CHAR(7) NOT NULL,
  target CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  vat_percent DECIMAL(5,2) NULL,
  tax_percent DECIMAL(5,2) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_uid, business_id, period_key, target)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS home_beta_item_override (
  owner_uid VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  business_number VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  item_type ENUM('transaction','document') NOT NULL,
  item_id INT NOT NULL,
  category_name VARCHAR(255) CHARACTER SET utf8mb4 NOT NULL,
  sub_name VARCHAR(255) CHARACTER SET utf8mb4 NOT NULL,
  vat_percent DECIMAL(5,2) NULL,
  tax_percent DECIMAL(5,2) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_uid, business_number, item_type, item_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS home_beta_delivery (
  owner_uid VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  business_id INT NOT NULL,
  period_key CHAR(7) NOT NULL,
  snapshot_hash CHAR(64) NOT NULL,
  confirmed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_uid, business_id, period_key)
) ENGINE=InnoDB;
-- HOME BETA END

-- FEEZBACK FIRST CONNECTION BEGIN
-- Run before deploying the backend. Historical evidence is restricted to
-- verified enrollment, a successful valid/available event or a retained verified consent.
-- Never derive this date from signup, a transaction or a consent-link request.
CREATE TABLE IF NOT EXISTS feezback_first_connection (
  firebase_id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  connected_on DATE NOT NULL
) ENGINE=InnoDB;

SET @fb_saved_zone = @@session.time_zone;
SET SESSION time_zone = '+00:00';
INSERT INTO feezback_first_connection (firebase_id, connected_on)
SELECT u.firebaseId, DATE(CONVERT_TZ(MIN(e.first_at), '+00:00', 'Asia/Jerusalem'))
FROM `user` u
JOIN (
  SELECT REGEXP_REPLACE(SUBSTRING_INDEX(JSON_UNQUOTE(JSON_EXTRACT(payload_json, '$.payload.user')), '@', 1),
                        '_sub(_spouse)?$', '', 1, 0, 'c') AS owner_id, received_at AS first_at
  FROM feezback_webhook_events
  WHERE processed_at IS NOT NULL AND processing_error IS NULL
    AND (event_type = 'UserDataIsAvailable' OR
         (event_type = 'ConsentStatusChanged' AND LOWER(JSON_UNQUOTE(JSON_EXTRACT(payload_json, '$.payload.currentStatus'))) = 'valid'))
    AND REGEXP_LIKE(SUBSTRING_INDEX(JSON_UNQUOTE(JSON_EXTRACT(payload_json, '$.payload.user')), '@', 1), '_sub(_spouse)?$', 'c')
  UNION ALL
  SELECT firebase_id, created_at FROM billing_event
  WHERE JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.policy')) = 'OPEN_BANKING_TRIAL_V1'
    AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.command')) = 'READY'
  UNION ALL
  SELECT userId, consentVerifiedAt FROM user_source_sync_state
  WHERE NULLIF(TRIM(consentId), '') IS NOT NULL AND consentVerifiedAt IS NOT NULL
) e ON BINARY e.owner_id = BINARY u.firebaseId
GROUP BY u.firebaseId
ON DUPLICATE KEY UPDATE connected_on = feezback_first_connection.connected_on;
SET SESSION time_zone = @fb_saved_zone;
-- FEEZBACK FIRST CONNECTION END

-- 2026-12-10: Optional staged email diagnostics: three additive tables.
-- Reviewed DEV-only precheck/addition/postcheck: docs/features/email-staged-pipeline.schema.sql.
-- Prepared only; do not apply to production through this historical cutover.
-- A separately reviewed target-specific production addition is required before enabling EMAIL_PIPELINE_ENABLED there.

-- Home beta: preserve explicit private treatment on merchant rules. Existing rules stay unchanged.
SET @private_rule_sql = IF(
  EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'classified_transactions' AND COLUMN_NAME = 'privateOverride'),
  'SELECT ''classified_transactions.privateOverride already present''',
  'ALTER TABLE classified_transactions ADD COLUMN privateOverride BOOLEAN NOT NULL DEFAULT FALSE'
);
PREPARE private_rule_statement FROM @private_rule_sql;
EXECUTE private_rule_statement;
DEALLOCATE PREPARE private_rule_statement;

-- Preserve the purchase amount reported separately by Feezback.
SET @original_amount_clause = IF(
  EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'full_transactions_cache' AND COLUMN_NAME = 'originalAmount'),
  NULL, 'ADD COLUMN originalAmount DECIMAL(12,2) NULL'
);
SET @original_currency_clause = IF(
  EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'full_transactions_cache' AND COLUMN_NAME = 'originalCurrency'),
  NULL, 'ADD COLUMN originalCurrency VARCHAR(3) NULL'
);
SET @original_amount_alter = CONCAT_WS(', ', @original_amount_clause, @original_currency_clause);
SET @original_amount_sql = IF(
  @original_amount_alter = '', 'SELECT ''Feezback original amount columns already present''',
  CONCAT('ALTER TABLE full_transactions_cache ', @original_amount_alter)
);
PREPARE original_amount_statement FROM @original_amount_sql;
EXECUTE original_amount_statement;
DEALLOCATE PREPARE original_amount_statement;

-- Owner-scoped activity. No amounts, banking identifiers or document contents.
CREATE TABLE IF NOT EXISTS automation_seen (
  fingerprint BINARY(32) PRIMARY KEY,
  first_seen DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS automation_activity (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_uid VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  business_number VARCHAR(32) NOT NULL,
  kind ENUM('import','classify','match') NOT NULL,
  total INT UNSIGNED NOT NULL,
  completed INT UNSIGNED NOT NULL DEFAULT 0,
  state ENUM('running','done','failed') NOT NULL,
  changed DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY owner_recent (owner_uid, changed),
  KEY expiry (changed)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2026-12-25: versioned open-banking terms acceptance (PREPARED ONLY).
-- Prepared locally only. Apply ONLY to a separately approved target before deploying
-- the backend requiring terms acceptance. Do not execute the whole historical cutover.
-- No customer/bank data, backfill, existing-table mutation or runtime schema creation.
CREATE TABLE IF NOT EXISTS open_banking_terms_acceptance (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_uid VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  document_version VARCHAR(64) NOT NULL,
  connection_role VARCHAR(16) NOT NULL,
  accepted_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_banking_terms_owner_time (owner_uid, accepted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Before release, an authorized operator must verify the exact table definition
-- (IF NOT EXISTS does not repair a mismatched existing table), access rights,
-- and successful persistence on the separately authorized target.

-- 2026-12-25: approved shorter generic acceptance table name.
-- Run this standalone ONLY if the old table exists and the new table is absent.
-- Fresh installation uses docs/features/open-banking-terms.sql directly.
-- Do not rerun the historical cutover merely for this rename.
RENAME TABLE open_banking_terms_acceptance TO terms_acceptance;

-- Onboarding classification range. Apply once before deploying the backend.
ALTER TABLE user_sync_state ADD COLUMN onboardingPull JSON NULL;

-- First explicit owner classification start. Existing owners default to false.
ALTER TABLE agent_auto_preferences ADD COLUMN classification_started BOOLEAN NOT NULL DEFAULT FALSE;

-- Apply before deploying the Feezback source lifecycle change.
ALTER TABLE source ADD COLUMN providerDeletedAt DATETIME(3) NULL;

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

-- Shared invoice evidence for subsequent card installments
-- Non-financial membership survives cache rotation. No historical writes.
CREATE TABLE IF NOT EXISTS card_installment_members (
  owner_uid VARBINARY(255) NOT NULL,
  external_id VARBINARY(255) NOT NULL,
  series BINARY(32) NOT NULL,
  position_no INT UNSIGNED NOT NULL,
  PRIMARY KEY(owner_uid, external_id),
  KEY installment_lookup(owner_uid, series, position_no)
) ENGINE=InnoDB;

-- Pair-specific decisions. Live suggestions are computed from current open rows.
CREATE TABLE IF NOT EXISTS evidence_decisions (
  owner_uid VARBINARY(255) NOT NULL,
  business_number VARBINARY(128) NOT NULL,
  transaction_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  decision ENUM('accept','dismiss','auto') NOT NULL,
  reason VARCHAR(512) CHARACTER SET utf8mb4 NOT NULL,
  decided_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY(owner_uid, business_number, transaction_id, document_id),
  KEY evidence_document(owner_uid, document_id, decision)
) ENGINE=InnoDB;

-- Append only. No retrospective reconstruction of earlier links or user intent.
CREATE TABLE IF NOT EXISTS evidence_link_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_uid VARBINARY(255) NOT NULL,
  business_number VARBINARY(128) NOT NULL,
  transaction_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  action ENUM('auto','manual','unlink','undo') NOT NULL,
  reason VARCHAR(512) CHARACTER SET utf8mb4 NULL,
  note VARCHAR(1000) CHARACTER SET utf8mb4 NULL,
  score INT NULL,
  previous_link VARCHAR(32) CHARACTER SET ascii NULL,
  undo_hash BINARY(32) NULL,
  supplier_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  merchant_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY(id),
  KEY link_tx(owner_uid,transaction_id,id),
  KEY link_doc(owner_uid,document_id,id),
  KEY link_pair(owner_uid,transaction_id,document_id,id),
  KEY link_feedback(owner_uid,action,id)
) ENGINE=InnoDB;

-- Append a value at the end to preserve every existing enum ordinal.
ALTER TABLE evidence_link_events
  MODIFY COLUMN action ENUM('auto','manual','unlink','undo','dismiss') NOT NULL,
  ALGORITHM=INPLACE, LOCK=NONE;

-- evidence-delta: durable opaque change keys, independent of daily cache eviction.
CREATE TABLE IF NOT EXISTS evidence_input_versions (
  owner_index INT NOT NULL,
  input_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY(owner_index,input_key),
  FOREIGN KEY (owner_index) REFERENCES `user`(`index`) ON DELETE CASCADE
) ENGINE=InnoDB;

-- KT-137. Apply once before deploying. Existing attempts keep NULL correction fields.
ALTER TABLE shaam_invoice_allocation_attempt
  ADD COLUMN corrected_attempt_id INT NULL,
  ADD COLUMN previous_recipient_id VARCHAR(255) NULL,
  ADD COLUMN previous_recipient_name VARCHAR(255) NULL,
  ADD COLUMN portal_rejection_confirmed TINYINT(1) NULL,
  ADD UNIQUE KEY ux_shaam_corrected_attempt (corrected_attempt_id),
  ADD CONSTRAINT fk_shaam_corrected_attempt FOREIGN KEY (corrected_attempt_id)
    REFERENCES shaam_invoice_allocation_attempt(id) ON DELETE RESTRICT;
