import { onboardingBlockSql, onboardingIsolated } from '../shared/onboarding-isolation';
import { beginActivity } from '../transactions/automation-activity';
import { patchOnboarding, readOnboarding } from '../shared/onboarding-isolation';
import { onboardingDemoKey, verifiedDemoOwner } from '../demo-data/onboarding/access';
import { clarificationReply, dismissalReason, miscellaneousId } from './clarification-reply';
import { webinarDecision } from './webinar-decisions';
import { webinarDisplayLabels } from '../demo-data/onboarding/webinar-merchants';
import { checkedRange, classificationWindow, OnboardingRange, rangeSql } from './classification-window';
import { Change, Submission, overview, questionGroups, queueAnswers, readItems, saveDraft } from './continuation';
import { transactionImports } from '../feezback/transaction-imports';
import { Subscription } from 'rxjs';
import type { FeezbackService } from '../feezback/feezback.service';
import { fullSyncCoverage } from '../shared/full-sync-coverage';
import { onboardingBankDataPending, onboardingBankingBlocksClassification, releaseOnboardingClassification } from '../feezback/onboarding-banking-progress';
import { UserSyncState } from '../transactions/user-sync-state.entity';
import { UserSourceSyncState } from '../transactions/user-source-sync-state.entity';
import { OnboardingRuleClaims, onboardingRuleGroupKey } from './onboarding-recurring';
import { loadWindowRules, windowRuleKey } from './window-rules';
import {
  transactionWithinWindow,
  onboardingWindow,
} from '../shared/onboarding-window';
import { diagnosticCode, timed, withPerformanceProbe } from '../shared/performance-probe';
import { appendClassificationAudit } from './classification-audit';
import { diagnosticRunId, withDiagnosticRun, CLASSIFICATION_RUN_ID, ClassificationTelemetry, classificationDiagnostic, classificationDiagnosticError, classificationTelemetry, emitClassification } from './classification-telemetry';
import {
  experimentReadyOwners,
  devExperimentEnabled,
  experimentWindow,
  experimentRun,
  changeExperiment,
  experimentIncludes,
  experimentClassificationReady,
  experimentSample,
  experimentReport,
} from '../shared/dev-onboarding-experiment';
import {
  setupAdditionalFromFacts,
  setupAdditionalMissing,
} from '../agent-onboarding/setup.domain';
import {
  demoResetIdentity,
  resetDemoClassifications,
} from './demo-classification-reset';
import { Optional, Inject, forwardRef } from '@nestjs/common';
import { ClassificationPreviewService } from '../classification-preview/preview.service';
import { hasDebitCardEvidence, MONTHLY_CARD_CHARGE } from '../transactions/card-charge';
import { categoryMatchesPurpose } from '../classification-preview/category-preview.domain';
import { AnnualReport, AnnualReportStatus } from '../annual-report/annual-report.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { APPROVED_BUSINESS_PREFIX } from '../agent-onboarding/setup.domain';
import { setupReportingMissing } from '../agent-onboarding/setup.domain';
import { ACTIVE_SETUP_SOURCE_SQL } from '../agent-onboarding/source-activity';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager, In, QueryRunner } from 'typeorm';
import { AgentHarnessUser } from '../agent-harness/agent-harness.service';
import { AgentDomainService } from '../agent-harness/agent-domain.service';
import {
  AgentClassificationService,
  buildAgentClassificationDto,
} from '../agent-harness/agent-classification.service';
import { CatalogContextService } from '../bookkeeping/catalog-context.service';
import { CatalogService } from '../bookkeeping/catalog.service';
import { BillingService } from '../billing/services/billing.service';
import { ApprovalStatus, ExpenseReportScope, ModuleName, VAT_RATES } from '../enum';
import { User } from '../users/user.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { ClassifiedTransactions } from '../transactions/classified-transactions.entity';
import { TransactionProcessingService } from '../transactions/transaction-processing.service';
import { decode, ProfileRow } from '../agent-onboarding/onboarding.domain';
import {
  assertSelf,
  automationMissing,
  fingerprint,
} from './auto-classification.policy';
import { AutoClassificationModel } from './auto-classification.model';

export const autoIdentity = (owner: string): AgentHarnessUser => ({
  firebaseId: owner,
  actorFirebaseId: owner,
  businessNumber: null,
  delegationScopes: [],
  isDelegatedAccess: false,
  isAdminImpersonation: false,
});
const lockName = 'keepintax:auto-classification:v1';

type OnboardingModelLabel = 'business' | 'private' | 'annual' | 'technical' | 'clarification';
export interface OnboardingResultRow {
  id: number;
  label: OnboardingModelLabel;
  merchantName: string;
  amount: number;
  ilsAmount?: number | null;
  taxPercent?: number;
  vatPercent?: number;
  currency: string | null;
  transactionDate: Date;
  paymentSource?: string | null;
  activityAt?: Date;
  saving: boolean;
  itemId?: string;
  category?: string;
  categoryId?: number;
  subCategory?: string;
  question?: string;
  clarificationGroupId?: string;
  recognized?: boolean;
}

interface OnboardingRecurringRule {
  leaderId: number;
  key: string;
  decision?: any;
  ruleId?: number;
}

interface DeferredOnboardingAnalysis {
  sessionKey?: string;
  window: OnboardingRange;
  runId: string;
  status: 'running' | 'complete' | 'failed';
  saving: boolean;
  rows: Map<number, OnboardingResultRow>;
  lastRowId?: number;
  more?: boolean;
  incomplete?: boolean;
  visited: Set<number>;
  progress: { total: number; completed: number };
  recurring?: Map<string, OnboardingRecurringRule>;
  ruleClaims?: OnboardingRuleClaims;
  writes: (() => Promise<unknown>)[];
}

function recognizedOnboardingCategory(category?: { isPrivate?: boolean; approvalStatus?: ApprovalStatus; account?: { isActive?: boolean; recognitionType?: string; reportScope?: string; taxPercent?: unknown; vatPercent?: unknown } | null }) {
  return !!category && !category.isPrivate && category.approvalStatus === ApprovalStatus.APPROVED &&
    !!category.account?.isActive && category.account.recognitionType === 'RECOGNIZED' &&
    category.account.reportScope === 'pnl' &&
    (Number(category.account.taxPercent) > 0 || Number(category.account.vatPercent) > 0);
}

const defaultQuestion = 'האם התנועה עסקית או פרטית, ואיזו קטגוריה מתאימה לה?';
// Old review records and exhausted answers stay in the normal unclassified list only.
const closedKinds = ['manual', 'unclassified', 'technical'];
const visibleOutcome = (alias: '' | 'i.' = '') =>
  `COALESCE(JSON_UNQUOTE(JSON_EXTRACT(${alias}display_json,'$.clarificationKind')),'') NOT IN ('manual','unclassified','technical') AND ${alias}state <> 'failed'`;
const unresolvedReason = 'לא ניתן היה להשלים את הסיווג לאחר קבלת התשובה.';
const invalidReason = 'לא התקבלה הצעת סיווג תקינה לאחר ניסיון חוזר.';

@Injectable()
export class AutoClassificationService {
  private busy = false;
  private readonly continuationWakeups = new Set<string>();
  private readonly initialOnboardingDispatches = new Map<string, { business: string; telemetry: ClassificationTelemetry; analysis: DeferredOnboardingAnalysis }>();
  private readonly onboardingAnalyses = new Map<string, DeferredOnboardingAnalysis>();
  private readonly pendingOnboardingResults = new Map<string, Map<number, OnboardingResultRow>>();
  private readonly logger = new Logger(AutoClassificationService.name);
  constructor(
    private readonly db: DataSource,
    private readonly domain: AgentDomainService,
    private readonly classification: AgentClassificationService,
    private readonly processing: TransactionProcessingService,
    private readonly catalog: CatalogService,
    private readonly catalogContext: CatalogContextService,
    private readonly billing: BillingService,
    private readonly model: AutoClassificationModel,
    @Optional()
    @Inject(forwardRef(() => ClassificationPreviewService))
    private readonly preview?: ClassificationPreviewService,
  ) {}
  private importSubscription?: Subscription;

  onModuleInit() {
    this.importSubscription = transactionImports.subscribe(owner => {
      this.continuationWakeups.add(owner);
      this.dispatchContinuation();
    });
  }

  onModuleDestroy() {
    this.importSubscription?.unsubscribe();
  }

