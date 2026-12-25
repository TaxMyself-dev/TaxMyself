# Open banking terms and versioned acceptance

- Status: `WORKER_COMPLETE` — wording approved, focused tests and package builds passed;
  local commit prepared for integration review. Database activation remains separately gated.
- Task manager / worker: security review chat, single agent.
- Worktree: `.test-tmp/open-banking-terms`
- Branch: `codex/open-banking-terms`
- Base: `fb4081c6501fc6a0f38f05d8f1b175ed1f6089c5`

## Approved outcome
Full terms linked as תנאי השימוש next to explicit consent on all real banking entries.
Elazar approved adapting the recovered draft to current behavior, preparing a first
publication candidate, and preparing the additive schema locally ONLY. Elazar then
explicitly approved the revised wording on 25 December 2026. That approval is for
wording only. No SQL execution or deployment is authorized.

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
2. Separately authorize the exact database target, apply the narrow additive SQL and
   verify its definition/permissions before deploying the new backend. Without it new
   bank links intentionally fail closed. No approval to do this has been given here.
3. Deploy matching client/server versions and refresh older clients. Preserve the
   published document/version immutably; future text changes require a new version.
4. Normal main integration/push, if authorized and gates pass, is not production deployment.

No main integration, push, deployment or database operation has occurred in this task.
During final review main had unrelated uncommitted demo-data changes; those were
left untouched and no integration was attempted.
