import { requireFeedback } from './match-feedback';
import { changeLink, checkUnlink, UnlinkRequest } from './home-unlink';
import { withRecommendations, decideRecommendation, RecommendationAction } from './evidence-recommendations';
import { sharedInvoices } from '../transactions/installment-evidence';
import { GoogleDriveService } from '../google-drive/google-drive.service';
import { HomeFileMove } from './home-beta.move';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DataSource, In, IsNull } from 'typeorm';
import { Response } from 'express';
import { createHash } from 'node:crypto';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { User } from '../users/user.entity';
import { Business } from '../business/business.entity';
import { BillingService } from '../billing/services/billing.service';
import { SharedService } from '../shared/shared.service';
import { MatchingService } from './matching.service';
import { Expense } from '../expenses/expenses.entity';
import { ModuleName, UserRole, DocumentKind, isExemptBusinessType } from '../enum';
import { isDemoEmail } from '../demo-data/profiles';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { UserSyncState } from '../transactions/user-sync-state.entity';
import { Bill } from '../transactions/bill.entity';
import { cashflowExcludedSql } from '../transactions/cashflow-exclusion';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import { DocumentsService } from '../documents/documents.service';
import { ReportReviewService } from './report-review.service';
import { homePeriod, HomePayment, summarizeHome, safeHomeFiles } from './home-beta.model';
import { CatalogService } from '../bookkeeping/catalog.service';
import { CatalogContextService } from '../bookkeeping/catalog-context.service';
import { TransactionProcessingService } from '../transactions/transaction-processing.service';
import { classifyHome, completeWebinarExpense, HomeClassification, homeEvidencePayment, linkHomeDocuments } from './home-beta.actions';
import { HomeRule, saveHomeRule } from './home-beta.rules';
import { loadItemOverrides } from './home-beta.overrides';
import { calculateHome, specialScope, usableSub } from './home-beta.calculation';
import { buildHomeZip, homeZipName } from './home-beta.zip';
import { onboardingDemoKey, verifiedDemoOwner } from '../demo-data/onboarding/access';
import { OnboardingDemoConnections } from '../demo-data/onboarding/connection.service';
import { webinarMissingIds, webinarMonth } from '../demo-data/onboarding/webinar-scenario';
import { webinarZipDownload } from '../demo-data/onboarding/webinar-zip';
import { webinarMerchantLabel } from '../demo-data/onboarding/webinar-merchants';
import { demoHomeMailRun, demoIntroduction } from './home-demo-run';
import { readOnboarding, patchOnboarding } from '../shared/onboarding-isolation';
import { parseHomeMailRunIds, readHomeMailRun } from './home-mail-run';

export async function betaEligible(
  owner: Pick<User, 'email' | 'role'> | null,
  req: AuthenticatedRequest,
  hasAiAccess: () => Promise<boolean>,
) {
  if (!owner || req.isDelegatedAccess) return false;
  if (req.user.role === 'agent') return req.isAdminImpersonation === true && isDemoEmail(owner.email);
  return !!owner.role?.includes(UserRole.ADMIN) || isDemoEmail(owner.email) || await hasAiAccess();
}

@Controller('home-beta')
@UseGuards(FirebaseAuthGuard)
export class HomeBetaController {
  constructor(
    private db: DataSource,
    private shared: SharedService,
    private billing: BillingService,
    private files: DocumentsService,
    private review: ReportReviewService,
    private matching: MatchingService,
    private catalog: CatalogService,
    private catalogContext: CatalogContextService,
    private processing: TransactionProcessingService,
    private drive: GoogleDriveService,
  ) {}

