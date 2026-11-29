# Agent document analysis

- Status: WORKER_COMPLETE
- Worktree/branch: eharel-branch-1
- Base commit: def9c1cc74ad1a9da84e98aab567c47c2039c098
- Existing unrelated change: docs/architecture/README.md, preserved.

## Business outcome

Build the agent's automatic document extraction tool, with editable instructions
for currency, inclusive/exclusive VAT and mixed taxable/exempt totals. Reuse the
durable document worker and its existing intake completion contracts.

## Acceptance criteria

- Dedicated versioned instruction file and strict structured output.
- Catalog indices reduce prompt/output tokens; server supplies catalog accounting values.
- Deterministic validation catches unknown currencies and inconsistent VAT totals.
- Registered worker adapter invokes the exported ESM agent tool with cancellation.
- Offline tests cover extraction contract, source checks and paid-outcome recovery.

## Scope and verification

Backend domain/infrastructure tier. Agent typecheck, focused Vitest, bundle,
focused provider Jest and Nest build. No schema changes. Activation requires
DOCUMENT_AI_PROVIDER=agent, DOCUMENT_AI_MODEL matching KEEPINTAX_AGENT_MODEL_ID,
and a separately measured OpenAI capacity group. Existing environment and queued
jobs are not migrated by this implementation. No production or paid model calls.

Accuracy, latency, token use and cost on real documents remain to be measured.
The existing source-specific Gmail decision parser remains authoritative.

Dependency bootstrap: plain npm ci failed on existing peer-dependency lockfile
resolution; retry uses npm ci --legacy-peer-deps without modifying the lockfile.

## Verification results

- Agent focused Vitest: 11 passed (document-analysis.test.ts).
- Nest provider Jest: 16 passed across agent and Anthropic provider suites.
- Agent TypeScript 6 (`node node_modules/typescript/bin/tsc6 --noEmit`): passed.
  The installed alias exposes tsc6, so the binary was invoked explicitly.
- Nest build: passed.
- Agent bundle (`node scripts/build-agent.ts`): passed after sandbox read denial
  was resolved by an escalated build. Existing postinstall generated i18n first.
- `git diff --check`: passed.
- Focused type-aware Oxlint and formatting: passed.
- Live extraction/evals: not run; no claim of measured accuracy or token savings.
- npm reported 25 existing dependency vulnerabilities during installation.
  No dependency manifests or lockfiles changed.
