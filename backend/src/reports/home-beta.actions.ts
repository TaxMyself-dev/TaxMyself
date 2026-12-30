import { evidenceIdentity, protectedExpense } from './evidence-payment';
import { recordManualLink } from './evidence-decisions';
import { sharedInvoices } from '../transactions/installment-evidence';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { EntityManager, In, IsNull } from 'typeorm';
import { CatalogContext, CatalogService } from '../bookkeeping/catalog.service';
import { transactionClassification } from '../bookkeeping/pending-classification';
import {
  ExtractedDocument as Doc,
  ExtractedDocStatus as Status,
  ExtractedDocumentType as Type,
} from '../documents/extracted-document.entity';
import { CategoryType, DocumentKind, ExpenseApprovalStatus, ExpenseReportScope, RecordSource } from '../enum';
import type { DemoRecord } from '../demo-data/onboarding/connection.service';
import { completionDocuments, webinar } from '../demo-data/onboarding/webinar-scenario';
import { matchesWebinarMerchant } from '../demo-data/onboarding/webinar-merchants';
import { fileKey } from '../demo-data/onboarding/webinar-links';
import { Expense } from '../expenses/expenses.entity';
import { Bill } from '../transactions/bill.entity';
import { SlimTransaction as Slim } from '../transactions/slim-transaction.entity';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { HomeFileMove } from './home-beta.move';
import { HomeHistory, TransactionProcessingService } from '../transactions/transaction-processing.service';
import { ClassificationType } from '../transactions/enums/classification-type.enum';
import { specialScope, usableSub, validRuleRate } from './home-beta.calculation';
import { documentMatchesPayment, summarizeHome } from './home-beta.model';
import { loadItemOverrides } from './home-beta.overrides';

type Row = ReturnType<typeof summarizeHome>['rows'][number];
export interface HomeClassification {
  id: string;
  business: string;
  targetBusiness?: string;
  period: string;
  subId: number;
  applyToMerchant: boolean;
  privateOverride?: boolean;
  tax: number | null;
  vat: number | null;
  expectedCategory: string | null;
  expectedSubCategory: string | null;
  expectedDocument: number | null;
  billId: number;
  name: string;
}

const lock = { mode: 'pessimistic_write' as const };
function stale(): never {
  throw new ConflictException('התנועה או המסמך השתנו. יש לרענן את הנתונים ולנסות שוב.');
}

async function focus(manager: EntityManager, uid: string, bn: string, row: Row, mode: 'sample' | 'evidence' | 'classify' = 'sample') {
  const evidenceOnly = mode === 'evidence';
  const where = { userId: uid, externalTransactionId: row.id };
  const c = await manager.findOne(Cache, { where, lock });
  const s = await manager.findOne(Slim, { where, lock });
  const scope = s?.reportScope ?? c?.reportScope;
  const classify = mode === 'classify';
  const annual = scope === ExpenseReportScope.ANNUAL || s?.reviewDisposition === 'annual';
  const technical = !annual && scope === ExpenseReportScope.TECHNICAL;
  if (classify && (annual !== !!row.annual || technical !== !!row.technical)) stale();
  if (
    !c ||
    (!evidenceOnly && !c.billId) ||
    c.billId !== row.billId ||
    c.merchantName !== row.name ||
    !(row.kind === 'income' && !evidenceOnly ? Number(c.amount) > 0 : Number(c.amount) < 0) ||
    Number(c.amount) !== row.amount ||
    (!evidenceOnly && (c.confirmed || c.isLocked)) ||
    (s?.id ?? null) !== row.transactionId ||
    (!evidenceOnly && (s?.confirmed || s?.isLocked)) ||
    s?.isRejected ||
    (s?.reviewDisposition && !((evidenceOnly || classify) && s.reviewDisposition === 'annual')) ||
    (!evidenceOnly && (s?.matchedDocumentId ?? null) !== row.documentId) ||
    (s?.category ?? c.category) !== row.category ||
    (s?.subCategory ?? c.subCategory) !== row.subCategory ||
    (scope === ExpenseReportScope.ANNUAL && !evidenceOnly && !classify) ||
    (scope === ExpenseReportScope.TECHNICAL && !evidenceOnly && !classify)
  )
    stale();
  const bill = c.billId ? await manager.findOne(Bill, { where: { userId: uid, id: c.billId }, lock }) : null;
  if ((c.billId && !bill) || (s?.businessNumber ?? c.businessNumber ?? bill?.businessNumber) !== bn) stale();
  if (
    !evidenceOnly && await manager.findOne(Expense, {
      where: [
        { ...where, approvalStatus: ExpenseApprovalStatus.APPROVED },
        { ...where, isReported: true },
      ],
      lock,
    })
  )
    stale();
  return { c, s, bill };
}

