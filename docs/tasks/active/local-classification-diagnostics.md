# Automatic private classification diagnostics in local DEV

- Status: WORKER_COMPLETE
- Branch: codex/local-classification-diagnostics
- Base: efac327f792b62ae4198644212c6808e79586c18 (reviewed local main)
- Scope: the existing diagnostic writer, its focused tests and operating guide.
- Acceptance: all identified owners and businesses on local DEV, no per-account configuration, no Cloud Run, production or test output, and no live classification or reset.
- Verification from backend: `npm test -- --runInBand --runTestsByPath src/auto-classification/classification-telemetry.spec.ts` passed 6/6 including multi-scope file assertions, routine log separation and environment gates.
- Isolated smoke via `node -r ts-node/register/transpile-only` used the telemetry module alone, temporary LOCALAPPDATA and synthetic background events. All five JSONL rows shared the expected run and group. New directory/file modes were 0700/0600.
- No API server, database operation, provider request, or live worker test. No schema or classification policy change. Private files now include all scopes handled on this worker. See docs/features/assistant-auto-classification.md for location and cleanup.
- Integration and deployment pending explicit approval. Only workers running the change produce the new behavior.
