import { BadRequestException, Controller, ForbiddenException, Get, Header, Query, Req, UseGuards } from '@nestjs/common';
import { Between, DataSource, IsNull, Not } from 'typeorm';
import { BillingService } from '../billing/services/billing.service';
import { CatalogContextService } from '../bookkeeping/catalog-context.service';
import { CatalogService } from '../bookkeeping/catalog.service';
import { Business } from '../business/business.entity';
import { Documents } from '../documents/documents.entity';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { BusinessType, DocumentKind, ModuleName, UserRole, VAT_RATES, VATReportingType, isExemptBusinessType } from '../enum';
import { Expense } from '../expenses/expenses.entity';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { SharedService } from '../shared/shared.service';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { User } from '../users/user.entity';
import { EstimatePeriod, Evidence, estimateTotals, expenseLines, incomeLines } from './document-estimate';
import { loadItemOverrides } from './home-beta.overrides';

interface EstimateQuery { businessNumber: string; kind: 'pnl' | 'vat'; from: string; to: string }

function iso(value: string) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) {
    throw new BadRequestException('תאריך לא תקין');
  }
  return new Date(value);
}

@Controller('reports')
@UseGuards(FirebaseAuthGuard)
export class DocumentEstimateController {
  constructor(private db: DataSource, private shared: SharedService, private billing: BillingService,
    private catalog: CatalogService, private contexts: CatalogContextService) {}

  @Get('me/document-estimate')
  @Header('Cache-Control', 'private, no-store')
  async read(@Req() req: AuthenticatedRequest, @Query() query: EstimateQuery) {
    const uid = req.user?.firebaseId;
    const bn = query.businessNumber;
    if (!uid || typeof bn !== 'string' || !bn.trim() || !['pnl', 'vat'].includes(query.kind)) {
      throw new BadRequestException();
    }
    if (req.user.role !== 'user' || req.isDelegatedAccess || req.isAdminImpersonation ||
        (req.user.actorFirebaseId && req.user.actorFirebaseId !== uid)) return { mode: 'official' };
    const owner = await this.db.getRepository(User).findOne({ where: { firebaseId: uid }, select: ['index','role'] });
    if (!owner) throw new ForbiddenException();
    if (owner.role?.some(r => r === UserRole.ADMIN || r === UserRole.ACCOUNTANT)) return { mode: 'official' };
    const business = await this.db.getRepository(Business).findOne({
      where: { firebaseId: uid, businessNumber: bn }, select: ['id','businessType','vatReportingType'],
    });
    if (!business) throw new ForbiddenException();
    if (await this.official(uid, business.id)) return { mode: 'official' };
    if (!business.businessType) throw new BadRequestException('חסר סוג עסק');
    const pnl = query.kind === 'pnl';
    const from = iso(query.from), to = iso(query.to);
    if (from > to) throw new BadRequestException();
    if (!await this.billing.hasModuleAccess(uid, ModuleName.INVOICES)) throw new ForbiddenException();
    if (!pnl && (![BusinessType.LICENSED, BusinessType.AUTHORIZED_PARTNERSHIP, BusinessType.LIMITED_COMPANY].includes(business.businessType)
      || ![VATReportingType.MONTHLY_REPORT, VATReportingType.DUAL_MONTH_REPORT].includes(business.vatReportingType))) throw new ForbiddenException();
    const period: EstimatePeriod = {
      from: query.from, to: query.to, pnl, exempt: isExemptBusinessType(business.businessType),
      labels: pnl ? [] : this.shared.expandPeriodLabelsInRange(business.businessType, business.vatReportingType, from, to),
    };
    const result = await this.project(uid, owner.index, bn, period, from, to);
    if (await this.official(uid, business.id)) return { mode: 'official' };
    if (pnl) return { mode: 'estimate', ...period, ...result };
    // A single external amount cannot be apportioned across different rates.
    const first = from.getUTCFullYear();
    const vatRate = VAT_RATES[first];
    for (let year = first; year <= to.getUTCFullYear(); year++) {
      if (vatRate == null || VAT_RATES[year] !== vatRate) {
        return { mode: 'estimate', ...period, ...result, vatRate: null };
      }
    }
    return { mode: 'estimate', ...period, ...result, vatRate };
  }

  private async official(uid: string, businessId: number) {
    if (await this.shared.isRepresentedByAccountant(uid)) return true;
    const [choice] = await this.db.query(
      'SELECT management FROM home_beta_management WHERE owner_uid=? AND business_id=?', [uid, businessId]);
    return choice?.management === 'self';
  }

