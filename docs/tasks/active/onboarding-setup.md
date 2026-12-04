# Owner onboarding setup

- Status: `LOCAL_REVIEW_CANDIDATE`
- Task manager: current onboarding chat
- Worktree: dedicated onboarding-setup checkout
- Branch: codex/onboarding-setup
- Base commit: 1f4f48c6

## Business outcome

Replace the entry questionnaire with the approved large modal: registration identity is read-only, five structured business questions, contextual connection returns, named accounts and source assignments, and explicit automation consent.

## Acceptance criteria

- [ ] Registration business name/type are displayed, never edited by onboarding.
- [ ] Activity, workplace, vehicle (and main use), materials (and details), employees are required for automatic classification; partial progress survives.
- [ ] Sources must be assigned by permanent owned source ID to an owned named account; unassigned sources are disclosed on exit and cannot be classified.
- [ ] New account creation uses the existing domain, ownership and duplicate protections.
- [ ] Bank/email connections return to their initiating context; cancel/error/pending remain recoverable.
- [ ] Large responsive modal with top step navigation and no side chat.
- [ ] Incomplete owners see the modal on a fresh authenticated session, without showing another owner's data or bypassing module access.
- [ ] Focused backend/frontend tests, production builds and task documentation.

## Scope and constraints

- No demo-user creation here: a separate prompt scopes that task to two DEV-only fixtures.
- No production writes, external OAuth contract changes, live banking or billing calls.
- Preserve canonical profile memory, its audit/history/forgetting and version protections.
- Local main and origin/main diverge (17 local / 4 remote commits at intake); baseline is the user's local main, not a merge.
- Preserve backend/journey-timings.local in primary checkout. No primary checkout edits.
- No main integration or push without Elazar's separate approvals.

## Handoff

### Browser demo access recovery — 2026-12-03

After machine restart, relaunched the same feature servers on 3010/4210 with
synchronize/seed/scheduled work disabled and DEV synthetic connections enabled.
Read-only fixture verification retained 8/12 assigned cache transactions and no
classified rows. Elazar manually signed the exempt fixture into Chrome.

The real browser exposed a billing prerequisite missed by prior narrow HTTP
checks: GET /billing/me returned 500 because the shared DEV schema no longer has
subscription.custom_monthly_price_agorot. The AI route failed closed correctly.
The two subscriptions remain ordinary active TRIALs through 2027-01-16; no access
override, role mutation or schema restoration was introduced.

Reviewed current local main (738e684b) and its already-integrated pricing schema
update, then merged main INTO THIS FEATURE ONLY as 9bb5f3c0, without conflicts.
Primary main was not changed; no push and no SQL/migration was executed. This
uses the existing approved billing implementation rather than resurrecting old
columns or bypassing access checks.

An attempted private-password diagnostic script was rejected by automatic approval
review and was not executed. Continued safely with server error logs, public local
bundle inspection and scoped DEV subscription reads, without reading/transmitting
the private demo passwords. No alternative credential script was used.

### Combined demo flow — 2026-12-02

User requested full verification with both prepared demos, preserving the no-main-
integration/no-push boundary. Cherry-picked only demo implementation df9d3450 into
this feature branch as eb09e492; the original demo worktree remains unchanged.
Added a guarded provider-page host and a narrow onboarding connection adapter.
Setup returns a DEV-only display hint for registered fixture emails; every actual
attempt/status/import is independently authorized by the existing fixture API.
Normal owners retain their existing provider paths. The host excludes provider
pages from automatic modal opening, retains the initiating owner/business/path,
and restores the connections step after the server-derived return-target event.
Pending attempts and explicit synthetic mail collection can be reopened from
the connections step. Real mailbox status/import routes are skipped for demos.

Initial read-only verification from the original demo worktree:
`node -r ts-node/register/transpile-only -r tsconfig-paths/register
scripts/onboarding-demo.ts --verify --initial` passed for both at 0 accounts,
sources, transactions and documents, disconnected. No reset/seed was performed.

Ignored `.local-ai-dev/full-demo-http.cjs` signs in both manifest-pinned identities
through ordinary Firebase password authentication and calls the running localhost
3010 HTTP routes with real bearer tokens; no direct controller/guard bypass.
The first invocation failed to connect before server startup completed; after
GET / returned 200 the complete run passed (exit 0) for both. It covers bank,
Gmail and Outlook cancel/failure, onboarding/settings return-target enums, bank
pending while mail collection proceeds, failed/completed/repeated collection,
bank import failure/retry, five mandatory profile answers, retry-safe named account
creation, actual permanent-source assignments, refusal with all/one unassigned,
reconnection preserving source IDs/assignments, consent persistence, and reciprocal
404 denial of another owner's attempts. This is HTTP-stack E2E, not a claim of
manual browser clicks with both demo sessions or live OAuth.