  private async scope(req: AuthenticatedRequest, bn: string, overviewOnly = false) {
    const uid = req.user.firebaseId;
    if (typeof bn !== 'string' || !bn.trim()) throw new BadRequestException();
    const owner = await this.db.getRepository(User).findOne({
      where: { firebaseId: uid },
      select: ['index', 'email', 'role', 'hasOpenBanking'],
    });
    const allowed = (module: ModuleName) =>
      this.billing.hasModuleAccess(uid, module, false, !!req.isAdminImpersonation);
    if (!(await betaEligible(owner, req, () => allowed(ModuleName.AI)))) throw new ForbiddenException();
    const business = await this.db.getRepository(Business).findOne({
      where: { firebaseId: uid, businessNumber: bn },
      select: ['id', 'businessName', 'businessNumber', 'businessType'],
    });
    if (!business) throw new ForbiddenException();
    const banking = !!owner.hasOpenBanking && (await allowed(ModuleName.OPEN_BANKING));
    const expenses = await allowed(ModuleName.EXPENSES);
    if (!overviewOnly && !banking && !expenses) throw new ForbiddenException();
    const represented = await this.shared.isRepresentedByAccountant(uid);
    const keys = [uid, business.id];
    const [record] = await this.db.query(
      'SELECT management FROM home_beta_management WHERE owner_uid=? AND business_id=?',
      keys,
    );
    const mode = represented
      ? 'represented'
      : record?.management === 'represented'
      ? 'undecided'
      : record?.management || 'undecided';
    return { uid, owner, business, banking, expenses, represented, keys, mode };
  }

  // Explicit opt-in only. Refreshing a dashboard must never process the inbox or post expenses.
  @Post('enter')
  async enter(@Req() req: AuthenticatedRequest, @Body('business') bn: string) {
    const { keys, represented } = await this.scope(req, bn);
    await this.db.query(
      'INSERT INTO home_beta_management (owner_uid,business_id,management) VALUES (?,?,?) ' +
        "ON DUPLICATE KEY UPDATE management=IF(VALUES(management)='represented','represented',management)",
      [...keys, represented ? 'represented' : 'undecided'],
    );
    return { ok: true };
  }

  @Post('management')
  async choose(@Req() req: AuthenticatedRequest, @Body() body: { business: string; mode: string }) {
    const ctx = await this.scope(req, body.business);
    if (ctx.represented || !['external', 'self'].includes(body.mode)) throw new ForbiddenException();
    await this.db.query(
      'INSERT INTO home_beta_management (owner_uid,business_id,management) VALUES (?,?,?) ON DUPLICATE KEY UPDATE management=VALUES(management)',
      [...ctx.keys, body.mode],
    );
    return { ok: true };
  }

  @Post('onboarding/acknowledge')
  async acknowledge(@Req() req: AuthenticatedRequest, @Body() body: {business: string; key: string}) {
    if (req.user.role !== 'user' || req.isDelegatedAccess || req.isAdminImpersonation) throw new ForbiddenException();
    const { uid } = await this.scope(req, body.business, true);
    if (onboardingDemoKey(uid)) {
      if (!await demoIntroduction(this.db, req, body.business, {key:body.key})) throw new ConflictException();
      return {ok:true};
    }
    const session = await readOnboarding(this.db, uid);
    if (!session || session.key !== body.key || session.business !== body.business ||
        session.saving || !['completed','failed'].includes(session.state)) throw new ConflictException();
    return {ok: await patchOnboarding(this.db, uid, session.key, {acknowledged:true}, undefined, session.state)};
  }

