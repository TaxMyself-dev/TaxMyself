import { emailWorkerScope } from '../../email-intake/email-worker-scope';
import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { IntegrationProvider } from '../enums/integrations.enums';
import { GmailSyncService } from './gmail-sync.service';
import { UserIntegrationsService } from './user-integrations.service';

/**
 * Bounded concurrency for the nightly batch. Deliberately small: unlike the
 * billing cron (one CardCom charge per user), each Gmail sync is itself many
 * API calls and Drive uploads.
 */
const BATCH_SIZE = 3;

interface NightlySyncCounts {
  eligible: number;
  queued: number;
  succeeded: number;
  skipped: number;
  errors: number;
}

export interface GmailNightlySyncSummary extends NightlySyncCounts {
  gmail: NightlySyncCounts;
  outlook: NightlySyncCounts;
}

function emptyCounts(): NightlySyncCounts {
  return { eligible: 0, queued: 0, succeeded: 0, skipped: 0, errors: 0 };
}

/**
 * Nightly Gmail and Outlook sync for connections that completed the initial import.
 * Follows the billing cron architecture: thin @Cron wrapper, public batch
 * method (reusable by a future admin "run now" endpoint), per-user error
 * isolation so one failed dispatch does not interrupt the remaining connections.
 *
 * Eligibility (Google or Microsoft, active, and initial import completed)
 * is queried in UserIntegrationsService; live-RUNNING rows are skipped inside
 * runIncrementalSync, where stale RUNNING markers are also recovered.
 */
@Injectable()
export class GmailSyncCronService {
  constructor(
    private readonly userIntegrationsService: UserIntegrationsService,
    private readonly gmailSyncService: GmailSyncService,
  ) {}

  /** Runs once a night at 02:00 Israel time (billing renewal runs at 03:00). */
  @Cron('0 2 * * *', {
    name: 'gmailNightlySyncCron',
    timeZone: 'Asia/Jerusalem',
  })
  async runNightlySyncCron(): Promise<void> {
    // Cloud Run captures structured stdout independently of Nest's log levels.
    const startedAt = Date.now();
    console.log(JSON.stringify({
      severity: 'INFO',
      event: 'nightly_email_sync_started',
      message: 'Nightly Gmail and Outlook sync started',
    }));
    const summary = await this.processEligibleSyncs();
    console.log(JSON.stringify({
      severity: 'INFO',
      event: 'nightly_email_sync_completed',
      message: 'Nightly Gmail and Outlook sync completed',
      durationMs: Date.now() - startedAt,
      ...summary,
    }));
  }

  /**
   * Syncs every eligible integration in bounded-concurrency batches. Never
   * throws ג€” each user's outcome is contained by runIncrementalSync.
   */
  async processEligibleSyncs(): Promise<GmailNightlySyncSummary> {
    const gmail = emptyCounts();
    const outlook = emptyCounts();
    // Only test creates scheduled email runs when local/test routing is enabled.
    const scope = emailWorkerScope();
    const candidates = scope === 'local' || scope?.startsWith('id-')
      ? []
      : await this.userIntegrationsService.findGmailSyncCandidates();

    for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
      const batch = candidates.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map((integration) =>
          integration.initialImportCompletedAt ? this.gmailSyncService.runIncrementalSync(integration)
            : this.gmailSyncService.startRecentImport(integration.firebaseId,integration.id)
              .then(()=>({outcome:'skipped',detail:'Automatic recent mailbox import scheduled'}))
              .catch(()=>({outcome:'error',detail:'Automatic recent mailbox import could not start'})),
        ),
      );
      for (const [index, result] of results.entries()) {
        const counts = batch[index].provider === IntegrationProvider.MICROSOFT
          ? outlook
          : gmail;
        counts.eligible += 1;
        if (result.status === 'rejected') counts.errors += 1;
        else if (result.value.outcome === 'queued') counts.queued += 1;
        else if (result.value.outcome === 'success') counts.succeeded += 1;
        else if (result.value.outcome === 'skipped') counts.skipped += 1;
        else counts.errors += 1;
      }
    }

    return {
      eligible: candidates.length,
      queued: gmail.queued + outlook.queued,
      succeeded: gmail.succeeded + outlook.succeeded,
      skipped: gmail.skipped + outlook.skipped,
      errors: gmail.errors + outlook.errors,
      gmail,
      outlook,
    };
  }
}
