# Onboarding through the main chat

Base 6ebbc389; codex/onboarding-main-chat; isolated TaxMyself-onboarding-main-chat.
User authorizes replacement and matched quality/latency comparison, not main
integration or push. Main's untracked backend/journey-timings.local is preserved.

Acceptance: popup embeds the actual main chat component/transport; standard
profile tool, streamed text and common agent instructions/loop; no synthetic
reply from a save tool, separate questionnaire or field-based button/skip path.
Preserve owner/business binding, exact evidence, version locks, replay safety,
forgetting, summary approval/reopening/staleness, voice, stream resume and client
isolation. Existing profile data/schema stay intact. Ordinary chat retains its instructions and capabilities; the shared profile-only
completion rule also prevents duplicate post-save replies there. No accounting
write capability is introduced to onboarding.

Plan: reuse DevAgentPage in embedded onboarding mode; retain popup/summary shell;
remove onboarding-only reply/tool/quick-choice orchestration; compose short task
onto normal instructions; test common stream and safety boundaries, popup and
normal consumer; bounded matched real-model comparison with synthetic scoped
profiles and identical scenario inputs, report actual answer quality, TTFT,
completion, model calls/tokens and durable mutation outcomes. No user data reset.
Ports4294/3094 in ignored local config, independent dependency installs. No bypass/threshold edits.

## Implementation and final verification

The popup embeds the actual DevAgentPage: transport, streaming, renderer,
composer, voice and recovery. Conversation identity remains separate by account
and business. Existing history redirects into the popup. Summary approval,
editing, staleness, version conflicts and forgetting remain in its shell.
No schema, real-user data or accounting data changed.

Both surfaces use the ordinary profile tools. A shared completion rule ends a
step only when it already contains text and every tool result is a successful
profile update receipt. This prevents duplicate post-save replies. Failures,
reads and mixed bookkeeping steps continue the ordinary loop. Completed old
profile wire data is omitted only from model-facing history; audit transcripts
and canonical facts remain stored. Stale field-choice requests fail closed.

### Automated checks

- Final runtime focused Vitest run: 42 tests / 6 files passed. Command:
  node node_modules/vitest/vitest.mjs run --project unit --maxWorkers=1
  with profile-chat-stream, agent-profile, profile-model-context,
  agent-chat-response, agent-prompt-snapshots and classification-agent-flow.
  Earlier broader focused run passed 61 tests / 8 files before the final shared
  completion rule; that is mixed-revision evidence, not a final full-suite run.
- npm run build passed for agent, Nest backend and Angular production frontend.
  Angular hash 69d80d5592d9c3cf; existing style/CommonJS/bundle warnings remain.
- Combined browser tests: 51/52 passed, one geometry harness failure. Restoring
  the fixture body's visibility fixed it; affected popup suite passed 3/3 with
  chat taking >2/3 of the dialog. Shared startup/binding suite passed 9/9.
  Frontend code remained unchanged after these runs.
- Jest service, summary and choices suites passed 32/32 (--runInBand --no-cache).
  Unit mocks isolate the already-faked domain boundary.
- Initial backend compilation hit ENOSPC during Angular caching. Removed only
  this feature cache (287,848,336 bytes); restored angular.json byte-for-byte.
- Native compiler and linter now execute. Main lint failures at 6ebbc389 were
  independently reproduced. Final results are recorded below; baseline failures
  are not suppressed or presented as passing.

### Real-model comparison

Command: node scripts/compare-onboarding-chat.cjs --database=keepintax-dev LABEL.
Real agent HTTP handler, model and development MySQL; isolated synthetic owners.
Six identical user turns; which surface runs first alternates. Measurements start
AFTER authentication, excluding browser/Firebase. This bounded diagnostic sample
cannot establish stable latency or percentiles. No real-user resets or accounting
ports are used. Reports and raw content stay in ignored .local-ai-dev.

Earlier diagnostic: onboarding first text 2.198s versus ordinary 32.314s for fact
sharing, but duplicate save narration failed quality review. A full intermediate
comparison exposed repeated post-tool questions, leading to the shared completion
rule. Its ordinary correction failed validation while onboarding succeeded.
Setup script scope errors made no model calls. An intermediate invalid predicate
API was caught by the compiler and replaced with the supported object predicate;
that measurement is excluded. A final startup attempt hit ECONNRESET before the
comparison began. Synthetic cleanup is checked per completed report. No acceptance
thresholds, safety validation or linter rules were weakened.


### Final matched results (2026-12-02, Jerusalem)

