import { emailWorkerLock } from './email-worker-scope';
import { EmailProcessingWake } from './email-processing-wake';
import { hasEmailMemoryHeadroom } from './email-memory-pressure';
import { writeEmailWorkAudit } from './email-work-audit';
import { emailAccessScope, emailDiagnosticRuntime, recordEmailAccess } from '../integrations/services/email-access-audit';
import { emailWorkFailure, EmailWorkStageError } from './email-work-failure';
import { parseEmailAiOutcome } from '../documents/email-ai-outcome';
import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryRunner, Repository } from 'typeorm';
import { createHash } from 'crypto';
import { Business } from '../business/business.entity';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { DocumentsService } from '../documents/documents.service';
import { GoogleDriveService } from '../google-drive/google-drive.service';
import { GMAIL_POLICY_VERSION } from '../documents/gmail-document-policy';
import { EmailIntakeStore, EmailWork } from './email-intake.store';
import { BillingService } from '../billing/services/billing.service';
import { ModuleName } from '../enum';
@Injectable()
export class EmailProcessingWorker {
  private running = false;
  private stopping = false;
  private readonly handoffs = new Set<Promise<void>>();
  private readonly busySlots = new Set<number>();
  private readonly slotWaiters: Array<() => void> = [];
  private readonly exclusiveSlots = new Map<number, QueryRunner>();
  private readonly logger = new Logger(EmailProcessingWorker.name);
  constructor(
    readonly store: EmailIntakeStore,
    readonly documents: DocumentsService,
    readonly drive: GoogleDriveService,
    @InjectRepository(Business) readonly businesses: Repository<Business>,
    @Optional() readonly processingWake?: EmailProcessingWake,
    @Optional() @Inject(forwardRef(() => BillingService)) private readonly billing?: BillingService,
  ) {}
  enabled() {
    return this.store.enabled();
  }
  @Cron('*/5 * * * * *', { name: 'durableGmailProcessing' })
  async tick() {
    if (
      !this.enabled() ||
      this.stopping ||
      this.running ||
      !hasEmailMemoryHeadroom()
    )
      return;
    this.running = true;
    const exclusive = process.env.EMAIL_DEV_EXCLUSIVE_SCANNER === 'true';
    try {
      if (
        exclusive &&
        (process.env.NODE_ENV === 'production' ||
          process.env.COMPOSIO_ENVIRONMENT !== 'dev' ||
          process.env.DISABLE_SYNCHRONIZE !== 'true')
      )
        throw new Error(
          'Exclusive email processing requires explicit safe DEV settings',
        );
      const due = await this.store.dueWork();
      const queue = [...due];
      const serialBusinesses = new Set<string>();
      await Promise.all(
        [0, 1].map(async (slot) => {
          // Reserve the same local/global slots for cron and immediate handoff.
          if (this.busySlots.has(slot)) return;
          this.busySlots.add(slot);
          const reused = this.exclusiveSlots.has(slot);
          const runner =
            this.exclusiveSlots.get(slot) || this.store.db.createQueryRunner();
          let held = false;
          try {
            if (!reused) await runner.connect();
            if (exclusive && !reused) {
              const [identity] = await runner.query('SELECT DATABASE() AS db');
              if (identity.db !== 'keepintax-dev')
                throw new Error(
                  'Exclusive email processing requires keepintax-dev',
                );
            }
            held = reused
              ? Number(
                  (
                    await runner.query(
                      'SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS owned',
                      [emailWorkerLock('gmail-durable-slot:' + slot)],
                    )
                  )[0]?.owned,
                ) === 1
              : Number(
                  (
                    await runner.query('SELECT GET_LOCK(?,0) AS acquired', [
                      emailWorkerLock('gmail-durable-slot:' + slot),
                    ])
                  )[0]?.acquired,
                ) === 1;
            if (!held) return;
            if (exclusive && !reused) {
              this.exclusiveSlots.set(slot, runner);
              await this.audit({
                event: 'email.work.dev_exclusive_acquired',
                slot,
                at: new Date().toISOString(),
                ...this.runtime(),
              });
            }
            const deadline = Date.now() + 15000;
            while (queue.length && Date.now() < deadline) {
              const index = queue.findIndex(
                (work) =>
                  this.isPreparation(work) ||
                  !serialBusinesses.has(
                    work.firebase_id + '\0' + work.business_number,
                  ),
              );
              if (index < 0 || !hasEmailMemoryHeadroom()) break;
              const [work] = queue.splice(index, 1);
              const businessKey =
                work.firebase_id + '\0' + work.business_number;
              const serial = !this.isPreparation(work);
              if (serial) serialBusinesses.add(businessKey);
              try {
                await this.runOne(work).catch((error) =>
                  this.recordFailure(work, undefined, 'worker_cleanup', error),
                );
              } finally {
                if (serial) serialBusinesses.delete(businessKey);
              }
            }
          } finally {
            try {
              if (held && !exclusive)
                await runner.query('SELECT RELEASE_LOCK(?)', [
                  emailWorkerLock('gmail-durable-slot:' + slot),
                ]);
            } finally {
              if (!exclusive || !held) {
                this.exclusiveSlots.delete(slot);
                try {
                  await runner.release();
                } finally {
                  this.releaseSlot(slot);
                }
              } else {
                this.releaseSlot(slot);
              }
            }
          }
        }),
      );
    } finally {
      this.running = false;
    }
  }
  private isPreparation(work: EmailWork) {
    return ['MOVE_PENDING', 'READY', 'AI_PREPARED'].includes(
      work.email_work_state,
    );
  }
  private releaseSlot(slot: number) {
    this.busySlots.delete(slot);
    this.slotWaiters.shift()?.();
  }
  handoff(id: number, owner: string): Promise<void> {
    const operation = this.immediateHandoff(id, owner);
    this.handoffs.add(operation);
    return operation.finally(() => this.handoffs.delete(operation));
  }
  private async immediateHandoff(id: number, owner: string) {
    if (!this.enabled() || this.stopping || !hasEmailMemoryHeadroom()) return;
    const exclusive = process.env.EMAIL_DEV_EXCLUSIVE_SCANNER === 'true';
    if (
      exclusive &&
      (process.env.NODE_ENV === 'production' ||
        process.env.COMPOSIO_ENVIRONMENT !== 'dev' ||
        process.env.DISABLE_SYNCHRONIZE !== 'true')
    )
      throw new Error(
        'Exclusive email processing requires explicit safe DEV settings',
      );
    while (this.busySlots.size >= 2 && !this.stopping)
      await new Promise<void>((resolve) => this.slotWaiters.push(resolve));
    if (this.stopping) return;
    const slot = [0, 1].find((value) => !this.busySlots.has(value));
    if (slot === undefined) return;
    this.busySlots.add(slot);
    const runner =
      this.exclusiveSlots.get(slot) || this.store.db.createQueryRunner();
    const reused = this.exclusiveSlots.has(slot);
    let held = false;
    try {
      if (!reused) await runner.connect();
      if (exclusive && !reused) {
        const [identity] = await runner.query('SELECT DATABASE() AS db');
        if (identity.db !== 'keepintax-dev')
          throw new Error('Exclusive email processing requires keepintax-dev');
      }
      held = reused
        ? Number(
            (
              await runner.query(
                'SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS owned',
                [emailWorkerLock('gmail-durable-slot:' + slot)],
              )
            )[0]?.owned,
          ) === 1
        : Number(
            (
              await runner.query('SELECT GET_LOCK(?,0) AS acquired', [
                emailWorkerLock('gmail-durable-slot:' + slot),
              ])
            )[0]?.acquired,
          ) === 1;
      if (!held || !hasEmailMemoryHeadroom()) return;
      const rows = await this.store.dueWork(id, owner);
      const work = rows.find(
        (row) => row.id === id && row.firebase_id === owner,
      );
      if (work && this.isPreparation(work)) await this.runOne(work);
    } finally {
      try {
        if (!reused && held)
          await runner.query('SELECT RELEASE_LOCK(?)', [
            emailWorkerLock('gmail-durable-slot:' + slot),
          ]);
      } finally {
        try {
          if (!reused) await runner.release();
        } finally {
          this.releaseSlot(slot);
        }
      }
    }
  }
  async onModuleDestroy() {
    this.stopping = true;
    this.processingWake?.unbind();
    for (const resume of this.slotWaiters.splice(0)) resume();
    await Promise.allSettled([...this.handoffs]);
    const slots = [...this.exclusiveSlots];
    this.exclusiveSlots.clear();
    await Promise.all(
      slots.map(async ([slot, runner]) => {
        try {
          await runner.query('SELECT RELEASE_LOCK(?)', [
            emailWorkerLock('gmail-durable-slot:' + slot),
          ]);
        } finally {
          await runner.release();
        }
      }),
    );
  }
  private runtime() {
    const provider = process.env.DOCUMENT_AI_PROVIDER;
    const model = provider === 'openai' ? process.env.DOCUMENT_AI_OPENAI_MODEL
      : provider === 'anthropic' ? process.env.DOCUMENT_AI_ANTHROPIC_MODEL : undefined;
    return {
      documentAiProvider: provider === 'openai' || provider === 'anthropic' ? provider : 'unset_or_invalid',
      documentAiModelConfigured: !!model && model.trim() === model,
      pid: process.pid,
      workerHash: createHash('sha256')
        .update(this.tick.toString() + this.processWork.toString() + this.recordFailure.toString())
        .digest('hex')
        .slice(0, 16),
    };
  }
  async onModuleInit() {
    this.processingWake?.bind((id, owner) => this.handoff(id, owner));
    const event = {
      event: 'email.work.runtime',
      at: new Date().toISOString(),
      ...this.runtime(),
    };
    this.logger.warn(JSON.stringify(event));
    await this.audit(event);
  }
  private async audit(record: Record<string, unknown>) {
    try {
      await writeEmailWorkAudit(record);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'email.work.audit_failed',
          ...emailWorkFailure({ id: null }, 'save_local_audit', error),
          ...this.runtime(),
        }),
      );
    }
  }
  private async recordFailure(
    work: EmailWork,
    token: string | undefined,
    stage: string,
    error: unknown,
  ) {
    const failure = { ...emailWorkFailure(work, stage, error), ...emailDiagnosticRuntime() },
      event = { event: 'email.work.failure', ...failure, ...this.runtime() };
    this.logger.warn(JSON.stringify(event));
    await this.audit(event);
    if (!token) return;
    try {
      await this.store.recordWorkFailure(work, token, failure);
    } catch (storageError) {
      const persistence = {
        event: 'email.work.failure_persistence_failed',
        ...emailWorkFailure(work, 'save_failure_diagnostic', storageError),
        ...this.runtime(),
      };
      this.logger.warn(JSON.stringify(persistence));
      await this.audit(persistence);
    }
  }
  async runOne(work: EmailWork) {
    return emailAccessScope.run({ importId: work.id, runId: work.email_run_id || undefined }, () => this.processWork(work));
  }

  private async processWork(work: EmailWork) {
    if (!this.enabled()) return;
    const runner = this.store.db.createQueryRunner();
    let locked = false;
    let token: string;
    const preparing = this.isPreparation(work);
    const lock =
      (preparing ? 'email-prepare:' : 'inbox-ocr:') +
      createHash('sha256')
        .update(
          work.firebase_id +
            '\0' +
            work.business_number +
            (preparing ? '\0' + work.id : ''),
        )
        .digest('hex')
        .slice(0, 48);
    let stage = 'connect_worker';
    let stageStarted = performance.now();
    const report = (outcome: string) => recordEmailAccess(this.logger, {
      event: 'email.work.stage', stage, outcome, state: work.email_work_state,
      attempt: (work.email_attempts || 0) + 1, ms: Math.round(performance.now() - stageStarted),
    });
    const advance = (next: string) => {
      report('completed');
      stage = next;
      stageStarted = performance.now();
      report('started');
    };
    report('started');
    try {
      await runner.connect();
      advance('acquire_business_lock');
      locked =
        Number(
          (await runner.query('SELECT GET_LOCK(?,0) AS acquired', [lock]))[0]
            ?.acquired,
        ) === 1;
      if (!locked) return;
      advance('claim_work');
      token = await this.store.claimWork(work);
      if (!token) return;
      work.email_lease_token = token;
      advance('load_business');
      const business = await this.businesses.findOneBy({
        firebaseId: work.firebase_id,
        businessNumber: work.business_number,
      });
      if (
        !business ||
        business.firebaseId !== work.firebase_id ||
        !business.driveInboxFolderId ||
        !business.driveProcessedFolderId
      )
        throw new Error('Business scope mismatch');
      if (work.email_work_state === 'MOVE_PENDING') {
        advance('read_intake_file');
        const metadata = await this.drive.getIntakeFileMetadata(
          work.drive_file_id,
        );
        const parents = metadata.parents || [];
        if (
          parents.length !== 1 ||
          ![work.drive_folder_id, business.driveInboxFolderId].includes(
            parents[0],
          )
        )
          throw new Error('File outside intake destination');
        advance('move_to_inbox');
        if (parents[0] !== business.driveInboxFolderId)
          await this.drive.moveFile(
            work.drive_file_id,
            parents[0],
            business.driveInboxFolderId,
          );
        advance('save_inbox_state');
        await this.store.updateWork(work, token, {
          drive_folder_id: business.driveInboxFolderId,
          email_work_state: 'READY',
        });
      }
      if (['READY', 'AI_PREPARED'].includes(work.email_work_state)) {
        advance('read_analysis_file');
        const scopedFile = await this.drive.getIntakeFileMetadata(
          work.drive_file_id,
        );
        if (
          scopedFile.trashed ||
          scopedFile.parents?.length !== 1 ||
          ![
            business.driveInboxFolderId,
            business.driveProcessedFolderId,
          ].includes(scopedFile.parents[0])
        )
          throw new Error('AI file outside business inbox');
        advance('queue_analysis');
        await this.documents.queueEmailWork(work, token);
      } else if (work.email_work_state === 'AI_IN_FLIGHT') {
        const outcome = {
          intakeDecision: 'uncertain',
          invoices: null,
          rawResponse: null,
          technicalCode: 'AI_UNKNOWN_OUTCOME',
        };
        await this.store.updateWork(work, token, {
          email_work_state: 'RESULT_SAVED',
          email_ai_state: 'RESULT_SAVED',
          email_result_json: JSON.stringify(outcome),
        });
        advance('persist_analysis_result');
        await this.documents.persistEmailWork(work, token, outcome);
      } else if (work.email_work_state === 'RESULT_SAVED') {
        let outcome: any;
        try {
          outcome =
            typeof work.email_result_json === 'string'
              ? JSON.parse(work.email_result_json)
              : work.email_result_json;
        } catch {
          outcome = null;
        }
        if (!outcome)
          outcome = {
            intakeDecision: 'uncertain',
            invoices: null,
            technicalCode: 'INVALID_SAVED_OUTCOME',
          };
        await this.documents.persistEmailWork(work, token, outcome);
      }
      if (work.email_work_state === 'ROUTING_PENDING') {
        advance('complete_routing');
        await this.documents.completeEmailRouting(work, token);
        // A subsequent worker pass acquires the destination business lock.
        if (work.business_number !== business.businessNumber) return;
      }
      if (work.email_work_state === 'MOVE_PROCESSED') {
        advance('read_processed_file');
        const metadata = await this.drive.getIntakeFileMetadata(
          work.drive_file_id,
        );
        const parents = metadata.parents || [];
        if (
          parents.length !== 1 ||
          ![
            business.driveInboxFolderId,
            business.driveProcessedFolderId,
          ].includes(parents[0])
        )
          throw new Error('File outside processing destination');
        advance('move_to_processed');
        if (parents[0] !== business.driveProcessedFolderId)
          await this.drive.moveFile(
            work.drive_file_id,
            parents[0],
            business.driveProcessedFolderId,
          );
        const match = work.email_decision === 'ACCOUNTING' &&
          await this.billing?.hasModulesAccess(work.firebase_id, [ModuleName.OPEN_BANKING, ModuleName.EXPENSES]);
        // Finalize under the source lease before a match can transfer this file and ledger to another business.
        advance('save_review_state');
        await this.store.updateWork(work, token, {
          drive_folder_id: business.driveProcessedFolderId,
          email_work_state: 'AWAITING_APPROVAL',
          email_result_json: null,
        });
        if (match) {
          advance('match_analyzed_document');
          try {
            await this.documents.matchAnalyzedEmail(work);
          } catch (error) {
            // A retry uses the persisted analysis, never a second provider call.
            work.email_work_state = 'MOVE_PROCESSED';
            throw error;
          }
        }
      }
      if (['DELETE_PENDING', 'DELETE_RETRY'].includes(work.email_work_state))
        await this.deleteOne(work, token, business);
      report('finished');
    } catch (error) {
      await this.recordFailure(work, token, stage, error);
      if (token)
        await this.store.updateWork(work, token, {
          email_work_state:
            (work.email_attempts || 0) >= 4
              ? 'WORK_BLOCKED'
              : work.email_work_state,
          email_next_at: new Date(Date.now() + 60000),
          email_attempts: (work.email_attempts || 0) + 1,
          email_error_code: 'WORK_RETRY',
        }).catch(error=>{throw new EmailWorkStageError('save_retry_state',error)});
    } finally {
      recordEmailAccess(this.logger, { event: 'email.work.release', stage, claimed: !!token, state: work.email_work_state });
      try {
        if (token)
          await this.store
            .query(
              'UPDATE imported_documents SET email_lease_token=NULL,email_lease_expires_at=NULL WHERE id=? AND email_lease_token=?',
              [work.id, token],
            )
            .catch((error) => {
              throw new EmailWorkStageError('release_work_lease', error);
            });
      } finally {
        try {
          if (locked)
            await runner
              .query('SELECT RELEASE_LOCK(?)', [lock])
              .catch((error) => {
                throw new EmailWorkStageError('release_business_lock', error);
              });
        } finally {
          await runner.release().catch(error=>{throw new EmailWorkStageError('release_worker_connection',error)});
        }
      }
      if (work.email_run_id) {
        const runs = await this.store.query(
          'SELECT * FROM email_import_runs WHERE id=? AND firebase_id=?',
          [work.email_run_id, work.firebase_id],
        ).catch(error=>{throw new EmailWorkStageError('read_run_summary',error)});
        if (runs[0])
          await this.store.refreshRun(runs[0]).catch((error) => {
            throw new EmailWorkStageError('refresh_run_summary', error);
          });
      }
    }
  }
  async deleteOne(work: EmailWork, token: string, business: Business) {
    if (!this.enabled()) return;
    let stage = 'authorize_delete';
    try {
      let outcome: any;
      try {
        outcome =
          typeof work.email_result_json === 'string'
            ? JSON.parse(work.email_result_json)
            : work.email_result_json;
      } catch {
        throw new Error('Invalid saved decision');
      }
      if (
        parseEmailAiOutcome(outcome?.rawResponse || '', true).decision !==
          'not_accounting' ||
        work.source !== 'GMAIL' ||
        work.email_policy_version !== GMAIL_POLICY_VERSION ||
        business.firebaseId !== work.firebase_id ||
        business.businessNumber !== work.business_number ||
        work.email_decision !== 'NOT_ACCOUNTING' ||
        work.email_ai_state !== 'RESULT_SAVED' ||
        !outcome ||
        outcome.intakeDecision !== 'not_accounting' ||
        !Array.isArray(outcome.invoices) ||
        outcome.invoices.length ||
        !work.email_upload_tag
      )
        throw new Error('No deletion authorization');
      // Marking DELETE_PENDING already makes new import/approval links fail closed.
      stage = 'check_delete_references';
      const references = await this.store.query(
        `SELECT 'ledger' AS reason FROM imported_documents WHERE drive_file_id=? AND id<>?
    UNION ALL SELECT 'document' FROM extracted_document WHERE drive_file_id=? AND (id<>? OR confirmed_expense_id IS NOT NULL OR status='approved')
    UNION ALL SELECT 'expense' FROM expense WHERE source_document_id=? OR file LIKE ?
    UNION ALL SELECT 'protected' FROM protected_documents WHERE original_drive_id=?
    UNION ALL SELECT 'replacement' FROM document_replacement_operations WHERE candidate_drive_id=?
    UNION ALL SELECT 'analysis' FROM document_processing_jobs WHERE drive_file_id=? AND NOT (purpose='GMAIL' AND COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(context_json,'$.importId')) AS UNSIGNED),-1)=?)`,
        [
          work.drive_file_id,
          work.id,
          work.drive_file_id,
          work.email_claim_id,
          work.email_claim_id,
          '%' + work.drive_file_id + '%',
          work.drive_file_id,
          work.drive_file_id,
          work.drive_file_id,
          work.id,
        ],
      );
      if (references.length) {
        await this.store.updateWork(work, token, {
          email_work_state: 'DELETE_BLOCKED',
          email_error_code: 'FILE_REFERENCED',
        });
        return;
      }
      try {
        stage = 'read_delete_file';
        const meta = await this.drive.getIntakeFileMetadata(work.drive_file_id);
        stage = 'validate_delete_ownership';
        if (
          meta.appProperties?.keepintaxProtectedOperation !==
            work.email_upload_tag ||
          meta.parents?.length !== 1 ||
          ![
            business.driveInboxFolderId,
            business.driveProcessedFolderId,
          ].includes(meta.parents[0])
        )
          throw new Error('Deletion ownership mismatch');
        stage = 'download_delete_file';
        const content = await this.drive.downloadFile(work.drive_file_id);
        stage = 'verify_delete_content';
        if (
          createHash('sha256').update(content).digest('hex') !==
          work.content_hash
        ) {
          await this.store.updateWork(work, token, {
            email_work_state: 'DELETE_BLOCKED',
            email_error_code: 'CONTENT_CHANGED',
          });
          return;
        }
        stage = 'delete_drive_file';
        const result = await this.drive.deleteIntakeFile(work.drive_file_id);
        if (result !== 'DELETED') {
          await this.store.updateWork(work, token, {
            email_work_state: 'DELETE_UNCONFIRMED',
            email_error_code: 'DELETION_UNCONFIRMED',
          });
          return;
        }
        stage = 'save_deletion_state';
        await this.store.transaction(async (manager) => {
          const current = await this.store.work(
            work.id,
            work.firebase_id,
            work.business_number,
            manager,
          );
          if (current.email_lease_token !== token)
            throw new Error('Lease changed');
          await this.store.query(
            "UPDATE imported_documents SET email_work_state='DELETED',email_deleted_at=UTC_TIMESTAMP(3),drive_file_id=NULL,drive_file_name=NULL,drive_folder_id=NULL,email_result_json=NULL,gmail_subject=NULL,gmail_from=NULL,gmail_date=NULL,filename='removed',email_error_code=NULL WHERE id=? AND email_lease_token=?",
            [work.id, token],
            manager,
          );
          await this.store.query(
            "UPDATE email_import_items SET source_metadata_json=IF(JSON_EXTRACT(source_metadata_json,'$.processingFailure') IS NULL,NULL,JSON_OBJECT('processingFailure',JSON_EXTRACT(source_metadata_json,'$.processingFailure'),'processingFailureHistory',JSON_EXTRACT(source_metadata_json,'$.processingFailureHistory'))),filename=NULL WHERE imported_document_id=?",
            [work.id],
            manager,
          );
          await this.store.query(
            "UPDATE extracted_document SET raw_response=NULL,drive_file_name='removed',deleted_at=COALESCE(deleted_at,UTC_TIMESTAMP(3)) WHERE id=? AND drive_file_id=? AND confirmed_expense_id IS NULL",
            [work.email_claim_id, work.drive_file_id],
            manager,
          );
        });
        work.email_work_state = 'DELETED';
      } catch (error) {
        await this.recordFailure(work, token, stage, error);
        await this.store.updateWork(work, token, {
          email_work_state:
            work.email_attempts >= 4 ? 'DELETE_UNCONFIRMED' : 'DELETE_RETRY',
          email_next_at: new Date(Date.now() + 60000),
          email_error_code: 'DELETION_RETRY',
          email_attempts: (work.email_attempts || 0) + 1,
        });
      }
    } catch (error) {
      throw new EmailWorkStageError(stage, error);
    }
  }
}