// Called inside withOwner's transaction and generation lock. A sample is never
// imported by the mailbox or attached as a second document on a closed expense.
export async function completeWebinarExpense(manager: EntityManager, root: DemoRecord, owner: number, row: Row) {
  const uid = root.owner_uid, businessNumber = root.business_number;
  const scenario = webinar(root);
  const payment = scenario.payments.find(p => p.fixtureId === row.id);
  const receipt = completionDocuments(root, scenario.payments).find(d => d.paymentFixtureId === row.id);
  if (!receipt || !payment || row.kind !== 'business' || row.evidence !== 'missing' ||
      !row.editable || !row.canAttachDocument || row.documentId || row.documentIds.length ||
      row.amount !== payment.amount || row.currency !== 'ILS' ||
      !matchesWebinarMerchant(row.id, payment.merchantName, row.name)) stale();
  const { c, s } = await focus(manager, uid, businessNumber, row);
  const date = c.transactionDate instanceof Date ? c.transactionDate.toISOString().slice(0,10) : c.transactionDate;
  if (!s || s.privateOverride || s.hasPhysicalDocument || s.matchedDocumentId ||
      date !== receipt.documentDate || c.paymentIdentifier !== payment.paymentIdentifier ||
      c.currency !== 'ILS' || c.sourceRecordId !== row.sourceRecordId) stale();
  const driveFileId = fileKey(root, receipt.fixtureId);
  if (await manager.findOne(Doc, {
    where: [{driveFileId}, { userId: owner, businessNumber, matchedTransactionId: s.id, deletedAt: IsNull() }],
    lock,
  })) stale();
  const doc = await manager.save(Doc, manager.create(Doc, {
    userId: owner, businessNumber, driveFileId, driveFileName: receipt.fixtureId + '-DEMO-ONLY.pdf',
    subIndex: 0, month: date.slice(0, 7), date, uploadDate: new Date(),
    supplier: receipt.supplier, invoiceNumber: receipt.fixtureId, description: receipt.description,
    amount: receipt.amount.toFixed(2), currency: receipt.currency, ...receipt.breakdown,
    status: Status.PENDING_REVIEW, documentKind: DocumentKind.EXPENSE_INVOICE,
    documentType: Type.TAX_INVOICE_RECEIPT, source: RecordSource.MANUAL,
    rawResponse: JSON.stringify({synthetic: true, fixtureId: receipt.fixtureId}),
    matchedTransactionId: s.id, matchStatus: 'manual_link',
  }));
  const linked = await manager.update(Slim, {id: s.id, userId: uid, matchedDocumentId: IsNull()},
    {matchedDocumentId: doc.id});
  if (linked.affected !== 1) stale();
  return {ok: true, documentId: doc.id};
}

async function pendingDocument(
  manager: EntityManager,
  uid: string,
  owner: number,
  bn: string,
  id: number,
  matched: number | null,
  paired = false,
) {
  const doc = await manager.findOne(Doc, {
    where: { userId: owner, businessNumber: bn, id, deletedAt: IsNull() },
    lock,
  });
  if (
    !doc ||
    doc.status !== (paired ? Status.PAIRED : Status.PENDING_REVIEW) ||
    doc.confirmedExpenseId ||
    doc.documentKind !== DocumentKind.EXPENSE_INVOICE ||
    (doc.matchedTransactionId ?? null) !== matched
  )
    stale();
  const source = { userId: uid, businessNumber: bn, sourceDocumentId: id };
  if (
    await manager.findOne(Expense, {
      where: [
        { ...source, approvalStatus: ExpenseApprovalStatus.APPROVED },
        { ...source, isReported: true },
      ],
      lock,
    })
  )
    stale();
  return doc;
}

export async function homeEvidencePayment(manager: EntityManager, uid: string, bn: string, row: Row) {
  const { c, s: existing } = await focus(manager, uid, bn, row, 'evidence');
  if (!existing && (c.confirmed || c.isLocked || await protectedExpense(manager,uid,row.id,bn))) stale();
  const s = existing ?? await manager.save(Slim,evidenceIdentity(c,bn));
  if (s.matchedDocumentId != null && s.matchedDocumentId !== row.documentId) stale();
  if (!s.businessNumber) {
    await manager.update(Slim,{id:s.id,userId:uid},{businessNumber:bn});
  }
  if (c.installmentNumber > 1 && (await sharedInvoices(manager, uid, bn, [s.id])).has(s.id)) stale();
  return {c,s};
}