Results: exempt 2 sources / 1 business account / 8 transactions / 3 documents;
licensed 5 sources / 2 business+household accounts / 12 transactions / 6 documents.
Both have zero unassigned sources. `.local-ai-dev/verify-demo-results.cjs` then
queried only these pinned DEV owners: all 8/12 cache transactions have bill/business
assignments, and zero slim/classified transactions exist. Consent was successfully
enabled/read back and disabled again under the existing global classification
advisory lock to prevent any concurrent development worker from invoking paid AI.
It remains disabled for both after verification; their test progression is retained.
No paid model, real bank/mail provider or production service was invoked.

Combined focused checks: 62 backend tests in 5 suites passed (221.668s), command
`npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts
src/demo-data/onboarding/connection.domain.spec.ts src/demo-data/onboarding/connection.service.spec.ts
src/demo-data/onboarding/provider-fence.spec.ts src/demo-data/onboarding/registration.fixture.spec.ts`.
Frontend `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json
--include=src/app/pages/agent-setup/*.spec.ts --include=src/app/pages/onboarding-demo-provider/*.spec.ts`
passed 21 tests, including demo button dispatch, preserved origin and component
owner-change isolation. Frontend production build passed, main artifact
`main.65ad29509863a7ea.js`, same existing budget/CommonJS/unused-import warnings.

Pre-browser review found fresh app signin could provision real Drive folders.
Added a DEV-only exact UID+email-pair exception at provisionDriveStructure for
these two fixtures; normal login bookkeeping and ordinary Drive behavior remain.
Fresh browser login for the two demos is a manual-authentication handoff; the
existing authenticated browser session belongs to the earlier ordinary owner.
The final Drive change passed 9 tests in 3 suites (118.196s):
`npm test -- --runInBand --runTestsByPath src/users/users.onboarding-demo-drive.spec.ts
src/users/users.drive-provisioning.spec.ts src/users/users.controller.demo-sync.spec.ts`.
The final backend `npm run build` passed; HTTP flow evidence predates only this
isolated provisioning exception, so it is not presented as a full rerun on the
final source. No onboarding/account/connection behavior changed after that run.
Final-source ordinary app signin: `.local-ai-dev/demo-app-signin.cjs` passed for
both identities using Firebase password auth followed by GET /auth/signin?freshLogin=true.
Both retained null real Drive folder IDs. An initial diagnostic query used the
entity property name instead of the physical drive_folder_id column and failed
ER_BAD_FIELD_ERROR; only that read-only diagnostic was corrected, then both passed.
No token/password was printed, stored in Git or sent outside Firebase/app auth.

### Approved local activation — 2026-12-02

Elazar explicitly approved both DB additions and local flow testing, excluding main integration and GitHub push.
The ignored `.local-ai-dev/apply-setup.cjs` loads only the feature environment,
requires the exact development host/database, and runs the reviewed SQL without
booting Nest. Before: neither column existed. After: profile materials TEXT NULL,
bill usageType VARCHAR(16) NOT NULL DEFAULT unknown; exact definitions verified.
No production DB access. Local frontend/backend ports are 4210/3010 via ignored
worktree config. Backend launched from existing build with DISABLE_SYNCHRONIZE,
SKIP_BOOT_SEED and DISABLE_SCHEDULED_TASKS all true. GET / returns 200/status ok;
unauthenticated GET /api/agent-setup returns 401. GET /ready intentionally returns
503 because ReadinessService is a production deployment check hardcoded to
keepintax-prod, not a development liveness probe. No readiness policy was changed.

Historical checkpoint below describes the implementation before this approval.

Migration idempotency: second completed execution reported both exact columns
before and after, unchanged. One intervening connection attempt had ECONNRESET
before inspection/SQL; a single retry completed. No data-row mutation was issued.
Authenticated manual acceptance awaits a user-selected DEV identity or user login;
credentials were not requested in chat and authentication was not bypassed.
Elazar selected manual login. The first dev-server compile was stopped after
roughly ten minutes of resource contention with another checkout's build.
The ignored start-front.cjs reuses the original launcher with sourceMap=false
only in the worktree override; tracked source and quality thresholds are unchanged.
That build completed successfully in 204088ms, hash f9f8c62ca2a69a91,
WORKTREE_READY frontend=4210 backend=3010. Browser navigation to
http://localhost:4210/agent/setup visibly reached the real existing login page
(email/password, Google sign-in, submit disabled while empty). Elazar will log in
manually in the preserved Chrome tab before authenticated flow verification.
The two local server processes remain running for that handoff.

### Authenticated local browser check — 2026-12-02

