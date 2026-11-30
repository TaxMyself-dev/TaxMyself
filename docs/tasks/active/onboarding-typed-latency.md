# Onboarding typed-response latency

## Scope and acceptance

User authorized continuing the latency work after observing about ten seconds
from a typed message to first visible text. Base: local main 9a48985b.
Branch codex/onboarding-typed-latency; dedicated linked checkout
C:\Users\user\Keepintax\TaxMyself-onboarding-typed-latency. Main is not
modified or integrated by this task. No push is authorized.

Acceptance: isolate preparation costs; reduce avoidable model round trips for
straightforward typed profile facts; show a proposed save response only after
successful canonical persistence; retain free-text interpretation, complex
updates, conflicts, deletion, owner/business checks, stop/resume and stop hooks.
Measure actual first text separately from stream completion and persistence.

## Implementation

Preparation records profileReadMs, profileContextMs, messageWriteMs and
signalsWaitMs separately. The two concurrent waits use independent elapsed
measurements, not a shared phase stopwatch. Generic turn signals are optional
routing hints, not safety checks: explicit onboarding bypasses this classifier;
server-established onboarding cancels the speculative hint read. Ordinary chat
retains it. The model still reads the full conversation and retains adaptive
reasoning and the normal loop for complex requests.

The onboarding-only update tool accepts an optional bounded reply draft. It
still resolves server-bound evidence IDs, calls the same owner-bound profile
port and waits for the existing validated, versioned commit. Only new additive
share/defer facts without replacement/invalidation/deletion receive a saved
reply marker. A sole matching successful update result can end that model
loop; the chat emits its reply after commit and includes it as a completed
text step for existing answer checks and follow-ups. Errors, omitted drafts,
transitions, corrections and deletions continue dynamically. Ordinary chat's
tool schema and loop remain unchanged. No new fixed question sequence.

Old stream-chunk cleanup previously started concurrently with request
preparation and could compete with the durable user-message write for a cold
pool connection. Registration still installs the stop signal immediately;
the endpoint now starts best-effort owner-scoped old-stream cleanup after
saving the user message. Current-stream filtering, lease renewal/fencing,
profile locks/versions and canonical save paths are unchanged. Failure before
the durable write leaves old chunks for the next successful cleanup.

The existing diagnostic now creates its ignored report directory before use
and separately measures all gateway connection acquisitions and statement
metadata (kind/table/duration only). No secrets or real user text are output.

## Diagnostic evidence before final verification

Boundary: agent HTTP after Firebase authentication, real model and keepintax-dev
MySQL, synthetic owner/business authorization. Not a browser or Firebase E2E.
Baseline on main: first text 7980 ms, stream 9115 ms, persistence 9856 ms;
two model calls. Preparation 3991 ms, with the old grouped final phase 3797 ms.

Initial one-call diagnostic: first text 9141 ms; one model call. Its prep log
failed because the new ignored directory did not yet exist; that diagnostic
setup issue was fixed. The next detailed sample had prep 641 ms: profile
87 ms, context 2 ms, message write 115 ms, remaining classifier wait 323 ms;
first text 4250 ms. This does not prove the classifier caused the earlier
3797 ms delay.

After classifier bypass, consecutive samples were 8964 and 4126 ms to first
text, one model call each. The slow sample's preparation was 3981 ms,
specifically messageWriteMs=3678 with signalsWaitMs=1. The fast sample's
preparation was 397 ms, message write 100 ms. Do not call four seconds a stable
latency or attribute the entire earlier delay to turn signals. Stream cleanup
was subsequently deferred to remove its connection race on this critical path.

Three prep-only diagnostics intentionally omitted the model key: their expected
stream errors are not successful model/answer checks. One early instrumentation
edit did not apply (working-directory/line-ending issue); it produced no
connection timings and was corrected before relying on that evidence.
All synthetic-owner cleanup checks returned true. No production/accounting
writes or real-user profile changes were made.

## Verification

Verification plan: agent typecheck/build, focused new regression
cases, shared chat/stop/resume checks, then one broad agent unit checkpoint
because the shared turn stream changed. No frontend changes, no frontend build
required. Nest application sources and schema are unchanged; the affected
runtime is the independently built agent bundle.