  private async project(uid: string, userId: number, bn: string, period: EstimatePeriod, from: Date, to: Date) {
    // Never call the approval preview, getOrCreate, OCR or ensureForReport here.
    const context = await this.contexts.forUser(uid, bn);
    const query = this.db.getRepository(ExtractedDocument).createQueryBuilder('d')
      .leftJoinAndMapOne('d.expense', Expense, 'e',
        '(e.id=d.confirmedExpenseId OR (d.confirmedExpenseId IS NULL AND e.sourceDocumentId=d.id)) AND e.userId=:uid AND e.businessNumber=:bn')
      .leftJoinAndMapOne('d.payment', SlimTransaction, 't',
        't.id=d.matchedTransactionId AND t.userId=:uid AND t.businessNumber=:bn')
      .where('d.userId=:userId AND d.businessNumber=:bn AND d.deletedAt IS NULL', { uid, userId, bn });
    // Duplicates in either report may span arbitrary reporting periods, including via intermediate
    // copies. Keep the whole owner/business chain but omit OCR payloads and unrelated fields.
    query.select([
      'd.id', 'd.documentType', 'd.documentKind', 'd.status', 'd.date', 'd.vatReportingDate',
      'd.driveFileId', 'd.driveFileMd5', 'd.driveFileName', 'd.subIndex', 'd.supplierId', 'd.supplier',
      'd.invoiceNumber', 'd.pairedWithDocumentId', 'd.confirmedExpenseId', 'd.category', 'd.subCategory',
      'd.subCategoryId', 'd.currency', 'd.fxRateToIls', 'd.amount', 'd.vat', 'd.vatTaxableBase', 'd.vatExemptAmount',
      'e.id', 'e.date', 'e.vatReportingDate', 'e.supplier', 'e.subCategory', 'e.reportScope', 'e.approvalStatus',
      'e.sum', 'e.totalVatPayable', 'e.totalTaxPayable', 'e.taxPercentSnapshot', 'e.isEquipmentSnapshot',
      'e.reductionPercentSnapshot', 'e.activationDate', 'e.sectionNameSnapshot',
      't.id', 't.isRejected', 't.category', 't.subCategory', 't.subCategoryId', 't.privateOverride',
      't.reviewDisposition', 't.reportScope',
    ]);
    const [docs, issued, catalog, files] = await Promise.all([
      query.getMany() as Promise<Evidence[]>,
      this.db.getRepository(Documents).find({ where: { issuerBusinessNumber: bn, docDate: Between(from, to) },
        select: ['id','docDate','docType','docStatus','isCancelled','docNumber','branchCode','recipientName','sumAftDisBefVAT','vatSum'] }),
      this.catalog.getMergedExpenseCatalog(context),
      this.db.getRepository(Expense).find({ where: { userId: uid, businessNumber: bn, sourceDocumentId: IsNull(),
        file: Not('') },
        select: ['id', 'file', 'date', 'vatReportingDate', 'supplier', 'subCategory', 'reportScope', 'approvalStatus',
          'sum', 'totalVatPayable', 'totalTaxPayable', 'taxPercentSnapshot', 'isEquipmentSnapshot',
          'reductionPercentSnapshot', 'activationDate', 'sectionNameSnapshot'] }),
    ]);
    // Posted expenses use frozen amounts, never live classification overrides.
    const pending = docs.filter(d => !d.expense && !d.confirmedExpenseId &&
      (d.status === ExtractedDocStatus.PENDING_REVIEW || d.status === ExtractedDocStatus.ATTACHED));
    const items = await loadItemOverrides(this.db, uid, bn,
      pending.flatMap(d => d.payment && !d.payment.isRejected ? [d.payment.id] : []), pending.map(d => d.id));
    // A manually attached expense is evidence too. A bare bank row or a declaration alone is not.
    const linked = new Set(docs.map(d => d.confirmedExpenseId));
    for (const e of files) {
      if (!e.file?.trim() || linked.has(e.id)) continue;
      docs.push({ id: -e.id, expense: e, driveFileId: e.file, confirmedExpenseId: e.id,
        documentKind: DocumentKind.EXPENSE_INVOICE, status: ExtractedDocStatus.APPROVED } as Evidence);
    }
    const lines = [...incomeLines(issued, period), ...expenseLines(docs, period, catalog, items)];
    return { totals: estimateTotals(lines), lines };
  }
}
