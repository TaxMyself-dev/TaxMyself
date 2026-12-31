// KeepInTax background tool. The document worker supplies scoped bytes/catalog.
// No conversation, user memory or chat tool loop is loaded for extraction.
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import type { LanguageModel } from "ai";
import { Schema } from "effect";

import { modelId } from "../../../../../src/ai-quota/ai-config";
import { createQuotaFetch } from "../../../../../src/ai-quota/openai-fetch";
import { GMAIL_POLICY_RULES } from "../../../../../src/documents/gmail-document-policy";
import { toStandardSchema } from "../../../../backend/shared/schema/standard-schema";
import { canSuggestIls } from "./currency-evidence";
import {
  documentAnalysisInstructions,
  documentAnalysisVersion,
} from "./document-analysis-instructions";
import {
  documentAnalysisSchema,
  validateDocumentAnalysis,
} from "./document-analysis-schema";

/**
 * Scoped file and accounting catalog supplied by the durable document worker.
 */
export const documentAnalysisProtocolVersion = 2;

/** Scoped document bytes, frozen model and admission estimates supplied by the host. */
export interface DocumentAnalysisInput {
  model: string;
  estimatedInput: number;
  /** PDF page/image count supplied by scoped preparation, also used for IPM admission. */
  images: number;
  uploadedAt?: string;
  allowIlsCandidate?: boolean;
  renderedPages?: readonly Uint8Array[];
  beforeAnalyze?: () => Promise<void>;
  bytes: Uint8Array;
  mimeType: string;
  catalog: readonly {
    categoryName: string;
    subCategoryName: string;
    taxPercent: number;
    vatPercent: number;
    isEquipment: boolean;
  }[];
  gmailPolicy: boolean;
  maxOutputTokens: number;
  signal?: AbortSignal;
}

const canCheckCurrency = (
  input: DocumentAnalysisInput,
  result: Parameters<typeof canSuggestIls>[0]
) =>
  input.allowIlsCandidate === true &&
  !input.gmailPolicy &&
  canSuggestIls(result);

const currencySource = (candidate: boolean, currency: string | null) => {
  if (candidate) {
    return "inferred";
  }

  return currency === null ? null : "printed";
};

/**
 * Single paid generation under the worker's retry and persistence lifecycle.
 * @param input - Scoped file and reserved output budget.
 * @param model - Host-provided model, replaceable by an offline test provider.
 * @returns Validated extraction or retained unresolved evidence.
 */
export const analyzeDocument = async (
  input: DocumentAnalysisInput,
  model: LanguageModel = createOpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    fetch: createQuotaFetch("background", {
      beforeSend: input.beforeAnalyze,
      requestTimeoutMs: 45_000,
      estimate: { inputTokens: input.estimatedInput, images: input.images },
    }),
  })(modelId(input.model, "frozen OCR model"))
) => {
  if (
    !Number.isSafeInteger(input.maxOutputTokens) ||
    input.maxOutputTokens < 1
  ) {
    throw new Error("INVALID_OUTPUT_BUDGET");
  }

  const catalog = input.catalog.toSorted((a, b) =>
    `${a.categoryName}\0${a.subCategoryName}`.localeCompare(
      `${b.categoryName}\0${b.subCategoryName}`
    )
  );

  const response = await generateText({
    model,
    maxRetries: 0,
    maxOutputTokens: input.maxOutputTokens,
    // The transport starts the 45s budget after quota/source preparation.
    // The host's round cancellation still covers the entire operation.
    abortSignal: input.signal,
    providerOptions: { openai: { store: false, reasoningEffort: "low" } },
    instructions:
      documentAnalysisInstructions +
      (input.gmailPolicy ? GMAIL_POLICY_RULES : ""),
    output: Output.object({ schema: toStandardSchema(documentAnalysisSchema) }),
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: JSON.stringify(
              catalog.map((entry, index) => [
                index,
                entry.categoryName,
                entry.subCategoryName,
              ])
            ),
          },
          ...(input.renderedPages !== undefined &&
          input.renderedPages.length > 0
            ? input.renderedPages.map((image) => ({
                type: "file" as const,
                data: image,
                mediaType: "image/png",
              }))
            : [
                {
                  type: "file" as const,
                  data: input.bytes,
                  mediaType: input.mimeType,
                },
              ]),
        ],
      },
    ],
  });

  const decoded = Schema.decodeUnknownSync(documentAnalysisSchema)(
    response.output
  );

  const providerRequestId =
    response.finalStep.response.headers?.["x-request-id"] ??
    response.finalStep.response.id;

  const usage = {
    input: response.usage.inputTokens ?? 0,
    output: response.usage.outputTokens ?? 0,
    cacheRead: response.usage.inputTokenDetails?.cacheReadTokens ?? 0,
  };

  const result = {
    ...decoded,
    invoices: decoded.invoices.map((row) => ({
      ...row,
      payment_card_last4: /^\d{4}$/u.test(row.payment_card_last4 ?? "")
        ? row.payment_card_last4
        : null,
    })),
  };

  const candidate = canCheckCurrency(input, result);

  const checked = candidate
    ? {
        ...result,
        invoices: result.invoices.map((row) => ({ ...row, currency: "ILS" })),
      }
    : result;

  try {
    validateDocumentAnalysis(checked, catalog.length, input.uploadedAt);

    if (
      result.reason === "decorative_image" &&
      !["image/png", "image/jpeg"].includes(input.mimeType)
    ) {
      throw new Error("DOCUMENT_ANALYSIS_CONFLICTING_MEDIA");
    }
  } catch (error) {
    return {
      invoices: null,
      intakeDecision: "uncertain" as const,
      rawResponse: JSON.stringify(result),
      usage,
      providerRequestId,
      technicalCode:
        error instanceof Error ? error.message : "DOCUMENT_ANALYSIS_INVALID",
      analysisVersion: documentAnalysisVersion,
    };
  }

  if (result.decision === "uncertain") {
    return {
      invoices: null,
      intakeDecision: "uncertain" as const,
      rawResponse: JSON.stringify(result),
      usage,
      providerRequestId,
      decisionReason: result.reason,
      technicalCode: "DOCUMENT_ANALYSIS_UNCERTAIN",
      analysisVersion: documentAnalysisVersion,
    };
  }

  const invoices = checked.invoices.map(({ catalog_index, ...row }) => {
    const entry = catalog_index === null ? undefined : catalog[catalog_index];

    return {
      ...row,
      currency_source: currencySource(candidate, row.currency),
      category: entry?.categoryName ?? null,
      sub_category: entry?.subCategoryName ?? null,
      tax_percent: entry?.taxPercent ?? null,
      vat_percent: entry?.vatPercent ?? null,
      is_equipment: entry?.isEquipment ?? null,
    };
  });

  if (candidate) {
    // Only the scoped host can corroborate this suggestion. No ordinary
    // consumer sees a payable invoice or a default currency here.
    return {
      invoices: null,
      ilsCandidate: invoices[0],
      intakeDecision: "uncertain" as const,
      rawResponse: JSON.stringify(result),
      usage,
      providerRequestId,
      technicalCode: "DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED",
      analysisVersion: documentAnalysisVersion,
    };
  }

  return {
    invoices,
    // Keep the strict two-key host envelope for downstream deletion checks.
    decisionReason: result.reason,
    rawResponse: JSON.stringify({ decision: result.decision, invoices }),
    intakeDecision: result.decision,
    usage,
    providerRequestId,
    analysisVersion: documentAnalysisVersion,
  };
};