Elazar logged into an existing DEV owner with two businesses (exempt and licensed),
existing banking/mail connections, and three unassigned sources. Verified in the
real application: automatic modal opening; read-only registration; all four top
steps; connected provider states; incomplete-profile/assignment activation block;
exit warning and return to completion; reopening after reload; conditional vehicle
main-use and materials-details fields; switching businesses loads the correct
name/type/profile. Temporary conditional answers were discarded by reload and
their absence was verified. The activity field was submitted with its identical
existing text, without inventing new business facts. No consent was enabled.

Created a clearly named empty temporary account through the UI, edited its name,
and verified the saved name. Cleanup removed only that account (ID 237) after an
exact-name/type check and zero references across all four DEV tables containing
billId. Existing accounts, sources and assignments were unchanged. The assignment
picker was opened and its owned account choices verified; an existing source was
not reassigned merely for testing.

Browser findings fixed: equal masked source numbers now include source type and
the explicit primary/spouse connection holder from Source.connectionRole in row,
accessible picker label and summary; names never imply business/private purpose.
The narrow modal step buttons now wrap within their columns. Both fixes were
verified visually in the existing 449px-wide browser viewport.

Final affected checks: backend `npm test -- --runInBand --runTestsByPath
src/agent-onboarding/setup.controller.spec.ts` passed 11 tests (163.615s), including
same masked number/different connection identity. Backend `npm run build` passed,
and its rebuilt server is running on 3010 with the same safe flags. Frontend
`npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json
--include=src/app/pages/agent-setup/*.spec.ts` passed 15 tests, including actual
dialog composition. An earlier invocation exited 1 with no test summary; it is
not counted as passing. The completed retry above supplies the final evidence.
Final frontend `npm run build -- --configuration production` passed (exit 0),
initial bundle 3.24 MB, main artifact `main.34397bccb98478c3.js`. Existing budget,
CommonJS and unused settings-import warnings remain; no limits were changed.
`git diff --check` passed. Prior broad agent baseline/lint limitations recorded
below remain applicable; no agent files changed in this local-browser follow-up.

Not exercised with this existing-data account: fresh external bank/mail OAuth
and return, new meaningful profile facts, actual reassignment, complete consent
activation and transaction classification. Those require the separately scoped
fresh demo fixtures or real user answers/permissions; unit coverage is not claimed
as a live provider or complete end-to-end run. No main integration or GitHub push.

Implementation criteria above are covered by source review and automated checks;
their boxes remain open for authenticated manual acceptance after schema approval.
Final frontend production build: `npm run build -- --configuration production`
passed, hash `6fab1415354fad49`, 244180ms, initial bundle 3.24 MB.
Warnings: existing stylesheet budgets, initial bundle budget, CommonJS dependencies
and unused settings import. No budgets or lint rules were relaxed.
Backend build command was `npm run build`; agent build command was `npm run build`
in `backend/agent`. Each package used its own `npm ci` installation.
No database was opened or altered. No application servers were launched.