  private async read(req: AuthenticatedRequest, bn: string, period: string, overviewOnly = false, mailRuns?: string) {
    const ctx = await this.scope(req, bn, overviewOnly);
    const self = req.user.role === 'user' && !req.isDelegatedAccess && !req.isAdminImpersonation;
    const demoOwner = onboardingDemoKey(ctx.uid);
    const readSession = self && (overviewOnly || period === 'intro');
    const demo = readSession && demoOwner && ctx.expenses ? await demoIntroduction(this.db, req, bn) : null;
    const session = demoOwner ? demo?.session : readSession ? await readOnboarding(this.db, ctx.uid) : null;
    const intro = session?.business === bn ? session : null;
    if (period === 'intro' && !intro) throw new BadRequestException('תקופת היכרות לא זמינה');
    const range = period === 'intro' && intro
      ? {from: intro.startDate, until: new Date(Date.parse(intro.endDate) + 86400000).toISOString().slice(0,10)}
      : homePeriod(period, isExemptBusinessType(ctx.business.businessType));
    if (session) mailRuns = intro && intro.state !== 'setup' && period === 'intro'
      ? intro.runIds.join(',') : undefined;
    const { uid, owner, banking, expenses } = ctx;
    // Read run progress first so a match already reported by the run is included in the overview.
    const mailRun = !demoOwner && mailRuns && expenses && req.user.role === 'user' && !req.isDelegatedAccess
      ? await readHomeMailRun(this.db, uid, owner.index, bn, parseHomeMailRunIds(mailRuns))
      : undefined;
    const payments: HomePayment[] = banking
      ? await this.db
          .getRepository(FullTransactionCache)
          .createQueryBuilder('c')
          .leftJoinAndSelect('c.source', 'source', 'source.userId=c.userId')
          .leftJoinAndMapOne(
            'c.slim',
            SlimTransaction,
            's',
            's.userId=c.userId AND s.externalTransactionId=c.externalTransactionId',
          )
          .leftJoinAndMapOne(
            'c.sub',
            SubCategory,
            'sub',
            'sub.id = COALESCE(s.sub_category_id, c.sub_category_id)',
          )
          .leftJoinAndSelect('sub.account', 'account')
          .leftJoinAndMapOne('c.homeBill', Bill, 'bill',
            'bill.id=c.billId AND bill.userId=c.userId AND bill.businessNumber=:bn')
          .where('c.userId=:uid AND COALESCE(s.businessNumber,c.businessNumber,bill.businessNumber)=:bn', {
            uid,
            bn,
          })
          .andWhere('c.transactionDate>=:from AND c.transactionDate<:until', range)
          .andWhere('NOT (' + cashflowExcludedSql('c') + ')')
          .orderBy('c.transactionDate', 'DESC')
          .addOrderBy('c.id', 'DESC')
          .getMany()
      : [];
    const sync = banking
      ? await this.db.getRepository(UserSyncState).findOne({
          where: { userId: uid },
          select: ['fullFinishedAt', 'fullProcessStatus', 'fullResultStatus'],
        })
      : null;
    const linkedIds = payments.flatMap(payment => payment.slim?.matchedDocumentId ? [payment.slim.matchedDocumentId] : []);
    if (expenses) {
      const secondary = payments.filter(p => p.installmentNumber > 1 && p.slim && !p.slim.matchedDocumentId);
      const shared = await sharedInvoices(this.db, uid, bn, secondary.map(p => p.slim.id));
      for (const payment of secondary) {
        const id = shared.get(payment.slim.id);
        if (id) { payment.seriesDocumentId = id; linkedIds.push(id); }
      }
    }
    const paymentIds = payments.flatMap(payment => payment.slim ? [payment.slim.id] : []);
    const linkedDocScope = [
      ...(linkedIds.length ? ['d.id IN (:...linkedIds)', 'd.pairedWithDocumentId IN (:...linkedIds)'] : []),
      ...(paymentIds.length ? ['(d.status = :attached AND d.matchedTransactionId IN (:...paymentIds))'] : []),
    ];
    const docScopeParams = {
      ...(linkedIds.length ? { linkedIds } : {}),
      ...(paymentIds.length ? { paymentIds, attached: ExtractedDocStatus.ATTACHED } : {}),
    };
    const docs: Array<ExtractedDocument & { sub?: SubCategory }> = expenses
      ? await this.db
          .getRepository(ExtractedDocument)
          .createQueryBuilder('d')
          .leftJoinAndMapOne('d.sub', SubCategory, 'sub', 'sub.id = d.subCategoryId')
          .leftJoinAndMapOne(
            'd.expense',
            Expense,
            'e',
            'e.id = d.confirmedExpenseId AND e.userId = :uid AND e.businessNumber = :bn',
            { uid, bn },
          )
          .select([
            'd.vat',
            'd.rejectionReason',
            'd.pairedWithDocumentId',
            'd.confirmedExpenseId',
            'd.ilsAmount',
            'd.vatTaxableBase',
            'd.vatExemptAmount',
            'd.documentType',
            'e.id',
            'e.totalVatPayable',
            'e.totalTaxPayable',
            'e.taxPercentSnapshot',
            'e.vatPercentSnapshot',
            'e.documentVatAmount',
            'e.approvalStatus',
            'd.id',
            'd.supplier',
            'd.driveFileName',
            'd.driveFileId',
            'd.date',
            'd.amount',
            'd.currency',
            'd.status',
            'd.source',
            'd.matchedTransactionId',
            'd.matchStatus',
            'd.documentKind',
            'd.subCategoryId',
            'd.category',
            'd.subCategory',
            'd.createdAt',
            'd.updatedAt',
            'sub.id',
            'sub.isPrivate',
          ])
          .where({
            userId: owner.index,
            businessNumber: bn,
            deletedAt: IsNull(),
            status: In([ExtractedDocStatus.APPROVED, ExtractedDocStatus.PENDING_REVIEW, ExtractedDocStatus.REJECTED,
              ExtractedDocStatus.PAIRED, ExtractedDocStatus.ATTACHED]),
          })
          .andWhere(
            '(' + [
              '(d.date>=:from AND d.date<:until AND (sub.isPrivate IS NULL OR sub.isPrivate=false))',
              ...linkedDocScope,
            ].join(' OR ') + ')',
            { ...range, ...docScopeParams },
          )
          .orderBy('d.date', 'DESC')
          .addOrderBy('d.id', 'DESC')
          .getMany()
      : [];
    const summary = summarizeHome(payments, docs);
    const byId = new Map(docs.map(d => [d.id, d]));
    const linked = new Set(summary.rows.filter(t => t.kind === 'business' && t.documentId).map(t => t.documentId));
    const primary = docs.filter(d => d.driveFileId && d.documentKind === DocumentKind.EXPENSE_INVOICE &&
      [ExtractedDocStatus.APPROVED, ExtractedDocStatus.PENDING_REVIEW].includes(d.status) &&
      (linked.has(d.id) || !d.matchedTransactionId));
    const candidates = primary.flatMap(d => {
      const other = byId.get(d.pairedWithDocumentId);
      if (!d.pairedWithDocumentId) return [d];
      const approvedPair = d.status === ExtractedDocStatus.APPROVED && other?.status === ExtractedDocStatus.APPROVED &&
        d.confirmedExpenseId && other.confirmedExpenseId === d.confirmedExpenseId;
      if (d.documentType !== ExtractedDocumentType.INVOICE_RECEIPT_PAIR || !other?.driveFileId ||
          other.pairedWithDocumentId !== d.id || (!approvedPair && other.status !== ExtractedDocStatus.PAIRED) ||
          other.documentKind !== DocumentKind.EXPENSE_INVOICE) return [];
      return [d, { ...other, matchedTransactionId: d.matchedTransactionId }];
    });
    const fileIds = [...new Set(candidates.map((d) => d.driveFileId))];
    const siblings = fileIds.length
      ? await this.db.getRepository(ExtractedDocument).find({
          where: { userId: owner.index, driveFileId: In(fileIds) },
          select: ['id', 'driveFileId'],
        })
      : [];
    const { eligible, excludedFiles } = safeHomeFiles(candidates, siblings);
    const version = createHash('sha256')
      .update(
        JSON.stringify([
          ctx.keys,
          period,
          eligible.map((d) => [d.id, d.updatedAt, d.driveFileId]),
          summary.rows.filter((t) => t.kind === 'business'),
        ]),
      )
      .digest('hex');
    return {
      ctx,
      range,
      eligible,
      payments,
      docs,
      mailRun: demo && period === 'intro' ? demoHomeMailRun(demo, docs, summary.rows) : mailRun,
      onboarding: intro ? {
        key: intro.key, business: intro.business, startDate: intro.startDate, endDate: intro.endDate,
        saving: intro.saving, savingFailed: intro.savingFailed, state: intro.state, acknowledged: intro.acknowledged,
      } : undefined,
      onboardingBusiness: session && !session.acknowledged ? session.business : undefined,
      result: {
        ...summary,
        readyCount: eligible.length,
        excludedFiles,
        banking,
        expenses,
        connected: !!owner.hasOpenBanking,
        mode: ctx.represented ? 'represented' : 'external',
        exportCount: new Set(eligible.map((d) => d.driveFileId)).size,
        version,
        lastSync: sync?.fullFinishedAt,
        syncStatus: sync?.fullResultStatus,
      },
    };
  }

