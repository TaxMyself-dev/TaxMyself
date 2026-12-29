import { beginOnboarding } from '../shared/onboarding-isolation';
import { businessNotes } from './business-notes';
import { bankingAttemptPhase, isBankingAttempt } from '../feezback/onboarding-banking-progress';
import { ClassificationPreviewService } from '../classification-preview/preview.service';
import { waitForBankingSources } from '../feezback/banking-source-updates';
import {
  beginExperiment,
  devExperimentEnabled,
  experimentReport,
  experimentWindow,
} from '../shared/dev-onboarding-experiment';
import {
  setupAdditionalFromFacts,
  setupAdditionalMissing,
} from './setup.domain';
import {
  UnderstandingPreviewService,
  PreviewRequest,
} from './understanding-preview.service';
import { BusinessService } from '../business/business.service';
import { BusinessProprietorRole, isExemptBusinessType, VATReportingType } from '../enum';
import {
  APPROVED_BUSINESS_PREFIX,
  approvedBusinessFact,
  setupStory,
  setupReportingMissing,
} from './setup.domain';
import { ACTIVE_SETUP_SOURCE_SQL } from './source-activity';
import {
  Body,
  Logger,
  Optional,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  IsIn,
  IsOptional,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { DataSource } from 'typeorm';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { OnboardingAiGuard, SetupOwnerGuard } from './onboarding.controller';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { OnboardingService } from './onboarding.service';
import { AgentDomainService } from '../agent-harness/agent-domain.service';
import { autoIdentity } from '../auto-classification/auto-classification.service';
import {
  setupFacts,
  setupFromFields,
  setupMissing,
  validateSetup,
} from './setup.domain';
import { Bill } from '../transactions/bill.entity';
import { User } from '../users/user.entity';
import { Source } from '../transactions/source.entity';
import { TransactionsService } from '../transactions/transactions.service';
import { SourceType } from '../enum';
import { verifiedDemoOwner } from '../demo-data/onboarding/access';
import { assertSelf } from '../auto-classification/auto-classification.policy';
import { accountPlan, prepareAccounts } from './setup-accounts';
import { readBusinessIntroductions } from './business-introductions';

class VersionDto {
  @IsInt() person: number;
  @IsInt() business: number;
}
class BeginDto {
  @IsString() @MaxLength(32) businessNumber: string;
}
class EntryDto {
  @IsString() @MaxLength(32) businessNumber: string;
  @IsIn(['later', 'resume']) action: 'later' | 'resume';
  @IsOptional() @IsIn([0, 1, 2, 3]) step?: number;
  @IsOptional() @IsIn([-1, 0, 1, 2]) section?: number;
}
class FormDto {
  @IsOptional()
  @IsIn([VATReportingType.MONTHLY_REPORT, VATReportingType.DUAL_MONTH_REPORT])
  vatReportingType?: VATReportingType;
  @IsString() @MaxLength(32) businessNumber: string;
  @ValidateNested() @Type(() => VersionDto) version: VersionDto;
  @IsUUID() operationId: string;
  @IsObject() answers: unknown;
}
class AccountDto {
  @IsString() @MaxLength(32) businessNumber: string;
  @IsString() @MaxLength(120) name: string;
  @IsIn(['business', 'home', 'mixed']) usageType: 'business' | 'home' | 'mixed';
}
class AssignmentDto {
  @IsString() @MaxLength(32) businessNumber: string;
  @IsInt() @Min(1) billId: number;
}
function identity(req: AuthenticatedRequest) {
  return {
    ...autoIdentity(req.user.firebaseId),
    actorFirebaseId: req.user.actorFirebaseId ?? req.user.firebaseId,
    isDelegatedAccess: !!req.isDelegatedAccess,
    isAdminImpersonation: !!req.isAdminImpersonation,
  };
}

@Controller('api/agent-setup')
@UseGuards(FirebaseAuthGuard, SetupOwnerGuard)
export class SetupController {
  private readonly logger = new Logger(SetupController.name);
  constructor(
    private readonly profiles: OnboardingService,
    private readonly domain: AgentDomainService,
    private readonly db: DataSource,
    private readonly transactions: TransactionsService,
    private readonly businesses: BusinessService,
    private readonly understanding?: UnderstandingPreviewService,
    @Optional()
    private readonly classificationPreview?: ClassificationPreviewService,
  ) {}

  // Only opening the owner flow starts isolation. Profile reads also serve settings.
  @Post('begin')
  async begin(@Req() req: AuthenticatedRequest, @Body() body: BeginDto) {
    const user = identity(req);
    assertSelf(user);
    const scope = await this.profiles.scope(user, body.businessNumber);
    return this.db.transaction(async manager => {
      // Serialize against bank claims, connected writes and classification commits.
      await manager.getRepository(User).findOneOrFail({
        where: { firebaseId: scope.owner }, lock: { mode: 'pessimistic_write' },
      });
      return beginOnboarding(manager, scope.owner, scope.business);
    });
  }

  // The person row is shared by all owned businesses. Never change their approvals.
  @Post('entry')
  async entry(@Req() req: AuthenticatedRequest, @Body() body: EntryDto) {
    const user = identity(req);
    assertSelf(user);
    const scope = await this.profiles.scope(user, body.businessNumber);
    const later = body.action === 'later';
    // Keep the cursor separate from answer keys and update it atomically with deferral.
    const savePosition = later && body.step != null;
    const position = savePosition
      ? "JSON_SET(field_states, '$._setupResume', JSON_OBJECT('businessNumber', ?, 'step', ?, 'section', ?))"
      : "JSON_REMOVE(field_states, '$._setupResume')";
    const result = await this.db.query(
      `UPDATE agent_onboarding_profiles SET invitation=?, field_states=${position}
       WHERE owner_uid=? AND scope_key='' AND (? OR invitation='setup_deferred')`,
      [later ? 'setup_deferred' : 'started',
        ...(savePosition ? [scope.business, body.step, body.section ?? 0] : []),
        scope.owner, later],
    );
    if (later && !result.affectedRows) throw new ConflictException('יש לטעון מחדש את ההיכרות');
    return { setupDeferred: later };
  }

  @UseGuards(OnboardingAiGuard)
  @Get('connection-updates')
  async connectionUpdates(
    @Req() req: AuthenticatedRequest,
    @Query('after') after?: string,
    @Query('attempt') attempt?: string,
  ) {
    const user = identity(req);
    assertSelf(user);
    if (after !== undefined && (typeof after !== 'string' || after.length > 80))
      throw new BadRequestException('Invalid connection revision');
    if (attempt !== undefined && !isBankingAttempt(attempt))
      throw new BadRequestException('Invalid onboarding attempt');
    await this.domain.assertAiAccess(user);
    const abort = new AbortController();
    const close = () => abort.abort();
    req.res?.once('close', close);
    try {
      const revision = await waitForBankingSources(
        user.firebaseId,
        after,
        abort.signal,
      );
      if (!abort.signal.aborted) await this.domain.assertAiAccess(user);
      return attempt ? { revision, phase: bankingAttemptPhase(user.firebaseId, attempt) } : { revision };
    } finally {
      req.res?.off('close', close);
    }
  }

  @UseGuards(OnboardingAiGuard)
  @Post('understanding') preview(
    @Req() req: AuthenticatedRequest,
    @Body() body: PreviewRequest,
  ) {
    return this.understanding.preview(identity(req), body);
  }

  @UseGuards(OnboardingAiGuard)
  @Post('understanding/accept') async acceptUnderstanding(
    @Req() req: AuthenticatedRequest,
    @Body() body: { businessNumber: string; continuation: string },
  ) {
    const user = identity(req);
    await this.understanding.accept(user, body);
    // Confirmation does not wait for another model round trip. Failure only loses
    // the optimization; normal classification can build a fresh map later.
    void this.classificationPreview
      ?.prewarmForOnboarding(user, body.businessNumber)
      .catch(() => this.logger.warn('ONBOARDING_MAP_PREWARM_UNAVAILABLE'));
    return this.read(req, body.businessNumber);
  }
  @UseGuards(OnboardingAiGuard)
  @Post('accounts/defaults') async defaults(
    @Req() req: AuthenticatedRequest,
    @Body() body: { businessNumber: string; includeMixed?: boolean },
  ) {
    const user = identity(req);
    assertSelf(user);
    const scope = await this.profiles.scope(user, body.businessNumber);
    await this.domain.assertAiAccess(user);
    await this.db.transaction(async (manager) => {
      const owner = await manager.getRepository(User).findOne({
        where: { firebaseId: scope.owner },
        lock: { mode: 'pessimistic_write' },
      });
      if (!owner) throw new NotFoundException();
      await prepareAccounts(manager, scope.owner, scope.directory, owner.fName);
    });
    return this.read(req, scope.business);
  }
  @Get() async read(
    @Req() req: AuthenticatedRequest,
    @Query('businessNumber') requested?: string,
  ) {
    const user = identity(req);
    assertSelf(user);
    const owned = await this.domain.ownerBusinesses(user);
    const primary = owned.find(b => b.proprietorRole === BusinessProprietorRole.PRIMARY) ?? owned[0];
    const scope = await this.profiles.scope(
      user,
      requested ?? primary?.businessNumber,
    );
    const snapshot = await this.profiles.readMemory(user, scope.business);
    const introductions = scope.directory.length > 1
      ? await readBusinessIntroductions(this.db.query.bind(this.db), scope.owner)
      : undefined;
    const owner = await this.db.getRepository(User).findOne({
      where: { firebaseId: scope.owner },
      select: ['fName', 'spouseFName', 'email'],
    });
    const bills = await this.db
      .getRepository(Bill)
      .find({ where: { userId: scope.owner }, order: { id: 'ASC' } });
    const sources = (await this.db.getRepository(Source).find({
      where: { userId: scope.owner },
      relations: ['bill'],
      order: { id: 'ASC' },
    })).filter(source => !source.providerDeletedAt);
    const activeRows = await this.db.query(
      'SELECT s.id FROM source s WHERE s.userId=? AND ' +
        ACTIVE_SETUP_SOURCE_SQL,
      [scope.owner],
    );
    const activeIds = new Set(
      activeRows.map((row: { id: number }) => Number(row.id)),
    );
    const webinar = await verifiedDemoOwner(this.db, scope.owner, scope.business);
    if (webinar) await this.domain.assertAiAccess(user);
    const approved = approvedBusinessFact(snapshot.facts);
    const answers = {
      ...setupFromFields(snapshot.fields),
      ...setupAdditionalFromFacts(snapshot.facts),
    };
    return {
      devExperiment: !webinar && devExperimentEnabled(),
      experimentWindow: experimentWindow(user.firebaseId),
      businessNumber: scope.business,
      setupDeferred: snapshot.setupDeferred === true,
      setupResume: snapshot.setupResume,
      businessUnderstood: !!approved,
      // The approved text contains the summary followed by supporting facts.
      approvedSummary: approved?.value_text?.split('\n', 1)[0]?.trim() || null,
      businessNotes: businessNotes(snapshot.facts),
      businesses: [...scope.directory].sort((a, b) =>
        Number(b.businessNumber === primary?.businessNumber) - Number(a.businessNumber === primary?.businessNumber),
      ).map((b) => ({
        number: b.businessNumber,
        name: b.businessName || b.businessNumber,
        type: b.businessType,
        vatReportingType: b.vatReportingType ?? null,
        introductionReady: introductions
          ? introductions.get(b.businessNumber) === true
          : !!approvedBusinessFact(snapshot.facts),
      })),
      ownerName: owner?.fName || '',
      spouseName: owner?.spouseFName || '',
      classificationPreviewEnabled: !!webinar || process.env.DB_DATABASE === 'keepintax-dev',
      syntheticConnections: !!webinar,
      version: snapshot.version,
      answers: { ...answers, businessStory: setupStory(snapshot.facts) },
      missing: [
        ...setupMissing(answers),
        ...setupAdditionalMissing(answers),
        ...setupReportingMissing(
          scope.directory.find((b) => b.businessNumber === scope.business)
            ?.businessType,
          scope.directory.find((b) => b.businessNumber === scope.business)
            ?.vatReportingType,
        ),
      ],
      accountsNeedSetup: accountPlan(scope.directory, bills, owner?.fName, scope.owner).some(target => target.needed),
      bills: bills.map((b) => ({
        id: b.id,
        name: b.billName,
        businessNumber: b.businessNumber,
        usageType: b.usageType,
      })),
      sources: sources.map((src) => ({
        id: src.id,
        name: src.sourceName,
        type: src.sourceType,
        isDirect: src.isDirect,
        aspspCode: src.aspspCode ?? null,
        connectionRole: src.connectionRole ?? null,
        billId: src.bill?.id ?? null,
        active: activeIds.has(src.id),
      })),
      unassigned: sources
        .filter((src) => activeIds.has(src.id) && !src.bill)
        .map((src) => src.id),
    };
  }

  @UseGuards(OnboardingAiGuard)
  @Post('experiment/start') async startExperiment(
    @Req() req: AuthenticatedRequest,
    @Body() body: { businessNumber: string },
  ) {
    if (!devExperimentEnabled())
      throw new NotFoundException('DEV_EXPERIMENT_DISABLED');
    const user = identity(req);
    assertSelf(user);
    const [{ db }] = await this.db.query('SELECT DATABASE() db');
    if (db !== 'keepintax-dev')
      throw new NotFoundException('DEV_EXPERIMENT_DISABLED');
    const state = await this.read(req, body.businessNumber);
    if (
      !state.businessUnderstood ||
      state.missing.length ||
      state.unassigned.length
    )
      throw new ConflictException(
        'נדרשת היכרות מאושרת ושיוך האמצעים לפני הניסוי',
      );
    const runner = this.db.createQueryRunner();
    await runner.connect();
    let locked = false;
    try {
      locked =
        Number(
          (
            await runner.query('SELECT GET_LOCK(?,0) acquired', [
              'keepintax:auto-classification:v1',
            ])
          )[0]?.acquired,
        ) === 1;
      if (!locked)
        throw new ConflictException(
          'הסיווג עדיין מתבצע. אפשר לנסות שוב לאחר סיומו.',
        );
      const [sync] = await runner.query(
        'SELECT fullProcessStatus FROM user_sync_state WHERE userId=?',
        [user.firebaseId],
      );
      if (sync?.fullProcessStatus === 'running')
        throw new ConflictException('BANK_PULL_ALREADY_RUNNING');
      await experimentReport(this.db, user.firebaseId, state.businessNumber);
      beginExperiment(user.firebaseId, state.businessNumber);
      return experimentReport(this.db, user.firebaseId, state.businessNumber);
    } finally {
      if (locked)
        await runner.query('SELECT RELEASE_LOCK(?)', [
          'keepintax:auto-classification:v1',
        ]);
      await runner.release();
    }
  }

  @Post('profile') async save(
    @Req() req: AuthenticatedRequest,
    @Body() body: FormDto,
  ) {
    const user = identity(req),
      answers = validateSetup(body.answers);
    const scope = await this.profiles.scope(user, body.businessNumber);
    const prior = await this.db.query(
      'SELECT applied_at FROM agent_onboarding_proposals WHERE id=? AND owner_uid=? AND business_number=?',
      [body.operationId, scope.owner, scope.business],
    );
    if (prior[0]?.applied_at) return this.read(req, scope.business);
    const snapshot = await this.profiles.readMemory(user, body.businessNumber);
    if (
      snapshot.version.person !== body.version?.person ||
      snapshot.version.business !== body.version?.business
    )
      throw new ConflictException('הפרופיל השתנה. יש לרענן לפני שמירה.');
    if (body.vatReportingType !== undefined) {
      const business = scope.directory.find(
        (b) => b.businessNumber === scope.business,
      );
      if (
        !business?.businessType ||
        isExemptBusinessType(business.businessType)
      )
        throw new BadRequestException('תקופת דיווח מע״מ אינה נדרשת לעוסק פטור');
      await this.businesses.updateBusiness(scope.owner, {
        businessNumber: scope.business,
        vatReportingType: body.vatReportingType,
      });
    }
    const facts = setupFacts(answers, snapshot.fields, snapshot.facts);
    const approved = approvedBusinessFact(snapshot.facts);
    if (facts.length && approved)
      facts.push({
        field: null,
        scope: 'business',
        statement: APPROVED_BUSINESS_PREFIX + 'נדרש אישור מחודש לאחר עריכה',
        value: null,
        state: 'unknown',
        replaces: approved.id,
        change: 'correction',
        effectiveDate: null,
        precision: 'unknown',
        evidence: APPROVED_BUSINESS_PREFIX + 'נדרש אישור מחודש לאחר עריכה',
      });
    if (facts.length) {
      // Structured form text is the exact submitted answer projection; no model extraction.
      const message = facts.map((f) => f.statement).join('\n');
      await this.profiles.prepareChanges(
        user,
        {
          businessNumber: body.businessNumber,
          version: body.version,
          operationId: body.operationId,
          message,
          extraction: { facts, clarification: null, intent: 'share' },
        },
        snapshot,
      );
      await this.profiles.commit(
        user,
        body.businessNumber,
        body.operationId,
        true,
      );
    }
    return this.read(req, body.businessNumber);
  }

  @UseGuards(OnboardingAiGuard)
  @Post('accounts') async createAccount(
    @Req() req: AuthenticatedRequest,
    @Body() body: AccountDto,
  ) {
    const user = identity(req),
      scope = await this.profiles.scope(user, body.businessNumber),
      name = body.name?.trim();
    if (!name) throw new BadRequestException('נדרש שם לחשבון');
    await this.domain.assertAiAccess(user);
    // Serialize same-owner creates with the existing owner row; an uncertain retry cannot duplicate.
    return this.db.transaction(async (manager) => {
      await manager.getRepository(User).findOne({
        where: { firebaseId: scope.owner },
        lock: { mode: 'pessimistic_write' },
      });
      const repo = manager.getRepository(Bill);
      const previous = await repo.findOne({
        where: { userId: scope.owner, billName: name },
      });
      if (previous) {
        if (
          previous.businessNumber !== scope.business ||
          previous.usageType !== body.usageType
        )
          throw new ConflictException('קיים חשבון בשם הזה עם הגדרות אחרות');
        return previous;
      }
      const samePurpose = await repo.findOne({
        where: { userId: scope.owner, usageType: body.usageType,
          ...(body.usageType === 'home' ? {} : { businessNumber: scope.business }) },
      });
      if (samePurpose) throw new ConflictException('כבר קיים חשבון לשימוש הזה');
      return repo.save(
        repo.create({
          userId: scope.owner,
          billName: name,
          businessNumber: scope.business,
          usageType: body.usageType,
        }),
      );
    });
  }

  @UseGuards(OnboardingAiGuard)
  @Post('sources/:id/assignment') async assign(
    @Req() req: AuthenticatedRequest,
    @Param('id') rawId: string,
    @Body() body: AssignmentDto,
  ) {
    const user = identity(req),
      scope = await this.profiles.scope(user, body.businessNumber),
      id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new BadRequestException('אמצעי לא תקין');
    const source = await this.db
      .getRepository(Source)
      .findOne({ where: { id, userId: scope.owner } });
    const bill = await this.db.getRepository(Bill).findOne({
      where: {
        id: body.billId,
        userId: scope.owner,
        businessNumber: scope.business,
      },
    });
    if (!source || source.providerDeletedAt || !bill)
      throw new NotFoundException('החשבון או האמצעי אינם זמינים לעסק הזה');
    await this.domain.assertAiAccess(user);
    return this.transactions.addSourceToBill(
      bill.id,
      source.sourceName,
      source.sourceType as SourceType,
      scope.owner,
      source.id,
    );
  }

  @UseGuards(OnboardingAiGuard)
  @Post('accounts/:id') async updateAccount(
    @Req() req: AuthenticatedRequest,
    @Param('id') rawId: string,
    @Body() body: AccountDto,
  ) {
    const user = identity(req),
      scope = await this.profiles.scope(user, body.businessNumber),
      id = Number(rawId),
      name = body.name?.trim();
    if (!Number.isSafeInteger(id) || id <= 0 || !name)
      throw new BadRequestException('חשבון או שם לא תקינים');
    await this.domain.assertAiAccess(user);
    return this.db.transaction(async (manager) => {
      await manager.getRepository(User).findOne({
        where: { firebaseId: scope.owner },
        lock: { mode: 'pessimistic_write' },
      });
      const repo = manager.getRepository(Bill),
        account = await repo.findOne({
          where: { id, userId: scope.owner, businessNumber: scope.business },
          lock: { mode: 'pessimistic_write' },
        });
      if (!account) throw new NotFoundException();
      const duplicate = await repo.findOne({
        where: { userId: scope.owner, billName: name },
      });
      if (duplicate && duplicate.id !== account.id)
        throw new ConflictException('כבר קיים חשבון בשם הזה');
      if (account.usageType !== body.usageType) {
        const samePurpose = await repo.findOne({
          where: { userId: scope.owner, usageType: body.usageType,
            ...(body.usageType === 'home' ? {} : { businessNumber: scope.business }) },
        });
        if (samePurpose) throw new ConflictException('כבר קיים חשבון לשימוש הזה');
      }
      account.billName = name;
      account.usageType = body.usageType;
      return repo.save(account);
    });
  }
}
