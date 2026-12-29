import { createHash } from 'node:crypto';
import { ApprovalStatus, DocumentKind, ExpenseApprovalStatus, RecognitionType } from '../enum';
import { ItemOverride, matchingItem } from './home-beta.overrides';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { ExpenseReportScope, VAT_RATES } from '../enum';
import { intakeStrength } from './matching.service';
import { Expense } from '../expenses/expenses.entity';
import { roundMoney, validateVatBreakdown } from '../expenses/vat-breakdown';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import { documentMatchesPayment, type HomePayment, type summarizeHome } from './home-beta.model';

type Document = ExtractedDocument & { expense?: Expense };
type Row = ReturnType<typeof summarizeHome>['rows'][number];
type Rates = { vat: number | null; tax: number };
type Amounts = { vat: number | null; tax: number | null };
// Non-P&L choices belong in the payment editor only, never in recognition rules.
export const specialScope = (s: SubCategory) =>
  !s.isPrivate && !s.systemKey && s.approvalStatus === ApprovalStatus.APPROVED && s.account?.isActive &&
  (s.account.reportScope === ExpenseReportScope.ANNUAL || s.account.reportScope === ExpenseReportScope.TECHNICAL)
    ? s.account.reportScope : undefined;

export const usableSub = (s: SubCategory) => !!s?.account && !s.isPrivate && !s.systemKey &&
  s.approvalStatus === ApprovalStatus.APPROVED && s.account.isActive &&
  s.account.type === 'expense' && s.account.reportScope === ExpenseReportScope.PNL &&
  s.account.recognitionType === RecognitionType.RECOGNIZED && !!s.account.sectionId &&
  s.account.taxPercent != null && s.account.vatPercent != null;
const pair = (category: string, sub: string) => JSON.stringify([category, sub]);
type Line = {
  id: string;
  documentId?: number;
  documentName?: string;
  date?: string;
  target: string;
  custom: boolean;
  editable: boolean;
  gross: number | null;
  source: 'document' | 'estimate' | 'unavailable';
  rates: Rates | null;
  amounts: Amounts;
};

const key = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const valid = (n: unknown) => n != null && Number.isFinite(Number(n));
const percent = (n: unknown) => valid(n) && Number(n) >= 0 && Number(n) <= 100;
export const validRuleRate = (n: unknown) =>
  typeof n === 'number' && percent(n) && roundMoney(n) === n;

function totals(lines: Pick<Line, 'amounts'>[]): Amounts {
  function sum(field: keyof Amounts) {
    const known = lines.filter(l => l.amounts[field] != null);
    return known.length ? known.reduce((n, l) => n + Math.round(l.amounts[field] * 100), 0) / 100 : null;
  }
  return { vat: sum('vat'), tax: sum('tax') };
}

function documentedBase(doc: Document, needsVat: boolean) {
  if (doc.currency !== 'ILS' ||
      !valid(doc.amount) || Number(doc.amount) <= 0 || (needsVat && doc.documentType !== ExtractedDocumentType.RECEIPT && !valid(doc.vat))) return null;
  if (doc.documentType === ExtractedDocumentType.RECEIPT) return { amount: Number(doc.amount), vat: 0 };
  try {
    validateVatBreakdown(Number(doc.amount), {
      documentVatAmount: doc.vat == null ? null : Number(doc.vat),
      vatTaxableBase: doc.vatTaxableBase == null ? null : Number(doc.vatTaxableBase),
      vatExemptAmount: doc.vatExemptAmount == null ? null : Number(doc.vatExemptAmount),
    });
  } catch {
    return null;
  }
  return { amount: Number(doc.amount), vat: Number(doc.vat ?? 0) };
}

