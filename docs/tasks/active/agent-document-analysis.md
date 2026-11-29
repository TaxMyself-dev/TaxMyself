# Agent document analysis

- Status: PUSHED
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

## Main delivery, 2026-11-29

- Elazar explicitly authorized integration and push, keeping Claude active.
- Dedicated manager branch: codex/integration-document-ai. The historical
  codex/integration branch contains unrelated work and is preserved.
- Original feature commit: b83f46d6. Rebased without conflicts onto main
  1f3c043a after the concurrent category UI delivery advanced the baseline.
- Main's untracked outputs/keepintax_pricing_features/ is preserved with
  Elazar's explicit approval; the feature tree's unrelated architecture README
  change is excluded. No environment files are delivered.
- Main local port verification: frontend start-local.js --print-config gives
  4200 and http://localhost:3000/; backend start-watch.js --print-config gives
  3000. Reviewed Angular development serve, package startup scripts, .vscode
  configuration and relevant process variables; no port override was found.
- Claude remains the default provider/model. Local feature configuration is
  anthropic / claude-sonnet-4-6; main has no document provider/model override.
  Production configuration, queue state and credentials are not accessed.
- Backend domain/infrastructure tier: independent npm installs in the clean
  integration worktree; focused provider/agent tests, typecheck and both builds.
  Frontend code is unchanged by this feature; the baseline records its own
  successful frontend verification. No schema or authorization change.
- Integration checks (Node 24.22.1):
  - Agent: node node_modules/vitest/vitest.mjs run --project unit
    tests/src/agent/tools/documents/document-analysis.test.ts: 11/11, exit 0.
  - Agent: node node_modules/typescript/bin/tsc6 --noEmit: exit 0.
  - Agent: node scripts/build-agent.ts: exit 0 after retrying the sandbox's
    parent-directory read denial with elevated filesystem access.
  - Backend: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath
    src/document-ai/agent-document.provider.spec.ts
    src/document-ai/anthropic-document.provider.spec.ts: 16/16, exit 0.
  - Backend: node node_modules/@nestjs/cli/bin/nest.js build: exit 0.
  - npm ci --legacy-peer-deps --no-audit --no-fund completed in both packages.
    npm's Windows launcher used Node 22.22.2 and emitted existing engine and
    deprecation warnings; validation explicitly used Node 24.22.1.
  - Complete feature diff and git show --check reviewed; environment files,
    dependencies, generated output and unrelated user changes are excluded.
    Topic documentation already matches the implementation. No new Markdown
    links were added in this integration record.
- Source delivery: main was fast-forwarded and pushed atomically with
  codex/integration-document-ai at fa36c65e; local main, origin/main and both
  live remote refs were verified equal. Before delivery the candidate was
  rebased over main's documentation-only 9f5399aa; backend and frontend trees
  stayed byte-identical to the tested candidate, so checks were not repeated.
  Main ports were rechecked immediately before the fast-forward.
- GitHub reported existing repository dependency advisories during push;
  no dependency versions changed. This was source delivery only: no production
  deployment, service restart, provider switch, live extraction or DB access.
- The original feature worktree remains because it contains the user's
  unrelated architecture README edit and local environment configuration.
