import { calculateDepreciationSchedule, dateOnly } from '../depreciation/depreciation-calculation';
import type { Documents } from '../documents/documents.entity';
import { ExtractedDocument, ExtractedDocStatus as Status, ExtractedDocumentType as Kind } from '../documents/extracted-document.entity';
import { DocumentKind, DocumentStatusType, DocumentType, ExpenseApprovalStatus, ExpenseReportScope } from '../enum';
import type { Expense } from '../expenses/expenses.entity';
import { roundMoney, validateVatBreakdown } from '../expenses/vat-breakdown';
import type { SlimTransaction } from '../transactions/slim-transaction.entity';
import type { SubCategory } from '../bookkeeping/sub-category.entity';
import { usableSub } from './home-beta.calculation';
import { ItemOverride, matchingItem } from './home-beta.overrides';

export interface EstimatePeriod {
  pnl: boolean;
  from: string;
  to: string;
  labels: string[];
  exempt: boolean;
}

export interface EstimateLine {
  date: string;
  name: string;
  number: string;
  category: string;
  kind: 'income' | 'expense' | 'equipment' | 'excluded';
  amount: number;
  vat: number;
  deductible: number;
  reason?: string;
  section?: string;
}

const inRange = (date: string, period: EstimatePeriod) => date >= period.from && date <= period.to;
const numeric = (n: unknown) => n != null && String(n).trim() !== '' && Number.isFinite(Number(n));
const rate = (n: unknown) => numeric(n) && Number(n) >= 0 && Number(n) <= 100;
const signed = (n: unknown, credit: boolean) => credit ? -Math.abs(Number(n)) : Number(n);

export function incomeLines(docs: Documents[], period: EstimatePeriod): EstimateLine[] {
  const seen = new Set<string>();
  const lines: EstimateLine[] = [];
  for (const doc of docs) {
    if (doc.isCancelled || ![DocumentStatusType.OPEN, DocumentStatusType.CLOSE].includes(doc.docStatus)) continue;
    const credit = doc.docType === DocumentType.CREDIT_INVOICE;
    const receipt = doc.docType === DocumentType.RECEIPT;
    // Licensed receipts settle receivables already counted at invoice time.
    if (!credit && !(receipt && period.exempt) && doc.docType !== DocumentType.TAX_INVOICE &&
        doc.docType !== DocumentType.TAX_INVOICE_RECEIPT) continue;
    if (!doc.docDate) continue;
    const date = dateOnly(doc.docDate);
    if (!inRange(date, period)) continue;
    const key = JSON.stringify([doc.docType, doc.branchCode, doc.docNumber || doc.id]);
    if (seen.has(key) || !numeric(doc.sumAftDisBefVAT) || !numeric(doc.vatSum)) continue;
    seen.add(key);
    lines.push({ kind: 'income', date, name: doc.recipientName, number: doc.docNumber,
      category: credit ? 'זיכוי' : 'הכנסה', amount: signed(doc.sumAftDisBefVAT, credit),
      vat: signed(doc.vatSum, credit), deductible: 0 });
  }
  return lines;
}

export function estimateTotals(lines: EstimateLine[]) {
  const sum = (kind: EstimateLine['kind'], field: 'amount' | 'vat' | 'deductible') =>
    lines.reduce((cents, line) => cents + (line.kind === kind ? Math.round(line[field] * 100) : 0), 0) / 100;
  const income = sum('income', 'amount');
  const output = sum('income', 'vat');
  const current = sum('expense', 'vat');
  const equipment = sum('equipment', 'vat');
  const expenses = sum('expense', 'deductible');
  const depreciation = sum('equipment', 'deductible');
  return { income, output, current, equipment, expenses, depreciation,
    vat: roundMoney(output - current - equipment), profit: roundMoney(income - expenses - depreciation) };
}

export type Evidence = ExtractedDocument & { expense?: Expense; payment?: SlimTransaction };

// A file can contain several documents. A bank payment is never a document identity.
function identities(doc: Evidence, posted?: Expense): string[] {
  const ids = ['document:' + doc.id];
  const type = doc.documentType === Kind.INVOICE_RECEIPT_PAIR ? Kind.RECEIPT : doc.documentType;
  if (posted) ids.push('expense:' + posted.id);
  for (const file of [doc.driveFileId, doc.driveFileMd5]) {
    if (file) ids.push(JSON.stringify(['file', file, doc.subIndex ?? 0, type]));
  }
  if (doc.supplierId?.trim() && doc.invoiceNumber?.trim()) {
    ids.push(JSON.stringify(['invoice', doc.supplierId.trim(), doc.invoiceNumber.trim(),
      doc.date?.slice(0, 4), type]));
  }
  return ids;
}

