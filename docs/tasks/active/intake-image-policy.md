# intake-image-policy — conservative filtering of decorative mail images

- W3, codex/intake-image-policy, owner shmuel-intake-image-policy-3012, manager /root.
- Base dd8a85f631bf1eee51b247e499231cddfe3cdf9c. Worker delivery recorded by manager.
- Scope approved by Shmuel. Local branch only. No integration, push, deployment or data changes.

## Outcome and acceptance

- Generated image names plus validated geometry can filter fresh attachments before Drive/AI. Byte size or a generic filename alone do not activate the new rule. Accounting context narrows the check. Keep ambiguous files and recovery paths.
- OpenAI document-analysis-v2 distinguishes standalone graphics from ambiguous and unreadable documents with a bounded reason. Preserve strict successful mail envelopes, six document types, unknown-result handling and existing deletion protections.
- No schema, new dependency, permissions or accounting changes. No mailbox, external AI or live database calls by this worker. No historical cleanup. Staged admin diagnostics remain independent.

## Focused verification

Backend service and agent contract checks, all exited 0 on the final code. From backend:

```sh
npm test -- --runInBand --runTestsByPath src/integrations/utils/email-image-asset.spec.ts src/email-intake/attachment-rejected.spec.ts src/integrations/services/gmail-reader.service.spec.ts src/documents/gmail-document-policy.spec.ts src/documents/gmail-extraction-prompt.spec.ts src/document-ai/openai-document.provider.spec.ts src/email-intake/email-processing.spec.ts
cd agent
npm run check -- src/agent/tools/documents/{analyze-document,document-analysis-instructions,document-analysis-schema}.ts tests/src/agent/tools/documents/document-analysis.test.ts
npm test -- tests/src/agent/tools/documents/document-analysis.test.ts
npm run typecheck
npm run build
```

Jest 7 suites, 113 tests passed, 99.411 s. Agent 16 mock tests passed, 2.49 s. Initial test-only style findings fixed. Focused lint clean. Typecheck emitted 14 nonblocking Effect suggestions, including existing number schemas and decodeUnknownSync. Agent bundle built for the shared policy import. No unrelated full suites or release checks. No live model accuracy claim. Unusually small real images with generated filenames may match the heuristic. Originals remain in the mailbox.

## Handoff

Changed backend mail scan, shared image filter, legacy reader, logging label, agent instructions/schema/tool and Gmail rules, regression tests, email-intake AGENTS and agent GUIDE. See the containing commit for exact paths. No active worker server, demo or hold. Manager owns review, release and all integration gates.