  private async check(user: AgentHarnessUser) {
    assertSelf(user);
    await this.domain.assertAiAccess(user);
  }
  private async connected(owner: string) {
    const row = await this.db
      .getRepository(User)
      .findOne({ where: { firebaseId: owner } });
    return (
      !!row?.hasOpenBanking &&
      (await this.billing.hasModuleAccess(
        owner,
        ModuleName.OPEN_BANKING,
        false,
        false,
      ))
    );
  }
  async profile(
    owner: string,
    business: string,
    manager: Pick<EntityManager, 'query'> = this.db,
    lock = false,
  ) {
    // The business number is unique. Lock the reporting settings alongside the
    // profile on every guarded write; a missing registration still fails closed.
    const rows: (ProfileRow & { businessType?: string; vatReportingType?: string })[] = lock
      ? await manager.query(
          `SELECT p.*,b.businessType,b.vatReportingType FROM agent_onboarding_profiles p
           LEFT JOIN business b ON b.firebaseId=? AND b.businessNumber=?
           WHERE p.owner_uid=? AND p.scope_key IN ('',?) ORDER BY p.scope_key FOR UPDATE`,
          [owner, business, owner, business],
        )
      : await manager.query(
          "SELECT * FROM agent_onboarding_profiles WHERE owner_uid=? AND scope_key IN ('',?) ORDER BY scope_key",
          [owner, business],
        );
    rows.forEach((r) => (r.field_states = decode(r.field_states)));
    const person = rows.find((r) => r.scope_key === ''),
      work = rows.find((r) => r.scope_key === business);
    const registration = lock ? work : (await manager.query(
      'SELECT businessType,vatReportingType FROM business WHERE firebaseId=? AND businessNumber=?',
      [owner, business],
    ))[0];
    const supplementalFacts = work
      ? await manager.query(
          "SELECT f.id,f.scope_kind,f.field_key,f.status,f.statement,f.value_text FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=? AND p.scope_key=? AND f.status='active' AND f.field_key IS NULL" +
            (lock ? ' FOR UPDATE' : ''),
          [owner, business],
        )
      : [];
    return {
      missing: [
        ...automationMissing(person, work),
        ...setupAdditionalMissing(setupAdditionalFromFacts(supplementalFacts)),
        ...setupReportingMissing(
          registration?.businessType,
          registration?.vatReportingType,
        ),
      ],
      version: fingerprint([
        supplementalFacts.map((f: any) => [f.id, f.statement, f.value_text]),
        rows.map((r) => [r.scope_key, r.version, r.field_states]),
        registration?.businessType,
        registration?.vatReportingType,
      ]),
      context: { personal: person?.story ?? '', business: work?.story ?? '' },
    };
  }
  async status(user: AgentHarnessUser) {
    await this.check(user);
    const owner = user.firebaseId;
    const prefs = await this.db.query(
      'SELECT * FROM agent_auto_preferences WHERE owner_uid=?',
      [owner],
    );
    const businesses = await this.domain.ownerBusinesses(user);
    const readiness = [];
    for (const b of businesses)
      readiness.push({
        number: b.businessNumber,
        name: b.businessName || b.businessNumber,
        missing: (await this.profile(owner, b.businessNumber)).missing,
      });
    const unlinked = await this.db.query(
      'SELECT id,sourceName,sourceType,connectionRole FROM source s WHERE s.userId=? AND s.billId IS NULL AND ' +
        ACTIVE_SETUP_SOURCE_SQL +
        ' ORDER BY id',
      [owner],
    );
    const bills = await this.db.query(
      'SELECT id,billName,businessNumber FROM bill WHERE userId=? ORDER BY id',
      [owner],
    );
    const counts = await this.db.query(
      'SELECT state,COUNT(*) AS count FROM agent_auto_items WHERE owner_uid=? AND ' + visibleOutcome() + ' GROUP BY state',
      [owner],
    );
    const pending = await this.db.query(
      `SELECT COUNT(*) AS count FROM full_transactions_cache c LEFT JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
      WHERE c.userId=? AND c.amount<0 AND c.confirmed=false AND c.isLocked=false AND c.billId IS NOT NULL AND (c.category IS NULL OR c.category='') AND s.classificationType IS NULL`,
      [owner],
    );
    return {
      available: true,
      classificationStarted: Number(prefs[0]?.classification_started) === 1,
      connected: await this.connected(owner),
      businesses: readiness,
      unlinked,
      bills,
      counts,
      pending: Number(pending[0]?.count ?? 0),
      lastError: prefs[0]?.last_error ?? null,
    };
  }
  async start(user: AgentHarnessUser, onboardingBusiness?: string, telemetry?: ClassificationTelemetry, window?: OnboardingRange) {
    await this.check(user);
    let sessionKey: string | undefined;
    const explicit = !!onboardingBusiness && !!telemetry;
    const webinar = onboardingDemoKey(user.firebaseId) && await verifiedDemoOwner(this.db, user.firebaseId, onboardingBusiness);
    const nextScan = webinar ? 'DATE_ADD(NOW(3),INTERVAL 3 MINUTE)' : 'NOW(3)';
    const update = async (db: DataSource | EntityManager) => {
      if (explicit) {
        await db.getRepository(User).findOne({
          where: { firebaseId: user.firebaseId }, lock: { mode: 'pessimistic_write' },
        });
        const unassigned = await db.query(
          `SELECT s.id FROM source s LEFT JOIN bill b ON b.id=s.billId AND b.userId=s.userId
           WHERE s.userId=? AND ${ACTIVE_SETUP_SOURCE_SQL}
             AND (b.id IS NULL OR b.usageType NOT IN ('home','mixed','business')
               OR (b.usageType <> 'home' AND NOT EXISTS (
                 SELECT 1 FROM business work WHERE work.firebaseId=s.userId AND work.businessNumber=b.businessNumber
               )))
           LIMIT 1`,
          [user.firebaseId],
        );
        if (unassigned.length) throw new ConflictException('יש לשייך את כל אמצעי התשלום המחוברים לפני הפעלת הסיווג');
        // A historical scheduler row can also come from a dismissed dialog.
        // Verify this business again under lock before recording its first start.
        if (!(await this.readyForClassification(user.firebaseId, onboardingBusiness, db, true)))
          throw new ConflictException('יש לאשר את הבנת העסק ולהשלים את פרטי החובה');
      }
      const result = await db.query(
        'UPDATE agent_auto_preferences SET scan_cursor=0,next_scan_at=' + nextScan +
          (explicit ? ',classification_started=true' : '') +
          ' WHERE owner_uid=?' + (explicit ? '' : ' AND classification_started=true'),
        [user.firebaseId],
      );
      if (!result.affectedRows)
        throw new ConflictException('יש ללחוץ על ״התחל סיווג״ בתהליך ההיכרות');
      if (onboardingBusiness && telemetry) {
        if (!onboardingDemoKey(user.firebaseId) && !experimentRun(user.firebaseId)) {
          const session = await readOnboarding(db, user.firebaseId, true);
          if (session?.state === 'setup') {
            sessionKey = session.key;
            if (session.saving && session.savingRun !== telemetry.runId)
              throw new ConflictException('הסיווג הקודם עדיין נשמר');
            await patchOnboarding(db, user.firebaseId, session.key, {
              business: onboardingBusiness, savingRun: telemetry.runId, saving: true, savingFailed: false,
              ...(window ? {startDate: window.from, endDate: window.to} : {}),
            });
          }
        }
        await appendClassificationAudit(db, {
          owner: user.firebaseId, runId: telemetry.runId, business: onboardingBusiness, event: 'queued',
        });
      }
    };
    if (onboardingBusiness && telemetry) await this.db.transaction(update);
    else await update(this.db);
    if (onboardingBusiness && !onboardingDemoKey(user.firebaseId) && !experimentRun(user.firebaseId)) {
      const trace = telemetry ?? new ClassificationTelemetry('explicit');
      const previous = this.initialOnboardingDispatches.get(user.firebaseId);
      const key = JSON.stringify([user.firebaseId, onboardingBusiness]);
      const analysis: DeferredOnboardingAnalysis = {
        sessionKey, window: window ?? onboardingWindow(),
        runId: trace.runId, status: 'running', saving: false, rows: new Map(), visited: new Set(), writes: [],
        progress: { total: 0, completed: 0 },
      };
      this.onboardingAnalyses.delete(key);
      this.onboardingAnalyses.set(key, analysis);
      if (this.onboardingAnalyses.size > 100)
        this.onboardingAnalyses.delete(this.onboardingAnalyses.keys().next().value!);
      this.initialOnboardingDispatches.set(user.firebaseId, { business: onboardingBusiness, telemetry: trace, analysis });
      trace.announce();
      if (previous) {
        emitClassification({ event: 'superseded', runId: previous.telemetry.runId, origin: 'explicit' });
        await appendClassificationAudit(this.db, {
          owner: user.firebaseId, business: previous.business, runId: previous.telemetry.runId, event: 'superseded',
        }).catch(() => this.logger.warn('CLASSIFICATION_SUPERSESSION_AUDIT_UNAVAILABLE'));
      }
    }
    // Start the requested owner now; the interval remains restart/retry recovery.
    if (webinar) {
      // The importing server owns the matching fixture revision. Keep its wakeup
      // even when another local run is still draining.
      this.continuationWakeups.add(user.firebaseId);
      this.dispatchContinuation();
    } else void this.tick(user.firebaseId).catch(() =>
      this.logger.warn('AUTO_CLASSIFICATION_DISPATCH_FAILED'),
    );
    return {
      queued: true,
      message: 'הסיווג נוסף לתור. התקדמות ובירורים מופיעים בדף הבית.',
    };
  }
  async inbox(user: AgentHarnessUser, before?: string, unreadOnly = false) {
    await this.check(user);
    let cursor: { time: string; id: string } | null = null;
    if (before) {
      try {
        cursor = JSON.parse(Buffer.from(before, 'base64url').toString('utf8'));
      } catch {
        throw new BadRequestException();
      }
      if (
        !cursor ||
        typeof cursor.id !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(cursor.id) ||
        !Number.isFinite(new Date(cursor.time).getTime())
      )
        throw new BadRequestException();
    }
    const unreadFilter = visibleOutcome() + " AND read_at IS NULL AND state IN ('waiting','classified')";
    const historyFilter = visibleOutcome() + " AND state IN ('waiting','classified','resolved')";
    const rows = await this.db.query(
      `SELECT id,external_id,business_number,state,reason,question,display_json,category,sub_category,read_at,updated_at FROM agent_auto_items WHERE owner_uid=? AND ${unreadOnly ? unreadFilter : historyFilter} ${
        cursor ? 'AND (updated_at < ? OR (updated_at = ? AND id < ?))' : ''
      } ORDER BY updated_at DESC,id DESC LIMIT 51`,
      cursor
        ? [
            user.firebaseId,
            new Date(cursor.time),
            new Date(cursor.time),
            cursor.id,
          ]
        : [user.firebaseId],
    );
    const unread = await this.db.query(
      `SELECT COUNT(*) AS count FROM agent_auto_items WHERE owner_uid=? AND ${unreadFilter}`,
      [user.firebaseId],
    );
    return {
      items: await this.hydrateNotices(user.firebaseId, rows.slice(0, 50)),
      unread: Number(unread[0].count),
      hasMore: rows.length > 50,
      nextCursor:
        rows.length > 50
          ? Buffer.from(
              JSON.stringify({ time: rows[49].updated_at, id: rows[49].id }),
            ).toString('base64url')
          : null,
    };
  }
  async notice(user: AgentHarnessUser, id: string) {
    await this.check(user);
    const [row] = await this.db.query(
      'SELECT * FROM agent_auto_items WHERE id=? AND owner_uid=?',
      [id, user.firebaseId],
    );
    if (!row || row.state === 'failed' || closedKinds.includes(decode(row.display_json)?.clarificationKind)) throw new NotFoundException();
    const [notice] = await this.hydrateNotices(user.firebaseId, [row]);
    return { ...notice, answer: undefined };
  }
  private async hydrateNotices(owner: string, rows: any[]) {
    const missing = rows.filter(
      (r) => !decode(r.display_json)?.paymentIdentifier,
    );
    const sources = missing.length
      ? await this.db.query(
          `SELECT c.externalTransactionId,c.paymentIdentifier,s.sourceName,s.sourceType,s.connectionRole
       FROM full_transactions_cache c LEFT JOIN source s ON s.id=c.sourceRecordId AND s.userId=c.userId
       WHERE c.userId=? AND c.externalTransactionId IN (${missing
         .map(() => '?')
         .join(',')})`,
          [owner, ...missing.map((r) => r.external_id)],
        )
      : [];
    return rows.map((row) => {
      const { continuation: _privateDraft, clarificationKind, ...display } = decode(row.display_json);
      const source = sources.find(
        (s) => s.externalTransactionId === row.external_id,
      );
      return {
        ...row,
        external_id: undefined,
        display_json: undefined,
        display: {
          ...display,
          paymentIdentifier:
            display.paymentIdentifier ||
            source?.sourceName ||
            source?.paymentIdentifier ||
            null,
          paymentType: display.paymentType || source?.sourceType || null,
          paymentRole: display.paymentRole || source?.connectionRole || null,
        },
      };
    });
  }
  async read(user: AgentHarnessUser, id: string) {
    await this.check(user);
    await this.db.query(
      'UPDATE agent_auto_items SET read_at=NOW(3) WHERE id=? AND owner_uid=?',
      [id, user.firebaseId],
    );
    return { ok: true };
  }
  private async continuationAccess(user: AgentHarnessUser, business: string) {
    await this.check(user);
    if (typeof business !== 'string' || !business.trim() || business.length > 32)
      throw new BadRequestException('נדרש עסק');
    await this.domain.resolveBusiness(user, business);
    if (!(await this.connected(user.firebaseId))) throw new ForbiddenException('BANKING_REQUIRED');
  }

  async continuation(user: AgentHarnessUser, business: string, details: boolean, range?: string) {
    await this.continuationAccess(user, business);
    const owner = user.firebaseId;
    const analysis = this.onboardingAnalyses.get(JSON.stringify([owner, business]));
    const rows = await readItems(this.db, owner, business, undefined, range);
    const labels = details && onboardingDemoKey(owner) === 'licensed'
      ? await webinarDisplayLabels(this.db, owner, business, rows.map(row => row.merchant)) : undefined;
    return {
      ...overview(rows, details, labels?.group),
      active: analysis?.status === 'running' || !!analysis?.saving,
    };
  }

  async changeContinuation(user: AgentHarnessUser, business: string, action: 'draft'|'submit', body?: Change | Submission, range?: string) {
    const change = async () => {
      await this.continuationAccess(user, business);
      const owner = user.firebaseId;
      return this.db.transaction(async manager => {
        const account = await manager.getRepository(User).findOne({
          where: { firebaseId: owner }, lock: { mode: 'pessimistic_write' },
        });
        if (!account?.hasOpenBanking) throw new ForbiddenException('BANKING_REQUIRED');
        if (action === 'draft') return saveDraft(manager, owner, business, body as Change, range);
        const [pref] = await manager.query(
          'SELECT version FROM agent_auto_preferences WHERE owner_uid=? AND classification_started=true FOR UPDATE', [owner]);
        if (!pref || !(await this.readyForClassification(owner, business, manager, true)))
          throw new ConflictException('AUTOMATION_NOT_READY');
        if (overview(await readItems(manager, owner, business), false).batch?.pending)
          throw new ConflictException('ALREADY_RUNNING');
        return queueAnswers(manager, owner, business, body as Submission, () => this.catalogFor(owner, business), range);
      });
    };
    if (action === 'draft') return change();
    const start = Date.now();
    try {
      const result = await change();
      if ('run' in result) {
        emitClassification({
          event: 'continuation_queued', action, batchId: result.run, queued: result.queued,
          skipped: result.skipped, elapsedMs: Date.now() - start, pid: process.pid,
        });
        this.continuationWakeups.add(user.firebaseId);
        this.dispatchContinuation();
      }
      return result;
    } catch (error) {
      emitClassification({ event: 'continuation_rejected', action, failure: diagnosticCode(error), pid: process.pid });
      throw error;
    }
  }

  async reply(user: AgentHarnessUser, id: string, answer: string) {
    await this.check(user);
    if (typeof answer !== 'string' || !answer.trim() || answer.length > 2000)
      throw new BadRequestException('יש לכתוב תשובה עד 2000 תווים');
    await this.db.transaction(async (manager) => {
      await manager.getRepository(User).findOne({
        where: { firebaseId: user.firebaseId },
        lock: { mode: 'pessimistic_write' },
      });
      const [pref] = await manager.query(
        'SELECT version FROM agent_auto_preferences WHERE owner_uid=? AND classification_started=true FOR UPDATE',
        [user.firebaseId],
      );
      if (!pref)
        throw new ConflictException('יש ללחוץ על ״התחל סיווג״ בתהליך ההיכרות');
      const result = await manager.query(
        `UPDATE agent_auto_items SET display_json=JSON_REMOVE(display_json,'$.continuation'),answer=?,state='pending',attempts=0,retry_at=NULL,read_at=NOW(3),updated_at=NOW(3) WHERE id=? AND owner_uid=? AND state='waiting' AND ${visibleOutcome()}`,
        [answer.trim(), id, user.firebaseId],
      );
      if (!result.affectedRows)
        throw new ConflictException('ההודעה השתנתה, יש לרענן');
      await manager.query(
        'UPDATE agent_auto_preferences SET scan_cursor=0,next_scan_at=NOW(3) WHERE owner_uid=?',
        [user.firebaseId],
      );
    });
    if (onboardingDemoKey(user.firebaseId)) {
      this.continuationWakeups.add(user.firebaseId);
      this.dispatchContinuation();
    }
    return { queued: true };
  }
  private dispatchContinuation() {
    if (this.busy) return;
    const owner = this.continuationWakeups.values().next().value;
    if (owner === undefined) return;
    this.continuationWakeups.delete(owner);
    // The committed queue remains discoverable by polling if another instance holds the lock.
    void this.tick(owner).catch(() => this.logger.warn('AUTO_CLASSIFICATION_DISPATCH_FAILED'));
  }

