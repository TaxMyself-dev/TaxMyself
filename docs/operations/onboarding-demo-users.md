# Admin webinar walkthrough

Use **Admin panel → Demo data → תמר / עמית**. Create a missing profile or reset an existing one before the first rehearsal of this version. Reset retains registration and removes the old 20-payment scenario. Open the owner tab from the admin card. No additional webinar environment flag is needed. Close stale demo tabs before starting another rehearsal.

The two profiles require the existing `demo_connection_attempt` table and the regular application onboarding, classification, billing and chat schemas. The admin list checks for the demo table. If it is absent, coordinate the existing `2026-12-02_onboarding_demo.sql` definition with the authorized database release owner before enabling this flow. No startup DDL, production checks or live data changes are part of local development. The legacy private CLI remains development-only.

## Rehearsal

Use one business. Describe Tamar as a freelance graphic designer with a rented studio, or Amit as a software developer with a rented office. For both profiles, answer **כן** to “האם יש לך רכב שמשמש אותך?” and **עסקי ופרטי** to “מה השימוש העיקרי ברכב?”. Tamar drives to print shops and clients, Amit to client meetings. Both also drive for personal errands. Complete the ordinary introduction and confirm the business summary and classification consent. Select all simulated bank and Max sources. Assign 99410001 and 9411 to Tamar’s business, 9412 to mixed. For Amit use 99420001 and 9421 for work, 99420002 and 9422 for home and 9423 for mixed. For partial selections, expect only the corresponding payments.

### Rehearsal answers

For both owners choose office, paid premises, a car for both work and personal trips, purchases of supplies, and subcontractors. Neither has employees, business travel abroad, direct imports or commissions withheld from customer payments. Tamar buys proof paper and display boards and uses a print supplier. Amit buys development accessories, rents cloud capacity and outsources testing. Use the demo's two-month VAT period for Amit only.

Tamar's café client קפה ברוש pays for design. Café purchases on her mixed card are personal. Apartment rent and home electricity are private, while the studio rent and studio electricity are business purchases. For Amit the household card covers family parking and מונית העיר. The business card covers client trips with מוניות העיר. Michal's salary belongs to the household. These examples describe scripted choices for the rehearsal. Answers do not dynamically change the automatic labels.

| Three full months after review | Tamar | Amit |
| --- | ---: | ---: |
| Business receipts | 22,500 | 65,100 |
| Business payments | 9,229 | 20,302 |
| Household receipts | 0 | 31,800 |
| Household payments | 15,845 | 27,009 |
| Cash change (ILS) | −2,574 | +49,589 |

| Full scenario | Tamar | Amit |
| --- | ---: | ---: |
| Transactions, including receipts of money | 126 | 183 |
| Incoming payments | 9 | 15 |
| Automatic outgoing decisions | 114 | 165 |
| Questions plus manual classification | 2 + 1 | 2 + 1 |
| Unique synthetic documents | 36 | 51 |
| Automatic matches | 33 | 47 |
| Manual confirmations including ambiguous pairs | 2 | 3 |
| Unpaid invoices | 1 | 1 |

Each owner drives one vehicle for work and personal trips. All six פז purchases use that owner’s mixed card and the same רכב ותחבורה / דלק classification. Each has an automatically matched receipt (TD31–TD36 or AD46–AD51). Ask “כמה שילמתי על דלק בשלושת החודשים המלאים האחרונים?” Tamar paid ₪1,047 and Amit paid ₪1,519. These are gross cash payments. The existing catalog and business rules determine recognition separately. Changing a questionnaire answer does not regenerate the demo.

