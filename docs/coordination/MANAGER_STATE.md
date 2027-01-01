# Primary manager state

## Owner AI access and Home cache — 2027-01-01

Shmuel authorized local integration of 59e6ec2c5 into 611577d41. [Verification](../tasks/active/onboarding-entitlement-jan01.md) passed with 280 Angular tests, 86 Jest tests and the production build. Manual main verification and GitHub approval pending.

## Watch campaign — local integration

Shmuel approved local main integration of 0e1f041d0 on 013920fe0. [Checks](../tasks/active/watch-campaign.md) passed. Manual main verification and push approval pending.


## Deployment terminal and Feezback fixture — 2026-12-30

Shmuel approved local main integration of c8f9f16a7 on 7dd4a06a6.
[Task and commands](../tasks/active/deploy-tty-feezback.md). Integration
passed all 7 focused Jest tests, the PowerShell progress tests and the Linux
pseudo-terminal test. Manual main verification and push approval pending.

## Home evidence and Gmail graphics — 2026-12-30

Shmuel approved local main only for 39ba9baf1 and 1546b99fd. Candidate
3cfa0d176 includes the invoice pairing from 2aa5452e2 and prefetch from
53708bc7f. Home rematch restricts both pairing and linking to the selected
documents. The single-file path includes the primary receipt. No schema,
production or account changes. Manual main verification and push pending.

db8a13ff3 passed 233 matching and Home server tests and 106 Angular tests.
The production UI build 8a8298dab640ef5c passed with budget and CommonJS
warnings on the identical frontend tree. 3cfa0d176 changed only Gmail backend
files and passed 114 mail tests and Nest build. No new Ionic usage. Focused
checks only. No live smoke or full release suite.

```bash
(cd backend && npm test -- --runInBand --silent --runTestsByPath src/documents/document-pairing.service.spec.ts src/reports/{home-beta,home-beta.actions,home-unlink,evidence-recommendations,intake-matching,matching,transaction-rejection,report-review-identity-scope,home-mail-run}.spec.ts src/document-ai/document-ai.link.spec.ts)
(cd frontend && NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/onboarding-ai-stack.component.spec.ts)
(cd frontend && NG_BUILD_MAX_WORKERS=2 NODE_OPTIONS=--max-old-space-size=5120 npm run build -- --configuration production --progress=false)
(cd backend && npm test -- --runInBand --silent --runTestsByPath src/email-intake/{attachment-rejected,email-intake-runs,gmail-onboarding-benchmark}.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts src/integrations/utils/email-image-asset.spec.ts src/integrations/services/gmail-reader.service.spec.ts && npm run build)
```

## Invoice and receipt pairing — 2026-12-30

Shmuel approved local main integration of 95b861881. Merge 789add28a on
2a8436323 preserves patch 2357af8d1087afdbf9f990c43934703604f8df13.
[Feature and verification steps](../features/invoice-receipt-pairing.md).
The Home recommendation adds an optional invoiceId. Both documents share
one primary payment link, scoped by owner and business. No schema, permissions,
external API, posting rules, bank deduplication or live data changes. No push.

Backend on the merge passed 138/138 in eight suites and the Nest build.
Frontend tree f03d7fd9f9ca8e25ed2f7c175aea173a942bd3a2 is identical to
the tested feature tree. Reused 96/96 Home Chrome tests and production build
dfbd7d8b3478bd25 with bundle size and CommonJS warnings. No new Ionic usage.
Focused development checks only. Manual verification on main remains pending.

```bash
(cd backend && npm test -- --runInBand --silent --runTestsByPath src/documents/document-pairing.service.spec.ts src/reports/{intake-matching,matching,evidence-recommendations,home-beta,home-beta.actions,report-review-read-only,report-review-focus}.spec.ts && npm run build)
(cd frontend && npm test -- --watch=false --progress=false --browsers=ChromeHeadless --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts)
(cd frontend && NG_BUILD_MAX_WORKERS=2 NODE_OPTIONS=--max-old-space-size=5120 npm run build -- --configuration production --progress=false)
```

## Application appearance — 2026-12-30

Shmuel approved local integration of c8b7a5f6a. Combined with current Home
at cf374ec72 in 5fd2ebbf3. Home 111/111 and the production build passed.
[Integration evidence](../tasks/active/KT-theme-book.md). No push. W2 retained
for running manual checks.

## Classification research DEV — 2026-12-30

Shmuel approved local integration of 452d9ebbf on 352d6c2e2. Tested 86a701a3b after merging and aligning with the current Home answer path. 345 Jest tests, offline comparison, backend build and synthetic performance gates passed. [Evidence](../tasks/active/classification-research-dev.md). Local only. No push or deployment.

## Home clarification-only — 2026-12-30

Shmuel approved local integration of 19d09d870 on 4f41ced09. Merge 62f6591da passed 166 backend and 202 browser tests plus both builds. See [verification](../tasks/active/clarification-only.md). No push.

## editable-scopes-card — 2026-12-30

Shmuel approved local integration of 51accf630 on a97be0920. Merge 01d0da80d preserved both patch IDs. Local only. No push.
Jest passed 214/214. Chrome disconnected after 13 tests on the concurrent run. Isolated retry passed 218/218 with a 120s browser inactivity timeout. Focused TypeScript and Angular template checks only. No new production build, live data or release run.

```sh
cd backend && npx --no-install jest --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/reports/home-beta.actions.spec.ts src/reports/home-beta.webinar.spec.ts src/auto-classification/auto-classification.service.spec.ts src/auto-classification/continuation.spec.ts
cd frontend && npx --no-install ng test --watch=false --browsers=ChromeHeadless --progress=false --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --ts-config=/tmp/kt-scopes-integration30.json --karma-config=/tmp/kt-scopes-merge30.cjs
```

The temporary Angular config extends tsconfig.setup-spec.json with both listed specs, polyfills and declarations. Karma uses the project config with a separate port and timeout.

## Home period and classification defaults — 2026-12-30

Local integration of 86e871b53 on 14e79ecb6. See [verification](../tasks/active/home-period-policy.md). No push. Annual editing stays separate.

## Landing SEO and regular prices

See [landing-seo-he](../tasks/archive/landing-seo-he.md). W2 d3b4a29fd delivered and verified on main at c25d93b45. The updated remote base already included demo 9aa5572cf. Hosting handoff completed. W2 returned and reassigned to [offline diagnostics](../tasks/active/diagnostics-mock-stage1.md).


## Angular classification icons and admin tabs — 2026-12-26

Local integration of b945fe863 from 0bd802894. Four setup render and four admin layout executions passed on the identical frontend tree. See docs/tasks/active/angular-category-icons.md for commands and port checks. No push or deployment.

## Onboarding classification card — 2026-12-25

Local fast-forward from 62eb95fc4 to 8a6045c05. The four passing Angular render executions recorded in docs/tasks/active/classification-card.md cover the identical frontend tree. Verified local frontend 4200, backend 3000 and API http://localhost:3000/. No push or deployment.

## Onboarding classification feed — 2026-12-25

Local integration only. Applied e7cbcb4c5 as 3925a0189 on c8f947d79 without importing unrelated origin/main changes. Main defaults confirmed on frontend 4200, backend 3000 and http://localhost:3000/. The focused Angular render command recorded in docs/tasks/active/onboarding-feed.md passed all four executions on 3925a0189 with Node 20.20.2. No release build, push or deployment.

## Seven reusable worktrees — 2026-12-26

Verified on origin/main at 31ed0d13f. Use [the allocation procedure](WORKTREE_POOL.md) before each dispatch.
Use [worker-status.ps1](worker-status.ps1) and the current local inventory and reservations.
Historical slot labels are not assignments. Confirm ownership, branch, path and any holds before editing.

## AI assistant owner access — 2026-12-25

Applied b47a620a as 989095c0 on local 66ff28d0 without importing unrelated remote history. Desktop and mobile chat and warmup require an AI-entitled TRIAL or ACTIVE owner. Setup rollout, server authorization, billing, schema, accounting and external contracts are unchanged. Local integration only.

The initial 40/41 run exposed a missing AutomationActivityService test provider on local main. Updated the menu fixture and reran all 41 successfully with Angular template compilation. Service and direct consumers only. No production build, release, push or deployment.

From frontend with Node 20.20.2:
```sh
NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=4096 CHROME_BIN=/usr/bin/google-chrome ./node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.ai-owner-access.spec.json $(node -p "require('./tsconfig.ai-owner-access.spec.json').include.map(s=>'--include='+s).join(' ')")
```

## Activity banners — 2026-12-25

Local main includes f307d27c. Both viewports passed 55/55 and Angular compilation passed. Main ports 4200/3000 verified. No push. [Verification](../tasks/active/activity-banners.md).

## Expense activity and sync classification — 2026-12-25

Local merge 6adac6c3 integrates da1a6ecc with d5c8d7b5. The two new
automation_seen and automation_activity tables were created and verified
only on keepintax-dev. No other cutover statements ran. On the merged tree,
207 tests across nine Jest suites (including disposable MySQL) and 66 Chrome
tests passed. Angular ngc passed with an unrelated NG8113 settings warning.
No release build, live financial provider test, deployment or push.

