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
  async notify(id: number, owner: string) {
    try {
      await this.handler?.(id, owner);
    } catch {
      this.logger.warn('Immediate email handoff deferred to durable recovery');
    }
  }
}