- Result: implementation candidate; see [feature contract](../../features/owner-onboarding-setup.md). No main integration or push. Schema proposal is not applied and shared cutover SQL is unchanged.
- Server checkpoint: `npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.domain.spec.ts src/agent-onboarding/setup.controller.spec.ts src/agent-onboarding/onboarding.domain.spec.ts src/agent-onboarding/onboarding.service.spec.ts src/agent-onboarding/onboarding-access.spec.ts src/auto-classification/auto-classification.policy.spec.ts src/auto-classification/auto-classification.service.spec.ts` — 7 suites / 101 tests passed (232.654s). `npm run build` passed.
- Frontend checkpoint: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts --include=src/app/pages/agent-onboarding/onboarding-invitation.component.spec.ts` — 23 passed, including real shared-dialog rendering. Reactive-form disabled warnings remain. The final account-submit disabled-expression adjustment followed this test run; the final production build checks that template.
- Agent: `npm run build` and `node node_modules/typescript/lib/tsc.js --noEmit` passed. `npm run check` formatting passed, then Windows App Control blocked native oxlint; native `npm run typecheck` likewise could not spawn tsc.exe. No security settings were bypassed.
- Agent full unit checkpoint: documented offline environment `AGENT_MODEL=gpt-6-luna`, `AGENT_MAX_OUTPUT_TOKENS=8192`, quota profile group offline/models gpt-6-luna/rpm 5000/tpm 2000000/ipm 50000/headroomPercent 0/tokenRule max_input_output; `node node_modules/vitest/vitest.mjs run --project unit --maxWorkers=1` — 75 files passed, 1 failed, 3 skipped; 419 tests passed, 1 failed, 22 skipped (486.78s). Failure: agent-harness-override expects `onboarding_interface` in policy. The two changed agent files were temporarily restored to exact base 1f4f48c6 and the failing harness plus stream suites rerun: same single failure (8 passed); candidate files restored byte-for-byte. This proves the specific failure exists at the agent-source baseline, not a full base-revision suite pass. Initial unconfigured runs were diagnostic only and are superseded by this configured run.
- Manual checks skipped: authenticated full flow, live provider callbacks, DB migration, production access. No demo users were created here.
- Schema approval needed: nullable materials profile column and account usageType column default unknown, as documented in the feature contract. Candidate SQL is reviewable but unapplied.
- Environment drift: copied feature backend/.env is ignored; primary backend/.env later changed. Feature environment was not overwritten. No secrets were printed.
- Environment: copied ignored local environment file without displaying secrets; source backend/.env exists.

### Visual exempt demo checkpoint — 2026-12-03

Final executable revision: 9bb5f3c0 (main merged into the feature only).
Backend `npm run build` passed. Focused backend command:
`npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/billing/services/ai-module-access.spec.ts src/users/users.onboarding-demo-drive.spec.ts`
passed 3 suites / 17 tests (75.035s). Frontend
`npm run build -- --configuration production` passed exit 0, initial bundle
3.26 MB, main artifact `main.7e52a2093b37a993.js`. Existing stylesheet/initial
budget, CommonJS and unused-import warnings remain. The development watcher
failed while upstream files were being merged; restarting it on the complete
revision compiled successfully (hash dd9870ab38432f16, 92151ms). That intermediate
failure is not final-revision test evidence.

Authenticated Chrome checks with the manually signed-in exempt demo passed:
read-only registration business name/type; five persisted answers; bank cancel
and successful reconnect through the guarded provider page; Gmail connection,
explicit document collection and return. Both bank and Gmail returned to the
initiating /my-account screen with the modal at the connection step. The provider
page hides the modal. Both permanent sources remained assigned to the existing
business account after reconnect. Summary displayed all requirements complete.
Clicked the real activation button; modal closed. An ignored bounded DEV helper
held the existing classifier advisory lock, observed enabled=true in the exact
exempt demo preference row, restored enabled=false and released the lock (exit 0).
It did not read user login passwords. This tests consent activation, not execution
or accuracy of AI classification. No paid classification or live provider used.

Post-UI read-only `node .local-ai-dev/verify-demo-results.cjs` passed: exempt 8,
licensed 12 cache transactions, no missing Bill/business assignments and zero
classified rows for either. UI Outlook scenarios and the licensed demo browser
pass remain pending; previous two-demo HTTP evidence is separate. No feature
integration into main or GitHub push.

### Licensed demo browser checkpoint — 2026-12-03

Elazar manually signed in as the licensed fixture. Chrome verified two explicit
business/mixed accounts, owner/spouse labels, five sources, bank pending then
successful verification/import, Outlook connect and explicit collection, and
return to /my-account with the modal at the connections step.

Actual reassignment exposed a select event ordering defect: the displayed choice
could update while assign() submitted the previous reactive-control value.
Changed the onboarding select handler to pass its emitted value explicitly, and
changed the focused assignment regression test to supply a stale control value.
After the fix, restoring card 9421 to the mixed home account persisted through a
full browser reload, including the cache-backed home-screen transaction labels.
The licensed demo activation button then completed and dismissed the modal.
The bounded existing-lock guard observed persisted enabled=true, restored false
and released the lock (exit 0). Its first attempt exited Worker busy without any
mutation; a later attempt acquired normally. No worker was bypassed or terminated.

Final affected command in frontend:
`npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts`
passed 17/17 tests, exit 0. An initial pre-edit test start was canceled, not counted.
The final code's dev compilation passed hash 2fb6af6438e41992. Post-browser
`node .local-ai-dev/verify-demo-results.cjs` passed: exempt 8 and licensed 12,
no unassigned or missing-business cache rows, zero classified rows.
`git diff --check` passed. Previous backend checks remain applicable (backend
source unchanged). This checks onboarding consent, not model classification
accuracy. Real provider OAuth, settings UI connections and synthetic PDF preview
remain outside this browser evidence. No main integration or GitHub push.

Final frontend production command `npm run build -- --configuration production`
passed exit 0 after the selection fix: main.65baf178abf065ae.js, initial 3.26 MB.
Existing bundle/stylesheet budget, CommonJS and unused-import warnings remain;
no budget or validation threshold was changed. This supersedes the pre-fix
frontend build evidence above for the final executable source.

### Connection-only onboarding follow-up — 2026-12-03

User requested seven UI/flow changes from real screenshots. Implemented source
listing in connections, explicit banking notice and checkbox, onboarding-only
Feezback callback suppression, no mid-step mail import, additional-mailbox labels,
a persistent incomplete reminder/reopen action and permanent agent-settings entry.
The final explicit action starts the existing bank/mail imports and leaves
owner-scoped progress visible independently of modal navigation. Provider statuses
are separate; stale bank results cannot finish the current run. Date bounds come
from the existing server response and are disclosed before starting. Root status
refresh discovers later unassigned sources without automatically reopening during
navigation. A read sequence prevents older reads overwriting newer state.

Synthetic onboarding banking now discovers Source/consent metadata without cache
inserts; its explicit owner/fixture/generation-gated collect endpoint performs the
existing idempotent import later. Ordinary provider contracts and callback URLs
are unchanged in tracked code, and settings-origin demo behavior is preserved.
No schema changes, SQL execution, real provider import or paid model run was
performed for this follow-up. Existing scheduled imports/already-running jobs
are not canceled; the new boundary concerns actions initiated by onboarding.

Backend `npm run build` passed exit 0. Backend focused command:
`npm test -- --runInBand --runTestsByPath src/demo-data/onboarding/connection.service.spec.ts src/agent-onboarding/setup.controller.spec.ts`
passed 2 suites / 20 tests (92.652s), including no transaction inserts until collect.
Frontend focused command:
`npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts --include=src/app/pages/onboarding-demo-provider/*.spec.ts`
passed 30/30 after fixing the reminder timer to run outside Angular's tracked
zone. A prior batch failed its actual-dialog assertion/time limit because the
in-zone timer prevented stability; assertions/timeouts were not weakened.
An initial compilation that discovered a newly created spec during its run failed
with missing-from-compilation; it is not counted as passing. Intermediate 27-test
pass preceded the final reminder and return tests.

Frontend production `npm run build -- --configuration production` passed exit 0,
main.d677cb0106ad1618.js, initial 3.28 MB, existing budget/CommonJS warnings.
This build ran while a final auth-context null guard was being adjusted; the
separate final callback test/dev compile below are the final-source evidence for
that adjustment, not a claim that the earlier whole build used a single frozen
revision. No budget was relaxed.

Ignored local launcher now binds bank/Gmail/Outlook returns to the requested
feature frontend port, preserving backend/.env rather than overwriting it.
The ignored port file was observed externally changed to 4200/3000; restored
Elazar's last explicit 4201/3001 request. Only task-owned backend processes were
stopped/restarted; an unrelated frontend on 4200 was left running. A historical
missing-key error was investigated by path checks only; the ignored feature key
already existed and was preserved. No key material was printed or transmitted.

Final-source focused callback command:
`npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup-return.spec.ts`
passed 3/3, exit 0, after the final optional auth guard. The complete final-source
dev server compiled and served on 4201 with API 3001. Backend readiness reports
3001 with synchronize=false; existing seed/scheduler safeguards are retained.
Chrome opened the final /agent/setup entry at 4201 and was correctly redirected
to /login: no authenticated tab/session exists at that origin. Authenticated
visual review of this follow-up remains pending manual sign-in. The earlier
browser walkthroughs above predate these changes and are not claimed for this
follow-up. No private login credentials were read or scripted.

Frozen final-source production build repeated after all executable edits:
`npm run build -- --configuration production` passed exit 0, main.d677cb0106ad1618.js,
runtime.700647e918939fa2.js, initial bundle 3.28 MB. This supersedes the earlier
mixed-timing build above. Existing bundle/stylesheet/CommonJS warnings remain.
Final `git diff --check` passed. No main integration, push or production action.

### Active payment sources and concise labels — 2026-12-03

Removed primary/spouse holder text from onboarding source labels while preserving
permanent source IDs and ownership internally. The connections section now has
heading "אמצעי תשלום שכבר מחוברים" and active/inactive badges. Activity is based
on saved bank connection plus an owned source's nonempty saved permission and
resource pointers, not the last transaction-pull status; no live provider call
is made for this display. Existing disconnection metadata remains authoritative.

Assignment rows show only active sources. Setup unassigned IDs and automation
activation/unlinked-source checks use the same predicate, so a disconnected
historical unassigned source no longer blocks the flow. Historical source rows,
account associations and transaction data remain intact. No schema or DB writes.
Read-only verification against the two pinned DEV fixtures returned 2 active
sources for exempt and 5 for licensed; the query ran successfully on MySQL.

Focused verification for the active-source follow-up:
- Backend `npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/auto-classification/auto-classification.service.spec.ts`: 2 suites / 31 passed, exit 0 (151.686s).
- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts`: 27 passed, exit 0. Headless Chrome teardown warnings delayed exit but the command completed; no assertions were weakened.
- Backend `npm run build`: exit 0. Frontend production build was not repeated for this label/filter follow-up; the focused Angular batch compiled the final template, and served main.js was checked for activeSources(). Previous whole-build evidence above is for the preceding revision.
- Rebuilt feature backend restarted on 3001; frontend 4201 and backend 3001 both returned HTTP 200. An extra launch attempt encountered occupied ports; only the backend process verified to belong to this worktree's dist/main was restarted. The existing frontend was preserved and finished compiling.
- `git diff --check` passed. Authenticated visual verification remains pending the existing manual sign-in handoff; no CUA actions were taken while that handoff remained pending.
No main integration or GitHub push.

### Optional narrative, dictation and reporting cadence — 2026-12-03

Added an optional free-text business story at the end of the question step,
with the existing AgentVoice implementation and authenticated short-lived
Soniox dictation-key function. Transcription appends to the editable draft;
there is no automatic submission, audio persistence or new transcription
provider. Narrative is limited to 2000 characters and stored through canonical
field-null business facts, including versioned correction/clearing and history.
Older clients omitting the new field do not clear existing narrative.

For all non-exempt business types the UI shows monthly/bimonthly VAT reporting,
prefilled from Business.vatReportingType. EXEMPT and EXEMPT_PARTNERSHIP hide it;
the server rejects their submissions. Changes go through the existing owned
BusinessService update and its reporting-period rebucketing. Both additions
remain optional; five mandatory classification questions remain unchanged.
No schema changes, database writes, live microphone/provider calls or app-server
launches were performed for this follow-up. User-managed servers were untouched.

Verification:
- Backend `npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.domain.spec.ts src/agent-onboarding/setup.controller.spec.ts`: 25 tests / 2 suites passed, exit 0 (66.558s).
- After adding narrative read/correct/clear regression coverage, affected `npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.domain.spec.ts`: 14 passed, exit 0 (47.059s). This is a focused final-domain rerun, not a second full batch; controller source unchanged.
- Backend `npm run build` passed exit 0 after correcting the explicit FactInput array type. Initial tests/build failed TypeScript inference before that correction; those failed starts are not counted as passes.
- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts`: 29 passed, exit 0. Includes exempt render with optional story, conditional VAT visibility and mocked dictation appending without auto-save. Initial Chrome launch timed out; runner's own retry connected and passed. A subsequent explanation-only lead-copy update did not alter behavior; full tests were not repeated for wording. Production frontend build not repeated.
- `git diff --check` passed. Actual microphone permission, audio capture and paid transcription remain manual verification; no bypass or credential script was used.
No integration into local main or GitHub push.

### Reporting cadence is now mandatory — 2026-12-03

Elazar explicitly changed the previous optional rule: every non-exempt business
must have MONTHLY_REPORT or DUAL_MONTH_REPORT to enable automation. Setup and
automation readiness share setupReportingMissing(); EXEMPT and
EXEMPT_PARTNERSHIP remain exempt. Consent activation checks every owned business
for this missing field, even if another business is otherwise ready. Existing
partial-progress saving remains available. Free narrative and dictation remain
optional and do not add a readiness requirement.

Classification profile reads current owned Business metadata alongside canonical
memory, includes type/cadence in its fingerprint and rechecks/locks that business
row before classification writes. Thus old standing consent does not permit
classification for a non-exempt business missing cadence, and a changed cadence
cannot silently pass the final revalidation. No schema change or DB writes here.

Focused final verification:
- Backend `npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.domain.spec.ts src/agent-onboarding/setup.controller.spec.ts src/auto-classification/auto-classification.service.spec.ts`: 3 suites / 48 passed, exit 0 (82.59s). Covers exempt/non-exempt cadence and refusal to activate when another owned business lacks cadence.
- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts`: 29 passed, exit 0. Existing reactive-form disabled warnings remain.
Application servers were not launched or restarted, preserving manual startup.
No main integration or GitHub push.
Final backend npm run build passed (exit 0); git diff --check passed. No frontend production build repeated for this focused follow-up.

### Business-understanding phase 1 — 2026-12-04

User approved starting the plan: first define sufficient understanding, write
application-model instructions and prepare expected-behavior cases before the
analysis adapter/UI connection. Added docs/features/business-understanding with
Hebrew definition/experiment plan, model instructions, strict output JSON schema,
15 synthetic expected-behavior cases, a readable Hebrew catalog and an offline
fixture/schema validator. This is application prompt/evaluation preparation, not
a newly installed personal Codex Skill, a second agent or runtime implementation.

Cases cover vague versus sufficiently specific professions, narrative resolving
a short answer, optional missing detail, true/apparent contradictions, multiple
activities, deferral, follow-up resolution, prompt injection and exhausted
clarification budget. Twelve development and three reserved cases; reserved cases
are review-visible, not a blind holdout or statistical proof. Expected decisions:
8 ready/no question, 5 clarification-needed, 2 unresolved/no further question.
The expected labels are authored specifications, not observed model performance.

`node docs/features/business-understanding/validate-cases.cjs` passed exit 0:
15 unique synthetic cases, exact source quotation references, consistent budgets,
12/3 split and valid draft-07 output schema (including positive/negative envelope
examples). It makes zero model/provider/DB calls. Model quality: NOT_EVALUATED.
`git diff --check` passed. No runtime files, UI, schemas, existing readiness gates
or classification logic changed; no app server started/restarted, no paid evals,
no local-main integration and no GitHub push. Existing shared-agent/profile-memory
architecture remains authoritative for a later analysis adapter. Full builds and
app suites were not repeated for these specification/fixture artifacts.

### Business-understanding adapter and bounded diagnostic — 2026-12-04
Added experimental host-invoked adapter, strict local input/output/evidence and owner/business/version validation, 12 offline tests and synthetic-only bounded diagnostic CLI. Existing configured model and quota infrastructure; no API/UI/tool registration, profile writes, classification changes, schema changes or app startup. Shared DEV quota counters are used normally.
Base revision fd0d63a1 plus local changes. Initial --prepare passed. First --run failed before HTTP because AGENT_MODEL was missing; OPENAI_QUOTA_PROFILES was also absent locally. Both existing settings were loaded into the process from primary checkout, preserving worktree key/DB and all env files. First HTTP attempt failed 400 without original provider detail; exact cause and billing unknown. After transport-schema correction (full local validation unchanged), --run-two returned expected decisions for BU-01 and BU-02, with manual semantic review documented in docs/features/business-understanding/diagnostic-2026-12-04.md. Three HTTP attempts total; BU-03 not run, no hidden retries. Successful calls reported 3689 total tokens.
Verification: npx jest src/agent-onboarding/business-understanding.spec.ts --runInBand --silent passed 12/12 before provider run and again after transport fix; final strengthened assertion run recorded below. npm run build passed before and after adapter transport correction. These are mixed local revisions; no claim of full application suite on final commit. No frontend tests repeated because frontend unchanged. No main integration or GitHub push.

Final focused Jest run: 12/12 passed, exit 0 (26.547s), including strengthened enum/transport-versus-local-schema assertions. Offline fixture validator: 15 cases passed, zero model calls. git diff --check passed (line-ending notices only). Adapter source is unchanged from the successful diagnostic; subsequent edits are tests, runner formatting/options and documentation.

### Business-understanding continuation — 2026-12-04
Base 6fe30fd9; adapter TypeScript unchanged. Added explicit --cases selection with 1–3 unique synthetic development cases and runner hash. Kept existing output constraints/expected labels; clarified dimension semantics in schema and prompt v0.3 after inspecting actual omissions, premature-ready commerce and misclassified Zoom field.
Eight bounded sequential batches, 24 HTTP calls total, 64904 reported tokens; no retries/failures in this continuation. Final contract assessed across all 12 development cases: 12 status/question decisions matched and 12 structural/evidence-existence checks passed. Codex content review retains BU-08 evidence-granularity flag; not full semantic approval or readiness for UI/profile writes. Three reserved cases unrun; stability unmeasured. Exact batches, hashes, output evidence, limitations and usage split are in docs/features/business-understanding/diagnostic-followup-2026-12-04.md and reviewed-development-2026-12-04.json.
Focused Jest: 12/12 exit 0 (29.584s), final schema; fixture validation 15/15 exit 0, zero provider calls. CLI negative checks reject duplicate/four/reserved case IDs before provider. No new backend build/full application suite needed for unchanged adapter/TS/UI; prior evidence reused explicitly, not claimed as a fresh final-revision build. No env-file edits, real-user/profile mutations, servers, main integration or GitHub push.

### Evidence completeness prompt fix — 2026-12-04
Base 78c84638. User authorized focused prompt implementation and diagnostic examples. Added per-fact complete-support instructions, allowing atomic facts and requiring identification evidence for pronouns/references when the fact names a specific subject. v0.4 initially passed but a repeated BU-08 exposed work_mode evidence missing activity identity; failure preserved. v0.5 corrected this in two observed BU-08 outputs. Added BU-16 cross-source teaching case and BU-17 missing-subject anti-invention case; original 15 case expectations unchanged. Fixture scope deliberately increased to 17 (14 development, 3 reserved).
Four bounded batches, 11 requests total, 39890 reported tokens; five responses/four unique cases on final prompt (BU-08 twice, BU-16, BU-03, BU-17). Codex content review found no open evidence-completeness issue in those final outputs; not an independent judge, full final-version suite or universal guarantee. Exact revisions/hashes/outputs/failure history/usage in docs/features/business-understanding/evidence-fix-2026-12-04.md and evidence-review-2026-12-04.json.
node docs/features/business-understanding/validate-cases.cjs passed 17 cases with zero model calls; node --check docs/features/business-understanding/validate-cases.cjs passed. Existing adapter/TS/schema/spec files unchanged: previous focused Jest/build evidence reused; no new app-suite or build claim. No model fallback, env-file edits, real-user/profile mutations, UI/classification wiring, server startup, main integration or push.

### Frozen full evaluation and stability — 2026-12-04
User approved all 14 development + 3 reserved cases, then sensitive repetitions. Base 11e6245889d034e47b0e4e893b7543f2466a590d; unchanged prompt v0.5, schema, fixtures, adapter and configured-model fingerprint across all runs. Added explicit --reserved-cases mode with strict split/unique/max-three guards; normal --cases still rejects reserved. Full baseline: 16/17 expected decisions, 17 structural/exact-quote passes. Content flags BU-13 missing ceramic evidence, BU-14 unqualified disputed facts, BU-17 premature ready without teaching subject.
Two extra samples each for BU-08, BU-14 and BU-17: BU-08 evidence/decision correct 3/3 observed; BU-14 asks correctly 3/3 but first disputed facts unqualified; BU-17 decisions ready/clarification_needed/ready (2 premature confirmations). No prompt fixes or expectation changes during the frozen campaign. NOT_READY for profile writes/classification. Full outputs, inputs, hashes, concrete examples, unresolved findings and next actions in docs/features/business-understanding/full-review-2026-12-04.json and full-evaluation-2026-12-04.md. Reviewer Codex, not independent human; reserved visible, now used, not blind holdout.
23 completed provider requests, 84368 reported tokens. 24 admission attempts: one quota-store read ECONNRESET explicitly unpaid/not_sent stopped batch. Read-only DEV SELECT 1 passed; only remaining three planned provider calls resumed. Failed admission preserved, no automatic retry or ambiguous-charge retry.
Verification: fixture validator 17 passed, script node --check passed, split/duplicate/four-case CLI rejection checks passed without provider, git diff --check passed. Runtime TS/schema/spec unchanged: no duplicate Jest/build/frontend suite; previous evidence reused explicitly. No env-file edits, user-profile writes, app startup, main integration or GitHub push.

### Material questions, structured disputes and owner-modal preview — 2026-12-04
User approved the three-step recommendation, and explicitly answered “מאשר חיבור למודל הקיים” after auto-review initially rejected real-data model wiring. Rejection was honored until approval; then POST /api/agent-setup/understanding was implemented under existing Firebase/AI guards with owner/business/version checks, process-local signed 15-minute continuation, up to two answered clarification rounds and a concurrent-owner guard. Model-derived facts are not written to canonical memory and current classification/readiness is unchanged.
Schema v0.2 adds supported/disputed state and issue.factIds. Runtime rejects unsupported conflict links/orphans/unsupported evidence references; projection excludes precisely disputed/linked facts while retaining unrelated same-dimension facts. Optional existing AiCostsService receives trusted owner/actor/business and usage-only reporting, even for later-invalid/stale responses. Shared configured model/quota used; instructions/schema are bundled via existing Nest assets, mirrored against docs and checked offline. Direct Ajv dependency pinned to already-installed 8.12.0; lock diff restricted.
BU-17 rubric deliberately changed following product review: subject optional for high-school teaching on Zoom, no guessing. Added BU-18 material ambiguity and BU-19 focused correction; 19 fixtures (16 development/3 reserved). Historical evals remain unrescored. Prompt final v0.8: preserve unrelated facts after a focused clarification. Decision record and full scope in docs/features/business-understanding/decisions-2026-12-04.md and preview-runtime-2026-12-04.md; synthetic evidence in structured-preview-review-2026-12-04.json.
Verification: final focused backend 3 suites/47 passed exit 0 (48.135s); Nest build passed. Frontend 38/38 passed on pre-final-filter code; final changed view/direct modal consumer 7/7 passed, with production build passed on final source. Counts overlap and are not a full 39-case final run. Warnings observed in unchanged frontend files (styles/initial size/CommonJS/unused component), no budget changes. Offline 19-case schema/fixture/bundle equality validation passed.
Paid synthetic diagnostics: 14 completed provider calls, 68113 total tokens; 6 analyzer-only, 2 service calls exposing unnecessary follow-up, 3 successful v0.7 and 3 successful final v0.8 service calls. Final scenario: dispute → explicit answer → ready with retained wedding service, and teacher Zoom ready without subject. HTTP/Firebase/manual browser journey not executed. Failed imports/0-test start/empty-output exits, 37-case interim UI failures and TS4053 build failure documented before correction, not counted as passing; provider failure finding preserved. No automatic provider retries or full 19-case v0.8 quality claim.
Local model/profile settings remain absent from worktree .env; private ignored .local-ai-dev/start-understanding-preview.cjs loads only the two missing configured values from primary checkout into process, DEV-only, --check passed, --start not executed. Ports remain 4200/3000. No app server startup, schema changes, real-user/profile writes during diagnostics, local-main integration or GitHub push.
