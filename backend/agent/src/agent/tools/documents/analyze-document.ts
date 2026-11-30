// KeepInTax background tool. The document worker supplies scoped bytes/catalog.
// No conversation, user memory or chat tool loop is loaded for extraction.
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import type { LanguageModel } from "ai";
import { Schema } from "effect";

import { KEEPINTAX_AGENT_MODEL_ID } from "../../../../../src/agent-harness/agent-model.config";
import { GMAIL_POLICY_PROMPT } from "../../../../../src/documents/gmail-document-policy";
import { toStandardSchema } from "../../../../backend/shared/schema/standard-schema";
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
export interface DocumentAnalysisInput {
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
  estimatedOutput: number;
  signal?: AbortSignal;
}

/**
 * Single paid generation under the worker's retry and persistence lifecycle.
 * @param input - Scoped file and reserved output budget.
 * @param model - Host-provided model, replaceable by an offline test provider.
 * @returns Validated extraction or retained unresolved evidence.
 */
export const analyzeDocument = async (
  input: DocumentAnalysisInput,
  model: LanguageModel = createOpenAI({ apiKey: process.env.OPENAI_API_KEY })(
    KEEPINTAX_AGENT_MODEL_ID
  )
) => {
  if (
    !Number.isSafeInteger(input.estimatedOutput) ||
    input.estimatedOutput < 1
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
    maxOutputTokens: input.estimatedOutput,
    abortSignal: AbortSignal.any([
      AbortSignal.timeout(45_000),
      ...(input.signal ? [input.signal] : []),
    ]),
    providerOptions: { openai: { store: false, reasoningEffort: "low" } },
    instructions:
      documentAnalysisInstructions +
      (input.gmailPolicy ? GMAIL_POLICY_PROMPT : ""),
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
          { type: "file", data: input.bytes, mediaType: input.mimeType },
        ],
      },
    ],
  });

  const result = Schema.decodeUnknownSync(documentAnalysisSchema)(
    response.output
  );

  const usage = {
    input: response.usage.inputTokens ?? 0,
    output: response.usage.outputTokens ?? 0,
    cacheRead: response.usage.inputTokenDetails?.cacheReadTokens ?? 0,
  };

  try {
    validateDocumentAnalysis(result, catalog.length);
  } catch (error) {
    return {
      invoices: null,
      intakeDecision: "uncertain" as const,
      rawResponse: JSON.stringify(result),
      usage,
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
      technicalCode: "DOCUMENT_ANALYSIS_UNCERTAIN",
      analysisVersion: documentAnalysisVersion,
    };
  }

  const invoices = result.invoices.map(({ catalog_index, ...row }) => {
    const entry = catalog_index === null ? undefined : catalog[catalog_index];

    return {
      ...row,
      category: entry?.categoryName ?? null,
      sub_category: entry?.subCategoryName ?? null,
      tax_percent: entry?.taxPercent ?? null,
      vat_percent: entry?.vatPercent ?? null,
      is_equipment: entry?.isEquipment ?? null,
    };
  });

  return {
    invoices,
    rawResponse: JSON.stringify({ decision: result.decision, invoices }),
    intakeDecision: result.decision,
    usage,
    analysisVersion: documentAnalysisVersion,
  };
};
