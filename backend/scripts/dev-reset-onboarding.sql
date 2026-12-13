-- DEV ONLY. Stops on accounting/document history: this is not an invoice/journal purge.
-- Stop ALL backends/workers using keepintax-dev, export a backup, and revoke the
-- user's provider permissions before execution. Run the preview CALL first.
-- No Firebase account, login, subscription, payment method or business identity is deleted.
USE `keepintax-dev`;
DELIMITER $$
DROP PROCEDURE IF EXISTS dev_reset_onboarding_timing_v1$$
CREATE PROCEDURE dev_reset_onboarding_timing_v1(
 IN p_uid VARCHAR(128), IN p_execute BOOLEAN,
 IN p_confirmation VARCHAR(255), IN p_backup_confirmed BOOLEAN,
 IN p_feezback_revoked BOOLEAN
)
SQL SECURITY INVOKER
main: BEGIN
 DECLARE v_lock INT DEFAULT 0;
 DECLARE v_user_index INT DEFAULT NULL;
 DECLARE v_protected BIGINT DEFAULT 0;
 DECLARE EXIT HANDLER FOR SQLEXCEPTION
 BEGIN
   ROLLBACK;
   IF v_lock=1 THEN DO RELEASE_LOCK('keepintax:auto-classification:v1'); END IF;
   RESIGNAL;
 END;
 IF DATABASE()<>'keepintax-dev' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='DEV_DATABASE_REQUIRED'; END IF;
 IF p_uid IS NULL OR LENGTH(TRIM(p_uid))<10 OR p_uid='REPLACE_WITH_FIREBASE_UID' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='EXACT_FIREBASE_UID_REQUIRED'; END IF;
 SELECT `index` INTO v_user_index FROM `user` WHERE firebaseId=p_uid;
 IF v_user_index IS NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='OWNER_NOT_FOUND'; END IF;

 -- A missing/different physical table or column fails closed, before any DELETE.
 SELECT
   (SELECT COUNT(*) FROM expense WHERE userId=p_uid) +
   (SELECT COUNT(*) FROM documents d JOIN business b ON b.businessNumber=d.issuerBusinessNumber WHERE b.firebaseId=p_uid) +
   (SELECT COUNT(*) FROM journal_entry j JOIN business b ON b.businessNumber=j.issuerBusinessNumber WHERE b.firebaseId=p_uid)
 INTO v_protected;
 SELECT p_uid AS firebase_uid, DATABASE() AS database_name,
   (SELECT COUNT(*) FROM full_transactions_cache WHERE userId=p_uid) AS cached_transactions,
   (SELECT COUNT(*) FROM slim_transactions WHERE userId=p_uid) AS classified_transactions,
   (SELECT COUNT(*) FROM source WHERE userId=p_uid) AS payment_sources,
   (SELECT COUNT(*) FROM bill WHERE userId=p_uid) AS management_accounts,
   (SELECT COUNT(*) FROM agent_onboarding_profiles WHERE owner_uid=p_uid) AS profile_records,
   (SELECT COUNT(*) FROM user_integrations WHERE firebase_id=p_uid) AS mail_integrations_retained,
   (SELECT COUNT(*) FROM extracted_document WHERE user_id=v_user_index) AS imported_documents_retained,
   v_protected AS protected_accounting_or_issued_documents;
 IF COALESCE(p_execute,0)<>1 THEN LEAVE main; END IF;
 IF NOT (p_confirmation <=> CONCAT('RESET DEV ONBOARDING ',p_uid)) OR COALESCE(p_backup_confirmed,0)<>1 OR COALESCE(p_feezback_revoked,0)<>1 THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='EXACT_CONFIRMATION_BACKUP_AND_PROVIDER_REVOCATION_REQUIRED';
 END IF;
 IF v_protected>0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ACCOUNTING_HISTORY_EXISTS_STOP_AND_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM slim_transactions WHERE userId=p_uid AND (confirmed=1 OR isLocked=1)) THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PROTECTED_TRANSACTIONS_EXIST';
 END IF;
 SELECT GET_LOCK('keepintax:auto-classification:v1',0) INTO v_lock;
 IF COALESCE(v_lock,0)<>1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CLASSIFICATION_WORKER_RUNNING'; END IF;
 START TRANSACTION;
 SELECT `index` INTO v_user_index FROM `user` WHERE firebaseId=p_uid FOR UPDATE;
 IF EXISTS(SELECT 1 FROM user_sync_state WHERE userId=p_uid AND fullProcessStatus='running') THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='BANK_PULL_RUNNING_STOP_BACKEND_FIRST';
 END IF;

 -- The only imported-document mutation: remove a bank-match pointer, not the document.
 UPDATE extracted_document d JOIN slim_transactions s ON s.id=d.matched_transaction_id
 SET d.matched_transaction_id=NULL WHERE s.userId=p_uid AND d.user_id=v_user_index;
 DELETE FROM agent_auto_items WHERE owner_uid=p_uid;
 DELETE FROM agent_auto_preferences WHERE owner_uid=p_uid;
 DELETE FROM classified_transactions WHERE userId=p_uid;
 DELETE FROM full_transactions_cache WHERE userId=p_uid;
 DELETE FROM slim_transactions WHERE userId=p_uid;
 DELETE FROM user_source_sync_state WHERE userId=p_uid;
 DELETE FROM user_transaction_cache_state WHERE userId=p_uid;
 DELETE FROM user_sync_state WHERE userId=p_uid;
 DELETE FROM source WHERE userId=p_uid;
 DELETE FROM bill WHERE userId=p_uid;

 DELETE f FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=p_uid;
 DELETE s FROM agent_onboarding_story_versions s JOIN agent_onboarding_profiles p ON p.id=s.profile_id WHERE p.owner_uid=p_uid;
 DELETE FROM agent_onboarding_summaries WHERE owner_uid=p_uid;
 DELETE FROM agent_onboarding_changes WHERE owner_uid=p_uid;
 DELETE FROM agent_onboarding_proposals WHERE owner_uid=p_uid;
 DELETE FROM agent_onboarding_profiles WHERE owner_uid=p_uid;
 UPDATE `user` SET hasOpenBanking=0 WHERE firebaseId=p_uid;
 COMMIT;
 DO RELEASE_LOCK('keepintax:auto-classification:v1');
 SET v_lock=0;
 SELECT 'RESET_COMPLETED' AS result,
   (SELECT COUNT(*) FROM full_transactions_cache WHERE userId=p_uid) AS remaining_cache,
   (SELECT COUNT(*) FROM slim_transactions WHERE userId=p_uid) AS remaining_classifications,
   (SELECT COUNT(*) FROM source WHERE userId=p_uid) AS remaining_payment_sources,
   (SELECT COUNT(*) FROM agent_onboarding_profiles WHERE owner_uid=p_uid) AS remaining_profile_records;
END$$
DELIMITER ;

SET @dev_reset_uid='REPLACE_WITH_FIREBASE_UID';
-- Preview only: no data modification.
CALL dev_reset_onboarding_timing_v1(@dev_reset_uid,FALSE,'',FALSE,FALSE);

-- Execute ONLY after reviewing the preview, exporting a backup, stopping workers,
-- and confirming provider revocation. Remove the '-- ' from the following CALL.
-- CALL dev_reset_onboarding_timing_v1(@dev_reset_uid,TRUE,CONCAT('RESET DEV ONBOARDING ',@dev_reset_uid),TRUE,TRUE);
-- If an unexpected foreign key rejects deletion, the transaction rolls back.
-- Never disable FOREIGN_KEY_CHECKS to force it through.