  // Recover committed cache/source changes after missed notifications or restarts.
  // One global MySQL advisory lock bounds model concurrency across all backend instances.
  @Interval(15000)
  async tick(requestedOwner?: string) {
    if (this.busy) return;
    const runner = this.db.createQueryRunner();
    this.busy = true;
    let locked = false;
    let claimedAnalysis: DeferredOnboardingAnalysis | undefined;
    let claimedOwner: string | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    try {
      await runner.connect();
      locked =
        Number(
          (
            await runner.query(onboardingDemoKey(requestedOwner)
              ? 'SELECT GET_LOCK(?,120) AS acquired'
              : 'SELECT GET_LOCK(?,0) AS acquired', [lockName])
          )[0]?.acquired,
        ) === 1;
      if (!locked) return;
      const timingOwners = experimentReadyOwners();
      if (timingOwners && !timingOwners.length) return;
      if (
        requestedOwner &&
        timingOwners &&
        !timingOwners.includes(requestedOwner)
      )
        return;
      const prefs = requestedOwner
        ? await this.db.query(
            'SELECT * FROM agent_auto_preferences WHERE classification_started=true AND owner_uid=? LIMIT 1',
            [requestedOwner],
          )
        : timingOwners
        ? await this.db.query(
            'SELECT * FROM agent_auto_preferences WHERE classification_started=true AND next_scan_at<=NOW(3) AND owner_uid IN (' +
              timingOwners.map(() => '?').join(',') +
              ') ORDER BY next_scan_at,owner_uid LIMIT 1',
            timingOwners,
          )
        : await this.db.query(
            'SELECT * FROM agent_auto_preferences WHERE classification_started=true AND next_scan_at<=NOW(3) ORDER BY next_scan_at,owner_uid LIMIT 1',
          );
      if (!prefs.length) return;
      const pref = prefs[0],
        owner = pref.owner_uid;
      // The DB lock serializes recovery across instances. A lost in-memory queue
      // is rebuilt only for the original owner, window and classification run.
      const session = !onboardingDemoKey(owner) && !experimentRun(owner)
        ? await readOnboarding(this.db, owner) : null;
      let onboarding = this.initialOnboardingDispatches.get(owner);
      if (onboarding?.analysis.sessionKey && (!session?.saving ||
          session.key !== onboarding.analysis.sessionKey || session.savingRun !== onboarding.analysis.runId)) {
        this.initialOnboardingDispatches.delete(owner);
        onboarding.analysis.status = 'failed';
        onboarding = undefined;
      }
      if (!onboarding && session?.saving && session.savingRun) {
        const analysis: DeferredOnboardingAnalysis = {
          sessionKey: session.key, runId: session.savingRun, status: 'running', saving: false,
          window: {from: session.startDate, to: session.endDate}, rows: new Map(),
          visited: new Set(), writes: [], progress: { total: 0, completed: 0 },
        };
        this.onboardingAnalyses.set(JSON.stringify([owner, session.business]), analysis);
        onboarding = {business: session.business, telemetry: new ClassificationTelemetry('explicit', session.savingRun), analysis};
      }
      claimedOwner = owner;
      const lease = onboarding?.analysis;
      if (lease?.sessionKey) {
        const sessionKey = lease.sessionKey;
        heartbeat = setInterval(() => void patchOnboarding(this.db, owner, sessionKey,
          {saving: true}, lease.runId).catch(() => this.logger.warn('ONBOARDING_SAVE_HEARTBEAT_FAILED')), 60_000);
      }
      claimedAnalysis = onboarding?.analysis;
      const onboardingBusiness = onboarding?.business;
      this.initialOnboardingDispatches.delete(owner);
      onboarding?.telemetry.claim();
      // Fair rotation is reserved before slow work; no per-user unbounded drain.
      await this.db.query(
        'UPDATE agent_auto_preferences SET next_scan_at=DATE_ADD(NOW(3),INTERVAL 15 SECOND) WHERE owner_uid=?',
        [owner],
      );
      try {
        // Keep the persisted schedule intact for later. Explicit onboarding
        // dispatches (including recovered dispatches) own their bounded window.
        if (!onboarding && !onboardingDemoKey(owner) && await onboardingIsolated(this.db, owner)) return;
        try {
          await this.domain.assertAiAccess(autoIdentity(owner));
        } catch (error) {
          if (!(error instanceof ForbiddenException)) throw error;
          await this.pause(owner, 'AI_MODULE_REQUIRED');
          return;
        }
        if (!(await this.connected(owner))) {
          await this.pause(owner, 'BANKING_REQUIRED');
          return;
        }
        const demo = await verifiedDemoOwner(this.db, owner);
        if (demo) {
          // Manual classification is performed by the normal transaction screen.
          // Retire an outstanding question once that owner has made a choice.
          await this.db.query(
            `UPDATE agent_auto_items i JOIN slim_transactions s
               ON s.userId=i.owner_uid AND s.externalTransactionId=i.external_id
              SET i.state='resolved', i.question=NULL, i.reason='התנועה סווגה ידנית',
                  i.read_at=COALESCE(i.read_at,NOW(3)),i.updated_at=NOW(3)
              WHERE i.owner_uid=? AND i.state IN ('waiting','pending','retry','failed')
                AND s.classificationType IS NOT NULL AND s.classificationSource='USER'`,
            [owner],
          );
        }
        if (this.preview) {
          const approved = await this.db.query(
            "SELECT p.scope_key,MAX(f.value_text) AS value_text FROM agent_onboarding_profiles p JOIN agent_onboarding_facts f ON f.profile_id=p.id WHERE p.owner_uid=? AND p.scope_key<>'' AND f.status='active' AND f.statement LIKE ? GROUP BY p.scope_key ORDER BY p.scope_key LIMIT 10",
            [owner, APPROVED_BUSINESS_PREFIX + '%'],
          );
          if (approved.length || onboardingBusiness) {
            for (const entry of approved) {
              if (!entry.value_text || (onboardingBusiness && entry.scope_key !== onboardingBusiness))
                continue;
              // Explicit onboarding drains eligible imported rows even
              // after the background admission deadline would have elapsed.
              const deadline = onboardingBusiness ? Infinity : Date.now() + 120_000;
              const options = onboardingBusiness && process.env.DB_DATABASE === 'keepintax-dev'
                ? { groundedResponse: true, overlapOutcomeChecks: true, groupRunner: runner }
                : { groupRunner: runner };
              const analysis = onboarding?.analysis;
              const run = async () => {
                try {
                  let batches = 0;
                  for (; batches < 20 && Date.now() < deadline; batches++) {
                    if (!(await this.processApprovedBatch(
                      owner, entry.scope_key, Number(pref.version), deadline, options, analysis,
                    ))) break;
                    classificationTelemetry()?.count('completed_batches');
                    if (analysis?.more === false) break;
                  }
                  if (analysis) {
                    analysis.incomplete ||= batches === 20;
                    analysis.status = 'complete';
                    analysis.saving = analysis.writes.length > 0;
                    emitClassification({ event: 'analysis_finished', runId: analysis.runId, rows: analysis.rows.size, incomplete: analysis.incomplete });
                    if (analysis.saving) emitClassification({ event: 'saving_started', runId: analysis.runId });
                    for (const write of analysis.writes) {
                      try { await write(); }
                      catch {
                        analysis.incomplete = true;
                        classificationTelemetry()?.count('write_errors');
                      }
                    }
                    analysis.incomplete ||= analysis.progress.completed < analysis.progress.total;
                  }
                } catch (error) {
                  if (analysis) analysis.status = 'failed';
                  throw error;
                } finally {
                  if (analysis) {
                    analysis.saving = false;
                    analysis.writes.length = 0;
                    analysis.rows.clear();
                    analysis.visited.clear();
                    analysis.recurring?.clear();
                    await analysis.ruleClaims?.close();
                    analysis.ruleClaims = undefined;
                  }
                }
              };
              const trace = onboarding?.telemetry ?? new ClassificationTelemetry('background');
              const audit = { owner, business: entry.scope_key, runId: trace.runId };
              const started = trace.clock();
              let outcome = 'failed';
              // Idle background scans create no run history.
              if (onboarding) await appendClassificationAudit(this.db, { ...audit, event: 'started' });
              try {
                await trace.run(run, this.initialOnboardingDispatches.size);
                outcome = analysis?.incomplete ? 'partial' : 'complete';
              } finally {
                if (onboarding || trace.hasWork() || outcome === 'failed') {
                  await appendClassificationAudit(this.db, {
                    ...audit, event: 'finished', outcome, elapsedMs: trace.clock() - started,
                  });
                }
              }
            }
            return;
          }
        }
        // Synthetic accounts without approved understanding must wait, never
        // fall back to the legacy model or infer readiness from registration.
        if (demo) return;
        const handled = await this.db.query(
          `SELECT i.id FROM agent_auto_items i JOIN slim_transactions s ON s.userId=i.owner_uid AND s.externalTransactionId=i.external_id
          WHERE i.owner_uid=? AND s.classificationType IS NOT NULL AND i.state IN ('pending','retry','waiting','failed') ORDER BY i.id LIMIT 100`,
          [owner],
        );
        if (handled.length)
          await this.db.query(
            `UPDATE agent_auto_items SET state='resolved',question=NULL,reason='התנועה כבר סווגה במערכת. הבירור נסגר.',read_at=COALESCE(read_at,NOW(3)),updated_at=NOW(3)
          WHERE owner_uid=? AND id IN (${handled
            .map(() => '?')
            .join(
              ',',
            )}) AND state IN ('pending','retry','waiting','failed')`,
            [owner, ...handled.map((row) => row.id)],
          );
        const ids = await this.db.query(
          `SELECT c.id FROM full_transactions_cache c
          LEFT JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
          LEFT JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId
          WHERE c.userId=? AND c.id>? AND c.amount<0 AND c.confirmed=false AND c.isLocked=false AND c.billId IS NOT NULL
          AND (c.category IS NULL OR c.category='') AND s.classificationType IS NULL
          AND (i.id IS NULL OR (i.state IN ('pending','retry') AND (i.retry_at IS NULL OR i.retry_at<=NOW(3))))
          ORDER BY c.id LIMIT 10`,
          [owner, pref.scan_cursor],
        );
        await withDiagnosticRun(async () => {
          let models = 0;
          for (const { id } of ids) {
            const result = await this.process(owner, id, Number(pref.version));
            if (result === 'model') models++;
            await this.db.query(
              'UPDATE agent_auto_preferences SET scan_cursor=?,last_error=NULL WHERE owner_uid=? AND version=?',
              [id, owner, pref.version],
            );
            if (models >= 3) break;
          }
        });
        if (!ids.length)
          await this.db.query(
            'UPDATE agent_auto_preferences SET scan_cursor=0 WHERE owner_uid=? AND version=?',
            [owner, pref.version],
          );
      } catch (error) {
        emitClassification({ event: 'worker_error', failure: diagnosticCode(error), pid: process.pid });
        await this.pause(owner, 'RETRY_REQUIRED');
        this.logger.warn('AUTO_CLASSIFICATION_RETRY_REQUIRED'); // no profile/payment text in logs
      }
    } catch (error) {
      this.logger.warn('AUTO_CLASSIFICATION_WORKER_UNAVAILABLE ' + diagnosticCode(error));
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      if (claimedAnalysis?.status === 'running') claimedAnalysis.status = 'failed';
      if (claimedOwner && claimedAnalysis?.sessionKey) {
        await patchOnboarding(this.db, claimedOwner, claimedAnalysis.sessionKey, {
          saving: false, savingRun: null,
          savingFailed: claimedAnalysis.status !== 'complete' || !!claimedAnalysis.incomplete,
        }, claimedAnalysis.runId).catch(() => this.logger.warn('ONBOARDING_SAVE_FINALIZE_FAILED'));
      }
      if (locked)
        await runner
          .query('SELECT RELEASE_LOCK(?)', [lockName])
          .catch(() => undefined);
      await runner.release().catch(() => undefined);
      this.busy = false;
      this.dispatchContinuation();
    }
  }
  private async pause(owner: string, code: string) {
    await this.db.query(
      'UPDATE agent_auto_preferences SET last_error=?,next_scan_at=DATE_ADD(NOW(3),INTERVAL 60 SECOND) WHERE owner_uid=?',
      [code, owner],
    );
  }
  private async catalogFor(owner: string, business: string) {
    return (
      await this.catalog.getMergedExpenseCatalog(
        await this.catalogContext.forUser(owner, business),
      )
    ).filter(
      (r) =>
        r.isPrivate ||
        (!!r.account && r.approvalStatus === ApprovalStatus.APPROVED),
    );
  }
  /** Ignore a contrary SYSTEM suggestion, but keep the full rule list for
   * freshness checks and never replace the skipped rule. */
  private applicableRule(cache: FullTransactionCache, rules: ClassifiedTransactions[],
      usage: string, catalog: Awaited<ReturnType<AutoClassificationService['catalogFor']>>) {
    const rule = this.processing.automaticRule(cache, rules, usage === 'business' && Number(cache.amount) < 0);
    if (usage !== 'business' || !rule || rule.businessNumber && rule.businessNumber !== cache.businessNumber ||
        (rule.updatedBySource ?? rule.createdBySource) !== 'SYSTEM') return { rule, skipped: false };
    const target = catalog.find(c => rule.subCategoryId != null ? c.id === rule.subCategoryId :
      c.category.name === rule.category && c.name === rule.subCategory);
    const skipped = !!(rule.privateOverride || target?.isPrivate);
    return { rule: skipped ? null : rule, skipped };
  }
  private async rules(
    owner: string,
    cache: FullTransactionCache,
    manager: Pick<EntityManager, 'getRepository'> = this.db,
  ) {
    return manager.getRepository(ClassifiedTransactions).find({
      where: {
        userId: owner,
        billId: cache.billId,
        transactionName: cache.merchantName,
      },
      take: 1001,
      ...(manager !== this.db
        ? { lock: { mode: 'pessimistic_write' as const } }
        : {}),
    });
  }
  async process(
    owner: string,
    id: number,
    scheduleVersion: number,
    ruleOnly = false,
    onSaved?: () => void,
    onboardingRange?: OnboardingRange,
  ): Promise<'model' | 'skip'> {
    if (onboardingDemoKey(owner)) return 'skip';
    const user = autoIdentity(owner);
    await this.check(user);
    const cache = await this.db
      .getRepository(FullTransactionCache)
      .findOne({ where: { id, userId: owner } });
    if (
      !cache?.businessNumber || cache.classificationSource === 'USER' || cache.classificationType ||
      cache.category || cache.confirmed || cache.isLocked || !(Number(cache.amount) < 0) ||
      !cache.billId ||
      (onboardingRange && !transactionWithinWindow(cache.transactionDate, onboardingRange)) ||
      !experimentClassificationReady(owner, cache.businessNumber) ||
      !experimentIncludes(owner, cache.transactionDate)
    )
      return 'skip';
    const business = cache.businessNumber;
    await this.domain.resolveBusiness(user, business);
    const profile = await this.profile(owner, business);
    if (profile.missing.length) return 'skip';
    const source = await this.db.query(
      'SELECT s.id,s.sourceName,s.sourceType,s.connectionRole,b.usageType FROM source s JOIN user_source_sync_state us ON us.sourceRecordId=s.id AND us.userId=s.userId AND us.consentId IS NOT NULL JOIN bill b ON b.id=s.billId AND b.userId=s.userId WHERE s.id=? AND s.userId=? AND b.id=? AND b.businessNumber=? AND EXISTS (SELECT 1 FROM agent_auto_preferences pref WHERE pref.owner_uid=s.userId AND pref.classification_started=true)',
      [cache.sourceRecordId, owner, cache.billId, business],
    );
    if (!source.length) return 'skip';
    const usage = (
      { business: 'עסקית', home: 'פרטית', mixed: 'עסקית ופרטית' } as Record<
        string,
        string
      >
    )[source[0].usageType];
    const businessDefault = source[0].usageType === 'business';
    profile.context.business += businessDefault
      ? '\nהמשתמש הגדיר את החשבון כעסקי. ברירת המחדל להוצאות בחשבון היא עסקית.'
      : usage
      ? `\nהמשתמש הגדיר שהפעילות בחשבון הזה היא ${usage}. זהו הקשר לסיווג; מטרת כל רכישה עדיין מחייבת ראיות.`
      : '\nאופי הפעילות בחשבון לא הוגדר על ידי המשתמש. אין להסיק אותו משם החשבון.';
    await this.db.query(
      `INSERT IGNORE INTO agent_auto_items(id,owner_uid,external_id,business_number,display_json) VALUES (?,?,?,?,?)`,
      [
        randomUUID(),
        owner,
        cache.externalTransactionId,
        business,
        JSON.stringify({
          merchant: cache.merchantName,
          date: cache.transactionDate,
          amount: cache.amount,
          currency: cache.currency,
          account: cache.billName,
          paymentIdentifier: source[0].sourceName || cache.paymentIdentifier,
          paymentType: source[0].sourceType,
          paymentRole: source[0].connectionRole,
        }),
      ],
    );
    const [item] = await this.db.query(
      'SELECT * FROM agent_auto_items WHERE owner_uid=? AND external_id=?',
      [owner, cache.externalTransactionId],
    );
    if (!['pending', 'retry'].includes(item.state) || closedKinds.includes(decode(item.display_json)?.clarificationKind)) return 'skip';
    const audit = {
      owner, business, runId: diagnosticRunId() ?? randomUUID(),
      event: 'outcome' as const, transactionId: id,
    };
    classificationDiagnostic(owner, business)?.('worker.item', () => ({
      transactionId: id, externalId: cache.externalTransactionId, parentId: String(item.id), attempts: item.attempts,
    }));
    const askOrFinish = (reason: string, question: string, source: 'model' | 'system' = 'system') =>
      this.issue(item.id, item.answer ? unresolvedReason : reason, question, audit, item.answer ? 'system' : source, !!item.answer);
    const catalog = await this.catalogFor(owner, business);
    const rules = await this.rules(owner, cache);
    if (
      rules.length > 1000 ||
      !catalog.length ||
      catalog.length > 500 ||
      JSON.stringify(profile.context).length > 30000
    ) {
      await this.issue(item.id, 'המידע דורש בדיקה לפני יצירת כלל קבוע', null, audit, 'system', true);
      return 'skip';
    }
    const options = decode(item.display_json)?.continuation;
    const selectedId = options?.targetId;
    const reply = selectedId ? undefined : clarificationReply(item.answer);
    const dismissed = reply === 'dismiss';
    const otherId = dismissed ? miscellaneousId(catalog) : undefined;
    if (reply === 'unsure' || (dismissed && !otherId)) {
      await this.issue(item.id, unresolvedReason, null, audit, 'system', true);
      return 'skip';
    }
    const { rule: existing, skipped: skippedRule } = dismissed || options?.ruleMode === 'once'
      ? { rule: undefined, skipped: false }
      : this.applicableRule(cache, rules, source[0].usageType, catalog);
    const explicit = !!options?.ruleMode && !!item.answer;
    const once = skippedRule || dismissed || options?.ruleMode === 'once' ||
      (explicit && (!!existing || onboardingRuleGroupKey(cache) === null));
    const rule = dismissed || explicit ? undefined : existing;
    classificationDiagnostic(owner, business)?.('worker.rule_check', () => ({
      transactionId: id, externalId: cache.externalTransactionId, ruleId: rule?.id, ruleMatched: !!rule,
    }));
    if (!rule && !dismissed && ruleOnly) return 'skip';
    if (rule?.businessNumber && rule.businessNumber !== business) {
      await this.issue(item.id, 'קיים כלל המשייך את התנועה לעסק אחר', null, audit, 'system', true);
      return 'skip';
    }
    let chosen =
      selectedId ?? otherId ?? rule?.subCategoryId ??
      (rule
        ? catalog.find(
            (c) =>
              c.category.name === rule.category && c.name === rule.subCategory,
          )?.id
        : undefined);
    let reason = selectedId ? 'בחירת המשתמש' : dismissed ? dismissalReason : rule ? 'הוחל כלל סיווג קיים בהתאם לתנאים שלו.' : '';
    let usedModel = false;
    try {
      if (!rule && !dismissed && !selectedId) {
        usedModel = true;
        const history = await this.db.query(
          `SELECT s.category,s.subCategory,c.merchantName AS merchant,c.transactionDate AS date,s.classificationSource AS source
          FROM slim_transactions s INNER JOIN full_transactions_cache c
            ON c.userId=s.userId AND c.externalTransactionId=s.externalTransactionId
          WHERE s.userId=? AND s.businessNumber=? AND s.billId=? AND c.merchantName=? AND s.isRejected=false
          ORDER BY s.updatedAt DESC LIMIT 20`,
          [owner, business, cache.billId, cache.merchantName],
        );
        const decide = () => this.model.decide(
          {
            ...(businessDefault && { businessDefault, sourceType: source[0].sourceType }),
            profile: profile.context,
            transaction: {
              merchant: cache.merchantName,
              note: cache.note,
              date: cache.transactionDate,
              amount: cache.amount,
              currency: cache.currency,
            },
            history,
            answer: item.answer,
            categories: catalog.map((c) => ({
              id: c.id,
              category: c.category.name,
              name: c.name,
              private: c.isPrivate,
            })),
          },
          catalog.map((c) => c.id),
          { owner, actor: owner, business },
          String(item.id),
        );
        const attempt = async () => {
          try {
            const result = await withDiagnosticRun(decide, [id]);
            return result.invalidEvidence ? null : result;
          } catch (error) {
            if (error instanceof SyntaxError || ['INVALID_DECISION', 'MODEL_INCOMPLETE'].includes(error?.message))
              return null;
            throw error;
          }
        };
        const [permission] = await this.db.query(
          'SELECT * FROM agent_auto_preferences WHERE owner_uid=? AND classification_started=true', [owner],
        );
        if (!permission || Number(permission.version) !== scheduleVersion) return 'skip';
        let result = await attempt();
        if (!result && !item.answer) {
          await this.check(user);
          const [pref] = await this.db.query(
            'SELECT * FROM agent_auto_preferences WHERE owner_uid=? AND classification_started=true', [owner],
          );
          if (!pref || Number(pref.version) !== scheduleVersion) return 'skip';
          result = await attempt();
        }
        if (!result) {
          await this.issue(item.id, invalidReason, null, audit, 'system', true);
          return 'model';
        }
        if (result.kind === 'clarify') {
          await askOrFinish(result.reason, result.question, 'model');
          return 'model';
        }
        chosen = result.subCategoryId;
        reason = result.reason;
      }
      const target = catalog.find((c) => c.id === chosen);
      if (!target) {
        await this.issue(item.id, 'לכלל הקיים חסר סיווג זמין בקטלוג', null, audit, 'system', true);
        return usedModel ? 'model' : 'skip';
      }
      if (businessDefault && usedModel && target.isPrivate && !item.answer) {
        await askOrFinish('החשבון הוגדר כעסקי', 'מה נרכש בתשלום הזה?', 'model');
        return 'model';
      }
      const prepared = await this.classification.prepare(user, {
        businessNumber: business,
        externalTransactionId: cache.externalTransactionId,
        subCategoryId: target.id,
      });
      // Prepare still uses a signed snapshot for eligibility/display, but this separate
      // automated classification boundary does NOT pretend a chat card was approved.
      const dto = JSON.parse(JSON.parse(prepared.proposal).payload).dto;
      if (dismissed || rule?.privateOverride) dto.privateOverride = true;
      const label = target.account?.reportScope === ExpenseReportScope.TECHNICAL
        ? 'technical' : target.isPrivate || dto.privateOverride ? 'private' : 'business';
      await this.processing.classifyPendingForAgent(
        owner,
        cache.externalTransactionId,
        async (current, slim, manager) => {
          const [pref] = await manager.query(
            'SELECT * FROM agent_auto_preferences WHERE owner_uid=? AND classification_started=true' +
              (onboardingRange ? '' : ' AND NOT ' + onboardingBlockSql('agent_auto_preferences.owner_uid')) + ' FOR UPDATE',
            [owner],
          );
          const ownerRow = await manager.getRepository(User).findOne({
            where: { firebaseId: owner },
            lock: { mode: 'pessimistic_write' },
          });
          if (
            !pref ||
            Number(pref.version) !== scheduleVersion ||
            !ownerRow ||
            !(await this.billing.hasModuleAccess(
              owner,
              ModuleName.AI,
              false,
              false,
            )) ||
            !ownerRow?.hasOpenBanking ||
            !(await this.billing.hasModuleAccess(
              owner,
              ModuleName.OPEN_BANKING,
              false,
              false,
            ))
          )
            throw new ConflictException('CONSENT_CHANGED');
          const latest = await this.profile(owner, business, manager, true);
          if (latest.missing.length || latest.version !== profile.version)
            throw new ConflictException('PROFILE_CHANGED');
          const [linked] = await manager.query(
            'SELECT s.id,s.sourceType,b.usageType FROM source s JOIN user_source_sync_state us ON us.sourceRecordId=s.id AND us.userId=s.userId AND us.consentId IS NOT NULL JOIN bill b ON b.id=s.billId AND b.userId=s.userId WHERE s.id=? AND s.userId=? AND b.id=? AND b.businessNumber=? AND ' +
              ACTIVE_SETUP_SOURCE_SQL +
              ' FOR UPDATE',
            [current.sourceRecordId, owner, current.billId, business],
          );
          if (
            !linked || linked.sourceType !== source[0].sourceType ||
            (linked.usageType || 'unknown') !==
              (source[0].usageType || 'unknown') ||
            fingerprint(current) !== fingerprint(cache) ||
            (onboardingRange && !transactionWithinWindow(current.transactionDate, onboardingRange)) ||
            slim ||
            current.confirmed ||
            current.isLocked ||
            Number(current.amount) >= 0 ||
            current.category
          )
            throw new ConflictException('TRANSACTION_CHANGED');
          const nowRules = await this.rules(owner, current, manager);
          if (fingerprint(nowRules) !== fingerprint(rules))
            throw new ConflictException('RULE_CHANGED');
          const nowCatalog = await this.catalogFor(owner, business);
          if (fingerprint(nowCatalog) !== fingerprint(catalog))
            throw new ConflictException('CATALOG_CHANGED');
          await this.domain.resolveBusiness(user, business);
          const [liveItem] = await manager.query(
            'SELECT state FROM agent_auto_items WHERE id=? AND owner_uid=? FOR UPDATE',
            [item.id, owner],
          );
          if (!liveItem || !['pending', 'retry'].includes(liveItem.state))
            throw new ConflictException('ITEM_CHANGED');
          await manager.query(
            `UPDATE agent_auto_items SET state='classified',reason=?,question=NULL,category=?,sub_category=?,display_json=JSON_SET(COALESCE(display_json,JSON_OBJECT()),'$.onboardingModelLabel',?),read_at=NULL,updated_at=NOW(3),retry_at=NULL WHERE id=? AND owner_uid=?`,
            [reason, dto.category, dto.subCategory, label, item.id, owner],
          );
          return {
            dto, result: { status: 'classified' },
            afterClassification: appliedRule => appendClassificationAudit(manager, {
              ...audit, outcome: 'classified', subCategoryId: target.id,
              decision: {
                label,
                source: dismissed || selectedId ? 'system' : usedModel ? 'model' : 'rule', reason, question: null,
                ...(usedModel ? { modelReason: reason } : {}),
                rule: appliedRule,
              },
            }),
          };
        },
        once,
        once ? { oneTime: true } : { existingRuleId: rule?.id },
      );
      onSaved?.();
      classificationTelemetry()?.count('classified');
      classificationTelemetry()?.firstSave();
    } catch (error) {
      const permanent =
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        (error as { status?: number })?.status === 423;
      const reason = item.answer ? unresolvedReason : permanent
        ? 'הנתונים או ההרשאה השתנו. לא בוצע סיווג.'
        : 'הסיווג לא הושלם בגלל תקלה טכנית. לא נבחר סיווג חלופי.';
      await this.issue(item.id, reason, null, audit, 'system', true);
    }
    return usedModel ? 'model' : 'skip';
  }
  private async issue(
    id: string, reason: string, question: string | null,
    audit: { owner: string; business: string; runId: string; event: 'outcome'; transactionId: number },
    source: 'model' | 'system' = 'system',
    exhausted = false,
  ) {
    if (exhausted) question = null;
    await this.db.transaction(async (manager) => {
      const result = await manager.query(
        (exhausted
          ? "UPDATE agent_auto_items SET state='resolved',reason=?,question=?,read_at=NOW(3),retry_at=NULL,display_json=JSON_SET(COALESCE(display_json,JSON_OBJECT()),'$.clarificationKind','unclassified','$.onboardingModelLabel',NULL),"
          : "UPDATE agent_auto_items SET state='waiting',reason=?,question=?,read_at=NULL,display_json=JSON_SET(COALESCE(display_json,JSON_OBJECT()),'$.onboardingModelLabel','clarification','$.clarificationKind','question'),") +
          "updated_at=NOW(3) WHERE id=? AND owner_uid=? AND state IN ('pending','retry') AND EXISTS (SELECT 1 FROM agent_auto_preferences p WHERE p.owner_uid=agent_auto_items.owner_uid AND p.classification_started=true)",
        [reason, question, id, audit.owner],
      );
      if (result.affectedRows !== 1) return;
      await appendClassificationAudit(manager, {
        ...audit, outcome: exhausted ? 'unclassified' : 'waiting',
        decision: {
          label: exhausted ? null : 'clarification', source, reason, question,
          ...(source === 'model' ? { modelReason: reason, modelQuestion: question ?? undefined } : {}),
        },
      });
    });
  }
  private async readyForClassification(
    owner: string, business: string, db: DataSource | EntityManager, lock: boolean,
  ) {
    const [approved] = await db.query(
      "SELECT f.id FROM agent_onboarding_profiles p JOIN agent_onboarding_facts f ON f.profile_id=p.id WHERE p.owner_uid=? AND p.scope_key=? AND f.status='active' AND f.value_text IS NOT NULL AND f.statement LIKE ? LIMIT 1" +
        (lock ? ' FOR UPDATE' : ''),
      [owner, business, APPROVED_BUSINESS_PREFIX + '%'],
    );
    return !!approved && !(await this.profile(owner, business, db, lock)).missing.length;
  }
  async authorizeOnboarding(user: AgentHarnessUser, business: string) {
    await this.check(user);
    if (
      typeof business !== 'string' ||
      !business.trim() ||
      business.length > 32
    )
      throw new BadRequestException('נדרש עסק');
    await this.domain.resolveBusiness(user, business);
    if (!(await this.readyForClassification(user.firebaseId, business, this.db, false)))
      throw new ConflictException('יש לאשר את הבנת העסק ולהשלים את פרטי החובה');
    // Register the schedule before the bank import. Only onboarding/start can
    // record the first start, and refreshing this schedule cannot reset it.
    await this.db.transaction(async (manager) => {
      await manager.getRepository(User).findOne({
        where: { firebaseId: user.firebaseId },
        lock: { mode: 'pessimistic_write' },
      });
      await manager.query(
        'INSERT INTO agent_auto_preferences(owner_uid,version) VALUES (?,1) ON DUPLICATE KEY UPDATE scan_cursor=0,next_scan_at=NOW(3),last_error=NULL',
        [user.firebaseId],
      );
      // A demo imports multiple pages after setup. Reserve the first pass
      // for the explicit dispatch after all selected sources have arrived.
      if (onboardingDemoKey(user.firebaseId)) {
        await verifiedDemoOwner(manager, user.firebaseId, business);
        await manager.query(
          'UPDATE agent_auto_preferences SET next_scan_at=DATE_ADD(NOW(3),INTERVAL 3 MINUTE) WHERE owner_uid=?',
          [user.firebaseId],
        );
      }
    });
    return { scheduled: true };
  }
  async startOnboarding(user: AgentHarnessUser, business: string, runId?: string, requestId?: string) {
    if (typeof runId !== 'string' || !CLASSIFICATION_RUN_ID.test(runId))
      throw new BadRequestException('נדרשת לחיצה על התחל סיווג');
    const telemetry = new ClassificationTelemetry('explicit', runId);
    const owner = user.firebaseId;
    const audit = { owner, runId: telemetry.runId };
    emitClassification({ event: 'onboarding_start_requested', runId: telemetry.runId, requestId });
    try {
      await appendClassificationAudit(this.db, { ...audit, event: 'requested' });
      await this.check(user);
      await this.domain.resolveBusiness(user, business);
      if (!(await this.connected(owner))) {
        throw new ConflictException('נדרש חיבור פעיל לבנקאות פתוחה');
      }
      // Synthetic and development imports have their own readiness checks in the worker.
      const isolated = await verifiedDemoOwner(this.db, owner, business) || experimentRun(owner);
      const readiness = isolated
        ? { status: 'ready', window: this.pullWindow(owner) }
        : await this.readOnboardingBankReadiness(owner);
      if (!readiness.window)
        throw new ConflictException('משיכת תנועות הבנק טרם הושלמה או שאין תנועות זמינות לסיווג');
      releaseOnboardingClassification(owner);
      const dispatch = await this.start(user, business, telemetry, readiness.window);
      const completeImport = readiness.status === 'ready';
      emitClassification({ event: 'onboarding_start_ack', runId: telemetry.runId, requestId, bankImportIncomplete: !completeImport });
      return { ...dispatch, bankImportIncomplete: !completeImport, classificationRunId: telemetry.runId };
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 500;
      emitClassification({ event: 'onboarding_start_rejected', runId: telemetry.runId, requestId, status });
      await appendClassificationAudit(this.db, {
        ...audit, event: 'rejected', outcome: String(status),
      }).catch(() => this.logger.warn('CLASSIFICATION_REJECTION_AUDIT_UNAVAILABLE'));
      throw error;
    }
  }

