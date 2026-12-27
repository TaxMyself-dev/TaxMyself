/** Saved provider-verified permission, independent of transaction-pull success.
 * Alias s is always an owner-scoped Source. Never calls a live provider. */
export const ACTIVE_SETUP_SOURCE_SQL = `s.providerDeletedAt IS NULL AND EXISTS (
  SELECT 1 FROM user_source_sync_state source_activity
  WHERE source_activity.userId=s.userId AND source_activity.sourceRecordId=s.id
    AND NULLIF(TRIM(source_activity.consentId),'') IS NOT NULL
    AND NULLIF(TRIM(source_activity.resourceId),'') IS NOT NULL
) AND EXISTS (
  SELECT 1 FROM user source_owner
  WHERE source_owner.firebaseId=s.userId AND source_owner.hasOpenBanking=1
)`;