// One import may identify a second by file and a third by invoice. Resolve
// the whole component before emitting amounts, regardless of encounter order.
function duplicateGroups(docs: Evidence[], byId: Map<number, Evidence>) {
  const parents = new Map<number, number>();
  const first = new Map<string, number>();
  function root(id: number) {
    while (parents.has(id)) {
      const parent = parents.get(id);
      if (parents.has(parent)) parents.set(id, parents.get(parent));
      id = parent;
    }
    return id;
  }
  for (const d of docs) {
    if (d.deletedAt || d.documentKind !== DocumentKind.EXPENSE_INVOICE ||
        ![Status.PENDING_REVIEW, Status.APPROVED, Status.ATTACHED].includes(d.status)) continue;
    const keys = identities(d, d.expense);
    const pair = byId.get(d.pairedWithDocumentId);
    if (d.documentType === Kind.INVOICE_RECEIPT_PAIR && pair && !pair.deletedAt &&
        pair.pairedWithDocumentId === d.id && pair.documentType === Kind.INVOICE &&
        (d.expense || (pair.status === Status.PAIRED && pair.currency === d.currency &&
          Number(pair.amount) === Number(d.amount)))) keys.push(...identities(pair));
    for (const key of keys) {
      const other = first.get(key);
      if (other == null) first.set(key, d.id);
      else {
        const a = root(d.id);
        const b = root(other);
        if (a !== b) parents.set(a, b);
      }
    }
  }
  return root;
}

function activePayment(d: Evidence) {
  // rejectTx detaches only the payment. rejectMatched independently rejects the document.
  return d.payment?.isRejected ? undefined : d.payment;
}

function pendingAmounts(doc: Evidence, partner: Evidence, sub: SubCategory,
  items: Map<string, ItemOverride>, exempt: boolean) {
  if (!usableSub(sub)) return;
  const tx = activePayment(doc);
  const override = (tx && matchingItem(items, 'transaction', tx.id, sub.category.name, sub.name))
    || matchingItem(items, 'document', doc.id, sub.category.name, sub.name);
  const vatRate = exempt ? 0 : Number(override?.vat ?? sub.account.vatPercent);
  const taxRate = Number(override?.tax ?? sub.account.taxPercent);
  const credit = doc.documentType === Kind.CREDIT_INVOICE;
  const receipt = doc.documentType === Kind.RECEIPT;
  if (!rate(vatRate) || !rate(taxRate) || !numeric(doc.amount) ||
      (!credit && Number(doc.amount) <= 0) || !Number(doc.amount)) return;
  const fx = doc.currency === 'ILS' ? 1 : Number(doc.fxRateToIls);
  if (!Number.isFinite(fx) || fx <= 0) return;
  const breakdown = doc.vat == null && partner ? partner : doc;
  if (!receipt && vatRate && !numeric(breakdown.vat) && ![Kind.LICENSE_FEE, Kind.INSURANCE_POLICY].includes(doc.documentType)) return;
  validateVatBreakdown(Number(doc.amount), {
    documentVatAmount: receipt || breakdown.vat == null ? null : Number(breakdown.vat),
    vatTaxableBase: receipt || breakdown.vatTaxableBase == null ? null : Number(breakdown.vatTaxableBase),
    vatExemptAmount: receipt || breakdown.vatExemptAmount == null ? null : Number(breakdown.vatExemptAmount),
  });
  const amount = signed(roundMoney(Number(doc.amount) * fx), credit);
  const vat = receipt ? 0 : signed(roundMoney(roundMoney(Number(breakdown.vat ?? 0) * fx) * vatRate / 100), credit);
  return { amount, vat, deductible: doc.documentType === Kind.INVOICE ? 0 : roundMoney((amount - vat) * taxRate / 100),
    taxRate, equipment: sub.account.isEquipment, reduction: sub.account.reductionPercent };
}