## Webinar year-end tips and offer - 2026-12-25

PUSHED and CLOSED at f2582269f on main and codex/integration. Six commits through 1ff1fd3aa on 722cf7e85. Focused presentation verification on the isolated integration tree (identical application files). Landing npm run build:webinar, npm run build, node tests/webinar-boundary.mjs and node tests/calculators.mjs all exited 0. Checked 18 private slides, contents and demo placement, public separation, slogan, list prices 69/109/169 and offers 49/79/119. Worker checked four screen widths. No Angular, Nest logic, billing or schema changes in this delivery. Main defaults 4200/3000. Git only, no deployment. Preserve webinar-dev. Full record at f2582269f:docs/tasks/active/webinar-tip-order.md.

## Open banking terms — 2026-12-25

Latest follow-up: Elazar requested terms_acceptance as the shorter table name.
DEV was renamed without data loss; 18 focused tests and a real single-record
write/independent read/cleanup passed. Only the INSERT identifier changed in code.
Elazar took over production creation manually and reported the table created.
Exact production metadata and application-user INSERT remain unverified; no
production DB connection or mutation was performed by this chat. No deployment.

Follow-up: Elazar explicitly approved keepintax-dev installation only and minimal
critical verification. The table was created and checked; the actual service
persisted one synthetic approval, an independent connection verified its fields
and UTC time, and the owned test row was removed with absence verified. No customer
data/provider calls or production access. Production installation remains gated.
See the task's development activation record; no application code changed.

PUSHED at d51247e66 on main and codex/integration, verified on remote and local
tracking refs. Elazar approved the revised full terms, local-only
schema preparation, and subsequent main integration/push. Clean main 3cd5330a2
preserves the two demo-name commits; worker be879ab1f integrated as 8b5de224f.
79 focused combined backend tests and Nest build passed. Frontend tree matches
the tested worker exactly: reuse 35 AOT tests and its successful production build.
Main effective ports 4200/3000 and API http://localhost:3000/ checked without
server boot or exposing environment values. No DB access, SQL execution or deploy.
The additive acceptance table MUST be separately installed/verified before the
backend is deployed; absent/failed persistence blocks new bank links with 503.
[Task and evidence](../tasks/active/open-banking-terms.md) and
[Hebrew activation instructions](../features/open-banking-terms-activation.md).
This is focused source-delivery verification, not full release/cloud/live proof.

## Approved security fixes — 2026-12-25

PUSHED at 52e834f27 after Elazar's explicit main-delivery approval. Fast-forward
from 7941c3ede preserves the concurrent webinar work. Verified 5461 backend tests,
31 frontend AOT tests, 17 smoke configuration tests and both production builds;
74 opt-in/skipped backend tests are not claimed as passed. Main ports 4200/3000
and API http://localhost:3000/ rechecked. No deployment, live access or schema change.
[Verification and remaining work](../tasks/active/security-launch-review.md)
records provider compatibility, S8, historical credentials/shares, signup console
logging and GitHub-reported dependency alerts requiring triage. Keep the security
worktree for these open follow-ups. This is a documentation-only delivery follow-up.

## Webinar presenter and calculators - 2026-12-25

PUSHED and CLOSED at 02edee8aa on origin/main and codex/integration. Integrated all 44 commits through 81426f19c with 087f57538. Four public calculators, private 18-slide webinar and return to Admin > Content. Angular production, Nest and Astro builds passed. Chrome Headless passed 9 admin and 22 calculator tests, Jest passed 4 guard tests, calculator and public/private boundary scripts passed. Main defaults 4200/3000 with http://localhost:3000/. No deployment. Keep webinar-dev running for the requested demo. Full task at 02edee8aa:docs/tasks/active/webinar-calculators.md.

## Webinar onboarding — 2026-12-24

Local integration of 897cd12a with 9abe3d0b and origin/main 15bc6eca.
Keep overview permission checks and skip live cache recovery for webinar owners.
127 Chrome tests, 357 Jest cases across focused runs and four isolated MySQL
cases passed. Both package builds passed. No push, deployment or live account reset.

## Trial open banking — 2026-12-24

Local fast-forward from 61192556 to 4dffdfd1. Eligible trial owners can connect
without card enrollment. Existing approvals and standard expiry remain effective.
Reused matching checks across focused runs (27 Jest, 27 banking and 6 shell
Angular tests) and both production builds. Verified local ports 4200/3000
and API http://localhost:3000/. No schema changes, live provider test or push.

## Default home — 2026-12-24

Local integration of 1d300aea on b85a9569. The existing /my-account route now
shows only the new home, with overview permissions preserved. Reused 45 passing
Angular tests on identical frontend code. No schema changes, deployment or push.

## Shared home accounts — 2026-12-23

Local integration of 2bd463f4 on 3afdfc72. Reused passing focused checks on unchanged code
(24 controller, 2 source association and 79 Angular tests). No push or live data updates.

## Home beta links — 2026-12-22

PUSHED and verified on origin/main at 7a63ac3ed. Reviewed 59c126530 from eharel-branch-1 against f8946707f. Both builds and focused checks passed. Schema updated in DEV only. Live Drive and bank verification remain separate from Git delivery.

## Two-business onboarding — 2026-12-22

Local integration 64ba7ac0 combines 1fd4dda4 and 0f69c25e. Both introductions,
shared banking, explicit mailbox targets and combined results passed focused
checks (24 server tests and 73 Angular tests per viewport). No push or deployment.

## Mobile onboarding — 2026-12-21

Local integration of d4c7e470 with 78b167fa preserves the mail upload channels and finish label.
The integrated tree passed 60 classification tests, 81 onboarding tests per Chrome viewport
and two additional render checks at 390px. Nest and Angular production builds passed after
separating payment styles within the setup component. No budget changes, schema changes,
external service changes, accounting writes, authorization changes, push or deployment.
The internal results API adds classificationOutgoingCount for automatic progress.

## Simplify quick classification — 2026-12-20

Local main advanced from a0740c01 to e3c7517d. [Verification](../tasks/active/remove-quick-undo.md) covers 53 focused checks. No push.

## Report journeys — 2026-12-20

Local main advanced from ba8438a0 to 64716f8a. [Verification](../tasks/active/2026-12-17-report-scroll.md) covers 127 checks. No push.

## Admin mobile cards — 2026-12-20

Local main advanced from 444e2d21 to 7c157bc1. [Verification](../tasks/active/admin-cards.md) covers 177 checks. No push.

## Admin actions — 2026-12-20

Local main advanced from cdea531b to db601ad5. [Verification](../tasks/active/admin-actions.md) covers tab navigation, catalog actions and responsive layout. No push.

## Primary business in clients — 2026-12-20

Local main advanced from 2be268f6 to 1fd860bb. [Verification](../tasks/active/clients-primary.md) covers primary selection, business switching and RTL layout. No push.

## Home expense menu — 2026-12-20

Local main advanced from 84e214be to f4544902. [Verification](../tasks/active/expense-menu-alert.md) covers banking alert overlap and independent dismissal. No push.

## Settings scroll — 2026-12-20

Local main advanced from 2da71978 to 6abdf816. [Verification](../tasks/active/settings-anchor.md) covers delayed category loading and manual navigation. No push.

## Account association — 2026-12-20

Local main advanced from cc8385b3 to 2ca05688. [Verification](../tasks/active/association-feedback.md) covers selection retention, error handling and retries. No push.

## Registration passwords — 2026-12-20

Local main advanced from e0ae491d to 0533d53e. [Verification](../tasks/active/register-password.md) covers both registration modes at three widths. No push.

## Quick classification progress — 2026-12-20

Local main advanced from f910947f to 3b13a68c. [Verification](../tasks/active/quick-loader.md) covers loading through list refresh on home and cash flow. No push.

## Quick classification and refresh — 2026-12-20

Local main advanced from 1a0867f4 to 3579d614. [Verification](../tasks/active/quick-refresh.md) covers ordered refresh writes, classification retry and retained list updates. No push.

## Quick undo locking — 2026-12-20

Local main advanced from 86ef312e to 713def5c. [Verification](../tasks/active/quick-undo-locks.md) covers 20 Jest cases, 18 ChromeHeadless cases and two isolated MySQL deadlocks on the identical tree. No push.

## Quick classification toast — 2026-12-20

Local main advanced from 810e9485 to 3fc0291a. [Toast verification](../tasks/active/quick-classification-toast.md) passed 16 browser tests and the frontend production build. No push.

## Quick classification — 2026-12-20

Local integration of [quick classification](../tasks/active/quick-classification-safety.md) at `22758ac2` on `e2fde370`. Both builds and 49 browser tests passed. The final targeted server run passed 28 cases, with 37 unchanged expense cases covered earlier. The application tree is unchanged from verification. Main uses ports 4200 and 3000 with API `http://localhost:3000/`. No remote push.

## Business-scoped settings and classification — 2026-12-19