  @Get('overview')
  @Header('Cache-Control', 'private, no-store')
  async overview(
    @Req() req: AuthenticatedRequest,
    @Query('business') bn: string,
    @Query('period') period: string,
    @Query('mailRuns') mailRuns?: string,
    @Query('webinarStart') webinarStart?: string,
  ) {
    const { ctx, payments, docs, result, mailRun, onboarding, onboardingBusiness } = await this.read(req, bn, period, true, mailRuns);
    const initialMonth = (!onboarding || onboarding.acknowledged) && webinarStart === '1' && onboardingDemoKey(ctx.uid) && !req.isAdminImpersonation
      ? await new OnboardingDemoConnections(this.db).withOwner(req, async (_manager, root) => {
          if (root.business_number !== bn) throw new ForbiddenException();
          return webinarMonth(root);
        })
      : undefined;
    const key = onboardingDemoKey(ctx.uid);
    const overview = { ...result, mailRun, onboarding, onboardingBusiness, initialMonth, hideUnassigned: !!key || isDemoEmail(ctx.owner.email) };
    const canEditLinks = ctx.banking && ctx.expenses && !key && !req.isDelegatedAccess &&
      !req.isAdminImpersonation && req.user.role === 'user' && req.user.actorFirebaseId === ctx.uid;
    if (!canEditLinks) overview.rows = overview.rows.map(row => ({...row,canUnlink:false}));
    if (canEditLinks) {
      overview.rows = await withRecommendations(this.db, ctx.uid, ctx.owner.index, bn, result.rows, payments);
    }
    if (key && !req.isAdminImpersonation && !req.isDelegatedAccess && result.rows.length) {
      if (!initialMonth) await verifiedDemoOwner(this.db, ctx.uid, bn);
      const missing = webinarMissingIds(key);
      overview.rows = result.rows.map(row => {
        const name = webinarMerchantLabel(ctx.uid, row.id, row.name);
        if (name !== row.name) return {...row, name, statementName: row.name};
        if (ctx.banking && ctx.expenses && !ctx.represented && !req.isAdminImpersonation &&
            row.kind === 'business' && row.evidence === 'missing' && row.canAttachDocument &&
            row.editable && missing.has(row.id)) return {...row, webinarReceipt:true};
        return row;
      });
    }
    if (!ctx.banking || !ctx.expenses || !ctx.business.businessType) return { ...overview, calculation: null };
    const context = await this.catalogContext.forUser(ctx.uid, bn);
    const [catalog, items, incomeCatalog] = await Promise.all([
      this.catalog.getMergedExpenseCatalog(context),
      loadItemOverrides(this.db, ctx.uid, bn, payments.flatMap(p => p.slim ? [p.slim.id] : []), docs.map(d => d.id)),
      result.rows.some(row => row.kind === 'income' && row.editable)
        ? this.catalog.getMergedIncomeCatalog(context) : Promise.resolve([]),
    ]);
    const calculation = calculateHome(payments, result.rows, docs, period,
      !isExemptBusinessType(ctx.business.businessType), items, catalog);
    return { ...overview, calculation, classificationOptions: this.options(catalog, calculation.showVat),
      incomeClassificationOptions: this.incomeOptions(incomeCatalog) };
  }

