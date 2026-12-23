import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Subscription } from 'rxjs';
import { TrialActivation } from './billing/services/trial-activation';

// Keep the bootstrap listener independent of the banking import graph.
// Each module supplies its existing singleton under one of these tokens.
export const BANK_HISTORY = Symbol('BANK_HISTORY');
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
  ) {}

  onModuleInit() {
    this.listener = this.activation.subscribe(owner => {
      void this.bank.completeTrialHistory(owner).catch(() =>
        this.logger.warn('Bank history import failed after subscription activation'));
    });
  }
  onModuleDestroy() { this.listener?.unsubscribe(); }
}