1. Show the empty account. Connect the bank, watch batches appear and check Settings. In the bell answer the first equipment question with “נייר להגהות של הספר” or “ציוד לעמדת הפיתוח”. Use “קנייה לבית” for the pharmacy. Classify the second purchase on the 24th manually as equipment for work.
2. Connect Gmail or Outlook. Open the PDF for TD29 (קרביץ, ₪160) or AD44 (KSP, ₪349). Select the 23rd. Confirm TD18 or AD23 and AD25. The 24th still needs evidence. Leave TD30 or AD45 unpaid. Connecting another mailbox should add no duplicates.
3. Ask about the three preceding calendar months. Tamar’s monthly business subscriptions total ₪212. Her last month has ₪7,800 of receipts, ₪3,399 of business spending and ₪5,309 of household spending, a net decrease of ₪908. Amit’s cloud spend grows from ₪540 to ₪1,540. His last month includes ₪24,600 of business receipts and a separate ₪10,600 salary for Michal. These figures describe cash flow with the expected choices, not booked profit. Manual edits change the answers.
4. Reset from admin. Reopen and try mail before banking, a canceled attempt, refresh mid-collection and a second mailbox. The generation changes on reset and old collection attempts cannot resume.

## Boundaries and diagnostics

The first connection pins the calendar month in the owner record. Each collect request commits up to 15 payments or four documents under the owner lock. Repeating a completed attempt returns the receipt. The review endpoint resolves candidates only from imported payments for that owner. Matched documents and slim transactions store reciprocal IDs. The expected answers in `webinar.json` stay server-side. Automatic decisions and PDFs are local. An explicit chat question still uses the normal chat model. No model call is needed for the automated flow.

For the isolated integration test, run `bash scripts/test-webinar-mysql.sh` from backend with a local MySQL 8 installation. It creates its own socket-only data directory and stops the server after the run. Use MYSQL_BASEDIR and MYSQLD for a nonstandard installation. The printed temporary directory contains synthetic data only. Do not point any verification script at production.

---

## Historical development notes

Earlier setup commands, fixed November dates, credentials, counts and switch requirements below describe the original development fixtures. Use the admin instructions above for the webinar.

# Onboarding demos: DEV-only synthetic connections

Current continuation (2026-12-07): use codex/onboarding-setup / C:\Users\user\Keepintax\TaxMyself-onboarding-setup. Both current DEV users have business/home account scenarios; see the latest scenario section below. The original implementation/status report below is historical, not the current integration or runtime-port state.

## Bank connection walkthrough

The existing DEV onboarding bank attempt opens a shared simulated Feezback
flow. Bank Hapoalim uses the fixture's synthetic bank accounts and Max uses its
synthetic credit cards. Users can review each provider, add the other source,
and submit the combined selection through the existing outcome API. After
verification the flow returns to its existing server-selected host. Duration
and Max identity confirmation are demonstration steps. The provider choices do
not call third parties or change the mailbox demo flows.

## Admin panel

In DEV, **Admin panel → Demo data** includes the Tamar and Amit onboarding
cards. **Create user** provisions the fixed synthetic identity when absent.
**Enter as user** opens its real demo session in a separate tab, using a
Firebase custom token rather than delegated view-as. Close the demo tab to
return to the unchanged admin session. **Reset user** clears onboarding
progress and synthetic data while retaining the account.

## Restarting a walkthrough

Sign in as an existing onboarding demo owner in DEV. In **My account**, use
the same **Reset demo data** action as the other self-resettable demos and
confirm. The action clears synthetic connections and onboarding progress,
keeps the Firebase login and registration, then opens onboarding fresh.
This owner-only action uses the guarded full reset shared with the CLI.

## Status and isolation

Implemented: two registration-only demo identities, waiting fixtures, owner-bound
bank/Gmail/Outlook simulation API, explicit collection, local synthetic PDF extraction,
CLI seed/verify/reset/smoke, and a reusable Angular provider component.

Not integrated: ordinary onboarding/settings connect buttons and the normal document
preview resolver. Those shared files belong to parallel work; precise dependencies
are below. This is NOT evidence of an integrated onboarding end-to-end pass.

