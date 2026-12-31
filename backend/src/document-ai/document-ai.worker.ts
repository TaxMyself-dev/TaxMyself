import { canRecoverPdf } from './pdf-recovery';
import { invalidResponseDiagnostic, reviewOf } from './invalid-response-diagnostic';
import { safePipelineError } from '../email-intake/email-pipeline.policy';
import { documentAiFailure } from './document-ai.failure';
import { emailAccessErrorFields, emailAccessScope, recordEmailAccess, traceEmailStage } from '../integrations/services/email-access-audit';
import { AnalysisResultFenceError } from './document-ai.types';
import { openAiUnits } from '../ai-costs/ai-costs.units';
import { AiCostsService } from '../ai-costs/ai-costs.service';
import { Optional } from '@nestjs/common';
import {
  ServiceUnavailableException,
  BeforeApplicationShutdown,
} from '@nestjs/common';
import {
  assertDocumentExecution,
  documentExecution,
  schedulerDispatch,
  setDocumentExecutionDeadline,
} from './document-ai.execution';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DocumentAiStore } from './document-ai.store';
import { DocumentAnalysisExecutor } from './document-ai.executor';
import { capacityProfile, CapacityProfile } from './document-ai.capacity';
import {
  AnalysisInputError,
  AnalysisJob,
  DocumentAiProvider,
  ProviderRejectedError,
  ProviderUnknownError,
  analysisContext,
} from './document-ai.types';
import { taskEligible, taskGeneration } from './document-ai-task-generation';
export const DOCUMENT_AI_PROVIDERS = Symbol('DOCUMENT_AI_PROVIDERS');
@Injectable()
export class DocumentAiWorker implements BeforeApplicationShutdown {
  private stopping = false;
  private maintaining = false;
  private readonly rounds = new Map<AbortController, Promise<void>>();
  private readonly logger = new Logger(DocumentAiWorker.name);
  private readonly active = new Set<Promise<void>>();
  private dispatching = false;
  private configurationError = false;
  constructor(
    readonly store: DocumentAiStore,
    readonly executor: DocumentAnalysisExecutor,
    @Inject(DOCUMENT_AI_PROVIDERS) readonly providers: DocumentAiProvider[],
    @Optional() private readonly costs?: AiCostsService,
  ) {}
  @Cron('*/2 * * * * *', { name: 'documentAiDispatch' })
  async tick() {
    await this.dispatchAvailable();
  }

  async tickEmail() {
    await this.dispatchAvailable('GMAIL');
  }

