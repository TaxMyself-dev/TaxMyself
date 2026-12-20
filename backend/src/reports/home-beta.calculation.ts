import { createHash } from 'node:crypto';
import { ApprovalStatus, DocumentKind, ExpenseApprovalStatus, RecognitionType, VAT_RATES } from '../enum';
import { ItemOverride, matchingItem } from './home-beta.overrides';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { ExpenseReportScope } from '../enum';
import { Expense } from '../expenses/expenses.entity';
import { roundMoney, validateVatBreakdown } from '../expenses/vat-breakdown';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import type { HomePayment, summarizeHome } from './home-beta.model';

type Document = ExtractedDocument & { expense?: Expense };
type Row = ReturnType<typeof summarizeHome>['rows'][number];
type Rates = { vat: number | null; tax: number };
type Amounts = { vat: number | null; tax: number | null };
export const usableSub = (s: SubCategory) => !!s?.account && !s.isPrivate && !s.systemKey &&
  s.approvalStatus === ApprovalStatus.APPROVED && s.account.isActive &&
  s.account.type === 'expense' && s.account.reportScope === ExpenseReportScope.PNL &&
  s.account.recognitionType === RecognitionType.RECOGNIZED && !!s.account.sectionId &&
  s.account.taxPercent != null && s.account.vatPercent != null;
const pair = (category: string, sub: string) => JSON.stringify([category, sub]);
type Line = {
  id: string;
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

function totals(lines: Line[]): Amounts {
  function sum(field: keyof Amounts) {
    const known = lines.filter(l => l.amounts[field] != null);
    return known.length ? known.reduce((n, l) => n + Math.round(l.amounts[field] * 100), 0) / 100 : null;
  }
  return { vat: sum('vat'), tax: sum('tax') };
}

function documentedBase(doc: Document, needsVat: boolean) {
  if (doc.currency !== 'ILS' || doc.documentType === ExtractedDocumentType.INVOICE_RECEIPT_PAIR ||
      !valid(doc.amount) || Number(doc.amount) <= 0 || (needsVat && !valid(doc.vat))) return null;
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
  const rate = VAT_RATES[Number(period.slice(0, 4))];
  for (const [index, row] of rows.entries()) {
    if (row.kind !== 'business') continue;
    const payment = payments[index];
    const doc = byId.get(row.documentId);
    const parent = row.category;
    const name = row.subCategory || payment.sub?.name || '';
    const groupTarget = key('subcategory', parent, name);
    const target = key('transaction', parent, name, row.id);
    const current = byName.get(pair(parent, name)) ?? (!catalog.length ? payment.sub : undefined);
    const gross = valid(row.ils) ? Math.abs(row.ils) : null;
    const line: Line = {
      id: row.id, target, gross, editable: false, custom: false,
      rates: null, source: 'unavailable', amounts: { vat: null, tax: null },
    };
    if (!groups.has(groupTarget)) groups.set(groupTarget, {
      name: name || parent, parent, subId: current?.id ?? null, lines: [],
    });
    groups.get(groupTarget).lines.push(line);
    if (doc && doc.documentKind !== DocumentKind.EXPENSE_INVOICE) continue;
    if (doc?.status === ExtractedDocStatus.APPROVED) {
      const e = doc.expense;
      if (!e || e.approvalStatus !== ExpenseApprovalStatus.APPROVED || posted.has(e.id)) continue;
      posted.add(e.id);
      line.amounts = {
        vat: showVat && valid(e.documentVatAmount) && valid(e.totalVatPayable) ? Number(e.totalVatPayable) : null,
        tax: valid(e.totalTaxPayable) ? Number(e.totalTaxPayable) : null,
      };
      if (percent(e.taxPercentSnapshot) && (!showVat || percent(e.vatPercentSnapshot))) {
        line.rates = { vat: showVat ? Number(e.vatPercentSnapshot) : null, tax: Number(e.taxPercentSnapshot) };
      }
      if (line.amounts.vat != null || line.amounts.tax != null) line.source = 'document';
      continue;
    }
    if (doc?.confirmedExpenseId || !row.editable) continue;
    const sub = current;
    const card = sub?.account;
    if (!card || sub.isPrivate || sub.approvalStatus !== ApprovalStatus.APPROVED ||
        card.recognitionType !== RecognitionType.RECOGNIZED || !percent(card.taxPercent) ||
        (showVat && !percent(card.vatPercent))) continue;
    // A broken/out-of-period link is never counted as a missing invoice.
    if (!doc && payment.slim?.matchedDocumentId) continue;
    line.editable = !!row.transactionId && choices.some(c => c.id === current.id);
    const rule = matchingItem(items, 'transaction', row.transactionId, parent, name)
      ?? (doc ? matchingItem(items, 'document', doc.id, parent, name) : null);
    line.custom = rule?.tax != null;
    const vat = showVat ? rule?.vat ?? Number(card.vatPercent) : null;
    const tax = rule?.tax ?? Number(card.taxPercent);
    line.rates = { vat, tax };
    if (!doc && (gross == null || gross <= 0)) continue;
    const base = doc ? documentedBase(doc, showVat)
      : !showVat || rate != null ? { amount: gross, vat: vat ? roundMoney(gross * rate / (1 + rate)) : 0 } : null;
    if (!base) continue;
    const deductible = vat ? roundMoney(base.vat * vat / 100) : 0;
    line.amounts = { vat: showVat ? deductible : null, tax: roundMoney((base.amount - deductible) * tax / 100) };
    line.source = doc ? 'document' : 'estimate';
  }

  const categories = Array.from(groups, ([target, { name, parent, subId, lines }]) => {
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
  const estimated = all.filter(l => l.source === 'estimate');
  return {
    showVat, categories, choices, standalone, amounts: totals(all), documented: totals(all.filter(l => l.source === 'document')),
    estimated: totals(estimated), estimateCount: estimated.length,
    excluded: all.filter(l => l.amounts.tax == null || (showVat && l.amounts.vat == null)).length,
  };
}
