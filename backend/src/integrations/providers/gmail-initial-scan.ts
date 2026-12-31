import { AsyncLocalStorage } from 'node:async_hooks';
import type { EmailMessage } from './email-provider';
import { EmailProviderError } from './email-provider.error';

// Upper bound for this local scheduler. This never requests extra provider
// capacity. Only set an override after verifying the mailbox project's quota.
export function gmailMinuteLimit(
  value = process.env.GMAIL_VERIFIED_USER_UNITS_PER_MINUTE,
) {
  if (!value || !/^[1-9][0-9]{3,4}$/.test(value)) return 6000;
  const limit = Number(value);
  return Number.isInteger(limit) && limit >= 6000 && limit <= 15000
    ? limit
    : 6000;
}

export class GmailReadBudget {
  private units: number;
  private updated = Date.now();
  private limit: number;
  private learnedCeiling?: number;

  get minuteTarget() {
    return this.limit;
  }

  // Explicit opt-in for the offline experiment. Never infer a higher quota
  // from the absence of throttling in the normal onboarding path.
  static forInitialScan() {
    return new GmailReadBudget();
  }
  // Recover small scheduling gaps. The exact rolling limit below remains
  // authoritative even at the faster refill pace.
  private readonly maxRefillRate: number;
  private rate: number;
  private spent = 0;
  private windowMs = 60000;

  // Leave a small dispatch margin between asynchronous admission and use
  // of a full batch. The allowed unit count itself never increases.
  reserveDispatchMargin() { this.windowMs = 60100; }
  private readonly history: { at: number; cost: number }[] = [];
  private recoveryAt = 0;
  private blockedUntil = 0;
  private completeReads = 0;

  // Start at standard pacing even when a higher ceiling has been verified.
  // A complete reply is evidence of progress, never proof of extra quota.
  recordRead(complete: boolean) {
    const now = Date.now();
    if (this.paused || this.learnedCeiling !== undefined) return;
    if (!complete) {
      this.completeReads = 0;
      // Smaller batches can amplify one missing reply per group. Hold pace.
      return;
    }
    if (now < this.recoveryAt || ++this.completeReads < 2) return;
    this.completeReads = 0;
    if (this.rate < this.maxRefillRate) {
      // Account for time already elapsed at the old rate.
      this.refill(now);
      if (this.policy === 'learn') {
        const ceiling = Math.round(this.maxRefillRate * 60);
        this.limit = Math.min(ceiling, this.limit + 1000);
        this.rate = this.limit / 60;
      } else if (this.policy === 'fast-start') {
        this.limit = Math.min(Math.round(this.maxRefillRate * 60), this.limit + 500);
        this.rate = this.limit / 60;
        this.recoveryAt = now + 30000;
      } else {
        this.rate = Math.min(this.maxRefillRate, this.rate + 20);
      }
    }
  }

  private refill(now: number) {
    this.units = Math.min(
      300,
      this.units + (Math.max(0, now - this.updated) * this.rate) / 1000,
    );
    this.updated = now;
  }

  get groupSize() {
    return Math.min(5, Math.max(2, Math.floor((this.rate * 2) / 60)));
  }

  private availableCredit() {
    const now = Date.now();
    this.refill(now);
    this.expire(now);
    return Math.min(this.units, this.limit - this.spent);
  }

  get canPrefetch() {
    return !this.paused && this.rate >= 100 && this.availableCredit() >= this.groupSize * 60;
  }

  // Slow provider calls may have already refilled the bucket. Use spare
  // credit without delaying a normal group. take() still charges all reads
  // and enforces the rolling window, including concurrent attachment calls.
  get readyGroupSize() {
    if (this.paused || this.rate < 100) return this.groupSize;
    const available = this.availableCredit();
    return Math.max(this.groupSize, Math.floor(available / 60));
  }

  constructor(
    value = process.env.GMAIL_VERIFIED_USER_UNITS_PER_MINUTE,
    private readonly policy: 'verified' | 'fast-start' | 'learn' = 'verified',
  ) {
    this.limit = gmailMinuteLimit(value);
    if (policy !== 'verified') this.limit = Math.min(10000, this.limit);
    this.maxRefillRate = (this.limit / 60) * (policy === 'verified' ? 1.025 : 1);
    if (policy === 'learn') this.limit = 6000;
    this.rate = policy === 'fast-start' ? this.maxRefillRate : Math.min(100, this.maxRefillRate);
    this.units = this.groupSize * 60;
  }

  get paused() {
    return Date.now() < this.blockedUntil;
  }

  throttle(retryMs = 60000) {
    const now = Date.now();
    if (now >= this.blockedUntil) {
      if (this.policy === 'learn') {
        // A refusal doesn't identify the quota or even which service limited
        // us. Exclude one maximum-size batch from the rolling reservations,
        // and never probe above this estimate again during this run.
        this.expire(now);
        this.learnedCeiling = Math.max(
          1800,
          Math.min(this.spent - 300, this.limit - 500),
        );
        this.limit = this.learnedCeiling;
        this.rate = this.limit / 60;
      } else if (this.policy === 'fast-start') {
        this.limit = Math.max(1800, Math.floor(this.limit / 2));
        this.rate = this.limit / 60;
      } else {
        this.rate = Math.min(80, Math.max(30, this.rate / 2));
      }
    }
    this.blockedUntil = Math.max(
      this.blockedUntil,
      now + Math.max(60000, retryMs),
    );
    this.recoveryAt = this.blockedUntil + (this.policy === 'fast-start' ? 120000 : 30000);
    this.completeReads = 0;
    this.units = 0;
    this.updated = this.blockedUntil;
  }

  private expire(now: number) {
    while (this.history.length && this.history[0].at <= now - this.windowMs) {
      this.spent -= this.history.shift()!.cost;
    }
  }

  async take(cost: number) {
    if (!Number.isInteger(cost) || cost <= 0 || cost > 300)
      throw new EmailProviderError('CONTRACT');
    for (;;) {
      const now = Date.now();
      if (now < this.blockedUntil) throw new EmailProviderError('RATE_LIMIT');
      this.refill(now);
      // The bucket smooths bursts. A second, exact rolling window allows
      // full refill without counting the initial burst twice. Always recheck
      // after sleeping because file downloads can consume units concurrently.
      this.expire(now);
      const waitForRefill = Math.ceil(((cost - this.units) * 1000) / this.rate);
      let waitForExpiry = 0;
      let excess = this.spent + cost - this.limit;
      for (const charge of this.history) {
        if (excess <= 0) break;
        waitForExpiry = charge.at + this.windowMs - now;
        excess -= charge.cost;
      }
      const delay = Math.max(waitForExpiry, waitForRefill);
      if (delay <= 0) {
        this.units -= cost;
        this.spent += cost;
        this.history.push({ at: now, cost });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export class InitialGmailReads {
  readonly budget = GmailReadBudget.forInitialScan();
  readonly prefetched = new Set<string>();
  readonly candidates = new Set<string>();
  // Optimization only. A worker restart may replay these bounded searches.
  priorityPages = 0;
  hintQuery?: string;
  warmed = false;
  probe = false;
  batch = true;
  lastUsed = Date.now();
  constructor(readonly runId: string) {}
}

// Never put MIME, sender information or quota state into the logged audit scope.
export const gmailScan = new AsyncLocalStorage<{
  reads: InitialGmailReads;
  textOnly: Map<string, EmailMessage>;
}>();