- Worktree: `C:\Users\user\Keepintax\TaxMyself-onboarding-demo-users`
- Branch: `codex/onboarding-demo-users`
- Base: local main `1f4f48c6f45bbb8e332a67013d55ba7648cfb4f4`
- Cached origin/main: `00038705cc7e954587cb4aa88c01d0e2b1e52118`
- `git rev-list --left-right --count main...origin/main`: 17 local-only / 4 remote-only.
- `git fetch origin main` failed: connection reset. No remote-current claim is made.
- Main's untracked `backend/journey-timings.local` was preserved. No main changes,
  integration, push or deployment. Parallel onboarding-setup was read only.
- `backend/.env` copied once from primary checkout, verified ignored, with isolated
  `PORT=3024` and `ONBOARDING_DEMO_ENABLED=true` added only to that private copy.
  No application servers were launched. Use frontend port 4224 when integrating.

## Actual DEV identities and private credentials

Both identities were created in Firebase and keepintax-dev. Both successfully signed
in using ordinary Firebase email/password authentication. Browser application login,
Drive provisioning and integrated navigation were not manually tested.

Private credentials (never committed or printed):
`C:\Users\user\Keepintax\TaxMyself-onboarding-demo-users\.local\onboarding-demo\credentials.json`.
The file is git-ignored and its Windows ACL grants only the current Windows user.
Do not sign these users into an older backend that lacks the new synthetic registry;
use this feature revision when testing their application behavior.

| Key | Owner / registration | Waiting sources | Payments | Documents |
| --- | --- | --- | --- | --- |
| exempt | Tamar; exempt language-editing business; single | 1 bank + 2 cards | 20 | 3 |
| licensed | Amit; licensed computer maintenance; spouse Michal is an employee; one PRIMARY business | 2 banks + 3 cards | 20 | 6 |

Both are REGULAR, with no delegation/admin role or self-reset. Trial subscriptions
were created through the existing BillingService helper (45 configured trial days),
and its normal access resolver grants OPEN_BANKING. No guard was bypassed.
Registration has identity/business/type; no introduction answers or automation consent
are injected. No internal Bill/account is created. Static waiting fixtures are code,
not hidden active database rows. The licensed fixture mixes business/private purchases
on the same source and retains clarification cases; expected outcomes are test-only
in `expected-outcomes.ts`, never passed to runtime imports or the agent.

Fixed November 2026 dates and payment IDs remain stable across retries. Source IDs
are resolved to permanent Source rows only after synthetic server verification.
Fresh payments have null billId, billName and businessNumber, no SlimTransaction,
no classification or confirmation. A later owner-selected source association is
preserved on reconnect and copied to newly imported rows only when it already exists.

## CLI and schema

Run from the feature worktree's `backend` directory:

```powershell
node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/onboarding-demo.ts --schema
node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/onboarding-demo.ts --seed
node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/onboarding-demo.ts --verify
node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/onboarding-demo.ts --verify --initial
node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/onboarding-demo.ts --reset --initial
node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/onboarding-demo.ts --smoke --initial
```

`--schema` was explicitly approved by Elazar and applied only to keepintax-dev.
It creates only `demo_connection_attempt`: owner tombstones, connection attempts and
canonical synthetic mailbox records, with a JSON payload and reset generation.
No production provider tables or business/accounting schema were changed.
There is no automatic migration, AppModule/bootstrap seeding, scheduler or synchronize.
Both configuration and SELECT DATABASE() must identify keepintax-dev before writes.

Seed preflights both identities/business collisions. Credentials and retry receipts
are persisted privately before the two authorized Firebase creations. Existing
unrelated/orphan identities are refused. Seed reruns preserve saved progress; an
actual rerun retained 2 sources, 8 transactions and 3 documents for exempt while
licensed stayed empty. Generic admin seed/reset refuses these CLI-only profiles;
they are excluded from admin cards, but retain the existing syntheticOpenBanking
capability for normal application login/sync safety.

