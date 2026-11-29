import { AgentDocumentProvider } from "./agent-document.provider";
import { loadAgentBundle } from "../agent-harness/agent-bundle-loader";
import { KEEPINTAX_AGENT_MODEL_ID } from "../agent-harness/agent-model.config";
jest.mock("../agent-harness/agent-bundle-loader", () => ({ loadAgentBundle: jest.fn() }));
const input = {
  bytes: Buffer.from("fixture"),
  mimeType: "image/png",
  catalog: [],
  gmailPolicy: false,
  estimatedInput: 100,
  estimatedOutput: 100,
};
describe("agent document provider", () => {
  const key = process.env.OPENAI_API_KEY;
  const analyzeDocument = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.OPENAI_API_KEY = "offline-test";
    (loadAgentBundle as jest.Mock).mockResolvedValue({ analyzeDocument });
  });
  afterAll(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  });
  it("refuses a model mismatch before loading", async () => {
    await expect(new AgentDocumentProvider().analyze(input, "wrong")).rejects.toMatchObject({
      code: "PROVIDER_MODEL_MISMATCH",
    });
    expect(loadAgentBundle).not.toHaveBeenCalled();
  });
  it("rechecks blocked senders before calling the agent", async () => {
    await expect(
      new AgentDocumentProvider().analyze(
        {
          ...input,
          beforeAnalyze: async () => {
            throw new Error("EMAIL_SENDER_BLOCKED");
          },
        },
        KEEPINTAX_AGENT_MODEL_ID,
      ),
    ).rejects.toMatchObject({ code: "EMAIL_SENDER_BLOCKED" });
    expect(analyzeDocument).not.toHaveBeenCalled();
  });
  it.each([500, undefined])("does not retry an ambiguous paid outcome %s", async (statusCode) => {
    analyzeDocument.mockRejectedValueOnce({ statusCode });
    await expect(
      new AgentDocumentProvider().analyze(input, KEEPINTAX_AGENT_MODEL_ID),
    ).rejects.toThrow("AI_UNKNOWN_OUTCOME");
    expect(analyzeDocument).toHaveBeenCalledTimes(1);
  });
  it("allows the worker to retry confirmed rate limits", async () => {
    analyzeDocument.mockRejectedValueOnce({ statusCode: 429 });
    await expect(
      new AgentDocumentProvider().analyze(input, KEEPINTAX_AGENT_MODEL_ID),
    ).rejects.toMatchObject({ code: "RATE_LIMIT" });
  });
  it("retains invalid financial evidence on email intake", async () => {
    const outcome = {
      invoices: null,
      intakeDecision: "uncertain",
      rawResponse: "{}",
      technicalCode: "DOCUMENT_ANALYSIS_VAT_MISMATCH",
    };
    analyzeDocument.mockResolvedValueOnce(outcome);
    await expect(
      new AgentDocumentProvider().analyze(
        { ...input, gmailPolicy: true },
        KEEPINTAX_AGENT_MODEL_ID,
      ),
    ).resolves.toEqual(outcome);
  });
  it("applies the existing six-type Gmail decision parser", async () => {
    analyzeDocument.mockResolvedValueOnce({
      invoices: [],
      rawResponse: '{"decision":"accounting","invoices":[{"document_type":"contract"}]}',
    });
    await expect(
      new AgentDocumentProvider().analyze(
        { ...input, gmailPolicy: true },
        KEEPINTAX_AGENT_MODEL_ID,
      ),
    ).resolves.toMatchObject({ invoices: null, intakeDecision: "uncertain" });
  });
});