Local integration candidate `508e5f54` includes `c1af139d` and `c19b1e73`.
The combined checks passed 107 backend and 40 browser tests and both builds.
Main defaults verified on ports 4200 and 3000. No push authorized.
See the [verification record](../redesign/worklog.md#2026-12-19--business-selection-in-category-settings-and-transaction-classification).

## Document numbering and business settings — 2026-12-09

PUSHED: the five document-numbering and business-card commits were applied on
`fc04d81f8` and verified at application candidate `c080b711d`. Integration
verification passed 9 backend and 74 frontend tests. Previously successful
production builds apply to the identical application trees. Main port
configuration was verified at 4200/3000 with API `http://localhost:3000/`.
Task: [Document numbering settings](../tasks/active/document-numbering-settings.md).

## Release verification and development speed — 2026-12-09

PUSHED 2b7ae1622: local-only release mode shares deployment's local gates and caches.
Passing backend/smoke tests survive later build failures for matching inputs.
Development compilation now follows explicit focused-coverage rules; full release
tests/builds remain release gates. Offline verify/cache and real Git/npm fixtures
passed. No app suite/build rerun, production access, schema or deployment.
Task: docs/tasks/active/release-verification-development-speed.md.

## AI menu admin/demo visibility — 2026-12-09

PUSHED (23635e0d9): shared desktop/mobile AI menu now requires the existing admin/demo
onboarding eligibility in addition to own AI access. Direct chat/API unchanged.
One focused menu regression and frontend production build passed; existing
build warnings remain. Main ports 4200/3000/API localhost:3000 verified.
No backend/schema/production access or deployment. Delivery record:
docs/tasks/active/ai-menu-admin-demo.md.

## Admin/demo onboarding rollout — 2026-12-09

User approved limiting onboarding to administrators and registered demos.
Own AI entitlement remains required; ordinary chat AI access is unchanged.
UI host/links/routes and server onboarding endpoints enforce the rollout.
Verified on b39fa3aee plus the isolated change: 15 backend tests, 23 frontend
checks, Nest build and Angular production build passed. Main ports 4200/3000
and API http://localhost:3000/ verified; ignored worktree overrides excluded.
No schema, production access, deployment or changes to existing automation jobs.
PUSHED: 35bd44b80, verified local main/origin/main/codex/integration equality.
Delivery record: docs/tasks/active/onboarding-admin-demo-rollout.md.

## Billing/proration/history — main delivery 2026-12-09

Elazar explicitly authorized commit and push of the accumulated local work.
Source commit d0b9e1b59 preserves all 51 reviewed paths from main b81230cf7.
Origin/main had advanced to 88f1e8afc (67 commits); its changes were merged
without conflicts into codex/integration, preserving all upstream work.
No schema migration, production access, payment or deployment is authorized by
this delivery. Existing demo correction and diagnostics are documented in their
task records. Final verification and delivery status are recorded in
docs/tasks/active/billing-dec09-main-delivery.md.

PUSHED: 22f73d096 was fast-forwarded to main and pushed atomically with
codex/integration. Combined verification passed: 248 focused backend tests,
32 focused UI tests, Nest build and Angular production build. Local ports
remain 4200/3000, API http://localhost:3000/. No production deployment.

## Chat customers and document drafts — local integration 2026-12-08

Elazar explicitly authorized local main integration. Clean main 071a8d2c was
fast-forwarded to tested integration e4b0258a after merging current main into
codex/agent-document-drafts and resolving additive ports/services, onboarding,
catalog entity registration and appended regression tests. Owner-wide customers,
approved createClient/updateClient, seven draft types, editor handoff and default
recipient email policy are included. Existing manual issuance boundaries remain.
Verification: 117 backend tests and 101 frontend tests passed; 43 focused agent
tests passed with explicit AGENT_MODEL; Nest/agent/Angular production builds and
JavaScript TypeScript noEmit passed. Native typecheck executable was unavailable.
A nonexistent backend test selector contributed an explicit ENOENT failure and
was not counted. Broader cost/stream/question tests reproduced 10 failures on
unchanged main; broad agent suite is not green. Full evidence and commands:
docs/tasks/active/agent-document-drafts.md. Main launch config is 4200/3000 with
API http://localhost:3000/. Current port-3000 process belongs to onboarding-setup,
not main; no other task's server was stopped. No fresh live model E2E, SQL
execution, push or deployment. Main personal testing/push approval remain pending.
Private backup verified under C:/Users/user/Keepintax/.private-backups/agent-document-drafts-20261208;
feature branch/commits are retained. Git removed worktree registration; Windows
long-path leftovers were removed after verifying the exact path and all 12 backup hashes. The directory is absent; about 7.42 GiB volume free-space gain was observed.

## Personal prices per plan — local integration 2026-12-03

Elazar explicitly authorized local main integration. Main was clean, fetched and
matched origin/main at 28771ea5. codex/integration and main were fast-forwarded to
333d5fb9 without conflicts. Main local configuration is frontend 4200/backend 3000,
API http://localhost:3000/ and synchronize disabled. Combined main verification:
63 backend Jest, 20 migration unit and 19 frontend Chrome tests passed; Nest build
and Angular production build passed (hash 71e4b423084be5c1, 3.19 MB initial). No live DB operation,
server restart, push or deployment is part of this integration.
Task evidence: docs/tasks/active/user-plan-pricing.md. Private local environment
and logs are backed up and verified under C:/Users/user/Keepintax/.private-backups/user-plan-pricing-worktree-20261203.
The clean, fully merged feature worktree was removed without force after the
checks and backup verification; branch and commits remain. Approximate volume
free-space gain: 2.84 GiB. Main manual verification and explicit push
approval remain separate and pending. Later delivery edits are documentation only.

## Transaction cache — verified local integration 2026-11-30

Elazar authorized local main integration. Feature commits cb2b04ca/dce0eed0 were
merged on current local main without conflicts; integration revision 4b01fc50
also preserves the concurrent documentation commit 5fd1a04b. Combined checks:
76 focused frontend tests and a Node 20 production build (hash 8e579da5c24cc455).
The final delivery record changes documentation only; the tested frontend tree
62f33704eb18d3ddf54e479bd3e7bcbb4c26920b is preserved. Main local launch ports
were verified as 4200/3000 with API http://localhost:3000/. The pre-existing
untracked journey-timings.local artifact is preserved. No push or deployment:
manual main testing and explicit push approval remain outstanding.

Elazar subsequently requested shutdown and cleanup. The 4201/3001 servers
and their watcher were stopped, local ignored configuration/data was backed up
and verified privately at C:\Users\user\AppData\Local\CodexPrivateBackups\transaction-cache-20261130-231932, and the clean, fully merged
transaction-cache worktree was removed with git worktree remove without force.
Branches and commits remain intact. Removed file payload was approximately
8.05 GB; see docs/tasks/active/transaction-cache.md for verification details.

## Category UI source delivery — 2026-11-29

Elazar explicitly approved integration and push with minimum checks. Candidate
codex/integration-category-ui combines current local/remote main def9c1cc with
five reviewed category/card UI commits through 6e80ed4d without conflicts.
Selected-card details remain read-only; accounting data and APIs are unchanged.
Main local startup configuration verified as 4200/3000 and
http://localhost:3000/, with no main port override. Existing untracked output
artifacts are preserved. Minimal combined verification and final delivery are
tracked in docs/tasks/active/category-ui-main-integration.md. No deployment or
database operation is authorized by this source-delivery task.
Combined verification passed: six isolated component tests and one Angular
production build (hash 022171d69787d427), plus diff checks. Main was fast-forwarded
and pushed to 1f3c043a; live remote verification matched that merge commit.
Only main was pushed; the task-specific integration branch remains local.
This documentation-only follow-up records delivery. No broad suite or backend
build was run, and existing output artifacts/worktrees are retained.

## Email history and admin mailbox pulls — local integration 2026-11-28

Elazar explicitly approved local main integration with no GitHub push. Clean main
was fast-forwarded from 1b5b7771 to 52037bbe, preserving both reviewed feature
commits. Owner date windows start January 1 of the current Israel calendar year;
admin historical imports support connected-mailbox checkboxes and Select all.
The integrated main revision passed 48 focused backend tests, 9 focused frontend
tests, Nest build and Angular production build. Effective main development ports
were verified as frontend 4200, backend 3000 and API http://localhost:3000/.
No live import, DB/schema change, server restart, push or deployment was performed.

The clean email-admin-history worktree and branch are retained because active
frontend/backend servers still run from it; cleanup would disrupt the user.
Details and exact commands are in docs/tasks/active/email-admin-history.md.
Only documentation changed after the tested executable revision. Main manual
verification and push remain separate future approvals.

## KT-090 Uniform File sandbox and production preparation — 2026-11-26

Elazar approved main integration and push of the five follow-up commits
`d7edda60`, `ef4b603a`, `afe49ef1`, `f498428e`, and `7367ca22`. Candidate branch
`codex/integration-kt090` is based on current main `7cdc8580`; it contains safe
Daily Token callback errors, owner-bound restoration of report selection after
OAuth, space-delimited Daily Token scopes in both environments, sandbox
acceptance evidence and production configuration guidance. Invoice Long Time
Token scope behavior is unchanged. Operator-supplied metadata verified the
expected production table columns/indexes/business FK targets and exact
submission-state enum; Codex did not access production or apply DDL.

Main's local development configuration was checked before integration:
frontend 4200, backend 3000 and API `http://localhost:3000/`, with no ignored
worktree port override or relevant process override. The main checkout is clean;
the feature worktree's pre-existing untracked `output/` is preserved and is not
part of delivery. Both Uniform File activation switches remain false in the
preparation instructions. Source delivery does not authorize deployment or
activation; security/monitoring acceptance and the live canary remain open in
KT-090. Verification and source-delivery state are recorded in that task.
Combined verification passed: 55 focused backend tests, 12 focused
ChromeHeadless tests, Nest build and Angular production build. Existing Angular
unused-import, budget and CommonJS warnings remain; no failed check was bypassed.
Delivery `7375109b` was fast-forwarded to clean local main and pushed atomically
with `codex/integration-kt090`; both live remote refs were verified equal to local
main. This follow-up records source delivery only. GitHub's repository dependency
advisories remain outside this fix and require the separate security audit.

## KT-127 admin demo subscription visibility — 2026-11-24

Admin Billing now hides demo subscriptions by default and exposes them through
an explicit "הצג משתמשי דמו" toggle. Visible demos are labelled; manual debt
and one-off charge actions remain available only for the dedicated billing-QA
profile. Subscription history without a current User is omitted from the
user-facing list, preventing old demo-reset subscriptions from rendering as
nameless rows; no billing history was deleted. Integration `3efbc98f` passed
21 focused backend tests, the final 14-test service rerun after the orphan
fixture correction, 15 focused frontend tests, both production builds and
`git diff --check`. Main's required local ports remain frontend 4200, backend
3000 and API `http://localhost:3000/`, with no process override. No schema,
production-data, accounting or provider change was made. Production deployment
remains an operator action; generic-table floating action borders are unchanged.

## KT-126 Cloud Build Dockerfile compatibility — 2026-11-23

The production source build stopped safely before creating a Cloud Run
revision because its legacy Dockerfile parser rejected the BuildKit-only
`RUN --network=none` flag on the final agent image probe. The Dockerfile now
uses portable `RUN node scripts/check-agent-image.cjs`, retaining the mandatory
filesystem/export/disposal contract check. A focused regression prevents
reintroducing BuildKit-only RUN network flags. Source/integration `443eb431`
passed 5/5 focused tests, a clean npm 11.6.2 backend install and the Nest
production build. Main's required local ports remain frontend 4200, backend
3000 and API `http://localhost:3000/`. No application behavior, dependency,
schema, production data, environment, traffic or deployment action changed.
The operator must rerun the guarded release; the failed Cloud Build created no
candidate revision and changed no production traffic.

## KT-125 deterministic release installs — 2026-11-23

The Stage 4 release failure was caused by a backend `package-lock.json` that
did not contain the nested `google-auth-library@11.3.4` graph required by the
current manifest under npm 10.9.7. The backend lockfile is synchronized without
changing application code, package manifests, schema, deployment configuration
or production data; the user's current frontend lockfile is preserved.
Integration `7f783539` passed independent clean `npm ci` installs for backend
(1,177 packages) and frontend (1,492 packages), followed by both production
builds. The required main local-port check confirmed frontend 4200, backend
3000 and `http://localhost:3000/`, with no process or local port override.
Existing engine/deprecation and Angular budget/CommonJS warnings remain
non-fatal. Production deployment remains an authorized-operator action under
`PRODUCTION_POLICY.md`.

## KT-124 SHAAM draft completion — 2026-11-23

OAuth recovery drafts are excluded from issued-document listings, the SHAAM
success page delegates return navigation to the guarded `/doc-create` route so
the first click waits for authoritative access state, and allocation
finalization closes a linked open transaction-invoice parent in the same
database transaction. Integration tip `4d6669b6` passed 4 focused backend and
4 focused frontend tests plus both production builds; the required main local
port check confirmed frontend 4200, backend 3000 and
`http://localhost:3000/`. No schema, journal-value, authorization-policy,
external SHAAM contract or production-data change was made. Existing production
parent 40000 is not repaired retroactively. Production deployment remains an
authorized-operator action under `PRODUCTION_POLICY.md`.
Source delivery `4ca92d16` was pushed to `origin/main` and
`origin/codex/integration-kt124`; the final task-status tracking commit follows.

## KT-116/KT-117 Allocation button borders and risk-based gates — 2026-11-19

All white actions in the document-allocation decision and completion dialogs
now use the existing `WHITE_BORDER` variant, preserving a visible black outline
without changing the global white-button style. The repository quality gates
now classify changes by risk: local presentation-only edits use a direct
template/component assertion plus the frontend build and visual check, while
behavioral, shared, service, backend and infrastructure changes retain broader
targeted verification. The original focused runs passed 52/52 allocation/table
tests and 27/27 doc-create tests; after reconciliation with the newer remote
main, static allocation-style checks and the Angular production build passed.
Feature commit `aa549003` and governance commit `362ec52b` were pushed through
delivery `362ec52b`. No backend, database, accounting, external-service,
production, or deployment action occurred.

## KT-114 Hosted checkout terminal result — 2026-11-15

CardCom `GetLpResult` non-success responses now release a hosted checkout only
when they echo the exact LowProfile, terminal and ReturnValue identity and carry
no successful or transaction-bearing signal. Credential, transport, malformed,
foreign and conflicting results remain fail-closed. Bounded provider response
code/description persist for admin diagnosis, later transport failures no longer
erase the last provider diagnostic, and token-free request/outcome logs make the
read-only CardCom check visible. Integration commit `7aa60eb6`; three focused
Jest suites / 76 tests and the Nest production build passed on the isolated
integration tree. No schema, production data/access, credential, provider-write,
amount, VAT, receipt, accounting or deployment operation occurred.
Delivery `57150ad6` was pushed and verified on `origin/main` and
`origin/codex/integration-kt114`; production still requires a normal backend
deployment.

## KT-107 Drive OCR at-most-once — 2026-11-10

Drive-backed OCR now persists a unique `PROCESSING` claim before Claude is
called. Every live row and content checksum is a permanent automatic-processing
claim, including provider/parser failures and rejected documents; same-batch
duplicates are claimed before the first result is known. Failed files move to
`processed/` and cron, report navigation, immediate upload, WhatsApp and email
intake cannot call Claude for them again. The explicit stateless form-prefill
OCR endpoint is unchanged. Integrated commit `6ba1c4af`; focused verification
on integrated `main` passed 4 suites / 19 tests and the Nest build. No schema,
production, authentication, accounting or external-provider operation was
performed; normal backend deployment is still required for production effect.
Delivery `97451bff` was pushed to `origin/main` and
`origin/codex/integration-kt107`; the final task-state commit records remote
verification only.

## Direct-card cashflow — local main integration, 2026-11-05

Elazar authorized local integration for personal main testing and explicitly
forbade pushing. Merged main 99e604b0 into codex/direct-card-cashflow at 3880d3bf,
preserving permanent source-ID handling, consent-aware sync and full-sync retry.
Included his final copy edits. Approved Direct-card imports replace old skip
expectations; bank exclusion remains owner opt-in by stable SYSTEM subcategory.
Combined checks: 23 backend suites / 277 tests and six frontend suites / 59 tests
passed; isolated-output Nest build and Angular production build passed (existing
budget/CommonJS warnings). No production, provider or DB operation during merge;
the approved dev schema was already applied. Deliver verified descendant to local
main only. Retain feature worktree; no push until Elazar personally tests the
current main revision and explicitly approves. See
[task evidence](../tasks/active/direct-card-cashflow.md).

## Billing existing-invoice recovery — local main integration, 2026-11-03

Elazar authorized local main integration after review and combined checks, with
no push until his personal test and explicit approval. Integrated current main
978ea5ca into the existing billing feature at e25fa17e, preserving global schedule
disabling and the newer Lychee/WhatsApp modules. Retained both start commands and
added schedule-switch regression coverage. Backend: 39 suites / 575 tests and
2 native adapter tests passed; Nest build passed. Frontend: 3 real Chrome tests
and production build passed, with nonfatal budget/CommonJS warnings. Review found
no blocker; no schema, production, provider, ignored-env or runtime change was made.
Validated descendant prepared for local main fast-forward; see
[task evidence](../tasks/active/billing-pdf-recovery.md). Keep the feature worktree
and all commits local until Elazar tests current main and approves pushing.

## KT-104 Uniform File branch completion — 2026-10-29

Reconciled the long-lived Uniform File branch with current `main`, preserving
the newer restart-safe submission architecture while adding verified tsandbox
response handling, owner-only SHAAM network operations, token-rejection
recovery, SMS MFA foundations and security monitoring documentation. Focused
backend verification passed 10 suites / 96 tests; Nest and Angular production
builds passed; dedicated Uniform File and MFA TypeScript spec programs passed.
Integration `fed29415` was pushed by normal fast-forward to the feature branch
and `main`. No production, taxpayer-data, portal, Firebase or Cloud mutation
was performed; those external activation gates remain explicit.

## KT-106 Allowlisted Cloud Run startup diagnostics — 2026-10-27

Stage 8 no longer retrieves arbitrary ERROR messages and then attempts to
redact them. Its exact-revision Cloud Logging query now accepts only explicitly
allowlisted safe prefixes, and the local parser requires a complete approved
shape before reconstructing output from constrained numeric captures. The
current allowlist contains only catalog-integrity failures; unknown messages,
stacks, probes, and secret-bearing free text retain the original gcloud error.
Release regressions passed in Windows PowerShell 5.1 and PowerShell 7.
Delivery `8fcdef24` is ready for push; Codex performed no production action.

## KT-105 Cloud Run startup failure diagnostics — 2026-10-27

Failed Stage 8 candidate deployments now query ERROR logs for only the exact
expected Cloud Run revision and surface one concise application exception as
the terminal failure reason. Generic startup probes no longer hide the real
cause. Output is single-line, capped at 500 characters, and redacts common
credential fields and bearer tokens; raw JSON and stacks are not persisted.
Empty logging results retry briefly, while log-read failures retain the
original gcloud error. Release regressions passed in Windows PowerShell 5.1 and
PowerShell 7. Delivery `452e640a` is ready for push; Codex performed no
production action.

## KT-104 Public registration smoke gate — 2026-10-27

Stage 13 was traced from its Playwright artifact: `GET /auth/get-cities`
succeeded with 200, while an unauthenticated root-app refresh called
`GET /billing/me`, received 401, and could race the public registration route
back to login. Billing refresh on selected-client emissions is now gated on an
authenticated user. The read-only smoke requires cities status 200 and reports
critical HTTP failures with exact status, method, and URL. Focused frontend
tests 2/2, smoke unit tests 8/8, and the Angular production build passed.
Delivery `1f33b6b8` is ready for push; Codex performed no production action.

## KT-103 Cloud Run job environment arguments — 2026-10-27

The guarded release again stopped safely at Stage 10 because the custom gcloud
dictionary delimiter was escaped for a different shell layer and rejected by
Windows PowerShell/gcloud. Job environment and secret flags now use sorted,
comma-separated `KEY=VALUE` entries; plain values remain Base64 encoded and
comma/newline input is rejected. Exact encoding and unsafe-input regressions,
the full release fixture suite, parser checks and 8 smoke config tests passed.
Delivery `5986c185` was pushed and verified on local/remote `main`. The operator's
candidate remained at zero traffic; Codex performed no production action.

## KT-102 native stderr release logging — 2026-10-27

The first quiet-console Apply incorrectly treated gcloud's successful
"browser opened" stderr progress as a terminating Windows PowerShell 5.1 error.
Native stdout/stderr now streams to the detailed log while native failure is
classified exclusively by exit code; stdout-only JSON capture remains isolated.
Nested smoke scripts run through the same boundary in child PowerShell
processes. Fixtures cover stderr+exit 0, stdout with simultaneous stderr, and
exit 7. Release regressions, parser checks and 8 smoke config tests passed.
Delivery `f34bb513` was pushed and verified on local/remote `main`. Codex ran no
production command or deployment.

## KT-101 quiet production release logging — 2026-10-27

The guarded production release now prints only the detailed-log path, stage
START/COMPLETE progress, concise failure/safety/rollback status and final
outcome. Full command, npm, test, build and cloud output streams in real time to
a unique UTF-8 file under git-ignored `deployment-logs/`; successful and failed
runs record a stage summary and full failure record. Fixture-backed quiet-output
and failure-log regression tests, PowerShell parsing and 8 smoke config tests
passed. Delivery `89bbe32d` was pushed and verified on local/remote `main`.
Dependencies were not changed, and Codex performed no production action.

## KT-100 smoke job optional environment repair — 2026-10-27

The first guarded production release reached a healthy zero-traffic candidate
but stopped safely before promotion because the smoke-job configurator read an
optional Cloud Run `valueFrom` property directly under PowerShell strict mode.
Both source-inventory scripts now read optional plain/secret environment fields
and network annotations safely. Fixture coverage reproduces all-plain production
shape plus mixed Secret Manager shape under strict mode. Release regression,
three PowerShell parser checks and all 8 smoke config tests passed. Delivery
`6513b882` was pushed and verified on local/remote `main`. Codex performed no
production access, job update, traffic change or deployment.

## KT-099 backend test baseline repair — 2026-10-27

The backend regression gate exposed by the guarded release attempt was restored
without changing runtime behavior. Ten stale assertions were aligned with the
current document, report, catalog, demo-data and user contracts; two additional
legacy user/auth suites were rewritten against the current APIs. The complete
backend run passed 188 suites and 1,820 tests, followed by a successful Nest
build and `git diff --check`. Delivery `85361511` was pushed and verified on
local `main`, `origin/main` and the remote branch. No schema, production data,
credential, production access or deployment action occurred.

## KT-098 production release orchestrator — 2026-10-26

The guarded PowerShell release orchestrator was locally verified and pushed to
`origin/main` as `1d79885d`. It validates a clean synchronized main branch,
performs interactive gcloud/Firebase login, builds and tests locally, deploys a
zero-traffic backend candidate, binds private smoke jobs to its immutable image,
promotes exact backend/frontend versions, runs signup/login/cleanup smoke, and
attempts rollback after post-promotion failures. Release-script regression
tests, six PowerShell parse checks, eight smoke unit tests, exact-image fixture
validation, and `git diff --check` passed. No production read, deployment,
database access, schema change, credential access, or live smoke run was
performed by Codex; production plan/apply remains an operator action under
`PRODUCTION_POLICY.md`.

## Open banking disconnection source delivery — 2026-10-25

User explicitly authorized final tests, main merge and GitHub push without
production deployment. Initial fetch: primary main5fbbc1ee was20 commits behind
origin/main cb3c70ea, with no local-only commits. User separately approved
preserving non-overlapping untracked checkout items. Clean codex/integration
was fast-forwarded to current remote main, then merged feature4b6e84a2 without
conflicts as46a1868e. Independent review found no blocking findings and confirmed
latest Settings proprietor behavior remains intact.

Integrated validation:24 backend suites/255 tests,89 focused ChromeHeadless
tests, Nest build and Angular production build(hash2b2aa17d34c60540) passed.
No feature schema/SQL/environment/lockfile change. No provider call, database
write, runtime restart, credential/configuration change or production access
occurred during final delivery. Source delivery is separate from deployment.
Feature worktree retained for existing local DEV follow-up. Delivery bookkeeping
is the only change after the tested merge candidate.

## Admin Cardcom refunds source delivery — 2026-10-22

Elazar explicitly authorized merging the refund feature into main and pushing,
excluding deployment and production SQL. Feature was rebased without conflicts
on current origin/main 4dc1306d. The tested code tip 3f5f1163 was fast-forwarded
to primary main and atomically pushed with codex/integration-admin-refunds;
both remote refs were verified with ls-remote. Existing untracked app-mapping
was preserved as authorized. Other integration worktrees were not changed.

Validation: 45 backend suites/556 tests (billing, credit journal, SHAAM), 32
focused frontend regression tests, 9 rollback-only real dev schema checks,
backend and production frontend builds passed. Latest user history preview
additionally passed 10 focused history/cancellation tests and a frontend build.
No executable change followed these checks. Document-only delivery bookkeeping
follows the verified code tip. Feature worktree is retained for pending release
review and dev follow-up.

Refund schema was applied only in dev earlier. Standalone production
preflight/apply/verify SQL and docs/features/admin-refunds-release.md remain
pending owner approval; the apply approval marker is unchanged. New SQL was
reviewed statically, not executed/rehearsed. No production access, provider call,
SQL, runtime/config change or deployment occurred during source delivery.

## KT-085 SHAAM allocation state machine — 2026-10-21

Supplier-side invoice allocation now uses `Invoices/v2/Approval` without the
customer-authorized Invoice Information recovery call. Durable attempt rows,
leases and payload hashes block automatic replay of `PROCESSING` and
`UNKNOWN_OUTCOME`; successful allocations are committed before local
PDF/journal finalization. Admin-only audited resolution supports externally
confirmed non-acceptance or a verified allocation number. Sanitized UI states,
structured non-identifying logs, an admin tab, cutover SQL and a Mermaid flow
document were added. Sixteen focused backend tests, 29 focused frontend tests,
the Nest build and Angular production build passed. Delivery `27b28afe` was
pushed and verified on local/remote `main` and `codex/integration-kt085`.
Section 25 of `docs/redesign/cutover.sql` was subsequently applied to
`keepintax-dev` on 2026-10-21 at Elazar's explicit request. Verification found
all 22 columns, five indexes (including `PRIMARY`) and the `documents` foreign
key. It was not run against production/prodcopy; no live SHAAM call, production
access or deployment occurred.

## KT-084 Shani demo credential update — 2026-10-21

The `partner-candidate-couple` fixture now uses
`shani-demo@keepintax.co.il` / `Shani-demo2026`, with focused assertions for
both exact values. The profile remains REGULAR-only and its roles, permissions,
synthetic banking data, and Feezback protections are unchanged. Integrated code
`8631e4d8` passed the focused Jest profile suite (5 tests) and the Nest build;
local main, `origin/main`, and `codex/integration-kt084` reached that code
commit. No Firebase/DB profile was created or changed, and no schema,
production-data, provider, accounting, authorization, or deployment action
occurred.

## SHAAM sandbox status copy delivery - 2026-10-20

KT-082 distinguishes the expected Tax Authority sandbox business restriction
from genuine connection-status failures in Settings. Real businesses shown
against a tsandbox backend now receive explicit sandbox copy and a disabled
connect action, while unexpected errors retain the generic failure state. Four
focused Angular tests and the production build passed. Code delivery
`54b975a7` was pushed to `origin/main`; no backend guard, schema, accounting,
external contract, production access or deployment changed.

## SHAAM settings and allocation confirmation delivery - 2026-10-20

KT-081 adds per-business Tax Authority invoice-allocation connection status and
an explicit connect/reconnect action under Settings > Permissions and Accounts.
Reconnect deliberately starts a fresh OAuth flow even for an active connection,
allowing newly configured scopes to replace the stored grant. Pending documents
now require confirmation displaying the document number before recovery or
Approval begins. Four focused Angular tests and the production build passed.
Code delivery `9b86283e` was pushed to `origin/main`; no backend, schema,
accounting, external-contract, production-access or deployment change occurred.

## SHAAM safe invoice observability delivery - 2026-10-20

KT-079 replaces identifying invoice-allocation logs with one structured,
searchable outcome event for each SHAAM Approval, confirmation-recovery and
allocation-details call. Events include operation, environment, gateway host,
HTTP status, duration, configuration/result booleans, bounded error category,
strictly validated provider error code and an allowlisted derived reason; they
exclude tokens, payloads, raw provider messages, VAT/customer/business numbers,
invoice/allocation references, dates and amounts. Combined verification passed
all 8 SHAAM suites / 47 tests plus the Nest build. Code delivery `7b386194` was
pushed to `origin/main` and `codex/integration-kt079`; no schema, API contract,
accounting behavior, production access or deployment occurred. Elazar must
deploy the backend revision before retrying the production recovery request.

## Designer demo sandbox delivery — 2026-10-20

KT-078 adds an isolated regular-user designer sandbox created from Admin Panel
> Demo Data. It carries synthetic bank/card data, the only self-reset
capability, full DB-graph restoration while preserving Firebase identity, and
server/client protection from admin/accountant customer areas. Login, manual
sync and source retry cannot call Feezback for this fixture. Combined
verification on refreshed `origin/main` passed 6 backend suites / 21 tests,
Nest build, and Angular production build. The Angular unit-test target remains
blocked by documented unrelated legacy spec/type errors. Delivery includes the
previously approved KT-077 deferred-task document, changes no schema, touches no
production data or provider, and performs no deployment.

## Table actions integration — 2026-10-15

Elazar explicitly requested main delivery of `codex/table-actions` source
`7ac0bcad`. The isolated integration branch `codex/integration-table-actions`
starts from refreshed main `5a9afbd3`. Current pending-only SHAAM recovery/resume
and account-image changes are preserved during conflict resolution. Combined
frontend verification and delivery evidence is recorded in
`docs/tasks/active/table-actions.md`. No backend/schema/production changes.
Code integration `66379184` passed 40/40 focused frontend tests and the full
production Angular build. Atomic push of main/codex-integration succeeded;
remote main and codex/integration were verified at that code commit before
this documentation-only delivery record. No production deployment occurred.

Last reviewed: 2026-10-07

## Integration baseline

- Main baseline incorporated before KT-016 integration: `0bdbfc15`
- Manager branch: `codex/integration`
- Production access: disabled by standing decision.

## Active work

- `KT-009`: Gmail forwarding-verification delivery is on `origin/main`; waiting
  for final user validation before archival.
- `KT-012`: repository Markdown and development-instruction architecture cleanup
  is approved, verified, and delivered through integration commit `8a54f63c`.
- `KT-015`: reports endpoint authorization hardening is verified and delivered
  through integration commit `7b183989`.
- `KT-016`: unified admin catalog tabs and SYSTEM-card creation are verified and
  delivered to `origin/main` through `bb784bae`.
- `KT-017`: admin educational-content pilot with the first three self-employed
  guide slides is verified and delivered to `origin/main` through `5cd8012b`.
- `KT-018`: refined self-employed guide opening sequence is verified and
  delivered to `origin/main` through `5a099fb2`.
- `KT-019`: VAT report attachment parity for manual and Drive source files is
  verified and delivered to `origin/main` through `8f1078ce`.
- `KT-023`: the Tax Authority compliance knowledge base is manager-reviewed and
  ready for delivery through documentation commit `3e0997f3`; it contains 11
  checksum-verified official PDFs, a requirements matrix, prioritized gaps, a
  verification plan, and SHAAM reconciliation. No application code, schema,
  production access, or live external request was involved.

## Pending integration

- KT-021 full-guide continuation approved on 2026-10-05: all 37 source commits
  `9665cd78` through `6c2aa43b` integrated over main `d68ea0ce`, code head
  `77c44187`. 41 focused guide/calculator tests and frontend production build
  passed. Subsequently rebased onto `56bf924d`, reran 41 tests and build,
  and pushed/remote-verified full delivery through `1ab097b4` on main and
  codex/integration-kt021. No backend, preview or unrelated CI changes.
  This expands the older September scope below. Preserve the live worker tree.

- KT-021 approved guide through source `4d99d388` is verified on
  `codex/integration-kt021` over fresh main `daedd44d` (code head `26b6387f`).
  23 focused Angular tests and the full frontend production build passed.
  Pushed and remotely verified through `91a88e38`; unrelated CI work and the
  newer payroll slide are excluded. Local main is aligned.
  Preserve the live worker worktree/server on port 4201 after delivery.

- KT-027 and KT-028 passed combined verification and were pushed to `origin/main` through `be15a03c`. The standing local `codex/integration` branch contains unrelated, undelivered CI work (`bf682e70`), so these fixes were integrated on `codex/integration-kt027-kt028` without that change. No production deployment was performed.
- KT-029 fixes admin SYSTEM sub-category card reassignment and save feedback. Worker and clean integration trees are identical (`6d717f76`); focused Jest and both production builds passed. Integrated as `bb28cfc1` on `codex/integration-kt029` because the standing `codex/integration` branch still contains unrelated, undelivered CI work. Pushed to `origin/main` through `c00c8abb`; no production access or deployment was performed.
- KT-030 adds admin creation of SYSTEM expense sections with an editable, suggested free block code. Worker commit `f4034f80` passed 48 focused Jest tests, five final section-specific tests, and both builds. Integrated and pushed through `4ee8ba48` on `codex/integration-kt030` and `origin/main`; the standing `codex/integration` branch still contains unrelated, undelivered CI work. No schema, production access, or deployment is involved.
- KT-039 isolates authenticated profile/business caches per browser tab and
  hardens the admin UI route plus three legacy backend triggers. Code commit
  `b26ddef0` passed 8 focused frontend tests, 11 backend security tests, and
  both production builds. It was pushed through `f78f1fef` on
  `codex/integration-kt039` and `origin/main` because the
  standing `codex/integration` branch still contains unrelated, undelivered CI
  work. No schema, production access, or deployment is involved.

## Open decisions

- Add the second developer's shared profile after their name, role, and owned
  areas are supplied.
- None affecting the documentation architecture. The second developer's
  profile can be added later without changing the shared workflow.

## Next step

Review the P0 compliance findings with an Israeli accountant/tax adviser and
the relevant legal/security reviewers before approving implementation tasks.
No production deployment was performed.

## Document PDF and identity images integration — 2026-10-15

Elazar accepted the local feature and explicitly requested delivery to main. Repository: TaxMyself-dev/TaxMyself; refreshed remote/main baseline 020632b2. Integration retains current main changes, uses the new renderer exclusively and fixed clean signing template 3IfhJjgmAp. Only FILLFASTER_API_TOKEN remains secret configuration. Two nullable image columns were previously applied to authorized development DB only; no schema statements or production actions run during delivery. Other feature refs are preserved. Combined validation and push outcome are recorded in docs/tasks/active/document-pdf-redesign.md.

## PDF pipeline and preview delivery — 2026-10-18

Elazar explicitly approved delivery of backend, standalone PDF renderer and
frontend, plus the local frontend API port correction to3000. Refreshed clean
main09012397 fast-forwarded to e9df110e; atomic push and git ls-remote verified
main and codex/pdf-service at that source commit. No codex/integration ref was
modified. Nest/Angular release builds passed on identical candidate source;
153 backend and13 frontend tests passed again in primary main. Service20 tests,
four HTTP PDFs and three browser layout cases passed. Deployment remains manual;
see docs/features/pdf-service-release.md for current operator commands/rollback.
No production access/deployment or schema/discount calculation fix occurred.
The second developer owns the deferred discount defects; audit tests characterize
them. Preserve the existing feature worktree/dev setup. This record adds no
runtime code; final documentation commit is pushed after the source delivery.

## Feezback spouse and source-deletion integration — 2026-10-20

Elazar requested merging codex/feezback-spouse (25864c52) and its dependent
codex/feezback-delete-payment-source (2275965d). Fetched origin and updated
clean main from 72098ca9 to d59ee789 before staging on codex/integration.
Both merges applied without conflicts. Combined review/checks passed:
14 backend suites / 105 tests, 33 isolated frontend tests, Nest build and
Angular production build. Desktop/mobile local API URLs are 3000. Details
and exact commands: docs/tasks/archive/2026.md (Feezback main delivery, 2026-10-20).
Prior approved user/source/FK SQL is included but was not executed during
integration. No production access, provider calls or deployment occurred.

Delivery verified: 461885a2 on local main, origin/main and both integration refs; both requested feature tips are included. Task records archived after delivery. No production deployment.

## KT-080 demo source-record seed repair — 2026-10-20

The demo-data seed now resolves every declared source sync row to its permanent
`Source.id` and persists the required `sourceRecordId`, including the normal
seed/reset and Direct-card scenario writers. Missing or ambiguous fixture
sources fail atomically. Integrated code `76f4f0da` passed 3 focused Jest suites
(16 tests) and the Nest build; local main, `origin/main`, and
`codex/integration-kt080` were verified at that commit. No schema, production
data, provider call, accounting, authorization, or deployment action occurred.

## Approved login copy/layout delivered — 2026-10-20

User approved final illustration size and both personal copy changes before
integration/push. Refreshed main matched origin/main at b1f7b27f. Approved source
commits a0cb8691 and 95429901 merged without conflicts; production frontend
build and four focused settings tests passed. Code delivery 416047e0 verified
on local main/origin/main and both integration refs. Ports remain 3000; no
backend/schema/provider change or deployment. Durable evidence is archived in
docs/tasks/archive/2026.md under Approved login copy and layout delivery.

## KT-083 partner-candidate couple demo — 2026-10-20

Added an isolated REGULAR-only synthetic Open Banking demo for Shani and Omer:
licensed + exempt businesses, two bank accounts, three credit cards, primary
and spouse source identities, and 70 varied fixed-date transactions from
January through October 2026. Login/manual/retry sync paths are verified not to
call Feezback; there is no delegation, admin/accountant role, or self-reset.
Integrated code `7236477f` passed 6 focused Jest suites (30 tests) and the Nest
build; local main, `origin/main`, and `codex/integration-kt083` were verified at
that commit. No live profile seed, schema, production-data, provider,
accounting, authorization, or deployment action occurred.

Open-banking delivery confirmation (2026-10-25): main and codex/integration were atomically pushed to274b54fa; GitHub ls-remote and local/tracking refs all matched. Task marked PUSHED. Completion bookkeeping only follows; no deployment or production action.

Billing reconnect loop correction (2026-10-25): root recovery effect accidentally tracked synchronous billing service reads. Mocked-HTTP real-effect regression reproduced2 failures before correction; Angular untracked around shared refresh removes feedback while preserving next-outage recovery.15 focused frontend tests and production Angular build(hashe8f0a44488522975) passed; independent scoped review found no blockers. Fast-forward integration preserves the tested executable tree; this record alone follows. No billing policy, schema, backend, provider, database, deployment or runtime restart change.

## KT-096 admin subscription table filters — 2026-10-25

The admin CardCom/subscriptions list now excludes every user registered in the
canonical demo-profile registry. Its table adds an all/active/trial/expired-
trial status filter; complimentary full-access rows remain visible under All
but are not misclassified as expired trials. Source commit `f2552fe6` passed the
focused backend suite (14 tests), focused frontend suite (7 tests), Nest build,
and Angular production build before reaching `origin/main`. No schema,
production data, CardCom/provider call, authorization, accounting, deployment,
or runtime restart occurred.

## KT-108 recurring debt recovery isolation — 2026-11-14

Production evidence showed that a legacy open CHECKOUT obligation could enter
the atomic recovery reservation even though preview displayed only the true
RECURRING_PERIOD debt, producing a safe pre-provider quote conflict. The
reservation query now locks only open recurring obligations, matching preview;
historical checkout and independent one-off records remain untouched. Commit
`0ac04249` passed the focused orchestration suite (56 tests) and Nest build on
the integrated tree. Local main, tracking origin/main and the remote main ref
were verified at that commit. No schema, CardCom/provider call, accounting,
authorization or deployment action was part of the code delivery.

## KT-113 hosted checkout resolution gate — 2026-11-15

Canonical CardCom returns now enter an authenticated payment-status route that
uses owner-scoped, read-only provider inspection and the existing idempotent
hosted-completion path. Durable `pendingCheckout` state blocks dashboard,
plans and recovery re-entry across refresh/close/login, and only backend
`COMPLETED` plus refreshed non-blocking billing state unlocks the dashboard.
Provider uncertainty never creates another charge; a verified decline returns
to the matching payment flow. The old 90-second infinite-spinner race and a
method-level recovery duplicate-submit gap were closed. Source commit
`c6ff86bb` passed 6 backend suites / 140 tests, 35 focused frontend tests, Nest
build and Angular production build. Integrated main additionally passed 23
focused backend tests; its Chrome rerun was blocked before spec loading by a
local Windows GPU/cache crash, while the identical source had already passed
35/35 in the isolated worker. No schema, data, amount/VAT, receipt/accounting,
credential, provider-write, production or deployment action occurred.

## KT-118 manual allocation portal details — 2026-11-19

The pending-allocation manual flow now shows selectable, read-only values for
the Tax Authority request type, document reference, customer identifier, date,
pre-VAT amount, VAT amount and item/service descriptions loaded from the
document lines. A line-loading failure remains non-blocking and preserves the
general document description as a fallback. Feature commit `9d2d7688` and its
worker handoff reached `origin/main` at `2c2c3b6b`. The integrated tree passed
the isolated allocation-flow Karma spec (7 tests) and Angular production build;
no unrelated suites were run under the component-behavior tier. No schema,
database, accounting, authorization, Tax Authority write, production change or
deployment occurred.

## KT-119 manual allocation dialog state — 2026-11-19

Fixed the PrimeNG dialog transition that cleared `pendingFinalizeRow` after the
user chose manual allocation, leaving only the Tax Authority link and
allocation-number input visible. The method-choice `onHide` now preserves the
row while the manual dialog is open, so all copyable portal fields remain in
that same popup; explicit dismissal still clears state. Fix commit `06f9f3cd`
reached `origin/main` at `38326e0e`. Only the focused allocation-flow Karma
spec ran (8 tests), followed by the Angular production build; both passed. No
backend, schema, database, accounting, authorization, Tax Authority write,
production change or deployment occurred.

## KT-120 manual allocation during document creation — 2026-11-19

The mandatory allocation decision on the document-creation page now includes a
bordered white "הפק מספר הקצאה באופן ידני" action. It persists the numbered
`PENDING_ALLOCATION` document and journal entry, then navigates with the saved
document snapshot so the existing populated manual-allocation dialog opens on
the incomes page. Feature commit `903318c9` reached `origin/main` at
`9dde9e6b`. Verification was intentionally minimal: one isolated Karma test and
the Angular production build passed; no other suites ran. No backend, schema,
database, accounting-rule, authorization, Tax Authority write, production
change or deployment occurred.

## KT-121 SHAAM connection-check loading — 2026-11-19

Automatic allocation on document creation now gives immediate and continuous
feedback. The existing modal first displays "בודק חיבור לרשות המסים", then
switches to "מפיק מספר הקצאה" after a usable connection is confirmed and stays
visible while the pending document and allocation request complete. It closes
before disconnected/error feedback is shown. Fix commit `1fe8a9cc` reached
`origin/main` at `5a2729d6`. Verification was intentionally narrow: two isolated
Karma tests and the Angular production build passed; no other suites ran. No
backend, provider-contract, schema, database, accounting, authorization,
production change or deployment occurred.

## KT-122 report-period defaults — 2026-11-19

VAT report entry now keeps the selected business's configured monthly or
bimonthly cadence while selecting the most recently completed reporting
period; in November/December a bimonthly business opens on September-October,
including correct previous-year rollover. Annual-report entry now defaults to
the current calendar year while preserving an explicit `taxYear` query
parameter. Feature commit `0897fa3c` reached `origin/main`. Verification was
intentionally narrow: four isolated Karma tests and the Angular production
build passed; unrelated suites did not run. No backend, schema, database,
report-total, accounting, authorization, production change or deployment
occurred.

## KT-123 P&L annual default — 2026-11-19

Clarified that the requested annual default belongs to the profit-and-loss
report filter, not the annual-report preparation wizard. P&L now opens in
annual mode for the current calendar year, while review-return parameters
still restore their explicit period. The unrelated annual-report wizard was
returned to its prior completed-tax-year default. Feature commit `451b18af`
reached `origin/main`. Per the user's explicit request, verification was limited
to `git diff --check` and targeted static assertions; no Karma suite or Angular
build ran. No backend, schema, database, report-total, accounting,
authorization, production change or deployment occurred.


## Document Scheduler local-main integration — 2026-11-22

Elazar explicitly approved local integration of codex/scheduler-background-round,
with no push or deployment. Starting clean main: 17961d37. Feature commits
2f1bd4f5 and 1db6ad4f were combined with that main without conflicts; executable
candidate 9ee58c5f retains the already-integrated remote reconciliation and agent
packaging fix. Selected backend/Drive regression tier passed 215 tests in 24
suites; seven offline agent loader/image-contract checks passed. Nest build:
passed, exit 0 (full TypeScript checking; command: $env:NODE_OPTIONS='--max-old-space-size=2048'; npm run build). Main startup print-config and existing listeners verify
4200/3000 with http://localhost:3000/ and no active worktree port override.
Full commands, warnings, skipped checks and safety boundaries are in
docs/tasks/active/document-ai-scheduler.md. Only documentation follows the
tested executable candidate before the conditional clean-main fast-forward.
No remote push, deployment, cloud config, schema, provider or user-data action.
Manual testing of the delivered current main and separate explicit push approval
are still required before any future push. Feature worktree is retained.

## Email document links — local-main integration, 2026-11-26

Explicit user approval: merge committed codex/email-document-links through 7e74d52d into local main. Current remote main 941379df was merged first, preserving local integrations; feature merge has no conflicts. Combined checks: backend build and 314 tests; frontend production build and 81 focused tests; 4200/3000/API port gate passed. No main push or deployment authorized. Feature worktree retained because archived-documents.page.ts has pre-existing unstaged edits and active frontend/backend servers still use it. Those edits were not merged. See docs/tasks/active/email-document-links.md for exact evidence and cleanup audit.

## Document-generation speed: local integration — 2026-11-26

Elazar explicitly requested local main integration of feature 42011e01 into
current main 0ef08ea1. Resolved conflicts preserving newer main draft/workspace
and bank-default flows, plus queue/preload/compression/header behavior. Integrated
verification and one pre-commit draft failure cleanup correction are documented
in docs/features/document-generation-local-main-integration-2026-11-26.md.
Main defaults verified 4200/3000; no application servers or external operations.
No main push: manual verification of the resulting main and explicit push approval
remain required. Feature worktree retained due to its existing active backend.

## Document recipient email Cloud Tasks — local-main integration 2026-11-28

Explicit local-only approval: main dd76f9b5 fast-forwarded to a1cb1b3a. Exact
integrated source passed 82 focused tests / 5 suites and backend build. Existing
main defaults 4200/3000 verified; no app servers, real mail, cloud/DB operations
or push. Feature worktree unregistered and its files removed after private
hash-verified backup; an empty root folder remains locked by Windows, with no
forced deletion/process termination. Branch/commits retained. Task record:
docs/tasks/active/document-email-cloud-tasks.md.
Personal current-main verification and explicit push approval remain required.

## Onboarding live progress and demo reset — local integration 2026-12-08
Explicit local-only approval: main78a67d06 merged feature7866e69d as83ab1302 without conflicts. Integrated source passed15 backend suites/185 tests and Nest build,67 onboarding UI tests,17 dashboard/cashflow consumer tests and Angular production build (310411ms). Existing style/CommonJS/3.33MB initial warnings remain. Main effective local defaults4200/3000/API localhost:3000 verified before merge. Task details and exact commands: docs/tasks/active/onboarding-live-progress-reset.md.
No push/deploy/DB/model/schema operations. Feature worktree C:/Users/user/Keepintax/TaxMyself-onboarding-setup is clean and fully merged but retained because its Nest watch/backend and frontend development servers remain active; no forced cleanup/process termination. Branch/commits preserved. Personal current-main test and explicit push approval still required before any main push.

## Required onboarding questions — local integration 2026-12-08
Explicit local-only approval: main4529cfd9 merged source95f4b85d asb1606e54 without conflicts. Integrated verification passed78 backend tests/4 suites,38 setup component/render tests, Nest build and Angular production build (retry99489ms). First Angular build process crashed with exit-1073741819 and no code diagnostic; only the build was retried, successfully. Existing warnings remain. Main local defaults4200/3000/API localhost:3000 verified before merge. No schema/env/DB/model operations, deployment or push. Exact evidence: docs/tasks/active/onboarding-additional-questions.md.
Feature worktree is clean and fully merged; retained conservatively because an active frontend launcher remains and its checkout ownership has not been conclusively ruled out. No process termination or forced worktree removal; branch/commits preserved. Current local-main manual testing and explicit push approval remain required before any main push.

## Home dashboard beta — 2026-12-21

Approved main delivery for developer handoff. Combined 8d0e4d66f and
0104c718c with both dashboard imports preserved. 81 Jest and 82 Karma tests
passed and both package builds succeeded. Local 4200/3000 checked. No
deployment, live data or database operations during integration. Keep the
developer's VS Code branch in place. [Handoff](../tasks/active/home-dashboard-beta.md).

## Open banking explanation — 2026-12-25

Merged 8967f247 and c7c3f44b over cfc72aa5 in e26bd3fb. Local ports verified with node frontend/scripts/start-local.js --print-config and node backend/scripts/start-watch.js --print-config (4200, 3000, http://localhost:3000/). git diff --check main HEAD passed. Presentation only, no production build or push.

From frontend on Node 20.20.2, the temporary config inherited karma.onboarding-banking-progress.conf.cjs with port 9894 and client argument "--grep=keeps the bank step after deferring". Both cases passed on both browser sizes, 129 unrelated tests skipped per size.
```sh
node_modules/.bin/ng test --watch=false --browsers=BankingDesktop,BankingMobile --karma-config=/tmp/kit-feezback-link-karma.cjs --progress=false --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts
```

## KT-128 — PUSHED

W3 1654adcdb integrated in 3421f4595 with approved demo 47eb9b9d7 and remote 5fa4bd4c7. Isolated SQL, focused tests and print checks passed. Verified main and integration at aec303a73. W3 released clean, 0/0, reservation archived.

## expense-webinar-preview — PUSHED, preview held

Local and remote main verified at f0da675d0. Worker 44abece3c preserved by ancestry. W5 intake commits retained locally only. W3 remains reserved for the requested preview on 45687. No deployment.

## W5 — webinar demo

Local integration candidate 1f9c34e06 includes W5 through 987a4d35c and upstream c2148ea0f. Keep W5 reserved for DEV reset verification. See [task record](../tasks/active/w5-webinar-demo-intake.md).

## W5 — home ZIP and periods

Delivered b94e87f32 with verification notes in fdcec9408. Local and remote main verified at fdcec9408. No deployment. Keep W5 reserved for the live rehearsal. No reset requested in this delivery.
W5 walkthrough 1fd7b712a verified for main. See w5-webinar-demo-intake for integration and DEV-only rehearsal handoff.
Delivered W5 at f0ac66d35. Both DEV webinar owners reset and verified. Backend running directly without watch for rehearsal.
KT-129 dashboard changes verified in 86a44740e. KT-130 design requires a fresh W3 chat after release under the new worker chat lifecycle.
KT-129 and chat workflow verified at 8cbec22f0. Old W3 chat archived. KT-130 reserved for 01a2b797-e3ea-7022-a0ed-cf18770b8509 for design only.
KT-130 visual hold lifted by Elazar after reviewing W3 at 09c19f806. Authorized merge and push to main.
KT-130 verified in 9605a98ba after explicit visual approval. KT-132 is separate. KT-131 remains queued.
KT-130 delivered f74e4bc230887cd9209753b6b0dd249df0689a2d. Fresh W3 worker 01a2b7f0-18b0-7ce1-8dd2-92213fd9b8f9 assigned KT-132 per latest request. KT-131 remains queued.
KT-132 delivered cf9cfcce735c24c7c8ba100febb9ead2391c33c9. KT-131 final design approved. W3 assigned to 01a2b817-0e7f-7c93-af1b-925e00e3ac54 for implementation only.
KT-131 — PUSHED and CLOSED. Verified main and integration at ca21510e3b1bb9d23911c8f3add263c5ca8c9d57. Preview stopped, W3 clean 0/0, released and chat archived. No deployment.
KT-133 — PUSHED and CLOSED. Main and remote verified dd447e73a. W3 released and archived. 16 follow-up tests passed. DEV owner generation 19, import not started. Verified compiled scenario with actual owner configuration read-only. TA3-63 once, 2026-11-28, business charge 3000 on 99420001, no matching document among 52. No live import or deployment.

## Gmail stage one — 2026-12-31

Shmuel approved local main integration of 5ba13bf1b on a84924850. The
ordinary scanner remains attachment-only. See [verification](../tasks/active/gmail-stage1-main.md).
Personal main verification and separate push approval are pending.

## Evidence delta

Shmuel approved local main integration on b4e3b830e. See
[verification](../tasks/active/evidence-delta.md). Manual main testing and
push approval are pending.

## Home dashboard cache

Shmuel approved local integration of c750b7894 on 587012d2e.
See [home cache](../tasks/active/home-live-cache.md). Manual main testing
and separate push approval are pending.

## Archive amount

Shmuel approved local integration of 87cb1fd42 on ae8dd5d41. See [archive amount](../tasks/active/archive-amount.md). Manual testing and push approval pending.
