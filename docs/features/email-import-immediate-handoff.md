# Immediate email handoff and bounded preparation

Implemented on `codex/email-import-fixes`, continuing the existing feature worktree. No production/shared database, real mailbox, Drive destination or paid AI was used for this change.

## Behavior

After `finishItem` commits the source item's retained import identity, it awaits an ID/owner-only in-process handoff. The source transaction has ended before any Drive work or queue dispatch. Linked documents and ordinary attachments use this same path; manual linked-file replacement notifies only after its own source transaction commits. Storage alone does not publish: the source item must already point to the retained document.

The worker reloads only the exact due, owned, scoped imported document. It runs existing folder/ownership validation, same-file move and transactional `queueEmailWork`. Actual AI dispatch remains after the handoff transaction, through the existing queue implementation. It is not a direct provider call and does not bypass the shared AI admission ceiling, quotas, fairness, task wake coalescing or UNKNOWN rules. Entering the queue immediately does not promise immediate provider admission.

The immediate path is request-bound and awaited, including shutdown drain of handoffs. It does not create an unawaited Cloud Run background promise. When both local preparation slots are occupied, the caller waits, providing backpressure rather than accumulating unbounded downloaded work. This can change the reported pull duration; only an end-to-end benchmark can establish net savings.

## Concurrency and duplicate prevention

- The original two global `gmail-durable-slot` advisory locks remain the shared processing ceiling. Immediate handoff and the periodic worker share both these locks and the same local slot accounting. This permits two preparatory operations within one owner/business, without increasing the AI concurrency setting.
- Preparation uses an owner/business/import-specific `email-prepare` advisory lock. SQL claims still require the exact owner, business, worker scope, current state, expired/absent lease and now also a due retry date.
- Cron uses a flat preparation queue, so one business can use both slots. Saved-result routing and downstream operations retain the original `inbox-ocr` business lock. Within a cron pass, same-business result work stays serial rather than rapidly skipping rows while another slot holds that business lock.
- Concurrent duplicate notifications and cron snapshots cannot acquire the same valid row lease twice. After a successful transaction changes state to `AI_QUEUED`, a stale READY snapshot cannot reclaim it. Existing content hashes, source deduplication and queue idempotency are preserved.
- If immediate handoff is unavailable, another instance holds the slots, memory headroom is low, or the callback fails, durable SQL state remains available to the existing five-second recovery worker. A post-commit callback failure must not turn a successful import into a fresh download/upload attempt.
- Password/invalid/over-limit/terminal files do not enter the immediate preparation path. Existing shared DEV scope and exclusive-mode identity checks apply.

No new environment variables, schema, scheduler, credentials or deployment changes are required.

## Verification

Verification results are recorded at task completion. The initial focused offline run passed 94 tests across email processing, post-commit wake, intake persistence and document AI sources. An additional result-serialization regression was added after that run, so this initial count is not represented as final-revision evidence.

Offline tests use a private Jest config identical to the backend config except isolated TypeScript transpilation, to avoid repeated full semantic compilation on a machine concurrently building other features. Full application type checking/build is a separate serial check. The first normal-compilation focused attempt was cancelled for excessive local resource contention before producing results.

The optional local SQL probe `verify-handoff-mysql.cjs` is outside the repository and refuses an existing container name. It uses only loopback port 33423, database `email_handoff_test`, a synthetic root identity and a disposable tmpfs MySQL 8 container. It instantiates the real `EmailIntakeStore` and exercises lease SQL; it does not bootstrap Nest, load dotenv or claim to exercise the whole AI provider pipeline. Initial startup probes expired while the image initialized its temporary server; those are not test passes. The final probe allows a bounded startup window and skips unneeded time-zone table initialization.

No new end-to-end timing comparison or 2GB load measurement is claimed here. The earlier 12:50 sample predates this change and the capacity-lock fix.

### Completed checks

- Base revision: `bff783f4`, branch `codex/email-import-fixes`.
- Broad offline behavior regression: **742 passed, 22 skipped, zero failed**, 65 passing suites and two opt-in MySQL suites skipped, 420.775 seconds. Command from backend: `node node_modules/jest/bin/jest.js --config "C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/handoff-jest.config.json" --runInBand --testPathPattern="(email-intake|document-ai|protected-pdf|document-import)" --silent --json --outputFile="C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/output/immediate-handoff-tests.json"`.
- This broad run began while the result-serialization guard and formatting were being consolidated. The changed worker suite executed after those changes and includes the new result-serialization case. It is not described as a fresh whole-suite run started on the final candidate.
- Final standard-config focused run, with TypeScript diagnostics: **35 passed, zero skipped/failed**, two suites, 119.009 seconds. Command: `node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/email-processing.spec.ts src/email-intake/email-processing-wake.spec.ts --silent --json --outputFile="C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/output/immediate-handoff-final-focused.json"`.
- Backend build/type checking: **passed**, `node node_modules/@nestjs/cli/bin/nest.js build`. A later whitespace-only correction was checked by comparing emitted JavaScript syntax trees, including literal contents; executable syntax is identical. No application code changed after the final focused verification.
- Real MySQL **8.0.46**, isolated database/hostname verified: **40 contended documents, 320 concurrent claim attempts, exactly one successful claim per document**. All 40 stale READY snapshots were rejected after committed handoff. Future retry dates, wrong owner/business and the two shared advisory slots were also checked. This verifies the actual store claim SQL and locks, not a full real-provider pipeline. Command from the private QA workspace: `node verify-handoff-mysql.cjs`.
- Own temporary MySQL container and tmpfs database removed; port 33423 no longer listened. The six pre-existing unrelated containers were retained.
- Changed-line ESLint check found **no added diagnostics on changed lines**. Both new source/test files and manual-link service have zero lint errors. Existing Prettier failures remain in legacy store/worker/test sections (64/15/83 respectively); this is not a globally clean lint run. The lint comparison disabled semantic parser project creation; full semantic checking was done by the build and standard focused Jest run.
- `git diff --check`: passed. No main integration, push, deployment, production access or paid AI call.

The concurrency regression races 24 notifications for 12 same-business documents against cron, observes a preparation peak of two, and checks exactly 12 handoffs with 12 distinct IDs and zero direct provider calls. A separate eight-result case proves same-business result work still drains serially rather than being skipped by the second preparation slot.