Typed lint was attempted with npm run check on the changed agent files.
Formatting passed, but tsgolint.exe could not be spawned under the existing
Windows executable restriction (UNKNOWN, no PID). This is not a passing lint
result; no bypass or rule suppression was attempted.

Initial new stream tests failed because their fixture used non-UUID chat/user
IDs, violating the real tool-context contract. Corrected the fixture; retained
the production validation and five-second test timeout. A first typecheck also
caught test stream union/metadata/check-runner types; corrected the fixtures.

## Final verification and delivery

PASS npm run typecheck in backend/agent on the final executable tree; existing
Effect suggestions remain. PASS node scripts/build-agent.ts emitted agent-http
and task-worker bundles. PASS Nest build via
node node_modules/@nestjs/cli/bin/nest.js build in backend (no Nest source change).

PASS broad checkpoint: node node_modules/vitest/vitest.mjs run --project unit
--maxWorkers=2: 74 files / 415 tests passed, 3 files / 22 tests skipped,
154.13 seconds. This run preceded the final cleanup timestamp guard; it is not
claimed as a full suite run on the final guard revision.

The final guard binds deferred cleanup to the original server claim time,
derived from the database lease expiry minus the unchanged five-minute lease.
It removes only rows older than that bound, excludes the current stream and
keeps normal owner scoping. Renewals do not move this cleanup bound. If that
timestamp cannot be parsed, deferred cleanup is skipped conservatively.
This prevents an older stopped request from deleting a newer answer's chunks
or steers. The guard does not change lease ownership, expiry or release rules.

PASS final focused checkpoint: node node_modules/vitest/vitest.mjs run
--project unit tests/src/agent/tools/profile/onboarding-saved-reply.test.ts
tests/src/agent/chat/turn/agent-chat-answer-stream.test.ts
tests/src/agent/chat/turn/agent-chat-answer-lease.test.ts
tests/src/agent/chat/turn/agent-chat-user-steers.test.ts
tests/src/agent/chat/turn/agent-chat-response.test.ts:
5 files / 26 tests passed, 6.72 seconds, after the timestamp guard.
Covers commit-before-display, one model call, persistence of text, stop checks,
failed commit fallback, transitions/deletion, ordinary chat, omitted reply,
stop/resume, newer-stream retention, claim bound and optional cleanup fallback.
A new test fixture initially omitted the fake auth argument/URL conversion;
typecheck caught it and the test contract was corrected without production
validation or timeout changes. Earlier focused checkpoints also passed 38 tests
and 30 tests on their recorded intermediate source revisions.

PASS oxfmt --check on all 16 changed/new agent TypeScript files. Typed lint
remains blocked as stated above. PASS node --check for the diagnostic script.
PASS git diff --check. No snapshot updates, rule/threshold weakening or policy
bypasses. No frontend sources, deployment, DB schema, accounting effects or
external API permissions changed. The additive reply schema is onboarding-only;
older stored calls without reply remain valid.

### Measured results

All following real-model synthetic cases passed canonical save and cleanup
verification. Immediately after deferring stream cleanup, first text was
4372 / 4131 ms, preparation 415 / 468 ms, one model call each. Their complete
stream times were 9045 / 7961 ms and persistence 9806 / 8724 ms. Connection
instrumentation captured a 3786 ms cold acquisition AFTER first text: this
remains a tail-latency limitation, not a justification to weaken persistence.

After also moving old-steer cleanup out of preparation, the broad-checkpoint
sample typed-final-verified gave first text 3800 ms, stream 4520 ms, persistence
5271 ms. After the final timestamp safety guard, command
node ../scripts/measure-onboarding-latency.cjs --database=keepintax-dev typed-guarded-final
(from backend/agent) passed: first text 4240 ms, stream 5052 ms, persistence
6047 ms, one model call, cleanupVerified=true. Final preparation 469 ms:
claim 263 ms, profile 53 ms, context 1 ms, user message write 112 ms,
remaining signals wait 1 ms. Model call started 524 ms, headers 1998 ms,
ended 3716 ms; canonical profile update 3726–4226 ms, before visible text.
A cold acquisition of 3253 ms ran in the background after preparation.

