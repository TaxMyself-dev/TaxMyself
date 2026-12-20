import { createHash } from 'node:crypto';
import { ApprovalStatus, DocumentKind, ExpenseApprovalStatus, RecognitionType, VAT_RATES } from '../enum';
import { Expense } from '../expenses/expenses.entity';
import { roundMoney, validateVatBreakdown } from '../expenses/vat-breakdown';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import type { HomePayment, summarizeHome } from './home-beta.model';

type Document = ExtractedDocument & { expense?: Expense };
type Row = ReturnType<typeof summarizeHome>['rows'][number];
type Rates = { vat: number | null; tax: number };
type Amounts = { vat: number | null; tax: number | null };
export type EstimateRule = Rates & { target: string };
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
  rules: EstimateRule[],
) {
  const byId = new Map(docs.map(d => [d.id, d]));
  const assigned = new Map(rules.map(r => [r.target, { vat: r.vat == null ? null : Number(r.vat), tax: Number(r.tax) }]));
  const posted = new Set<number>();
  const groups = new Map<string, Line[]>();
  const rate = VAT_RATES[Number(period.slice(0, 4))];
  for (const [index, row] of rows.entries()) {
    if (row.kind !== 'business') continue;
    const payment = payments[index];
    const doc = byId.get(row.documentId);
    const name = row.category;
    const target = key('transaction', name, row.id);
    const groupTarget = key('category', name);
    const gross = valid(row.ils) ? Math.abs(row.ils) : null;
    const line: Line = {
      id: row.id, target, gross, editable: false, custom: false,
      rates: null, source: 'unavailable', amounts: { vat: null, tax: null },
    };
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(line);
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
    const sub = payment.sub;
    const card = sub?.account;
    if (!card || sub.isPrivate || sub.approvalStatus !== ApprovalStatus.APPROVED ||
        card.recognitionType !== RecognitionType.RECOGNIZED || !percent(card.taxPercent) ||
        (showVat && !percent(card.vatPercent))) continue;
    // A broken/out-of-period link is never counted as a missing invoice.
    if (!doc && (payment.slim?.matchedDocumentId || !row.editable || gross == null || gross <= 0)) continue;
    line.editable = row.editable;
    line.custom = line.editable && assigned.has(target);
    const rule = line.editable ? assigned.get(target) ?? assigned.get(groupTarget) : null;
    const vat = showVat ? rule?.vat ?? Number(card.vatPercent) : null;
    const tax = rule?.tax ?? Number(card.taxPercent);
    line.rates = { vat, tax };
    const base = doc ? documentedBase(doc, showVat)
      : !showVat || rate != null ? { amount: gross, vat: vat ? roundMoney(gross * rate / (1 + rate)) : 0 } : null;
    if (!base) {
      line.editable = false;
      continue;
    }
    const deductible = vat ? roundMoney(base.vat * vat / 100) : 0;
    line.amounts = { vat: showVat ? deductible : null, tax: roundMoney((base.amount - deductible) * tax / 100) };
    line.source = doc ? 'document' : 'estimate';
  }

  const categories = Array.from(groups, ([name, lines]) => {
    const target = key('category', name);
    const gross = lines.every(l => l.gross != null)
      ? lines.reduce((total, l) => total + Math.round(l.gross * 100), 0) / 100 : null;
    return {
      target, name, gross, lines, amounts: totals(lines), rule: assigned.get(target) ?? null,
      editable: lines.some(l => l.editable),
    };
  });
  const all = categories.flatMap(c => c.lines);
  const estimated = all.filter(l => l.source === 'estimate');
  return {
    showVat, categories, amounts: totals(all), documented: totals(all.filter(l => l.source === 'document')),
    estimated: totals(estimated), estimateCount: estimated.length,
    excluded: all.filter(l => l.amounts.tax == null || (showVat && l.amounts.vat == null)).length,
  };
}
