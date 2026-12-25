import { onboardingEnabled, onboardingDemoKey } from './onboarding/access';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import { OnboardingService } from 'src/agent-onboarding/onboarding.service';
import { OnboardingDemoConnections } from './onboarding/connection.service';
import { ONBOARDING_IDENTITIES, OnboardingDemoKey, onboardingRegistration, waitingOnboardingFixture, webinarSources, WEBINAR_NAMES } from './onboarding/registration.fixture';
import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import * as admin from 'firebase-admin';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  BusinessStatus,
  BusinessProprietorRole,
  BusinessType,
  DocumentType,
  TaxReportingType,
  UnitOfMeasure,
  UserRole,
  OwnerType,
  VatOptions,
  VATReportingType,
  VAT_RATES,
} from 'src/enum';
import { DocumentsService } from 'src/documents/documents.service';
import { ExpensesService } from 'src/expenses/expenses.service';
import { BookingAccount } from 'src/bookkeeping/account.entity';
import { User } from 'src/users/user.entity';
import { UsersService } from 'src/users/users.service';
import { Business } from 'src/business/business.entity';
import { Bill } from 'src/transactions/bill.entity';
import { Source } from 'src/transactions/source.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { SlimTransaction } from 'src/transactions/slim-transaction.entity';
import { UserSyncState } from 'src/transactions/user-sync-state.entity';
import { ClassifiedTransactions } from 'src/transactions/classified-transactions.entity';
import { UserTransactionCacheState } from 'src/transactions/user-transaction-cache-state.entity';
import {
  SourceSyncStatus,
  UserSourceSyncState,
} from 'src/transactions/user-source-sync-state.entity';
import { Category } from 'src/bookkeeping/category.entity';
import { SubCategory } from 'src/bookkeeping/sub-category.entity';
import { AccountingSection } from 'src/bookkeeping/accounting-section.entity';
import { Expense } from 'src/expenses/expenses.entity';
import { Income } from 'src/expenses/incomes.entity';
import { Supplier } from 'src/expenses/suppliers.entity';
import { Documents } from 'src/documents/documents.entity';
import { DocLines } from 'src/documents/doc-lines.entity';
import { DocPayments } from 'src/documents/doc-payments.entity';
import { SettingDocuments } from 'src/documents/settingDocuments.entity';
import { ExtractedDocument } from 'src/documents/extracted-document.entity';
import { Clients } from 'src/clients/clients.entity';
import { JournalEntry } from 'src/bookkeeping/jouranl-entry.entity';
import { JournalLine } from 'src/bookkeeping/jouranl-line.entity';
import { Delegation, DelegationStatus, DelegationScope } from 'src/delegation/delegation.entity';
import { UserModuleSubscription } from 'src/users/user-module-subscription.entity';
import { Child } from 'src/users/child.entity';
import { AccountantTask } from 'src/accountant-tasks/accountant-task.entity';
import { ReportWorkflow } from 'src/report-workflow/report-workflow.entity';
import { AnnualReport } from 'src/annual-report/annual-report.entity';
import { DEMO_PROFILES, findDemoProfileByEmail } from './profiles';
import { reviewFileName, reviewSamplePdf, seedOcrReviewRows } from './ocr-review-demo.fixture';
import { expenseReviewSamples } from './expense-review-scenarios';
import {
  DemoClient,
  DemoLegacyDuplicateScenario,
  DemoProfile,
  DemoSeedable,
  DemoTransactionTemplate,
} from './demo-profile.types';
import { GoogleDriveService, ServiceAccountQuotaError } from 'src/google-drive/google-drive.service';
import { FxRateService } from 'src/shared/fx-rate.service';
import { Subscription } from 'src/billing/entities/subscription.entity';
import { SubscriptionPlan } from 'src/billing/entities/subscription-plan.entity';
import { PaymentMethod } from 'src/billing/entities/payment-method.entity';
import { BillingPayerProfile } from 'src/billing/entities/billing-payer-profile.entity';
import { BillingObligation } from 'src/billing/entities/billing-obligation.entity';
import { BillingAttempt } from 'src/billing/entities/billing-attempt.entity';
import {
  BillingAccessMode,
  BillingAttemptStatus,
  BillingAttemptTrigger,
  BillingChargeMode,
  BillingObligationKind,
  BillingObligationStatus,
  SubscriptionStatus,
} from 'src/billing/enums/billing.enums';
import { encryptCardcomToken } from 'src/billing/utils/billing-token-encryption.util';
import { cardcomQaUnavailableReason, isBillingQaDevelopment } from 'src/billing/domain/cardcom-qa-sandbox';
import { isPlanInCatalog } from 'src/billing/domain/plan-catalog';

const BILLING_QA_TRIALS = {
  PUBLIC_TRIAL_SUCCESS: { catalog: 'PUBLIC', amountAgorot: null },
  PUBLIC_TRIAL_DECLINE: { catalog: 'PUBLIC', amountAgorot: 500100 },
  PUBLIC_TRIAL_ABANDON: { catalog: 'PUBLIC', amountAgorot: null },
  REFERRAL_TRIAL_SUCCESS: { catalog: 'REFERRAL', amountAgorot: null },
  REFERRAL_TRIAL_DECLINE: { catalog: 'REFERRAL', amountAgorot: 500100 },
  REFERRAL_TRIAL_ABANDON: { catalog: 'REFERRAL', amountAgorot: null },
} as const;

function isBillingQaTrial(state: string): state is keyof typeof BILLING_QA_TRIALS {
  return Object.prototype.hasOwnProperty.call(BILLING_QA_TRIALS, state);
}

export type BillingQaScenarioState =
  | keyof typeof BILLING_QA_TRIALS
  | 'RESET_TRIAL'
  | 'ACTIVE_OVERDUE'
  | 'PAST_DUE'
  | 'DECLINED';

export interface DemoSubUser {
  firebaseId?: string;
  email: string;
  password: string;
  label: string;
}

export interface DemoProfileListItem {
  onboardingOwnerLogin?: boolean;
  id: string;
  label: string;
  description: string;
  email: string;
  password: string;
  exists: boolean;
  /** firebaseId of the primary demo user (when `exists === true`). */
  firebaseId?: string;
  /** Delegated clients (email + label) when this profile has them. */
  clients?: DemoSubUser[];
  /**
   * True when the profile declares a `legacyDuplicateScenario` — the admin UI
   * renders the two Direct-card scenario buttons only for these. Every other
   * profile gets `false` and the endpoints refuse it, so the actions can never
   * be pointed at an unrelated demo user.
   */
  supportsDirectCardScenario: boolean;
  /** True only for the dedicated local billing QA profile. */
  supportsBillingQaScenario: boolean;
  cardcomQaUnavailableReason?: string | null;
  canResetBillingQaTrial?: boolean;
}

export interface DemoSeedResult {
  firebaseId: string;
  email: string;
  password: string;
  /** firebaseId + creds for each delegated client created. */
  clients?: DemoSubUser[];
  /** Set when the profile opted into Drive sample uploads via
   *  `seedDriveFiles`. Includes the inbox folder URL so the admin can
   *  jump straight to it if manual drop is needed. */
  driveInbox?: DriveSeedInfo;
}

export interface DemoResetResult {
  existed: boolean;
  deletedRows: Record<string, number>;
}

/**
 * Outcome of the two Direct-card scenario actions
 * (`applyLegacyDuplicateState` / `applyDirectCardFix`).
 */
export interface DemoScenarioResult {
  /** Which state the user is now in. */
  state: 'legacy-duplicates' | 'direct-card-fixed';
  firebaseId: string;
  /** True when the action had to seed the demo user first. */
  seededUser: boolean;
  /** Cache rows rebuilt from the bank feed. */
  bankRows: number;
  /** Card-feed duplicate rows written (always 0 after the fix). */
  cardRows: number;
  /** Value written to `Source.isDirect` for the scenario's card. */
  cardIsDirect: boolean | null;
  /** Value written to the card's `user_source_sync_state.status`. */
  cardStatus: SourceSyncStatus;
}

export interface DemoBillingQaScenarioResult {
  state: BillingQaScenarioState;
  checkoutPlan?: { name: string; amountAgorot: number | null };
  firebaseId: string;
  seededUser: boolean;
  subscriptionId: number;
  obligationId: number | null;
  attemptId: number | null;
  providerCalled: false;
}

export interface DemoTestResetResult {
  restartOnboarding?: boolean;
  /** Files removed from inbox/processed across every business. */
  filesDeleted: number;
  /** Per-table row counts that were purged or reset. */
  dbRowsReset: Record<string, number>;
  /** Number of sample PDFs re-uploaded to the demo user's inbox/. */
  filesUploaded: number;
  /** Populated when the profile has `seedDriveFiles` — points at the
   *  inbox folder the admin/user might need to drag files into. */
  driveInbox?: DriveSeedInfo;
}

/**
 * Info about the demo user's inbox/ folder after seed/reset — surfaced
 * so the admin (or the demo user via the dashboard reset toast) knows
 * where to drop files when the service account can't upload them itself.
 */
export interface DriveSeedInfo {
  inboxFolderId: string;
  inboxFolderUrl: string;
  filesUploaded: number;
  /** True when uploads were blocked by the service-account quota wall.
   *  Caller should tell the admin to drag the PDFs in manually. */
  needsManualUpload: boolean;
}

@Injectable()
export class DemoDataService {
  private readonly logger = new Logger(DemoDataService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly driveService: GoogleDriveService,
    private readonly fxRateService: FxRateService,
    private readonly usersService: UsersService,
    private readonly documentsService: DocumentsService,
    private readonly expensesService: ExpensesService,
  ) {}

  // ---------------- Public API ----------------

  async resetOnboardingDemo(request: AuthenticatedRequest): Promise<DemoTestResetResult> {
    const dbRowsReset: Record<string, number> = {};
    const connections = new OnboardingDemoConnections(this.dataSource);
    await connections.withOwner(request, async (m, root, user) => {
      const uid = root.owner_uid;
      const [{ acquired }] = await m.query('SELECT GET_LOCK(?,0) acquired', [
        'keepintax:auto-classification:v1',
      ]);
      if (Number(acquired) !== 1)
        throw new ConflictException('DEMO_CLASSIFICATION_ACTIVE');
      try {
        const [{ count }] = await m.query(
          'SELECT COUNT(*) count FROM user_integrations WHERE firebase_id=?',
          [uid],
        );
        if (Number(count) !== 0)
          throw new ConflictException('DEMO_REAL_INTEGRATION_PRESENT');
        const businesses = await m.find(Business, {
          where: { firebaseId: uid },
        });
        if (businesses.length !== 1 || businesses[0].businessNumber !== root.business_number)
          throw new ConflictException('DEMO_BUSINESS_OWNERSHIP_MISMATCH');
        // Also admit the previous synthetic source layout for explicit admin resets.
        const allowedSources = [...webinarSources(root.fixture_key), ...waitingOnboardingFixture(root.fixture_key).sources];
        const currentSources = await m.find(Source, {
          where: { userId: uid },
        });
        if (!currentSources.every((source) =>
            allowedSources.some(
              (allowed) =>
                allowed.sourceName === source.sourceName &&
                allowed.sourceType === source.sourceType &&
                (allowed.connectionRole || 'primary') === source.connectionRole,
            ),
          )) throw new ConflictException('DEMO_UNKNOWN_SOURCE_PRESENT');
        const syncStates = await m.find(UserSourceSyncState, {
          where: { userId: uid },
        });
        if (!syncStates.every(
            (state) =>
              !state.consentId ||
              state.consentId.startsWith('synthetic-onboarding:'),
          )) throw new ConflictException('DEMO_REAL_PROVIDER_CONSENT_PRESENT');
        await this.ensureOnboardingSubscription(m, uid);
        // Conversations belong to the verified actor + owner pair. Never purge
        // another actor's history, even for the same business. Lock before
        // checking active streams so a reset cannot erase a live answer.
        const chat = await m.query(
          `SELECT c.id, c.answering_until > NOW(6) AS answering
           FROM agent_chat_conversations c JOIN agent_users a ON a.id=c.user_id
           WHERE a.firebase_id=? AND a.data_owner_firebase_id=?
             AND (c.business_number=? OR c.business_number IS NULL) FOR UPDATE`,
          [uid, uid, root.business_number],
        );
        if (chat.some((row: { answering: number }) => Number(row.answering) === 1))
          throw new ConflictException('DEMO_CHAT_ACTIVE');
        // Memories outlive conversation deletion (ON DELETE SET NULL).
        // Preserve agent settings and usage records across demonstrations.
        for (const table of ['agent_memories', 'user_notifications', 'user_page_states']) {
          const result = await m.query(
            `DELETE item FROM \`${table}\` item JOIN agent_users a ON a.id=item.user_id
             WHERE a.firebase_id=? AND a.data_owner_firebase_id=?`,
            [uid, uid],
          );
          dbRowsReset[table] = result.affectedRows;
        }
        if (chat.length) {
          const deleted = await m.query(
            `DELETE c FROM agent_chat_conversations c JOIN agent_users a ON a.id=c.user_id
             WHERE a.firebase_id=? AND a.data_owner_firebase_id=?
               AND (c.business_number=? OR c.business_number IS NULL)`,
            [uid, uid, root.business_number],
          );
          dbRowsReset.chatConversations = deleted.affectedRows;
        }
        // Clear consent before deleting the synthetic onboarding data.
        await OnboardingService.eraseAll(
          m,
          uid,
          '__dedicated_demo_reset__',
        );
        for (const table of [
          'agent_auto_items',
          'agent_auto_preferences',
          'agent_onboarding_profiles',
        ])
          await m.query(`DELETE FROM \`${table}\` WHERE owner_uid=?`, [
            uid,
          ]);
        await m.query('DELETE FROM imported_documents WHERE firebase_id=?', [
          uid,
        ]);
        // Keep registration, subscription and business keys in place during reset.
        await this.purgeUserData(m, uid, dbRowsReset, true);
        const registration = onboardingRegistration(root.fixture_key, randomBytes(24).toString('base64url'));
        const { fName, lName, gender, employmentStatus, familyStatus } = registration.user;
        await m.update(User, { firebaseId: uid }, {
          fName, lName, gender, employmentStatus, familyStatus,
          spouseFName: null, spouseLName: null, spouseId: null, spouseGender: null,
          spouseDateOfBirth: null, spousePhone: null, spouseEmail: null, spouseEmploymentStatus: null,
          hasOpenBanking: false,
          directCardNoticeDismissed: false,
          excludeDirectCardBankTransactionsFromCashflow: false,
        });
        await m.update(Business, { firebaseId: uid, businessNumber: root.business_number }, {
          businessName: registration.businesses[0].businessName,
        });
        await m.query(
          'UPDATE demo_connection_attempt SET generation=generation+1, payload=? WHERE id=? AND owner_uid=?',
          [JSON.stringify({ syntheticOpenBanking: true, fixtureVersion: 1 }), root.id, uid],
        );
        await m.query(
          'DELETE FROM demo_connection_attempt WHERE owner_uid=? AND record_kind=?',
          [uid, 'attempt'],
        );
        await m.query(
          'DELETE FROM demo_connection_attempt WHERE owner_uid=? AND record_kind=?',
          [uid, 'mailbox'],
        );
      } finally {
        await m.query('SELECT RELEASE_LOCK(?)', [
          'keepintax:auto-classification:v1',
        ]);
      }
    });
    return { filesDeleted: 0, filesUploaded: 0, dbRowsReset, restartOnboarding: true };
  }

