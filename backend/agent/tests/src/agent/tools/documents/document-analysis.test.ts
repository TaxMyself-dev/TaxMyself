import { MockLanguageModelV4 } from "ai/test";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { analyzeDocument } from "../../../../../src/agent/tools/documents/analyze-document";
import {
  documentAnalysisSchema,
  validateDocumentAnalysis,
} from "../../../../../src/agent/tools/documents/document-analysis-schema";
import type { DocumentAnalysis } from "../../../../../src/agent/tools/documents/document-analysis-schema";

const row = {
  document_type: "invoice" as const,
  supplier: "Example",
  supplier_id: null,
  issuer_address: null,
  issuer_country: null,
  foreign_currency_evidence: null,
  recipient_name: null,
  recipient_tax_id: null,
  recipient_address: null,
  recipient_email: null,
  recipient_phone: null,
  recipient_identity_evidence: null,
  date: "2026-11-29",
  date_uncertain: false,
  payment_card_last4: null,
  printed_vat_rate: null,
  rounding_amount: null,
  rounding_evidence: null,
  invoice_number: "123",
  allocation_number: null,
  amount: 168,
  vat: 18,
  amount_before_vat: 150,
  vat_taxable_base: 100,
  vat_exempt_amount: 50,
  currency: "USD",
  catalog_index: 0,
  description: "Supplies",
};

const result = (changes = {}) => ({
  decision: "accounting" as const,
  reason: "recognized_document" as const,
  invoices: [{ ...row, ...changes }],
});

const input = {
  model: "frozen-test-model",
  images: 1,
  estimatedInput: 500,
  bytes: new Uint8Array([1]),
  mimeType: "image/png",
  gmailPolicy: false,
  maxOutputTokens: 4096,
  catalog: [
    {
      categoryName: "Office",
      subCategoryName: "Supplies",
      taxPercent: 80,
      vatPercent: 50,
      isEquipment: false,
    },
  ],
};

const modelFor = (output: DocumentAnalysis) =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(output) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: {
          total: 600,
          noCache: 500,
          cacheRead: 100,
          cacheWrite: 0,
        },
        outputTokens: { total: 80, text: 80, reasoning: 0 },
      },
      warnings: [],
    },
  });

