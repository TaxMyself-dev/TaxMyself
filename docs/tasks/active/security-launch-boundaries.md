# Security launch boundaries

- Status: `PUSHED` — source delivered; no production deployment.
- Task manager / worker: security review chat (single worker)
- Worktree: `C:/Users/harel/.codex/worktrees/security-launch-boundaries/taxmyself-dev`
- Branch: `codex/security-launch-integration` (original implementation branch retained).
- Base commit: `3afdfc723ced8a4928bb72bdc2b62415ea740a85`

## Business outcome

Prepare narrowly scoped security corrections before the initial marketing launch
on 2026-12-27. User authorized critical local development and defensive code
review on 2026-12-24. No production, customer data, backups, secrets, environment
files, live provider calls, penetration attempts, push or deployment.

## Acceptance criteria

- Profile updates cannot change persisted identity, roles, or server-owned state.
- Registration authenticates the newly created Firebase identity and never trusts
  client-selected user/business/child primary keys or storage pointers.
- Drive backfill requires the real authenticated administrator.
- Delegated sessions cannot grant new access on the owner's behalf.
- Existing admin routes use the actual actor rather than a represented admin.
- Firebase authentication rejects disabled/revoked sessions through the SDK.
- Accountant-created accounts are temporarily retired (HTTP 410), explicitly
  approved by Elazar on 2026-12-24; no provisioning occurs on this route.
- Focused offline tests use mocked repositories and providers; do not boot AppModule.

## Verification selection

Backend controller/service/guard changes: targeted boundary regression tests,
direct signup/profile validation consumers, admin guard/endpoint tests and
delegation controller tests. TypeScript diagnostics remain enabled. No full
release suite or application boot; test coverage is not a production attestation.

## Handoff

- Result: acceptance criteria implemented and locally verified; integration and
  deployment remain outside this task. Open launch blockers are recorded in
  `security-launch-review.md`.
- Initial focused pass: 10 suites, 85 tests passed (265.094 seconds, exit 0).
- Second focused pass: 11 suites, 116 tests passed (189.012 seconds, exit 0),
  covering changed auth/admin/retirement behavior and sampled document/AI/file
  access boundaries. These batches overlap; their counts are not additive.
- Final legacy invitation authentication regression: `users.input-security.spec.ts`,
  3 tests passed (59.530 seconds, exit 0).
- Backend `npm run build`: passed, exit 0. The first attempt hit filesystem EPERM;
  rerunning with filesystem permission succeeded. No application/database boot.
- No frontend change or browser verification. The retired creation form remains
  visible in existing frontends and receives the server's referral-link message.
- Risks: Firebase revocation checking adds an account-status dependency; new signup
  and existing-client behavior still need isolated UI verification. Existing
  accounts created with predictable credentials were not inspected or reset.
- Schema / production / accounting impact: none intended.
- Security impact: restrict untrusted registration/profile fields and access grants.
- Integration/push/deployment: not authorized by this chat's scope.

## Release preparation follow-up — 2026-12-25

- Elazar requested delivery of the approved critical fixes before the webinar;
  scope is frozen to the existing fixes. New consent/permission redesign and
  unresolved supplier/privacy work remain separate follow-ups.
- Focused verification now includes Drive revocation, retired invitation paths,
  authentication and Feezback callback authentication across 13 selected suites.
  The attempt produced no completed test result: Node terminated with
  `Fatal process out of memory: Zone` (exit 2147483651).
- The initial local write-permission failure was resolved with narrow execution
  permission. Windows then reported approximately 292 MiB of available virtual
  memory; a subsequent diagnostic PowerShell process also failed out of memory.
  This is an environment blocker, not evidence of a code test failure or success.
- Frontend locked dependency installation did not complete (exit 1); no frontend
  test or production-build success is claimed for this release candidate.
- The user allowed only the official release script to hash local environment
  configuration without displaying/copying its contents. No broader environment
  file inspection or live provider/customer-data access was performed.
- No release verification, integration, push or production deployment completed.
  Restore available memory, rerun the interrupted checks, then complete the
  official local release gate before declaring the candidate locally verified.

### Resumed after Elazar freed resources

- The 13 focused backend suites completed successfully: 126 tests, exit 0,
  611.112 seconds. Backend source is unchanged after this pass.
- Frontend npm ci completed successfully (1492 packages). The first focused
  compilation used a scratch config missing the application's existing library
  declaration policy. It stopped on AI SDK declarations, before tests ran.
  The scratch config now inherits tsconfig.app.json; application diagnostics and
  TypeScript diagnostics remained enabled. These behavior tests did not AOT-check
  templates; the later release-build correction and 31-test AOT pass are recorded
  in security-launch-review.md. No dependency upgrade was performed.
- The official VerifyOnly entrypoint first stopped because Get-FileHash was
  unavailable in its Windows PowerShell runtime. The same deploy.ps1 -VerifyOnly
  script was then invoked through the available PowerShell runtime and reached
  backend dependency installation. That unfinished attempt was stopped to avoid
  competing with frontend compilation; it is not a passing release result.
- Further checks run sequentially with one Angular build worker. Only this
  task's known process trees were stopped. No other applications were closed.
- The frontend permission-list compatibility correction is tracked in
  security-drive-revocation.md. All 21 focused frontend tests subsequently passed
  in ChromeHeadless 158, exit 0. They include that correction, permission retry,
  stale-response fencing, referral links and the affected ID/phone fixtures.
- The official full release gate remains pending. No integration, push or
  deployment occurred. The interrupted release attempt is not success evidence.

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