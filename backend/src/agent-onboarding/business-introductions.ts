import { APPROVED_BUSINESS_PREFIX, setupReportingMissing } from './setup.domain';

export async function readBusinessIntroductions(
  query: (sql: string, parameters: unknown[]) => Promise<{
    businessNumber: string;
    businessType: string | null;
    vatReportingType: string | null;
    understood: number | string;
  }[]>,
  owner: string,
) {
  const rows = await query(
    `SELECT b.businessNumber, b.businessType, b.vatReportingType, EXISTS (
      SELECT 1 FROM agent_onboarding_profiles p
      JOIN agent_onboarding_facts f ON f.profile_id=p.id
      WHERE p.owner_uid=b.firebaseId AND p.scope_key=b.businessNumber
        AND f.scope_kind='business' AND f.field_key IS NULL AND f.status='active'
        AND f.value_text IS NOT NULL AND f.statement LIKE ?
    ) AS understood
    FROM business b
    WHERE b.firebaseId=? AND NULLIF(TRIM(b.businessNumber),'') IS NOT NULL
    ORDER BY b.id`,
    [APPROVED_BUSINESS_PREFIX + '%', owner],
  );
  return new Map(rows.map(row => [
    row.businessNumber,
    Number(row.understood) === 1 &&
      setupReportingMissing(row.businessType, row.vatReportingType).length === 0,
  ]));
}