  private onboardingKey(profileId: string): OnboardingDemoKey | undefined {
    if (profileId === 'onboarding-exempt') return 'exempt';
    if (profileId === 'onboarding-licensed') return 'licensed';
    return undefined;
  }

  private async onboardingAdminEnabled(): Promise<boolean> {
    if (!onboardingEnabled()) return false;
    const [result] = await this.dataSource.query(
      `SELECT DATABASE() db, EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='demo_connection_attempt'
      ) hasDemoTable`,
    );
    return !!result?.db && onboardingEnabled(result.db) && Number(result.hasDemoTable) === 1;
  }

  private assertOnboardingAccount(account: admin.auth.UserRecord, uid: string, email: string) {
    if (account.uid !== uid || account.email !== email || account.disabled !== false ||
        !account.emailVerified || Object.keys(account.customClaims ?? {}).length ||
        account.providerData.some(provider => provider.providerId !== 'password')) {
      throw new ForbiddenException('DEMO_AUTH_IDENTITY_MISMATCH');
    }
  }

  // Registration and reset only, inside the verified demo transaction. Never
  // convert a paying account or create a real billing operation.
  private async ensureOnboardingSubscription(manager: EntityManager, uid: string) {
    if (!onboardingDemoKey(uid)) throw new ForbiddenException('DEMO_OWNER_NOT_FOUND');
    const existing = await manager.findOne(Subscription, {
      where: { firebaseId: uid }, lock: { mode: 'pessimistic_write' },
    });
    if (existing && (existing.paymentMethodId != null || existing.planId != null ||
        existing.activePaymentMethodUpdateAttemptId != null || existing.nextBillingDate != null ||
        ![SubscriptionStatus.TRIAL, SubscriptionStatus.TRIAL_EXPIRED].includes(existing.status))) {
      throw new ConflictException('DEMO_REAL_BILLING_PRESENT');
    }
    if (existing?.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL) return;
    const patch = { billingAccessMode: BillingAccessMode.COMPLIMENTARY_FULL };
    if (existing) await manager.update(Subscription, { id: existing.id, firebaseId: uid }, patch);
    else await manager.insert(Subscription, {
      firebaseId: uid, status: SubscriptionStatus.TRIAL_EXPIRED, ...patch,
    });
  }

  private onboardingOwnerRequest(key: OnboardingDemoKey): AuthenticatedRequest {
    const uid = 'onboarding-demo-' + key + '-v1';
    return { user: { firebaseId: uid, actorFirebaseId: uid } } as AuthenticatedRequest;
  }

  private async seedOnboardingProfile(key: OnboardingDemoKey): Promise<DemoSeedResult> {
    if (!(await this.onboardingAdminEnabled())) throw new ForbiddenException('SYNTHETIC_DEMO_DISABLED');
    const uid = this.onboardingOwnerRequest(key).user.firebaseId;
    const password = randomBytes(24).toString('base64url');
    const profile = onboardingRegistration(key, password);
    const businessNumber = ONBOARDING_IDENTITIES[key].id;
    const started = { firebaseId: uid, email: profile.email, password: '' };

    const connections = new OnboardingDemoConnections(this.dataSource);
    const existing = await this.dataSource.getRepository(User).findOne({ where: { email: profile.email } });
    if (existing) {
      return connections.withOwner(this.onboardingOwnerRequest(key), async () => {
        if (existing.firebaseId !== uid) throw new ConflictException('DEMO_IDENTITY_COLLISION');
        return started;
      });
    }

    let createdAuth = false;
    try {
      await this.dataSource.transaction(async (manager) => {
        const [{ db }] = await manager.query('SELECT DATABASE() db');
        if (!db || !onboardingEnabled(db)) throw new ForbiddenException('SYNTHETIC_DEMO_DISABLED');
        if (await manager.findOneBy(User, [{ email: profile.email }, { firebaseId: uid }, { id: businessNumber }]) ||
            await manager.findOneBy(Business, [{ businessNumber }, { firebaseId: uid }]) ||
            await manager.findOneBy(Subscription, { firebaseId: uid }) ||
            (await manager.query(
              'SELECT id FROM demo_connection_attempt WHERE owner_uid=? OR business_number=? LIMIT 1 FOR UPDATE',
              [uid, businessNumber],
            )).length) {
          throw new ConflictException('DEMO_IDENTITY_COLLISION');
        }

        // DEV and production may share Firebase. A matching verified identity
        // can be reused without changing its password, claims or provider data.
        const accounts = await admin.auth().getUsers([{ uid }, { email: profile.email }]);
        const matches = new Map(accounts.users.map(account => [account.uid, account]));
        if (matches.size) {
          if (matches.size !== 1 || !matches.has(uid)) throw new ConflictException('DEMO_IDENTITY_COLLISION');
          this.assertOnboardingAccount(matches.get(uid), uid, profile.email);
        } else {
          await admin.auth().createUser({
            uid,
            email: profile.email,
            password,
            emailVerified: true,
            displayName: 'Keepintax synthetic onboarding demo',
          });
          createdAuth = true;
        }
        await this.seedUserAndData(manager, uid, profile, profile);
        await manager.query(
          'INSERT INTO demo_connection_attempt(id,owner_uid,fixture_key,business_number,record_kind,generation,payload) VALUES(?,?,?,?,?,0,?)',
          ['owner:' + uid, uid, key, businessNumber, 'owner', JSON.stringify({ syntheticOpenBanking: true, fixtureVersion: 1 })],
        );
      });
    } catch (error) {
      if (createdAuth) {
        // A lost commit acknowledgement must not delete the login of a registered demo.
        const registered = await this.dataSource.getRepository(User).findOneBy({ firebaseId: uid });
        if (!registered) await admin.auth().deleteUser(uid);
      }
      throw error;
    }
    return started;
  }

  async createOnboardingOwnerLogin(profileId: string): Promise<{ token: string }> {
    const key = this.onboardingKey(profileId);
    if (!key) throw new NotFoundException('UNKNOWN_ONBOARDING_DEMO');
    const request = this.onboardingOwnerRequest(key);
    const connections = new OnboardingDemoConnections(this.dataSource);
    return connections.withOwner(request, async (_manager, _root, user) => {
      if (user.fName !== WEBINAR_NAMES[key])
        throw new ConflictException('התרחיש השתנה. יש לבחור ״אפס משתמש״ לפני הכניסה.');
      const account = await admin.auth().getUser(request.user.firebaseId);
      this.assertOnboardingAccount(account, request.user.firebaseId, user.email);
      return { token: await admin.auth().createCustomToken(account.uid) };
    });
  }

  async listProfiles(): Promise<DemoProfileListItem[]> {
    const userRepo = this.dataSource.getRepository(User);
    const out: DemoProfileListItem[] = [];
    const includeOnboarding = await this.onboardingAdminEnabled();
    for (const p of DEMO_PROFILES) {
      const onboarding = this.onboardingKey(p.id);
      if (onboarding && !includeOnboarding) continue;
      const existing = await userRepo.findOne({ where: { email: p.email } });

      // Look up firebaseId for each delegated client so the frontend can use
      // view-as (clientPanelService.setSelectedClient) without re-signing-in.
      let clients: DemoSubUser[] | undefined;
      if (p.delegatedClients?.length) {
        const clientEmails = p.delegatedClients.map((c) => c.email);
        const clientUsers = await userRepo
          .createQueryBuilder('u')
          .where('u.email IN (:...emails)', { emails: clientEmails })
          .getMany();
        const emailToFirebaseId = new Map(clientUsers.map((u) => [u.email, u.firebaseId]));
        clients = p.delegatedClients.map((c) => ({
          email: c.email,
          password: c.password,
          label: `${c.user.fName} ${c.user.lName}`,
          firebaseId: emailToFirebaseId.get(c.email),
        }));
      }

      out.push({
        id: p.id,
        ...(onboarding && { onboardingOwnerLogin: true }),
        label: p.label,
        description: onboarding && existing && existing.fName !== p.user.fName
          ? 'תרחיש חדש. יש לבחור ״אפס משתמש״ לפני הכניסה הראשונה. ' + p.description
          : p.description,
        email: p.email,
        password: p.password,
        exists: !!existing,
        firebaseId: existing?.firebaseId,
        clients,
        supportsDirectCardScenario: !!p.legacyDuplicateScenario,
        supportsBillingQaScenario: p.billingQaScenario === true,
        ...(p.billingQaScenario === true ? {
          cardcomQaUnavailableReason: cardcomQaUnavailableReason(),
          canResetBillingQaTrial: isBillingQaDevelopment(),
        } : {}),
      });
    }
    return out;
  }

  async seedProfile(profileId: string): Promise<DemoSeedResult> {
    const onboarding = this.onboardingKey(profileId);
    if (onboarding) return this.seedOnboardingProfile(onboarding);
    const profile = this.findProfile(profileId);
    const userRepo = this.dataSource.getRepository(User);

    // 1. Pre-flight: every email this profile will create must be unused in DB.
    //    (Firebase will throw on its own if those uids already exist there.)
    const allEmails = [profile.email, ...(profile.delegatedClients?.map((c) => c.email) ?? [])];
    for (const email of allEmails) {
      const existing = await userRepo.findOne({ where: { email } });
      if (existing) {
        throw new ConflictException('המשתמש כבר קיים, יש ללחוץ על אפס תחילה');
      }
    }

    // 2. Create Firebase users — primary first, then each client. Track all
    //    UIDs so we can roll them all back if anything later fails.
    const createdFirebaseIds: string[] = [];
    const clientUids: { client: DemoClient; firebaseId: string }[] = [];

    let primaryFirebaseId: string;
    try {
      primaryFirebaseId = await this.createFirebaseUser(profile.email, profile.password, profile.user);
      createdFirebaseIds.push(primaryFirebaseId);

      for (const client of profile.delegatedClients ?? []) {
        const uid = await this.createFirebaseUser(client.email, client.password, client.user);
        createdFirebaseIds.push(uid);
        clientUids.push({ client, firebaseId: uid });
      }
    } catch (fbErr) {
      // Roll back any already-created Firebase users before bubbling up.
      for (const uid of createdFirebaseIds) {
        await admin.auth().deleteUser(uid).catch(() => undefined);
      }
      throw fbErr;
    }

    this.logger.log(
      `[demo-data] created ${createdFirebaseIds.length} firebase user(s) for profile ${profile.id}`,
    );

    // 3. DB inserts in a single transaction. Roll back ALL Firebase users on failure.
    try {
      await this.dataSource.transaction(async (m) => {
        // 3a. Primary user + their data.
        await this.seedUserAndData(m, primaryFirebaseId, profile, profile);

        // 3b. Each delegated client + Delegation row pointing to the primary as agent.
        for (const { client, firebaseId } of clientUids) {
          await this.seedUserAndData(m, firebaseId, client, profile);
          await m.save(
            m.create(Delegation, {
              userId: firebaseId,
              agentId: primaryFirebaseId,
              status: DelegationStatus.ACTIVE,
              externalCustomerId: null,
              // EXPENSES_APPROVE is always granted — not client-configurable,
              // see DelegationScope doc comment. Other scopes stay empty here
              // (unrelated to this demo profile's intent).
              scopes: [DelegationScope.EXPENSES_APPROVE],
            }),
          );
        }

        // 3c. If primary is an accountant with delegated clients, set userCount
        //     on the User row (used elsewhere in the app for display).
        if (
          clientUids.length > 0 &&
          profile.role?.includes(UserRole.ACCOUNTANT)
        ) {
          await m.update(
            User,
            { firebaseId: primaryFirebaseId },
            { userCount: clientUids.length },
          );
        }
      });
    } catch (dbErr) {
      this.logger.error(
        `[demo-data] DB seed failed for ${profile.id}, rolling back ${createdFirebaseIds.length} firebase user(s): ${
          (dbErr as Error)?.message ?? dbErr
        }`,
      );
      for (const uid of createdFirebaseIds) {
        await admin.auth().deleteUser(uid).catch(() => undefined);
      }
      throw dbErr;
    }

    // The billing QA fixture is strict and provider-free. It starts in the
    // stale ACTIVE state that reproduces the original wrong-upgrade prompt.
    if (profile.billingQaScenario) {
      try {
        await this.applyBillingQaScenarioForUser(
          primaryFirebaseId,
          profile,
          'ACTIVE_OVERDUE',
        );
      } catch (billingErr) {
        this.logger.error(
          `[demo-data] billing QA seed failed for ${profile.id}: ${
            (billingErr as Error)?.message ?? billingErr
          }`,
        );
        await this.resetProfile(profile.id).catch(() => undefined);
        throw billingErr;
      }
    }

    // 3.5 Documents + Expenses (opt-in per profile). Runs OUTSIDE the seed
    //     transaction because DocumentsService.createDoc() and
    //     ExpensesService.addExpense() each open their OWN transaction / use
    //     their own repos (they don't accept the seeder's EntityManager) —
    //     calling them inside `m` would run on a separate connection and could
    //     deadlock or orphan rows on rollback. Ordinary profiles remain
    //     best-effort. Uniform-file fixtures and profiles containing a seeded
    //     draft are strict and are cleaned up if a required row fails.
    try {
      await this.seedDocumentsAndExpenses(primaryFirebaseId, profile);
    } catch (docErr) {
      this.logger.error(
        `[demo-data] document/expense seeding failed for ${profile.id} ` +
          `(user/businesses still committed): ${(docErr as Error)?.message ?? docErr}`,
      );
      const isStrictFixture = Boolean(
        profile.uniformFileScenario || profile.documents?.some((document) => document.isDraft),
      );
      if (isStrictFixture) {
        try {
          await this.resetProfile(profile.id);
        } catch (cleanupErr) {
          this.logger.error(
            `[demo-data] strict fixture cleanup failed for ${profile.id}: ${
              (cleanupErr as Error)?.message ?? cleanupErr
            }`,
          );
        }
        throw docErr;
      }
    }

    // 4. Drive provisioning + sample-file upload (opt-in per profile).
    //    Runs OUTSIDE the DB transaction so a Drive outage doesn't roll back
    //    the seed. Errors are caught and logged at ERROR level WITH the
    //    stack trace — the admin keeps a valid demo user even if Drive is
    //    down, and clicking "אפס נתוני בדיקה" from the dashboard re-runs
    //    this same code path to fill the gap.
    let driveInbox: DriveSeedInfo | undefined = undefined;
    if (profile.seedDriveFiles) {
      try {
        const result = await this.provisionDriveAndSamplesForProfile(primaryFirebaseId, profile);
        if (result) driveInbox = result;
      } catch (driveErr) {
        this.logger.error(
          `[demo-data] Drive provisioning FAILED for ${profile.id} ` +
            `(DB seed still committed — click "אפס נתוני בדיקה" to retry): ${
              (driveErr as Error)?.message ?? driveErr
            }`,
          (driveErr as Error)?.stack,
        );
        if (profile.expenseReviewScenario) {
          await this.resetProfile(profile.id);
          throw driveErr;
        }
      }
    }

    return {
      firebaseId: primaryFirebaseId,
      email: profile.email,
      password: profile.password,
      clients: clientUids.length
        ? clientUids.map(({ client, firebaseId }) => ({
            firebaseId,
            email: client.email,
            password: client.password,
            label: `${client.user.fName} ${client.user.lName}`,
          }))
        : undefined,
      driveInbox,
    };
  }

