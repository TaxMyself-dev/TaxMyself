import { ConflictException } from '@nestjs/common';
import type { DemoRecord } from './connection.service';
import type { WaitingDocument, WaitingPayment } from './registration.fixture';
import scenarios = require('./webinar.json');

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
  const [y, m] = month.split('-').map(Number);
  // All source dates fall on days 1–28, including in February.
  const shift = (date: string) =>
    new Date(
      Date.UTC(y, m - 4 + Number(date.slice(5, 7)) - 9, Number(date.slice(8))),
    )
      .toISOString()
      .slice(0, 10);
  const payments: WaitingPayment[] = sample.transactions.map((t) => ({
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
        amount: d.amount,
        currency: 'ILS' as const,
        description: d.supplier + ' — ' + d.type + ' להדגמה בלבד',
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
