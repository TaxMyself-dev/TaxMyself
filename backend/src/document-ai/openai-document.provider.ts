import { unpaidAdmission } from '../ai-quota/unpaid-admission';
import { retryAfterSeconds } from '../ai-quota/retry-after';
import { Injectable, Logger } from '@nestjs/common';
import { loadAgentBundle } from '../agent-harness/agent-bundle-loader';
import { modelId, openAiProfile } from '../ai-quota/ai-config';
import { parseEmailAiOutcome } from '../documents/email-ai-outcome';
import { documentExecution } from './document-ai.execution';
import { documentAiFailure } from './document-ai.failure';
import {
  AnalysisInput,
  AnalysisOutcome,
  DocumentAiProvider,
  ProviderRejectedError,
  ProviderUnknownError,
} from './document-ai.types';

interface DocumentAgentBundle {
  documentAnalysisProtocolVersion: number;
  analyzeDocument(
    input: AnalysisInput & {
      model: string;
      images: number;
      signal?: AbortSignal;
    },
  ): Promise<AnalysisOutcome>;
}

/** Host-invoked agent tool, under the existing durable worker's ownership. */
@Injectable()
export class OpenAiDocumentProvider implements DocumentAiProvider {
  readonly id = 'openai';
  private readonly logger = new Logger(OpenAiDocumentProvider.name);

  async analyze(input: AnalysisInput, model: string): Promise<AnalysisOutcome> {
    try {
      modelId(model, 'OCR model');
      const profile = openAiProfile(model);
      if (input.quotaGroup && input.quotaGroup !== profile.group)
        throw new Error('AI_CONFIG_FROZEN_QUOTA_GROUP_MISMATCH');
    } catch (error) {
      throw new ProviderRejectedError(error.message);
    }
    if (!process.env.OPENAI_API_KEY)
      throw new ProviderRejectedError('AI_CONFIG_REQUIRED: OPENAI_API_KEY');
    if (!Number.isSafeInteger(input.images) || input.images < 1)
      throw new ProviderRejectedError(
        'OPENAI_DOCUMENT_MEDIA_ESTIMATE_REQUIRED',
      );
    const bundleSource = process.env.AGENT_BUNDLE_PATH ? 'override' : 'default';
    let bundle: Partial<DocumentAgentBundle> | null | undefined;
    try {
      bundle = (await loadAgentBundle()) as Partial<DocumentAgentBundle>;
    } catch (error) {
      // Retain source locations without recording error messages or absolute paths.
      const frames =
        error instanceof Error
          ? (error.stack ?? '')
              .split('\n')
              .slice(1)
              .map(
                (line) =>
                  /^\s+at\s+.*(?:[\\/]|node:)([\w.-]+:\d+:\d+)\)?$/.exec(
                    line,
                  )?.[1],
              )
              .filter(Boolean)
              .slice(0, 5)
          : [];
      this.logger.error({
        event: 'document.ai.bundle_load_failed',
        stage: 'import',
        bundleSource,
        failure: documentAiFailure(error),
        frames,
      });
      throw new ProviderRejectedError('OPENAI_DOCUMENT_UNAVAILABLE');
    }
    if (typeof bundle?.analyzeDocument !== 'function') {
      this.logger.error({
        event: 'document.ai.bundle_load_failed',
        stage: 'missing_export',
        bundleSource,
        exportName: 'analyzeDocument',
      });
      throw new ProviderRejectedError('OPENAI_DOCUMENT_UNAVAILABLE');
    }
    if (bundle.documentAnalysisProtocolVersion !== 2) {
      this.logger.error({
        event: 'document.ai.bundle_load_failed',
        stage: 'protocol_mismatch',
        bundleSource,
        expectedProtocol: 2,
        actualProtocol: Number.isSafeInteger(
          bundle.documentAnalysisProtocolVersion,
        )
          ? bundle.documentAnalysisProtocolVersion
          : typeof bundle.documentAnalysisProtocolVersion,
      });
      throw new ProviderRejectedError('OPENAI_DOCUMENT_PROTOCOL_MISMATCH');
    }
    if (input.beforeAnalyze) {
      try {
        await input.beforeAnalyze();
      } catch (error) {
        throw new ProviderRejectedError(
          error?.message === 'EMAIL_SENDER_BLOCKED'
            ? 'EMAIL_SENDER_BLOCKED'
            : 'EMAIL_RULE_CHECK_UNAVAILABLE',
        );
      }
    }
    try {
      const result = await bundle.analyzeDocument({
        ...input,
        model,
        images: input.images,
        signal: documentExecution.getStore(),
      });
      if (!input.gmailPolicy || result.technicalCode) return result;
      const parsed = parseEmailAiOutcome(result.rawResponse, true);
      return {
        ...result,
        invoices: parsed.invoices,
        intakeDecision: parsed.decision,
      };
    } catch (error) {
      const unpaid = unpaidAdmission(error);
      if (unpaid)
        throw new ProviderRejectedError(
          unpaid.retryable ? 'RATE_LIMIT' : unpaid.code,
          5,
        );
      const status = Number((error as { statusCode?: number })?.statusCode);
      if ([400, 401, 403, 404, 413, 422, 429].includes(status)) {
        throw new ProviderRejectedError(
          status === 429 ? 'RATE_LIMIT' : 'PROVIDER_REJECTED_' + status,
          retryAfterSeconds(error?.responseHeaders),
        );
      }
      const headers = error?.responseHeaders;
      const requestId =
        headers?.['x-request-id'] ?? headers?.get?.('x-request-id');
      throw new ProviderUnknownError(
        typeof requestId === 'string' &&
        /^[A-Za-z0-9_-]{1,160}$/.test(requestId)
          ? requestId
          : undefined,
        error,
      );
    }
  }
}