  /**
   * Seed real Documents + Expenses for a profile's primary user. Runs AFTER the
   * main seed transaction commits (see call site for why).
   *
   * Both paths post journal entries — income via createDoc (debit A/R 1000,
   * credit revenue 4000 + output VAT 2400; credit notes reverse), expense via
   * addExpense (debit expense 5000 + deductible VAT input 2410, credit 1000).
   * These REQUIRE the relevant effective booking-account rows to exist.
   * If they're missing: createDoc rolls back each document (its journal post is
   * NOT best-effort), and addExpense keeps the expense but skips the journal
   * line (its post IS best-effort). Every call below is wrapped best-effort so a
   * missing account / per-item failure logs and the rest of an ordinary seed
   * continues. Profiles declaring `uniformFileScenario` wait for every attempt,
   * then fail if any source row or expected journal was not created.
   */
  private async seedDocumentsAndExpenses(
    firebaseId: string,
    profile: DemoProfile,
  ): Promise<void> {
    const docs = profile.documents ?? [];
    const expenses = profile.expenses ?? [];
    if (docs.length === 0 && expenses.length === 0) return;
    const isStrictFixture = Boolean(
      profile.uniformFileScenario || docs.some((document) => document.isDraft),
    );
    const strictErrors: Error[] = [];
    const expenseConcurrency = isStrictFixture ? 1 : 5;

    await this.warnIfChartOfAccountsMissing();

    // Pre-assign docNumbers before going parallel — sequential counter must be
    // stable regardless of which business processes first.
    const docsWithNumbers = docs.map((d, i) => ({ ...d, docNumber: 1001 + i }));

    // Collect distinct businesses across docs + expenses.
    const bizRefs = [...new Set([
      ...docs.map(d => d.businessNumberRef),
      ...expenses.map(e => e.businessNumberRef),
    ])];

    this.logger.log(
      `[demo-data] seeding ${docs.length} docs + ${expenses.length} expenses ` +
      `across ${bizRefs.length} businesses ` +
      `(${isStrictFixture ? 'sequential strict fixture' : 'parallel'}, ` +
      `expenses concurrency=${expenseConcurrency} per biz)`,
    );
    const t0 = Date.now();

    const seedBusiness = async (bizRef: string): Promise<void> => {
      const bizDocs = docsWithNumbers.filter(d => d.businessNumberRef === bizRef);
      const bizExpenses = expenses.filter(e => e.businessNumberRef === bizRef);
      const tb = Date.now();

      // ── Documents: sequential within each business ─────────────────────────
      // Documents share a per-business generalDocIndex counter; concurrent calls
      // would serialize at the DB anyway, so sequential is simpler and safe.
      for (const d of bizDocs) {
        const resolvedDocDate = d.useCurrentDate
          ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem' }).format(new Date())
          : d.docDate;
        const sumWithVat = Number((d.sumAftDisBefVAT + d.vatSum).toFixed(2));
        const docData = {
          issuerBusinessNumber: d.businessNumberRef,
          recipientName: d.recipientName,
          recipientId: d.recipientId ?? null,
          docType: d.docType,
          docNumber: d.isDraft ? '' : d.docNumber,
          docVatRate: d.vatSum > 0 ? 18 : 0,
          sumBefDisBefVat: d.sumBefDisBefVat ?? d.sumAftDisBefVAT,
          disSum: d.discountSum ?? 0,
          sumAftDisBefVAT: d.sumAftDisBefVAT,
          vatSum: d.vatSum,
          sumAftDisWithVAT: sumWithVat,
          withholdingTaxAmount: 0,
          docDate: resolvedDocDate,
          valueDate: resolvedDocDate,
        };
        const linesData = (d.lines ?? []).map((line, index) => ({
          issuerBusinessNumber: d.businessNumberRef,
          lineNumber: String(index + 1),
          docType: d.docType,
          transType: '1',
          internalNumber: `DEMO-${d.docNumber}-${index + 1}`,
          description: line.description,
          manufacturerName: '',
          productSerialNumber: '',
          unitType: UnitOfMeasure.UNIT,
          unitQuantity: line.unitQuantity,
          sumBefVatPerUnit: line.sumBefVatPerUnit,
          disBefVatPerLine: line.discount,
          sumAftDisBefVatPerLine: line.sumAftDisBefVatPerLine,
          vatOpts: VatOptions.EXCLUDE,
          vatRate: line.vatRate,
          vatPerLine: line.vatPerLine,
        }));
        const paymentData = (d.payments ?? []).map((payment, index) => ({
          issuerBusinessNumber: d.businessNumberRef,
          paymentLineNumber: String(index + 1),
          paymentMethod: payment.paymentMethod,
          paymentDate: payment.paymentDate,
          paymentAmount: payment.paymentAmount,
          bankNumber: payment.bankNumber ?? '',
          branchNumber: payment.branchNumber ?? '',
          accountNumber: payment.accountNumber ?? '',
          checkNumber: '',
        }));
        try {
          const payload = { docData, linesData, paymentData };
          if (d.isDraft) {
            await this.documentsService.saveDraft(firebaseId, payload);
          } else {
            await this.documentsService.createDoc(payload, firebaseId, false);
          }
        } catch (err: any) {
          this.logger.warn(
            `[demo-data] ${d.isDraft ? 'saveDraft' : 'createDoc'} failed for ${d.docType} #${d.docNumber} ` +
            `(biz ${bizRef}): ${err?.message ?? err}`,
          );
          if (isStrictFixture) {
            strictErrors.push(err instanceof Error ? err : new Error(String(err)));
          }
        }
      }

      // Strict uniform-file fixtures favor deterministic, deadlock-free setup
      // over seed speed. Ordinary demo profiles keep the existing worker pool.
      await this.runConcurrently(bizExpenses, expenseConcurrency, async (e) => {
        const dto: any = {
          supplier: e.merchantName,
          category: e.category ?? 'הוצאות',
          subCategory: e.subCategory ?? 'כללי',
          sum: e.sum,
          taxPercent: e.taxPercent ?? 100,
          vatPercent: e.vatPercent,
          date: e.expenseDate,
          reductionPercent: 0,
          isEquipment: e.isEquipment ?? false,
        };
        try {
          await this.expensesService.addExpense(dto, firebaseId, e.businessNumberRef, false);
        } catch (err: any) {
          this.logger.warn(
            `[demo-data] addExpense failed for "${e.merchantName}" ` +
            `(biz ${bizRef}): ${err?.message ?? err}`,
          );
          if (isStrictFixture) {
            strictErrors.push(err instanceof Error ? err : new Error(String(err)));
          }
        }
      });

      this.logger.log(
        `[demo-data] biz ${bizRef}: ${bizDocs.length} docs + ${bizExpenses.length} expenses done in ${Date.now() - tb}ms`,
      );
    };

    if (isStrictFixture) {
      for (const bizRef of bizRefs) await seedBusiness(bizRef);
    } else {
      // Ordinary demo profiles keep the faster cross-business parallel path.
      await Promise.all(bizRefs.map(seedBusiness));
    }

    if (strictErrors.length > 0) {
      throw new Error(
        `Strict demo fixture failed (${strictErrors.length} source row(s)): ${strictErrors[0].message}`,
      );
    }
    if (profile.uniformFileScenario) {
      await this.assertUniformFileFixtureComplete(firebaseId, profile);
    }

    this.logger.log(`[demo-data] seed complete in ${Date.now() - t0}ms`);
  }

