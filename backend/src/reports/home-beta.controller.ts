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
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { DocumentsService } from '../documents/documents.service';
import { ReportReviewService } from './report-review.service';
import { homePeriod, HomePayment, summarizeHome, safeHomeFiles } from './home-beta.model';
import { CatalogService } from '../bookkeeping/catalog.service';
import { CatalogContextService } from '../bookkeeping/catalog-context.service';
import { HomeRule, saveHomeRule } from './home-beta.rules';
import { loadItemOverrides } from './home-beta.overrides';
import { calculateHome } from './home-beta.calculation';
import { buildHomeZip } from './home-beta.zip';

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

  private async read(req: AuthenticatedRequest, bn: string, period: string, overviewOnly = false) {
    const range = homePeriod(period);
    const ctx = await this.scope(req, bn, overviewOnly);
    const { uid, owner, banking, expenses } = ctx;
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
          .leftJoin(Bill, 'bill', 'bill.id=c.billId AND bill.userId=c.userId')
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
            status: In([ExtractedDocStatus.APPROVED, ExtractedDocStatus.PENDING_REVIEW]),
          })
          .andWhere('d.date>=:from AND d.date<:until', range)
          .andWhere('(sub.isPrivate IS NULL OR sub.isPrivate=false)')
          .orderBy('d.date', 'DESC')
          .addOrderBy('d.id', 'DESC')
          .getMany()
      : [];
    const summary = summarizeHome(payments, docs);
    const linked = new Set(
      summary.rows.filter((t) => t.kind === 'business' && t.documentId).map((t) => t.documentId),
    );
    const candidates = docs.filter(
      (d) =>
        d.driveFileId &&
        d.documentKind === DocumentKind.EXPENSE_INVOICE &&
        (linked.has(d.id) ||
          (!d.matchedTransactionId &&
            (d.status === ExtractedDocStatus.APPROVED || d.sub?.isPrivate === false))),
    );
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
    const [sent] = await this.db.query(
      'SELECT snapshot_hash,confirmed_at FROM home_beta_delivery WHERE owner_uid=? AND business_id=? AND period_key=?',
      [...ctx.keys, period],
    );
    return {
      ctx,
      eligible,
      payments,
      docs,
      result: {
        ...summary,
        excludedFiles,
        banking,
        expenses,
        connected: !!owner.hasOpenBanking,
        mode: ctx.mode,
        exportCount: new Set(eligible.map((d) => d.driveFileId)).size,
        version,
        lastSync: sync?.fullFinishedAt,
        syncStatus: sync?.fullResultStatus,
        previousDelivery: sent?.confirmed_at ?? null,
        delivered: sent?.snapshot_hash === version,
      },
    };
  }

  @Get('overview')
  @Header('Cache-Control', 'private, no-store')
  async overview(
    @Req() req: AuthenticatedRequest,
    @Query('business') bn: string,
    @Query('period') period: string,
  ) {
    const { ctx, payments, docs, result } = await this.read(req, bn, period, true);
    if (!ctx.banking || !ctx.expenses || !ctx.business.businessType) return { ...result, calculation: null };
    const context = await this.catalogContext.forUser(ctx.uid, bn);
    const [catalog, items] = await Promise.all([
      this.catalog.getMergedExpenseCatalog(context),
      loadItemOverrides(this.db, ctx.uid, bn, payments.flatMap(p => p.slim ? [p.slim.id] : []), docs.map(d => d.id)),
    ]);
    const calculation = calculateHome(payments, result.rows, docs, period,
      !isExemptBusinessType(ctx.business.businessType), items, catalog);
    return { ...result, calculation };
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

  @Post('match')
  async match(@Req() req: AuthenticatedRequest, @Body() body: { business: string; period: string }) {
    const { ctx, result, eligible } = await this.read(req, body.business, body.period);
    if (!ctx.banking || !ctx.expenses) throw new ForbiddenException();
    const documents = eligible
      .filter(
        (d) =>
          !d.matchedTransactionId &&
          d.status === ExtractedDocStatus.PENDING_REVIEW &&
          (d.currency === 'ILS' || d.ilsAmount != null),
      )
      .map((d) => d.id);
    const transactions = result.rows
      .filter((t) => t.editable && t.evidence === 'missing' && t.ils != null)
      .map((t) => t.transactionId);
    if (!documents.length || !transactions.length) return { paired: 0 };
    const { from, until } = homePeriod(body.period);
    return this.matching.matchDocumentsForBusiness(
      ctx.uid,
      ctx.owner.index,
      body.business,
      { from: new Date(from), to: new Date(Date.parse(until) - 86400000) },
      { documents, transactions },
    );
  }

  @Post('evidence/:id')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async upload(
    @Req() req: AuthenticatedRequest,
    @Body('business') bn: string,
    @Body('period') period: string,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
  ) {
    const { ctx, result } = await this.read(req, bn, period);
    if (
      !ctx.banking ||
      !ctx.expenses ||
      !file ||
      !result.rows.some((r) => r.transactionId === id && r.editable && r.evidence === 'missing')
    )
      throw new ForbiddenException();
    if (
      !file.buffer?.length ||
      !['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)
    )
      throw new BadRequestException();
    file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    return this.review.uploadDocAndLinkToTx(ctx.uid, bn, id, file, req.user.actorFirebaseId || ctx.uid);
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
    const { ctx, result, eligible } = await this.read(req, bn, period);
    if (!eligible.length || version !== result.version) throw new ConflictException();
    const zip = await buildHomeZip(eligible, result.rows, (id) =>
      this.files.getExtractedDocumentFile(ctx.uid, bn, id),
    );
    response
      .attachment('KeepInTax-' + period + '.zip')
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
