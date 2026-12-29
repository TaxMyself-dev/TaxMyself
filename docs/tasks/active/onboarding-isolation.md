# onboarding-isolation · 2026-12-29

Base b1350d9995f7fcb1df504548c8ab73390b970562. Local feature work only.

## Contract

The authenticated owner calls POST /api/agent-setup/begin on actually entering setup.
Passive profile reads never opt users in. A unique owner row and a fresh session key
retain the pinned Jerusalem period across devices. Concurrent starts converge.
The initial business may change before saving or staging a mailbox. Explicit
classification owns the final business. Stale save workers must supply their run ID
and all mutation helpers require the session key. A new setup replaces only an
acknowledged, terminal, non-saving session. No TTL applies to a deferred setup.

Apply backend/scripts/migrations/2026-12-29_onboarding_sessions.sql **before**
upgrading workers. This additive table is required. Neither application bootstrap
nor this task applies it to a shared database. The date fields use calendar days.
launched_at is ISO UTC. Saving must receive its heartbeat before 30 minutes of
inactivity. A stale save reads as failed and cannot be revived by its late heartbeat.
This never releases setup or a running mail session. Completion and failure both
release ordinary jobs once no live save remains. Acknowledgment affects presentation
and re-entry only.

## Guard boundaries

The banking service checks ordinary full pulls and inbound transaction writes
under the same owner lock used when entering setup. Existing consent/source
refresh and revocation remain operational. Verified setup prefetch and retries
remain bounded to the initial dates and plan. Daily cache cleanup excludes isolated
owners. The classifier keeps its schedule and skips unscoped jobs, with another
check at the guarded commit. The nightly email candidate selector excludes these
owners. The lifecycle task owns mailbox submission, durable job pickup, document
launch and terminal handling. The Home task owns classification save markers,
reconstruction, UI entry and acknowledgment. The gates do not enqueue duplicate
bank pulls on completion. Login and scheduled scans resume on the next normal
trigger. Existing in-memory consent challenge tracking remains independent of the
durable isolation record. A provider redirect interrupted by a server restart may
need a fresh consent check. No customer, production, provider or billing operation
was used for verification.

## Verification

From backend, run node_modules/.bin/jest --runInBand --runTestsByPath with the
following paths. The first focused pass passed 228 tests in nine suites before
the heartbeat-fencing and additional fixture work.

- src/shared/onboarding-isolation.spec.ts
- src/agent-onboarding/setup.controller.spec.ts
- src/feezback/onboarding-bank-recovery.spec.ts
- src/feezback/feezback-sync-reliability.spec.ts
- src/feezback/cache-recovery.spec.ts
- src/feezback/onboarding-banking-progress.spec.ts
- src/transactions/open-banking-retention.spec.ts
- src/integrations/services/user-integrations.service.spec.ts
- src/auto-classification/auto-classification.service.spec.ts

The follow-up Jest pass with the shared helper, setup.controller and
src/feezback/feezback-late-pull.spec.ts passed 36/36 (3 suites). On isolated
socket-only MySQL 8.0.46, the same command with
src/auto-classification/auto-classification.mysql.spec.ts -t 'keeps onboarding isolated|does not admit consent|home continuation persists'
passed both the new cross-worker and existing consent test. The third test hit
the pre-existing grouped supplier expectation (two grouped entries received,
three expected) corrected separately in the classification-save-speed branch.
18 filtered tests. Disposable server and data directory removed. The final
explicit owner UID utf8mb4_bin collation was added after the SQL pass. Verify
that migration and combined save changes on the combined feature branch.
No full release suite, shared DB, provider test, main integration or push.
