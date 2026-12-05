import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AgentDomainService } from '../agent-harness/agent-domain.service';
import { AgentHarnessUser } from '../agent-harness/agent-harness.service';
import { assertSelf } from '../auto-classification/auto-classification.policy';
import { assertDemoIdentity } from '../demo-data/onboarding/connection.domain';
import {
  ONBOARDING_IDENTITIES,
  OnboardingDemoKey,
  waitingOnboardingFixture,
} from '../demo-data/onboarding/registration.fixture';
import { PurposePreviewModel } from './preview.model';
import {
  previewHash,
  PreviewDecision,
  PreviewSource,
  PurposeInput,
} from './preview.domain';
const decode = (v: any) => (typeof v === 'string' ? JSON.parse(v) : v);
const PROFILE_KEYS = [
  'activity',
  'workplace',
  'vehicle',
  'materials',
  'employees',
  'registration',
] as const;
export interface PreviewRow {
  id: number;
  externalId: string;
  merchant: string;
  note: string | null;
  amount: number;
  currency: string;
  date: string;
  sourceId: number | null;
  accountId: number | null;
  accountName: string | null;
  accountPurpose: string;
  accountBusiness: string | null;
  currentCategory: string | null;
  currentSubCategory: string | null;
  snapshotId: string;
}
export interface PreviewSnapshot {
  businessNumber: string;
  businessName: string;
  fixtureKey: OnboardingDemoKey;
  profileVersion: number;
  profile: PreviewSource[];
  missingProfile: string[];
  rows: PreviewRow[];
  readOnly: true;
}
@Injectable()
export class ClassificationPreviewService {
  private readonly active = new Set<string>();
  constructor(
    private readonly db: DataSource,
    private readonly domain: AgentDomainService,
    private readonly model: PurposePreviewModel,
  ) {}
  async read(
    user: AgentHarnessUser,
    businessNumber?: string,
  ): Promise<PreviewSnapshot> {
    assertSelf(user);
    if (
      process.env.DB_DATABASE !== 'keepintax-dev' ||
      process.env.ONBOARDING_DEMO_ENABLED !== 'true'
    )
      throw new NotFoundException('ניסוי הדמו אינו פעיל בסביבה הזאת');
    if (
      businessNumber !== undefined &&
      (typeof businessNumber !== 'string' || !/^\d{9}$/.test(businessNumber))
    )
      throw new BadRequestException('יש לבחור עסק דמו');
    await this.domain.assertAiAccess(user);
    const directory = await this.domain.ownerBusinesses(user);
    businessNumber =
      businessNumber ??
      (directory.length === 1 ? directory[0].businessNumber : undefined);
    const business = directory.find((b) => b.businessNumber === businessNumber);
    if (!business) throw new NotFoundException('העסק אינו שייך לחשבון');
    const [{ database }] = await this.db.query(
      'SELECT DATABASE() AS `database`',
    );
    const [authority] = await this.db.query(
      'SELECT d.owner_uid,d.fixture_key,d.business_number,d.generation,d.payload,u.email,u.id,u.role FROM demo_connection_attempt d JOIN user u ON u.firebaseId=d.owner_uid WHERE d.id=? AND d.owner_uid=? AND d.record_kind=?',
      [`owner:${user.firebaseId}`, user.firebaseId, 'owner'],
    );
    if (!authority) throw new NotFoundException('משתמש דמו לא נמצא');
    const key = authority.fixture_key as OnboardingDemoKey;
    assertDemoIdentity(
      {
        enabled: process.env.ONBOARDING_DEMO_ENABLED,
        database: process.env.DB_DATABASE,
        actualDatabase: database,
      },
      {
        uid: user.firebaseId,
        actorUid: user.actorFirebaseId,
        delegated: user.isDelegatedAccess,
        impersonated: user.isAdminImpersonation,
      },
      {
        uid: authority.owner_uid,
        email: authority.email,
        identityNumber: authority.id,
        role: Array.isArray(authority.role)
          ? authority.role
          : typeof authority.role === 'string'
          ? authority.role.split(',')
          : [],
        key,
      },
    );
    const capability = decode(authority.payload);
    if (
      authority.business_number !== businessNumber ||
      ONBOARDING_IDENTITIES[key].id !== businessNumber ||
      capability?.fixtureVersion !== 1 ||
      capability?.syntheticOpenBanking !== true
    )
      throw new NotFoundException('אין הרשאת ניסוי לדמו הזה');
    // Do not call OnboardingService.readMemory: it can initialize profile rows on read.
    const [stored] = await this.db.query(
      'SELECT id,version,activity,workplace,vehicle,materials,employees,registration,field_states FROM agent_onboarding_profiles WHERE owner_uid=? AND scope_key=?',
      [user.firebaseId, businessNumber],
    );
    const states = decode(stored?.field_states) || {};
    const profile: PreviewSource[] = PROFILE_KEYS.filter(
      (k) =>
        states[k] === 'known' &&
        typeof stored?.[k] === 'string' &&
        stored[k].trim(),
    ).map((k) => ({ id: 'profile:' + k, text: stored[k] }));
    const narratives = stored
      ? await this.db.query(
          'SELECT id,statement FROM agent_onboarding_facts WHERE profile_id=? AND scope_kind=? AND field_key IS NULL AND status=? AND value_text IS NOT NULL AND answer_state=? ORDER BY recorded_at,id',
          [stored.id, 'business', 'active', 'known'],
        )
      : [];
    for (const fact of narratives)
      profile.push({ id: 'profile:fact:' + fact.id, text: fact.statement });
    if (
      profile.length > 24 ||
      profile.some((s) => s.text.length > 2400) ||
      JSON.stringify(profile).length > 13000
    )
      throw new BadRequestException(
        'הפרופיל ארוך מדי לניסוי; יש למקד את המידע',
      );
    const ids = waitingOnboardingFixture(key).payments.map((p) => p.fixtureId);
    const rows = await this.db.query(
      `SELECT c.id,c.externalTransactionId,c.merchantName,c.note,c.amount,c.currency,DATE_FORMAT(c.transactionDate,'%Y-%m-%d') AS date,s.id AS sourceId,b.id AS accountId,b.billName AS accountName,b.usageType AS accountPurpose,b.businessNumber AS accountBusiness,c.category AS currentCategory,c.subCategory AS currentSubCategory FROM full_transactions_cache c LEFT JOIN source s ON s.id=c.sourceRecordId AND s.userId=c.userId LEFT JOIN bill b ON b.id=s.billId AND b.userId=c.userId WHERE c.userId=? AND c.externalTransactionId IN (${ids
        .map(() => '?')
        .join(',')}) ORDER BY c.transactionDate,c.id LIMIT 20`,
      [user.firebaseId, ...ids],
    );
    const mapped = rows.map((r: any): PreviewRow => {
      const row = {
        id: Number(r.id),
        externalId: r.externalTransactionId,
        merchant: r.merchantName,
        note: r.note,
        amount: Number(r.amount),
        currency: r.currency || 'ILS',
        date: r.date,
        sourceId: r.sourceId == null ? null : Number(r.sourceId),
        accountId: r.accountId == null ? null : Number(r.accountId),
        accountName: r.accountName,
        accountPurpose: r.accountPurpose || 'unknown',
        accountBusiness: r.accountBusiness,
        currentCategory: r.currentCategory,
        currentSubCategory: r.currentSubCategory,
      };
      if (
        !Number.isFinite(row.amount) ||
        typeof row.merchant !== 'string' ||
        row.merchant.length > 2000 ||
        (row.note?.length || 0) > 2000
      )
        throw new BadRequestException('מידע תנועה לא תקין לניסוי');
      return {
        ...row,
        snapshotId: previewHash({
          owner: user.firebaseId,
          businessNumber,
          generation: authority.generation,
          profile,
          version: stored?.version || 0,
          row,
        }),
      };
    });
    await this.domain.assertAiAccess(user);
    return {
      businessNumber,
      businessName: business.businessName || businessNumber,
      fixtureKey: key,
      profileVersion: stored?.version || 0,
      profile,
      missingProfile: PROFILE_KEYS.filter(
        (k) => !profile.some((s) => s.id === 'profile:' + k),
      ),
      rows: mapped,
      readOnly: true,
    };
  }
  async decide(user: AgentHarnessUser, raw: unknown) {
    const body = raw as {
      businessNumber: string;
      transactionId: number;
      snapshotId: string;
      answer?: string;
    };
    if (
      !body ||
      typeof body !== 'object' ||
      Object.keys(body).some(
        (k) =>
          !['businessNumber', 'transactionId', 'snapshotId', 'answer'].includes(
            k,
          ),
      ) ||
      !Number.isSafeInteger(body.transactionId) ||
      body.transactionId < 1 ||
      typeof body.snapshotId !== 'string' ||
      !/^[a-f0-9]{64}$/.test(body.snapshotId) ||
      (body.answer !== undefined &&
        (typeof body.answer !== 'string' ||
          !body.answer.trim() ||
          body.answer.length > 1500))
    )
      throw new BadRequestException('בקשת ניסוי לא תקינה');
    assertSelf(user);
    if (this.active.has(user.firebaseId))
      throw new ConflictException('בדיקה אחרת עדיין מתבצעת בחשבון הזה');
    this.active.add(user.firebaseId);
    try {
      const snapshot = await this.read(user, body.businessNumber),
        row = snapshot.rows.find((r) => r.id === body.transactionId);
      if (!row) throw new NotFoundException('התנועה אינה שייכת לדמו הזה');
      if (row.snapshotId !== body.snapshotId)
        throw new ConflictException(
          'הפרופיל או התנועה השתנו. יש לרענן את הניסוי',
        );
      if (row.amount >= 0)
        throw new BadRequestException(
          'הניסוי בודק הוצאות בלבד; תנועה נכנסת אינה הוצאה',
        );
      if (
        !row.accountId ||
        row.accountPurpose === 'unknown' ||
        (row.accountBusiness !== body.businessNumber &&
          row.accountPurpose === 'business')
      ) {
        const decision: PreviewDecision = {
          purpose: 'clarify',
          reason:
            'אמצעי התשלום אינו משויך לחשבון עם אופי פעילות מתאים. לא הופעל מודל ולא הוצע סיווג.',
          question:
            'לאיזה חשבון יש לשייך את אמצעי התשלום — עסקי, פרטי או משולב?',
          missingInformation: ['שיוך אמצעי התשלום לחשבון ואופי הפעילות שלו'],
          evidence: [],
        };
        return {
          decision,
          snapshotId: row.snapshotId,
          readOnly: true,
          modelCalled: false,
        };
      }
      const sources: PreviewSource[] = [
        ...snapshot.profile,
        {
          id: 'transaction',
          text: row.merchant + (row.note ? '\n' + row.note : ''),
        },
        {
          id: 'account',
          text:
            'שם החשבון: ' +
            row.accountName +
            '; אופי פעילות שהמשתמש בחר: ' +
            row.accountPurpose,
        },
      ];
      if (body.answer) sources.push({ id: 'answer', text: body.answer.trim() });
      const input: PurposeInput = {
        sources,
        amount: row.amount,
        currency: row.currency,
      };
      const live = async () => {
        const now = await this.read(user, body.businessNumber);
        if (
          now.rows.find((r) => r.id === row.id)?.snapshotId !== row.snapshotId
        )
          throw new ConflictException(
            'הפרופיל, השיוך או התנועה השתנו בזמן הבדיקה. יש לרענן',
          );
      };
      let decision: PreviewDecision;
      try {
        decision = await this.model.decide(input, live, {
          owner: user.firebaseId,
          actor: user.actorFirebaseId,
          business: body.businessNumber,
        });
      } catch (error) {
        if (
          error instanceof ConflictException ||
          error?.status === 403 ||
          error?.status === 404
        )
          throw error;
        throw new ServiceUnavailableException(
          'הבדיקה לא הושלמה. לא נקבע סיווג; אפשר לנסות שוב במפורש',
        );
      }
      await live();
      return {
        decision,
        snapshotId: row.snapshotId,
        readOnly: true,
        modelCalled: true,
      };
    } finally {
      this.active.delete(user.firebaseId);
    }
  }
}