  async onboardingBankReadiness(user: AgentHarnessUser) {
    await this.check(user);
    if (!(await this.connected(user.firebaseId))) return { status: 'waiting' as const };
    const { status, failedSourceIds, connectionPending } = await this.readOnboardingBankReadiness(user.firebaseId);
    return { status, ...(failedSourceIds?.length ? { failedSourceIds } : {}),
      ...(connectionPending ? { connectionPending } : {}) };
  }

  async retryOnboardingBank(user: AgentHarnessUser, banking: FeezbackService) {
    await this.check(user);
    const owner = user.firebaseId;
    if (!(await this.connected(owner))) return { status: 'waiting' as const };
    const repository = this.db.getRepository(UserSyncState);
    const before = await repository.findOne({ where: { userId: owner } });
    if (before?.fullProcessStatus === 'running') return { status: 'waiting' as const };
    const previous = await this.readOnboardingBankReadiness(owner);
    if (previous.status === 'ready') return { status: previous.status };

    const verified = await banking.refreshUserSources(owner, 'permissions-refresh');
    if (!verified.complete || !verified.hasOpenBanking) return { status: 'failed' as const };
    const after = await repository.findOne({ where: { userId: owner } });
    if (after?.fullProcessStatus === 'running' ||
        Number(after?.lastConsentInitiatedAt ?? 0) !== Number(before?.lastConsentInitiatedAt ?? 0)) {
      return { status: 'waiting' as const };
    }
    const consent = before?.lastConsentInitiatedAt;
    if (consent) {
      // This retry verified the current sources. Retire only the consent marker
      // it observed and preserve the existing run and its pinned range.
      const cleared = await repository.update(
        { userId: owner, lastConsentInitiatedAt: consent },
        { lastConsentInitiatedAt: null },
      );
      if (!cleared.affected) return { status: 'waiting' as const };
    }
    const current = await this.readOnboardingBankReadiness(owner);
    if (!['failed', 'empty', 'partial'].includes(current.status)) return { status: current.status };
    await banking.retryOnboardingTransactions(owner, after?.fullRunId ?? null);
    return this.onboardingBankReadiness(user);
  }