// An unclassified document can be projected once if every possible link
// produces the same result. Never choose a payment or write a classification.
function pendingAmounts(doc: Document, options: Row[], showVat: boolean,
  resolve: (row: Row) => SubCategory, items: Map<string, ItemOverride>): Amounts | null {
  const receipt = doc.documentType === ExtractedDocumentType.RECEIPT;
  const invoice = doc.documentType === ExtractedDocumentType.INVOICE;
  if (doc.category || doc.subCategory || doc.subCategoryId || doc.pairedWithDocumentId ||
      (!receipt && !invoice && doc.documentType !== ExtractedDocumentType.TAX_INVOICE_RECEIPT)) return null;
  const base = documentedBase(doc, showVat);
  if (!base) return null;
  let agreed: Amounts | null = null;
  for (const row of options) {
    if (!row.editable || !row.transactionId || row.currency !== 'ILS' ||
        Math.round(-row.ils * 100) !== Math.round(base.amount * 100)) return null;
    const sub = resolve(row);
    if (!usableSub(sub)) return null;
    const rule = matchingItem(items, 'transaction', row.transactionId, row.category, row.subCategory);
    const vat = showVat && !receipt ? rule?.vat ?? row.vatPercent ?? sub.account.vatPercent : 0;
    const tax = rule?.tax ?? row.taxPercent ?? sub.account.taxPercent;
    if (!percent(vat) || !percent(tax)) return null;
    const deductible = roundMoney(base.vat * Number(vat) / 100);
    const amounts = { vat: showVat ? deductible : null,
      tax: invoice ? 0 : roundMoney((base.amount - deductible) * Number(tax) / 100) };
    if (agreed && (agreed.vat !== amounts.vat || agreed.tax !== amounts.tax)) return null;
    agreed = amounts;
  }
  return agreed;
}