  private options(catalog: SubCategory[], showVat: boolean) {
    return catalog.filter(s => !s.systemKey && (s.isPrivate || usableSub(s) || specialScope(s)))
      .map(s => ({ id: s.id, category: s.category.name, name: s.name, private: s.isPrivate, scope: specialScope(s),
        vat: showVat && !s.isPrivate && !specialScope(s) ? Number(s.account.vatPercent) : null,
        tax: !s.isPrivate && !specialScope(s) ? Number(s.account.taxPercent) : null }));
  }

  private incomeOptions(catalog: SubCategory[]) {
    return catalog.filter(sub => !sub.systemKey).map(sub => ({
      id: sub.id, category: sub.category.name, name: sub.name, private: sub.isPrivate, vat: null, tax: null,
    }));
  }

  @Get('classification-options')
  @Header('Cache-Control', 'private, no-store')
  async classificationOptions(@Req() req: AuthenticatedRequest, @Query('business') bn: string,
    @Query('kind') kind?: string) {
    const ctx = await this.scope(req, bn);
    if (!ctx.banking || !ctx.expenses || !ctx.business.businessType) throw new ForbiddenException();
    const context = await this.catalogContext.forUser(ctx.uid, bn);
    if (kind === 'income') {
      return { showVat: false, options: this.incomeOptions(await this.catalog.getMergedIncomeCatalog(context)) };
    }
    const showVat = !isExemptBusinessType(ctx.business.businessType);
    return { showVat, options: this.options(await this.catalog.getMergedExpenseCatalog(context), showVat) };
  }

