import { AsyncLocalStorage } from 'node:async_hooks';
import type { EmailMessage } from './email-provider';
import { EmailProviderError } from './email-provider.error';

// Local smoothing only. One burst of five full reads plus 95 units/s fits
// 6,000 units/minute. A provider limit still takes precedence.
export class GmailReadBudget {
  private units = 300;
  private updated = Date.now();
  private rate = 95;
  private recoveryAt = 0;
  private blockedUntil = 0;

  get paused() {
    return Date.now() < this.blockedUntil;
  }

  throttle(retryMs = 60000) {
    const now = Date.now();
    if (now >= this.blockedUntil) this.rate = Math.max(30, this.rate / 2);
    this.blockedUntil = Math.max(
      this.blockedUntil,
      now + Math.max(60000, retryMs),
    );
    this.recoveryAt = this.blockedUntil + 30000;
    this.units = 0;
    this.updated = this.blockedUntil;
  }

  async take(cost: number) {
    if (cost <= 0 || cost > 300) throw new EmailProviderError('CONTRACT');
    for (;;) {
      const now = Date.now();
      if (now < this.blockedUntil) throw new EmailProviderError('RATE_LIMIT');
      this.units = Math.min(
        300,
        this.units + (Math.max(0, now - this.updated) * this.rate) / 1000,
      );
      this.updated = now;
      if (this.rate < 95 && now >= this.recoveryAt) {
        this.rate = Math.min(95, this.rate + 10);
        this.recoveryAt = now + 30000;
      }
      if (this.units >= cost) {
        this.units -= cost;
        return;
      }
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.ceil(((cost - this.units) * 1000) / this.rate),
        ),
      );
    }
  }
}

export class InitialGmailReads {
  readonly budget = new GmailReadBudget();
  readonly prefetched = new Set<string>();
  readonly candidates = new Set<string>();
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