These are bounded samples, not a p95 guarantee. Compared with the measured
main baseline (7980 ms first text, two model calls), straightforward typed
responses now took about 3.8–4.4 seconds in the last four samples. The remaining
first-text time is primarily the model and validated profile commit. Real
browser/Firebase overhead and complex turns are outside this benchmark.

### Local delivery

Independent npm installs in backend and backend/agent; no dependency sharing.
Copied backend/.env from primary main and verified it is ignored. No other
matching optional root/frontend/agent local environment files existed in the
copied path list. Secrets were neither printed nor committed. Ignored launch
configuration verifies frontend 4292 / backend 3092, API
http://127.0.0.1:3092/, synchronize=false. No feature app server was started;
frontend dependencies were not installed because no frontend work was needed.
The checkout is attached to this chat. Main remains 9a48985b with its existing
untracked local timing log preserved. Local feature commit only: integration
into main and any push require their separate explicit user approvals.


## Authorized local main integration — 2026-11-30

Elazar explicitly requested merging this feature into local main. Verified origin
is TaxMyself-dev/TaxMyself, clean feature HEAD 4de33b0d, and main 9a48985b.
Verified effective main frontend 4200/backend 3000/API http://localhost:3000/
and synchronize=false before integration. Fast-forwarded main to
4de33b0dc1b741d10a686a7e21e410eeb5bba9c2 without conflicts. No knowledge or
other feature branch was integrated. Main's existing untracked
backend/journey-timings.local was preserved. No push was performed.

### Main verification

PASS npm run typecheck in backend/agent; existing Effect suggestions remain.
PASS node node_modules/vitest/vitest.mjs run --project unit with the six
explicit files: onboarding-saved-reply.test.ts, agent-chat-answer-stream.test.ts,
agent-chat-answer-lease.test.ts, agent-chat-user-steers.test.ts,
agent-chat-response.test.ts and agent-turn-signals.test.ts. Six files /
36 tests passed in 13.63 seconds on the integrated tree.
PASS node scripts/build-agent.ts rebuilt both main runtime bundles.
PASS node node_modules/@nestjs/cli/bin/nest.js build in backend (exit 0).
The source tree exactly matches tested feature 4de33b0d. Broad checkpoint and
real-model measurements above are reused with their stated revision limits;
no new paid runs, frontend build or blocked typed-lint retry was needed.

The running backend caches its loaded agent bundle (AgentHarnessService.load);
building the bundle alone does not reload an already cached instance. Restart
the existing backend before personally testing this main revision. No unrelated
server was stopped by this integration. Personal main testing and explicit
approval remain required before any main push.

### Completed worktree cleanup

Before removal, verified the exact feature path, branch, HEAD, clean Git
status, ancestry in current main and absence of an active feature Node server.
Preserved and SHA256-verified 552 unique ignored local files (1,748,891 bytes)
in private backup:
C:\Users\user\.codex\private-backups\TaxMyself-onboarding-typed-latency-20261130-151340
The backup DACL is protected and limited to the current user and SYSTEM.

Ran git worktree remove without force. Git removed the registration but
returned exit 255 (Filename too long) while deleting dependencies. Before
finishing native Windows cleanup, independently verified 3659 residual files
against the committed Git blobs (accounting for checkout line endings) or
the private backup, and identified three disposable dependency/build cache
directories. Verified the exact absolute target again and no active feature
process, then removed only that residual directory using PowerShell
Remove-Item -LiteralPath with the Windows extended-length path prefix,
-Recurse and no force. Removal completed; the feature path is absent.
The feature branch/commits remain. No other worktree was removed.

Logical file size before cleanup: 1923012429 bytes across
122753 files. Measured free-space increase across both deletion
steps: 1365438464 bytes (about 1.37 GB; system-wide free
space can also reflect concurrent local activity). Backup data remains intact.
PASS local Markdown target check: eight relative links in the task/guide;
PASS final diff whitespace check. Delivery record changes documentation only.
