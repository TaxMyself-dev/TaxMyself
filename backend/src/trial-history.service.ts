import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Subscription } from 'rxjs';
import { TrialActivation } from './billing/services/trial-activation';

// Keep the bootstrap listener independent of the banking and mail import graphs.
// Each module supplies its existing singleton under one of these tokens.
export const BANK_HISTORY = Symbol('BANK_HISTORY');
export const MAIL_HISTORY = Symbol('MAIL_HISTORY');
interface HistorySource {
  completeTrialHistory(owner: string): Promise<void>;
}

@Injectable()
export class TrialHistoryService implements OnModuleInit, OnModuleDestroy {
  private listener?: Subscription;
  private readonly logger = new Logger(TrialHistoryService.name);
  constructor(
    private readonly activation: TrialActivation,
    @Inject(BANK_HISTORY) private readonly bank: HistorySource,
    @Inject(MAIL_HISTORY) private readonly mail: HistorySource,
  ) {}

  onModuleInit() {
    this.listener = this.activation.subscribe(owner => {
      for (const source of [this.bank, this.mail]) {
        void source.completeTrialHistory(owner).catch(() =>
          this.logger.warn('Historical import failed after subscription activation'));
      }
    });
  }
  onModuleDestroy() { this.listener?.unsubscribe(); }
}