  private pullWindow(owner: string, state?: UserSyncState | null): OnboardingRange {
    const experiment = experimentWindow(owner);
    if (experiment) return checkedRange(experiment);
    if (state?.onboardingPull) return checkedRange(state.onboardingPull);
    // Pre-migration imports have no pin. Never widen to a paid history sync.
    const range = onboardingWindow(state?.fullStartedAt ?? new Date());
    const coverage = fullSyncCoverage(state);
    if (coverage && coverage.from > range.from) range.from = coverage.from;
    if (coverage && coverage.to < range.to) range.to = coverage.to;
    return checkedRange(range);
  }

  private async readOnboardingBankReadiness(owner: string): Promise<{ status: 'waiting' | 'ready' | 'partial' | 'empty' | 'failed'; window?: OnboardingRange; failedSourceIds?: number[]; connectionPending?: boolean }> {
    const state = await this.db.getRepository(UserSyncState).findOne({ where: { userId: owner } });
    if (state?.fullProcessStatus === 'running') return { status: 'waiting' };
    const connectionPending = !!state?.lastConsentInitiatedAt &&
      (onboardingBankDataPending(owner) || !state.fullStartedAt || state.fullStartedAt < state.lastConsentInitiatedAt);
    if (connectionPending && (state?.fullProcessStatus !== 'completed' || !state.fullRunId)) {
      // Give the data-ready webhook time to claim the pull after source discovery.
      const refreshedAt = state.lastSourcesRefreshAt;
      const canRetry = refreshedAt && refreshedAt >= state.lastConsentInitiatedAt &&
        !state.sourcesRefreshFailureReason && Date.now() - refreshedAt.getTime() >= 60_000;
      return { status: canRetry ? 'failed' : 'waiting' };
    }
    if (!state || state.fullProcessStatus === 'empty' || state.fullProcessStatus === 'failed' ||
        state.fullSkipReason || !state.fullRunId) return { status: 'failed' };

    const active = (await this.db.getRepository(UserSourceSyncState).find({ where: { userId: owner }, relations: ['source'] }))
      .filter(source => source.consentId?.trim() && !source.source?.providerDeletedAt);
    if (!active.length) return { status: 'failed' };
    const imported = active.filter(source => source.resultRunId === state.fullRunId &&
      (source.status === 'success' || source.status === 'skipped_direct'));
    if (!imported.length) return { status: connectionPending ? 'waiting' : 'failed' };
    const demo = await verifiedDemoOwner(this.db, owner);
    const window = demo ? classificationWindow(demo) : this.pullWindow(owner, state);
    const coverage = fullSyncCoverage(state);
    if (state.fullResultStatus !== 'partial_success' && !(state.fullResultStatus === 'success' && coverage))
      return { status: 'failed' };
    const complete = !connectionPending && state.fullResultStatus === 'success' &&
      imported.length === active.length;

    const currentSources = imported.map(source => source.sourceRecordId);
    const available = await this.db.query(
      `SELECT 1 FROM full_transactions_cache c
        WHERE c.userId=? AND c.sourceRecordId IN (?) AND c.amount<0
          AND c.transactionDate>=? AND c.transactionDate<DATE_ADD(?, INTERVAL 1 DAY) LIMIT 1`,
      [owner, currentSources, window.from, window.to],
    );
    if (!available.length) return { status: 'empty' };
    // Source and cache reads can overlap a new pull or consent attempt.
    const latest = await this.db.getRepository(UserSyncState).findOne({ where: { userId: owner } });
    if (!latest || latest.fullRunId !== state.fullRunId || latest.fullProcessStatus !== 'completed' ||
        latest.onboardingPull?.runId !== state.onboardingPull?.runId ||
        latest.onboardingPull?.from !== state.onboardingPull?.from || latest.onboardingPull?.to !== state.onboardingPull?.to ||
        Number(latest.lastConsentInitiatedAt ?? 0) !== Number(state.lastConsentInitiatedAt ?? 0)) return { status: 'waiting' };
    return { status: complete ? 'ready' : 'partial', window, connectionPending,
      failedSourceIds: active.filter(source => source.resultRunId === state.fullRunId && source.status === 'failed')
        .map(source => source.sourceRecordId) };
  }

  async resetOnboardingDemo(user: AgentHarnessUser, business: string) {
    await this.check(user);
    await this.domain.resolveBusiness(user, business);
    const owner = user.firebaseId;
    const key = JSON.stringify([owner, business]);
    const analysis = this.onboardingAnalyses.get(key);
    const pending = this.pendingOnboardingResults.get(key);
    const queued = this.initialOnboardingDispatches.get(owner);
    const result = await resetDemoClassifications(this.db, owner, business);
    if (this.onboardingAnalyses.get(key) === analysis) {
      analysis?.rows.clear();
      this.onboardingAnalyses.delete(key);
    }
    if (this.pendingOnboardingResults.get(key) === pending)
      this.pendingOnboardingResults.delete(key);
    if (queued?.business === business && this.initialOnboardingDispatches.get(owner) === queued)
      this.initialOnboardingDispatches.delete(owner);
    return result;
  }
  async onboardingResult(user: AgentHarnessUser, business: string) {
    try {
      return await this.readOnboardingResult(user, business);
    } catch (error) {
      const failure = error as { code?: string; driverError?: { code?: string } } | null;
      const code = failure?.driverError?.code ?? failure?.code;
      if (code !== 'ECONNRESET' && code !== 'PROTOCOL_CONNECTION_LOST') throw error;
      this.logger.warn('Retrying onboarding results after a transient database disconnect');
      await new Promise<void>(resolve => setTimeout(resolve, 100));
      return this.readOnboardingResult(user, business);
    }
  }

  private async readOnboardingResult(user: AgentHarnessUser, business: string) {
    await this.check(user);
    if (
      typeof business !== 'string' ||
      !business.trim() ||
      business.length > 32
    )
      throw new BadRequestException('נדרש עסק');
    await this.domain.resolveBusiness(user, business);
    const demo = await verifiedDemoOwner(this.db, user.firebaseId, business);
    const resultScope = JSON.stringify([user.firebaseId, business]);
    const analysis = this.onboardingAnalyses.get(resultScope);
    const activeWindow = analysis?.status === 'running' || analysis?.saving ? analysis.window : undefined;
    const window = demo ? classificationWindow(demo) : activeWindow ??
      this.pullWindow(user.firebaseId, await this.db.getRepository(UserSyncState).findOne({ where: { userId: user.firebaseId } }));
    const dateFilter = rangeSql(window);
    const rows = await this.db.query(
      "SELECT c.id,i.id AS itemId,i.state,i.question,i.updated_at AS activityAt,c.ilsAmount,COALESCE(src.sourceName,c.billName) AS paymentSource,JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.onboardingModelLabel')) AS modelLabel,s.sub_category_id AS subCategoryId,s.reportScope,s.privateOverride,c.merchantName,c.amount,c.currency,c.transactionDate,s.category,s.subCategory,s.taxPercent,s.vatPercent FROM agent_auto_items i JOIN full_transactions_cache c ON c.userId=i.owner_uid AND c.externalTransactionId=i.external_id LEFT JOIN slim_transactions s ON s.userId=i.owner_uid AND s.externalTransactionId=i.external_id LEFT JOIN source src ON src.id=c.sourceRecordId AND src.userId=c.userId WHERE i.owner_uid=? AND i.business_number=? AND c.businessNumber=i.business_number AND " + visibleOutcome('i.') + " AND ((i.state='classified' AND c.amount<0 AND s.businessNumber=i.business_number AND s.isRejected=false AND s.classificationSource='SYSTEM') OR (i.state='waiting' AND s.classificationType IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.onboardingModelLabel'))='clarification')) " +
        dateFilter +
        ' ORDER BY c.transactionDate DESC,c.id DESC',
      [user.firebaseId, business],
    );
    const catalog = rows.some(row => row.state === 'classified')
      ? await this.catalogFor(user.firebaseId, business) : [];
    const parentIds = new Map(catalog.map(sub => [sub.id, sub.categoryId]));
    const privateCategories = new Set(catalog.filter(category => category.isPrivate).map(category => category.id));
    const allowed = new Set(catalog.filter(recognizedOnboardingCategory).map(category => category.id));
    const counts = await this.db.query(
      'SELECT i.state,COUNT(*) AS count FROM agent_auto_items i JOIN full_transactions_cache c ON c.userId=i.owner_uid AND c.externalTransactionId=i.external_id WHERE i.owner_uid=? AND i.business_number=? ' +
        dateFilter +
        " AND " + visibleOutcome('i.') + ' GROUP BY i.state',
      [user.firebaseId, business],
    );
    const [pending] = await this.db.query(
      "SELECT COUNT(*) AS count FROM full_transactions_cache c LEFT JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId LEFT JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId WHERE c.userId=? AND c.businessNumber=? AND c.amount<0 AND c.confirmed=false AND c.isLocked=false AND c.billId IS NOT NULL AND (c.category IS NULL OR c.category='') AND s.classificationType IS NULL AND (i.id IS NULL OR i.state IN ('pending','retry'))" +
        dateFilter,
      [user.firebaseId, business],
    );
    const importedRows = Number(pending.count) > 0 ? await this.db.query(
      `SELECT c.id,c.merchantName,c.amount,c.currency,c.transactionDate,
          COALESCE(src.sourceName,c.billName) AS paymentSource
        FROM full_transactions_cache c
        LEFT JOIN source src ON src.id=c.sourceRecordId AND src.userId=c.userId
        LEFT JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
        LEFT JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId
        WHERE c.userId=? AND c.businessNumber=? AND c.amount<0 AND c.confirmed=false
          AND c.isLocked=false AND c.billId IS NOT NULL AND (c.category IS NULL OR c.category='')
          AND s.classificationType IS NULL AND (i.id IS NULL OR i.state IN ('pending','retry'))` +
        dateFilter +
        ' ORDER BY c.id DESC LIMIT 5',
      [user.firebaseId, business],
    ) : [];
    await this.check(user);
    const isPrivate = (row: (typeof rows)[number]) => row.state === 'classified' &&
      (row.modelLabel === 'private' || Number(row.privateOverride) === 1 || privateCategories.has(Number(row.subCategoryId)));
    const recognized = rows.filter(row => row.state === 'classified' && !isPrivate(row) && allowed.has(Number(row.subCategoryId)))
      .map(row => ({ ...row, categoryId: parentIds.get(Number(row.subCategoryId)) }));
    const recognizedIds = new Set(recognized.map((row) => Number(row.id)));
    const results = new Map(this.pendingOnboardingResults.get(resultScope));
    for (const [id, row] of results)
      if (!transactionWithinWindow(row.transactionDate, window)) results.delete(id);
    for (const row of rows) {
      const id = Number(row.id), label = row.state === 'classified' && row.reportScope === ExpenseReportScope.TECHNICAL
        ? 'technical' : isPrivate(row) ? 'private' : row.modelLabel;
      if (label !== 'business' && label !== 'private' && label !== 'annual' && label !== 'technical' && label !== 'clarification') continue;
      if ((label === 'clarification') !== (row.state === 'waiting')) continue;
      results.set(id, {
        id, label, merchantName: row.merchantName, amount: row.amount, currency: row.currency,
        transactionDate: row.transactionDate, paymentSource: row.paymentSource, activityAt: row.activityAt,
        saving: false, itemId: row.itemId,
        category: row.category, categoryId: parentIds.get(Number(row.subCategoryId)),
        subCategory: row.subCategory, question: row.question,
        recognized: recognizedIds.has(id),
      });
    }
    const experiment = await experimentReport(this.db, user.firebaseId, business);
    // Stream proposals only while the run has work in flight. Saved rows take precedence.
    const liveAnalysis = analysis?.status === 'running' || analysis?.saving === true;
    if (analysis && liveAnalysis) {
      for (const [id, row] of analysis.rows)
        if (!results.has(id) && transactionWithinWindow(row.transactionDate, window)) results.set(id, row);
    }

    const clarifications = [...results.values()].filter(row => row.label === 'clarification');
    if (clarifications.length > 1) {
      const live = clarifications.filter(row => !row.itemId).map(row => ({
        id: 'live:' + row.id, merchant: row.merchantName, progress: null,
      }));
      const saved = live.length < clarifications.length
        ? await readItems(this.db, user.firebaseId, business)
        : [];
      const groups = questionGroups(saved, live);
      const groupIds = new Map(groups.flatMap(group => group.map(item => [item.id, group[0].id] as const)));
      for (const row of clarifications) {
        const clarificationGroupId = groupIds.get(row.itemId ?? 'live:' + row.id);
        if (clarificationGroupId) results.set(row.id, { ...row, clarificationGroupId });
      }
    }

    const lastRowId = analysis?.lastRowId;
    const analysisResult = analysis ? {
      runId: analysis.runId, status: analysis.status, saving: analysis.saving,
      progress: { ...analysis.progress },
      lastRowId: lastRowId != null && (results.has(lastRowId) || recognizedIds.has(lastRowId))
        ? lastRowId : undefined,
      incomplete: analysis.incomplete ?? false,
    } : undefined;
    const decisions = [...results.values()];
    const respondedIds = [...new Set([
      ...recognized.map(row => Number(row.id)),
      ...decisions.map(row => row.id),
    ])];
    const responded = respondedIds.length
      ? `c.id IN (${respondedIds.map(() => '?').join(',')})`
      : 'FALSE';
    // Keep the bank import total intact. Manual decisions are outside both progress counts.
    const automaticOutgoing = "c.amount < 0 AND NOT (manual.classificationSource <=> 'USER')";
    const [imports] = await this.db.query(
      `SELECT COUNT(*) AS count, SUM(c.amount < 0) AS outgoingCount,
        SUM(${automaticOutgoing}) AS classificationOutgoingCount,
        SUM(${automaticOutgoing} AND ${responded}) AS respondedOutgoingCount
        FROM full_transactions_cache c
        LEFT JOIN slim_transactions manual ON manual.userId=c.userId
          AND manual.externalTransactionId=c.externalTransactionId AND manual.businessNumber=c.businessNumber
        WHERE c.userId=? AND c.businessNumber=? AND c.sourceRecordId IS NOT NULL` +
        dateFilter,
      [...respondedIds, user.firebaseId, business],
    );
    const labels = demo?.key === 'licensed'
      ? await webinarDisplayLabels(this.db, user.firebaseId, business,
          [...recognized, ...decisions, ...importedRows].map(row => row.merchantName))
      : undefined;
    const sorted = decisions.sort((a, b) => b.id - a.id);
    return {
      rows: labels ? recognized.map(labels.payment) : recognized,
      vatRatesByYear: VAT_RATES,
      window,
      importedRows: labels ? importedRows.map(labels.payment) : importedRows,
      importedCount: Number(imports?.count ?? 0),
      importedOutgoingCount: Number(imports?.outgoingCount ?? 0),
      classificationOutgoingCount: Number(imports?.classificationOutgoingCount ?? 0),
      respondedOutgoingCount: Number(imports?.respondedOutgoingCount ?? 0),
      decisions: labels ? sorted.map(labels.payment) : sorted,
      analysis: analysisResult,
      counts,
      pending: Number(pending.count),
      canReset: !!demoResetIdentity(user.firebaseId, business),
      scope: 'eligibleImportedTransactions',
      experiment,
      notice:
        'הכרה אפשרית לפי הגדרות הסיווג. קיזוז מע״מ תלוי במסמך ובנתוני המע״מ שלו.',
    };
  }
  async processApprovedBatch(
    owner: string,
    business: string,
    scheduleVersion: number,
    admissionDeadline = Date.now() + 120_000,
    options?: { groundedResponse?: boolean; overlapOutcomeChecks?: boolean; groupRunner?: QueryRunner },
    analysis?: DeferredOnboardingAnalysis,
  ) {
    let completed = 0;
    let finish: Awaited<ReturnType<typeof beginActivity>> | undefined;
    try {
      const result = await this.runApprovedBatch(owner, business, scheduleVersion, admissionDeadline, options, analysis, {
        start: async total => {
          if (!analysis) finish = await beginActivity(this.db, owner, business, 'classify', total);
        },
        saved: () => { completed++; },
      });
      await finish?.(completed);
      return result;
    } catch (error) {
      await finish?.(completed, true);
      throw error;
    }
  }

