import { ForbiddenException } from '@nestjs/common';

// Identity is independent of feature flags. A disabled demo must never be
// treated as an ordinary account by provider adapters or background workers.
export const ONBOARDING_IDENTITIES = {
  exempt: { id: '999410012', email: 'demo+onboarding-exempt@keepintax.local' },
  licensed: { id: '999410020', email: 'demo+onboarding-licensed@keepintax.local' },
} as const;
export type OnboardingDemoKey = keyof typeof ONBOARDING_IDENTITIES;

export function onboardingDemoKey(uid?: string): OnboardingDemoKey | undefined {
  if (uid === 'onboarding-demo-exempt-v1') return 'exempt';
  if (uid === 'onboarding-demo-licensed-v1') return 'licensed';
  return undefined;
}

export function allowedDemoDatabase(
  database: string, actualDatabase: string, enabled: string,
): boolean {
  if (enabled !== 'true' || !database || database !== actualDatabase) return false;
  if (database === 'keepintax-dev') return true;
  return database === 'keepintax-prod' && process.env.NODE_ENV === 'production' &&
    process.env.ONBOARDING_DEMO_PRODUCTION_ENABLED === 'true';
}

export function onboardingEnabled(actualDatabase = process.env.DB_DATABASE): boolean {
  return allowedDemoDatabase(process.env.DB_DATABASE, actualDatabase, process.env.ONBOARDING_DEMO_ENABLED);
}

type Query = { query(sql: string, params?: any[]): Promise<any> };
/** Only non-demo users return undefined. Any inconsistent demo fails closed. */
export async function verifiedDemoOwner(db: Query, uid: string, businessNumber?: string): Promise<{
  key: OnboardingDemoKey; generation: number; webinarMonth?: string;
} | undefined> {
  const key = onboardingDemoKey(uid);
  if (!key) return undefined;
  const identity = ONBOARDING_IDENTITIES[key];
  if (!onboardingEnabled() || (businessNumber !== undefined && identity.id !== businessNumber))
    throw new ForbiddenException('SYNTHETIC_DEMO_DISABLED');

  const rows = await db.query(
    `SELECT DATABASE() db, d.generation, d.payload, u.email, u.id, u.role,
            d.fixture_key, b.businessNumber, b.businessType, b.proprietorRole
       FROM demo_connection_attempt d
       JOIN user u ON u.firebaseId=d.owner_uid
       JOIN business b ON b.firebaseId=u.firebaseId
      WHERE d.id=? AND d.owner_uid=? AND d.record_kind='owner'
        AND d.business_number=?`,
    ['owner:' + uid, uid, identity.id],
  );
  const row = rows[0];
  const payload = typeof row?.payload === 'string' ? JSON.parse(row.payload) : row?.payload;
  if (rows.length !== 1 || !row.db || !onboardingEnabled(row.db) ||
      row.fixture_key !== key || row.email !== identity.email || row.id !== identity.id ||
      row.role !== 'REGULAR' || row.businessNumber !== identity.id ||
      row.businessType !== key.toUpperCase() || row.proprietorRole !== 'PRIMARY' ||
      !Number.isSafeInteger(row.generation) || row.generation < 0 ||
      payload?.syntheticOpenBanking !== true || payload?.fixtureVersion !== 1)
    throw new ForbiddenException('SYNTHETIC_DEMO_NOT_ALLOWED');
  return { key, generation: row.generation, webinarMonth: payload.webinarMonth };
}