CLI reset validates its manifest; both entry points validate persisted fixture authority.
It serializes on the retained owner row and acquires the existing automatic-
classification advisory lock (refuses when another worker is active). It uses the
existing onboarding eraseAll and DemoDataService graph purge, then restores the exact
User/Business registration primary keys. Login UID/password and subscription survive.
It removes demo-created bills/sources, cache/slim/rules, pending extracted documents,
import ledger, fixture expenses/journals/workflow artifacts handled by the existing
purge, introduction profile/history, auto preferences/items, attempts and synthetic
mailboxes. Real user integrations cause reset to refuse. It retains and increments
the owner generation, so an old verification/collection event cannot reactivate data.
No external Drive files are created by this fixture. There are no autonomous synthetic
jobs: pending collection is durable state completed only through the protected action.
Approved-expense/journal cleanup relies on the existing purge and was not separately
exercised by creating accounting postings in this task.

## Exact HTTP and provider UI contract

All routes under `/demo-data/onboarding` use FirebaseAuthGuard plus server-side
self-actor, exact identity, explicit owner fixture capability/version and owned-business
checks. Delegation/admin impersonation, arbitrary demo-looking emails, ordinary users,
missing capability and non-DEV targets are refused. Every mutation locks the owner
row and reads the attempt by owner; callback query parameters never authorize data.
There is no public webhook, OAuth token, Composio account, mailbox read or Feezback call. A module-local egress fence blocks the existing real Google/Outlook provider-action and Feezback handlers for exactly these two pinned UIDs, even when simulation is disabled; ordinary users retain their existing routes. Bank start and late activation also use the normal subscription access resolver. Reset refuses unknown sources or real provider consent evidence.

1. `POST /connections`: `{provider:'bank'|'gmail'|'outlook', origin:'onboarding'|'settings',
   businessNumber, requestId}`. requestId is 8-64 alphanumeric/hyphen characters;
   reuse preserves the attempt and rejects a changed provider/origin.
2. Response/status: `{id, synthetic:true, provider, origin, generation, authorization,
   availability, imported, selection, mailboxKey?, from?, to?, documents?, returnTarget}`.
   returnTarget is the enum `onboarding-connections` or `settings-connections`, frozen
   from server origin. Hosts map it to their current route; no arbitrary redirect URL.
3. `GET /connections` lists owned current-generation attempts and canonical mailboxes.
   `GET /connections/:id` refreshes one attempt after navigation/reload.
4. `GET /connections/:id/choices` returns fixture source choices or marked synthetic
   `primary`/`additional` mailbox choices. These are not active Source/integration rows.
5. `POST /connections/:id/outcome`: `{outcome:'success'|'cancel'|'failure'|'pending',
   selection?:string[], mailboxKey?:'primary'|'additional', importFailure?:boolean}`.
   Pending is bank-only. Empty/duplicate/foreign source choices are rejected.
   Cancel/failure create no connection or visible fixture data. Bank success verifies
   on the server, activates only selected sources, then imports unclassified cache rows.
   importFailure simulates discovered sources with failed transaction import.
6. `POST /connections/:id/complete-verification`: `{importFailure?:boolean}` is the
   authenticated DEV test event. It completes pending verification after leaving the
   provider screen, supports retry, and is idempotent. Browser Back never invokes it.
7. `POST /mailboxes/:id/collect` (id is a verified mail attempt): `{from:'YYYY-MM-DD',
   to:'YYYY-MM-DD', outcome:'running'|'completed'|'empty'|'failed'}`. A future/invalid or
   reversed range is refused. Repeating with completed finishes a pending run/retries
   failure; connection alone does not collect. Pending conflicting ranges on the same
   canonical mailbox are refused. Two synthetic mailboxes/providers dedup identical PDF
   bytes using the existing extracted-document business/user MD5 identity convention.
8. `GET /documents/:fixtureId/pdf` serves a private, owner-checked synthetic PDF only
   after collection in the current generation. Responses are no-store.