  private async runApprovedBatch(
    owner: string, business: string, scheduleVersion: number, admissionDeadline: number,
    options: Parameters<AutoClassificationService['processApprovedBatch']>[4],
    analysis: DeferredOnboardingAnalysis | undefined,
    activity: { start(total: number): Promise<void>; saved(): void },
  ) {
    if (onboardingBankingBlocksClassification(owner)) return;
    if (!analysis && !onboardingDemoKey(owner) && await onboardingIsolated(this.db, owner)) return;
    const trace = classificationTelemetry();
    const user = autoIdentity(owner);
    await this.check(user);
    if (!(await this.connected(owner))) return;
    const [authorization] = await this.db.query(
      "SELECT pref.version,f.id FROM agent_auto_preferences pref JOIN agent_onboarding_profiles p ON p.owner_uid=pref.owner_uid AND p.scope_key=? JOIN agent_onboarding_facts f ON f.profile_id=p.id AND f.status='active' AND f.value_text IS NOT NULL AND f.statement LIKE ? WHERE pref.owner_uid=? AND pref.classification_started=true",
      [business, APPROVED_BUSINESS_PREFIX + '%', owner],
    );
    if (
      !authorization ||
      Number(authorization.version) !== scheduleVersion
    )
      return;
    const profile = await this.profile(owner, business);
    if (profile.missing.length) return;
    if (!experimentClassificationReady(owner, business)) return;
    const demo = await verifiedDemoOwner(this.db, owner, business);
    const window = demo ? classificationWindow(demo) : analysis?.window;
    const includes = (date: Date | string) => !window || transactionWithinWindow(date, window);
    const excluded = analysis && [...analysis.visited];
    const snapshot = await timed('prepare.snapshot', () => analysis
      ? this.preview.readForAutomation(user, business, excluded, window)
      : this.preview.readForAutomation(user, business));
    if (analysis) analysis.more = snapshot.rows.length === 300;
    if (!snapshot.rows.length) return;
    const answerContexts = new Map<number, string>();
    for (const row of snapshot.rows) analysis?.visited.add(row.id);
    const rowIds = snapshot.rows.map((r) => r.id);
    const seen = await this.db.query(
      'SELECT c.id,t.id AS slimId,i.state,i.answer,i.question,i.id AS itemId,JSON_EXTRACT(i.display_json,\'$.continuation\') AS replyOptions,JSON_UNQUOTE(JSON_EXTRACT(i.display_json,\'$.continuation.previous\')) AS previous,JSON_UNQUOTE(JSON_EXTRACT(i.display_json,\'$.clarificationKind\')) AS clarificationKind,JSON_UNQUOTE(JSON_EXTRACT(i.display_json,\'$.continuation.run\')) AS continuationRun FROM full_transactions_cache c JOIN source s ON s.id=c.sourceRecordId AND s.userId=c.userId LEFT JOIN slim_transactions t ON t.userId=c.userId AND t.externalTransactionId=c.externalTransactionId AND t.classificationType IS NOT NULL LEFT JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId WHERE c.userId=? AND c.businessNumber=? AND c.confirmed=false AND c.isLocked=false AND ' +
        ACTIVE_SETUP_SOURCE_SQL +
        ' AND c.id IN (' +
        rowIds.map(() => '?').join(',') +
        ')',
      [owner, business, ...rowIds],
    );
    const eligible = snapshot.rows
      .filter(
        (r) =>
          includes(r.date) && experimentIncludes(owner, r.date) &&
          r.amount < 0 &&
          !r.currentCategory &&
          r.accountId &&
          r.accountPurpose !== 'unknown' &&
          seen.some(
            (s) =>
              Number(s.id) === r.id &&
              !s.slimId && !closedKinds.includes(s.clarificationKind) &&
              (!s.state || ['pending', 'retry'].includes(s.state)),
          ),
      )
      .slice(0, 300);
    if (!eligible.length) return !!analysis && snapshot.rows.length === 300;
    const progress = analysis?.progress;
    if (progress) progress.total += eligible.length;
    const analyzed = new Set<number>();
    const markAnalyzed = (id: number) => {
      if (!progress || analyzed.has(id)) return;
      analyzed.add(id);
      progress.completed++;
    };
    await activity.start(eligible.length);
    trace?.count('eligible', eligible.length);
    if (trace) {
      trace.stage('worker.eligible', { rows: eligible.length, scanned: snapshot.rows.length });
      const ids = new Set(eligible.map(row => row.id));
      const batches = new Map<string, number>();
      for (const item of seen) {
        const id = item.continuationRun;
        if (ids.has(Number(item.id)) && typeof id === 'string' && CLASSIFICATION_RUN_ID.test(id))
          batches.set(id, (batches.get(id) ?? 0) + 1);
      }
      for (const [batchId, rows] of batches) trace.stage('continuation.claimed', { batchId, rows });
    }
    const experiment = experimentRun(owner);
    if (experiment && !experiment.classificationStartedAt)
      changeExperiment(owner, { classificationStartedAt: Date.now() });
    const diagnostic = classificationDiagnostic(owner, business);
    diagnostic?.('worker.window', () => ({
      rowIds: eligible.map(row => row.id), profileVersion: profile.version, profile: profile.context,
    }));
    const caches = new Map<number, FullTransactionCache>();
    const ruleSnapshots = new Map<number, string>();
    const requests = [];
    const existingRuleWrites: (() => Promise<void>)[] = [];
    const pendingItems: any[][] = [];
    const longAnswers: string[] = [];
    const loaded = await this.db.getRepository(FullTransactionCache).find({
      where: { userId: owner, id: In(eligible.map((row) => row.id)) },
    });
    const loadedById = new Map(loaded.map((cache) => [cache.id, cache]));
    const preparedRules = await timed('prepare.rules', () => loadWindowRules(
      this.db,
      owner,
      eligible
        .map((row) => loadedById.get(row.id))
        .filter((cache) => cache?.userId === owner),
    ));
    const catalog = await timed('prepare.catalog', () => this.catalogFor(owner, business));
    const skippedRules = new Set<number>();
    const continuationAnswers = new Set<number>();
    for (const row of eligible) {
      const item = seen.find((s) => Number(s.id) === row.id);
      const answer = item?.answer;
      if (answer) continuationAnswers.add(row.id);
      const cache = loadedById.get(row.id);
      if (!cache || cache.userId !== owner || !includes(cache.transactionDate)) continue;
      const rules = preparedRules.get(windowRuleKey(cache));
      if (!rules) throw Error('MISSING_PREPARED_RULES');
      if (cache.classificationSource === 'USER' || cache.classificationType || cache.category ||
          cache.confirmed || cache.isLocked || cache.businessNumber !== business || cache.billId !== row.accountId) continue;
      const match = !demo && !answer ? this.applicableRule(cache, rules, row.accountPurpose, catalog) : undefined;
      diagnostic?.('worker.available', () => ({
        transactionId: row.id, externalId: row.externalId, transaction: row, rules, answer,
        parentId: item?.itemId, continuationRun: item?.continuationRun, note: cache.note,
      }));
      if (match?.rule) {
        trace?.count('rule_rows');
        if (analysis) {
          markAnalyzed(row.id);
          analysis.writes.push(() => this.process(owner, row.id, scheduleVersion, true, activity.saved, window));
        } else {
          await timed('prepare.rule_processing', () => this.process(owner, row.id, scheduleVersion, true, activity.saved));
        }
        continue;
      }
      if (match?.skipped) skippedRules.add(row.id);
      caches.set(row.id, cache);
      ruleSnapshots.set(row.id, fingerprint(rules));
      pendingItems.push([
        randomUUID(),
        owner,
        row.externalId,
        business,
        JSON.stringify({
          merchant: row.merchant,
          date: row.date,
          amount: row.amount,
          currency: row.currency,
          account: row.accountName,
        }),
      ]);
      if (answer && item.previous?.endsWith(answer)) {
        const context = item.previous.slice(0, -answer.length).replace(/תשובת המשתמש:\s*$/, '').trim();
        if (context) answerContexts.set(row.id, context.slice(-1500));
      }
      if (answer?.length > 1500) {
        longAnswers.push(row.externalId);
        continue;
      }
      requests.push({
        transactionId: row.id,
        snapshotId: row.snapshotId,
        ...(answer ? { answer } : {}),
      });
    }
    const prepareWrites = async () => {
      if (pendingItems.length)
        await this.db.query(
          'INSERT IGNORE INTO agent_auto_items(id,owner_uid,external_id,business_number,display_json) VALUES ' +
            pendingItems.map(() => '(?,?,?,?,?)').join(','),
          pendingItems.flat(),
        );
      if (longAnswers.length)
        await this.db.query(
          "UPDATE agent_auto_items SET state='resolved',question=NULL,reason='התשובה ארוכה מדי לסיווג אוטומטי',read_at=NOW(3),retry_at=NULL,display_json=JSON_SET(COALESCE(display_json,JSON_OBJECT()),'$.clarificationKind','unclassified','$.onboardingModelLabel',NULL),updated_at=NOW(3) WHERE owner_uid=? AND state IN ('pending','retry') AND external_id IN (" +
            longAnswers.map(() => '?').join(',') +
            ')',
          [owner, ...longAnswers],
        );
    };
    if (analysis) analysis.writes.push(prepareWrites);
    else await prepareWrites();
    if (!requests.length) return !!analysis && snapshot.rows.length === 300;
    const catalogSnapshot = fingerprint(catalog);
    diagnostic?.('worker.catalog', () => ({ catalogSnapshot, categoryIds: catalog.map(c => c.id) }));
    const recurring = analysis ? (analysis.recurring ??= new Map()) : new Map<string, OnboardingRecurringRule>();
    const database = String(this.db.options?.database ?? process.env.DB_DATABASE ?? '');
    const claims = analysis
      ? (analysis.ruleClaims ??= new OnboardingRuleClaims(this.db, database, owner, options?.groupRunner))
      : new OnboardingRuleClaims(this.db, database, owner, options?.groupRunner);
    const policyEntries = [];
    const policyIds = new Set<number>();
    const byId = new Map(eligible.map(row => [row.id, row]));
    const otherId = miscellaneousId(catalog);
    const feeTarget = catalog.find(category =>
      category.name === 'עמלות ודמי כרטיס' &&
      category.category.name === 'בנק, אשראי ותנועות' &&
      !category.isPrivate && category.approvalStatus === ApprovalStatus.APPROVED &&
      category.account?.isActive && category.account.reportScope === ExpenseReportScope.PNL &&
      Number(category.account.taxPercent) === 100,
    );
    const optionsById = new Map<number, { ruleMode?: string; targetId?: number; answerGroup?: string }>();
    for (const item of seen) if (item.answer && item.replyOptions)
      optionsById.set(Number(item.id), decode(item.replyOptions));
    // A rule may only cover a single, explicitly shared response. Never let a
    // background purchase inherit the answer, or overwrite an existing rule.
    const scopes = new Map<string, Set<string>>();
    for (const request of requests) {
      const key = onboardingRuleGroupKey(caches.get(request.transactionId)!);
      if (key === null) continue;
      const options = optionsById.get(request.transactionId);
      const scope = scopes.get(key) ?? new Set<string>();
      scope.add(request.answer ? JSON.stringify([options?.answerGroup, options?.targetId, request.answer]) : '');
      scopes.set(key, scope);
    }
    const chargeById = new Map<number, OnboardingRecurringRule>();
    const members = new Map<number, typeof requests>();
    const leaders: typeof requests = [];
    const reused: any[] = [];
    const grouped = new Map<string, typeof requests>();
    for (const request of requests) {
      const cache = caches.get(request.transactionId)!;
      const row = byId.get(request.transactionId)!;
      const options = optionsById.get(row.id);
      const reply = options?.targetId ? undefined : clarificationReply(request.answer);
      if (reply === 'unsure' || (reply === 'dismiss' && !otherId)) {
        policyIds.add(row.id);
        policyEntries.push({ transactionId: row.id, status: 200, result: { decision: {
          purpose: 'clarify', reason: 'נדרשת הבהרה נוספת',
          question: seen.find(s => Number(s.id) === row.id)?.question || defaultQuestion,
        } } });
        continue;
      }
      if (demo) {
        policyIds.add(row.id);
        policyEntries.push(webinarDecision(demo.key, cache, catalog, request.answer));
        continue;
      }
      // This import has no transaction-level link to the purchase underlying the fee.
      if (reply === 'dismiss') {
        policyIds.add(row.id);
        policyEntries.push({ transactionId: row.id, status: 200, result: { decision: {
          purpose: 'private', reason: dismissalReason,
          classification: { status: 'selected', subCategoryId: otherId },
        } } });
        continue;
      }
      if (feeTarget && !request.answer &&
          row.sourceType === 'CREDIT_CARD' && row.accountPurpose === 'business' &&
          cache.merchantName?.trim().replace(/["״]/g, '') === 'עמלת עסקאות מטח בחול') {
        policyIds.add(row.id);
        policyEntries.push({
          transactionId: row.id,
          status: 200,
          result: { decision: {
            purpose: 'business',
            reason: 'עמלת מט״ח בכרטיס עסקי ללא קישור לעסקת מקור',
            classification: { status: 'selected', subCategoryId: feeTarget.id },
          } },
        });
        continue;
      }
      const key = onboardingRuleGroupKey(cache);
      if (skippedRules.has(row.id) || key === null || scopes.get(key)?.size !== 1 || (continuationAnswers.has(row.id) && (
        options?.ruleMode !== 'normal' || !options.answerGroup ||
        recurring.has(key) || this.processing.automaticRule(cache, preparedRules.get(windowRuleKey(cache))!)
      ))) {
        leaders.push(request);
        continue;
      }
      const group = grouped.get(key) ?? [];
      group.push(request);
      grouped.set(key, group);
    }

    try {
      // Stable acquisition order within the batch. Claims last through commit.
      for (const key of [...grouped.keys()].sort()) {
        const group = grouped.get(key)!;
        const active = recurring.get(key);
        if (active) {
          for (const { transactionId } of group) {
            if (active.decision) {
              chargeById.set(transactionId, active);
              reused.push({ ...active.decision, transactionId });
            } else if (analysis) analysis.incomplete = true;
          }
          continue;
        }

        const claimed = await claims.claim(key);
        if (claimed === 'busy') {
          if (analysis) analysis.incomplete = true;
          continue;
        }
        const freshRules = await this.rules(owner, caches.get(group[0].transactionId)!);
        const unmatched = group.filter(request => {
          const { transactionId } = request;
          const cache = caches.get(transactionId)!;
          ruleSnapshots.set(transactionId, fingerprint(freshRules));
          if (!this.processing.automaticRule(cache, freshRules)) return true;
          if (continuationAnswers.has(transactionId)) {
            leaders.push(request);
            return false;
          }
          if (analysis) {
            markAnalyzed(transactionId);
            analysis.writes.push(() => this.process(owner, transactionId, scheduleVersion, true, activity.saved, window));
          } else {
            existingRuleWrites.push(async () => {
              await this.process(owner, transactionId, scheduleVersion, true, activity.saved);
            });
          }
          return false;
        });
        if (!unmatched.length || claimed === 'waited') {
          if (unmatched.length && analysis) analysis.incomplete = true;
          await claims.release(key);
          continue;
        }
        const [leader, ...followers] = unmatched;
        diagnostic?.('recurring.group', () => ({
          key, leader: leader.transactionId, followers: followers.map(row => row.transactionId),
        }));
        const groupState = { key, leaderId: leader.transactionId };
        recurring.set(key, groupState);
        for (const { transactionId } of unmatched) chargeById.set(transactionId, groupState);
        leaders.push(leader);
        members.set(leader.transactionId, followers);
      }
      for (const apply of existingRuleWrites) await apply();
    } catch (error) {
      if (!analysis) await claims.close();
      throw error;
    }
    const classificationTarget = (entry: any, categories = catalog) => {
      const decision = entry.result?.decision;
      if (entry.status !== 200 || (entry.result?.modelCalled !== true && !policyIds.has(entry.transactionId)) || decision?.classification?.status !== 'selected' ||
          (decision.purpose !== 'business' && decision.purpose !== 'private' && decision.purpose !== 'annual')) return undefined;
      const target = categories.find(category => category.id === decision.classification.subCategoryId);
      if (!target) return undefined;
      if (decision.purpose === 'private' && byId.get(entry.transactionId)?.accountPurpose === 'business' &&
          !policyIds.has(entry.transactionId) && !continuationAnswers.has(entry.transactionId) &&
          target.account?.reportScope !== 'technical') return undefined;
      const mapped = target.account && target.approvalStatus === ApprovalStatus.APPROVED;
      if ((!target.isPrivate && !mapped) || !categoryMatchesPurpose({
        isPrivate: target.isPrivate,
        mappingStatus: mapped && target.account?.isActive ? 'ready' : 'missing_mapping',
        reportScope: target.account?.reportScope ?? null,
        subCategoryName: target.name,
      }, decision.purpose, true, true)) return undefined;
      return target;
    };
    const isClassification = (entry: any) => !!classificationTarget(entry);
    const resultScope = JSON.stringify([owner, business]);
    const pendingResults = new Map<number, OnboardingResultRow>();
    const clearPending = (id: number) => {
      pendingResults.delete(id);
      if (!pendingResults.size && this.pendingOnboardingResults.get(resultScope) === pendingResults)
        this.pendingOnboardingResults.delete(resultScope);
    };
    const labelFor = (entry: any): OnboardingModelLabel => {
      const target = classificationTarget(entry);
      if (!target) return 'clarification';
      if (target.account?.reportScope === ExpenseReportScope.TECHNICAL) return 'technical';
      const { purpose } = entry.result.decision;
      return purpose === 'private' || purpose === 'annual' ? purpose : 'business';
    };
    const persistEntry = async (entry: any) => {
      diagnostic?.('write.input', () => ({
        transactionId: entry.transactionId, externalId: caches.get(entry.transactionId)?.externalTransactionId,
        source: policyIds.has(entry.transactionId) ? 'policy'
          : chargeById.get(entry.transactionId)?.leaderId && chargeById.get(entry.transactionId)?.leaderId !== entry.transactionId
          ? 'recurring' : entry.result?.modelCalled ? 'model' : 'system',
        entry, transaction: snapshot.rows.find(row => row.id === entry.transactionId),
        note: caches.get(entry.transactionId)?.note,
        leader: chargeById.get(entry.transactionId)?.leaderId,
      }));
        if (entry.deferred) return;
        const row = snapshot.rows.find((r) => r.id === entry.transactionId),
          cache = row && caches.get(row.id);
        if (!row || !cache) return;
        const shared = chargeById.get(entry.transactionId);
        const createRule = shared?.leaderId === entry.transactionId;
        const assertWrite = async (
          current: FullTransactionCache,
          slim: SlimTransaction | null,
          manager: EntityManager,
          lockedOwner: User | null,
          overlap = false,
        ) => {
          if (demo && (await verifiedDemoOwner(manager, owner, business))?.generation !== demo.generation)
            throw new ConflictException('WEBINAR_RESET');
          const [pref] = await timed('write.lock_schedule', () => manager.query(
            'SELECT * FROM agent_auto_preferences WHERE owner_uid=? AND classification_started=true' +
              (analysis || demo ? '' : ' AND NOT ' + onboardingBlockSql('agent_auto_preferences.owner_uid')) + ' FOR UPDATE',
            [owner],
          ));
          if (
            !pref ||
            Number(pref.version) !== scheduleVersion ||
            slim ||
            current.businessNumber !== business ||
            !current.billId ||
            Number(current.amount) >= 0 ||
            current.isLocked ||
            current.category ||
            !includes(current.transactionDate) ||
            !experimentIncludes(owner, current.transactionDate) ||
            fingerprint(current) !== fingerprint(cache)
          ) {
            diagnostic?.('write.stale_checks', () => ({
              transactionId: row.id,
              classificationStarted: !!pref, scheduleMatches: Number(pref?.version) === scheduleVersion,
              classified: !!slim, businessMatches: current.businessNumber === business,
              hasBill: !!current.billId, outgoing: Number(current.amount) < 0,
              locked: !!current.isLocked, categorized: !!current.category,
              onboardingDate: includes(current.transactionDate),
              experimentDate: experimentIncludes(owner, current.transactionDate),
              snapshotMatches: fingerprint(current) === fingerprint(cache),
            }));
            throw new ConflictException('CLASSIFICATION_STALE');
          }
          if (lockedOwner?.firebaseId !== owner || !lockedOwner.hasOpenBanking)
            throw new ConflictException('BANKING_CHANGED');
          if (!(await timed('write.check_modules', () => this.billing.hasModulesAccess(owner, [ModuleName.AI, ModuleName.OPEN_BANKING]))))
            throw new ForbiddenException('AI and Open Banking access required');
          const latest = await timed('write.lock_profile', () => this.profile(owner, business, manager, true));
          if (latest.missing.length || latest.version !== profile.version)
            throw new ConflictException('PROFILE_CHANGED');
          const [source] = await manager.query(
            'SELECT s.id,s.sourceType,b.usageType FROM source s JOIN bill b ON b.id=s.billId AND b.userId=s.userId JOIN user_source_sync_state us ON us.sourceRecordId=s.id AND us.userId=s.userId AND us.consentId IS NOT NULL WHERE s.id=? AND s.userId=? AND b.id=? AND b.businessNumber=? AND ' +
              ACTIVE_SETUP_SOURCE_SQL +
              ' FOR UPDATE',
            [current.sourceRecordId, owner, current.billId, business],
          );
          if (!source || source.usageType !== row.accountPurpose || (row.sourceType && source.sourceType !== row.sourceType))
            throw new ConflictException('SOURCE_CHANGED');
          const checkCatalog = async () => {
            const currentCatalog = await timed('write.catalog_freshness', () => this.catalogFor(owner, business));
            if (fingerprint(currentCatalog) !== catalogSnapshot)
              throw new ConflictException('CATALOG_CHANGED');
            return currentCatalog;
          };
          const checkLockedRow = async () => {
            const nowRules = await timed('write.rule_freshness', () => this.rules(owner, current, manager));
            const runRuleIds = new Set(Array.from(recurring?.values() ?? [], rule => rule.ruleId));
            if (fingerprint(nowRules.filter(rule => !runRuleIds.has(rule.id))) !== ruleSnapshots.get(row.id))
              throw new ConflictException('RULE_CHANGED');
            if (shared?.ruleId) {
              const matched = this.processing.automaticRule(current, nowRules);
              if (matched?.id !== shared.ruleId || matched.updatedBySource !== 'SYSTEM' ||
                  matched.subCategoryId !== entry.result.decision.classification.subCategoryId)
                throw new ConflictException('RULE_CHANGED');
            }
            const [item] = await timed('write.lock_outcome', () => manager.query(
              'SELECT state FROM agent_auto_items WHERE owner_uid=? AND external_id=? FOR UPDATE',
              [owner, row.externalId],
            ));
            if (!item || !['pending', 'retry'].includes(item.state))
              throw new ConflictException('ITEM_CHANGED');
          };
          const checked = () => diagnostic?.('write.checked', () => ({
            transactionId: row.id, checks: {
              scheduleMatches: true, businessMatches: true, snapshotMatches: true,
              banking: true, modules: true, profileMatches: true, sourceMatches: true,
              catalogMatches: true, rulesMatch: true, itemPending: true,
            },
          }));
          if (!overlap) {
            const currentCatalog = await checkCatalog();
            await checkLockedRow();
            checked();
            return currentCatalog;
          }
          // Catalog reads use the shared pool. The transaction still owns the
          // row locks and waits for both checks before any update or rollback.
          const [catalogCheck, rowCheck] = await Promise.allSettled([checkCatalog(), checkLockedRow()]);
          if (catalogCheck.status === 'rejected') throw catalogCheck.reason;
          if (rowCheck.status === 'rejected') throw rowCheck.reason;
          checked();
          return catalogCheck.value;
        };
        const proposal = entry.result?.decision;
        const choice = proposal?.classification;
        const fromModel = entry.status === 200 && entry.result?.modelCalled === true && !!proposal;
        const modelDetails = fromModel ? {
          modelPurpose: proposal.purpose,
          modelReason: proposal.reason,
          modelQuestion: proposal.question ?? choice?.question ?? undefined,
        } : {};
        const saveClarification = async (
          reason: string, question: string | null, kind: 'question' | 'technical' = 'question',
        ) => {
          const answered = continuationAnswers.has(row.id);
          const exhausted = answered || kind === 'technical' || !question?.trim();
          const state = exhausted ? 'resolved' : 'waiting';
          const label = exhausted ? null : 'clarification';
          if (exhausted) {
            if (answered) reason = unresolvedReason;
            question = null;
          }
          await this.processing.classifyPendingForAgent(
            owner,
            row.externalId,
            async (current, slim, manager, lockedOwner) => {
              await assertWrite(current, slim, manager, lockedOwner, options?.overlapOutcomeChecks);
              await timed('write.update_status', () => manager.query(
                "UPDATE agent_auto_items SET state=?,reason=?,question=?,display_json=JSON_SET(COALESCE(display_json,JSON_OBJECT()),'$.onboardingModelLabel',?,'$.clarificationKind',?),read_at=" +
                  (exhausted ? "NOW(3)" : "NULL") + ",updated_at=NOW(3) WHERE owner_uid=? AND external_id=? AND state IN ('pending','retry')",
                [state, reason, question, label, exhausted ? 'unclassified' : kind, owner, row.externalId],
              ));
              await appendClassificationAudit(manager, {
                owner, business, runId: trace?.runId ?? randomUUID(),
                event: 'outcome', transactionId: row.id, outcome: exhausted ? 'unclassified' : 'waiting',
                decision: {
                  label,
                  source: fromModel ? 'model' : 'system', reason, question, ...modelDetails,
                },
              });
              return { result: { state } };
            },
            true,
            { oneTime: true },
          );
          if (exhausted) analysis?.rows.delete(row.id);
          trace?.count(exhausted ? 'unclassified' : 'waiting');
          diagnostic?.(exhausted ? 'write.unclassified' : 'write.waiting', () => ({ transactionId: row.id, kind, reason, question }));
        };
        const explain = (reasonCode: string) => diagnostic?.('write.check', () => ({
          transactionId: row.id, reasonCode, status: entry.status, subCategoryId: choice?.subCategoryId,
        }));
        // One stale/error row must not discard later valid neighbors in the group.
        try {
          if (continuationAnswers.has(row.id) && !isClassification(entry)) {
            explain('unresolved_answer');
            await saveClarification(unresolvedReason, null);
            return;
          }
          if (entry.invalidModelOutput || entry.needsClarification) {
            explain(entry.needsClarification ? 'missing_information' : 'invalid_output');
            if (entry.needsClarification) await saveClarification('חסר מידע לסיווג התנועה', defaultQuestion);
            else await saveClarification(invalidReason, null, 'technical');
            return;
          }
          if (createRule && shared) await claims.assertHeld(shared.key);
          if (entry.status !== 200 || !proposal) {
            explain('missing_decision');
            if (entry.status === 200) {
              this.logger.warn({
                event: 'ONBOARDING_CLASSIFICATION_NO_PROPOSAL',
                transactionId: entry.transactionId,
                stage: 'handoff',
                status: entry.status,
                reason: 'MISSING_DECISION',
              });
            }
            await saveClarification('בדיקת הסיווג לא הושלמה; לא הוצע סיווג', null, 'technical');
            return;
          }
          if (choice?.status === 'unavailable') {
            explain('category_unavailable');
            const question = proposal.question?.trim() || choice.question?.trim();
            await saveClarification(choice.reason, question || null, question ? 'question' : 'technical');
            return;
          }
          if (hasDebitCardEvidence(row.merchant, row.note) &&
              choice?.subCategoryName === MONTHLY_CARD_CHARGE) {
            explain('debit_conflict');
            await saveClarification('זוהה חיוב דביט', 'מה הייתה העסקה שבוצעה בכרטיס הדביט?');
            return;
          }
          if (!isClassification(entry)) {
            diagnostic?.('write.target_check', () => ({
              transactionId: row.id, modelCalled: entry.result?.modelCalled, purpose: proposal.purpose,
              status: choice?.status, subCategoryId: choice?.subCategoryId,
              catalogContainsId: catalog.some(c => c.id === choice?.subCategoryId),
            }));
            explain('purpose_or_catalog');
            const question =
              proposal.question ||
              choice?.question ||
              (row.accountPurpose === 'business' ? 'מה נרכש בתשלום הזה?' : 'איזה סוג הוצאה זה והאם היא קשורה לעסק?');
            await saveClarification(
              choice?.reason || proposal.reason,
              question,
            );
            return;
          }
          if (shared && !createRule && !shared.ruleId) {
            if (analysis) {
              analysis.incomplete = true;
              analysis.rows.delete(row.id);
            }
            return;
          }
          try {
            const saved = await this.processing.classifyPendingForAgent(
              owner,
              row.externalId,
              async (current, slim, manager, lockedOwner) => {
                const currentCatalog = await assertWrite(current, slim, manager, lockedOwner, !!analysis);
                const target = currentCatalog.find(
                  (subcategory) => subcategory.id === choice.subCategoryId,
                );
                const mapped = target?.account && target.approvalStatus === ApprovalStatus.APPROVED;
                if (!target || (!target.isPrivate && !mapped) || !categoryMatchesPurpose({
                  isPrivate: target.isPrivate,
                  mappingStatus: mapped && target.account?.isActive ? 'ready' : 'missing_mapping',
                  reportScope: target.account?.reportScope ?? null,
                  subCategoryName: target.name,
                }, proposal.purpose, true, true)) throw new ConflictException('CATEGORY_CHANGED');
                if (proposal.purpose === 'annual') {
                  if (target.systemKey === 'ANNUAL_UNSPECIFIED_DEPOSIT' &&
                    (row.accountPurpose !== 'business' || row.sourceType !== 'CREDIT_CARD'))
                    throw new ConflictException('ANNUAL_DEPOSIT_SOURCE_CHANGED');
                  const reported = await manager.getRepository(AnnualReport).findOne({
                    where: { clientFirebaseId: owner, businessNumber: business,
                      taxYear: new Date(current.transactionDate).getUTCFullYear(), status: AnnualReportStatus.REPORTED },
                  });
                  if (reported) throw new ConflictException('ANNUAL_REPORT_ALREADY_REPORTED');
                }
                const dto = buildAgentClassificationDto(row.externalId, business, target);
                if (proposal.purpose === 'private' && !target.isPrivate &&
                    target.account?.reportScope === ExpenseReportScope.PNL) {
                  dto.privateOverride = true;
                }
                await timed('write.update_status', () => manager.query(
                  "UPDATE agent_auto_items SET state='classified',reason=?,question=NULL,category=?,sub_category=?,display_json=JSON_SET(COALESCE(display_json,JSON_OBJECT()),'$.onboardingModelLabel',?),read_at=NULL,updated_at=NOW(3) WHERE owner_uid=? AND external_id=? AND state IN ('pending','retry')",
                  [
                    proposal.reason,
                    dto.category,
                    dto.subCategory,
                    labelFor(entry),
                    owner,
                    row.externalId,
                  ],
                ));
                return {
                  dto, result: { classified: true, ruleId: undefined as number | undefined },
                  afterClassification: appliedRule => appendClassificationAudit(manager, {
                    owner, business, runId: trace?.runId ?? randomUUID(),
                    event: 'outcome', transactionId: row.id, outcome: 'classified', subCategoryId: target.id,
                    decision: {
                      label: target.account?.reportScope === ExpenseReportScope.TECHNICAL
                        ? 'technical' : proposal.purpose === 'private' ? 'private' : 'business',
                      source: shared?.ruleId ? 'rule' : fromModel ? 'model' : 'system', reason: proposal.reason,
                      question: null, ...modelDetails, rule: appliedRule,
                    },
                  }),
                };
              },
              !shared,
              shared ? { existingRuleId: shared.ruleId } : { oneTime: true },
            );
            activity.saved();
            if (createRule && shared) shared.ruleId = saved.ruleId;
            trace?.count('classified');
            trace?.firstSave();
            diagnostic?.('write.classified', () => ({
              transactionId: row.id, externalId: row.externalId, subCategoryId: choice.subCategoryId, ruleId: saved.ruleId,
            }));
          } catch (error) {
            trace?.failed('write.classification', error);
            diagnostic?.('write.classification_failed', () => ({
              transactionId: row.id, ...classificationDiagnosticError(error),
            }));
            trace?.count('classification_write_rejected');
            await saveClarification(
              'הנתונים השתנו או שהסיווג מחייב בדיקה',
              null, 'technical',
            );
          }
        } catch (error) {
          trace?.failed('write.outcome', error);
          diagnostic?.('write.outcome_failed', () => ({
            transactionId: row.id, ...classificationDiagnosticError(error),
          }));
          // External edits/revocation remain authoritative; never overwrite them with an outcome.
          trace?.count('write_errors');
          if (analysis) analysis.incomplete = true;
          this.logger.warn('AUTO_CLASSIFICATION_OUTCOME_STALE');
        } finally {
          if (createRule && shared) await claims.release(shared.key);
        }
    };
    const handed = new Set<number>();
    const classificationWrites: (() => Promise<void>)[] = [];
    const outcomeWrites: (() => Promise<void>)[] = [];
    let draining: Promise<void> | undefined;

    const drainWrites = async () => {
      try {
        // Keep one guarded write active. Reconsider priority after each task.
        let write: (() => Promise<void>) | undefined;
        while ((write = classificationWrites.shift() ?? outcomeWrites.shift()))
          await write();
      } finally {
        draining = undefined;
      }
    };

    const publish = (ready: readonly any[]) => {
      for (const entry of ready) {
        if (continuationAnswers.has(entry.transactionId) && !isClassification(entry)) continue;
        const decision = entry.result?.decision;
        if (!entry.needsClarification && (entry.invalidModelOutput || entry.status !== 200 || !decision ||
          (decision.classification?.status === 'unavailable' &&
            !decision.question?.trim() && !decision.classification.question?.trim()))) continue;
        const label = labelFor(entry), row = caches.get(entry.transactionId);
        if (!row) continue;
        const category = label === 'clarification' ? undefined :
          catalog.find(item => item.id === entry.result?.decision?.classification?.subCategoryId);
        if (analysis) {
          const recognized = label === 'business' && recognizedOnboardingCategory(category);
          analysis.rows.set(entry.transactionId, {
            id: entry.transactionId, label, merchantName: row.merchantName,
            amount: row.amount, currency: row.currency, transactionDate: row.transactionDate,
            ilsAmount: row.ilsAmount,
            paymentSource: row.billName, activityAt: new Date(), saving: false,
            category: category?.category?.name, categoryId: category?.categoryId, subCategory: category?.name,
            recognized,
            ...(recognized ? {
              taxPercent: Number(category?.account?.taxPercent ?? 0),
              vatPercent: Number(category?.account?.vatPercent ?? 0),
            } : {}),
          });
          analysis.lastRowId = entry.transactionId;
          continue;
        }
        pendingResults.set(entry.transactionId, {
          id: entry.transactionId, label, merchantName: row.merchantName,
          amount: row.amount, currency: row.currency, transactionDate: row.transactionDate,
          paymentSource: row.billName, activityAt: new Date(), saving: true,
        });
        this.pendingOnboardingResults.set(resultScope, pendingResults);
      }
    };
    const enqueueWrites = async (ready: readonly any[], validate?: () => Promise<void>) => {
      if (!ready.length) return;
      const enqueuedAt = trace?.clock() ?? 0;
      let validation: Promise<void> | undefined;
      const enqueue = (
        queue: typeof classificationWrites,
        rows: readonly any[],
      ) =>
        new Promise<void>((resolve, reject) => {
          queue.push(async () => {
            try {
              // Validate the complete group once, before any row in it changes.
              // Each later write still runs its own checks inside the DB transaction.
              if (validate) await (validation ??= timed('write.group_freshness', validate));
              for (const row of rows) {
                try {
                  if (!trace) {
                    await persistEntry(row);
                    continue;
                  }
                  const kind = isClassification(row) ? 'classified' : 'waiting';
                  const runner = options?.groupRunner;
                  await trace.write(kind, enqueuedAt, () => persistEntry(row),
                    runner ? () => runner.query('SELECT 1') : undefined);
                } finally {
                  clearPending(row.transactionId);
                }
              }
              resolve();
            } catch (error) {
              diagnostic?.('write.group_failed', () => ({
                transactions: rows.map(row => row.transactionId), ...classificationDiagnosticError(error),
              }));
              for (const row of rows) clearPending(row.transactionId);
              reject(error);
            }
          });
          trace?.queued(classificationWrites.length + outcomeWrites.length);
        });
      const selected = ready.filter(isClassification);
      const writes = selected.length
        ? [enqueue(classificationWrites, selected)]
        : [];
      for (const entry of ready)
        if (!isClassification(entry))
          writes.push(enqueue(outcomeWrites, [entry]));

      draining ??= Promise.resolve().then(drainWrites);
      const settled = await Promise.allSettled(writes);
      const failed = settled.find(
        (item): item is PromiseRejectedResult => item.status === 'rejected',
      );
      if (failed) throw failed.reason;
    };
    const acceptGroup = async (entries: readonly any[], validate?: () => Promise<void>) => {
      const ready = entries.filter(entry => !entry.deferred);
      publish(ready);
      for (const entry of ready) markAnalyzed(entry.transactionId);
      if (analysis) {
        analysis.incomplete ||= entries.some(entry => entry.deferred);
        if (ready.length) analysis.writes.push(() => enqueueWrites(ready, validate));
      }
      else await enqueueWrites(ready, validate);
    };
    const expand = (entries: readonly any[]) => entries.flatMap(entry => {
      const group = chargeById.get(entry.transactionId);
      if (group?.leaderId !== entry.transactionId) return [entry];
      if (!entry.deferred) group.decision = entry;
      return [entry, ...(members.get(entry.transactionId) ?? []).map(({ transactionId }) => ({ ...entry, transactionId }))];
    });
    const classify = async (selected: typeof requests) => {
      if (!selected.length) return;
      trace?.count('requested_model_rows', selected.length);
      diagnostic?.('preview.request', () => ({ requests: selected }));
      const splitMembers = new Set<number>();
      const batch = await withPerformanceProbe(
        (sample) => experimentSample(owner, sample.phase, sample.ms),
        () =>
          this.preview.bulkForAutomation(
            user,
            { businessNumber: business, requests: selected },
            {
              groundedResponse: options?.groundedResponse,
              answerContexts,
              groupMembers: members,
              onOversizedGroup: async (leaderId, memberIds) => {
                const group = chargeById.get(leaderId);
                if (!group || group.leaderId !== leaderId) throw new ConflictException('GROUP_CHANGED');
                members.delete(leaderId);
                chargeById.delete(leaderId);
                for (const id of memberIds) {
                  chargeById.delete(id);
                  splitMembers.add(id);
                }
                recurring.delete(group.key);
                await claims.release(group.key);
              },
              ...(analysis ? { onboardingRange: window } : {}),
              ...(excluded?.length ? { excludeTransactionIds: excluded } : {}),
              onGroup: (entries, validate) => {
                const unique = entries.filter((entry) => {
                  if (handed.has(entry.transactionId)) return false;
                  handed.add(entry.transactionId);
                  return true;
                });
                return acceptGroup(expand(unique), validate);
              },
              canStart: () => Date.now() < admissionDeadline,
              beforeSend: async () => {
                // A rolling window must not reuse authorization from its first group.
                await this.check(user);
                if (!(await this.connected(owner)))
                  throw new ConflictException('BANKING_CHANGED');
                const [pref] = await this.db.query(
                  'SELECT version FROM agent_auto_preferences WHERE owner_uid=? AND classification_started=true',
                  [owner],
                );
                if (!pref || Number(pref.version) !== scheduleVersion)
                  throw new ConflictException('CONSENT_CHANGED');
                const latest = await this.profile(owner, business);
                if (latest.missing.length || latest.version !== profile.version)
                  throw new ConflictException('PROFILE_CHANGED');
                if (!experimentClassificationReady(owner, business))
                  throw new ConflictException('PULL_NOT_READY');
              },
            },
          ),
      ).catch((error: unknown) => {
        trace?.failed('batch.rejected', error);
        diagnostic?.('batch.rejected', () => classificationDiagnosticError(error));
        if (error instanceof ForbiddenException || error instanceof ConflictException ||
            error instanceof NotFoundException || error instanceof BadRequestException) throw error;
        trace?.count('model_batch_errors');
        this.logger.warn('ONBOARDING_CLASSIFICATION_BATCH_FAILED');
        const failedIds = [...selected.map(request => request.transactionId), ...splitMembers];
        return { results: failedIds.map(transactionId => ({ transactionId, status: 503 })) };
      });
      await acceptGroup(expand(batch.results.filter(entry => !handed.has(entry.transactionId))));
    };
    try {
      if (demo) {
        // Publish only a small window at once. Show open questions last in the
        // inbox and never manufacture a model audit event or a permanent rule.
        for (let i = 0; i < policyEntries.length; i += 12)
          await acceptGroup(policyEntries.slice(i, i + 12).filter(isClassification));
        await acceptGroup(policyEntries.filter(entry => !isClassification(entry)));
      } else {
        // The drawer choice is authoritative. Resolve it in this owner's catalog
        // and still run the normal approval, purpose and locked write checks.
        for (const request of leaders) {
          const targetId = optionsById.get(request.transactionId)?.targetId;
          if (!targetId) continue;
          const target = catalog.find(c => c.id === targetId);
          const decisions = expand([{ transactionId: request.transactionId, status: 200, result: { decision: {
            purpose: target?.isPrivate ? 'private' : 'business', reason: 'בחירת המשתמש',
            classification: { status: 'selected', subCategoryId: targetId, subCategoryName: target?.name },
          } } }]);
          for (const decision of decisions) policyIds.add(decision.transactionId);
          policyEntries.push(...decisions);
        }
        await acceptGroup(policyEntries);
      }
      await acceptGroup(reused);
      if (!demo) await classify(leaders.filter(r => !policyIds.has(r.transactionId)).sort((a, b) => a.transactionId - b.transactionId));
    } finally {
      try {
        await draining;
      } finally {
        if (!analysis) await claims.close();
      }
    }
    return true;
  }
}