export async function linkHomeDocuments(
  manager: EntityManager,
  uid: string,
  owner: number,
  bn: string,
  row: Row,
  ids: number[],
) {
  if (!ids.length) stale();
  const { c, s } = await homeEvidencePayment(manager, uid, bn, row);
  const closed = c.confirmed || c.isLocked || s.confirmed || s.isLocked ||
    !!await protectedExpense(manager,uid,row.id,bn);
  const currentPrimary = s.matchedDocumentId && await manager.findOne(Doc, {
    where: { id: s.matchedDocumentId, userId: owner, businessNumber: bn,
      matchedTransactionId: s.id, deletedAt: IsNull() },
    lock,
  });
  if (s.matchedDocumentId && !currentPrimary) stale();
  const canPair = !closed && currentPrimary && row.documentId === currentPrimary.id &&
    currentPrimary.status === Status.PENDING_REVIEW && !currentPrimary.confirmedExpenseId &&
    !currentPrimary.pairedWithDocumentId && [Type.INVOICE, Type.RECEIPT].includes(currentPrimary.documentType);
  if (closed || (currentPrimary && !canPair)) {
    for (const id of [...ids].sort((a, b) => a - b)) {
      const doc = await pendingDocument(manager, uid, owner, bn, id, null);
      if (doc.pairedWithDocumentId || !documentMatchesPayment(doc, row)) stale();
      await manager.update(Doc, { id, userId: owner, businessNumber: bn },
        { status: Status.ATTACHED, matchedTransactionId: s.id, matchStatus: 'manual_link' });
    }
    return { ok: true };
  }
  const selected = canPair ? [currentPrimary.id, ...ids] : ids;
  if (new Set(selected).size !== selected.length || selected.length > 2) stale();
  const docs: Doc[] = [];
  for (const id of [...selected].sort((a, b) => a - b)) {
    const d = await pendingDocument(manager, uid, owner, bn, id, id === row.documentId ? s.id : null);
    if (!documentMatchesPayment(d, row)) stale();
    docs.push(d);
  }
  let primary = docs[0];
  if (docs.length === 2) {
    const invoice = docs.find((d) => d.documentType === Type.INVOICE);
    const receipt = docs.find((d) => d.documentType === Type.RECEIPT);
    if (
      !invoice ||
      !receipt ||
      invoice.pairedWithDocumentId ||
      receipt.pairedWithDocumentId ||
      (invoice.invoiceNumber?.trim() && receipt.invoiceNumber?.trim() &&
        invoice.invoiceNumber.trim().toLowerCase() !== receipt.invoiceNumber.trim().toLowerCase()) ||
      invoice.currency !== receipt.currency || Number(invoice.amount) !== Number(receipt.amount) ||
      (invoice.supplierId && receipt.supplierId && invoice.supplierId !== receipt.supplierId)
    )
      throw new BadRequestException('ניתן לשייך יחד חשבונית וקבלה מאותו ספק בלבד.');
    // Same reciprocal schema and primary as DocumentPairingService. Both files survive.
    await manager.update(
      Doc,
      { id: invoice.id, userId: owner, businessNumber: bn },
      {
        status: Status.PAIRED,
        pairedWithDocumentId: receipt.id,
        matchedTransactionId: null,
        matchStatus: null,
      },
    );
    await manager.update(
      Doc,
      { id: receipt.id, userId: owner, businessNumber: bn },
      {
        documentType: Type.INVOICE_RECEIPT_PAIR,
        pairedWithDocumentId: invoice.id,
        vat: invoice.vat,
        amountBeforeVat: invoice.amountBeforeVat,
        vatTaxableBase: invoice.vatTaxableBase,
        vatExemptAmount: invoice.vatExemptAmount,
      },
    );
    primary = receipt;
  }
  await recordManualLink(manager, uid, bn, s.id, primary, c);
  await manager.update(
    Doc,
    { id: primary.id, userId: owner, businessNumber: bn },
    { matchedTransactionId: s.id, matchStatus: 'manual_link' },
  );
  await manager.update(Slim, { id: s.id, userId: uid }, { matchedDocumentId: primary.id });
  return { ok: true };
}

