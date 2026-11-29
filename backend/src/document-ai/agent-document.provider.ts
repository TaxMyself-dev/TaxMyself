import { Injectable } from "@nestjs/common";
import { loadAgentBundle } from "../agent-harness/agent-bundle-loader";
import { KEEPINTAX_AGENT_MODEL_ID } from "../agent-harness/agent-model.config";
import { parseEmailAiOutcome } from "../documents/email-ai-outcome";
import { documentExecution } from "./document-ai.execution";
import {
  AnalysisInput,
  AnalysisOutcome,
  DocumentAiProvider,
  ProviderRejectedError,
  ProviderUnknownError,
} from "./document-ai.types";

interface DocumentAgentBundle {
  analyzeDocument(input: AnalysisInput & { signal?: AbortSignal }): Promise<AnalysisOutcome>;
}

/** Host-invoked agent tool, under the existing durable worker's ownership. */
@Injectable()
export class AgentDocumentProvider implements DocumentAiProvider {
  readonly id = "agent";

  async analyze(input: AnalysisInput, model: string): Promise<AnalysisOutcome> {
    if (model !== KEEPINTAX_AGENT_MODEL_ID)
      throw new ProviderRejectedError("PROVIDER_MODEL_MISMATCH");
    let bundle: DocumentAgentBundle;
    try {
      if (!process.env.OPENAI_API_KEY) throw new Error("Missing key");
      bundle = (await loadAgentBundle()) as DocumentAgentBundle;
      if (typeof bundle.analyzeDocument !== "function") throw new Error("Missing tool");
    } catch {
      throw new ProviderRejectedError("AGENT_DOCUMENT_UNAVAILABLE");
    }
    if (input.beforeAnalyze) {
      try {
        await input.beforeAnalyze();
      } catch (error) {
        throw new ProviderRejectedError(
          error?.message === "EMAIL_SENDER_BLOCKED"
            ? "EMAIL_SENDER_BLOCKED"
            : "EMAIL_RULE_CHECK_UNAVAILABLE",
        );
      }
    }
    try {
      const result = await bundle.analyzeDocument({
        ...input,
        signal: documentExecution.getStore(),
      });
      if (!input.gmailPolicy || result.technicalCode) return result;
      const parsed = parseEmailAiOutcome(result.rawResponse, true);
      return { ...result, invoices: parsed.invoices, intakeDecision: parsed.decision };
    } catch (error) {
      const status = Number((error as { statusCode?: number })?.statusCode);
      if ([400, 401, 403, 404, 413, 422, 429].includes(status)) {
        throw new ProviderRejectedError(
          status === 429 ? "RATE_LIMIT" : "PROVIDER_REJECTED_" + status,
        );
      }
      throw new ProviderUnknownError();
    }
  }
}