export function expenseLines(docs: Evidence[], period: EstimatePeriod, catalog: SubCategory[],
  items: Map<string, ItemOverride>): EstimateLine[] {
  const lines: EstimateLine[] = [];
  const seen = new Set<number>();
  const byId = new Map(docs.map(d => [d.id, d]));
  const group = duplicateGroups(docs, byId);
  const subs = new Map(catalog.map(s => [s.id, s]));
  const byName = new Map(catalog.map(s => [JSON.stringify([s.category.name, s.name]), s]));
  const year = Number(period.to.slice(0, 4));
  // Prefer frozen expense data over OCR or a second import of the same evidence.
  for (const d of [...docs].sort((a,b) => Number(!!b.expense) - Number(!!a.expense) ||
      Number(b.documentType === Kind.INVOICE_RECEIPT_PAIR) - Number(a.documentType === Kind.INVOICE_RECEIPT_PAIR) || a.id - b.id)) {
    if (d.deletedAt || d.status === Status.PAIRED || (d.pairedWithDocumentId && d.documentType === Kind.INVOICE)) continue;
    const e = d.expense;
    const tx = activePayment(d);
    const source = tx?.subCategoryId || tx?.subCategory ? tx : d;
    const sub = byName.get(JSON.stringify([source.category, source.subCategory])) ?? subs.get(source.subCategoryId);
    const date = e?.date ? dateOnly(e.date) : d.date;
    if (!date || !Number.isFinite(Date.parse(date))) continue;
    const label = e?.vatReportingDate ?? d.vatReportingDate;
    const current = !period.pnl && label ? period.labels.includes(label) : inRange(date, period);
    const equipment = e ? e.isEquipmentSnapshot : sub?.account?.isEquipment;
    if (period.pnl && !current && !(equipment && date < period.from)) continue;
    const line: EstimateLine = { kind: 'excluded', name: e?.supplier || d.supplier || d.driveFileName,
      date, number: d.invoiceNumber || '', category: e?.subCategory || sub?.name || d.subCategory || '',
      vat: 0, amount: 0, deductible: 0 };
    const reject = (reason: string) => { if (current) lines.push({ ...line, reason }); };
    if (![Status.PENDING_REVIEW, Status.APPROVED, Status.NOT_AN_EXPENSE, Status.ATTACHED].includes(d.status)) {
      reject('מסמך לא פעיל'); continue;
    }
    if (d.documentKind === DocumentKind.ANNUAL_DOCUMENT || e?.reportScope === ExpenseReportScope.ANNUAL ||
        (!e && sub?.account?.reportScope === ExpenseReportScope.ANNUAL)) {
      reject('מיועד לדוח שנתי בלבד');
      continue;
    }
    if (d.documentKind !== DocumentKind.EXPENSE_INVOICE || d.status === Status.NOT_AN_EXPENSE ||
        !e && ![Kind.INVOICE, Kind.RECEIPT, Kind.TAX_INVOICE_RECEIPT, Kind.CREDIT_INVOICE,
          Kind.INVOICE_RECEIPT_PAIR, Kind.LICENSE_FEE, Kind.INSURANCE_POLICY].includes(d.documentType)) {
      reject('סוג מסמך לא מתאים'); continue;
    }
    if (!e && (tx?.privateOverride || sub?.isPrivate)) {
      reject('הוצאה פרטית'); continue;
    }
    if (e ? e.approvalStatus !== ExpenseApprovalStatus.APPROVED || e.reportScope !== ExpenseReportScope.PNL :
      d.confirmedExpenseId || d.status === Status.APPROVED ||
      tx?.reviewDisposition || (tx?.reportScope && tx.reportScope !== ExpenseReportScope.PNL)) {
      reject('סיווג לא מתאים לדוח'); continue;
    }
    const pair = d.documentType === Kind.INVOICE_RECEIPT_PAIR ? byId.get(d.pairedWithDocumentId) : undefined;
    if (!e && d.documentType === Kind.INVOICE_RECEIPT_PAIR && (!pair || pair.deletedAt ||
        pair.status !== Status.PAIRED || pair.pairedWithDocumentId !== d.id ||
        pair.currency !== d.currency || Number(pair.amount) !== Number(d.amount))) {
      reject('קישור חשבונית וקבלה חסר'); continue;
    }
    if (seen.has(group(d.id))) { reject('עותק נוסף'); continue; }
    try {
      const values = e ? { amount: e.sum, vat: e.totalVatPayable, deductible: e.totalTaxPayable,
        taxRate: e.taxPercentSnapshot, equipment: e.isEquipmentSnapshot, reduction: e.reductionPercentSnapshot } :
        pendingAmounts(d, pair, sub, items, period.exempt);
      if (!values || ![values.amount, values.vat, values.deductible].every(numeric)) {
        reject(!sub && !e ? 'ממתין לסיווג' : 'נתונים חסרים'); continue;
      }
      const amount = Number(values.amount);
      let deductible = Number(values.deductible);
      if (values.equipment) {
        deductible = 0;
        if (period.pnl) {
          if (!rate(values.taxRate) || !rate(values.reduction) || !Number(values.reduction)) { reject('חסר שיעור פחת'); continue; }
          const schedule = calculateDepreciationSchedule({
            sum: amount, date: new Date(date), activationDate: e?.activationDate ?? null,
            reductionPercentSnapshot: Number(values.reduction),
          }, year);
          deductible = roundMoney(schedule.filter(row => inRange(row.taxYear + '-12-31', period))
            .reduce((sum, row) => sum + roundMoney(row.amount * Number(values.taxRate) / 100), 0));
          if (!current && !deductible) continue;
        }
      }
      // A valid frozen copy owns the VAT period even outside this window.
      // Invalid copies have already fallen through to the next candidate.
      seen.add(group(d.id));
      if (!period.pnl && !current) continue;
      lines.push({ ...line, section: e?.sectionNameSnapshot ?? sub?.account?.section?.name, kind: values.equipment ? 'equipment' : 'expense', amount: current ? amount : 0,
        vat: current && !period.exempt ? Number(values.vat) : 0, deductible });
    } catch (error) {
      if (error?.name !== 'BadRequestException') throw error;
      reject('נתוני המסמך אינם תקינים');
    }
  }
  return lines;
}
