# Deployment test fixture compatibility

Status: VERIFIED. Base fd5d7463a; isolated integration checkout.
Latest release stopped before cloud build at local Jest: 4 suites, 22 failures.
The Docker shared-source check passed. Scope is those four failing specs only:
setup guard rollout expectation, CardCom correlation contract, registered demo
fixture allowlist, and renewal decline fixture dependencies for proration reads.
Preserve production authorization/charging behavior and assertion strength.
Run only these failed suites; no full backend/frontend rerun or deployment.

Root causes confirmed from the release log: outdated guard class, exact provider
request missing correlation fields, new onboarding source-state fixtures absent
from the allowlist, and renewal fixture supplying no DataSource.manager or billing
VAT calculator. Production code is unchanged. Existing renewal concurrency/retry
and captured-payment assertions remain intact; the in-memory manager is reused.
Direct-card metadata remains restricted to the original fixtures; only source-sync
state expectations include the two registered onboarding fixtures.

Verification: Jest --runInBand --silent --runTestsByPath for the four named specs.
First run: 65 passed, one demo allowlist assertion failed; setup, executor and
renewal suites passed (53 tests). Corrected the distinct source-state/direct-card
lists and reran only direct-card-demo.profile.spec.ts: 13/13 passed, exit 0.
Final coverage: all 66 tests across the four previously failing suites passed.
No application builds repeated: only tests/documentation changed. No production
access, database/schema writes, provider calls, deployment or gate bypass.
Main clean; local startup print-config 4200/3000/API http://localhost:3000/,
synchronize=false. Reviewed diff and CRLF-aware whitespace check passed.
Topic documentation already describes the existing runtime behavior; no behavioral
topic edit is needed for these test fixture corrections (docs-sync review).
