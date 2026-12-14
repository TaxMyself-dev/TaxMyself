# Initial classification: task3

Base: d615067a364b2b3b09505b58cad1d5ed082a6727. Branch codex/classification-start.
Scope: one owner, immediate dispatch, existing-data reuse with proven coverage,
rolling current+two-month date scope and continuous bounded approved batches.
No group-size/model/prompt changes, no map prewarming or shared-read optimization.

Acceptance: exact-owner wake; duplicate/global-lock safety; date filter before LIMIT
and write guard; next batch without scheduler wait; range/source proof required
for cached collection; fallback for uncertainty; existing protected write gates.

Verification plan: small pure window/coverage diagnostic, focused dispatch and
preview/experiment and sync reliability regressions; scoped collection/component
and rendering tests (no layout changes); Nest and Angular production builds serially.
No paid model calls or DB writes required for this technical step. Logs and revision
state recorded in the chat workspace deliverables/classification-task3-verification.md.
Not integrated into main; local feature commit only after verification.

## Completed local verification

- Window/coverage diagnostic:2 suites,3 tests pass.
- Backend focused dispatch/preview/experiment/sync reliability:4 suites,86 tests pass.
- Frontend first focused run:49 pass, including unchanged rendering test.
- After post-pull wake correction:50 collection/component tests pass; unchanged rendering evidence reused from previous run. Not one monolithic final-revision run.
- Nest build:pass,exit0.
- Angular production build:pass,exit0,271315ms,hash e7408ba26dfe83b0. Warnings on untouched style/initial budgets, CommonJS dependencies and an unused import; no thresholds changed.
- Exact diff whitespace check:pass. No schema or accounting-policy changes; added optional sync-status coverage field. No model/prompt/group-size changes. No real provider/model calls, data writes, main integration or push during task3.

Known limits:coverage proof is process-local,so restart/replica miss or cache-only/skipped status conservatively pulls again. Ordinary non-experiment banking pulls retain their existing yearly window; approved classification alone is rolling current+two months. DEV timing new runs use rolling dates; old journals retain frozen ranges. Post-pull wake depends on current-tab collection observation; persisted15-second scheduler remains reload/restart recovery. Actual end-to-end time/saved accounting behavior on live DEV has not been remeasured in this technical step.
