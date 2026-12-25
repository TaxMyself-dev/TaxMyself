# Initial marketing security review — 2026-12-24

- Status: `IN_PROGRESS` — broader review and follow-ups remain open.
- Approved critical-fix source delivery: `PUSHED`.
- Reviewer: security review chat
- Reviewed base: `3afdfc723ced8a4928bb72bdc2b62415ea740a85`
- Local fix branch: `codex/security-launch-boundaries`
- Intended marketing date: 2026-12-27 (Asia/Jerusalem)
- This is source review and mocked local verification, not penetration testing,
  a production inspection, or a guarantee of absence of vulnerabilities.
- No live data/providers, backups or credentials were accessed; narrow local configuration exceptions are recorded below.
- Latest local verification is recorded at the end of this document; it
  supersedes the deferred-test notes from the implementation-stage findings.
  Elazar later allowed only the official release script to hash local environment
  configuration without displaying/copying it; no manual environment-file read.

## Release-blocking findings and disposition

| ID | Evidence in reviewed base | Impact / priority | Disposition |
| --- | --- | --- | --- |
| S1 | `users.controller.ts:updateUser` accepts `any`; `users.service.ts:updateUser` assigns arbitrary input to the entity, excluding only a few fields. | Critical: a regular authenticated user can supply persisted role/identity/storage fields. | Local explicit field selection implemented; initial focused tests passed. |
| S2 | `users.controller.ts:createUser` is public; `UsersService.signup` spreads nested personal/spouse/child/business input into TypeORM entities. | Critical: registration identity is unverified and supplied primary keys can target existing rows. | Local Firebase bootstrap guard, verified UID/email binding, nested field selection, existing-profile rejection and non-echo response implemented; initial focused tests passed. |
| S3 | `users.controller.ts:devBackfillInboxFolders` has no authentication or role guard. No global auth guard was found. | High: public request can initiate Drive provisioning for all users. Live reachability unverified. | Local real-admin guard added; initial focused tests passed. |
| S4 | `delegation.controller.ts:grantViewByEmail/referralConsent` use the effective owner ID after impersonation without requiring the actual owner. | High: a delegate with sufficient write scope can extend access to another recipient. | Local owner-only checks added; initial focused tests passed. |
| S5 | `delegation.service.ts:revokeDelegation` saves REVOKED but never revokes Drive shares. `revokeAccountantDriveAccess` also swallows per-folder failures when called by other paths. | High where direct Drive shares exist: UI success does not mean all access ended. | Local schema-free correction implemented per Elazar: preserve REVOKED, verified managed-share removal, fresh owner reads, truthful pending/retained UI and retry, provisioning lock coordination. Tests/build deferred; not deployed. Historical shares to changed emails/folders or deleted links require separate review. See `security-drive-revocation.md`. |
| S6 | `delegation.controller.ts:ApproveDelegation` is a public mutating GET; service grants access from the invitation alone, without an authenticated owner action. | High: opening a link can grant access without the agreed explicit owner approval. | Locally retired after Elazar's approval: legacy invite and approval routes return 410, service helpers removed, client panel uses the existing referral link. Tests/build deliberately deferred to the combined pass; not deployed. See `security-legacy-invitation-retirement.md`. |
| S7 | `delegation.service.ts:createClientByAccountant` derives the initial password from contact information. | High: predictable initial credentials; existing affected account population unknown. | Elazar approved temporary retirement. HTTP route returns 410 before provisioning; local client panel now offers the existing referral link instead of the creation form. The dormant service is not reachable from this route. Existing affected users still require an operator-led assessment and credential-reset plan; no existing credentials accessed. Latest UI change awaits combined verification. |
| S8 | `app.controller.ts:triggerDailyTask` is public and invokes expiry/cache maintenance. | High operational abuse potential. Existing cloud scheduler contract is unknown. | Open, explicitly deferred by Elazar pending scheduler identification. No route protection or scheduler/settings changes made. See follow-up below. |

### S8 deferred follow-up

Elazar does not currently know where the daily maintenance schedule is configured
and asked to leave this item open and continue to the next finding. Local source
and documentation searches did not identify the caller of `/daily-task`; the
document-AI scheduler configuration is not evidence of this route's caller.

- Owner follow-up: inspect scheduler configuration read-only. Record job name,
  region, target URL (omit sensitive query parameters), HTTP method, schedule,
  timezone, enabled state, last execution result and authentication type. If
  applicable, record service-account email and audience; never collect tokens,
  credentials or authorization-header values.