Label paired-release-v2; bundle SHA256 9144d4e442e51874b2d91552ab42a553aaef3f37ae0af9b98a8f91dccaf6ac49.
Cleanup verified: true. No stream errors; all durable fact assertions passed
on both surfaces. This benchmark exits 1 because ordinary mixed-message quality
was flagged; it is NOT represented as a fully passing eval.

| Input | Onboarding first text, s | Onboarding stream end, s | Main first text, s | Main stream end, s |
|---|---:|---:|---:|---:|
| greeting | 2.82 | 3.07 | 6.43 | 6.85 |
| guidance | 2.51 | 2.76 | 2.55 | 3.25 |
| facts | 2.41 | 3.88 | 2.93 | 9.76 |
| mixed | 2.31 | 3.67 | 3.17 | 13.56 |
| recall | 1.63 | 2.26 | 2.21 | 2.79 |
| correction | 1.95 | 3.08 | 6.65 | 7.60 |

Onboarding used one model step per message. Ordinary used 1,1,3,4,1,3 steps.
Profile writes took 308–353ms in onboarding. Guidance/greeting/recall made no
mutations. Carpentry, home workplace, no employees/partners and half-time work
were stored; correction replaced half-time with quarter-time active employment.
All six onboarding answers were relevant, no fabricated field-choice buttons or
duplicate questions. Guidance started from actual business activity; the mixed
message moved to vehicle context; recall distinguished missing vehicle/foreign
activity from known facts.

Manual review found an important quality limitation: correction text said
“עדכנתי” before commit (first text 1.954s, write completed 2.897s). The original
automated regex missed that verb; it is now expanded for future runs, without
rewriting the raw report. The actual versioned save succeeded; UI success waits
for the typed receipt. This remains a model-wording limitation, not a proven
absence of premature claims. Ordinary mixed reply contradicted itself about
whether half-time employment was saved; it did ultimately save correctly. Its
regex flag also includes negated “לא שמרתי”, so flags require manual review.

Both-mode comparison illustrates that ordinary bookkeeping responsiveness does
not establish profile-mutation performance. This sample demonstrates the new
popup path is substantially faster than the old observed 20–47s requests, but
it is not browser keystroke-to-paint evidence or a latency SLA.

### Final tooling and delivery

Native npm run typecheck passed on final runtime. npm run check formatting
passed; typed lint failed with 208 diagnostics versus 323 on unchanged main
6ebbc389. Comparing path/rule/message (ignoring shifted line numbers) found
zero new diagnostic signatures. No lint rule or configuration changed.
Final test-only whitespace changes do not invalidate the passing 42-test run.

No feature server started; configured ports are 4294/3094. Main remains
6ebbc389c24de478f274b1f90767c81c74f24ece with its original untracked
backend/journey-timings.local. Local feature commit only; no merge or push.
Real browser authentication/keystroke-to-first-paint was not measured.
Optional Langfuse export warnings and background-fiber interruption at synthetic
runtime disposal do not indicate a chat stream failure; raw reports retain them.

## Local main integration — 2026-12-02

User explicitly approved merging this feature into local main. Fast-forwarded
6ebbc389 to 434c5ab1 without conflicts; exact feature tree preserved. No push.
Before integration, start-local.js --print-config verified frontend 4200,
backend 3000 and http://localhost:3000/; start-watch.js --print-config verified
backend 3000 with synchronization disabled. No feature port overrides integrated.

Post-integration: focused agent command recorded above passed 42/42 on main;
agent and Nest builds passed. Existing production frontend build evidence is
reused because the integrated tracked tree is identical to the tested feature.
No new paid-model comparisons were necessary for an identical tree.

Angular test invocation initially omitted --include and failed compilation by
collecting specs outside the narrowed tsconfig. Corrected command:
node node_modules/@angular/cli/bin/ng.js test --watch=false
--browsers=ChromeHeadless --ts-config=tsconfig.onboarding-popup-spec.json
with explicit --include selectors for onboarding-popup, onboarding.page,
agent-voice and dev-agent-chat specs: 42/43 passed. The remaining failure is
layout ratio: 0.56168 versus required >2/3 in this headless viewport. Isolated
popup rerun reproduced it (2/3 tests passed). This is NOT presented as passing
or merely test-order noise; current main needs a visual review at small viewport.
No assertions, CSS or thresholds were changed to hide it. Earlier isolated
feature pass does not override this integration result.

Ignored main backend/journey-timings.local preserved. No real-user/accounting
records touched. Feature local environment, ports, raw comparison evidence and
translation metadata were copied into the private non-Git backup:
C:/Users/user/Keepintax/.private-worktree-backups/onboarding-main-chat-20261202.
Environment and evidence backup hashes verified; translation metadata 7 files
verified. Feature tree measured 2,765,892,796 file bytes before cleanup. Branch
and feature commits retained. No feature development process was running.
