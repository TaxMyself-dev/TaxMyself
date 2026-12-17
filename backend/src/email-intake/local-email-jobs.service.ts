import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { DocumentAiWorker } from '../document-ai/document-ai.worker';
import { EmailIntakeRunsService } from './email-intake-runs.service';
import { EmailPipelineService } from './email-pipeline.service';
import { EmailProcessingWorker } from './email-processing.worker';

@Injectable()
export class LocalEmailJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(LocalEmailJobs.name);
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly modules: ModuleRef,
    private readonly db: DataSource,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.LOCAL_EMAIL_JOBS !== 'true') return;

    const env = process.env;
    if (
      env.NODE_ENV !== 'development' ||
      env.COMPOSIO_ENVIRONMENT !== 'dev' ||
      env.DISABLE_SCHEDULED_TASKS !== 'true' ||
      env.DISABLE_SYNCHRONIZE !== 'true' ||
      env.BILLING_TASKS_ENABLED !== 'false' ||
      env.BILLING_CHARGE_TASKS_ENABLED !== 'false' ||
      env.DOCUMENT_EMAIL_QUEUE_ENABLED !== 'false' ||
      env.DOCUMENT_AI_DISPATCH_MODE !== 'cron' ||
      env.EMAIL_DEV_EXCLUSIVE_SCANNER !== 'false' ||
      this.db.options.database !== 'keepintax-dev-ob-mail'
    ) {
      throw new Error('Local email jobs require the isolated OB mail development configuration');
    }

    const [identity] = await this.db.query('SELECT DATABASE() AS db');
    if (identity?.db !== 'keepintax-dev-ob-mail') {
      throw new Error('Local email jobs require the keepintax-dev-ob-mail connection');
    }

    const lookup = { strict: false };
    const scanner = this.modules.get(EmailIntakeRunsService, lookup);
    const processor = this.modules.get(EmailProcessingWorker, lookup);
    const pipeline = this.modules.get(EmailPipelineService, lookup);
    const analysis = this.modules.get(DocumentAiWorker, lookup);
    this.schedule('email scan', 10_000, () => scanner.tick());
    this.schedule('email processing', 5_000, () => processor.tick());
    this.schedule('email stages', 2_000, () => pipeline.tick());
    this.schedule('email document analysis', 2_000, () => analysis.tickEmail());
    this.logger.log('Local email jobs enabled for keepintax-dev-ob-mail');
  }

  onModuleDestroy(): void {
    for (const timer of this.timers) clearInterval(timer);
  }

  private schedule(name: string, intervalMs: number, run: () => Promise<void>): void {
    this.timers.push(setInterval(() => {
      void run().catch(() => this.logger.warn(name + ' failed; see worker logs'));
    }, intervalMs));
  }
}