- After identifying the caller, prepare authentication compatible with the
  actual automatic invocation and focused regression coverage. Do not assume
  that a Firebase administrator session authenticates a scheduled machine call.
- Deferral does not resolve or downgrade the finding. No live inspection,
  schema change, code change, scheduler change or test execution was performed
  for this item.

## Additional checks required before launch

- The base `FirebaseAuthGuard.validateToken` omitted the SDK's revoked/disabled
  check. Locally corrected to `verifyIdToken(token, true)`, including the legacy
  invitation identity helper. Runtime account blocking and in-flight work still
  require operational validation; provider account-status availability now matters.
- Legacy Feezback/transaction/user/demo admin checks used the effective impersonated
  UID. Locally corrected to the actual actor; regression checks cover the
  non-admin-delegated-to-admin case and legitimate admin view-as behavior.
- Feezback webhook authentication previously skipped validation when its configured
  secret was absent. Local fail-closed authentication now protects both processing
  and forwarding ingress routes: configuration errors return 503, invalid caller
  credentials return 401, with safe failure logs before side effects. Tests/build
  remain deferred. Actual settings and provider/router compatibility must be
  verified before deployment; email/WhatsApp alerts remain a separate open task.
  See `security-feezback-webhook-authentication.md`.
- Consent wording and additional-business/account acknowledgement remain agreed
  product tasks. Current consent records and rollout for existing clients are not
  yet implemented by this security patch.
- MFA enforcement depends on a flag; existence of MFA code is not proof it is
  enabled in the live system. Authorized operators must verify separately.
- The signup existing-profile precheck is not a DB uniqueness guarantee under
  concurrent requests. Schema/concurrency validation is a separate scoped task.

## Reviewed boundaries with positive evidence (not blanket approval)

- Controller-decorator inventory covers all local Nest controller files and
  identifies routes without guard decorators. Public callbacks were then sampled
  for in-handler authentication, not automatically labeled vulnerable.
- `getExtractedDocumentFile` checks owner and business and loads the document by
  owner/business/document ID before retrieving Drive bytes.
- `ClientsService` validates owned business scope and constrains contact CRUD.
- Transaction source assignment checks the owned bill and source inside a
  transaction; source listing includes the owner.
- Agent request business selection checks owned businesses; delegated tools
  recheck ACTIVE access before further reads. This does not cover every AI tool.
- Mailbox owner routes reject impersonation; dedicated administrator routes use
  real-admin guards. SHAAM callback consumes state then revalidates ownership.
- Cardcom processing independently retrieves provider results and validates their
  correlation before applying payment success; billing owner mutations and admin
  billing distinguish real actor from effective owner.
- Document-AI internal task handlers verify authorization before executing work.
- Lychee ingress checks configured authentication and event structure before intake.

## Work ordering

1. December 24: verify and review S1–S4, S7 retirement and actual-actor/revocation checks.
2. December 25: close S8; verify local S5 and retired S6; resolve Feezback
   webhook authentication, assess existing S7 accounts, verify account blocking,
   and complete consent/revocation flows. Actual-actor checks are already locally
   corrected and tested.
3. Before December 27: integrate through the authorized manager, perform matching
   release verification, separately verify runtime controls and approved deployment.
   Do not treat a local commit or passing unit tests as a deployed repair.
4. Provider inventory/agreement review, retention and detailed procedures remain
   tracked; prioritize a specific unresolved legal/provider restriction if it
   prevents use of an advertised feature.

## Verification

The results below apply to the initial boundary patch `1679233b6`, not the later
legacy-invitation/UI retirement or schema-free Drive revocation. Elazar requested completing approved critical
fixes before a combined test/build pass. That later change has source/diff review
only so far; no tests or compilation have been run for it.

- First focused regression pass: 10 suites / 85 tests passed, exit 0.
- After the additional actor/authentication/retirement changes: 11 suites / 116
  tests passed, exit 0. Includes document, AI domain and Drive access regression
  tests. Counts overlap with the first pass and must not be added as unique tests.
- Final legacy invitation authentication regression: 3 tests passed, exit 0.
- Backend `npm run build`: passed, exit 0; compiles new guard/module wiring without
  booting the application. Initial filesystem EPERM was resolved by rerunning
  with filesystem permission.
- No full release, browser, Docker, cloud or live provider verification has been
  performed. New signup token propagation and retired-route UX need isolated
  browser checks before release. These local results do not establish that the
  deployed service is repaired or that the remaining blockers are resolved.

