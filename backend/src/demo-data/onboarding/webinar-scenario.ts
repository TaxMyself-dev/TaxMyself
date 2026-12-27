import { ConflictException } from '@nestjs/common';
import { VAT_RATES } from '../../enum';
import { roundMoney } from '../../expenses/vat-breakdown';
import type { DemoRecord } from './connection.service';
import type { OnboardingDemoKey } from './access';
import type { WaitingDocument, WaitingPayment } from './registration.fixture';
import scenarios = require('./webinar.json');

// These expenses deliberately have no mailbox receipt. Only an explicit
// completion in the dashboard may create one.
export function webinarMissingIds(key: OnboardingDemoKey) {
  return new Set(scenarios[key === 'exempt' ? 0 : 1].transactions
    .filter(t => t.kind === 'הוצאה עסקית' && t.amount < 0 && !t.document)
    .map(t => t.id));
}

export function completionDocuments(root: DemoRecord, payments: WaitingPayment[]) {
  const missing = webinarMissingIds(root.fixture_key);
  return payments.filter(p => missing.has(p.fixtureId)).map(p => {
    const fixtureId = 'UPLOAD-' + p.fixtureId;
    const amount = Math.abs(p.amount);
    return {
      fixtureId, paymentFixtureId: p.fixtureId, supplier: p.merchantName,
      documentDate: p.transactionDate, amount, currency: 'ILS' as const,
      description: p.merchantName + ' — חשבונית מס קבלה',
      contentIdentity: fixtureId + '-' + p.transactionDate,
      breakdown: root.fixture_key === 'licensed' ? webinarVat(amount, p.transactionDate, false) : null,
    };
  });
}

// Only for rendering an already imported file after the owner/file lookup.
// Never offer this retired receipt in the mailbox or matching candidates.
export function retiredReceipts(root: DemoRecord, payments: WaitingPayment[]): WaitingDocument[] {
  return completionDocuments(root, payments.filter(p => p.fixtureId === 'TA3-63'))
    .map(d => ({ ...d, fixtureId: 'TAD55', contentIdentity: 'TAD55-' + webinarMonth(root),
      description: d.supplier + ' — חשבונית וקבלה' }));
}

// Fixture amounts include VAT. The simulated bank fee has no VAT component.
function webinarVat(amount: number, date: string, fee: boolean) {
  const rate = fee ? 0 : VAT_RATES[Number(date.slice(0, 4))];
  if (rate == null) return null;
  const net = roundMoney(amount / (1 + rate));
  return {
    amountBeforeVat: net.toFixed(2),
    vat: roundMoney(amount - net).toFixed(2),
    vatTaxableBase: (fee ? 0 : net).toFixed(2),
    vatExemptAmount: (fee ? net : 0).toFixed(2),
  };
}

// Persist the month on the locked owner row so a refresh across midnight,
// another mailbox or a later source selection cannot change the run's dates.
export function webinarMonth(root: DemoRecord, now = new Date()) {
  const meta =
    typeof root.payload === 'string' ? JSON.parse(root.payload) : root.payload;
  if (meta?.webinarGeneration === root.generation && meta?.webinarMonth)
    return meta.webinarMonth as string;
  return now
    .toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' })
    .slice(0, 7);
}

export function webinar(root: DemoRecord, month = webinarMonth(root)) {
  const sample = scenarios[root.fixture_key === 'exempt' ? 0 : 1];
  // Keep the exact list and page offsets for existing or partly imported runs.
  const meta = typeof root.payload === 'string' ? JSON.parse(root.payload) : root.payload;
  const previous = meta?.webinarGeneration === root.generation && meta?.webinarMonth &&
    meta.webinarAmountVersion == null;
  const [y, m] = month.split('-').map(Number);
  // All source dates fall on days 1–28, including in February.
  const shift = (date: string) =>
    new Date(
      Date.UTC(y, m - 4 + Number(date.slice(5, 7)) - 9, Number(date.slice(8))),
    )
      .toISOString()
      .slice(0, 10);
  const payments: WaitingPayment[] = sample.transactions.filter(t => !previous || t.id !== 'TA3-63').map((t): WaitingPayment => ({
    fixtureId: t.id,
    businessNumberRef: root.business_number,
    paymentIdentifier: t.source,
    merchantName: t.merchant,
    amount: t.amount,
    transactionDate: shift(t.date),
    currency: 'ILS',
  }));
  const documents = sample.documents.map(
    (d) =>
      ({
        fixtureId: d.id,
        supplier: d.supplier,
        paymentFixtureId: d.target,
        documentDate: shift(d.date),
        breakdown: root.fixture_key === 'licensed'
          ? webinarVat(d.amount, shift(d.date), d.type === 'אישור חיוב עמלה')
          : null,
        amount: d.amount,
        currency: 'ILS' as const,
        description: d.supplier + ' — ' + d.type,
        contentIdentity: d.id + '-' + month,
        candidates: d.candidates,
        automatic: d.status === 'אוטומטי',
      } satisfies WaitingDocument & {
        supplier: string;
        candidates: string[];
        automatic: boolean;
      }),
  );
  return {
    payments,
    documents,
    from: shift('2026-09-01'),
    to: new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10),
  };
}

export function batch(total: number, previous = 0, limit = 15) {
  if (!Number.isInteger(previous) || previous < 0 || previous > total)
    throw new ConflictException('INVALID_WEBINAR_CURSOR');
  return {
    total,
    completed: Math.min(total, previous + limit),
    matched: 0,
    review: 0,
  };
}
