import { forEachConcurrent } from '../shared/for-each-concurrent';
import { timed } from '../shared/performance-probe';
import { withDiagnosticRun, classificationDiagnostic, classificationDiagnosticError, classificationTelemetry } from '../auto-classification/classification-telemetry';
import { classificationDateSql, OnboardingRange, rangeSql } from '../auto-classification/classification-window';
import { onboardingDemoKey, verifiedDemoOwner } from '../demo-data/onboarding/access';
import {
  devExperimentEnabled,
  experimentWindow,
  experimentRun,
  changeExperiment,
  experimentDateSql,
  experimentIncludes,
  experimentClassificationReady,
  experimentSample,
  experimentReport,
} from '../shared/dev-onboarding-experiment';
import { APPROVED_BUSINESS_PREFIX } from '../agent-onboarding/setup.domain';
import { PreviewCatalog } from './preview-catalog';
import { CategoryOption } from './category-preview.domain';
import { ActivityMap, validateActivityMap } from './activity-map.domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AgentDomainService } from '../agent-harness/agent-domain.service';
import { AgentHarnessUser } from '../agent-harness/agent-harness.service';
import { assertSelf } from '../auto-classification/auto-classification.policy';
import { PurposePreviewModel } from './preview.model';
import { planBulkGroups } from './bulk-preview.domain';
import {
  previewHash,
  PreviewDecision,
  PreviewSource,
  PurposeInput,
} from './preview.domain';
export interface AutomationBulkAdmission {
  /** Internal complete-group handoff; no partial provider output. Awaited before unlock. */
  onGroup?: (
    entries: readonly any[],
    validate: () => Promise<void>,
  ) => Promise<void>;
  /** An oversized recurring group will receive separate decisions with no shared rule. */
  onOversizedGroup?: (leaderId: number, memberIds: readonly number[]) => Promise<void>;
  /** Internal worker only: fresh consent/profile checks, never an HTTP option. */
  beforeSend?: () => Promise<void>;
  canStart?: () => boolean;
  groundedResponse?: boolean;
  excludeTransactionIds?: readonly number[];
  onboardingRange?: OnboardingRange;
  answerContexts?: ReadonlyMap<number, string>;
  groupMembers?: ReadonlyMap<number, readonly { transactionId: number; snapshotId: string; answer?: string }[]>;
}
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
  sourceType?: string | null;
  note: string | null;
  amount: number;
  currency: string;
  date: string;
  sourceId: number | null;
  accountId: number | null;
  accountName: string | null;
  accountPurpose: string;
  accountBusiness: string | null;
  manualClassification?: boolean;
  currentCategory: string | null;
  currentSubCategory: string | null;
  snapshotId: string;
}
export interface PreviewSnapshot {
  businessNumber: string;
  businessName: string;
  profileVersion: number;
  profileSnapshotId: string;
  profile: PreviewSource[];
  missingProfile: string[];
  rows: PreviewRow[];
  catalog: CategoryOption[];
  readOnly: true;
}
@Injectable()
export class ClassificationPreviewService {
  private readonly logger = new Logger(ClassificationPreviewService.name);
  private readonly active = new Set<string>();
  private readonly prewarms = new Map<string, Promise<void>>();
  private readonly pendingMaps = new Map<string, Promise<ActivityMap>>();
  private readonly maps = new Map<
    string,
    { map: ActivityMap; expires: number }
  >();
  private rememberMap(key: string, map: ActivityMap) {
    for (const [id, entry] of this.maps)
      if (entry.expires <= Date.now()) this.maps.delete(id);
    this.maps.delete(key);
    if (this.maps.size >= 100) this.maps.delete(this.maps.keys().next().value!);
    this.maps.set(key, { map, expires: Date.now() + 15 * 60 * 1000 });
  }
  constructor(
    private readonly db: DataSource,
    private readonly domain: AgentDomainService,
    private readonly model: PurposePreviewModel,
    private readonly catalogs: PreviewCatalog,
  ) {}
  read(user: AgentHarnessUser, businessNumber?: string) {
    return this.readContext(user, businessNumber, false);
  }
  readForAutomation(user: AgentHarnessUser, businessNumber: string, excluded: readonly number[] = [], onboardingRange?: OnboardingRange) {
    return this.readContext(user, businessNumber, true, false, excluded, onboardingRange);
  }
  private async readContext(
    user: AgentHarnessUser,
    businessNumber?: string,
    automation = false,
    profileOnly = false,
    excluded: readonly number[] = [],
    onboardingRange?: OnboardingRange,
  ): Promise<PreviewSnapshot> {
    assertSelf(user);
    if (!automation && onboardingDemoKey(user.firebaseId))
      throw new NotFoundException('LIVE_PREVIEW_DISABLED_FOR_DEMO');
    if (!automation && process.env.DB_DATABASE !== 'keepintax-dev')
      throw new NotFoundException('ניסוי הסיווג אינו פעיל בסביבה הזאת');
    if (
      businessNumber !== undefined &&
      (typeof businessNumber !== 'string' || !/^\d{9}$/.test(businessNumber))
    )
      throw new BadRequestException('יש לבחור עסק');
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
    if (!automation && database !== 'keepintax-dev')
      throw new NotFoundException('ניסוי הסיווג אינו פעיל במסד הזה');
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
    const approved = narratives.find((f) =>
      f.statement.startsWith(APPROVED_BUSINESS_PREFIX),
    );
    if (approved)
      profile.splice(
        0,
        profile.length,
        ...profile.filter((s) => s.id === 'profile:registration'),
      );
    for (const fact of approved ? [approved] : narratives)
      profile.push({ id: 'profile:fact:' + fact.id, text: fact.statement });
    if (
      profile.length > 24 ||
      profile.some((s) => s.text.length > 2400) ||
      JSON.stringify(profile).length > 13000
    )
      throw new BadRequestException(
        'הפרופיל ארוך מדי לניסוי; יש למקד את המידע',
      );
    const profileContext = {
      businessNumber,
      businessName: business.businessName || businessNumber,
      profileVersion: stored?.version || 0,
      profileSnapshotId: previewHash({
        owner: user.firebaseId,
        businessNumber,
        version: stored?.version || 0,
        profile,
      }),
      profile,
      missingProfile: approved
        ? []
        : PROFILE_KEYS.filter(
            (k) => !profile.some((s) => s.id === 'profile:' + k),
          ),
      readOnly: true as const,
    };
    if (profileOnly) {
      if (!approved)
        throw new ConflictException('יש לאשר את הבנת העסק לפני הכנת המפה');
      await this.domain.assertAiAccess(user);
      return { ...profileContext, catalog: [], rows: [] };
    }
    const catalog = await this.catalogs.read(user.firebaseId, businessNumber);
    if (catalog.length > 250 || JSON.stringify(catalog).length > 35000)
      throw new BadRequestException(
        'הקטלוג גדול מדי לניסוי; לא נשלח מידע חלקי',
      );
    const demo = await verifiedDemoOwner(this.db, user.firebaseId, businessNumber);
    const rows = await this.db.query(
      `SELECT c.id,c.externalTransactionId,c.merchantName,c.note,c.amount,c.currency,DATE_FORMAT(c.transactionDate,'%Y-%m-%d') AS date,s.id AS sourceId,s.sourceType AS sourceType,b.id AS accountId,b.billName AS accountName,b.usageType AS accountPurpose,b.businessNumber AS accountBusiness,c.classificationSource,c.privateOverride,c.category AS currentCategory,c.subCategory AS currentSubCategory FROM full_transactions_cache c LEFT JOIN source s ON s.id=c.sourceRecordId AND s.userId=c.userId LEFT JOIN bill b ON b.id=s.billId AND b.userId=c.userId WHERE c.userId=? AND (b.businessNumber=? OR b.businessNumber IS NULL) ${
        automation
          ? `${onboardingRange ? rangeSql(onboardingRange) : demo ? classificationDateSql(demo) : ''} AND c.amount<0 AND c.confirmed=false AND c.isLocked=false AND (c.category IS NULL OR c.category='') AND NOT EXISTS (SELECT 1 FROM slim_transactions finished WHERE finished.userId=c.userId AND finished.externalTransactionId=c.externalTransactionId AND finished.classificationType IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM agent_auto_items item WHERE item.owner_uid=c.userId AND item.external_id=c.externalTransactionId AND item.state NOT IN ('pending','retry'))`
          : ''
      } ${
        automation ? experimentDateSql(user.firebaseId) : ''
      } ${excluded.length ? 'AND c.id NOT IN (' + excluded.map(() => '?').join(',') + ')' : ''}
      ORDER BY c.transactionDate DESC,c.id DESC LIMIT 300`,
      [user.firebaseId, businessNumber, ...excluded],
    );
    const mapped = rows.map((r: any): PreviewRow => {
      const row = {
        id: Number(r.id),
        externalId: r.externalTransactionId,
        merchant: r.merchantName,
        sourceType: r.sourceType ?? null,
        note: r.note,
        amount: Number(r.amount),
        currency: r.currency || 'ILS',
        date: r.date,
        sourceId: r.sourceId == null ? null : Number(r.sourceId),
        accountId: r.accountId == null ? null : Number(r.accountId),
        accountName: r.accountName,
        accountPurpose: r.accountPurpose || 'unknown',
        accountBusiness: r.accountBusiness,
        manualClassification: r.classificationSource === 'USER',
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
          catalog,
          profile,
          version: stored?.version || 0,
          row,
          classificationSource: r.classificationSource,
          privateOverride: r.privateOverride,
        }),
      };
    });
    await this.domain.assertAiAccess(user);
    return { ...profileContext, catalog, rows: mapped };
  }
  /** Best-effort work admitted only after explicit signed business confirmation.
   * Coalesce duplicate requests; keep the existing owner lock and freshness gates.
   */
  prewarmForOnboarding(
    user: AgentHarnessUser,
    businessNumber: string,
  ): Promise<void> {
    assertSelf(user);
    if (onboardingDemoKey(user.firebaseId)) return Promise.resolve();
    const pending = this.prewarms.get(user.firebaseId);
    if (pending) return pending;
    const work = this.exclusive(user, async () => {
      const snapshot = await this.readContext(user, businessNumber, true, true);
      const live = async () => {
        const current = await this.readContext(
          user,
          businessNumber,
          true,
          true,
        );
        if (current.profileSnapshotId !== snapshot.profileSnapshotId)
          throw new ConflictException('הפרופיל השתנה בזמן הכנת המפה');
      };
      await this.activityFor(user, snapshot, live, true);
    });
    this.prewarms.set(user.firebaseId, work);
    void work
      .finally(() => {
        if (this.prewarms.get(user.firebaseId) === work)
          this.prewarms.delete(user.firebaseId);
      })
      .catch(() => undefined);
    return work;
  }

  async buildMap(user: AgentHarnessUser, raw: unknown) {
    const body = raw as { businessNumber: string; profileSnapshotId: string };
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).sort().join(',') !==
        'businessNumber,profileSnapshotId' ||
      typeof body.businessNumber !== 'string' ||
      !/^\d{9}$/.test(body.businessNumber) ||
      typeof body.profileSnapshotId !== 'string' ||
      !/^[a-f0-9]{64}$/.test(body.profileSnapshotId)
    )
      throw new BadRequestException('בקשת מפת פעילות לא תקינה');
    assertSelf(user);
    if (this.active.has(user.firebaseId))
      throw new ConflictException('בדיקה אחרת עדיין מתבצעת בחשבון הזה');
    this.active.add(user.firebaseId);
    try {
      const snapshot = await this.read(user, body.businessNumber);
      if (snapshot.profileSnapshotId !== body.profileSnapshotId)
        throw new ConflictException(
          'פרופיל העסק השתנה. יש לרענן לפני בניית המפה',
        );
      const live = async () => {
        const current = await this.read(user, body.businessNumber);
        if (current.profileSnapshotId !== body.profileSnapshotId)
          throw new ConflictException(
            'פרופיל העסק השתנה בזמן בניית המפה. יש לרענן',
          );
      };
      let map: ActivityMap;
      if (!snapshot.profile.length)
        map = {
          summary: 'עדיין לא נשמר מידע שמאפשר להבין את פעילות העסק.',
          offerings: [],
          operatingContext: [],
          activities: [],
          resources: [],
          unknowns: [
            {
              question: 'במה העסק עוסק ומה עושים במסגרת העבודה?',
              importance: 'essential',
              limits: 'נדרש תיאור פעילות כדי לקשור פעולות ומשאבים לעסק.',
              sourceIds: [],
            },
          ],
        };
      else
        try {
          map = await this.model.activityMap(
            snapshot.profile,
            snapshot.missingProfile,
            live,
            {
              owner: user.firebaseId,
              actor: user.actorFirebaseId,
              business: body.businessNumber,
            },
          );
        } catch (error) {
          if (
            error instanceof ConflictException ||
            error?.status === 403 ||
            error?.status === 404
          )
            throw error;
          throw new ServiceUnavailableException(
            'מפת הפעילות לא נבנתה. אפשר לנסות שוב במפורש; לא נשמרו שינויים.',
          );
        }
      await live();
      map = validateActivityMap(map, snapshot.profile);
      this.rememberMap(snapshot.profileSnapshotId, map);
      return {
        map,
        profileSnapshotId: body.profileSnapshotId,
        readOnly: true as const,
        modelCalled: !!snapshot.profile.length,
      };
    } finally {
      this.active.delete(user.firebaseId);
    }
  }
  private async exclusive<T>(
    user: AgentHarnessUser,
    work: () => Promise<T>,
  ): Promise<T> {
    assertSelf(user);
    if (this.active.has(user.firebaseId))
      throw new ConflictException('בדיקה אחרת עדיין מתבצעת בחשבון הזה');
    this.active.add(user.firebaseId);
    try {
      return await withDiagnosticRun(work);
    } finally {
      this.active.delete(user.firebaseId);
    }
  }
  async decide(user: AgentHarnessUser, raw: unknown) {
    return this.exclusive(user, () => this.decideUnlocked(user, raw));
  }
  async batch(user: AgentHarnessUser, raw: unknown) {
    assertSelf(user);
    const { body, requests } = this.batchRequest(raw, 3);
    return this.exclusive(user, async () => {
      const initial = await this.read(user, body.businessNumber);
      let pending: Promise<PreviewSnapshot> | undefined;
      // Share ONLY a currently running read. Never cache permissions across network calls.
      const fresh = () =>
        pending ??
        (pending = this.read(user, body.businessNumber).finally(() => {
          pending = undefined;
        }));
      const results = await Promise.all(
        requests.map(async (request) => {
          try {
            return {
              transactionId: request.transactionId,
              status: 200,
              result: await this.decideUnlocked(user, request, fresh, initial),
            };
          } catch (error) {
            const status = [400, 403, 404, 409, 503].includes(
              error?.getStatus?.(),
            )
              ? error.getStatus()
              : 503;
            const response = error?.getResponse?.();
            return {
              transactionId: request.transactionId,
              status,
              message:
                typeof response?.message === 'string'
                  ? response.message
                  : 'הבדיקה לא הושלמה. לא נשמר סיווג.',
            };
          }
        }),
      );
      const current = await fresh();
      return {
        readOnly: true,
        results: results.map((item) => {
          if (
            'result' in item &&
            item.result &&
            current.rows.find((r) => r.id === item.transactionId)
              ?.snapshotId !== item.result.snapshotId
          )
            return {
              transactionId: item.transactionId,
              status: 409,
              message: 'הפרופיל, השיוך או התנועה השתנו. יש לרענן',
            };
          return item;
        }),
      };
    });
  }
  private request(raw: unknown) {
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
    return body;
  }
  private async decideUnlocked(
    user: AgentHarnessUser,
    raw: unknown,
    fresh: () => Promise<PreviewSnapshot> = () =>
      this.read(user, (raw as any)?.businessNumber),
    initial?: PreviewSnapshot,
  ) {
    const body = this.request(raw);
    const snapshot = initial ?? (await this.read(user, body.businessNumber));
    const prepared = this.prepareRow(snapshot, body);
    if (prepared.blocked) return prepared.blocked;
    const { row, input } = prepared;
    const live = async () => {
      const now = await fresh();
      if (now.rows.find((r) => r.id === row.id)?.snapshotId !== row.snapshotId)
        throw new ConflictException(
          'הפרופיל, הקטלוג, השיוך או התנועה השתנו בזמן הבדיקה. יש לרענן',
        );
    };
    let decision: PreviewDecision;
    let activityMap: ActivityMap | undefined;
    try {
      activityMap = await this.activityFor(user, snapshot, live);
      if (activityMap) input.activityMap = activityMap;
      decision = await withDiagnosticRun(() => this.model.decide(input, live, {
        owner: user.firebaseId,
        actor: user.actorFirebaseId,
        business: body.businessNumber,
      }), [row.id]);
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
      activityMap,
      profileSnapshotId: snapshot.profileSnapshotId,
      snapshotId: row.snapshotId,
      readOnly: true,
      modelCalled: true,
    };
  }
  private prepareRow(
    snapshot: PreviewSnapshot,
    body: ReturnType<ClassificationPreviewService['request']>,
  ) {
    const row = snapshot.rows.find((r) => r.id === body.transactionId);
    if (!row)
      throw new NotFoundException('התנועה אינה זמינה בניסוי של העסק הזה');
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
        question: 'לאיזה חשבון יש לשייך את אמצעי התשלום — עסקי, פרטי או משולב?',
        missingInformation: ['שיוך אמצעי התשלום לחשבון ואופי הפעילות שלו'],
        evidence: [],
      };
      return {
        row,
        blocked: {
          decision,
          snapshotId: row.snapshotId,
          readOnly: true,
          modelCalled: false,
        },
      };
    }
    if (row.manualClassification) {
      throw new ConflictException('התנועה כבר סווגה ידנית');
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
          '\nסוג מקור התנועה: ' + (row.sourceType ?? 'unknown') +
          '; אופי פעילות שהמשתמש בחר: ' +
          row.accountPurpose,
      },
    ];
    if (body.answer) sources.push({ id: 'answer', text: body.answer.trim() });
    const input: PurposeInput = {
      ...(row.accountPurpose === 'business' && { businessDefault: true }),
      catalog: snapshot.catalog,
      sources,
      amount: row.amount,
      currency: row.currency,
    };
    return { row, input };
  }

  private async activityFor(
    user: AgentHarnessUser,
    snapshot: PreviewSnapshot,
    live: () => Promise<void>,
    persist = false,
  ) {
    let activityMap: ActivityMap | undefined;
    const key = persist
      ? previewHash({ activityMapFormat: 1, profile: snapshot.profileSnapshotId })
      : snapshot.profileSnapshotId;
    const cached = this.maps.get(key);
    if (snapshot.profile.length) {
      if (cached && cached.expires > Date.now()) {
        classificationTelemetry()?.count('activity_map_memory_hit');
        activityMap = cached.map;
      }
      else {
        let pending = this.pendingMaps.get(key);
        if (!pending) {
          pending = (async () => {
            if (persist) {
              const stored = await timed('activity_map.storage_read', () => this.readStoredActivityMap(user, snapshot, key));
              if (stored) {
                classificationTelemetry()?.count('activity_map_storage_hit');
                return stored;
              }
            }
            classificationTelemetry()?.count('activity_map_generated');
            const map = validateActivityMap(await this.model.activityMap(
              snapshot.profile, snapshot.missingProfile, live, {
                owner: user.firebaseId,
                actor: user.actorFirebaseId,
                business: snapshot.businessNumber,
              },
            ), snapshot.profile);
            if (persist) {
              await live();
              await this.storeActivityMap(user, snapshot, key, map);
            }
            return map;
          })().finally(() => this.pendingMaps.delete(key));
          this.pendingMaps.set(key, pending);
        }
        activityMap = await pending;
      }
      await live();
      this.rememberMap(key, activityMap);
    }
    return activityMap;
  }

  private async readStoredActivityMap(user: AgentHarnessUser, snapshot: PreviewSnapshot, key: string) {
    try {
      const [stored] = await this.db.query(
        'SELECT m.map_json FROM agent_onboarding_activity_maps m JOIN agent_onboarding_profiles p ON p.id=m.profile_id WHERE p.owner_uid=? AND p.scope_key=? AND p.version=? AND m.profile_version=p.version AND m.profile_hash=?',
        [user.firebaseId, snapshot.businessNumber, snapshot.profileVersion, key],
      );
      return stored ? validateActivityMap(decode(stored.map_json), snapshot.profile) : undefined;
    } catch (error) {
      if (error?.code !== 'ER_NO_SUCH_TABLE')
        this.logger.warn('ONBOARDING_ACTIVITY_MAP_CACHE_READ_FAILED');
      return undefined;
    }
  }

  private async storeActivityMap(user: AgentHarnessUser, snapshot: PreviewSnapshot, key: string, map: ActivityMap) {
    try {
      await this.db.query(
        'INSERT INTO agent_onboarding_activity_maps (profile_id,profile_version,profile_hash,map_json) SELECT p.id,p.version,?,? FROM agent_onboarding_profiles p WHERE p.owner_uid=? AND p.scope_key=? AND p.version=? ON DUPLICATE KEY UPDATE map_json=IF(VALUES(profile_version)>=profile_version,VALUES(map_json),map_json),profile_hash=IF(VALUES(profile_version)>=profile_version,VALUES(profile_hash),profile_hash),profile_version=GREATEST(profile_version,VALUES(profile_version))',
        [key, JSON.stringify(map), user.firebaseId, snapshot.businessNumber, snapshot.profileVersion],
      );
    } catch (error) {
      if (error?.code !== 'ER_NO_SUCH_TABLE')
        this.logger.warn('ONBOARDING_ACTIVITY_MAP_CACHE_WRITE_FAILED');
    }
  }

  private batchRequest(raw: unknown, limit: number) {
    const body = raw as {
      businessNumber: string;
      requests: {
        transactionId: number;
        snapshotId: string;
        answer?: string;
      }[];
    };
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).sort().join(',') !== 'businessNumber,requests' ||
      typeof body.businessNumber !== 'string' ||
      !/^\d{9}$/.test(body.businessNumber) ||
      !Array.isArray(body.requests) ||
      !body.requests.length ||
      body.requests.length > limit ||
      body.requests.some(
        (r) =>
          !r ||
          typeof r !== 'object' ||
          Array.isArray(r) ||
          Object.keys(r).some(
            (k) => !['transactionId', 'snapshotId', 'answer'].includes(k),
          ),
      ) ||
      new Set(body.requests.map((r) => r.transactionId)).size !==
        body.requests.length
    )
      throw new BadRequestException('בקשת קבוצת בדיקות לא תקינה');
    const requests = body.requests.map((r) =>
      this.request({ ...r, businessNumber: body.businessNumber }),
    );
    return { body, requests };
  }
  private failure(
    transactionId: number,
    error: any,
    stage?: 'prepare_row' | 'activity_map' | 'model_batch' | 'validate_row' | 'recheck',
  ) {
    const status = [400, 403, 404, 409].includes(error?.getStatus?.())
      ? error.getStatus()
      : 503;
    if (stage) {
      const knownCodes = [
        'PREVIEW_INPUT_TOO_LARGE', 'MODEL_NOT_CONFIGURED', 'PREVIEW_MODEL_UNAVAILABLE',
        'PREVIEW_MODEL_INCOMPLETE', 'BULK_ROW_SET_INVALID', 'BULK_MISSING_RESULT',
        'BULK_FOREIGN_ROW', 'INVALID_BULK_ROW', 'INVALID_PREVIEW_OUTPUT',
        'INCONSISTENT_PREVIEW_OUTPUT', 'UNGROUNDED_PREVIEW_EVIDENCE',
        'PREVIEW_EVIDENCE_REQUIRED', 'BUSINESS_CONTEXT_REQUIRED',
        'MIXED_PURCHASE_EVIDENCE_REQUIRED', 'PRIVATE_PURCHASE_EVIDENCE_REQUIRED',
        'INVALID_CATEGORY_PROPOSAL', 'CATEGORY_PURPOSE_MISMATCH',
        'INCONSISTENT_CATEGORY_PROPOSAL', 'INVALID_ACTIVITY_MAP', 'EMPTY_ACTIVITY_MAP',
        'INVALID_MAP_NODE', 'UNGROUNDED_MAP_NODE', 'INVALID_MAP_BASIS',
        'UNLINKED_MAP_ACTIVITY', 'INVALID_MAP_CONTEXT', 'UNLINKED_MAP_RESOURCE',
        'INVALID_MAP_UNKNOWN', 'INVALID_PURPOSE_CONNECTION',
        'INVALID_RESOURCE_ACTIVITY_LINK', 'INVALID_MAP_RESOURCE_REFERENCE', 'MISSING',
      ];
      const reason = knownCodes.includes(error?.message) ? error.message
        : ['AbortError', 'TimeoutError'].includes(error?.name) ? 'TIMEOUT_OR_ABORT'
        : error instanceof SyntaxError ? 'INVALID_JSON'
        : status === 409 ? 'DATA_OR_AUTHORIZATION_CHANGED'
        : status === 403 ? 'FORBIDDEN'
        : status === 404 ? 'ROW_NOT_FOUND'
        : status === 400 ? 'INVALID_REQUEST'
        : 'UNEXPECTED_ERROR';
      classificationTelemetry()?.stage('row.' + stage, { ok: false, status, reason });
      this.logger.warn({
        event: 'ONBOARDING_CLASSIFICATION_NO_PROPOSAL',
        transactionId, stage, status, reason,
        providerHttpStatus: Number.isInteger(error?.providerHttpStatus) &&
          error.providerHttpStatus >= 400 && error.providerHttpStatus <= 599
          ? error.providerHttpStatus : undefined,
        providerOutcome: ['refusal', 'max_output_tokens', 'content_filter', 'incomplete']
          .includes(error?.providerOutcome) ? error.providerOutcome : undefined,
      });
    }
    return {
      transactionId,
      status,
      message:
        status === 503
          ? 'בדיקת האצווה לא הושלמה. לא נשמר סיווג; אפשר לנסות שוב במפורש.'
          : 'המידע או ההרשאה השתנו. יש לרענן.',
    };
  }
  async bulkForAutomation(
    user: AgentHarnessUser,
    raw: unknown,
    admission: AutomationBulkAdmission = {},
  ) {
    assertSelf(user);
    // A warm-up must not turn an immediate classification click into OWNER_BUSY.
    await this.prewarms.get(user.firebaseId)?.catch(() => undefined);
    return this.bulk(user, raw, true, admission);
  }
  async bulk(
    user: AgentHarnessUser,
    raw: unknown,
    automation = false,
    admission: AutomationBulkAdmission = {},
  ) {
    assertSelf(user);
    if (onboardingDemoKey(user.firebaseId)) throw new NotFoundException('LIVE_PREVIEW_DISABLED_FOR_DEMO');
    const { body, requests } = this.batchRequest(raw, automation ? 300 : 54);

    if (!automation && (admission.onGroup || admission.onOversizedGroup || admission.groundedResponse))
      throw new BadRequestException('INTERNAL_HANDOFF_ONLY');
    return this.exclusive(user, async () => {
      const diagnostic = classificationDiagnostic(user.firebaseId, body.businessNumber);
      const publications: Promise<void>[] = [];
      const handed = new Set<number>();
      try {
        const snapshot = await (automation
          ? this.readForAutomation(user, body.businessNumber, admission.excludeTransactionIds, admission.onboardingRange)
          : this.read(user, body.businessNumber));
        let pending: Promise<PreviewSnapshot> | undefined;
        const fresh = () =>
          pending ??
          (pending = (
            automation
              ? this.readForAutomation(user, body.businessNumber, admission.excludeTransactionIds, admission.onboardingRange)
              : this.read(user, body.businessNumber)
          ).finally(() => {
            pending = undefined;
          }));
        const results: any[] = [];
        const requestedIds = new Set(requests.map(request => request.transactionId));
        type PreparedRow = { row: PreviewRow; input: PurposeInput };
        const eligible: (PreparedRow & { members: PreparedRow[] })[] = [];
        for (const request of requests) {
          try {
            const prepared = this.prepareRow(snapshot, request);
            if (prepared.blocked) {
              diagnostic?.('preview.row_blocked', () => ({ request, result: prepared.blocked }));
              results.push({
                transactionId: request.transactionId,
                status: 200,
                result: prepared.blocked,
              });
            } else {
              const members: PreparedRow[] = [];
              for (const request of admission.groupMembers?.get(prepared.row.id) ?? []) {
                const member = this.prepareRow(snapshot, this.request({ ...request, businessNumber: body.businessNumber }));
                if (member.blocked) throw new ConflictException('Grouped transaction is no longer eligible');
                members.push({ row: member.row, input: member.input });
              }
              eligible.push({ row: prepared.row, input: prepared.input, members });
            }
          } catch (error) {
            diagnostic?.('preview.prepare_row_failed', () => ({
              request, ...classificationDiagnosticError(error),
            }));
            results.push(this.failure(request.transactionId, error, automation ? 'prepare_row' : undefined));
          }
        }
        // Share only concurrent checks, never cache authorization across model calls.
        let admissionPending: Promise<void> | undefined;
        const assertAdmission = () =>
          admissionPending ??
          (admissionPending = Promise.resolve()
            .then(() => admission.beforeSend?.())
            .finally(() => {
              admissionPending = undefined;
            }));
        const deliver = (outputs: any[], entries: typeof eligible) => {
          results.push(...outputs);
          if (!admission.onGroup) return;
          outputs.forEach((item) => handed.add(item.transactionId));
          // Capture every task immediately, but never hold a provider slot for DB writes.
          const publication = Promise.resolve().then(() =>
            admission.onGroup(outputs, liveFor(entries)),
          );
          publications.push(publication);
          void publication.catch(() => undefined);
        };
        const liveFor = (entries: typeof eligible) => async () => {
          await assertAdmission();
          const now = await fresh();
          if (
            entries.some(({ row, members }) => [row, ...members.map(member => member.row)].some(
              expected => now.rows.find(r => r.id === expected.id)?.snapshotId !== expected.snapshotId,
            ))
          )
            throw new ConflictException('המידע השתנה בזמן בדיקת האצווה');
        };
        if (admission.canStart && !admission.canStart()) {
          for (const e of eligible)
            results.push({
              transactionId: e.row.id,
              status: 202,
              deferred: true,
            });
          eligible.length = 0;
        }
        if (eligible.length) {
          const trace = classificationTelemetry();
          let activityMap: ActivityMap | undefined;
          let mapReady = false;
          try {
            activityMap = await timed('activity_map.prepare', () => this.activityFor(
              user,
              snapshot,
              liveFor(eligible),
              automation,
            ));
            mapReady = true;
          } catch (error) {
            trace?.count('activity_map_errors');
            diagnostic?.('preview.activity_map_failed', () => ({
              transactions: eligible.map(entry => entry.row.id), ...classificationDiagnosticError(error),
            }));
            for (const e of eligible)
              results.push(this.failure(e.row.id, error, automation ? 'activity_map' : undefined));
          }
          if (mapReady) {
            const entryFor = ({ row, input }: PreparedRow, members: PreparedRow[] = []) => ({
              row,
              members,
              id: row.id,
              input: {
                ...input,
                sources: [...input.sources, ...members.flatMap(member => member.input.sources
                  .filter(source => !source.id.startsWith('profile:'))
                  .map(source => ({ id: 'group:' + member.row.id + ':' + source.id, text: source.text })))],
                ...(activityMap ? { activityMap } : {}),
                ...(automation && {
                  allowPrivateOverride: true,
                  answerContext: admission.answerContexts?.get(row.id),
                  annualRouting: { businessCreditCard: row.accountPurpose === 'business' && row.sourceType === 'CREDIT_CARD' },
                }),
              },
            });
            const planned: ReturnType<typeof entryFor>[] = [];
            for (const prepared of eligible) {
              const combined = entryFor(prepared, prepared.members);
              if (prepared.members.length && admission.onOversizedGroup &&
                  planBulkGroups([combined], automation)[0].oversized) {
                const memberIds = prepared.members.map(member => member.row.id);
                await admission.onOversizedGroup(prepared.row.id, memberIds);
                memberIds.forEach(id => requestedIds.add(id));
                planned.push(entryFor(prepared), ...prepared.members.map(member => entryFor(member)));
                diagnostic?.('preview.recurring_group_split', () => ({ leaderId: prepared.row.id, memberIds }));
              } else {
                planned.push(combined);
              }
            }
            const groups = planBulkGroups(planned, automation);
            trace?.stage('batch.planned', { groups: groups.length, rows: planned.length });
            const plannedAt = trace?.clock() ?? 0;
            await forEachConcurrent(
              groups,
              3,
              async ({ entries: group, oversized }) => {
                if (admission.canStart && !admission.canStart()) {
                  // Not attempted: leave these rows pending for the next worker tick.
                  for (const e of group)
                    results.push({
                      transactionId: e.row.id,
                      status: 202,
                      deferred: true,
                    });
                  return;
                }
                try {
                  if (oversized) throw Error('PREVIEW_INPUT_TOO_LARGE');
                  const live = liveFor(group);
                  const owner = {
                    owner: user.firebaseId,
                    actor: user.actorFirebaseId,
                    business: body.businessNumber,
                  };
                  const decide = async (rows: typeof group) => {
                    diagnostic?.('preview.group_input', () => ({ rowIds: rows.map(row => row.id) }));
                    const response = automation
                      ? await this.model.decideMany(rows, live, owner, {
                          references: true,
                          ...(admission.groundedResponse && { compact: 'grounded' as const }),
                        })
                      : await this.model.decideMany(rows, live, owner);
                    await timed('model.fresh_after_response', live);
                    if (response.length !== rows.length ||
                        rows.some(row => !response.some(item => item.id === row.id)))
                      throw Error('BULK_ROW_SET_INVALID');
                    return response;
                  };
                  const run = (rows: typeof group) => withDiagnosticRun(() => trace
                    ? trace.group(rows.length, plannedAt, () => decide(rows))
                    : decide(rows), rows.map(row => row.id));
                  // An invalid envelope cannot be attributed to individual rows.
                  // A valid envelope lets us keep successful neighbors untouched.
                  const decisions = await run(group).catch((error) => {
                    if (!automation || error instanceof ConflictException || error instanceof ForbiddenException ||
                        error instanceof NotFoundException || error instanceof BadRequestException ||
                        (!admission.onboardingRange && !(error instanceof SyntaxError ||
                          ['BULK_ROW_SET_INVALID', 'BULK_FOREIGN_ROW', 'PREVIEW_MODEL_INCOMPLETE'].includes(error.message))))
                      throw error;
                    return group.map(({ id }) => ({ id, error: 'INVALID_BULK_ROW', decision: undefined }));
                  });
                  if (automation) {
                    const retry = group.filter(row => {
                      if (row.input.sources.some(source => source.id === 'answer')) return false;
                      const decision = decisions.find(item => item.id === row.id)?.decision;
                      return !decision || (!!admission.onboardingRange &&
                        decision.classification?.status === 'unavailable' &&
                        !decision.question && !decision.classification.question);
                    });
                    if (retry.length) {
                      await live();
                      const corrected = await run(retry).catch((error) => {
                        if (error instanceof ConflictException || error instanceof ForbiddenException ||
                            error instanceof NotFoundException || error instanceof BadRequestException) throw error;
                        trace?.failed('model.retry', error);
                        return [];
                      });
                      for (const item of corrected)
                        decisions[decisions.findIndex(previous => previous.id === item.id)] = item;
                    }
                  }
                  const outputs = group.map((e) => {
                    const item = decisions.find((d) => d.id === e.row.id);
                    if (item?.error || (automation && !item?.decision)) {
                      trace?.count('model_row_errors');
                      return {
                        ...this.failure(e.row.id, new Error(item?.error || 'BULK_MISSING_RESULT'), automation ? 'validate_row' : undefined),
                        ...(automation && { invalidModelOutput: true }),
                      };
                    }
                    const decision = item?.decision;
                    if (!decision) throw Error('BULK_MISSING_RESULT');
                    return {
                      transactionId: e.row.id,
                      status: 200,
                      result: {
                        decision,
                        activityMap,
                        profileSnapshotId: snapshot.profileSnapshotId,
                        snapshotId: e.row.snapshotId,
                        readOnly: true,
                        modelCalled: true,
                      },
                    };
                  });
                  trace?.stage('batch.validated', { rows: outputs.length, accepted: outputs.filter(row => row.status === 200).length });
                  diagnostic?.('preview.group_validated', () => ({ outputs }));
                  deliver(outputs, group);
                } catch (error) {
                  diagnostic?.('preview.group_failed', () => ({
                    transactions: group.map(entry => entry.row.id), ...classificationDiagnosticError(error),
                  }));
                  deliver(
                    group.map((e) => this.failure(e.row.id, error, automation ? 'model_batch' : undefined)),
                    group,
                  );
                }
              },
            );
          }
        }
        const settled = await Promise.allSettled(publications);
        const failed = settled.find(
          (item): item is PromiseRejectedResult => item.status === 'rejected',
        );
        if (failed) throw failed.reason;
        await assertAdmission();
        const current = await fresh();
        return {
          readOnly: !admission.onGroup,
          results: [...requestedIds].map((transactionId) => {
            const item = results.find((r) => r.transactionId === transactionId);
            if (!item)
              return this.failure(transactionId, new Error('MISSING'), automation ? 'recheck' : undefined);
            if (
              !handed.has(transactionId) &&
              item.result &&
              current.rows.find((r) => r.id === transactionId)
                ?.snapshotId !== item.result.snapshotId
            )
              return this.failure(
                transactionId,
                new ConflictException(),
                automation ? 'recheck' : undefined,
              );
            return item;
          }),
        };
      } finally {
        // Also drain on unexpected failures/revocation; owner exclusivity spans writes.
        await Promise.allSettled(publications);
      }
    });
  }
}