  @Get('mail-file/:id')
  async viewMailFile(@Req() req: AuthenticatedRequest, @Query('business') bn: string,
    @Param('id', ParseIntPipe) id: number, @Res() response: Response) {
    if (req.user.role !== 'user' || req.isDelegatedAccess) throw new ForbiddenException();
    const { uid, expenses } = await this.scope(req, bn, true);
    if (!expenses) throw new ForbiddenException();
    const file = await this.files.getImportedEmailFile(uid, bn, id);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', "inline; filename*=UTF-8''" + encodeURIComponent(file.filename));
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return response.send(file.buffer);
  }

  @Post('classification-rule')
  async classificationRule(@Req() req: AuthenticatedRequest, @Body() body: HomeRule) {
    if (!body || typeof body.target !== 'string' || !Number.isSafeInteger(body.subId))
      throw new BadRequestException();
    const { ctx, payments, docs, result } = await this.read(req, body.business, body.period);
    if (!ctx.banking || !ctx.expenses || !ctx.business.businessType) throw new ForbiddenException();
    const context = await this.catalogContext.forUser(ctx.uid, body.business);
    const catalog = await this.catalog.getMergedExpenseCatalog(context);
    const view = calculateHome(payments, result.rows, docs, body.period,
      !isExemptBusinessType(ctx.business.businessType), new Map(), catalog);
    await this.db.transaction(manager => saveHomeRule(manager, this.catalog.withManager(manager),
      context, ctx, body, view, payments, docs));
    return { ok: true };
  }

  @Post('classify')
  async classify(@Req() req: AuthenticatedRequest, @Body() body: HomeClassification) {
    const { ctx, result } = await this.read(req, body?.business, body?.period);
    const row = result.rows.find(r => r.id === body.id);
    if (!ctx.banking || !ctx.expenses || !ctx.business.businessType || !row?.editable || !row.billId ||
        !['income','business','private','unclassified','other'].includes(row.kind)) throw new ForbiddenException();
    const target = body.targetBusiness ?? body.business;
    const destination = target === body.business ? ctx : await this.scope(req, target);
    if (destination.uid !== ctx.uid || !destination.banking || !destination.expenses || !destination.business.businessType)
      throw new ForbiddenException();
    const context = await this.catalogContext.forUser(ctx.uid, target);
    const transfer = new HomeFileMove(this.drive);
    try {
      return await this.db.transaction(manager => classifyHome(manager, this.processing, this.catalog.withManager(manager),
        context, ctx.owner.index, row, body, !isExemptBusinessType(destination.business.businessType), transfer));
    } catch (error) {
      await transfer.restore();
      throw error;
    }
  }

  @Post('unlink')
  unlink(@Req() req: AuthenticatedRequest, @Body() body: UnlinkRequest) {
    return this.editLink(req,body,false);
  }

  @Post('undo-unlink')
  undoUnlink(@Req() req: AuthenticatedRequest, @Body() body: UnlinkRequest) {
    return this.editLink(req,body,true);
  }