## Combined critical-fix verification — 2026-12-25

- Scope is frozen to the approved fixes. S8, supplier/retention/legal follow-ups,
  expanded consent wording and the limited-accountant-service separation remain
  separate work; the earlier work-order dates are not authorization to add them.
- Backend: 13 focused suites / 126 tests passed, exit 0, 611.112 seconds. This
  validates the latest Drive lifecycle, legacy retirement, owner boundaries,
  authentication and Feezback ingress changes with mocked dependencies.
- Frontend: 21 tests across permission revocation, permission-service lists,
  referral links and affected ID/phone fixtures passed in ChromeHeadless 158,
  exit 0. TypeScript diagnostics stayed enabled; these behavior tests did not
  AOT-check the settings template (see the release-build correction below). The scratch test
  config now inherits the application's existing library declaration policy.
- Consumer review found that retained REVOKED rows could incorrectly count as
  an accountant in an existing permission-list consumer. The frontend service
  now preserves active-only default results; settings explicitly requests history.
  Four focused service cases and the settings caller assertion cover this fix.
  No accounting rules, schema, backend code or external API contract changed.
- Resource/runner interruptions and the initial missing Get-FileHash failure are
  recorded in security-launch-boundaries.md. They are not passed release checks.
- Full official local release verification and production builds remain pending.
  No merge, push, deployment, Docker build, live signup/Drive or Feezback provider
  verification has occurred. Feezback configuration compatibility must be checked
  by an authorized operator before deploying the new fail-closed behavior.

## Main integration preparation — 2026-12-25

- Elazar explicitly authorized integration and normal main push if all required
  checks pass. Production deployment remains unauthorized.
- Refreshed origin/main is `087f57538e85dac717a5aadf72a1e31a194afe26`, 126 commits
  ahead of the original base. Candidate branch is `codex/security-launch-integration`
  in the same isolated task worktree; the original security branch is preserved.
- The seven approved security/documentation commits were applied individually
  on the refreshed base with clean status and whitespace checks after each.
  Reviewed overlapping Drive provisioning, file-move timeout, bank-history,
  cache-recovery and webinar settings changes; the newer behavior is preserved.
- The original-base full backend gate passed 460 suites / 5137 tests (69 skipped),
  exit 0, 1024.008 seconds; Nest production build also passed. The remaining old-base
  frontend stage was intentionally stopped after discovering the newer main,
  so this was not a completed full release verification.
- Original-base failures had reproduced on clean 3afdfc723 (9 failures, 60 passes)
  and passed after test-only maintenance (69 tests). Current origin/main already
  contains equivalent fixes plus newer assertions/scenarios. Commit 8e1868b65
  is therefore not replayed: all four current-main test files are retained intact.
- Combined verification selected: official full VerifyOnly gate (backend Jest,
  Nest/Angular production builds, local smoke-config tests), followed by the
  five focused frontend security specs plus settings-navigation.spec.ts. The
  additional settings consumer changed in current main and must preserve webinar
  isolation alongside permission management. No live application/database boot.
- Elazar separately authorized only the existing configuration-reporting commands
  to read local configuration and print safe port results. Main reported frontend
  4200, backend 3000 and API http://localhost:3000/; synchronize is false. Frontend
  serve options and launch scripts were reviewed. No secrets were displayed.
- Main remains unchanged until combined checks pass. No push or deployment yet.

### Additional finding outside the frozen fixes

- register.page.ts currently prints formData to the browser console after copying
  the password into validation.password. No external transmission was established.
  Removing that debug log remains a separate change requiring Elazar's approval.
  S8 maintenance authentication and provider configuration checks remain open.

### Concurrent main update included

- Another authorized chat pushed and updated local main to
  `7941c3ede8916252520423b026e226c549901a96` during preparation (webinar presenter
  and calculators, followed by its delivery record). The initial 087f57538
  combined run was stopped during dependency preparation, with no test/build
  success claimed for it. Only this task's known process tree was stopped.
- Rebased the unshared integration branch on 7941c3ede without conflicts.
  Reviewed overlapping UsersModule and admin endpoint fixtures: both the new
  protected WebinarController and SignupAuthGuard remain registered/tested.
  All existing main changes are preserved; no production or schema operation.
- Combined verification must apply to this new candidate. The standing approval
  to push is conditional on passing checks and a final clean, current-main check.

### Combined release results and template correction

