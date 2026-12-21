# Staged email verification — 2026-12-10

Branch: codex/email-import-fixes; base 898792fa. All changes remain local; no main integration, push or deployment.

## Final evidence

- Backend final affected-boundary run: 4 suites / 78 tests passed (exit 0). Command: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/email-pipeline.spec.ts src/email-intake/email-pipeline-completion.spec.ts src/email-intake/email-outcome-persistence.spec.ts src/document-ai/document-ai.worker.spec.ts.
- Earlier direct-consumer regression: 6 suites / 134 tests passed. This preceded the last completion gate: it is reused evidence for unchanged consumers, not a full final-revision run. The directly changed boundaries were rerun above.
- Frontend final combined run: 54/54 passed, including existing Gmail settings/state/message consumers and the new real-component visual fixture. Command: ng test --watch=false --karma-config=karma.pipeline-visual.conf.cjs --ts-config=tsconfig.pipeline-visual-spec.json with explicit includes for email-pipeline.visual.spec.ts, email-pipeline.component.spec.ts, gmail-integration.component.spec.ts, gmail-sync-state.spec.ts and email-sync-messages.spec.ts.
- Geometry at 1280 and 375: positive control sizes, no intersecting controls, no document horizontal overflow. Screenshots reviewed from the same Karma session. The harness status overlay is not product UI.
- Nest build passed on final application source. Angular production build passed (initial bundle 3.19 MB; budget/CommonJS warnings retained, no thresholds relaxed).
- Exact times, sessions, commands, logs and source SHA-256 values are in ignored .local-ai-dev/pipeline-verification/record.json and adjacent logs.

## Acceptance covered

ID-only and metadata-only boundaries; attachments without links/PDF/Drive/AI; source skips; durable pre-attempt link reservation; bounded pools and temporary bytes; exact-hash inspection reuse; held storage and queue work; frozen continuation; source/lease/owner fences; delegation/impersonation rejection; original safe cause codes; no separate telemetry connection under a fenced transaction; saved AI result retained until explicit finalization; existing-result adoption and acknowledgement-loss idempotency; cancellation marker width and exclusion from ordinary status recomputation; disconnected UI and diagnostic export.

## Corrections during verification

The initial UI fixture lacked Router and was corrected without weakening assertions. The first visual attempt hit Karma's hidden body; it was exposed only in the disposable fixture. The cancellation contract test caught an overlong state marker; it was shortened while retaining its excluded prefix. The final success statements above use the corrected runs. One shell orchestration failed before launching checks; it was replaced by file-based commands and never treated as application success.

## Limits and activation

No real mailbox, Drive mutation, AI charge, live DEV schema change or production access occurred in this implementation task. Local Docker's Linux engine was unavailable; real-MySQL DDL/transaction integration is therefore not claimed. [The additive schema](email-staged-pipeline.schema.sql) is prepared for review only. Three tables and EMAIL_PIPELINE_ENABLED=true are required before the Settings panel can start staged work. Existing ordinary pulls remain the default.

The new path intentionally separates phases and includes durable debug checkpoints and an idle scheduler; its duration is not equivalent to an optimized overlapping production pull. No claim of reaching the one-to-two-minute goal is made. See [feature and operational behavior](email-staged-pipeline.md).

Backend implementation commit: 21df3aed. The frontend and this report are committed separately on the same branch.
