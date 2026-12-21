import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Subscription } from 'rxjs';
import { TrialActivation } from './billing/services/trial-activation';
import { FeezbackService } from './feezback/feezback.service';
import { GmailSyncService } from './integrations/services/gmail-sync.service';

@Injectable()
export class TrialHistoryService implements OnModuleInit, OnModuleDestroy {
  private listener?: Subscription;
  private readonly logger = new Logger(TrialHistoryService.name);
  constructor(private readonly activation: TrialActivation, private readonly bank: FeezbackService,
              private readonly mail: GmailSyncService) {}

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