  private async assertUniformFileFixtureComplete(
    firebaseId: string,
    profile: DemoProfile,
  ): Promise<void> {
    const businessNumbers = profile.businesses.map((business) => business.businessNumber);
    const expectedDocuments = profile.documents?.length ?? 0;
    const expectedLines = (profile.documents ?? [])
      .reduce((sum, document) => sum + (document.lines?.length ?? 0), 0);
    const expectedPayments = (profile.documents ?? [])
      .reduce((sum, document) => sum + (document.payments?.length ?? 0), 0);
    const expectedExpenses = profile.expenses?.length ?? 0;
    const expectedJournals = expectedDocuments + expectedExpenses;
    const [documents, lines, payments, expenses, journals] = await Promise.all([
      this.dataSource.getRepository(Documents).count({
        where: { issuerBusinessNumber: In(businessNumbers) },
      }),
      this.dataSource.getRepository(DocLines).count({
        where: { issuerBusinessNumber: In(businessNumbers) },
      }),
      this.dataSource.getRepository(DocPayments).count({
        where: { issuerBusinessNumber: In(businessNumbers) },
      }),
      this.dataSource.getRepository(Expense).count({ where: { userId: firebaseId } }),
      this.dataSource.getRepository(JournalEntry).count({
        where: {
          firebaseId,
          issuerBusinessNumber: In(businessNumbers),
        },
      }),
    ]);
    const actual = { documents, lines, payments, expenses, journals };
    const expected = {
      documents: expectedDocuments,
      lines: expectedLines,
      payments: expectedPayments,
      expenses: expectedExpenses,
      journals: expectedJournals,
    };
    const mismatches = Object.keys(expected).filter(
      (key) => actual[key as keyof typeof actual] !== expected[key as keyof typeof expected],
    );
    if (mismatches.length > 0) {
      throw new Error(
        `Strict uniform-file fixture verification failed: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
      );
    }
  }

  /**
   * Worker-pool concurrency helper — runs `fn` over every item with at most
   * `concurrency` calls in flight at once. Each worker pulls from a shared
   * queue until exhausted. Errors propagate individually (caught by callers).
   */
  private async runConcurrently<T>(
    items: T[],
    concurrency: number,
    fn: (item: T) => Promise<void>,
  ): Promise<void> {
    if (items.length === 0) return;
    const queue = [...items];
    const workers = Array.from(
      { length: Math.min(concurrency, items.length) },
      async () => {
        while (queue.length > 0) {
          const item = queue.shift()!;
          await fn(item);
        }
      },
    );
    await Promise.all(workers);
  }

  /**
   * Diagnostic: warn loudly if the bookkeeping chart of accounts isn't populated.
   * Without these rows the ledger demo silently produces nothing (income docs
   * roll back, expense journal lines are skipped). Non-fatal.
   */
  private async warnIfChartOfAccountsMissing(): Promise<void> {
    try {
      const rows = await this.dataSource.getRepository(BookingAccount).find();
      const have = new Set(rows.map((r) => r.code));
      const missing = ['1000', '2400', '2410', '40000', '60000'].filter((c) => !have.has(c));
      if (missing.length) {
        this.logger.warn(
          `[demo-data][ledger] default_booking_account is missing codes [${missing.join(', ')}]. ` +
            `Income documents will roll back and expense journal lines will be skipped until these ` +
            `exist. See backend/src/bookkeeping/account.seed.ts for the SQL.`,
        );
      }
    } catch {
      // diagnostic only — never block seeding
    }
  }

  /**
   * In-app reset endpoint backing the "אפס נתוני בדיקה" dashboard button.
   * Called by a demo user logged in as themselves (NOT an admin). Wipes
   * every file out of Drive (inbox/processed) for every business,
   * restores data from the static profile and re-uploads sample PDFs. A
   * profile with `allowSelfReset` gets a complete DB-graph rebuild; legacy
   * internal fixtures retain the narrower derived-data reset.
   *
   * Distinct from `resetProfile`, which destroys the user entirely
   * (Firebase + every DB row) — testReset preserves the user identity so
   * the caller's session stays valid; only the test-state derived data is
   * rewound.
   */
  async testReset(firebaseId: string): Promise<DemoTestResetResult> {
    console.log(`[test-reset] ENTRY fid=${firebaseId.substring(0, 8)}...`);

    const userRepo = this.dataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { firebaseId } });
    if (!user) {
      console.log(`[test-reset] ABORT — user not found in DB for fid=${firebaseId.substring(0, 8)}...`);
      throw new NotFoundException('User not found');
    }
    console.log(`[test-reset] loaded user email=${user.email} index=${user.index}`);

    const profile = findDemoProfileByEmail(user.email);
    if (!profile) {
      console.log(`[test-reset] ABORT — email "${user.email}" not in DEMO_PROFILES`);
      throw new ForbiddenException(
        'אפס נתוני בדיקה זמין רק למשתמשי דמו',
      );
    }
    console.log(`[test-reset] resolved profile=${profile.id}`);

    const businessRepo = this.dataSource.getRepository(Business);
    const businesses = await businessRepo.find({ where: { firebaseId } });
    const businessNumbers = businesses
      .map((b) => b.businessNumber)
      .filter((n): n is string => !!n);
    if (
      profile.uniformFileScenario
      && !businessNumbers.includes(profile.uniformFileScenario.businessNumberRef)
    ) {
      throw new ConflictException(
        'פרופיל בדיקת המבנה האחיד השתנה — יש לבצע איפוס מלא ויצירה מחדש ממסך הניהול',
      );
    }
    console.log(`[test-reset] loaded ${businesses.length} business(es), businessNumbers=[${businessNumbers.join(',')}]`);

    // 1. Wipe every file from every demo Drive folder (inbox, processed).
    //    Per-folder + per-file errors are logged but never abort the wider
    //    reset — partial cleanup is better than no cleanup. Logs
    //    use console.error so they bypass NestJS log-level filtering during
    //    debugging; revert to logger.log once we trust the flow.
    console.log(`[test-reset] START drive cleanup for ${businesses.length} business(es)`);
    let filesDeleted = 0;
    for (const b of businesses) {
      const folderEntries: Array<{ name: 'inbox' | 'processed'; id: string | null }> = [
        { name: 'inbox',     id: b.driveInboxFolderId },
        { name: 'processed', id: b.driveProcessedFolderId },
      ];
      for (const { name, id: folderId } of folderEntries) {
        if (!folderId) {
          console.log(`[test-reset] biz=${b.businessNumber} ${name}: no folderId on Business row — skipping`);
          continue;
        }
        try {
          const files = await this.driveService.listFolderFiles(folderId);
          let deletedHere = 0;
          let failedHere = 0;
          for (const f of files) {
            try {
              await this.driveService.deleteFile(f.id);
              deletedHere++;
              filesDeleted++;
            } catch (delErr) {
              failedHere++;
              console.log(
                `[test-reset] biz=${b.businessNumber} ${name}: FAILED to delete "${f.name}" (${f.id}): ${
                  (delErr as Error)?.message ?? delErr
                }`,
              );
            }
          }
          console.log(
            `[test-reset] biz=${b.businessNumber} ${name}: listed=${files.length} deleted=${deletedHere} failed=${failedHere}`,
          );
        } catch (listErr) {
          console.log(
            `[test-reset] biz=${b.businessNumber} ${name}: list FAILED for folderId=${folderId}: ${
              (listErr as Error)?.message ?? listErr
            }`,
          );
        }
      }
    }

    // 2. Purge derived rows. Same FK-checks-off pattern as resetProfile so
    //    we don't trip over the document → expense chain.
    const dbRowsReset: Record<string, number> = {};
    await this.dataSource.transaction(async (m) => {
      await m.query('SET FOREIGN_KEY_CHECKS = 0');
      try {
        if (profile.allowSelfReset) {
          // The designer needs a true "start over", not only a transaction
          // refresh. Rebuild the complete DB graph while preserving the
          // Firebase identity/session that authenticated this request.
          await this.purgeUserData(m, firebaseId, dbRowsReset);
          await this.seedUserAndData(m, firebaseId, profile, profile);
          dbRowsReset.fullCacheReseeded = profile.transactions.length;
          dbRowsReset.sourceSyncStates = profile.sourceSyncStates?.length ?? 0;
          return;
        }

        // Journals and counters are derived from the documents/expenses below.
        // Remove them before reseeding so self-reset is repeatable rather than
        // accumulating duplicate B100 movements or ever-increasing doc numbers.
        dbRowsReset.journalLines =
          (await m.delete(JournalLine, { firebaseId })).affected ?? 0;
        dbRowsReset.journalEntries =
          (await m.delete(JournalEntry, { firebaseId })).affected ?? 0;
        dbRowsReset.documentCounters =
          (await m.delete(SettingDocuments, { userId: firebaseId })).affected ?? 0;

        // Documents (issued by the user) — scoped by issuerBusinessNumber.
        if (businessNumbers.length > 0) {
          dbRowsReset.docLines =
            (await m.delete(DocLines, {
              issuerBusinessNumber: In(businessNumbers),
            })).affected ?? 0;
          dbRowsReset.docPayments =
            (await m.delete(DocPayments, {
              issuerBusinessNumber: In(businessNumbers),
            })).affected ?? 0;
          dbRowsReset.documents =
            (await m.delete(Documents, {
              issuerBusinessNumber: In(businessNumbers),
            })).affected ?? 0;
        }

        // ExtractedDocument is keyed by `userId = user.index` (an int) but
        // we wipe by `businessNumber` here. Every reseed of a demo profile
        // creates a new Firebase user with a fresh `index`; old rows from
        // previous incarnations stay behind and get re-paired by the matcher
        // (which queries by businessNumber), leaving the current user's
        // brand-new rows showing as doc_only in the review UI. Scoping by
        // businessNumber catches all those orphans at once.
        if (businessNumbers.length > 0) {
          dbRowsReset.extractedDocuments =
            (await m.delete(ExtractedDocument, {
              businessNumber: In(businessNumbers),
            })).affected ?? 0;
        }

        // Bookkeeping rows derived from the test data.
        dbRowsReset.expenses =
          (await m.delete(Expense, { userId: firebaseId })).affected ?? 0;
        dbRowsReset.incomes =
          (await m.delete(Income, { userId: firebaseId })).affected ?? 0;
        dbRowsReset.suppliers =
          (await m.delete(Supplier, { userId: firebaseId })).affected ?? 0;

        // Transaction chain — wipe then re-insert from profile.transactions
        // so daysAgo offsets get recomputed relative to today.
        dbRowsReset.slimTransactions =
          (await m.delete(SlimTransaction, { userId: firebaseId })).affected ?? 0;
        dbRowsReset.classifiedRules =
          (await m.delete(ClassifiedTransactions, { userId: firebaseId })).affected ?? 0;
        dbRowsReset.fullCache =
          (await m.delete(FullTransactionCache, { userId: firebaseId })).affected ?? 0;

        // Rebuild full_transaction_cache from the profile template — uses
        // the same shape as seedUserAndData's step 4 so dates anchor to
        // "today" again, and looks up live bill ids by name so the
        // pre-association survives the wipe.
        const rebuiltCacheRows = await this.buildCacheRowsFromProfile(m, firebaseId, profile);
        if (rebuiltCacheRows.length > 0) {
          await m.insert(FullTransactionCache, rebuiltCacheRows);
        }
        dbRowsReset.fullCacheReseeded = rebuiltCacheRows.length;

        // Re-assert the profile's per-source state so a reset lands on the
        // same shape as a fresh seed: Direct cards keep isDirect = true and
        // their terminal `skipped_direct` row, and the bank row's
        // transactionCount re-syncs with the freshly rebuilt cache.
        dbRowsReset.sourceSyncStates = await this.applyProfileSourceState(
          m,
          firebaseId,
          profile,
          rebuiltCacheRows,
        );

        // Re-assert the user-level sync state too. The seed writes
        // 'completed'; an admin cache-clear (markSyncEmpty) would have left it
        // 'empty', which closes the fetch gate and hides the transactions the
        // reset just re-seeded. Never touch a row mid-sync.
        if (profile.hasOpenBanking ?? true) {
          dbRowsReset.userSyncState = (await m
            .createQueryBuilder()
            .update(UserSyncState)
            .set({
              fullProcessStatus: 'completed',
              fullResultStatus: 'success',
              fullRowsWritten: rebuiltCacheRows.length,
              fullFinishedAt: new Date(),
              fullSkipReason: null,
              fullFailureReason: null,
            })
            .where('userId = :userId', { userId: firebaseId })
            .andWhere('fullProcessStatus != :running', { running: 'running' })
            .execute()).affected ?? 0;
        }
      } finally {
        await m.query('SET FOREIGN_KEY_CHECKS = 1');
      }
    });

    // seedUserAndData's subscription helper runs on its own repository. During
    // the reset transaction it may still see the pre-purge subscription, so
    // assert it once more after commit for the full sandbox rebuild.
    if (profile.allowSelfReset) {
      await this.usersService.ensureTrialSubscription(firebaseId);
    }

    // 3. Recreate real documents/expenses (and therefore journal entries)
    //    through the same services used by a fresh profile seed.
    await this.seedDocumentsAndExpenses(firebaseId, profile);
    dbRowsReset.documentsReseeded = profile.documents?.length ?? 0;
    dbRowsReset.expensesReseeded = profile.expenses?.length ?? 0;

    // 4. Re-upload sample PDFs into the first business's inbox/. If the
    //    folder isn't provisioned yet (e.g. user signed in once without
    //    triggering provisioning), run the Drive provisioning now too.
    let driveInbox: DriveSeedInfo | undefined = undefined;
    if (profile.seedDriveFiles) {
      try {
        const result = await this.provisionDriveAndSamplesForProfile(firebaseId, profile);
        if (result) driveInbox = result;
      } catch (driveErr) {
        this.logger.warn(
          `[demo-data] testReset Drive upload failed for ${profile.id}: ${
            (driveErr as Error)?.message ?? driveErr
          }`,
        );
      }
    }

    const filesUploaded = driveInbox?.filesUploaded ?? 0;
    console.log(
      `[test-reset] DONE ${profile.id} fid=${firebaseId.substring(0, 8)}... | ` +
        `filesDeleted=${filesDeleted} filesUploaded=${filesUploaded} | dbRowsReset=${JSON.stringify(dbRowsReset)}`,
    );

    return { filesDeleted, dbRowsReset, filesUploaded, driveInbox };
  }

  // ---------- Direct-card scenario actions (admin only) ----------
  //
  // Two actions that flip a profile declaring `legacyDuplicateScenario`
  // between the pre-fix and post-fix Direct-card states, so the bug and its
  // fix can be demonstrated on a live account.
  //
  // Both are full REBUILDS of the demo user's transaction cache, which is why
  // they're idempotent: each one deletes every cache/slim row for the user and
  // re-inserts from the profile template, so running either twice lands on
  // byte-identical data (modulo `daysAgo` re-anchoring to today). Nothing here
  // touches any user that isn't a demo profile.
  //
  // IMPORTANT — why the fix action rebuilds rather than deletes selectively:
  // the production Direct-card implementation only stops FUTURE card-feed
  // imports; it never removes rows already sitting in the cache. A real user
  // sheds their duplicates on the next full re-sync, which repopulates the
  // cache from the bank feed alone. The demo reproduces that same re-sync.

  /**
   * "צור מצב ישן עם כפילויות" — put the demo user into the pre-fix state:
   * the card is NOT recognised as Direct, its feed was imported, and every
   * scenario merchant therefore shows up twice on the Transactions page.
   *
   * Seeds the demo user first if they don't exist yet, so an admin can go
   * straight to this action on a clean environment.
   */
  async applyLegacyDuplicateState(profileId: string): Promise<DemoScenarioResult> {
    const { profile, scenario } = this.findScenarioProfile(profileId);
    const { firebaseId, seededUser } = await this.ensureProfileUser(profile);

    let bankRows = 0;
    let cardRows = 0;
    await this.dataSource.transaction(async (m) => {
      const bank = await this.buildCacheRowsFromProfile(m, firebaseId, profile);
      const duplicates = this.buildLegacyDuplicateRows(profile, scenario, bank);
      bankRows = bank.length;
      cardRows = duplicates.length;

      await m.update(User, { firebaseId }, { excludeDirectCardBankTransactionsFromCashflow: false });
      await this.rebuildTransactionCache(m, firebaseId, [...bank, ...duplicates]);

      // The card looks like any other credit card: undetected (isDirect NULL,
      // exactly what a row written before the isDirect column existed looks
      // like) and its feed reported as a successful import.
      await m.update(
        Source,
        { userId: firebaseId, sourceName: scenario.cardSourceName },
        { isDirect: null },
      );
      await this.writeSourceSyncRows(m, firebaseId, profile, [
        ...this.bankSyncRowsFromProfile(profile, scenario, bank),
        {
          sourceId: scenario.cardSourceName,
          type: 'card',
          status: 'success',
          transactionCount: duplicates.length,
        },
      ]);
      await this.markUserSyncCompleted(m, firebaseId, bank.length + duplicates.length);
    });

    this.logger.log(
      `[demo-data][scenario] ${profile.id} → legacy-duplicates | ` +
        `bankRows=${bankRows} cardRows=${cardRows} seededUser=${seededUser}`,
    );
    return {
      state: 'legacy-duplicates',
      firebaseId,
      seededUser,
      bankRows,
      cardRows,
      cardIsDirect: null,
      cardStatus: 'success',
    };
  }

  /**
   * "הפעל תיקון כרטיס דיירקט" — apply the Direct-card behaviour and re-sync:
   * the card is flagged Direct and pinned to the terminal `skipped_direct`
   * status, and the cache is rebuilt from the bank feed only, so the card-feed
   * duplicates vanish.
   *
   * Lands on exactly the state a plain seed / "אפס נתוני בדיקה" produces —
   * the per-source rows come from the same `applyProfileSourceState` helper.
   */
  async applyDirectCardFix(profileId: string): Promise<DemoScenarioResult> {
    const { profile, scenario } = this.findScenarioProfile(profileId);
    const { firebaseId, seededUser } = await this.ensureProfileUser(profile);

    let bankRows = 0;
    let cardRows = 0;
    await this.dataSource.transaction(async (m) => {
      const bank = await this.buildCacheRowsFromProfile(m, firebaseId, profile);
      bankRows = bank.length;

      // Rebuild from the bank feed ONLY — no duplicates re-inserted.
      await this.rebuildTransactionCache(m, firebaseId, bank);

      // isDirect + skipped_direct + count 0 for the card, and the bank count
      // re-derived from the rows just written. Same helper the seed uses, so
      // this cannot drift from the seeded state.
      await m.update(
        Source,
        { userId: firebaseId, sourceName: scenario.cardSourceName },
        { isDirect: true },
      );
      await this.applyProfileSourceState(m, firebaseId, profile, bank, true);
      cardRows = bank.filter(row => row.paymentIdentifier === scenario.cardSourceName).length;
      await this.markUserSyncCompleted(m, firebaseId, bank.length);
    });

    this.logger.log(
      `[demo-data][scenario] ${profile.id} → direct-card-fixed | ` +
        `bankRows=${bankRows} cardRows=${cardRows} seededUser=${seededUser}`,
    );
    return {
      state: 'direct-card-fixed',
      firebaseId,
      seededUser,
      bankRows,
      cardRows,
      cardIsDirect: true,
      cardStatus: 'success',
    };
  }

  /** Resolve a profile that opted into the Direct-card scenario, or 404. */
  private findScenarioProfile(profileId: string): {
    profile: DemoProfile;
    scenario: DemoLegacyDuplicateScenario;
  } {
    const profile = this.findProfile(profileId);
    const scenario = profile.legacyDuplicateScenario;
    if (!scenario) {
      throw new NotFoundException(
        `Demo profile "${profileId}" does not declare a legacyDuplicateScenario`,
      );
    }
    return { profile, scenario };
  }

  private async applyBillingQaScenarioForUser(
    firebaseId: string,
    profile: DemoProfile,
    state: BillingQaScenarioState,
  ): Promise<Omit<DemoBillingQaScenarioResult, 'seededUser'>> {
    return this.dataSource.transaction(async (m) => {
      const subscription = await m.findOne(Subscription, {
        where: { firebaseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!subscription) throw new Error('Billing QA subscription was not created');

      const checkout = isBillingQaTrial(state) ? BILLING_QA_TRIALS[state] : null;
      if (checkout || state === 'RESET_TRIAL') {
        const catalog = checkout?.catalog ?? subscription.billingCatalog ?? 'PUBLIC';
        let trialPlan: SubscriptionPlan | undefined;
        if (checkout) {
          const plans = await m.find(SubscriptionPlan, {
            where: { isActive: true, isPublic: catalog === 'PUBLIC', currency: 'ILS' },
            order: { displayOrder: 'ASC', id: 'ASC' },
          });
          trialPlan = plans.find(candidate => isPlanInCatalog(catalog, candidate));
          if (!trialPlan) throw new ConflictException('אין תוכנית בדיקה פעילה בקטלוג שנבחר');
        }
        await this.clearBillingQaFixture(m, firebaseId, subscription.id);
        const now = new Date();
        const trialEnd = new Date(now);
        trialEnd.setUTCDate(trialEnd.getUTCDate() + (checkout ? -1 : 14));
        const trialStart = new Date(now);
        if (checkout) trialStart.setUTCDate(trialStart.getUTCDate() - 15);
        await m.update(Subscription, subscription.id, {
          billingCatalog: catalog, billingAccessMode: BillingAccessMode.STANDARD,
          status: checkout ? SubscriptionStatus.TRIAL_EXPIRED : SubscriptionStatus.TRIAL, trialStart, trialEnd,
          planId: null, paymentMethodId: null, activePaymentMethodUpdateAttemptId: null,
          currentPeriodStart: null, currentPeriodEnd: null, nextBillingDate: null,
          billingAnchorDay: null, gracePeriodEndsAt: null, renewalAttempts: 0,
          canceledAt: null, endedAt: null, pricePolicy: 'LIVE', frozenPlanId: null,
          frozenMonthlyPriceAgorot: null, discountPercent: null, discountAmountAgorot: null,
          discountStartDate: null, discountEndDate: null,
          customPlanPrices: checkout?.amountAgorot != null && trialPlan ? [
            { planId: trialPlan.id, amountAgorot: checkout.amountAgorot, vatBasis: 'INCLUSIVE', startDate: null, endDate: null },
          ] : null,
        });
        await this.saveBillingQaPayer(m, profile, subscription.id);
        return { state, firebaseId, subscriptionId: subscription.id, obligationId: null, attemptId: null,
          providerCalled: false,
          ...(checkout && trialPlan ? { checkoutPlan: { name: trialPlan.name, amountAgorot: checkout.amountAgorot } } : {}),
        };
      }

      const plan = await m.findOne(SubscriptionPlan, {
        where: { isActive: true, isPublic: true },
        order: { displayOrder: 'ASC', id: 'ASC' },
      });
      if (!plan) {
        throw new Error('Billing QA requires at least one active public plan');
      }

      await this.clearBillingQaFixture(m, firebaseId, subscription.id);

      const now = new Date();
      const dueAt = new Date(now);
      dueAt.setUTCDate(dueAt.getUTCDate() - 4);
      dueAt.setUTCHours(9, 0, 0, 0);
      const periodStartAt = new Date(dueAt);
      periodStartAt.setUTCMonth(periodStartAt.getUTCMonth() - 1);
      const unpaidPeriodEndAt = new Date(dueAt);
      unpaidPeriodEndAt.setUTCMonth(unpaidPeriodEndAt.getUTCMonth() + 1);

      // Deliberately invalid, encrypted demo token. Merely creating/switching
      // the fixture never submits it. An explicit admin charge can safely
      // exercise the configured CardCom test terminal's decline path.
      const paymentMethod = await m.save(
        m.create(PaymentMethod, {
          firebaseId,
          cardcomToken: encryptCardcomToken('billing-qa-invalid-test-token'),
          last4: '0000',
          cardBrand: 'DEMO',
          cardExpiryMonth: 12,
          cardExpiryYear: 2030,
          sourceUpdateAttemptId: null,
          cardcomTokenDeleteAt: null,
        }),
      );

      const payerSnapshot = {
        fullName: `${profile.user.fName} ${profile.user.lName}`,
        identityNumber: profile.user.id,
        email: profile.email,
        phone: profile.user.phone,
        businessNumber: profile.businesses[0]?.businessNumber ?? profile.user.id,
      };
      await m.save(
        m.create(BillingPayerProfile, {
          subscriptionId: subscription.id,
          ...payerSnapshot,
          version: 1,
          verifiedAt: now,
        }),
      );

      subscription.planId = plan.id;
      if (isBillingQaDevelopment()) {
        subscription.billingCatalog = 'PUBLIC';
        subscription.customPlanPrices = null;
      }
      subscription.paymentMethodId = paymentMethod.id;
      subscription.activePaymentMethodUpdateAttemptId = null;
      subscription.status =
        state === 'ACTIVE_OVERDUE'
          ? SubscriptionStatus.ACTIVE
          : SubscriptionStatus.PAST_DUE;
      subscription.billingAccessMode = BillingAccessMode.STANDARD;
      subscription.trialStart = null;
      subscription.trialEnd = null;
      subscription.currentPeriodStart = periodStartAt;
      subscription.currentPeriodEnd = dueAt;
      subscription.nextBillingDate = dueAt;
      subscription.billingAnchorDay = dueAt.getUTCDate();
      subscription.gracePeriodEndsAt = null;
      subscription.renewalAttempts = state === 'ACTIVE_OVERDUE' ? 0 : 3;
      subscription.canceledAt = null;
      subscription.endedAt = null;
      await m.save(Subscription, subscription);

      let obligation: BillingObligation | null = null;
      let attempt: BillingAttempt | null = null;
      if (state !== 'ACTIVE_OVERDUE') {
        const amountAgorot =
          plan.licensedDealerPriceMonthlyAgorot ?? plan.priceMonthlyAgorot;
        const vatRate = VAT_RATES[now.getFullYear()] ?? 0.18;
        const amountBeforeVatAgorot = Math.round(amountAgorot / (1 + vatRate));
        const vatAmountAgorot = amountAgorot - amountBeforeVatAgorot;
        const periodStart = dueAt.toISOString().slice(0, 10);
        const periodEnd = unpaidPeriodEndAt.toISOString().slice(0, 10);
        obligation = await m.save(
          m.create(BillingObligation, {
            subscriptionId: subscription.id,
            firebaseIdSnapshot: firebaseId,
            obligationKey: `demo:billing-qa:${subscription.id}:${periodStart}`,
            kind: BillingObligationKind.RECURRING_PERIOD,
            status: BillingObligationStatus.OPEN,
            planId: plan.id,
            periodStart,
            periodEnd,
            amountAgorot,
            amountBeforeVatAgorot,
            vatAmountAgorot,
            currency: 'ILS',
            activeAttemptId: null,
            satisfiedAttemptId: null,
            satisfiedAt: null,
            version: 0,
          }),
        );

        if (state === 'DECLINED') {
          attempt = await m.save(
            m.create(BillingAttempt, {
              operation: 'CHARGE',
              sourcePaymentEventId: null,
              requestId: null,
              requestedByFirebaseId: null,
              refundReason: null,
              obligationId: obligation.id,
              attemptNumber: 1,
              trigger: BillingAttemptTrigger.RENEWAL,
              chargeMode: BillingChargeMode.TOKEN_TRANSACTION,
              status: BillingAttemptStatus.DECLINED,
              paymentMethodId: paymentMethod.id,
              cardcomExternalUniqTranId: `demo-billing-${subscription.id}`.slice(0, 25),
              cardcomLowProfileId: null,
              providerTerminalRef: 'DEMO',
              cardcomTransactionId: null,
              providerResponseCode: 4,
              providerDescription: 'עסקת דמו נדחתה - כרטיס בדיקה',
              payerProfileVersion: 1,
              payerProfileSnapshot: payerSnapshot,
              failureCategory: 'PROVIDER_DECLINED',
              planId: plan.id,
              amountAgorot,
              amountBeforeVatAgorot,
              vatAmountAgorot,
              currency: 'ILS',
              receiptDocId: null,
              leaseOwner: null,
              leaseExpiresAt: null,
              stateVersion: 1,
              nextActionAt: null,
              unknownSince: null,
              submittedAt: now,
              capturedAt: null,
              completedAt: null,
              reconciliationAttempts: 0,
              lastReconciledAt: null,
            }),
          );
        }
      }

      this.logger.log(
        `[demo-data][billing-qa] state=${state} subscription=${subscription.id} providerCalled=false`,
      );
      return {
        state,
        firebaseId,
        subscriptionId: subscription.id,
        obligationId: obligation?.id ?? null,
        attemptId: attempt?.id ?? null,
        providerCalled: false as const,
      };
    });
  }

  private async saveBillingQaPayer(m: EntityManager, profile: DemoProfile, subscriptionId: number) {
    const payer = {
      fullName: `${profile.user.fName} ${profile.user.lName}`, identityNumber: profile.user.id,
      email: profile.email, phone: profile.user.phone, businessNumber: profile.businesses[0]?.businessNumber ?? null,
    };
    await m.save(m.create(BillingPayerProfile, { ...payer, subscriptionId, version: 1, verifiedAt: new Date() }));
  }

  private async clearBillingQaFixture(
    m: EntityManager,
    firebaseId: string,
    subscriptionId: number,
  ): Promise<void> {
    await m.query(
      `UPDATE documents d
         JOIN billing_attempt a ON a.id = d.billing_attempt_id
         JOIN billing_obligation o ON o.id = a.obligation_id
          SET d.billing_attempt_id = NULL
        WHERE o.subscription_id = ?`,
      [subscriptionId],
    );
    await m.query(
      'DELETE FROM billing_event WHERE subscription_id = ? OR firebase_id = ?',
      [subscriptionId, firebaseId],
    );
    await m.query(
      `DELETE l FROM billing_attempt_obligation l
        JOIN billing_obligation o ON o.id = l.obligation_id
       WHERE o.subscription_id = ?`,
      [subscriptionId],
    );
    await m.query(
      'UPDATE billing_obligation SET active_attempt_id = NULL, satisfied_attempt_id = NULL WHERE subscription_id = ?',
      [subscriptionId],
    );
    await m.query(
      `DELETE a FROM billing_attempt a
        JOIN billing_obligation o ON o.id = a.obligation_id
       WHERE o.subscription_id = ?`,
      [subscriptionId],
    );
    await m.query('DELETE FROM billing_obligation WHERE subscription_id = ?', [subscriptionId]);
    await m.query('DELETE FROM billing_payer_profile WHERE subscription_id = ?', [subscriptionId]);
    await m.query('DELETE FROM cardcom_webhook_log WHERE subscription_id = ? OR firebase_id = ?', [subscriptionId, firebaseId]);
    await m.query(
      'UPDATE subscription SET payment_method_id = NULL, active_payment_method_update_attempt_id = NULL WHERE id = ?',
      [subscriptionId],
    );
    await m.query(
      'UPDATE payment_method SET source_update_attempt_id = NULL WHERE firebase_id = ?',
      [firebaseId],
    );
    await m.query(
      'UPDATE payment_method_update_attempt SET previous_payment_method_id = NULL, result_payment_method_id = NULL WHERE subscription_id = ?',
      [subscriptionId],
    );
    await m.query('DELETE FROM payment_method_update_attempt WHERE subscription_id = ?', [subscriptionId]);
    await m.query('DELETE FROM payment_method WHERE firebase_id = ?', [firebaseId]);
  }

  private async purgeBillingQaUser(
    m: EntityManager,
    firebaseId: string,
    deleted: Record<string, number>,
  ): Promise<void> {
    const subscription = await m.findOne(Subscription, { where: { firebaseId } });
    if (!subscription) return;
    await this.clearBillingQaFixture(m, firebaseId, subscription.id);
    const result = await m.delete(Subscription, { id: subscription.id });
    deleted.billingSubscriptions =
      (deleted.billingSubscriptions ?? 0) + (result.affected ?? 0);
  }

  /**
   * Find the profile's primary user, seeding the whole profile first if they
   * don't exist. Lets an admin hit either scenario action on a clean
   * environment without a separate "צור משתמש" click.
   */
  private async ensureProfileUser(
    profile: DemoProfile,
  ): Promise<{ firebaseId: string; seededUser: boolean }> {
    const userRepo = this.dataSource.getRepository(User);
    const existing = await userRepo.findOne({ where: { email: profile.email } });
    if (existing) return { firebaseId: existing.firebaseId, seededUser: false };

    this.logger.log(`[demo-data][scenario] ${profile.id} not seeded yet — seeding first`);
    const seeded = await this.seedProfile(profile.id);
    return { firebaseId: seeded.firebaseId, seededUser: true };
  }

  /**
   * Clone the scenario's bank rows onto the card source. Each twin copies the
   * bank row verbatim — same merchant, amount, date, currency, FX stamp and
   * bill — and only swaps `paymentIdentifier`, so the pair reads as one
   * purchase imported through two feeds (exactly the production duplicate).
   *
   * `externalTransactionId` gets a stable `-dup` suffix derived from the bank
   * row's own id, so re-running the action produces the same ids instead of
   * accumulating new rows.
   */
  private buildLegacyDuplicateRows(
    profile: DemoProfile,
    scenario: DemoLegacyDuplicateScenario,
    bankRows: Array<Partial<FullTransactionCache>>,
  ): Array<Partial<FullTransactionCache>> {
    // Guard the profile data: a merchant that matches nothing (typo, renamed
    // transaction) would silently produce fewer duplicate pairs than intended.
    const eligible = bankRows.filter(
      (r) => r.paymentIdentifier !== scenario.cardSourceName,
    );
    for (const merchant of scenario.duplicateMerchants) {
      if (!eligible.some((r) => r.merchantName === merchant)) {
        throw new Error(
          `legacyDuplicateScenario merchant "${merchant}" (profile ${profile.id}) matches no ` +
            `non-card transaction — nothing to duplicate`,
        );
      }
    }

    const wanted = new Set(scenario.duplicateMerchants);
    return eligible
      .filter((r) => wanted.has(r.merchantName!))
      .map(({ id: _bankRowId, ...row }) => ({
        // TypeORM insert populates generated IDs on the original bank rows.
        // Card twins are new records and must receive their own generated IDs.
        ...row,
        externalTransactionId: `${row.externalTransactionId}-dup`,
        paymentIdentifier: scenario.cardSourceName,
      }));
  }

  /**
   * Wipe and re-insert the demo user's transaction cache. Slim rows go too —
   * same as `testReset` does — because slim is the classification/confirmation
   * side of the very same transactions and is what the report queries read.
   * Keeping the duplicates' slim rows would leave them counted in reports
   * after they'd disappeared from the transactions page.
   */
  private async rebuildTransactionCache(
    m: EntityManager,
    firebaseId: string,
    rows: Array<Partial<FullTransactionCache>>,
  ): Promise<void> {
    if (rows.length > 0) {
      const sourceIds = [...new Set(rows.map(row => row.paymentIdentifier).filter((name): name is string => !!name))];
      const records = await this.resolveSourceRecordIds(m, firebaseId, sourceIds);
      rows.forEach(row => { row.sourceRecordId = records.get(row.paymentIdentifier!) ?? null; });
    }
    await m.delete(SlimTransaction, { userId: firebaseId });
    await m.delete(FullTransactionCache, { userId: firebaseId });
    if (rows.length > 0) {
      await m.insert(FullTransactionCache, rows);
    }
  }

  /**
   * The scenario's non-card sync rows, taken from the profile's declared
   * `sourceSyncStates` so consent/resource ids stay identical across both
   * states, with `transactionCount` re-derived from the rows just written.
   */
  private bankSyncRowsFromProfile(
    profile: DemoProfile,
    scenario: DemoLegacyDuplicateScenario,
    bankRows: Array<Partial<FullTransactionCache>>,
  ): Array<{
    sourceId: string;
    type: 'bank' | 'card';
    status: SourceSyncStatus;
    transactionCount: number;
  }> {
    return (profile.sourceSyncStates ?? [])
      .filter((s) => s.sourceId !== scenario.cardSourceName)
      .map((s) => ({
        sourceId: s.sourceId,
        type: s.type,
        status: s.status,
        transactionCount: bankRows.filter((r) => r.paymentIdentifier === s.sourceId).length,
      }));
  }

  /**
   * Delete-then-insert the given `user_source_sync_state` rows, preserving the
   * profile's declared consent/resource ids. Delete-then-insert (rather than
   * update) keeps the action idempotent whichever state the row was in.
   */
  private async writeSourceSyncRows(
    m: EntityManager,
    firebaseId: string,
    profile: DemoProfile,
    rows: Array<{
      sourceId: string;
      type: 'bank' | 'card';
      status: SourceSyncStatus;
      transactionCount: number;
    }>,
  ): Promise<void> {
    if (rows.length === 0) return;
    const declared = new Map(
      (profile.sourceSyncStates ?? []).map((s) => [s.sourceId, s]),
    );
    const sourceRecordIds = await this.resolveSourceRecordIds(
      m,
      firebaseId,
      rows.map((row) => row.sourceId),
    );
    await m.delete(UserSourceSyncState, {
      userId: firebaseId,
      sourceRecordId: In([...sourceRecordIds.values()]),
    });
    await m.insert(
      UserSourceSyncState,
      rows.map((r) => ({
        userId: firebaseId,
        sourceRecordId: sourceRecordIds.get(r.sourceId),
        sourceId: r.sourceId,
        type: r.type,
        resourceId: declared.get(r.sourceId)?.resourceId ?? null,
        consentId: declared.get(r.sourceId)?.consentId ?? null,
        status: r.status,
        transactionCount: r.transactionCount,
        error: null,
      })),
    );
  }

  /**
   * Force the user-level sync row to completed/success so the transactions
   * fetch gate stays open on the freshly rebuilt cache. Upsert — a demo user
   * seeded with `hasOpenBanking: false` has no row. Never clobbers a row
   * mid-sync.
   */
  private async markUserSyncCompleted(
    m: EntityManager,
    firebaseId: string,
    rowsWritten: number,
  ): Promise<void> {
    const now = new Date();
    const updated = await m
      .createQueryBuilder()
      .update(UserSyncState)
      .set({
        fullProcessStatus: 'completed',
        fullResultStatus: 'success',
        fullRowsWritten: rowsWritten,
        fullFinishedAt: now,
        fullSkipReason: null,
        fullFailureReason: null,
      })
      .where('userId = :userId', { userId: firebaseId })
      .andWhere('fullProcessStatus != :running', { running: 'running' })
      .execute();
    if ((updated.affected ?? 0) > 0) return;

    const exists = await m.findOne(UserSyncState, { where: { userId: firebaseId } });
    if (exists) return; // row exists but is 'running' — leave the sync alone
    await m.insert(UserSyncState, {
      userId: firebaseId,
      triggeredBy: 'manual',
      fullProcessStatus: 'completed',
      fullResultStatus: 'success',
      fullRowsWritten: rowsWritten,
      fullStartedAt: now,
      fullFinishedAt: now,
      lastSourcesRefreshAt: now,
    });
  }

  async resetProfile(profileId: string): Promise<DemoResetResult> {
    const onboarding = this.onboardingKey(profileId);
    if (onboarding) {
      const result = await this.resetOnboardingDemo(this.onboardingOwnerRequest(onboarding));
      return { existed: true, deletedRows: result.dbRowsReset };
    }
    const profile = this.findProfile(profileId);
    const userRepo = this.dataSource.getRepository(User);
    const primary = await userRepo.findOne({ where: { email: profile.email } });

    if (!primary) {
      // Orphan cleanup: maybe Firebase users exist without DB rows. Walk all
      // emails (primary + clients) and delete any orphan Firebase user.
      await this.deleteFirebaseUserByEmail(profile.email);
      for (const c of profile.delegatedClients ?? []) {
        await this.deleteFirebaseUserByEmail(c.email);
      }
      return { existed: false, deletedRows: {} };
    }

    // Resolve client firebaseIds from the DB by email.
    const clientUsers: User[] = [];
    for (const c of profile.delegatedClients ?? []) {
      const cu = await userRepo.findOne({ where: { email: c.email } });
      if (cu) clientUsers.push(cu);
    }

    const allFirebaseIds = [primary.firebaseId, ...clientUsers.map((u) => u.firebaseId)];
    const deleted: Record<string, number> = {};

    await this.dataSource.transaction(async (m) => {
      await m.query('SET FOREIGN_KEY_CHECKS = 0');
      try {
        // Purge clients first so Delegations on either side get caught.
        for (const cu of clientUsers) {
          await this.purgeUserData(m, cu.firebaseId, deleted);
        }
        if (profile.billingQaScenario) {
          await this.purgeBillingQaUser(m, primary.firebaseId, deleted);
        }
        await this.purgeUserData(m, primary.firebaseId, deleted);
      } finally {
        await m.query('SET FOREIGN_KEY_CHECKS = 1');
      }
    });

    // Firebase deletes OUTSIDE the DB transaction.
    for (const uid of allFirebaseIds) {
      await admin.auth()
        .deleteUser(uid)
        .catch((e: any) => {
          if (e?.code !== 'auth/user-not-found') {
            this.logger.warn(`[demo-data] failed to delete firebase ${uid}: ${e?.message ?? e}`);
          }
        });
    }
    // Belt-and-braces: any clients that didn't have a DB row but might still
    // have a Firebase account.
    for (const c of profile.delegatedClients ?? []) {
      if (!clientUsers.some((u) => u.email === c.email)) {
        await this.deleteFirebaseUserByEmail(c.email);
      }
    }

    this.logger.log(
      `[demo-data] reset ${profile.id}: ${JSON.stringify(deleted)} (${allFirebaseIds.length} firebase user(s))`,
    );
    return { existed: true, deletedRows: deleted };
  }

  async applyBillingQaScenario(
    profileId: string,
    state: BillingQaScenarioState,
  ): Promise<DemoBillingQaScenarioResult> {
    const profile = this.findProfile(profileId);
    if (!profile.billingQaScenario) {
      throw new NotFoundException(
        `Demo profile "${profileId}" does not declare a billingQaScenario`,
      );
    }
    if (isBillingQaTrial(state)) {
      const reason = cardcomQaUnavailableReason();
      if (reason) throw new ForbiddenException(reason);
    }
    if (state === 'RESET_TRIAL' && !isBillingQaDevelopment()) {
      throw new ForbiddenException('איפוס ניסיון דמו זמין רק בסביבת הפיתוח');
    }
    if (!isBillingQaTrial(state) && !['RESET_TRIAL', 'ACTIVE_OVERDUE', 'PAST_DUE', 'DECLINED'].includes(state)) {
      throw new ConflictException(`Unsupported billing QA state: ${state}`);
    }
    if (state === 'RESET_TRIAL') {
      const demo = await this.dataSource.getRepository(User).findOne({ where: { email: profile.email } });
      if (!demo) throw new NotFoundException('יש ליצור את משתמש הדמו לפני שמאפסים את החיוב');
      return { ...await this.applyBillingQaScenarioForUser(demo.firebaseId, profile, state), seededUser: false };
    }
    const { firebaseId, seededUser } = await this.ensureProfileUser(profile);
    const result = await this.applyBillingQaScenarioForUser(
      firebaseId,
      profile,
      state,
    );
    return { ...result, seededUser };
  }

  // ---------------- Internals ----------------

  private findProfile(id: string): DemoProfile {
    if (id === 'onboarding-exempt' || id === 'onboarding-licensed') throw new ForbiddenException('Use the dedicated onboarding demo action');
    const profile = DEMO_PROFILES.find((p) => p.id === id);
    if (!profile) {
      throw new NotFoundException(`Demo profile "${id}" not found`);
    }
    return profile;
  }

  private async createFirebaseUser(
    email: string,
    password: string,
    user: { fName: string; lName: string },
  ): Promise<string> {
    try {
      const fb = await admin.auth().createUser({
        email,
        password,
        displayName: `${user.fName} ${user.lName}`,
        emailVerified: true,
      });
      return fb.uid;
    } catch (e: any) {
      if (e?.code === 'auth/email-already-exists') {
        throw new ConflictException(
          `המשתמש ${email} כבר קיים בפיירבייס - יש ללחוץ על אפס תחילה`,
        );
      }
      throw e;
    }
  }

  /**
   * Seed all DB rows for a single user (primary OR a delegated client):
   * User → Businesses → Bills + Sources → FullTransactionCache → UserSyncState.
   *
   * @param m TypeORM entity manager (must be inside a transaction).
   * @param firebaseId Firebase UID for this user.
   * @param data       The seedable slice (DemoProfile or DemoClient).
   * @param profile    The owning profile — used for the externalTransactionId
   *                   prefix so cache rows are easy to identify.
   */
  private async seedUserAndData(
    m: EntityManager,
    firebaseId: string,
    data: DemoSeedable,
    profile: DemoProfile,
  ): Promise<void> {
    const isPrimary = data.email === profile.email;
    const externalIdPrefix = isPrimary
      ? `demo-${profile.id}`
      : `demo-${profile.id}-${data.email.replace(/[^a-z0-9]/gi, '').slice(0, 24)}`;

    // Backdate createdAt so the auto-task generator's lookback window catches
    // past periods. The generator uses `max(business.createdAt, today - LOOKBACK)`
    // as its lower bound; without backdating, "createdAt = now()" would exclude
    // every past period and the משימות tab + workflows would be empty after a
    // fresh seed. 24 months covers PERIODIC_LOOKBACK_MONTHS (12) and lets the
    // ANNUAL_LOOKBACK_YEARS (5) horizon include last year's annual report task.
    const backdatedCreatedAt = new Date();
    backdatedCreatedAt.setUTCMonth(backdatedCreatedAt.getUTCMonth() - 24);

    // 1. User row — spouse fields mapped onto User.spouse* columns.
    await m.save(
      m.create(User, {
        firebaseId,
        email: data.email,
        fName: data.user.fName,
        lName: data.user.lName,
        id: data.user.id,
        gender: data.user.gender,
        dateOfBirth: new Date(data.user.dateOfBirth),
        phone: data.user.phone,
        city: data.user.city,
        employmentStatus: data.user.employmentStatus,
        familyStatus: data.user.familyStatus,
        role: data.role ?? [UserRole.REGULAR],
        businessStatus:
          data.businesses.length >= 2
            ? BusinessStatus.MULTI_BUSINESS
            : data.businesses.length === 1
              ? BusinessStatus.SINGLE_BUSINESS
              : BusinessStatus.NO_BUSINESS,
        // Default true for users with bank data; profile can opt out (e.g. an
        // accountant with no personal banking) by setting hasOpenBanking: false.
        hasOpenBanking: data.hasOpenBanking ?? true,
        createdAt: backdatedCreatedAt,
        spouseFName: data.spouse?.fName ?? null,
        spouseLName: data.spouse?.lName ?? null,
        spouseId: data.spouse?.id ?? null,
        spousePhone: data.spouse?.phone ?? null,
        spouseEmail: data.spouse?.email ?? null,
        spouseGender: data.spouse?.gender ?? null,
        spouseDateOfBirth: data.spouse
          ? new Date(data.spouse.dateOfBirth)
          : null,
        spouseEmploymentStatus: data.spouse?.employmentStatus ?? null,
      }),
    );

    // Ordinary demo subscription row — same trial-creation path as signup()/delegation, so
    // demo users get identical TRIAL/all-modules access to real users instead
    // of a hand-rolled modulesAccess list. Runs outside the `m` transaction
    // (BillingService manages its own repos) but is idempotent by firebaseId,
    // so a retry after a partial failure is safe.
    if (this.onboardingKey(profile.id)) await this.ensureOnboardingSubscription(m, firebaseId);
    else await this.usersService.ensureTrialSubscription(firebaseId);

    // 2. Businesses — apply VAT/tax defaults the way users.service.signup() does.
    for (const b of data.businesses) {
      await m.save(
        m.create(Business, {
          firebaseId,
          businessName: b.businessName,
          businessNumber: b.businessNumber,
          proprietorRole:
            b.proprietorRole ??
            (data.spouse && b.businessNumber === data.spouse.id
              ? BusinessProprietorRole.SPOUSE
              : BusinessProprietorRole.PRIMARY),
          businessType: b.businessType,
          businessField: b.businessField ?? null,
          businessAddress: b.businessAddress ?? null,
          advanceTaxPercent: b.advanceTaxPercent ?? null,
          vatReportingType:
            b.businessType === BusinessType.EXEMPT
              ? VATReportingType.NOT_REQUIRED
              : VATReportingType.DUAL_MONTH_REPORT,
          taxReportingType: TaxReportingType.DUAL_MONTH_REPORT,
        }),
      );
    }

    // Force-backdate Business.createdAt — the entity uses `@CreateDateColumn`
    // which TypeORM auto-fills with NOW() on insert. We need it in the past so
    // the task generator's lookback enumerates historical VAT/advance-tax
    // periods + last year's annual report.
    if (data.businesses.length > 0) {
      await m.update(Business, { firebaseId }, { createdAt: backdatedCreatedAt });
    }

    // 3. Bills + Sources — build maps for transaction enrichment.
    const billIdByKey: Record<string, number> = {};
    const billNameByKey: Record<string, string> = {};
    const paymentIdentifierByBillKey: Record<string, string> = {};
    for (const bill of data.bills) {
      const saved = await m.save(
        m.create(Bill, {
          billName: bill.billName,
          userId: firebaseId,
          businessNumber: bill.businessNumberRef,
        }),
      );
      billIdByKey[bill.key] = saved.id;
      billNameByKey[bill.key] = bill.billName;
      const firstSource = bill.sources[0];
      if (firstSource) {
        paymentIdentifierByBillKey[bill.key] = firstSource.sourceName;
      }
      for (const s of bill.sources) {
        await m.save(
          m.create(Source, {
            userId: firebaseId,
            sourceName: s.sourceName,
            sourceType: s.sourceType,
            connectionRole: s.connectionRole ?? 'primary',
            // Persisted exactly the way refreshUserSources persists a real
            // Feezback detection: `true` for a Direct/Debit card, NULL when
            // the profile doesn't say (every pre-existing profile).
            isDirect: s.isDirect ?? null,
            bill: saved,
          }),
        );
      }
    }

    // 3b. Standalone sources — orphan Source rows (bill: null) for the
    //     "OB-connected, no bills yet" profile. Without these, the
    //     associate-to-bill endpoint (POST /transactions/:billId/sources)
    //     refuses to attach because it expects the Source row to already
    //     exist from a prior OB sync.
    for (const s of data.standaloneSources ?? []) {
      await m.save(
        m.create(Source, {
          userId: firebaseId,
          sourceName: s.sourceName,
          sourceType: s.sourceType,
          connectionRole: s.connectionRole ?? 'primary',
          isDirect: s.isDirect ?? null,
        }),
      );
    }

    // 4. FullTransactionCache rows — all unclassified for v1.
    const today = new Date();
    const todayUtc = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
    );
    // Build rows sequentially with await — FX rate lookups go through
    // FxRateService which caches per (date, currency), so repeat calls
    // are cheap. Using the SAME rate source the OCR pipeline uses means
    // a demo USD transaction and an OCR'd USD invoice on the same date
    // end up with identical ilsAmount values — without this, the matcher
    // can't pair foreign-currency rows because both sides disagree by
    // whatever gap exists between the BOI live rate and any hardcoded
    // fallback we'd otherwise have used here.
    const cacheRows: Array<Partial<FullTransactionCache>> = [];
    for (let i = 0; i < data.transactions.length; i++) {
      const t = data.transactions[i];
      const txDate = this.resolveDemoTransactionDate(t, todayUtc, profile.expenseReviewScenario === true);

      // billKey omitted → unassigned transaction (billId/billName null).
      // billKey set → pre-associate to that bill. The transaction's own
      // `paymentIdentifier` wins when explicitly set (so a single bill can
      // back multiple sources — typical: one bill with BANK + CARD sources,
      // each transaction tagged with the matching identifier). Only fall
      // back to the bill's first source when the transaction didn't carry
      // its own identifier.
      let billId: number | null = null;
      let billName: string | null = null;
      let paymentIdentifier: string | null = t.paymentIdentifier ?? null;
      if (t.billKey) {
        const resolved = billIdByKey[t.billKey];
        if (resolved === undefined) {
          throw new Error(
            `Transaction at index ${i} (user ${data.email}) references unknown billKey "${t.billKey}"`,
          );
        }
        billId = resolved;
        billName = billNameByKey[t.billKey] ?? null;
        if (paymentIdentifier == null) {
          paymentIdentifier = paymentIdentifierByBillKey[t.billKey] ?? null;
        }
      }

      const currency = t.currency ?? 'ILS';
      const fxRate =
        currency === 'ILS' ? null : await this.fxRateService.getRate(txDate, currency);
      const ilsAmount = fxRate != null ? Number((t.amount * fxRate).toFixed(2)) : null;
      cacheRows.push({
        externalTransactionId: `${externalIdPrefix}-${i}`,
        userId: firebaseId,
        billId,
        billName,
        businessNumber: t.businessNumberRef,
        merchantName: t.merchantName,
        paymentIdentifier,
        transactionDate: txDate,
        amount: t.amount,
        currency,
        ilsAmount,
        fxRateToIls: fxRate,
        confirmed: false,
        isRecognized: false,
        vatPercent: 0,
        taxPercent: 0,
        reductionPercent: 0,
        isEquipment: false,
      });
    }
    if (cacheRows.length > 0) {
      await m.insert(FullTransactionCache, cacheRows);
    }

    // 5. UserSyncState — seed a "completed" row for every Open-Banking user
    //    so the dashboard's transactions endpoint passes its sync-state gate.
    //    Includes profiles that have transactions but no bills yet (the user
    //    is expected to create the bills as part of the demo). Skip only for
    //    users who opted out of OB (e.g. an accountant with no personal banking).
    if (data.hasOpenBanking ?? true) {
      await m.insert(UserSyncState, {
        userId: firebaseId,
        triggeredBy: 'manual',
        fullProcessStatus: 'completed',
        fullResultStatus: 'success',
        fullRowsWritten: cacheRows.length,
        fullStartedAt: new Date(),
        fullFinishedAt: new Date(),
        lastSourcesRefreshAt: new Date(),
      });
    }

    // 6. UserSourceSyncState — the per-source outcome rows the dashboard sync
    //    panel and the settings sources table read. Opt-in: profiles that
    //    don't declare `sourceSyncStates` get no rows, exactly as before.
    await this.applyProfileSourceState(m, firebaseId, data, cacheRows);
  }

  /**
   * Write the profile's declared per-source state:
   *   - re-assert `Source.isDirect` for every declared source that carries it,
   *   - replace the `user_source_sync_state` rows for the declared sourceIds.
   *
   * Shared by the initial seed and `testReset` so a reset lands on exactly the
   * same state as a fresh seed (Requirement: a Direct card must survive both
   * with `isDirect = true` and status `skipped_direct`).
   *
   * `transactionCount` defaults to the number of `cacheRows` whose resolved
   * `paymentIdentifier` matches the sourceId — so a Direct card, which by
   * design gets no generated transactions, reports 0 without hardcoding it.
   *
   * No-ops entirely when the profile declares no `sourceSyncStates`.
   */
  private async applyProfileSourceState(
    m: EntityManager,
    firebaseId: string,
    data: DemoSeedable,
    cacheRows: Array<Partial<FullTransactionCache>>,
    enableDirectExclusion = false,
  ): Promise<number> {
    const scenario = (data as DemoProfile).legacyDuplicateScenario;
    if (scenario) {
      const sub = await m.findOne(SubCategory, { where: { systemKey: 'DIRECT_CARD_BANK_PAYMENT', ownerType: OwnerType.SYSTEM }, relations: ['category'] });
      if (!sub) throw new Error('Apply direct-card-cashflow.sql before seeding the Direct-card demo');
      const sourceNames = [...new Set([
        scenario.cardSourceName,
        ...cacheRows.map(row => row.paymentIdentifier).filter((name): name is string => !!name),
      ])];
      const ids = await this.resolveSourceRecordIds(m, firebaseId, sourceNames);
      // Initial seed/reset inserts bank rows before reaching this helper.
      // Exclusion requires permanent bank provenance, just like real imports.
      for (const row of cacheRows) {
        if (row.sourceRecordId != null || !row.paymentIdentifier) continue;
        row.sourceRecordId = ids.get(row.paymentIdentifier)!;
        await m.update(FullTransactionCache,
          { userId: firebaseId, externalTransactionId: row.externalTransactionId },
          { sourceRecordId: row.sourceRecordId });
      }
      if (!cacheRows.some(row => row.paymentIdentifier === scenario.cardSourceName)) {
        const cards = this.buildLegacyDuplicateRows(data as DemoProfile, scenario, cacheRows).map(row => ({ ...row, sourceRecordId: ids.get(scenario.cardSourceName), subCategoryId: null }));
        if (cards.length) await m.insert(FullTransactionCache, cards);
        cacheRows.push(...cards);
      }
      for (const row of cacheRows) {
        if (row.paymentIdentifier === scenario.cardSourceName || !scenario.duplicateMerchants.includes(row.merchantName!)) continue;
        Object.assign(row, { category: sub.category.name, subCategory: sub.name, subCategoryId: sub.id, merchantName: 'כרטיס דיירקט', isRecognized: false });
        await m.update(FullTransactionCache, { userId: firebaseId, externalTransactionId: row.externalTransactionId }, { category: row.category, subCategory: row.subCategory, subCategoryId: sub.id, merchantName: row.merchantName, isRecognized: false });
      }
      // Fresh seed/reset lets the owner discover and enable the preference.
      // Only the explicit admin "apply fix" action starts with exclusion on.
      await m.update(User, { firebaseId }, { excludeDirectCardBankTransactionsFromCashflow: enableDirectExclusion });
      await m.update(UserSyncState, { userId: firebaseId }, { fullRowsWritten: cacheRows.length });
    }
    const states = data.sourceSyncStates ?? [];
    if (states.length === 0) return 0;

    // Every declared sourceId must belong to a source this profile actually
    // creates — otherwise the settings-page join (sourceName == sourceId)
    // silently renders an unlinked row. Fail loudly at seed time instead.
    const declaredSources = [
      ...data.bills.flatMap((b) => b.sources),
      ...(data.standaloneSources ?? []),
    ];
    const knownSourceNames = new Set(declaredSources.map((s) => s.sourceName));
    for (const s of states) {
      if (!knownSourceNames.has(s.sourceId)) {
        throw new Error(
          `sourceSyncStates entry "${s.sourceId}" (user ${data.email}) does not match any ` +
            `Source.sourceName on this profile — the frontend joins on that value`,
        );
      }
    }

    // Re-assert isDirect (idempotent — already correct on a fresh seed, but
    // testReset relies on this to restore the flag if anything cleared it).
    for (const s of declaredSources) {
      if (s.isDirect === undefined) continue;
      await m.update(
        Source,
        { userId: firebaseId, sourceName: s.sourceName },
        { isDirect: s.isDirect },
      );
    }

    const countBySource = new Map<string, number>();
    for (const row of cacheRows) {
      const pid = row.paymentIdentifier;
      if (!pid) continue;
      countBySource.set(pid, (countBySource.get(pid) ?? 0) + 1);
    }

    const sourceRecordIds = await this.resolveSourceRecordIds(
      m,
      firebaseId,
      states.map((state) => state.sourceId),
    );
    await m.delete(UserSourceSyncState, {
      userId: firebaseId,
      sourceRecordId: In([...sourceRecordIds.values()]),
    });
    await m.insert(
      UserSourceSyncState,
      states.map((s) => ({
        userId: firebaseId,
        sourceRecordId: sourceRecordIds.get(s.sourceId),
        sourceId: s.sourceId,
        type: s.type,
        resourceId: s.resourceId ?? null,
        consentId: s.consentId ?? null,
        status: s.status,
        transactionCount: s.transactionCount ?? countBySource.get(s.sourceId) ?? 0,
        error: s.error ?? null,
      })),
    );
    return states.length;
  }

  /** Resolve fixture source names to the permanent Source ids required by sync state. */
  private async resolveSourceRecordIds(
    m: EntityManager,
    firebaseId: string,
    sourceIds: string[],
  ): Promise<Map<string, number>> {
    const uniqueSourceIds = [...new Set(sourceIds)];
    const sources = await m.find(Source, {
      where: {
        userId: firebaseId,
        sourceName: In(uniqueSourceIds),
      },
    });
    const sourcesByName = new Map<string, Source[]>();
    for (const source of sources) {
      const matches = sourcesByName.get(source.sourceName) ?? [];
      matches.push(source);
      sourcesByName.set(source.sourceName, matches);
    }

    const resolved = new Map<string, number>();
    for (const sourceId of uniqueSourceIds) {
      const matches = sourcesByName.get(sourceId) ?? [];
      if (matches.length !== 1) {
        throw new Error(
          `Demo source "${sourceId}" (user ${firebaseId}) resolved to ${matches.length} Source rows; expected exactly one`,
        );
      }
      resolved.set(sourceId, matches[0].id);
    }
    return resolved;
  }

  /**
   * Delete every DB row scoped to a single firebaseId. Counts accumulate into
   * the shared `deleted` map so the response shows the cumulative totals.
   */
  private async purgeUserData(
    m: EntityManager,
    firebaseId: string,
    deleted: Record<string, number>,
    preserveRegistration = false,
  ): Promise<void> {
    // Capture business numbers BEFORE deleting Business rows — Documents and
    // bookkeeping rows are scoped by `issuerBusinessNumber`, not by user.
    const businesses = await m.find(Business, { where: { firebaseId } });
    const businessNumbers = businesses
      .map((b) => b.businessNumber)
      .filter((n): n is string => !!n);

    const inc = async (key: string, n: Promise<number>): Promise<void> => {
      deleted[key] = (deleted[key] ?? 0) + (await n);
    };

    // Transactions / classification chain — scoped by userId.
    await inc('slimTransactions', this.deleteAndCount(m, SlimTransaction, { userId: firebaseId }));
    await inc('fullCache', this.deleteAndCount(m, FullTransactionCache, { userId: firebaseId }));
    await inc('classifiedRules', this.deleteAndCount(m, ClassifiedTransactions, { userId: firebaseId }));
    await inc('userTxCacheState', this.deleteAndCount(m, UserTransactionCacheState, { userId: firebaseId }));
    await inc('userSyncState', this.deleteAndCount(m, UserSyncState, { userId: firebaseId }));
    await inc('userSourceSyncState', this.deleteAndCount(m, UserSourceSyncState, { userId: firebaseId }));
    await inc('sources', this.deleteAndCount(m, Source, { userId: firebaseId }));
    await inc('bills', this.deleteAndCount(m, Bill, { userId: firebaseId }));

    // User-scoped catalog rows. Delete in foreign-key order:
    // sub_category → category / booking_account → accounting_section.
    await inc('catalogSubCategories', this.deleteAndCount(m, SubCategory, { userId: firebaseId }));
    await inc('catalogCategories', this.deleteAndCount(m, Category, { userId: firebaseId }));
    if (businessNumbers.length > 0) {
      const clientChartKeys = businessNumbers.map((bn) => `CLIENT_${bn}`);
      await inc('catalogAccounts', this.deleteAndCount(m, BookingAccount, { chartOwnerKey: In(clientChartKeys) }));
      await inc('catalogSections', this.deleteAndCount(m, AccountingSection, { chartOwnerKey: In(clientChartKeys) }));
    }

    // Bookkeeping (mostly userId-scoped).
    await inc('expenses', this.deleteAndCount(m, Expense, { userId: firebaseId }));
    await inc('incomes', this.deleteAndCount(m, Income, { userId: firebaseId }));
    await inc('suppliers', this.deleteAndCount(m, Supplier, { userId: firebaseId }));
    await inc('bookkeepingClients', this.deleteAndCount(m, Clients, { userId: firebaseId }));
    await inc('settingDocuments', this.deleteAndCount(m, SettingDocuments, { userId: firebaseId }));

    // Documents + their child rows are scoped by `issuerBusinessNumber`.
    if (businessNumbers.length > 0) {
      await inc('docLines', this.deleteAndCount(m, DocLines, { issuerBusinessNumber: In(businessNumbers) }));
      await inc('docPayments', this.deleteAndCount(m, DocPayments, { issuerBusinessNumber: In(businessNumbers) }));
      await inc('documents', this.deleteAndCount(m, Documents, { issuerBusinessNumber: In(businessNumbers) }));
      await inc('journalLines', this.deleteAndCount(m, JournalLine, { issuerBusinessNumber: In(businessNumbers) }));
      await inc('journalEntries', this.deleteAndCount(m, JournalEntry, { issuerBusinessNumber: In(businessNumbers) }));
      // Also purge rows keyed by firebaseId (new rows created after the firebaseId column was added).
      // These may not match businessNumbers if businessNumber changed, or if this is a shared-number scenario.
      await inc('journalLines', this.deleteAndCount(m, JournalLine, { firebaseId }));
      await inc('journalEntries', this.deleteAndCount(m, JournalEntry, { firebaseId }));
      // Per-business journal running-number counter rows. These live in
      // SettingDocuments keyed on userId = businessNumber (NOT the firebaseId),
      // docType = JOURNAL_ENTRY — so the userId-scoped SettingDocuments delete
      // below misses them. Clear them here so a re-seed restarts entryNumber.
      // TODO(cleanup, do not remove yet): once existing SettingDocuments JOURNAL_ENTRY
      // rows are migrated to userId=firebaseId (separate task), this block becomes
      // redundant — line 1515's generic { userId: firebaseId } delete will already
      // catch them. Remove only after that migration has run in this environment.
      await inc('journalCounters', this.deleteAndCount(m, SettingDocuments, { userId: In(businessNumbers), docType: DocumentType.JOURNAL_ENTRY }));
      // ExtractedDocument is OCR output keyed by businessNumber. Scoping by
      // businessNumber (not user.index) so re-seeds of a demo profile don't
      // leave orphans tied to the previous Firebase user's index — the
      // matcher reads by businessNumber and would otherwise pair stale
      // orphans with the new user's slim transactions.
      await inc('extractedDocuments', this.deleteAndCount(m, ExtractedDocument, { businessNumber: In(businessNumbers) }));
    }

    // Workflow / collaboration side.
    await inc('delegationsAsClient', this.deleteAndCount(m, Delegation, { userId: firebaseId }));
    await inc('delegationsAsAgent', this.deleteAndCount(m, Delegation, { agentId: firebaseId }));
    await inc('accountantTasksAsClient', this.deleteAndCount(m, AccountantTask, { clientFirebaseId: firebaseId }));
    await inc('accountantTasksAsAccountant', this.deleteAndCount(m, AccountantTask, { accountantFirebaseId: firebaseId }));
    await inc('reportWorkflows', this.deleteAndCount(m, ReportWorkflow, { clientFirebaseId: firebaseId }));

    // AnnualReportFile cascades through annual_report — raw query for the join.
    const arfResult = await m.query(
      'DELETE arf FROM annual_report_file arf JOIN annual_report ar ON ar.id = arf.annualReportId WHERE ar.clientFirebaseId = ?',
      [firebaseId],
    );
    deleted.annualReportFiles =
      (deleted.annualReportFiles ?? 0) +
      ((arfResult as { affectedRows?: number })?.affectedRows ?? 0);

    await inc('annualReports', this.deleteAndCount(m, AnnualReport, { clientFirebaseId: firebaseId }));

    // User-level.
    if (preserveRegistration) return;
    await inc('moduleSubscriptions', this.deleteAndCount(m, UserModuleSubscription, { firebaseId }));
    await inc('children', this.deleteAndCount(m, Child, { parentUserID: firebaseId }));
    await inc('businesses', this.deleteAndCount(m, Business, { firebaseId }));
    await inc('users', this.deleteAndCount(m, User, { firebaseId }));
  }

  private async deleteAndCount<T>(
    m: EntityManager,
    entity: new () => T,
    where: object,
  ): Promise<number> {
    try {
      const r = await m.delete(entity as any, where as any);
      return r.affected ?? 0;
    } catch (e: any) {
      if (e?.code === 'ER_NO_SUCH_TABLE') return 0;
      throw e;
    }
  }

  /**
   * Provision Drive folders for the profile's primary user (idempotent
   * find-or-create) and upload every PDF in `profile.seedDriveFiles.sourceDir`
   * into the first business's inbox/. Returns the number of files uploaded.
   *
   * Called from both the initial seed (post-DB-commit) and the test-reset
   * endpoint (post-DB-wipe). Idempotent — re-running it on an already-
   * provisioned user just refreshes the inbox.
   *
   * Each step logs with `[demo-data][drive]` so a partial failure is easy
   * to trace from the backend log. An unrecoverable step (no user found,
   * no businesses, business-folder create throws, sample dir missing)
   * throws here and the caller decides whether to surface or swallow.
   */
  private async provisionDriveAndSamplesForProfile(
    firebaseId: string,
    profile: DemoProfile,
  ): Promise<DriveSeedInfo | null> {
    if (!profile.seedDriveFiles) {
      this.logger.log(
        `[demo-data][drive] profile ${profile.id} has no seedDriveFiles — skipping`,
      );
      return null;
    }

    const tag = `profile=${profile.id} fid=${firebaseId.substring(0, 8)}...`;
    this.logger.log(`[demo-data][drive] START ${tag}`);

    // ── Step 1: locate the User row written by the DB transaction. ──
    const userRepo = this.dataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { firebaseId } });
    if (!user) {
      throw new Error(
        `[demo-data][drive] user ${firebaseId} not found in DB after seed — txn might not have committed`,
      );
    }
    this.logger.log(
      `[demo-data][drive] step 1: loaded User index=${user.index} email=${user.email} (existing driveFolderId=${user.driveFolderId ?? '∅'}) ${tag}`,
    );

    // ── Step 2: user-root Drive folder (find-or-create). ──
    const folderName = `${user.fName ?? ''} ${user.lName ?? ''}`.trim() || user.email;
    this.logger.log(
      `[demo-data][drive] step 2: createUserFolder name="${folderName}" share=${user.email} ${tag}`,
    );
    let userFolderId: string;
    try {
      userFolderId = await this.driveService.createUserFolder(folderName, user.email);
    } catch (err) {
      this.logger.error(
        `[demo-data][drive] step 2 FAILED ${tag}: ${(err as Error)?.message ?? err}`,
        (err as Error)?.stack,
      );
      throw err;
    }
    this.logger.log(`[demo-data][drive] step 2 OK userFolderId=${userFolderId} ${tag}`);

    if (user.driveFolderId !== userFolderId) {
      await userRepo.update({ firebaseId }, { driveFolderId: userFolderId });
      this.logger.log(`[demo-data][drive] persisted user.driveFolderId=${userFolderId} ${tag}`);
    }

    // ── Step 3: load Businesses written by the same DB transaction. ──
    const businessRepo = this.dataSource.getRepository(Business);
    const businesses = await businessRepo.find({ where: { firebaseId } });
    this.logger.log(
      `[demo-data][drive] step 3: loaded ${businesses.length} business(es) for ${tag}`,
    );
    if (businesses.length === 0) {
      throw new Error(
        `[demo-data][drive] no Business rows for firebaseId=${firebaseId} — profile/seed bug, can't provision inbox`,
      );
    }

    // ── Step 4: per-business folder + inbox/processed sub-folders. ──
    let firstInboxFolderId: string | null = null;
    const processedFolders = new Map<string, string>();
    for (const b of businesses) {
      this.logger.log(
        `[demo-data][drive] step 4: ensureBusinessFolder biz=${b.businessNumber} name="${b.businessName}" under userFolderId=${userFolderId} ${tag}`,
      );
      let folders;
      try {
        folders = await this.driveService.ensureBusinessFolder(
          userFolderId,
          b.businessName,
        );
      } catch (err) {
        this.logger.error(
          `[demo-data][drive] step 4 FAILED for biz=${b.businessNumber} ("${b.businessName}") ${tag}: ${(err as Error)?.message ?? err}`,
          (err as Error)?.stack,
        );
        throw err;
      }
      this.logger.log(
        `[demo-data][drive] step 4 OK biz=${b.businessNumber} folderId=${folders.folderId} inbox=${folders.inboxFolderId} processed=${folders.processedFolderId} ${tag}`,
      );

      // Persist with a targeted update — avoids touching unrelated columns
      // (createdAt audit columns, etc.) that a full `.save(entity)` might.
      await businessRepo.update(
        { id: b.id },
        {
          driveFolderId: folders.folderId,
          driveInboxFolderId: folders.inboxFolderId,
          driveProcessedFolderId: folders.processedFolderId,
        },
      );

      if (firstInboxFolderId == null) {
        firstInboxFolderId = folders.inboxFolderId;
      }
      processedFolders.set(b.businessNumber, folders.processedFolderId);
    }

    if (!firstInboxFolderId) {
      throw new Error(
        `[demo-data][drive] no inbox folder resolved for ${firebaseId} after ensureBusinessFolder loop`,
      );
    }

    // ── Step 5: upload sample PDFs. ──
    this.logger.log(
      `[demo-data][drive] step 5: uploadSampleFiles inbox=${firstInboxFolderId} sourceDir=${profile.seedDriveFiles.sourceDir} ${tag}`,
    );
    if (profile.expenseReviewScenario) {
      const files = new Map<string, string>();
      try {
        // Wait for every upload in a batch before cleanup; no late uploads can leak.
        for (const business of businesses) {
          const samples = expenseReviewSamples(user.hasOpenBanking, business.businessType).filter(s => s.document);
          for (let i = 0; i < samples.length; i += 4) {
            const results = await Promise.allSettled(samples.slice(i, i + 4).map(async sample => {
              const name = reviewFileName(business.businessNumber, sample);
              const bytes = await reviewSamplePdf(business.businessNumber, sample);
              const id = await this.driveService.uploadFile(processedFolders.get(business.businessNumber)!, name, bytes, 'application/pdf');
              files.set(name, id);
            }));
            const failure = results.find(r => r.status === 'rejected');
            if (failure?.status === 'rejected') throw failure.reason;
          }
        }
        await this.dataSource.transaction(async manager => {
          for (const business of businesses) await seedOcrReviewRows(manager, user, business, files);
        });
      } catch (error) {
        await Promise.allSettled(Array.from(files.values(), id => this.driveService.deleteFile(id)));
        throw error;
      }
      return { inboxFolderId: firstInboxFolderId, inboxFolderUrl: this.driveService.getFolderUrl(firstInboxFolderId), filesUploaded: files.size, needsManualUpload: false };
    }
    const result = await this.uploadSampleFiles(firstInboxFolderId, profile.seedDriveFiles.sourceDir);
    this.logger.log(
      `[demo-data][drive] step 5 OK uploaded=${result.uploaded} quotaBlocked=${result.quotaBlocked} ${tag}`,
    );
    this.logger.log(`[demo-data][drive] DONE ${tag}`);
    return {
      inboxFolderId: firstInboxFolderId,
      inboxFolderUrl: this.driveService.getFolderUrl(firstInboxFolderId),
      filesUploaded: result.uploaded,
      needsManualUpload: result.quotaBlocked,
    };
  }

