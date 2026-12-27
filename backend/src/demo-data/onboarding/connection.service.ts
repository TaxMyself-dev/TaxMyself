import { onboardingEnabled } from './access';
import { Subscription } from 'src/billing/entities/subscription.entity';
import { SubscriptionPlan } from 'src/billing/entities/subscription-plan.entity';
import { SubscriptionAccessService } from 'src/billing/services/subscription-access.service';
import { ModuleName } from 'src/enum';
import { ForbiddenException } from '@nestjs/common';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { webinar, webinarMonth, batch } from './webinar-scenario';
import { webinarLinks } from './webinar-links';
import { DataSource, EntityManager, In } from 'typeorm';
import { randomUUID } from 'crypto';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import { User } from 'src/users/user.entity';
import { Business } from 'src/business/business.entity';
import { Source } from 'src/transactions/source.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { UserSourceSyncState } from 'src/transactions/user-source-sync-state.entity';
import { UserSyncState } from 'src/transactions/user-sync-state.entity';
import { UserTransactionCacheState } from 'src/transactions/user-transaction-cache-state.entity';
import { SourceType } from 'src/enum';
import {
  ONBOARDING_IDENTITIES,
  OnboardingDemoKey,
  selectedWebinarSources,
} from './registration.fixture';
import {
  assertDemoIdentity,
  assertGeneration,
  DemoAttempt,
  DemoOrigin,
  DemoOutcome,
  DemoProvider,
  validateOutcome,
  validateStart,
} from './connection.domain';

export interface DemoRecord {
  id: string;
  owner_uid: string;
  fixture_key: OnboardingDemoKey;
  business_number: string;
  generation: number;
  payload: any;
}
export const decodeDemoPayload = (row: DemoRecord) =>
  typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;

@Injectable()
export class OnboardingDemoConnections {
  constructor(private readonly ds: DataSource) {}

