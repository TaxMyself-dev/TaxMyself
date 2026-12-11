import { ConflictException } from '@nestjs/common';
import { createHash } from 'crypto';
import { EntityManager, Raw } from 'typeorm';
import { BillingEvent } from '../entities/billing-event.entity';
import { Subscription } from '../entities/subscription.entity';
import { BillingEventType } from '../enums/billing.enums';

export const DEFERRED_PRORATION_POLICY = 'ADMIN_DEFERRED_PRORATION_V1';
export interface ProrationChange {
  sourcePlanId: number; sourcePlanName: string; targetPlanId: number; targetPlanName: string;
  periodStart: string; periodEnd: string; changedAt: string;
  sourceMonthlyNetAgorot: number; targetMonthlyNetAgorot: number;
  unusedSourceNetAgorot: number; remainingTargetNetAgorot: number; deltaNetAgorot: number;
}
export interface ProrationBase {
  amountBeforeVatAgorot: number; vatAmountAgorot: number; amountIncludingVatAgorot: number; vatRate: number;
}
export interface DeferredProrationQuote {
  ledgerVersion: string;
  balanceNetAgorot: number; appliedNetAgorot: number; carryNetAgorot: number;
  base: ProrationBase; total: ProrationBase; changes: ProrationChange[];
}

/** Round the two unused portions separately, so inverse changes at the same instant cancel exactly. */
export function prorationChange(input: Omit<ProrationChange, 'unusedSourceNetAgorot' | 'remainingTargetNetAgorot' | 'deltaNetAgorot'>): ProrationChange {
  const start = Date.parse(input.periodStart), end = Date.parse(input.periodEnd), at = Date.parse(input.changedAt);
  if (![start, end, at].every(Number.isFinite) || end <= start || at < start || at >= end ||
    ![input.sourceMonthlyNetAgorot, input.targetMonthlyNetAgorot].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new ConflictException('חסרים תנאי תקופה תקינים לחישוב יחסי');
  }
  const fraction = (end - at) / (end - start);
  const unusedSourceNetAgorot = Math.round(input.sourceMonthlyNetAgorot * fraction);
  const remainingTargetNetAgorot = Math.round(input.targetMonthlyNetAgorot * fraction);
  return { ...input, unusedSourceNetAgorot, remainingTargetNetAgorot,
    deltaNetAgorot: remainingTargetNetAgorot - unusedSourceNetAgorot };
}

export async function prorationEvents(manager: EntityManager, subscriptionId: number): Promise<BillingEvent[]> {
  return manager.find(BillingEvent, { where: { subscriptionId, eventType: BillingEventType.PLAN_CHANGE_REQUESTED,
    metadata: Raw(alias => `JSON_UNQUOTE(JSON_EXTRACT(${alias}, '$.policy')) = :deferredPolicy`,
      { deferredPolicy: DEFERRED_PRORATION_POLICY }) }, order: { id: 'ASC' } });
}

/** Operational ledger only. Allocations belong to immutable debts, not to individual charge attempts. */
export function deferredProrationQuote(events: BillingEvent[], base: ProrationBase): DeferredProrationQuote | undefined {
  const ledger = events.filter(e => e.metadata?.policy === DEFERRED_PRORATION_POLICY).sort((a, b) => a.id - b.id);
  let balance = 0;
  let changes: ProrationChange[] = [];
  for (const event of ledger) {
    const data = event.metadata!;
    if (data.command === 'CHANGE') { balance += data.change.deltaNetAgorot; changes.push(data.change); }
    else if (data.command === 'ALLOCATE') { balance -= data.quote.appliedNetAgorot; changes = []; }
  }
  if (!balance && !changes.length) return undefined;
  if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(base.amountBeforeVatAgorot) || base.amountBeforeVatAgorot < 0) {
    throw new ConflictException('Invalid deferred price balance');
  }
  const applied = Math.max(-base.amountBeforeVatAgorot, balance);
  const net = base.amountBeforeVatAgorot + applied;
  const vat = net === 0 ? 0 : applied === 0 ? base.vatAmountAgorot : Math.round(net * base.vatRate / 100);
  return { ledgerVersion: createHash('sha256').update(JSON.stringify(ledger.map(e => [e.id, e.metadata]))).digest('hex'),
    balanceNetAgorot: balance, appliedNetAgorot: applied, carryNetAgorot: balance - applied,
    base, total: { amountBeforeVatAgorot: net, vatAmountAgorot: vat, amountIncludingVatAgorot: net + vat, vatRate: base.vatRate }, changes };
}

/** Caller MUST hold the subscription write lock and create the debt/advance the free period in this transaction. */
export async function allocateDeferredProration(manager: EntityManager, sub: Subscription,
  quote: DeferredProrationQuote | undefined, planId: number, periodStart: string, obligationId: number | null): Promise<void> {
  const events = await prorationEvents(manager, sub.id);
  const pending = events.filter(e => e.metadata?.policy === DEFERRED_PRORATION_POLICY);
  if (!quote) {
    // A stale pre-change request must not silently omit a newly added adjustment.
    if (deferredProrationQuote(pending, { amountBeforeVatAgorot: 0, vatAmountAgorot: 0, amountIncludingVatAgorot: 0, vatRate: 0 })) {
      throw new ConflictException('תנאי החיוב השתנו. יש לחשב מחדש.');
    }
    return;
  }
  const actual = deferredProrationQuote(pending, quote.base);
  if (JSON.stringify(actual) !== JSON.stringify(quote) || sub.planId !== planId) {
    throw new ConflictException('תנאי החיוב השתנו. יש לחשב מחדש.');
  }
  await manager.save(BillingEvent, manager.create(BillingEvent, {
    firebaseId: sub.firebaseId, subscriptionId: sub.id, billingObligationId: obligationId,
    eventType: BillingEventType.PLAN_CHANGE_REQUESTED,
    metadata: { policy: DEFERRED_PRORATION_POLICY, command: 'ALLOCATE', planId, periodStart, quote },
  }));
}

export async function obligationProration(manager: EntityManager, obligationId: number): Promise<DeferredProrationQuote | undefined> {
  const event = await manager.findOne(BillingEvent, { where: { billingObligationId: obligationId,
    eventType: BillingEventType.PLAN_CHANGE_REQUESTED,
    metadata: Raw(alias => `JSON_UNQUOTE(JSON_EXTRACT(${alias}, '$.policy')) = :deferredPolicy AND JSON_UNQUOTE(JSON_EXTRACT(${alias}, '$.command')) = 'ALLOCATE'`,
      { deferredPolicy: DEFERRED_PRORATION_POLICY }) }, order: { id: 'DESC' } });
  return event?.metadata?.policy === DEFERRED_PRORATION_POLICY ? event.metadata.quote : undefined;
}