  private async editLink(req: AuthenticatedRequest, body: UnlinkRequest, undo: boolean) {
    if (req.isDelegatedAccess || req.isAdminImpersonation || req.user.role !== 'user' ||
        req.user.actorFirebaseId !== req.user.firebaseId || onboardingDemoKey(req.user.firebaseId)) throw new ForbiddenException();
    checkUnlink(body,undo);
    const {uid,owner,banking,expenses} = await this.scope(req,body.businessNumber);
    if (!banking || !expenses) throw new ForbiddenException();
    return this.db.transaction(manager=>changeLink(manager,uid,owner.index,body,undo));
  }

  @Post('recommendation')
  async recommendation(@Req() req: AuthenticatedRequest, @Body() body: RecommendationAction) {
    if (req.isDelegatedAccess || req.isAdminImpersonation || req.user.role !== 'user' ||
        req.user.actorFirebaseId !== req.user.firebaseId || onboardingDemoKey(req.user.firebaseId)) throw new ForbiddenException();
    if (!body || !['accept','dismiss'].includes(body.decision) ||
        !Number.isSafeInteger(body.documentId) || body.documentId <= 0 ||
        (body.transactionId == null
          ? typeof body.externalTransactionId !== 'string' || !body.externalTransactionId.trim() || body.externalTransactionId.length > 255
          : !Number.isSafeInteger(body.transactionId) || body.transactionId <= 0 || body.externalTransactionId != null) ||
        typeof body.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) throw new BadRequestException();
    if (body.decision === 'dismiss') requireFeedback(body,body.decision);
    const { uid, owner, banking, expenses } = await this.scope(req, body.businessNumber);
    if (!banking || !expenses) throw new ForbiddenException();
    return this.db.transaction(manager => decideRecommendation(manager, uid, owner.index, body));
  }