- Candidate 40a08a715 on main 7941c3ede: official backend gate passed 483 suites /
  5461 tests (7 suites / 74 tests skipped), exit 0, 754.431 seconds in Jest.
  Nest production build passed. The Full VerifyOnly run then failed its Angular
  production build on eight TS2551 diagnostics in four new permission buttons.
- Cause: the new template used ButtonColor/ButtonSize, whereas SettingsFormBase
  exposes buttonColor/buttonSize. Corrected the template bindings to the existing
  inherited fields. No behavior, provider contract, schema or backend change.
- The earlier frontend behavior specs ran in JIT mode and did not validate these
  template bindings; their prior template-coverage wording is corrected above.
  The six-spec integration frontend run now explicitly enables AOT diagnostics.
- Reuse the successful unchanged backend gate. Run official Frontend VerifyOnly
  for the corrected frontend production build and local smoke configuration tests,
  plus the selected AOT frontend behavior specs. No repeated full backend suite.
- Frontend npm ci completed (1492 packages) with existing deprecation/engine warnings
  and an EPERM cleanup warning under node_modules; no dependency upgrade was made.
- No integration into main or push yet; delivery remains conditional on all gates.

- Corrected frontend verification passed: 31 tests across the six selected specs,
  ChromeHeadless 158, exit 0, with explicit --aot=true and TypeScript diagnostics.
  The scratch config includes ClientPanelPageModule so its non-standalone page
  has the same declaration/import scope as production. The first AOT attempt
  stopped before tests because that module was absent from the isolated config;
  no application module was changed and no error-suppression schema was added.
- The template-only correction does not change backend or release-script inputs.
  Preserve the recorded 5461-test/Nest success; only frontend release stages remain.

## Final local verification — ready for main delivery

- Source candidate: d1c2e6fee on main 7941c3ede. All required local gates passed
  across matching component records: backend Full VerifyOnly stage (5461 tests,
  483 suites, 74 skipped; Nest production build), frontend AOT pass (31 tests),
  and Frontend VerifyOnly (Angular production build and 17 smoke configuration
  tests, all passed, exit 0). The frontend production build took 79795 ms.
- Backend tree remains b9521fa8fe765ff189560ca649d7a0f401e2e1af, identical to its
  successful official run on 40a08a715. Release scripts and root inputs were not
  changed. No successful backend checks were repeated after the template-only fix.
- Evidence: production-release-20261225-040329-079-2184.log (backend stages),
  frontend/.test-tmp/integration-security-verification.log (AOT), and
  production-release-20261225-043724-781-27712.log (frontend + smoke configuration).
  Temporary logs/build artifacts remain ignored and are not committed.
- Remaining build warnings concern existing bundle/style warning budgets,
  CommonJS dependencies and an unused InboundEmailComponent import. No warning
  thresholds or dependency versions were changed to obtain a passing build.
- Final remote refresh confirms origin/main and origin/codex/integration at
  7941c3ede. Main and the central integration checkout are clean. Final safe port
  reports again confirm frontend 4200, backend 3000 and API http://localhost:3000/.
- This is local source-delivery verification. Docker/cloud/live readiness and
  actual provider compatibility were not exercised. S8, historical credentials,
  the signup console log, privacy/legal/supplier follow-ups remain open as stated.
- Elazar explicitly authorized normal main integration/push after these checks;
  no additional deployment or live-system permission is implied.

## Source delivery — 2026-12-25

- PUSHED: source and verification record delivered at
  52e834f277ee2b39d24c069ea23e730865dae49e. Local main, origin/main,
  codex/integration and origin/codex/integration match after the atomic push.
- Main was fast-forwarded from 7941c3ede with all webinar changes preserved.
  Elazar explicitly authorized this chat to integrate/push after passing checks.
- Production was not accessed or deployed. Provider setup, historical sharing /
  credentials and the open privacy/security follow-ups are not declared resolved.
- This task remains available for its follow-ups; the isolated security worktree
  and original branch are retained. No unrelated worktree or files were removed.
### Urgent dependency-alert triage remains open

The GitHub push response reported 698 dependency security alerts: 23 critical,
347 high, 259 moderate and 69 low. These are GitHub's reported counts, not an
independent finding of exploitable application vulnerabilities. Advisory IDs,
installed/transitive versions, development versus production use, reachable code
and applicable fixes have not been assessed in this frozen delivery scope.
Prioritize a separate triage before claiming overall launch security readiness;
do not equate passing tests with absence of dependency vulnerabilities.
Source: https://github.com/TaxMyself-dev/TaxMyself/security/dependabot