  /**
   * Read every .pdf in `sourceDir` and upload it to `inboxFolderId`.
   * Resolves `sourceDir` against the current working directory first, then
   * one level up (covers both `backend/` and repo-root cwd in dev) and the
   * dist-relative fallback for prod. Skips silently if the directory can't
   * be found anywhere — the seed shouldn't blow up on a missing sample dir.
   */
  private async uploadSampleFiles(
    inboxFolderId: string,
    sourceDir: string,
    onlyFiles?: ReadonlySet<string>,
  ): Promise<{ uploaded: number; quotaBlocked: boolean; files: Map<string, string> }> {
    const uploadedFiles = new Map<string, string>();
    const candidates = [
      path.resolve(process.cwd(), sourceDir),
      path.resolve(process.cwd(), '..', sourceDir),
      path.resolve(__dirname, '..', '..', '..', sourceDir),
    ];

    let resolvedDir: string | null = null;
    for (const c of candidates) {
      try {
        const stat = await fs.stat(c);
        if (stat.isDirectory()) { resolvedDir = c; break; }
      } catch {
        // not present — try the next candidate
      }
    }

    if (!resolvedDir) {
      this.logger.warn(
        `[demo-data] sample dir not found at any of: ${candidates.join(' | ')}`,
      );
      return { uploaded: 0, quotaBlocked: false, files: uploadedFiles };
    }

    const files = await fs.readdir(resolvedDir);
    let uploaded = 0;
    let quotaBlocked = false;
    for (const name of files) {
      if (!name.toLowerCase().endsWith('.pdf')) continue;
      if (onlyFiles && !onlyFiles.has(name)) continue;
      try {
        const buf = await fs.readFile(path.join(resolvedDir, name));
        const id = await this.driveService.uploadFile(inboxFolderId, name, buf, 'application/pdf');
        uploadedFiles.set(name, id);
        uploaded++;
      } catch (e) {
        if (e instanceof ServiceAccountQuotaError) {
          // First file hit the quota wall — every subsequent file will hit
          // the same error. Bail the loop instead of spamming the same
          // warning N times; the higher-level provisioning code surfaces a
          // single "drop them manually" message via the seed response.
          quotaBlocked = true;
          break;
        }
        this.logger.warn(
          `[demo-data] failed to upload sample "${name}": ${(e as Error)?.message ?? e}`,
        );
      }
    }
    if (quotaBlocked) {
      this.logger.warn(
        `[demo-data] sample upload skipped — service-account quota wall. ` +
          `Open the inbox folder in your Drive UI and drag the PDFs from ${resolvedDir} ` +
          `manually. (Folder id: ${inboxFolderId})`,
      );
      return { uploaded: 0, quotaBlocked: true, files: uploadedFiles };
    }
    this.logger.log(
      `[demo-data] uploaded ${uploaded} sample file(s) from ${resolvedDir} → ${inboxFolderId}`,
    );
    return { uploaded, quotaBlocked: false, files: uploadedFiles };
  }