  private async dispatchAvailable(purpose?: 'GMAIL') {
    if (schedulerDispatch() || this.stopping || this.dispatching) return;
    this.dispatching = true;
    try {
      const profile = capacityProfile();
      if (!this.providers.some((p) => p.id === profile.provider))
        throw new Error('No configured document AI provider adapter');
      this.configurationError = false;
      let admitted = 0;
      while (
        this.active.size < profile.concurrency &&
        admitted++ < profile.concurrency
      ) {
        const completion = await this.store.claimCompletion(profile, undefined, purpose);
        const job = completion || (await this.store.claimNext(profile, undefined, purpose));
        if (!job) break;
        const task = this.run(job, profile)
          .catch(() =>
            this.logger.warn('Document analysis retained for attention'),
          )
          .finally(() => this.active.delete(task));
        this.active.add(task);
      }
    } catch (error) {
      recordEmailAccess(this.logger, { event: 'document.ai.dispatch_failure', ...safePipelineError(error), ...emailAccessErrorFields(error) }, true);
      if (!this.configurationError)
        this.logger.warn(
          'Document AI requires reviewed schema, measured capacity and a configured provider; no dispatch performed',
        );
      this.configurationError = true;
    } finally {
      this.dispatching = false;
    }
  }
  async task(id: string, generation: string, signal: AbortSignal) {
    if (this.stopping)
      throw new ServiceUnavailableException('Document worker stopping');
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    setDocumentExecutionDeadline(cancellation.signal, Date.now() + 120000);
    const work = documentExecution.run(cancellation.signal, async () => {
      assertDocumentExecution();
      const current = await this.store.taskJob(id);
      if (
        !current ||
        !taskEligible(current) ||
        taskGeneration(current) !== generation
      )
        return { status: 'ignored' };
      if (current.lease_token) return { status: 'leased' };
      if (current.next_at && new Date(current.next_at).getTime() > Date.now()) {
        if (
          !(await this.store.dispatch(
            id,
            true,
            'early-' + Math.floor(new Date(current.next_at).getTime() / 1000),
          ))
        )
          throw new ServiceUnavailableException(
            'Task continuation unavailable',
          );
        return { status: 'deferred' };
      }
      const profile = capacityProfile();
      const target = { id, generation };
      const job =
        current.state === 'RESULT_SAVED'
          ? await this.store.claimCompletion(profile, target)
          : await this.store.claimNext(profile, target);
      // Legacy ID deliveries can arrive out of fairness order. The durable row
      // remains queued for the next wake; normal contention is not a failure.
      if (!job) return { status: 'waiting' };
      this.logger.log(
        JSON.stringify({
          event: 'document_ai_task_claimed',
          jobId: id,
          stage: job.state,
          attempt: job.attempts,
          completionAttempt: job.completion_attempts,
        }),
      );
      await this.run(job, profile);
      if (!(await this.store.dispatch(id, true)))
        throw new ServiceUnavailableException('Task continuation unavailable');
      return { status: 'completed' };
    });
    const tracked = work.then(
      () => undefined,
      () => undefined,
    );
    this.active.add(tracked);
    this.rounds.set(cancellation, tracked);
    try {
      return await work;
    } catch (error) {
      recordEmailAccess(this.logger, { event: 'document.ai.task_failure', jobId: id, ...emailAccessErrorFields(error), failure: documentAiFailure(error) }, true);
      throw error;
    } finally {
      this.active.delete(tracked);
      this.rounds.delete(cancellation);
      signal.removeEventListener('abort', abort);
    }
  }
  /** Refill the configured slots for 60 seconds; always drain before returning. */
  async round(signal: AbortSignal) {
    if (process.env.DOCUMENT_AI_DISPATCH_MODE === 'tasks')
      return this.repair(signal);
    return this.processRound(signal);
  }
  /** Authenticated queue wake: fill free slots using fair DB admission. */
  async wake(signal: AbortSignal) {
    if (process.env.DOCUMENT_AI_DISPATCH_MODE !== 'tasks')
      throw new ServiceUnavailableException('Document tasks disabled');
    return this.processRound(signal);
  }
  private async processRound(signal: AbortSignal) {
    if (this.stopping)
      throw new ServiceUnavailableException('Document worker stopping');
    if (this.dispatching) return { status: 'busy', admitted: 0 };
    this.dispatching = true;
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    let finishRound: () => void;
    this.rounds.set(
      cancellation,
      new Promise<void>((resolve) => {
        finishRound = resolve;
      }),
    );
    const tasks = new Set<Promise<void>>();
    setDocumentExecutionDeadline(cancellation.signal, Date.now() + 120000);
    const admissionUntil = Date.now() + 60000;
    let admitted = 0;
    let failed = false;
    try {
      await documentExecution.run(cancellation.signal, async () => {
        assertDocumentExecution();
        const profile = capacityProfile();
        if (!this.providers.some((p) => p.id === profile.provider))
          throw new Error('Provider not configured');
        await this.store.recoverExpired();
        for (const job of await this.store.unreportedGmailFailures()) {
          if (cancellation.signal.aborted) break;
          await this.executor.recordQueuedFailure?.(job, job.error_code);
        }
        while (!cancellation.signal.aborted && Date.now() < admissionUntil) {
          if (tasks.size >= profile.concurrency) {
            // Race waits for a free slot only; finalization below always awaits every task.
            await Promise.race(tasks);
            continue;
          }
          const job =
            (await this.store.claimCompletion(profile)) ||
            (await this.store.claimNext(profile));
          if (!job) {
            if (!tasks.size) break;
            await Promise.race(tasks);
            continue;
          }
          const task = this.run(job, profile)
            .catch(() => {
              failed = true;
            })
            .finally(() => {
              tasks.delete(task);
              this.active.delete(task);
            });
          admitted++;
          tasks.add(task);
          this.active.add(task);
        }
        // Always drain even if a later claim/storage operation fails.
      });
    } catch {
      failed = true;
    } finally {
      await Promise.all(tasks);
      this.rounds.delete(cancellation);
      finishRound();
      signal.removeEventListener('abort', abort);
      this.dispatching = false;
    }
    if (failed)
      throw new ServiceUnavailableException(
        'Document round retained for recovery',
      );
    return {
      status: cancellation.signal.aborted ? 'cancelled' : 'completed',
      admitted,
    };
  }
  async repair(signal: AbortSignal) {
    if (this.stopping || signal.aborted)
      throw new ServiceUnavailableException('Document repair stopped');
    await this.store.recoverExpired();
    for (const job of await this.store.unreportedGmailFailures()) {
      if (signal.aborted) break;
      this.logger.warn(
        JSON.stringify({
          event: 'document_ai_attention',
          jobId: job.id,
          stage: job.state,
          attempt: job.attempts,
        }),
      );
      await this.executor.recordQueuedFailure?.(job, job.error_code);
    }
    if (signal.aborted)
      throw new ServiceUnavailableException('Document repair stopped');
    const result = await this.store.repairTasks();
    if (result.failed)
      throw new ServiceUnavailableException(
        'Document enqueue retained for repair',
      );
    return result;
  }
  /** Separate authenticated Scheduler invocation; never performs paid analysis. */
  async maintenance(signal: AbortSignal) {
    if (this.stopping)
      throw new ServiceUnavailableException('Document worker stopping');
    if (this.maintaining) return { status: 'busy' };
    this.maintaining = true;
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    let finish: () => void;
    this.rounds.set(
      cancellation,
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const until = Date.now() + 60000;
    try {
      await documentExecution.run(cancellation.signal, async () => {
        assertDocumentExecution();
        await this.executor.recoverQueuedUploads(
          () => !cancellation.signal.aborted && Date.now() < until,
        );
      });
      return {
        status: cancellation.signal.aborted ? 'cancelled' : 'completed',
      };
    } catch {
      throw new ServiceUnavailableException(
        'Document maintenance retained for recovery',
      );
    } finally {
      this.rounds.delete(cancellation);
      finish();
      signal.removeEventListener('abort', abort);
      this.maintaining = false;
    }
  }
  async beforeApplicationShutdown() {
    this.stopping = true;
    for (const controller of this.rounds.keys()) controller.abort();
    await Promise.all([...this.rounds.values()]);
    await this.drain();
  }
  /** Test/controlled shutdown synchronization; never starts a worker or provider by itself. */
  async drain() {
    await Promise.all([...this.active]);
  }
  @Cron('*/30 * * * * *', { name: 'documentAiRecovery' })
  async recover() {
    if (schedulerDispatch() || this.stopping) return;
    try {
      await this.store.recoverExpired();
      for (const job of await this.store.unreportedGmailFailures())
        await this.executor.recordQueuedFailure?.(job, job.error_code);
      await this.executor.recoverQueuedUploads();
    } catch {
      this.logger.warn('Document analysis recovery retained for retry');
    }
  }
  async run(job: AnalysisJob, profile: CapacityProfile) {
    if (job.purpose !== 'GMAIL') return this.runAnalysis(job, profile);
    const context = analysisContext(job.context_json);
    const runId = typeof context.emailRunId === 'string' && /^[a-f0-9-]{36}$/i.test(context.emailRunId) ? context.emailRunId : undefined;
    const importId = Number(context.importId);
    return emailAccessScope.run({ runId, importId: Number.isSafeInteger(importId) && importId > 0 ? importId : undefined, jobId: job.id }, async () => {
      recordEmailAccess(this.logger, { event: 'email.analysis.job', outcome: 'claimed', state: job.state, attempt: job.attempts });
      try {
        return await this.runAnalysis(job, profile);
      } finally {
        recordEmailAccess(this.logger, { event: 'email.analysis.job', outcome: 'released', state: job.state, code: job.error_code || undefined });
      }
    });
  }

  private async runAnalysis(job: AnalysisJob, profile: CapacityProfile) {
    const analysisStage = <T>(name: string, action: () => Promise<T>) => job.purpose === 'GMAIL'
      ? traceEmailStage(this.logger, 'email.analysis.stage', name, action) : action();
    if (!['PREPARING', 'COMPLETING', 'RESULT_SAVED'].includes(job.state))
      return;
    let lostLease = false;
    let providerRequestId: string | undefined;
    let failureStage = 'provider_call';
    let providerOutcomeReceived = false;
    let resultSaveAttempts = 0;
    let providerCallMs: number;
    let saveResultMs: number;
    let preparationMs: number;
    let pendingHeartbeat: Promise<void> | undefined;
    const heartbeat = setInterval(() => {
      if (!pendingHeartbeat)
        pendingHeartbeat = this.store
          .heartbeat(job)
          .catch(() => {
            lostLease = true;
          })
          .finally(() => {
            pendingHeartbeat = undefined;
          });
    }, 30000);
    heartbeat.unref?.();
    const started = Date.now();
    const cpu = process.cpuUsage();
    try {
      if (!['COMPLETING', 'RESULT_SAVED'].includes(job.state)) {
        assertDocumentExecution();
        const preparing = performance.now();
        const input = await analysisStage('prepare', () => this.executor.prepareQueuedAnalysis(job, profile));
        preparationMs = performance.now() - preparing;
        input.quotaGroup = job.capacity_key;
        assertDocumentExecution();
        if (lostLease) throw new Error('Preparation lease lost');
        if (input.cached) {
          await this.store.patch(job, {
            state: 'RESULT_SAVED',
            result_json: JSON.stringify(input.cached),
            timings_json: JSON.stringify({
              preparationMs,
              reused: 1,
            }),
          });
        } else {
          // Leave room for the 45s provider transport plus persistence margin.
          assertDocumentExecution(55000);
          if (
            !(await analysisStage('admit_provider', () => this.store.admit(
              job,
              profile,
              input.estimatedInput,
              input.maxOutputTokens,
            )))
          ) {
            if (job.purpose === 'GMAIL') recordEmailAccess(this.logger, {
              event: 'email.analysis.stage', stage: 'admit_provider', outcome: 'deferred', state: job.state, code: job.error_code || undefined,
            });
            if (job.state === 'BLOCKED')
              await this.executor.recordQueuedFailure?.(job, job.error_code);
            return;
          }
          const provider = this.providers.find((p) => p.id === job.provider);
          if (!provider)
            throw new ProviderRejectedError('PROVIDER_NOT_CONFIGURED');
          const aiStart = Date.now();
          let outcome;
          const callProvider = async () => {
            const calling = performance.now();
            try { return await analysisStage('provider_call', () => provider.analyze(input, job.model)); }
            finally { providerCallMs = performance.now() - calling; }
          };
          try {
            assertDocumentExecution();
            if (this.costs) {
              const owner = {
                owner: job.owner,
                actor: job.actor,
                business: job.business,
              };
              const event = {
                id: job.attempt_id,
                feature:
                  job.purpose === 'GMAIL'
                    ? 'email_intake'
                    : job.purpose === 'FORM_FILL'
                    ? 'form_fill'
                    : job.purpose === 'TRANSACTION_LINK'
                    ? 'transaction_link'
                    : 'documents',
                service: 'document_analysis',
                operation: job.purpose.toLowerCase(),
                provider: job.provider,
                model: job.model,
                parentId: job.id,
                status: 'pending' as const,
              };
              await this.costs.record(owner, event);
              let usage;
              input.onCostUsage = (value) => {
                usage = value;
              };
              try {
                outcome = await callProvider();
                providerOutcomeReceived = true;
                usage = outcome.usage || usage;
              } finally {
                await this.costs.settle(owner, {
                  ...event,
                  status: usage ? 'completed' : 'unknown',
                  units: usage
                    ? job.provider === 'openai'
                      ? openAiUnits(
                          {
                            input_tokens: usage.input,
                            output_tokens: usage.output,
                            input_tokens_details: {
                              cached_tokens: usage.cacheRead || 0,
                            },
                          },
                          false,
                          job.model,
                        )
                      : {
                          input: usage.input,
                          output: usage.output,
                          cache_read: usage.cacheRead || 0,
                          cache_write:
                            (usage.cacheWrite || 0) - (usage.cacheWrite1h || 0),
                          ...(usage.cacheWrite1h
                            ? { cache_write_1h: usage.cacheWrite1h }
                            : {}),
                        }
                    : undefined,
                });
              }
            } else {
              outcome = await callProvider();
              providerOutcomeReceived = true;
            }
          } catch (error) {
            if (error instanceof ProviderRejectedError) {
              await this.store.rejectBeforeProcessing(
                job,
                profile,
                error.code,
                error.retryAfterSeconds ??
                  Math.min(60, 2 ** Math.min(job.attempts, 6)),
              );
              if (job.state === 'BLOCKED')
                await this.executor.recordQueuedFailure?.(job, error.code);
              return;
            }
            await this.store.patch(job, {
              state: 'UNKNOWN',
              error_code: 'AI_UNKNOWN_OUTCOME',
              timings_json: JSON.stringify({
                providerRequestId:
                  error instanceof ProviderUnknownError
                    ? error.requestId
                    : undefined,
                failureStage,
                preparationMs,
                providerCallMs,
                providerStartedAt: new Date(aiStart).toISOString(),
                aiMs: Date.now() - aiStart,
                providerOutcomeReceived,
                resultSaveAttempts,
                failure: documentAiFailure(error),
              }),
              lease_token: null,
              lease_expires_at: null,
            });
            await this.executor.recordQueuedFailure?.(
              job,
              'AI_UNKNOWN_OUTCOME',
            );
            return;
          }
          providerRequestId = outcome.providerRequestId;
          const invalid = outcome.invoices===null;
          const review = invalid ? reviewOf({...job,error_code:'INVALID_AI_RESPONSE',result_json:outcome}) : undefined;
          this.logger?.debug?.(JSON.stringify({event:'document_analysis',jobId:job.id,documentId:job.claim_id,
            queuedAt:job.created_at,source:job.source,mime:job.mime_type,bytes:job.size,pages:input.images,
            attempt:job.attempts,model:job.model,prompt:outcome.analysisVersion,ms:Date.now()-aiStart,
            inputTokens:outcome.usage?.input,outputTokens:outcome.usage?.output,
            validation:review?.category ?? (invalid?'technical':'ready'),missing:review?.missing,
            cause:invalid?invalidResponseDiagnostic(job,outcome).cause:undefined}));
          if (lostLease) throw new Error('Paid outcome lease lost');
          const memory = process.memoryUsage(),
            usedCpu = process.cpuUsage(cpu);
          const saveTimings = {
            ...input.timings,
            pages: input.images,
            preparationMs,
                providerCallMs,
            aiMs: Date.now() - aiStart,
            waitMs: Math.max(0, started - new Date(job.created_at).getTime()),
            processRssBytes: memory.rss,
            processHeapBytes: memory.heapUsed,
            processCpuMicrosDuringJob: usedCpu.user + usedCpu.system,
          };
          failureStage = 'save_result';
          const saving = performance.now();
          for (let attempt = 1; attempt <= 3; attempt++) {
            assertDocumentExecution();
            if (lostLease) throw new AnalysisResultFenceError();
            resultSaveAttempts = attempt;
            try {
              await this.store.saveResult(job, profile, outcome, saveTimings);
              saveResultMs = performance.now() - saving;
              break;
            } catch (error) {
              this.logger.warn(
                JSON.stringify({
                  event: 'document_ai_result_save_failed',
                  jobId: job.id,
                  attemptId: job.attempt_id,
                  saveAttempt: attempt,
                  providerRequestId,
                  failure: documentAiFailure(error),
                }),
              );
              if (attempt === 3 || error instanceof AnalysisResultFenceError)
                throw error;
              await new Promise((resolve) =>
                setTimeout(resolve, attempt * 100),
              );
            }
          }
        }
      }
      assertDocumentExecution();
      await this.store.patch(job, {
        state: 'COMPLETING',
        ...(saveResultMs === undefined ? {} : { timings_json: JSON.stringify({
          ...analysisContext((job as any).timings_json), saveResultMs, resultSaveAttempts,
        }) }),
      });
      const completing = Date.now();
      const result = await analysisStage('complete', () => this.executor.completeQueuedAnalysis(
        job,
        analysisContext(job.result_json) as any,
      ));
      await this.store.patch(job, {
        state: 'COMPLETED',
        completion_json: JSON.stringify(result),
        timings_json: JSON.stringify({
          ...analysisContext((job as any).timings_json),
          completionMs: Date.now() - completing,
        }),
        ...(job.purpose === 'GMAIL' ? { result_json: null } : {}),
        finished_at: new Date(),
        error_code: null,
        lease_token: null,
        lease_expires_at: null,
      });
    } catch (error) {
      if (job.purpose === 'GMAIL') recordEmailAccess(this.logger, {
        event: 'email.analysis.failure', state: job.state, lostLease, failure: documentAiFailure(error),
      }, true);
      if (lostLease) return;
      if (job.state === 'IN_FLIGHT') {
        await this.store.patch(job, {
          state: 'UNKNOWN',
          error_code: 'AI_UNKNOWN_OUTCOME',
          timings_json: JSON.stringify({
            providerRequestId,
            failureStage,
            providerOutcomeReceived,
            resultSaveAttempts,
            failure: documentAiFailure(error),
          }),
          lease_token: null,
          lease_expires_at: null,
        });
        await this.executor.recordQueuedFailure?.(job, 'AI_UNKNOWN_OUTCOME');
        return;
      }
      const code =
        error instanceof AnalysisInputError ? error.code : 'PROCESSING_RETRY';
      if (code === 'INVALID_AI_RESPONSE' && canRecoverPdf(job)) {
        if (await this.store.schedulePdfRecovery(job)) {
          this.logger.debug(JSON.stringify({event:'document_pdf_retry',jobId:job.id,documentId:job.claim_id}));
        }
        // On a lost fence the current lease owner or expiry recovery takes over.
        return;
      }
      const saved = ['RESULT_SAVED', 'COMPLETING'].includes(job.state);
      await this.store.patch(job, {
        state:
          code === 'PASSWORD_REQUIRED'
            ? 'PASSWORD_REQUIRED'
            : error instanceof AnalysisInputError ||
              (!saved && job.attempts >= 5) ||
              (saved && Number(job.completion_attempts || 0) >= 5)
            ? 'BLOCKED'
            : saved
            ? 'RESULT_SAVED'
            : 'READY',
        error_code: code,
        next_at: new Date(Date.now() + 60000),
        lease_token: null,
        lease_expires_at: null,
      });
      if (['BLOCKED', 'PASSWORD_REQUIRED'].includes(job.state))
        await this.executor.recordQueuedFailure?.(job, code);
    } finally {
      if (job.state === 'UNKNOWN')
        this.logger.warn(
          JSON.stringify({
            event: 'document_ai_unknown',
            failureStage,
            providerOutcomeReceived,
            resultSaveAttempts,
            jobId: job.id,
            attemptId: job.attempt_id,
          }),
        );
      clearInterval(heartbeat);
      await pendingHeartbeat;
    }
  }
}
