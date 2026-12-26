# Open banking terms and versioned acceptance

- Status: `PUSHED` — source and activation instructions delivered on main at d51247e66.
  DEV SQL activation and critical persistence verification completed on 25 December
  2026 under explicit approval. Production SQL/deployment remain unperformed.
  Subsequent name-only change to terms_acceptance verified in development;
  Elazar reports manual production creation completed; production structure and
  application-user write access are awaiting verification. No deployment authorized.
  Wording approved; database activation remains separately gated.
- Task manager / worker: security review chat, single agent.
- Worktree: `.test-tmp/open-banking-terms`
- Branch: `codex/open-banking-terms`
- Base: `fb4081c6501fc6a0f38f05d8f1b175ed1f6089c5`

## Approved outcome
Full terms linked as תנאי השימוש next to explicit consent on all real banking entries.
Elazar approved adapting the recovered draft to current behavior, preparing a first
publication candidate, and preparing the additive schema locally ONLY. Elazar then
explicitly approved the revised wording on 25 December 2026. That approval is for
wording only. SQL execution and deployment were not authorized at that stage;
the later development-only activation approval is recorded below.

## Implementation
- One static RTL document, 14 sections, accountant details in section 10.
- Five links: setup, dashboard, transactions, admin notice, final enrollment.
- Three legacy notices now disclose temporary financial processing storage and
  automated classification instead of claiming financial data is never stored.
- Final dialog protects direct entry, first/repeated connection, spouse selection
  and hosted-card return. Earlier notice dialogs remain, so some journeys confirm twice.
- Reading the document never accepts it. Fresh entries/cancellation clear the choice;
  actor changes invalidate choices and pending link responses.
- Browser sends explicit current termsAcceptance; server uses the authenticated owner,
  records UTC time and version before sync stamping/link creation, and rejects a delegate.
- Dedicated insert-only acceptance table, no financial data/IP/tokens, no backfill or
  runtime DDL. Missing/stale acceptance returns 400; persistence failure returns 503
  without starting the connection. A later provider failure leaves acceptance evidence.
- Focused SQL in docs/features/open-banking-terms.sql, mirrored at the end of cutover.sql.
  Do not run the historical cutover to create this table. No SQL was executed.

## Publication review
Source wording: conversation artifact 92318, message
msg_0edbc1200ea6f8bf016b2d9c75ba4c87d2b9d187c130c0d49f.
The first prepared copy retained its draft banner. Elazar then approved adapting it
for a first publication, so the current candidate no longer carries that banner.

Changes and official sources are documented in docs/features/open-banking-terms.md.
Key differences: current user-wide access replaces an unimplemented extra prompt;
limited professional service is distinguished from separately granted full delegation;
provider list is expanded conditionally; pending external revocation is disclosed;
30-day export is an agreed service commitment with lawful-retention exceptions and
manual support, not a claimed statutory period; acceptance evidence covers new requests.

The company must actually provide the agreed manual export/support process and the
professional service. Supplier activation/locations/agreements and Feezback compatibility
remain open operational/legal follow-ups. Wording does not prove these facts or enforce
the existence of a separate professional contract. No claim of full legal compliance.

## Verification plan and results
Scope: component/route/service contract plus backend consent persistence and direct
constructor/HTTP consumers. No repository-wide test suites, application/server boot,
production/customer data, credentials, environment-file inspection or live providers.

- Initial static review passed: five consistent links, 14 sections, accountant in 10,
  no remote assets/scripts. Repeat source contract checks for revised publication text.
- Initial restricted npm ci failed with Exit handler never called. Required host
  access retry installed 1492 frontend packages in 8 minutes; backend installed 1171
  packages in 5 minutes. Existing engine/deprecation warnings; lockfiles unchanged.
- Initial frontend AOT runner missed SharedModule declarations; fixed only the focused
  tsconfig by adding the existing module, without suppressing diagnostics.
- Restricted Chrome launch failed; host execution passed 33 tests in two specs with
  AOT before the approved backend/version request addition. This is an intermediate
  result, not validation of the final request contract.
- Final frontend pass: 35 tests passed in 3 specs, including the direct request-payload
  consumer, with AOT enabled. Chrome teardown warned about delayed process exit;
  the runner completed with exit 0. One earlier concurrent attempt was stopped
  during compilation to reduce host memory pressure; the sequential pass completed.