The Angular `OnboardingDemoConnector` starts attempts using the application's
HttpClient. `OnboardingDemoProviderComponent` accepts `attemptId` and optional apiRoot;
its required ownerUid input resets in-flight context when authentication changes, and its returned output emits only the server origin enum. It uses existing app-p-button
and app-input-text controls. It provides all outcomes, explicit source/mailbox choice,
late verification, date-range collection and refresh. Responses from an old component
context are ignored after switching user/attempt. Context is retained on the server;
there is no cross-user browser-storage key.

## Parallel integration dependencies (not applied)

Do not edit the parallel task's app-routing.module.ts, app.module.ts,
app.component.html, agent-onboarding/setup.*, onboarding.domain.ts, Bill schema or
classification policy. This branch changes none of them.

The onboarding owner should add a narrow connection action adapter: ask the protected
DEV capability API; for an eligible owner call connector.begin with the selected
business and origin, mount `<app-onboarding-demo-provider [attemptId]="id" [ownerUid]="currentUid"
(returned)="restoreConnections($event)">`, and restore the current connections step.
Settings uses the same component with origin=settings and restores settings. Preserve
the existing normal-provider path for ordinary users. Mount a DEV route/harness only
behind normal application auth/access guards; no guard exceptions are requested.
No route or host integration is currently installed by this branch.

Normal document archive/review can read the collected pending ExtractedDocument rows.
Their `driveFileId` is explicitly `synthetic-onboarding:<owner>:<generation>:<fixture>`;
no nonexistent file is claimed to have been uploaded to Google Drive. The normal
private-preview resolver needs a narrow synthetic-ID dispatch to this guarded PDF
endpoint. Until that dependency is applied, use the DEV PDF endpoint; the existing
Google Drive preview path cannot resolve these synthetic IDs. This is a real remaining
integration gap, not a passing normal-preview test.

The PDF bytes, extraction result and mailbox lifecycle are simulated. The real parts
are Firebase login, owned DB registration, normal trial access, permanent Sources,
cache/slim visibility boundary, normal source/pending-transaction reads, explicit Bill
association, pending extracted-document storage, deterministic PDF bytes and reset
transactions. DocumentImportService's Drive upload, live mailbox/OAuth and paid OCR/AI
were not executed. The synthetic PDF labels itself DEMO ONLY; VAT details are unknown
and remain null rather than injecting accounting decisions.

## Evidence and remaining verification

Actual DEV smoke passed for both users. Before connection and after final reset:
zero bills/sources/transactions/documents and hasOpenBanking=false for both.
After verified selection/import and explicit November collection:

| Key | Bills | Sources | Transactions | Documents |
| --- | --- | --- | --- | --- |
| exempt | 0 | 2 | 8 | 3 |
| licensed | 0 | 5 | 12 | 6 |

The smoke covers cancel/failure for bank/Gmail/Outlook from both origins, bank pending from both origins, parallel idempotent starts, continuing to a pending mail collection while bank verification is pending,
failed import/retry, repeated verification, selected-source addition, both mail providers,
additional mailbox, pending/failed/empty/completed collection, repeated collection and
cross-mailbox dedup, owner isolation, disabled DEV rejection, ordinary-user rejection,
normal Source and pending-transaction service reads, trial module access, explicit
free-name account creation/association through TransactionsService, preservation on
reconnect, reset of that account, other-demo unchanged, and old event denied after reset.
It calls real services against DEV, not the HTTP/auth guard stack or browser navigation.

The first smoke exposed an incorrect owner_uid assumption on fact/story tables and
failed transactionally. It was reviewed and fixed using existing eraseAll. The next
explicit reset passed, and the full smoke then passed for both identities. A read-only
schema diagnostic encountered ECONNRESET; a remote fetch also failed as noted above.

Tests/build commands and final outcomes are recorded in the task handoff. The initial
Angular --include run still compiled the umbrella tsconfig and failed in files outside
this task (SDK/node typings and old spec imports); zero tests from that run are claimed
as passing. A scoped tsconfig is supplied for the relevant three component tests.

