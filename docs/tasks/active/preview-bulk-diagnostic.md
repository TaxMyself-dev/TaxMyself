# Bulk classification diagnostic — 2026-12-08
- Status: WORKER_COMPLETE
- Branch/worktree: codex/onboarding-setup / TaxMyself-onboarding-setup; base 0548649d.
- Authorization: bounded paid experiments on both DEV demos; no real classifications/profile/account/source/schema/env changes, integration/push/deployment or server restart.

## Scope and implementation
Added CLI-only bulk experiments, no app behavior change. Reuse an explicitly supplied private validated baseline map only if full snapshots/profile hashes match. Inputs captured through the current service under existing owner/AI/DEV checks; diagnostic capture deliberately stops before model send. Shared profile/map plus per-row transaction/account inputs, exact unique IDs, original validatePurpose/evidence/resource validation per row, same metered structured transport. 8192 batch output cap within existing env max versus 2000 per single; no env/model/semantic policy change. Batch-specific instructions request independent decisions and concise explanations. Thus comparison changes both transport grouping and answer verbosity; do not attribute all gains solely to concurrency. Private JS diagnostic invokes existing private transport; never expose this as a request flag.

## Commands and reports
Backend working directory:
- `node scripts/diagnose-classification-preview.cjs --bulk --cases exempt,licensed` first prototype: report 1796716240821, one fresh map charged, capture-only stop incorrectly propagated before decisions. Protected hashes unchanged. Fixed capture handling; retained failed report. This old prototype command is superseded by required --baseline-file.
- `node scripts/diagnose-classification-preview.cjs --bulk --cases exempt,licensed` on second prototype with fixed-map replay -> 1796716453285. 16 usage events: 12 singles, two groups of six, two groups of 18. Exact map replay from prior 1796687024299; later CLI requires `--baseline-file ../.test-tmp/preview-diagnostic-1796687024299.json` rather than a hardcoded path. Replayed setup is not fresh-map generation speed. Protected hashes unchanged.
- Final load command: `node scripts/diagnose-classification-preview.cjs --bulk-load --cases exempt,licensed --baseline-file ../.test-tmp/preview-diagnostic-1796716453285.json` -> 1796716617960, 12 usage events. Six 18-row calls per owner, two waves, max three concurrent calls. Protected hashes unchanged. CLI preparation/fingerprinting and captured-input preparation excluded from throughput; fresh map, HTTP/browser/Firebase overhead also excluded.

## Measured results
| Owner | Six singles summed | One call/six rows | One call/18 rows | Synthetic 108 rows, max 3 calls |
|---|---:|---:|---:|---:|
| Tamar | 33.414 s | 11.424 s | 23.496 s | 62.366 s |
| Amit | 30.831 s | 14.555 s | 26.276 s | 65.386 s |
108 per owner is SIX REPETITIONS of the same 18 expenses, new row IDs per batch, not 108 distinct real transactions or a real monthly workload. 216 total validated load outputs; no model failure/retry/observed quota sleeps in completed runs. No 300-row or heterogeneous real-month benchmark, statistical SLA or accuracy proof. Provider time includes network; concurrent probe totals overlap.

## Semantic observations retained
Six-row batch vs singles: 5/6 same proposals in each demo. Tamar bank name only moved business->clarify (bank fee vs transfer unknown); Amit Cellcom/mixed account moved business->clarify. Agreement is not correctness.
Six->18-row batch: Tamar sample proposals stayed stable; Amit Microsoft/home private->business and Cellcom/mixed clarify->business. Batch size can affect judgments on ambiguous rows.
Repeated load vs that owner's original 18-row batch: Tamar 1/108 changed (KSP private->clarify). Amit 5/108 changed (community center clarify->private, bank clarify->business, Microsoft business->private three times). This is repeatability evidence, never an accuracy percentage. Do not use vendor-specific exceptions or weaken validators to conceal variation. Need explicit consistent evidence/account precedence and tests on distinct real/synthetic diverse profiles before automatic persistence.

## Verification and costs
Final `node -r ts-node/register/transpile-only --test scripts/lib/purpose-bulk.test.cjs scripts/lib/purpose-performance.test.cjs`: 8/8 passed, 1.417 s; log .test-tmp/preview-bulk-tests.log. Covers exact row set, foreign row, cross-row evidence rejection, valid reversed order, max-three/108 unique IDs, stale snapshot rejection, failed-wave stop/no retries, existing performance replay regression. Initial test invocation from root failed module lookup; corrected to backend, no dependency changes. node --check both diagnostic scripts and git diff --check passed. Only diagnostic CJS/docs changed; application TS/UI/build inputs unchanged, so no repeated full builds or app test suite/browser E2E. Earlier app build evidence remains in prior task; not presented as a new build here.
28 completed-comparison/load usage events: input 84, cache_read 25697, cache_write_30m 72115, cache_write_12h 0, output 74313. Plus the separate first failed prototype's one paid map =29 usage events this task. No dollar estimate. Normal quota/cost metadata persisted; protected application hashes unchanged in all three reports. No real classifications written.

## Conclusion and delivery
One-to-two-minute throughput is demonstrated for 108 repeated demo rows per owner with ready map; not proven for arbitrary monthly volumes. Batch inference merits a guarded app experiment, but consistency on ambiguous rows remains a separate acceptance gap before real automation. CLI harness and results documented, no app rollout, integration, push or deploy. Local commit recorded in chat.