- Backend focused pass: terms service + HTTP boundary, consent controller, existing
  webhook/PSU HTTP fixtures affected by the new required dependency: 50 tests passed
  in 5 suites, including client/document/server version consistency.
- Final static review passed: five links, 14 sections, accountant in section 10,
  self-contained document and matching SQL mirror after normalizing line endings.
- Backend production build passed, including a static check of compiled dependency
  metadata/provider registration. No application boot was performed.
- Frontend production build passed (hash a9367672fa2263a7, 451624 ms). The shipped
  HTML asset matches the approved source after normalizing line endings/trailing
  whitespace. The build emitted 20 warning lines (template/size/optimization warnings);
  no compilation error. The final copy changes to legacy notices were included in
  this build; functional tests were not repeated for text-only edits.
  Package builds are not full release proof.
- Final staged diff whitespace review passed. Documentation-only status updates do
  not require rerunning successful compilation/tests.
- Browser static preview timed out reaching the isolated localhost server; server
  stopped. No visual, live, database, Docker or cloud verification is claimed.

## Release prerequisites
1. Revised wording reviewed and explicitly approved by Elazar (completed).
2. Development installation and persistence were subsequently approved and completed.
   Production still requires separate authorization of the exact target, application
   of the narrow additive SQL and definition/permission verification before deploying
   the new backend. Without it new bank links intentionally fail closed.
3. Deploy matching client/server versions and refresh older clients. Preserve the
   published document/version immutably; future text changes require a new version.
4. Normal main integration/push, if authorized and gates pass, is not production deployment.

At worker completion main had unrelated uncommitted demo-data changes; those were
left untouched. Elazar subsequently requested checking and completing main delivery.

## Main delivery — 25 December 2026

- Main is now clean at 3cd5330a2; origin/main was refreshed at fb4081c65.
  The intervening commits b9c4bf9cc and 3cd5330a2 update demo names; their code and
  29-test record were reviewed and preserved. No provider/schema impact from them.
- The clean manager tree .test-tmp/clean-hosted-checkout was fast-forwarded to
  main; worker commit be879ab1f was applied without conflicts as 8b5de224f.
- Safe main configuration reports confirm effective frontend 4200, backend 3000,
  API http://localhost:3000/, no ignored worktree override and no process PORT
  override. The backend existing --print-config command was used under Elazar's
  prior limited-port-inspection approval, without starting a server or displaying
  any other environment values. The first frontend assertion expected an explicit
  serve port; inspection confirmed no override and the installed dev-server schema
  default 4200, so the effective-port assertion passed. No configuration changed.
- Frontend tree 42bf209fc3b3891644da0f0aca3e3086d74811d0 is identical between the
  reviewed worker and integration commit. Reuse its 35 passing AOT tests and
  successful production build; no repeat or unrelated frontend suite is needed.
- Backend service/controller risk tier: combined focused pass covers the five
  consent-related specs plus the three demo fixture/reset/admin consumers changed
  on main. Nest build follows because the integrated backend source differs from
  the previously built worker tree. No repository-wide release verification is
  claimed or needed merely to deliver this feature to Git.
- Combined Jest run completed with diagnostics: 79 tests in 8 suites passed,
  exit 0, 358.535 seconds. No database/provider connections were used.
- Integrated Nest production build passed, exit 0. Reused matching frontend
  verification as recorded above. Final documentation review and git diff check
  passed; no broad suite or successful build was repeated for documentation edits.
- Added Hebrew docs/features/open-banking-terms-activation.md: exact narrow SQL,
  structure/permission checks, rolled-back synthetic probe, release ordering,
  old-client handling and rollback retention. Instructions only; no SQL execution.
- No production/DB access, deployment, credentials exposure or application boot.
- Main was fast-forwarded from 3cd5330a2 to d51247e66 after a final clean-tree and
  4200/3000 port check. Atomic push of main and codex/integration succeeded;
  both remote branches and local tracking refs were verified at d51247e66.
- GitHub repeated its existing 698 dependency alerts, including 23 critical;
  no new vulnerability triage/fix is claimed by this terms-delivery task.
- Retain this active record/worktree for the separately authorized schema
  activation follow-up. The documentation-only delivery record does not change
  verified application inputs or require repeated tests/builds.

## Approved development activation — 25 December 2026

- Elazar explicitly authorized installation and verification in development only,
  then requested only critical checks. No further application code/test/build work
  was performed. The source on current main bdf459029 matches the verified compiled
  consent service used by the probe.