export function protectHistory(
  manager: EntityManager,
  uid: string,
  owner: number,
  bn: string,
  row: Row,
  moving = false,
): HomeHistory {
  return async (rows, slim) => {
    const entries = [...slim.values()];
    const docIds = entries.flatMap((s) => (s.matchedDocumentId ? [s.matchedDocumentId] : []));
    const items = await loadItemOverrides(
      manager,
      uid,
      bn,
      entries.map((s) => s.id),
      docIds,
    );
    const docs = docIds.length
      ? await manager
          .getRepository(Doc)
          .createQueryBuilder('d')
          .where({ userId: owner, businessNumber: bn, id: In(docIds), deletedAt: IsNull() })
          .setLock('pessimistic_write')
          .getMany()
      : [];
    const byId = new Map(docs.map((d) => [d.id, d]));
    const frozen = await manager.find(Expense, {
      where: [
        { userId: uid, externalTransactionId: In(rows.map((c) => c.externalTransactionId)) },
        ...(docIds.length ? [{ userId: uid, sourceDocumentId: In(docIds) }] : []),
      ],
      select: ['externalTransactionId', 'sourceDocumentId', 'approvalStatus', 'isReported', 'approvedAt'],
    });
    const protectedRows = new Set<string>();
    for (const c of rows) {
      const s = slim.get(c.externalTransactionId);
      const d = byId.get(s?.matchedDocumentId);
      if (
        c.merchantName !== row.name ||
        c.billId !== row.billId ||
        c.businessNumber !== bn ||
        (s?.businessNumber && s.businessNumber !== bn) ||
        !(Number(c.amount) < 0) ||
        c.classificationType === ClassificationType.ONE_TIME ||
        s?.classificationType === ClassificationType.ONE_TIME ||
        c.confirmed ||
        c.isLocked ||
        s?.confirmed ||
        s?.isLocked ||
        (s?.privateOverride && s.classificationType !== ClassificationType.RULE) ||
        s?.isRejected ||
        s?.reviewDisposition ||
        [ExpenseReportScope.ANNUAL, ExpenseReportScope.TECHNICAL].includes(s?.reportScope ?? c.reportScope) ||
        (moving && !!s?.matchedDocumentId) ||
        (s?.matchedDocumentId &&
          (!d ||
            d.matchedTransactionId !== s.id ||
            d.status !== Status.PENDING_REVIEW ||
            d.confirmedExpenseId)) ||
        items.has('transaction:' + s?.id) ||
        items.has('document:' + d?.id) ||
        frozen.some(
          (e) =>
            (e.externalTransactionId === c.externalTransactionId || (d && e.sourceDocumentId === d.id)) &&
            (e.isReported || e.approvedAt || e.approvalStatus === ExpenseApprovalStatus.APPROVED),
        )
      )
        protectedRows.add(c.externalTransactionId);
    }
    return protectedRows;
  };
}