  /**
   * Mirror of seedUserAndData step 4 — rebuild the FullTransactionCache
   * insert payload from a profile's `transactions` array. Shared between
   * the initial seed (called inline) and the test-reset endpoint (called
   * after wiping cache rows so daysAgo re-anchors to today). Mutating
   * either site means mutating both.
   */
  private async buildCacheRowsFromProfile(
    m: EntityManager,
    firebaseId: string,
    profile: DemoProfile,
  ): Promise<Array<Partial<FullTransactionCache>>> {
    const today = new Date();
    const todayUtc = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
    );
    const externalIdPrefix = `demo-${profile.id}`;

    // Resolve profile bill keys → live DB ids by billName (the only field
    // shared between the profile template and the DB row). The bills
    // survive testReset, so this lookup succeeds without re-creating them.
    const billIdByKey: Record<string, number> = {};
    const billNameByKey: Record<string, string> = {};
    const firstSourceByKey: Record<string, string> = {};
    if (profile.bills.length > 0) {
      const billNames = profile.bills.map((b) => b.billName);
      const dbBills = await m.find(Bill, {
        where: { userId: firebaseId, billName: In(billNames) },
      });
      const idByName = new Map(dbBills.map((b) => [b.billName, b.id]));
      for (const b of profile.bills) {
        const dbId = idByName.get(b.billName);
        if (dbId !== undefined) {
          billIdByKey[b.key] = dbId;
          billNameByKey[b.key] = b.billName;
          if (b.sources[0]) firstSourceByKey[b.key] = b.sources[0].sourceName;
        }
      }
    }

