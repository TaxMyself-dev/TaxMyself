# Onboarding demo users and synthetic connections

- Status: `APPROVED`; core implemented, shared UI integration outstanding
- Task manager/worker: Codex (single isolated worktree)
- Worktree: C:\Users\user\Keepintax\TaxMyself-onboarding-demo-users
- Branch: codex/onboarding-demo-users
- Base commit: 1f4f48c6f45bbb8e332a67013d55ba7648cfb4f4

## Business outcome

Two real DEV demo identities with registration-only starts and protected synthetic
bank/card and Gmail/Outlook connections; no real provider calls or advance consent.

## Acceptance criteria

- [x] Two actual Firebase + DEV registrations; REGULAR, exempt/licensed, correct family/ownership.
- [x] Zero initial accounts, sources, transactions, documents, associations and connections.
- [x] Explicit waiting fixtures and separate classification expectations.
- [x] Private ignored credentials, normal password login and ordinary trial access.
- [x] Idempotent seed retaining progression; dedicated reset retaining login and registration.
- [x] Owner-bound durable attempts and canonical mailboxes with retained reset generation.
- [x] Bank outcomes, selected-source discovery, delayed verification and failed-import retry.
- [x] Explicit mail collection outcomes/range, repeated and cross-mailbox PDF dedup.
- [x] Normal source/pending-transaction reads, explicit account association and reconnect preservation.
- [x] Nonfixture/non-DEV/impersonation/version denial; real provider egress fenced.
- [x] Reusable Angular provider and connector, using existing application controls.
- [ ] Wire ordinary onboarding/settings connect buttons and origin restoration in parallel shared files.
- [ ] Dispatch synthetic document IDs from the ordinary private-preview resolver.
- [ ] Manual integrated five-question/onboarding/account-warning/finish/reopening scenarios.

## Scope and constraints

No main integration, push, deployment, paid AI, live banking/email providers, real
customer changes, SYSTEM catalog changes or edits to the parallel onboarding worktree.
Dedicated DEV schema was explicitly approved by Elazar and applied only there.
Existing main untracked timing file was preserved. No application server was launched.

## Handoff

Result: core implemented; combined onboarding and standard preview remain incomplete.
Do not treat the API/service smoke or standalone Angular component as integrated E2E.

See [operations and full evidence](../../operations/onboarding-demo-users.md) for
exact fixture counts, private credential location, CLI/API commands, real vs simulated
boundaries, failures reviewed, tests/build evidence and integration dependencies.

## Final verification

- Backend: 59 unique passing cases across focused runs (initial 56 / 6 suites plus 3 new manifest cases); the final egress change additionally
  reran its affected 4 tests successfully; final policy tests passed 28/28. Exact revision scope is in the operations report. Final Nest build passed.
- Frontend: 4 scoped Chrome Headless tests and component/connector ngc passed;
  production build passed with the warning details in the operations report.
- Final DEV smoke passed; both identities reset to zero active fixture graphs.
  Password login passed for both after reset. No manual app E2E was claimed.
- Scope of remaining gaps: normal onboarding/settings host wiring, ordinary synthetic
  PDF preview dispatch and integrated five-question/account-warning/manual scenarios.
- Delivery: local commit only; obtain its exact hash with `git log -1` or the final
  chat handoff. This report is contained in that commit; no executable changes follow
  the stated verification checkpoint.