  @Post('link')
  async link(@Req() req: AuthenticatedRequest,
    @Body() body: {business: string; period: string; id: string; documentIds: number[]}) {
    const { ctx, result } = await this.read(req, body?.business, body?.period);
    const row = result.rows.find(r => r.id === body.id);
    if (!ctx.banking || !ctx.expenses || !row?.canAttachDocument)
      throw new ForbiddenException();
    const ids = body.documentIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > (row.documentId ? 1 : 2) ||
        new Set(ids).size !== ids.length || !ids.every(id => result.documents.some(d => d.id === id && d.linkable)))
      throw new BadRequestException();
    return this.db.transaction(manager => linkHomeDocuments(manager, ctx.uid, ctx.owner.index, body.business, row, ids));
  }

  @Post('rematch')
  async rematch(@Req() req: AuthenticatedRequest, @Body('business') business: string) {
    if (req.isDelegatedAccess || req.isAdminImpersonation ||
        req.user.actorFirebaseId !== req.user.firebaseId) throw new ForbiddenException();
    const { uid, banking, expenses } = await this.scope(req, business);
    if (!banking || !expenses) throw new ForbiddenException();

    // The selected business authorizes dashboard access. Matching spans the owner's existing data.
    return { paired: await this.matching.matchPendingDocuments(uid) };
  }

  @Post('match')
  async match(@Req() req: AuthenticatedRequest, @Body() body: { business: string; period: string }) {
    const { ctx, result, eligible } = await this.read(req, body.business, body.period);
    if (!ctx.banking || !ctx.expenses) throw new ForbiddenException();
    const documents = eligible
      .filter(
        (d) =>
          !d.matchedTransactionId && (!d.pairedWithDocumentId || d.documentType === ExtractedDocumentType.INVOICE_RECEIPT_PAIR) &&
          d.status === ExtractedDocStatus.PENDING_REVIEW,
      )
      .map((d) => d.id);
    const payments = result.rows
      .filter(t => t.canAttachDocument && t.editable && t.evidence === 'missing')
      .map(t => t.id);
    if (!documents.length || !payments.length) return { paired: 0 };
    return { paired: await this.matching.matchPendingDocuments(ctx.uid, {
      businessNumber: body.business, home: { documents: new Set(documents), payments: new Set(payments) },
    }) };
  }

  @Post('webinar-evidence')
  async webinarEvidence(@Req() req: AuthenticatedRequest,
    @Body() body: {business: string; period: string; id: string; version: string}) {
    if (!onboardingDemoKey(req.user?.firebaseId) || req.isDelegatedAccess || req.isAdminImpersonation ||
        req.user.actorFirebaseId !== req.user.firebaseId) throw new ForbiddenException();
    const {ctx, result} = await this.read(req, body?.business, body?.period);
    if (ctx.represented || !ctx.banking || !ctx.expenses) throw new ForbiddenException();
    if (result.version !== body.version) throw new ConflictException();
    const row = result.rows.find(r => r.id === body.id);
    if (!row?.canAttachDocument || row.kind !== 'business' || row.evidence !== 'missing' ||
        !row.editable || row.documentIds.length) throw new ConflictException();
    return new OnboardingDemoConnections(this.db).withOwner(req, async (manager, root, user) => {
      if (root.business_number !== body.business || user.index !== ctx.owner.index) throw new ForbiddenException();
      return completeWebinarExpense(manager, root, user.index, row);
    });
  }

  @Post('evidence/:id')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async upload(
    @Req() req: AuthenticatedRequest,
    @Body('business') bn: string,
    @Body('period') period: string,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
    @Body('externalTransactionId') externalTransactionId?: string,
  ) {
    if (onboardingDemoKey(req.user?.firebaseId)) throw new ForbiddenException();
    const { ctx, result } = await this.read(req, bn, period);
    const row = result.rows.find(r => id === 0
      ? r.transactionId == null && r.id === externalTransactionId && !!externalTransactionId
      : r.transactionId === id && externalTransactionId == null);
    if (!ctx.banking || !ctx.expenses || !file || !row?.canAttachDocument) throw new ForbiddenException();
    if (
      !file.buffer?.length ||
      !['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)
    )
      throw new BadRequestException();
    file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const transactionId = await this.db.transaction(async manager =>
      (await homeEvidencePayment(manager, ctx.uid, bn, row)).s.id);
    return this.review.uploadDocAndLinkToTx(ctx.uid, bn, transactionId, file, req.user.actorFirebaseId || ctx.uid, true);
  }

  @Get('zip')
  @Header('Cache-Control', 'private, no-store')
  async export(
    @Req() req: AuthenticatedRequest,
    @Query('business') bn: string,
    @Query('period') period: string,
    @Query('version') version: string,
    @Res() response: Response,
  ) {
    const { ctx, result, eligible, range } = await this.read(req, bn, period);
    if (ctx.represented) throw new ForbiddenException();
    if (!eligible.length || version !== result.version) throw new ConflictException();
    const demo = onboardingDemoKey(ctx.uid);
    if (!demo && eligible.some(d => d.driveFileId.startsWith('synthetic-onboarding:'))) {
      throw new ForbiddenException();
    }
    const download = demo
      ? await webinarZipDownload(this.db, req, bn, eligible)
      : (id: number) => this.files.getExtractedDocumentFile(ctx.uid, bn, id);
    const zip = await buildHomeZip(eligible, download);
    response
      .attachment(homeZipName(range))
      .type('application/zip')
      .send(zip);
  }

  @Post('delivered')
  async delivered(
    @Req() req: AuthenticatedRequest,
    @Body() body: { business: string; period: string; version: string; confirmed: boolean },
  ) {
    const { ctx, result, eligible } = await this.read(req, body.business, body.period);
    if (ctx.mode !== 'external' || body.confirmed !== true) throw new ForbiddenException();
    if (!eligible.length || body.version !== result.version) throw new ConflictException();
    await this.db.query(
      'INSERT INTO home_beta_delivery (owner_uid,business_id,period_key,snapshot_hash) VALUES (?,?,?,?) ' +
        'ON DUPLICATE KEY UPDATE confirmed_at=CURRENT_TIMESTAMP,snapshot_hash=VALUES(snapshot_hash)',
      [...ctx.keys, body.period, body.version],
    );
    return { ok: true };
  }
}