    // Sequential await — FX rates come from the same BOI-backed service
    // the OCR pipeline uses, so a USD demo tx on 2026-05-20 and a USD
    // OCR'd doc on 2026-05-20 land on the IDENTICAL ilsAmount. Without
    // matching rate sources, the matcher's ±1 NIS tolerance can't bridge
    // the gap between a hardcoded fallback and the live BOI rate.
    const out: Array<Partial<FullTransactionCache>> = [];
    for (let i = 0; i < profile.transactions.length; i++) {
      const t = profile.transactions[i];
      const txDate = this.resolveDemoTransactionDate(t, todayUtc, profile.expenseReviewScenario === true);
      const currency = t.currency ?? 'ILS';
      const fxRate =
        currency === 'ILS' ? null : await this.fxRateService.getRate(txDate, currency);
      const ilsAmount = fxRate != null ? Number((t.amount * fxRate).toFixed(2)) : null;

      // Same precedence rule as seedUserAndData step 4: when billKey is
      // set, resolve to billId; transaction's own paymentIdentifier wins
      // over the bill's first source.
      let billId: number | null = null;
      let billName: string | null = null;
      let paymentIdentifier: string | null = t.paymentIdentifier ?? null;
      if (t.billKey && billIdByKey[t.billKey] !== undefined) {
        billId = billIdByKey[t.billKey];
        billName = billNameByKey[t.billKey] ?? null;
        if (paymentIdentifier == null) {
          paymentIdentifier = firstSourceByKey[t.billKey] ?? null;
        }
      }

      out.push({
        externalTransactionId: `${externalIdPrefix}-${i}`,
        userId: firebaseId,
        billId,
        billName,
        businessNumber: t.businessNumberRef,
        merchantName: t.merchantName,
        paymentIdentifier,
        transactionDate: txDate,
        amount: t.amount,
        currency,
        ilsAmount,
        fxRateToIls: fxRate,
        confirmed: false,
        isRecognized: false,
        vatPercent: 0,
        taxPercent: 0,
        reductionPercent: 0,
        isEquipment: false,
      } as Partial<FullTransactionCache>);
    }
    return out;
  }

  /** Resolve exactly one supported fixture date shape to a UTC calendar day. */
  private resolveDemoTransactionDate(
    transaction: Pick<DemoTransactionTemplate, 'daysAgo' | 'transactionDate'>,
    todayUtc: Date,
    allowReviewCalendar2026 = false,
  ): Date {
    const hasRelativeDate = transaction.daysAgo !== undefined;
    const hasFixedDate = transaction.transactionDate !== undefined;
    if (hasRelativeDate === hasFixedDate) {
      throw new Error('Demo transaction must declare exactly one of daysAgo or transactionDate');
    }

    if (hasFixedDate) {
      const value = transaction.transactionDate!;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error(`Invalid demo transactionDate "${value}"; expected YYYY-MM-DD`);
      }
      const fixedDate = new Date(`${value}T00:00:00.000Z`);
      if (Number.isNaN(fixedDate.getTime()) || fixedDate.toISOString().slice(0, 10) !== value) {
        throw new Error(`Invalid demo transactionDate "${value}"; expected a real calendar date`);
      }
      // The approval fixture deliberately covers the complete 2026 calendar,
      // even when seeded before December. Other profiles keep the past-only guard.
      if (fixedDate > todayUtc && !(allowReviewCalendar2026 && value.startsWith('2026-'))) {
        throw new Error(`Demo transactionDate "${value}" cannot be in the future`);
      }
      return fixedDate;
    }

    if (!Number.isInteger(transaction.daysAgo) || transaction.daysAgo! < 0) {
      throw new Error('Demo transaction daysAgo must be a non-negative integer');
    }
    const relativeDate = new Date(todayUtc);
    relativeDate.setUTCDate(relativeDate.getUTCDate() - transaction.daysAgo!);
    return relativeDate;
  }

  private async deleteFirebaseUserByEmail(email: string): Promise<void> {
    try {
      const fb = await admin.auth().getUserByEmail(email);
      await admin.auth().deleteUser(fb.uid);
    } catch (e: any) {
      if (e?.code !== 'auth/user-not-found') {
        this.logger.warn(
          `[demo-data] firebase orphan cleanup failed for ${email}: ${e?.message ?? e}`,
        );
      }
    }
  }
}