describe("document analysis evidence", () => {
  it("identifies standalone graphics without weakening the host envelope", async () => {
    const model = modelFor({
      decision: "not_accounting",
      reason: "decorative_image",
      invoices: [],
    });

    const output = await analyzeDocument(
      { ...input, gmailPolicy: true },
      model
    );

    expect(output).toMatchObject({
      analysisVersion: "document-analysis-v4",
      intakeDecision: "not_accounting",
      decisionReason: "decorative_image",
      invoices: [],
    });
    expect(JSON.parse(output.rawResponse)).toStrictEqual({
      decision: "not_accounting",
      invoices: [],
    });
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain(
      "even without readable text"
    );
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it.each(["ambiguous", "unreadable"] as const)(
    "retains a possible receipt and records why it is %s",
    async (reason) => {
      const model = modelFor({ decision: "uncertain", reason, invoices: [] });

      const output = await analyzeDocument(
        { ...input, gmailPolicy: true },
        model
      );

      expect(output).toMatchObject({
        invoices: null,
        decisionReason: reason,
        technicalCode: "DOCUMENT_ANALYSIS_UNCERTAIN",
      });
      expect(JSON.parse(output.rawResponse)).toMatchObject({ reason });
    }
  );

  it.each([
    ["ambiguous", "image/jpeg"],
    ["decorative_image", "application/pdf"],
  ] as const)(
    "rejects contradictory negatives for %s in %s",
    async (reason, mimeType) => {
      const model = modelFor({
        decision: "not_accounting",
        reason,
        invoices: [],
      });

      const output = await analyzeDocument(
        { ...input, mimeType, gmailPolicy: true },
        model
      );

      expect(output).toMatchObject({
        invoices: null,
        intakeDecision: "uncertain",
      });
      expect(output.technicalCode).toContain("CONFLICTING");
    }
  );

  it("accepts mixed VAT in the original currency", () => {
    expect(() => {
      validateDocumentAnalysis(result(), 1);
    }).not.toThrow();
  });

  it.each([
    [{ currency: null }, "CURRENCY_UNRESOLVED"],
    [{ vat: 25.63 }, "VAT_MISMATCH"],
    [{ amount_before_vat: 100 }, "VAT_MISMATCH"],
    [{ vat_exempt_amount: null }, "INCOMPLETE_VAT_SPLIT"],
    [{ catalog_index: 3 }, "INVALID_CATALOG"],
    [{ date: "2026-02-30" }, "INVALID_DATE"],
  ])("rejects %j", (changes, code) => {
    expect(() => {
      validateDocumentAnalysis(result(changes), 1);
    }).toThrow(code);
  });

  it("keeps unknown VAT distinct from zero", () => {
    expect(() => {
      validateDocumentAnalysis(
        result({
          vat: null,
          amount_before_vat: null,
          vat_taxable_base: null,
          vat_exempt_amount: null,
        }),
        1
      );
    }).not.toThrow();
    expect(() => {
      validateDocumentAnalysis(
        result({
          vat: 0,
          amount_before_vat: 168,
          vat_taxable_base: 0,
          vat_exempt_amount: 168,
        }),
        1
      );
    }).not.toThrow();
  });

  it("rejects malformed model output", () => {
    expect(() => {
      Schema.decodeUnknownSync(documentAnalysisSchema)({
        invoices: [{ amount: "168" }],
      });
    }).toThrow(/decision/u);
  });

  it("copies accounting treatment from catalog and sends only names", async () => {
    const model = modelFor(result());
    const output = await analyzeDocument(input, model);

    expect(output.invoices?.[0]).toMatchObject({
      currency: "USD",
      tax_percent: 80,
      vat_percent: 50,
      category: "Office",
    });
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(model.doGenerateCalls[0]).toMatchObject({
      maxOutputTokens: 4096,
      providerOptions: { openai: { store: false } },
    });
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain(
      "Office"
    );
    expect(output.usage).toMatchObject({
      input: 600,
      output: 80,
      cacheRead: 100,
    });
  });

  it("retains inconsistent evidence for review without another model call", async () => {
    const model = modelFor(result({ vat: 30 }));

    const output = await analyzeDocument(
      { ...input, gmailPolicy: true, mimeType: "application/pdf" },
      model
    );

    expect(output).toMatchObject({
      invoices: null,
      intakeDecision: "uncertain",
      technicalCode: "DOCUMENT_ANALYSIS_VAT_MISMATCH",
    });
    expect(output.rawResponse).toContain('"vat":30');
    expect(model.doGenerateCalls).toHaveLength(1);
  });
});

describe("invoice evidence v3", () => {
  const basic = { vat_taxable_base: null, vat_exempt_amount: null };

  const check = (values: Partial<DocumentAnalysis["invoices"][number]>) => {
    validateDocumentAnalysis(result({ ...basic, ...values }), 1, "2026-12-30");
  };

  const rounded = {
    amount_before_vat: 4109.14,
    vat: 739.65,
    amount: 4849,
    printed_vat_rate: 18,
    rounding_amount: 0.21,
    rounding_evidence: "עיגול סכומים הנחה -0.21",
  };

  it("reconciles an explicit inverted discount and preserves copied amounts", () => {
    expect(() => {
      check(rounded);
    }).not.toThrow();
    expect(() => {
      check({
        ...rounded,
        amount: 4848.58,
        rounding_amount: -0.21,
        rounding_evidence: "עיגול -0.21",
      });
    }).not.toThrow();
  });

  it("rejects unsupported rounding", () => {
    expect(() => {
      check({ ...rounded, rounding_amount: null });
    }).toThrow(/VAT_MISMATCH/u);
    expect(() => {
      check({ ...rounded, rounding_evidence: "total 0.21" });
    }).toThrow(/ROUNDING/u);
    expect(() => {
      check({ ...rounded, rounding_evidence: "עיגול 0.31" });
    }).toThrow(/ROUNDING/u);
    expect(() => {
      check({ ...rounded, rounding_evidence: "עיגול -0.21" });
    }).toThrow(/ROUNDING/u);
  });

  it("rejects a consistent but misread cents column and respects mixed tax", () => {
    expect(() => {
      check({
        amount: 442,
        amount_before_vat: 375,
        vat: 67,
        printed_vat_rate: 18,
      });
    }).toThrow(/RATE_MISMATCH/u);
    expect(() => {
      check({
        amount: 442.5,
        amount_before_vat: 375,
        vat: 67.5,
        printed_vat_rate: 18,
      });
    }).not.toThrow();
    expect(() => {
      validateDocumentAnalysis(result({ printed_vat_rate: 18 }), 1);
    }).not.toThrow();
  });

  it("flags date evidence without guessing a replacement", () => {
    for (const date of ["2023-12-14", "2013-10-26", "2027-02-14"]) {
      const record = result({ date });
      expect(() => {
        validateDocumentAnalysis(record, 1, "2026-12-30");
      }).toThrow(/DATE_REVIEW/u);
      expect(record.invoices[0]?.date).toBe(date);
    }

    expect(() => {
      validateDocumentAnalysis(result({ date_uncertain: true }), 1);
    }).toThrow(/DATE_UNCERTAIN/u);
    expect(() => {
      validateDocumentAnalysis(
        result({ date: "2025-01-12", document_type: "credit_invoice" }),
        1,
        "2026-12-30"
      );
    }).not.toThrow();
    expect(() => {
      validateDocumentAnalysis(result({ date: null }), 1);
    }).toThrow(/MISSING_FIELDS/u);
  });

  it("keeps an unresolved currency for review without silently using ILS", async () => {
    const output = await analyzeDocument(
      input,
      modelFor(result({ currency: null }))
    );

    expect(output.technicalCode).toBe("DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED");
    expect(
      Schema.decodeUnknownSync(documentAnalysisSchema)(
        JSON.parse(output.rawResponse)
      ).invoices[0]
    ).toMatchObject({
      currency: null,
      amount: 168,
    });
    expect(output.invoices).toBeNull();
  });

  it("retains buyer evidence for email and discards invalid card identifiers", async () => {
    const output = await analyzeDocument(
      { ...input, gmailPolicy: true },
      modelFor(
        result({
          recipient_identity_evidence: "לכבוד לקוח",
          payment_card_last4: "12345678",
        })
      )
    );

    expect(output.invoices?.[0]).toMatchObject({
      recipient_identity_evidence: "לכבוד לקוח",
      payment_card_last4: null,
    });
    expect(output.rawResponse).not.toContain("12345678");
  });

  it("accepts an explicitly printed negative rounding discount only at the exact cent", () => {
    const sample = result({
      amount: 119,
      vat: 18,
      amount_before_vat: 100.8,
      vat_taxable_base: null,
      vat_exempt_amount: null,
      rounding_amount: -0.2,
      rounding_evidence: "עיגול סכומים -0.20",
    });

    expect(() => {
      validateDocumentAnalysis(sample, 1);
    }).not.toThrow();
    expect(sample.invoices[0]?.rounding_amount).toBeCloseTo(-0.2);
    expect(() => {
      validateDocumentAnalysis(
        result({ ...sample.invoices[0], amount: 119.01 }),
        1
      );
    }).toThrow(/VAT_MISMATCH/u);
  });

  it("sends all raster pages once instead of including the original PDF", async () => {
    const model = modelFor(result());
    await analyzeDocument(
      {
        ...input,
        mimeType: "application/pdf",
        images: 2,
        renderedPages: [new Uint8Array([1]), new Uint8Array([2])],
      },
      model
    );
    const prompt = JSON.stringify(model.doGenerateCalls[0]?.prompt);
    expect(prompt.match(/image\/png/gu)).toHaveLength(2);
    expect(prompt).not.toContain("application/pdf");
    expect(model.doGenerateCalls).toHaveLength(1);
  });
});

describe("rounding with adjacent discounts", () => {
  const invoice = {
    vat_exempt_amount: null,
    vat_taxable_base: null,
    amount_before_vat: 100,
    amount: 118.2,
    vat: 18,
    printed_vat_rate: 18,
    rounding_amount: 0.2,
  };

  it("counts the same signed discount and rounding only once", () => {
    expect(() => {
      validateDocumentAnalysis(
        result({
          ...invoice,
          rounding_evidence: "הנחה: -0.20; עיגול סכומים: -0.20",
        }),
        1
      );
    }).not.toThrow();
  });

  it.each([
    "עיגול -0.30; הנחה -0.20",
    "עיגול -0.20; עיגול -0.20",
    "עיגול -0.20; סהכ 100",
    "הנחה: -0.20; עיגול %0.20",
  ])("rejects ambiguous or unrelated evidence %s", (roundingEvidence) => {
    expect(() => {
      validateDocumentAnalysis(
        result({ ...invoice, rounding_evidence: roundingEvidence }),
        1
      );
    }).toThrow(/ROUNDING/u);
  });

  it("checks inclusive VAT independently when no net was printed", () => {
    const inclusive = {
      ...invoice,
      amount_before_vat: null,
      amount: 118,
      rounding_evidence: "עיגול: ‎-0.20; %הנחה: ‎-0.17",
    };

    expect(() => {
      validateDocumentAnalysis(result(inclusive), 1);
    }).not.toThrow();
    expect(() => {
      validateDocumentAnalysis(result({ ...inclusive, vat: 17.99 }), 1);
    }).toThrow(/ROUNDING/u);
    expect(() => {
      validateDocumentAnalysis(
        result({ ...inclusive, printed_vat_rate: null }),
        1
      );
    }).toThrow(/ROUNDING/u);
  });
});

describe("local currency evidence", () => {
  const local = {
    currency: null,
    supplier_id: "123456782",
    issuer_country: "IL",
    issuer_address: "חיפה",
    foreign_currency_evidence: false,
    printed_vat_rate: 18,
  };

  const analyze = async (changes = {}) =>
    await analyzeDocument(
      { ...input, allowIlsCandidate: true },
      modelFor(result({ ...local, ...changes }))
    );

  it("keeps an inference separate until host verification", async () => {
    const out = await analyze();
    expect(out.invoices).toBeNull();
    expect(out.ilsCandidate).toMatchObject({
      currency: "ILS",
      currency_source: "inferred",
    });
    expect(out.rawResponse).toContain('"currency":null');
  });

  it.each([
    { issuer_country: "US" },
    { issuer_address: null },
    { issuer_address: "ישראל" },
    { supplier_id: "123456789" },
    { supplier_id: "000000000" },
    { foreign_currency_evidence: true },
    { foreign_currency_evidence: null },
    { date: null },
    { printed_vat_rate: null },
    { vat: 9 },
    { document_type: "credit_invoice" },
  ])("declines insufficient or conflicting evidence %j", async (change) => {
    const out = await analyze(change);
    expect(out.ilsCandidate).toBeUndefined();
  });

  it("preserves printed foreign currency", async () => {
    const out = await analyze({ currency: "USD" });
    expect(out.invoices?.[0]).toMatchObject({
      currency: "USD",
      currency_source: "printed",
    });
  });

  it("never enables a candidate for Gmail", async () => {
    const out = await analyzeDocument(
      { ...input, allowIlsCandidate: true, gmailPolicy: true },
      modelFor(result(local))
    );

    expect(out.ilsCandidate).toBeUndefined();
  });
});