Manual application/browser verification has NOT been performed. The five mandatory
business questions, owner-named accounts, an unassigned source warning/block, finish
warning, login reopening and eventual completion belong to onboarding-setup and are
NOT marked passing here. No real OAuth, provider permissions or external webhooks were
verified by this synthetic connection implementation.

## Verification checkpoint — 2026-12-02

All executable changes are confined to this feature worktree. The following is
passing evidence for the final implementation; the last provider-fence expansion
was rechecked with its four affected cases, without rerunning the unchanged 52 cases.

- Backend install: `npm ci --no-audit --no-fund` — exit 0, 1171 packages.
- Frontend install: same command in frontend — exit 0, 1492 packages; Node v24.13.0
  differs from frontend's declared ^20.11.1 engine. npm emitted dependency-deprecation
  and one cleanup EPERM warning. No lockfiles/dependency versions were changed.
- Backend: `npm run build` — exit 0 on the final stable source, after the last egress
  change. Earlier intermediate builds also passed; they are not substituted for it.
- Backend: `npm test -- --runInBand --runTestsByPath src/demo-data/onboarding/registration.fixture.spec.ts src/demo-data/onboarding/connection.domain.spec.ts src/demo-data/onboarding/connection.service.spec.ts src/demo-data/onboarding/provider-fence.spec.ts src/demo-data/profiles/designer-sandbox.profile.spec.ts src/demo-data/profiles/partner-candidate-couple.profile.spec.ts`
  — exit 0, 6 suites, 56 tests, 212.348 seconds.
- Affected final recheck: `npm test -- --runInBand --runTestsByPath src/demo-data/onboarding/provider-fence.spec.ts`
  — exit 0, 4/4 tests, 103.396 seconds. These four are part of the 56 unique cases,
  not four additional coverage claims. Real provider actions, including retries, are
  fenced for the two fixed UIDs; the ordinary status/other-user paths remain allowed.
- CLI typecheck: `node node_modules/typescript/bin/tsc -p .test-tmp/onboarding-demo/tsconfig.cli.json`
  — exit 0. The ignored config extends ../../tsconfig.json, sets noEmit=true and
  incremental=false, uses files=[../../scripts/onboarding-demo.ts], include=[], exclude=[].
- Frontend template/connector: `node node_modules/@angular/compiler-cli/bundles/src/bin/ngc.js -p tsconfig.onboarding-demo.json`
  — exit 0 on the component and connector; no route/host integration is implied.
- Frontend: `npm run build -- --configuration production` — exit 0; 448.548 seconds.
  Initial bundle 3.18 MB exceeds the 2 MB warning budget; eight existing stylesheets
  exceeded warning budgets, with CommonJS and unused-import warnings outside these
  new files. No budget was weakened. The ordinary app graph is unchanged and the
  unmounted provider is covered separately by ngc and the browser tests below.
- Frontend: `npm test -- --watch=false --ts-config=tsconfig.onboarding-demo-spec.json --include=src/app/pages/onboarding-demo-provider/onboarding-demo-provider.component.spec.ts --browsers=ChromeHeadless --karma-config=../.local/onboarding-demo/karma.cjs`
  with CHROME_BIN=C:\Program Files\Google\Chrome\Application\chrome.exe — exit 0,
  4/4 tests in Chrome Headless 158, Karma port 9924. The local ignored Karma file
  loads frontend/karma.conf.js and overrides only basePath and port. The scoped
  tsconfig uses the same skipLibCheck/node declarations as the app and includes
  only this component spec plus framework startup/declarations.
- DEV: schema, seed, repeated seed, verify --initial, reset --initial and final
  `--smoke --initial` commands shown above all executed. Final smoke exit 0 for both
  profiles on the final fixture/import/reset code, including pending from settings,
  concurrent same-key starts, mail continuation while bank is pending, four canonical
  mailboxes, ordinary read services, association preservation and late-event denial.
  Both final baseline counts are 0/0/0/0, hasOpenBanking=false.
