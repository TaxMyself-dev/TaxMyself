import { Injectable, Logger } from '@nestjs/common';

/** Request-bound fast path; SQL remains the durable recovery queue. */
@Injectable()
export class EmailProcessingWake {
  private handler?: (id: number, owner: string) => Promise<void>;
  private readonly logger = new Logger(EmailProcessingWake.name);
  bind(handler: (id: number, owner: string) => Promise<void>) {
    this.handler = handler;
  }
  unbind() {
    this.handler = undefined;
  }
  // Two workers plus at most two queued handoffs. SQL is already committed.
  private readonly pending = new Set<Promise<void>>();
  async notify(id: number, owner: string, overlap = false) {
    if (!overlap) return this.deliver(id, owner);
    while (this.pending.size >= 4) await Promise.race(this.pending);
    const operation = this.deliver(id, owner);
    this.pending.add(operation);
    void operation.finally(() => this.pending.delete(operation));
  }
  private async deliver(id: number, owner: string) {
    try {
      await this.handler?.(id, owner);
    } catch {
      this.logger.warn('Immediate email handoff deferred to durable recovery');
    }
  }
}