// Home-only projections. Never mutate catalog defaults, transactions, approvals or journals.
export function calculateHome(
  payments: HomePayment[], rows: Row[], docs: Document[], period: string, showVat: boolean,
  items: Map<string, ItemOverride> = new Map(), catalog: SubCategory[] = [],
) {
  const byId = new Map(docs.map(d => [d.id, d]));
  const byName = new Map(catalog.map(s => [pair(s.category.name, s.name), s]));
  const choices = catalog.filter(usableSub).map(s => ({
    id: s.id, label: s.category.name + ' / ' + s.name,
    vat: showVat ? Number(s.account.vatPercent) : null, tax: Number(s.account.taxPercent),
  }));
  const standalone = docs.filter(d => !d.matchedTransactionId && !d.confirmedExpenseId &&
    d.status === ExtractedDocStatus.PENDING_REVIEW && d.documentKind === DocumentKind.EXPENSE_INVOICE
  ).map(d => {
    const sub = byName.get(pair(d.category, d.subCategory)) ?? catalog.find(s => s.id === d.subCategoryId);
    const rule = matchingItem(items, 'document', d.id, d.category, d.subCategory);
    const choice = choices.find(c => c.id === sub?.id);
    return {
      target: key('document', String(d.id), d.category, d.subCategory), documentId: d.id,
      name: d.supplier || d.driveFileName || 'מסמך', date: d.date,
      subId: choice?.id ?? null, label: choice?.label ?? 'טרם סווג',
      custom: rule?.tax != null,
      rates: { vat: showVat ? rule?.vat ?? choice?.vat ?? null : null, tax: rule?.tax ?? choice?.tax ?? null },
    };
  });
  const posted = new Set<number>();
  const groups = new Map<string, { name: string; parent: string; subId: number; lines: Line[] }>();
  // The bank list measures coverage. Only document evidence contributes to recognition.
  const byDocument = new Map(rows.filter(row => row.documentId != null).map(row => [row.documentId, row]));
  const paymentById = new Map(payments.map(p => [p.externalTransactionId, p]));
  const draftDocs = new Map(standalone.map(s => [s.documentId, s]));
  for (const doc of docs) {
    if (doc.documentKind !== DocumentKind.EXPENSE_INVOICE ||
        ![ExtractedDocStatus.PENDING_REVIEW, ExtractedDocStatus.APPROVED].includes(doc.status)) continue;
    if (doc.pairedWithDocumentId && doc.documentType !== ExtractedDocumentType.INVOICE_RECEIPT_PAIR) continue;
    const row = byDocument.get(doc.id);
    if (row ? row.kind !== 'business' : !!doc.matchedTransactionId) continue;
    const payment = row && paymentById.get(row.id);
    const current = row
      ? byName.get(pair(row.category, row.subCategory)) ?? (!catalog.length ? payment?.sub : undefined)
      : byName.get(pair(doc.category, doc.subCategory)) ?? catalog.find(s => s.id === doc.subCategoryId);
    const parent = current?.category.name || row?.category || doc.category || '';
    const name = current?.name || row?.subCategory || doc.subCategory || 'טרם סווג';
    const groupTarget = key('subcategory', parent, name);
    const target = row ? key('transaction', parent, name, row.id)
      : draftDocs.get(doc.id)?.target ?? key('document', String(doc.id), parent, name);
    const gross = doc.currency === 'ILS' && valid(doc.amount) ? Number(doc.amount) : null;
    const line: Line = {
      id: row?.id ?? 'doc-' + doc.id, documentId: doc.id, documentName: doc.supplier || doc.driveFileName || 'מסמך',
      date: doc.date, target, gross, editable: false, custom: false,
      rates: null, source: 'unavailable', amounts: { vat: null, tax: null },
    };
    if (!groups.has(groupTarget)) groups.set(groupTarget, { name, parent, subId: current?.id ?? null, lines: [] });
    groups.get(groupTarget).lines.push(line);
    if (doc.status === ExtractedDocStatus.APPROVED) {
      const e = doc.expense;
      if (!e || e.approvalStatus !== ExpenseApprovalStatus.APPROVED || posted.has(e.id)) continue;
      posted.add(e.id);
      line.amounts = {
        vat: showVat && valid(e.documentVatAmount) && valid(e.totalVatPayable) ? Number(e.totalVatPayable) : null,
        tax: valid(e.totalTaxPayable) ? Number(e.totalTaxPayable) : null,
      };
      if (percent(e.taxPercentSnapshot) && (!showVat || percent(e.vatPercentSnapshot)))
        line.rates = { vat: showVat ? Number(e.vatPercentSnapshot) : null, tax: Number(e.taxPercentSnapshot) };
      if (line.amounts.vat != null || line.amounts.tax != null) line.source = 'document';
      continue;
    }
    if (doc.confirmedExpenseId || (row && !row.editable)) continue;
    line.editable = row ? !!row.transactionId : !!draftDocs.get(doc.id);
    if (!usableSub(current)) continue;
    const rule = (row && matchingItem(items, 'transaction', row.transactionId, parent, name))
      || matchingItem(items, 'document', doc.id, parent, name);
    line.custom = rule?.tax != null;
    const vat = showVat ? rule?.vat ?? Number(current.account.vatPercent) : 0;
    const tax = rule?.tax ?? Number(current.account.taxPercent);
    line.rates = { vat: showVat ? vat : null, tax };
    const receipt = doc.documentType === ExtractedDocumentType.RECEIPT;
    const invoice = doc.documentType === ExtractedDocumentType.INVOICE;
    const combined = doc.documentType === ExtractedDocumentType.TAX_INVOICE_RECEIPT ||
      doc.documentType === ExtractedDocumentType.INVOICE_RECEIPT_PAIR;
    if (!receipt && !invoice && !combined) continue;
    if (doc.documentType === ExtractedDocumentType.INVOICE_RECEIPT_PAIR) {
      const partner = byId.get(doc.pairedWithDocumentId);
      if (!partner || partner.status !== ExtractedDocStatus.PAIRED || partner.pairedWithDocumentId !== doc.id ||
          partner.currency !== doc.currency || Number(partner.amount) !== Number(doc.amount)) continue;
    }
    const base = documentedBase(doc, showVat);
    if (!base) continue;
    const deductible = vat && !receipt ? roundMoney(base.vat * vat / 100) : 0;
    line.amounts = { vat: showVat ? deductible : null, tax: invoice ? 0 : roundMoney((base.amount - deductible) * tax / 100) };
    line.source = 'document';
  }

  // Keep the rule editor document-based. A possible link reserves every
  // competing payment until the owner resolves the ambiguity.
  const candidates = docs.filter(d => !d.matchedTransactionId &&
    d.documentKind === DocumentKind.EXPENSE_INVOICE &&
    (d.status === ExtractedDocStatus.PENDING_REVIEW || d.status === ExtractedDocStatus.APPROVED));
  const linked = new Set(docs.map(d => d.matchedTransactionId).filter(Boolean));
  const estimated: { id: string; amounts: Amounts }[] = [];
  const options = new Map<number, Row[]>();
  const competing = new Set<number>();
  const resolve = (row: Row) => byName.get(pair(row.category, row.subCategory)) ??
    (!catalog.length ? paymentById.get(row.id)?.sub : undefined);
  const seen = new Set<string>();
  for (const row of rows) {
    const year = period === 'intro' ? new Date(row.date).getUTCFullYear() : period.slice(0, 4);
    const rate = VAT_RATES[Number(year)];
    if (row.kind !== 'business' || row.evidence !== 'missing' || !valid(row.ils) ||
        row.ils >= 0 || seen.has(row.id) || (row.transactionId && linked.has(row.transactionId))) continue;
    const payment = paymentById.get(row.id);
    if (!payment || payment.slim?.matchedDocumentId) continue;
    seen.add(row.id);
    const matches = candidates.filter(d =>
      intakeStrength(d, payment) || (d.status === ExtractedDocStatus.PENDING_REVIEW &&
        !d.confirmedExpenseId && documentMatchesPayment(d, row)));
    if (matches.length) {
      for (const d of matches) {
        if (matches.length > 1) competing.add(d.id);
        if (!options.has(d.id)) options.set(d.id, []);
        options.get(d.id).push(row);
      }
      continue;
    }
    const sub = resolve(row);
    if (!usableSub(sub)) continue;
    const rule = matchingItem(items, 'transaction', row.transactionId, row.category, row.subCategory);
    const vat = showVat ? rule?.vat ?? row.vatPercent ?? sub.account.vatPercent : 0;
    const tax = rule?.tax ?? row.taxPercent ?? sub.account.taxPercent;
    if (!percent(vat) || !percent(tax) || (Number(vat) && rate == null)) continue;
    const gross = Math.abs(row.ils);
    const deductible = Number(vat) ? roundMoney(gross / (1 + rate) * rate * Number(vat) / 100) : 0;
    estimated.push({ id: row.id, amounts: {
      vat: showVat ? deductible : null,
      tax: roundMoney((gross - deductible) * Number(tax) / 100),
    } });
  }
  const estimateIds = estimated.map(e => e.id);
  const pending: Line[] = [];
  const categories = Array.from(groups, ([target, { name, parent, subId, lines }]) => {
    for (const line of lines) {
      const matches = options.get(line.documentId);
      if (!matches || competing.has(line.documentId) || !draftDocs.has(line.documentId) ||
          line.source !== 'unavailable' || !line.editable) continue;
      const amounts = pendingAmounts(byId.get(line.documentId), matches, showVat, resolve, items);
      if (!amounts) continue;
      line.amounts = amounts;
      line.source = 'estimate';
      pending.push(line);
      estimateIds.push(...matches.map(row => row.id));
      options.delete(line.documentId);
    }
    const choice = choices.find(c => c.id === subId);
    const gross = lines.every(l => l.gross != null)
      ? lines.reduce((total, l) => total + Math.round(l.gross * 100), 0) / 100 : null;
    return {
      target, name, parent, subId, gross, lines, amounts: totals(lines),
      rule: choice ? { vat: choice.vat, tax: choice.tax } : null,
      editable: !!choice && lines.some(l => l.editable),
    };
  });
  const all = categories.flatMap(c => c.lines);
  return {
    showVat, categories, choices, standalone, documentOnly: true, gross: all.every(l => l.gross != null) ? roundMoney(all.reduce((v,l)=>v+l.gross,0)) : null, amounts: totals([...all, ...estimated]), documented: totals(all.filter(l => l.source === 'document')),
    estimateIds, estimated: totals([...estimated, ...pending]), estimateCount: estimated.length + pending.length,
    excluded: all.filter(l => l.amounts.tax == null || (showVat && l.amounts.vat == null)).length,
  };
}