- Existing local connection configuration was loaded programmatically without
  displaying credentials. Guards required exact keepintax-dev, the documented
  development host/port, and no conflicting process connection overrides before
  connecting. The connection independently reported DATABASE()=keepintax-dev.
  Production and all other databases were excluded.
- Initial read-only metadata inspection found the table absent. Applied only the
  exact single CREATE TABLE statement from docs/features/open-banking-terms.sql.
  No historical cutover, TypeORM synchronization, migration runner or Nest boot.
- Verified InnoDB, all five columns/types/nullability/defaults, id auto increment,
  UTF8 collations, datetime(3), both indexes and absence of table triggers.
- Critical persistence check used the real compiled OpenBankingTermsService with
  a real TypeORM DataSource using the application connection credentials. One
  uniquely marked synthetic owner approved the current version on the primary
  path. A separate connection read the committed row and verified owner, version,
  role and recent UTC server time. No bank/Feezback or other provider was called.
- Deleted only that uniquely marked synthetic row/version, then verified no rows
  remained for its marker. No existing customer rows were read or modified. The
  table remains installed; its sequence may have a harmless gap from the probe.
- The first restricted connection returned EACCES; permitted host execution
  succeeded. The first apply created the table but the metadata helper used a
  reserved SQL alias (precision), causing ER_PARSE_ERROR during verification.
  Corrected only the ignored helper alias, verified the existing schema read-only,
  then completed persistence/cleanup successfully, exit 0; no DDL was repeated.
- Evidence: safe structured tool results in the conversation. The temporary helper
  is ignored under the manager backend/.test-tmp; credentials/results containing
  customer data were not printed or committed. No broad tests or builds repeated.
- Remaining gate: independently authorized production installation and verification
  before deploying the matching backend/frontend; development success is not a
  production readiness or full browser/provider flow claim.

## Shorter table name and manual production handoff — 25 December 2026

- Elazar approved production table installation and a critical synthetic probe,
  then requested the shorter generic name terms_acceptance. Finally he took over
  production creation manually and asked for SQL. No production database connection,
  DDL, data access, deployment or service restart was performed by this chat.
- Before the manual handoff, local .env.production lacked the complete expected DB
  settings. A read-only Cloud Run connection-configuration lookup failed and was
  not retried after Elazar took over. No secrets were displayed or stored.
- Updated only the INSERT table identifier, its focused expectation and prepared
  fresh-install SQL. Added the single row-preserving rename SQL, also appended to
  cutover.sql after the unchanged historical create. Five columns, guards, version,
  API/browser contract, UI, consent scope and billing behavior are unchanged.
  Other consent types are not implemented by a table name change.
- Critical verification only: service and direct HTTP boundary, 18 Jest tests in
  2 suites passed with TypeScript diagnostics, exit 0, 175.235 seconds. No frontend
  changes or module/provider wiring changes; no repeated full build or broad suite.
- DEV-only guarded helper found new name absent and validated the original table.
  Executed RENAME TABLE open_banking_terms_acceptance TO terms_acceptance; verified
  the new schema and absence of the old name, without reading existing customer
  rows. Existing records are preserved by the rename, with no column mutation.
- One actual service write to the renamed DEV table was read through an independent
  connection; owner/version/role/UTC time matched. The uniquely marked synthetic
  row was deleted and absence verified. Used emitted current service source after
  the diagnostic-enabled tests, not the stale previous dist artifact. No providers.
- Supplied the matching CREATE TABLE IF NOT EXISTS terms_acceptance and SHOW CREATE
  TABLE statements to Elazar, with the condition to rename instead if the old table
  already exists in production. Elazar subsequently reported production creation
  completed. Requested SHOW CREATE TABLE terms_acceptance to verify the actual
  definition; application-user INSERT has not been independently verified. No
  production readiness/deployment claim is made from creation alone.

## Single consent follow-up (2026-12-25)

Elazar approved integration and push to main. Reviewed 073b580ba on
fce253916, matching fetched origin/main. The current owner's explicit
confirmation travels with the enrollment navigation. Direct entry and
hosted-card resume still require confirmation. The spouse option is preserved.
39 focused Chrome tests passed with a temporary scoped TypeScript configuration.
Before integration, reviewed Angular serve, start scripts, backend .env PORT
and process overrides. Both launchers' --print-config confirmed frontend 4200,
backend 3000 and API http://localhost:3000/ with no worktree overrides.