- Post-reset password login: `node .local/onboarding-demo/login-check.cjs` from the
  worktree root — exit 0, exempt=true and licensed=true, validated exact Firebase UIDs.
  The ignored script reads the private manifest and existing frontend Firebase web key;
  it prints no password or token. This is Firebase password auth, not browser app login.
- PDF: one generated sample in backend/.test-tmp/onboarding-demo/sample.pdf rendered
  with `pdftoppm -scale-to 1100 -png -singlefile ...`; pdfinfo reported one page, no
  JavaScript/forms. Visual inspection checked the final Hebrew purpose, DEMO marker,
  date 2026-11-03 and ILS 118.00. Poppler warned about Symbol/ArialUnicode fallback
  display fonts; the embedded Hebrew and visible text were legible. The font helper's
  initial resolve-name collision was fixed before final DEV smoke and PDF checks.
- Documentation: two local Markdown links checked; `git diff --check` passed before
  staging. Final staged whitespace/secret-path and commit checks are part of delivery.

Failures/skips retained explicitly: the first broad Angular --include invocation
compiled legacy umbrella specs and failed before tests; no baseline run on main was
performed, so it is not labelled a proven baseline pass/failure. One scoped invocation
used unsupported --port and exited before running; the corrected Karma config was
used. Another bundling attempt exited 1 without diagnostics while other compilers
were active; the isolated final run passed 4/4. The initial DEV reset failed on a
wrong owner_uid assumption, was reviewed, and was replaced with existing eraseAll;
subsequent explicit reset and consolidated smoke passed. No snapshots or acceptance
thresholds were changed. Repository-wide Jest/Angular suites, HTTP guard-stack E2E,
manual browser flow, standard synthetic-preview dispatch and paid/live-provider
pipelines were not run or claimed passing.

Post-review enrollment hardening: the CLI now validates BOTH manifest entries against
exact profile key, email and fixed UID before Firebase initialization or user writes.
`npm test -- --runInBand --runTestsByPath src/demo-data/onboarding/connection.domain.spec.ts`
passed 28/28, including three new altered-manifest rejections (66.356 seconds).
The final Nest build after this change passed; current `--verify --initial` again
passed with both users at zero active data. There are 59 unique passing backend cases
across the focused runs: the original 56-case run, the final 4-case egress recheck,
and the final 28-case policy run (three added cases). This is not claimed to be a
single 59-case run on one earlier revision; the other 27 cases' inputs did not change.
The application already imports DemoDataModule; no AppModule edit was needed.
The chat is attached to the dedicated worktree. An all-package ignored .env-name
inventory also found only backend/.env, confirming no nested agent .env was missed.

The CLI typecheck was also repeated after enrollment hardening and exited 0.
Frontend AppModule's existing AuthInterceptor attaches the ordinary Firebase Bearer
for these HttpClient requests; no alternate authentication path was added.

The 2026-12-05 classification-preview expansion adds transactions only: 18 expenses and 2 original incoming payments per demo, preserving the original documents and saved user state. See docs/features/classification-preview.md for its additive DEV-only CLI.


## Current account-context scenario (2026-12-07)

Tamar: business bank 99410001/card 9411; home card 9412. Amit: business bank 99420001/card 9421; home bank 99420002/card 9422; mixed card 9423. Existing business accounts reused; Tamar home and Amit mixed accounts added, existing Amit household usage explicitly set to home. Stable 20-row transaction IDs, amounts, dates, documents and classifications preserved; source/account bindings adjusted. Counterexamples intentionally include business-card country club, home-card Adobe and home-card AnyDesk, with no purpose clues in merchant names.

Use backend/scripts/configure-onboarding-demo-accounts.cjs --plan / --apply / --verify explicitly in DEV after collection. The source account map is test-scenario owner context, never a model answer key. Fresh registration remains empty; normal owner onboarding still controls account choices. Reset/seed is not part of this update.