  /** The owner tombstone is retained on reset; all mutations serialize on its row. */
  async withOwner<T>(
    request: AuthenticatedRequest,
    work: (m: EntityManager, root: DemoRecord, user: User) => Promise<T>,
  ): Promise<T> {
    if (!onboardingEnabled())
      throw new ConflictException('SYNTHETIC_DEMO_DISABLED');
    return this.ds.transaction(async (m) => {
      const [{ db }] = await m.query('SELECT DATABASE() db');
      const uid = request.user?.firebaseId;
      if (!uid) throw new NotFoundException('DEMO_OWNER_NOT_FOUND');
      const [root] = await m.query(
        'SELECT * FROM demo_connection_attempt WHERE id=? AND owner_uid=? AND record_kind=? FOR UPDATE',
        [`owner:${uid}`, uid, 'owner'],
      );
      const user = await m.findOne(User, { where: { firebaseId: uid } });
      if (!root || !user) throw new NotFoundException('DEMO_OWNER_NOT_FOUND');
      assertDemoIdentity(
        {
          database: process.env.DB_DATABASE,
          actualDatabase: db,
        },
        {
          uid,
          actorUid: request.user.actorFirebaseId,
          delegated: request.isDelegatedAccess,
          impersonated: request.isAdminImpersonation,
        },
        {
          uid: root.owner_uid,
          email: user.email,
          identityNumber: user.id,
          role: user.role,
          key: root.fixture_key,
        },
      );
      if (
        decodeDemoPayload(root)?.syntheticOpenBanking !== true ||
        decodeDemoPayload(root)?.fixtureVersion !== 1
      )
        throw new NotFoundException('DEMO_CAPABILITY_NOT_FOUND');
      const business = await m.findOne(Business, {
        where: { firebaseId: uid, businessNumber: root.business_number },
      });
      if (
        !business ||
        business.businessType !== root.fixture_key.toUpperCase() ||
        business.proprietorRole !== 'PRIMARY' ||
        business.businessNumber !== ONBOARDING_IDENTITIES[root.fixture_key].id
      )
        throw new NotFoundException('DEMO_BUSINESS_NOT_FOUND');
      return work(m, root, user);
    });
  }
  async list(request: AuthenticatedRequest) {
    return this.withOwner(request, async (m, root) => {
      const rows: DemoRecord[] = await m.query(
        'SELECT * FROM demo_connection_attempt WHERE owner_uid=? AND record_kind=? AND generation=? ORDER BY created_at,id',
        [root.owner_uid, 'attempt', root.generation],
      );
      const mailboxes: DemoRecord[] = await m.query(
        'SELECT * FROM demo_connection_attempt WHERE owner_uid=? AND record_kind=? AND generation=?',
        [root.owner_uid, 'mailbox', root.generation],
      );
      return {
        synthetic: true,
        businessNumber: root.business_number,
        attempts: rows.map((r) => this.view(r)),
        mailboxes: mailboxes
          .map((r) => this.view(r))
          .filter((box) => box.provider === 'gmail' && box.mailboxKey === 'primary'),
      };
    });
  }
  async start(
    request: AuthenticatedRequest,
    body: {
      provider: DemoProvider;
      origin: DemoOrigin;
      businessNumber: string;
      requestId: string;
    },
  ) {
    validateStart(body?.provider, body?.origin);
    if (
      typeof body?.requestId !== 'string' ||
      !body.requestId ||
      !/^[a-zA-Z0-9-]{8,64}$/.test(body.requestId)
    )
      throw new BadRequestException('INVALID_DEMO_REQUEST_ID');
    return this.withOwner(request, async (m, root) => {
      if (body.provider === 'bank') await this.assertBankAccess(m, root);
      if (body.businessNumber !== root.business_number)
        throw new BadRequestException('INVALID_DEMO_BUSINESS');
      // Deterministic idempotency receipt; parallel attempts with different keys remain independent.
      const id = `${root.owner_uid}:${root.generation}:${body.requestId}`;
      const [existing] = await m.query(
        'SELECT * FROM demo_connection_attempt WHERE id=? AND owner_uid=?',
        [id, root.owner_uid],
      );
      if (existing) {
        const p = decodeDemoPayload(existing);
        if (p.provider !== body.provider || p.origin !== body.origin)
          throw new ConflictException('DEMO_REQUEST_ID_REUSED');
        return this.view(existing);
      }
      const meta = decodeDemoPayload(root);
      if(meta.webinarGeneration!==root.generation || !meta.webinarMonth){
        await m.query('UPDATE demo_connection_attempt SET payload=? WHERE id=? AND owner_uid=? AND generation=?',[
          JSON.stringify({...meta,webinarGeneration:root.generation,webinarMonth:webinarMonth(root),webinarAmountVersion:2}), root.id,root.owner_uid,root.generation]);
      }
      const payload: DemoAttempt = {
        provider: body.provider,
        origin: body.origin,
        generation: root.generation,
        authorization: 'started',
        availability: 'none',
        imported: 'not_started',
        selection: [],
      };
      await m.query(
        'INSERT INTO demo_connection_attempt (id,owner_uid,fixture_key,business_number,record_kind,generation,payload) VALUES (?,?,?,?,?,?,?)',
        [
          id,
          root.owner_uid,
          root.fixture_key,
          root.business_number,
          'attempt',
          root.generation,
          JSON.stringify(payload),
        ],
      );
      return this.view({ ...root, id, payload });
    });
  }
  async status(request: AuthenticatedRequest, id: string) {
    return this.withOwner(request, async (m, root) =>
      this.view(await this.attempt(m, root, id)),
    );
  }
  async outcome(
    request: AuthenticatedRequest,
    id: string,
    body: {
      outcome: DemoOutcome;
      selection?: string[];
      mailboxKey?: string;
      importFailure?: boolean;
    },
  ) {
    return this.withOwner(request, async (m, root) => {
      const row = await this.attempt(m, root, id),
        payload: DemoAttempt = decodeDemoPayload(row);
      validateOutcome(body?.outcome, payload.provider);
      if (payload.authorization !== 'started') return this.view(row);
      if (body.outcome === 'cancel' || body.outcome === 'failure') {
        payload.authorization =
          body.outcome === 'cancel' ? 'canceled' : 'failed';
      } else {
        if (payload.provider === 'bank') {
          if (!Array.isArray(body.selection))
            throw new BadRequestException('SELECT_DEMO_SOURCES');
          selectedWebinarSources(root.fixture_key, body.selection);
          payload.selection = body.selection;
        } else {
          if (payload.provider !== 'gmail' || body.mailboxKey !== 'primary')
            throw new BadRequestException('SELECT_SYNTHETIC_MAILBOX');
          payload.mailboxKey = body.mailboxKey;
        }
        payload.authorization =
          body.outcome === 'pending' ? 'pending' : 'verified';
        if (payload.authorization === 'verified' && payload.provider === 'bank')
          await this.activateBank(
            m,
            root,
            payload,
            body.importFailure === true,
            true,
          );
        if (
          payload.authorization === 'verified' &&
          payload.provider !== 'bank'
        ) {
          const mailboxId = this.mailboxId(root, payload);
          await m.query(
            'INSERT IGNORE INTO demo_connection_attempt (id,owner_uid,fixture_key,business_number,record_kind,generation,payload) VALUES(?,?,?,?,?,?,?)',
            [
              mailboxId,
              root.owner_uid,
              root.fixture_key,
              root.business_number,
              'mailbox',
              root.generation,
              JSON.stringify(payload),
            ],
          );
        }
      }
      await this.save(m, row, payload);
      return this.view({ ...row, payload });
    });
  }
  async completeVerification(
    request: AuthenticatedRequest,
    id: string,
    importFailure = false,
  ) {
    return this.withOwner(request, async (m, root) => {
      const row = await this.attempt(m, root, id),
        payload: DemoAttempt = decodeDemoPayload(row);
      if (
        payload.provider !== 'bank' ||
        !['pending', 'verified'].includes(payload.authorization)
      )
        throw new ConflictException('NO_PENDING_DEMO_VERIFICATION');
      if(payload.authorization==='verified')return this.view(row);
      payload.authorization = 'verified';
      await this.activateBank(m, root, payload, importFailure, true);
      await this.save(m, row, payload);
      return this.view({ ...row, payload });
    });
  }
  async collectBank(request: AuthenticatedRequest, id: string) {
    return this.withOwner(request, async (m, root,user) => {
      const row = await this.attempt(m, root, id), payload = decodeDemoPayload(row);
      if (payload.provider !== 'bank' || payload.authorization !== 'verified')
        throw new ConflictException('DEMO_BANK_NOT_VERIFIED');
      if(payload.imported==='completed') return this.view(row);
      await this.activateBank(m, root, payload, false);
      if(payload.imported==='completed')await webinarLinks(m,root,user.index,{automatic:true});
      await this.save(m, row, payload);
      return this.view({ ...row, payload });
    });
  }
  private async activateBank(
    m: EntityManager,
    root: DemoRecord,
    payload: DemoAttempt,
    fail: boolean,
    deferImport = false,
  ) {
    await this.assertBankAccess(m, root);
    const fixture = selectedWebinarSources(root.fixture_key, payload.selection);
    const selected=webinar(root).payments.filter(p=>payload.selection.includes(p.paymentIdentifier));
    const start=payload.progress?.completed??0;
    const progress=batch(selected.length,start);
    const page=deferImport||fail?[]:selected.slice(start,progress.completed);
    const existingIds=new Set(page.length?(await m.find(FullTransactionCache,{select:{externalTransactionId:true},where:{
        userId:root.owner_uid,externalTransactionId:In(page.map(p=>p.fixtureId))}})).map(t=>t.externalTransactionId):[]);
    for (const input of fixture.sources) {
      const identity = {
        userId: root.owner_uid,
        sourceName: input.sourceName,
        sourceType: input.sourceType,
        connectionRole: input.connectionRole ?? ('primary' as const),
      };
      let source = await m.findOne(Source, {
        where: identity,
        relations: ['bill'],
        // Read the current assignment and serialize this page with addSourceToBill.
        lock: { mode: 'pessimistic_write' },
      });
      if (!source)
        source = await m.save(
          Source,
          m.create(Source, {
            ...identity,
            bill: null,
            isDirect: input.isDirect ?? null,
            metadataVerifiedAt: new Date(),
          }),
        );
      const priorSync = await m.findOne(UserSourceSyncState, {
        where: { userId: root.owner_uid, sourceRecordId: source.id },
      });
      if (
        priorSync?.consentId &&
        !priorSync.consentId.startsWith('synthetic-onboarding:')
      )
        throw new ConflictException('SYNTHETIC_SOURCE_PROVENANCE_CONFLICT');
      if (source.bill && source.bill.userId !== root.owner_uid)
        throw new ConflictException('SOURCE_ACCOUNT_OWNER_CONFLICT');
      const pending=page.filter(p=>p.paymentIdentifier===source.sourceName&&!existingIds.has(p.fixtureId));
      if(pending.length) await m.insert(FullTransactionCache,pending.map(payment=>({
          userId: root.owner_uid,
          externalTransactionId: payment.fixtureId,
          sourceRecordId: source.id,
          paymentIdentifier: source.sourceName,
          transactionDate: new Date(`${payment.transactionDate}T00:00:00Z`),
          merchantName: payment.merchantName,
          amount: payment.amount,
          currency: payment.currency,
          businessNumber: source.bill?.businessNumber ?? null,
          billId: source.bill?.id ?? null,
          billName: source.bill?.billName ?? null,
          note: 'SYNTHETIC ONBOARDING FIXTURE — NOT PROVIDER DATA',
          confirmed: false,
          isRecognized: false,
        })));
      const sync = await m.findOne(UserSourceSyncState, {
        where: { userId: root.owner_uid, sourceRecordId: source.id },
      });
      const count = await m.count(FullTransactionCache, {
        where: { userId: root.owner_uid, sourceRecordId: source.id },
      });
      await m.save(
        UserSourceSyncState,
        m.create(UserSourceSyncState, {
          ...sync,
          userId: root.owner_uid,
          sourceRecordId: source.id,
          sourceId: source.sourceName,
          type: source.sourceType === SourceType.BANK_ACCOUNT ? 'bank' : 'card',
          consentId: `synthetic-onboarding:${root.owner_uid}:${root.generation}`,
          resourceId: `synthetic:${source.id}`,
          consentVerifiedAt: new Date(),
          status: deferImport ? (priorSync?.status ?? 'not_synced') : fail && !count ? 'failed' : 'success',
          transactionCount: count,
          error: fail && !count ? 'SYNTHETIC_IMPORT_FAILURE' : null,
        }),
      );
    }
    await m.update(
      User,
      { firebaseId: root.owner_uid },
      { hasOpenBanking: true },
    );
    payload.availability = 'available';
    if (deferImport) { payload.imported = 'not_started'; return; }
    if(!fail)payload.progress=progress;
    payload.imported = fail ? 'failed' : progress.completed<progress.total?'running':'completed';
    if(payload.imported==='running')return;
    const state = await m.findOne(UserSyncState, {
      where: { userId: root.owner_uid },
    });
    await m.save(
      UserSyncState,
      m.create(UserSyncState, {
        ...state,
        userId: root.owner_uid,
        triggeredBy: 'manual',
        fullProcessStatus: fail ? 'failed' : 'completed',
        fullResultStatus: fail ? 'failed' : 'success',
        fullRowsWritten: await m.count(FullTransactionCache, {
          where: { userId: root.owner_uid },
        }),
        fullFinishedAt: new Date(),
        lastSourcesRefreshAt: new Date(),
        fullRunId: randomUUID(),
        fullFailureReason: fail ? 'SYNTHETIC_IMPORT_FAILURE' : null,
      }),
    );
    if (!fail) {
      const cache = await m.findOne(UserTransactionCacheState, {
        where: { userId: root.owner_uid },
      });
      await m.save(
        UserTransactionCacheState,
        m.create(UserTransactionCacheState, {
          ...cache,
          userId: root.owner_uid,
          lastBuiltAt: new Date(),
          expiresAt: new Date(Date.now() + 86400000),
        }),
      );
    }
  }
  private async assertBankAccess(m: EntityManager, root: DemoRecord) {
    const subscription = await m.findOne(Subscription, {
      where: { firebaseId: root.owner_uid },
    });
    const plan = subscription?.planId
      ? await m.findOne(SubscriptionPlan, {
          where: { id: subscription.planId },
          withDeleted: true,
        })
      : null;
    if (
      !subscription ||
      !new SubscriptionAccessService()
        .resolveModulesAccess(subscription, plan)
        .includes(ModuleName.OPEN_BANKING)
    )
      throw new ForbiddenException('OPEN_BANKING_SUBSCRIPTION_REQUIRED');
  }
  mailboxId(root: DemoRecord, payload: DemoAttempt) {
    return [
      'mailbox',
      root.owner_uid,
      root.generation,
      payload.provider,
      payload.mailboxKey,
    ].join(':');
  }
  async attempt(
    m: EntityManager,
    root: DemoRecord,
    id: string,
  ): Promise<DemoRecord> {
    const [row] = await m.query(
      'SELECT * FROM demo_connection_attempt WHERE id=? AND owner_uid=? AND record_kind=?',
      [id, root.owner_uid, 'attempt'],
    );
    if (!row) throw new NotFoundException('DEMO_ATTEMPT_NOT_FOUND');
    assertGeneration(row.generation, root.generation);
    return row;
  }
  async save(m: EntityManager, row: DemoRecord, payload: DemoAttempt) {
    await m.query(
      'UPDATE demo_connection_attempt SET payload=? WHERE id=? AND owner_uid=? AND generation=?',
      [JSON.stringify(payload), row.id, row.owner_uid, row.generation],
    );
  }
  view(row: DemoRecord) {
    const payload: DemoAttempt = decodeDemoPayload(row);
    return {
      id: row.id,
      synthetic: true,
      ...payload,
      returnTarget:
        payload.origin === 'onboarding'
          ? 'onboarding-connections'
          : 'settings-connections',
    };
  }
}