export async function classifyHome(
  manager: EntityManager,
  processing: TransactionProcessingService,
  catalog: CatalogService,
  context: CatalogContext,
  owner: number,
  row: Row,
  body: HomeClassification,
  showVat: boolean,
  transfer?: HomeFileMove,
) {
  const uid = context.userId, source = body.business, bn = body.targetBusiness ?? source;
  const moving = source !== bn;
  if (!uid || bn !== context.businessNumber) throw new ForbiddenException();
  if (typeof body.applyToMerchant !== 'boolean' || !Number.isSafeInteger(body.subId))
    throw new BadRequestException();
  if (
    (row.category ?? null) !== body.expectedCategory ||
    (row.subCategory ?? null) !== body.expectedSubCategory ||
    row.documentId !== body.expectedDocument ||
    row.name !== body.name ||
    row.billId !== body.billId
  )
    stale();
  const { s, bill } = await focus(manager, uid, source, row, 'classify');
  const income = row.kind === 'income';
  if (income && (body.applyToMerchant || body.privateOverride || body.tax != null || body.vat != null))
    throw new BadRequestException();
  if (body.applyToMerchant && (!row.name?.trim() || !bill.businessNumber))
    throw new BadRequestException();
  const d = row.documentId ? await pendingDocument(manager, uid, owner, source, row.documentId, s.id) : null;
  const docs = d ? [d] : [];
  if (moving && d?.pairedWithDocumentId) {
    const partner = await pendingDocument(manager, uid, owner, source, d.pairedWithDocumentId, null, true);
    if (d.documentType !== Type.INVOICE_RECEIPT_PAIR || partner.pairedWithDocumentId !== d.id ||
        partner.documentType !== Type.INVOICE) stale();
    docs.push(partner);
  }
  if (moving && d?.documentType === Type.INVOICE_RECEIPT_PAIR && docs.length !== 2) stale();
  if (moving && s) {
    const where = { userId: owner, businessNumber: source, matchedTransactionId: s.id,
      status: Status.ATTACHED, deletedAt: IsNull() };
    const linked = await manager.find(Doc, { where, select: { id: true }, order: { id: 'ASC' } });
    for (const { id } of linked) {
      const doc = await manager.findOne(Doc, { where: { ...where, id }, lock });
      if (!doc) stale();
      docs.push(doc);
    }
  }
  if (moving && docs.length && !transfer) stale();
  const options = income ? await catalog.getMergedIncomeCatalog(context) : await catalog.getMergedExpenseCatalog(context);
  const sub = options.find((x) => x.id === body.subId);
  if (!sub || sub.systemKey || (!income && !sub.isPrivate && !usableSub(sub) && !specialScope(sub))) throw new BadRequestException();
  if (body.privateOverride !== undefined && typeof body.privateOverride !== 'boolean')
    throw new BadRequestException();
  const privateOverride = body.privateOverride === true && !sub.isPrivate;
  if (!income && moving && (privateOverride || sub.isPrivate)) throw new BadRequestException();
  if (!income && specialScope(sub) && (privateOverride || moving || body.tax != null || body.vat != null))
    throw new BadRequestException();
  const custom = body.tax != null || body.vat != null;
  if (
    custom &&
    (sub.isPrivate || privateOverride || !validRuleRate(body.tax) || (showVat ? !validRuleRate(body.vat) : body.vat != null))
  )
    throw new BadRequestException();
  const fields = transactionClassification(await catalog.resolveSubCategory(sub.id, context), privateOverride);
  await processing.classifyForHome(
    manager,
    uid,
    { ...fields, privateOverride, businessNumber: bn, externalTransactionId: row.id,
      ...(income ? { selectionType: CategoryType.INCOME, confirmOverride: true } : {}) },
    body.applyToMerchant ? protectHistory(manager, uid, owner, source, row, moving) : undefined,
    source,
  );
  const saved = await manager.findOne(Slim, { where: { userId: uid, externalTransactionId: row.id }, lock });
  if (
    !saved ||
    saved.businessNumber !== bn ||
    saved.subCategoryId !== sub.id ||
    (saved.privateOverride === true) !== privateOverride ||
    saved.confirmed ||
    saved.isLocked
  )
    stale();
  if (moving) {
    if (docs.length) await transfer.move(manager, uid, owner, source, bn, docs);
    for (const [kind, id] of [['transaction', saved.id], ...docs.map(doc => ['document', doc.id])]) {
      await manager.query('DELETE FROM home_beta_item_override WHERE owner_uid=? AND business_number=? AND item_type=? AND item_id=?',
        [uid, source, kind, id]);
    }
  }
  for (const document of docs)
    await manager.update(
      Doc,
      { userId: owner, businessNumber: source, id: document.id },
      {
        ...(moving ? {businessNumber: bn, vatReportingDate: saved.vatReportingDate} : {}),
        category: fields.category,
        subCategory: fields.subCategory,
        subCategoryId: sub.id,
        vatPercent: String(fields.vatPercent),
        taxPercent: String(fields.taxPercent),
        isEquipment: fields.isEquipment,
      },
    );
  for (const [kind, id] of [
    ['transaction', saved.id],
    ['document', d?.id],
  ] as const) {
    if (!id) continue;
    const keys = [uid, bn, kind, id];
    if (custom || (kind === 'document' && !body.applyToMerchant))
      await manager.query(
        'INSERT INTO home_beta_item_override (owner_uid,business_number,item_type,item_id,category_name,sub_name,vat_percent,tax_percent) ' +
          'VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE category_name=VALUES(category_name),sub_name=VALUES(sub_name),' +
          'vat_percent=VALUES(vat_percent),tax_percent=VALUES(tax_percent)',
        [
          ...keys,
          fields.category,
          fields.subCategory,
          showVat && custom ? body.vat : null,
          custom ? body.tax : null,
        ],
      );
    else
      await manager.query(
        'DELETE FROM home_beta_item_override WHERE owner_uid=? AND business_number=? AND item_type=? AND item_id=?',
        keys,
      );
  }
  return { ok: true };
}
