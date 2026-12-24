# Webinar onboarding
- Status: INTEGRATED_LOCALLY
- Task manager: Codex
- Branch: codex/webinar-onboarding
- Base commit: b85a9569776ea950eb1a6dfadf2407fd5b4993e3
## Business outcome and acceptance
From admin, run the approved Tamar and Amit webinar scenarios, synthetic connections and progressive classification, matching and clarification, real saved data, settings and chat, reset and repeat. No automated external processing. Verify 126/183 transactions and 36/51 documents, isolation and negative cases.
## Scope
Task branches webinar-access (gating, provisioning, isolation), webinar-classification (classification, replies, onboarding AI), webinar-ui (frontend), and webinar-onboarding (fixtures, collection, matching, integration). No production access, main changes, push or deployment. Focused tests and compilation per QUALITY_GATES.
## Handoff
The combined application is e209cddd. Follow-up changes are tests and documentation. See [webinar walkthrough](../../operations/onboarding-demo-users.md) for account choices, expected values, dates, and rehearsal order.

No DDL or deployment. The two fixed identities require an existing demo_connection_attempt table. Admin registration uses the existing Firebase login mechanism, verifies persisted ownership, and creates complimentary module access. There is no webinar activation switch. Production reset is admin-only. Synthetic imports and local classification use real cache, slim, document, notification and onboarding rows within the demo. They create no issued tax documents. External provider contracts are unchanged. An explicit chat request can still use the normal model. Neither production data nor live providers were accessed.

## Integrated verification

Focused cross-package verification, with both builds requested for routing, provider and collection changes. No release suite, live login, paid chat, or continuous browser-to-server rehearsal. Component and service tests use doubles at their boundaries. The isolated MySQL test uses the actual demo controller and persistence services with simulated admin identity, Firebase, and account assignment. Classification was exercised separately with an isolated catalog and profile. Counts below overlap.

From backend on the combined implementation, npm run build succeeded and emitted dist/demo-data/onboarding/webinar.json. The following command passed 62 tests across eight suites with an isolated local MySQL 8 installation.

```sh
bash scripts/test-webinar-mysql.sh src/demo-data/onboarding/connection.service.spec.ts src/demo-data/onboarding/connection.domain.spec.ts src/demo-data/onboarding/webinar-scenario.spec.ts src/agent-harness/webinar-summary.spec.ts src/demo-data/demo-data.service.webinar-admin.spec.ts src/demo-data/demo-data.service.webinar-reset.spec.ts src/auto-classification/webinar-decisions.spec.ts
```

## Component evidence

Backend commands below use npm test -- --runInBand --runTestsByPath followed by the listed paths.

- Access work through 726c78fb. 26/26 for src/feezback/core/{webinar-egress,feezback-token-expiry}.spec.ts src/users/users.onboarding-demo-drive.spec.ts. An earlier 124/125 required correcting a missing record_kind expectation. The affected suite and callers passed 70/70 for src/demo-data/demo-data.service.webinar-admin.spec.ts src/integrations/services/composio-client.service.spec.ts src/agent-onboarding/setup.controller.spec.ts.
- Classification work through 80bca788. On a disposable MySQL socket using AUTO_CLASSIFICATION_TEST_MYSQL_URL and AUTO_CLASSIFICATION_TEST_MYSQL_SOCKET, src/auto-classification/{auto-classification.service,demo-classification-reset,auto-classification.mysql,webinar-decisions}.spec.ts passed 97/99. Both webinar profiles passed, including replies and no model calls. Two ordinary cases failed identically when selected on 8984f92d (base plus task note), with 12 others skipped in that reproduction. Home continuation expected one bulk invocation and saw zero. Rollback expected retry and saw waiting. No assertions were relaxed.
- UI work through 3850cf2c. ChromeHeadless via NG_BUILD_MAX_WORKERS=2 ./node_modules/.bin/ng test --watch=false --source-map=false --progress=false --browsers=ChromeHeadless with isolated spec tsconfigs and matching --include selectors. 213/213 across agent-setup setup collection, setup component and result progress, onboarding-demo-provider, home-beta, settings-new page and navigation. 21/21 for auth.guard and auth-profile-refresh. Final affected subset passed 144/144 for setup collection, setup component and webinar connections. The combined frontend tree matches the UI commit.

## Final checks

- Combined chat read path with additional test coverage. From backend, `npm test -- --runInBand --runTestsByPath src/agent-harness/agent-books.service.spec.ts` passed 42/42, including missing sync, tenant filtering, personal spending and document evidence.
- From frontend on 3850cf2c, `NG_BUILD_MAX_WORKERS=2 NODE_OPTIONS=--max-old-space-size=5120 npm run build -- --configuration production --progress=false` passed, hash b2541e62e894b862. Nonfatal warnings included CommonJS dependencies, unused component, style budgets and 3.96 MB initial bundle over the 2 MB warning threshold.
- `git diff --exit-code codex/webinar-ui -- frontend` and `git diff --check b85a9569` passed. Main integration and publication remain unapproved.

## Admin entry follow-up after f9670af6

The fresh admin tab has no cached profile. The synchronous onboarding guard
previously ran alongside asynchronous auth and module guards and could choose
the dashboard before they finished. Run the onboarding check on the empty
child route and populate a missing webinar business list after acceptance.
No new entitlement, backend, billing or reset action. Existing trial profiles
still require the documented explicit admin reset for a clean rehearsal.

ChromeHeadless passed 22/22 with the existing authentication tests and
the setup host using the real Angular router, delayed test guards and a
mock business loader. Both webinar owners entered setup and represented
clients were refused. The original signed-in browser tab was unavailable.
From frontend with local isolated Karma and tsconfig files:

```sh
NG_BUILD_MAX_WORKERS=2 ./node_modules/.bin/ng test --watch=false --source-map=false --progress=false --browsers=ChromeHeadless --ts-config=.test-tmp/entry.json --karma-config=.test-tmp/karma-entry.cjs --include=src/app/pages/agent-setup/setup-host.component.spec.ts --include=src/app/shared/guard/auth.guard.spec.ts
```

Production compilation passed with hash d33ec68f9dbfba01 using
`NG_BUILD_MAX_WORKERS=2 NODE_OPTIONS=--max-old-space-size=5120 npm run build -- --configuration production --progress=false`.
The existing 3.96 MB initial bundle warning remains. No deployment.

## Mixed vehicle use after 44d7c1ab

The revised fixtures supersede the original totals. After the correction to 27b9dfe8, Tamar has 126 payments and 36 documents. Amit has 183 payments and 51 documents. All six fills per owner are for a single mixed-use vehicle on the mixed card. Each uses the same fuel category and has its own matching receipt. No change to accounting rules or existing demo records.

In backend, using a disposable socket-only MySQL for both test schemas, 13 webinar tests passed in 5 suites. The name selector excluded 14 unrelated tests. The rehearsal HTML filter also showed six fuel transactions and six receipts per person. The same focused command passed again after correcting the mixed-use fixture, including six distinct automatic matches per profile.

```sh
node_modules/.bin/jest --runInBand --testNamePattern='webinar' --runTestsByPath src/auto-classification/auto-classification.mysql.spec.ts src/demo-data/onboarding/webinar.mysql.spec.ts src/auto-classification/webinar-decisions.spec.ts src/agent-harness/webinar-summary.spec.ts src/demo-data/onboarding/webinar-scenario.spec.ts
```

## Consistency audit after 62ac41b3

The previous worker test used a single business card, a generic home profile and a constant software classification stub. The webinar cases now exercise the scripted setup answers, source ownership and account purposes, system category and chart seeds and the shared transactionClassification function. Authorization, billing and catalog lookup remain isolated doubles. The test compares stored decisions and cache mirrors with an independent merchant list. Positive receipts are checked separately from expense classification.

The first diagnostic run found 30 private purchases with overly broad or incorrect subcategories across both profiles. The final run using the mixed vehicle command above passed 13/13 selected tests across five suites with 14 unrelated cases excluded. It checked 285 outgoing purchases, 24 incoming payments, recurring groups, 87 document fixtures, automatic links, review and reset. No live customer, production, model or accounting-policy changes. The local rehearsal viewer was checked for both totals and category filters. Existing saved classifications are unchanged until an explicit reset and replay.

## 2026-12-24 — architecture and video editing (supersedes previous stories)

Based on 7a0b9a90. Use the current rehearsal in docs/operations/onboarding-demo-users.md. Existing demo logins keep their identifiers by business type. Reset each old profile through admin before opening it. No live accounts were changed. Tamar uses business and mixed accounts. Amit uses one mixed account including his part-time salary. The 20-payment diagnostic fixture remains separate.

Final focused checks on these implementation changes passed 146 unit tests and four webinar MySQL tests. The filter excluded 14 unrelated classifier tests. MySQL ran on a disposable socket with mocked Firebase. No browser session, production access, deployment or live model calls. Commands from the feature root:

```bash
cd backend && node_modules/.bin/jest --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/agent-harness/agent-books.service.spec.ts src/demo-data/demo-data.service.webinar-admin.spec.ts src/demo-data/demo-data.service.webinar-reset.spec.ts src/demo-data/onboarding/registration.fixture.spec.ts src/demo-data/onboarding/account-scenario.fixture.spec.ts src/demo-data/onboarding/connection.service.spec.ts src/demo-data/onboarding/connection.domain.spec.ts src/demo-data/onboarding/webinar-scenario.spec.ts src/auto-classification/webinar-decisions.spec.ts src/agent-harness/webinar-summary.spec.ts
# Start in the feature root again for the isolated tests.
cd backend && export MYSQL_BASEDIR=/tmp/wb-mysql-local/usr LD_LIBRARY_PATH=/tmp/wb-mysql-local/usr/lib/x86_64-linux-gnu
(
source <(sed '/^node_modules\/\.bin\/jest/,$d' scripts/test-webinar-mysql.sh)
export AUTO_CLASSIFICATION_TEST_MYSQL_URL=mysql://root@localhost/auto_classification_test AUTO_CLASSIFICATION_TEST_MYSQL_SOCKET="$WEBINAR_TEST_SOCKET"
node - <<'JS'
const mysql=require('mysql2/promise'); (async()=>{const socketPath=process.env.WEBINAR_TEST_SOCKET;const c=await mysql.createConnection({user:'root',socketPath});const [[row]]=await c.query('SELECT @@datadir dir, @@skip_networking isolated');if(row.dir!==socketPath.replace('test.sock','')||!row.isolated)throw Error('unexpected database');await c.query('CREATE DATABASE auto_classification_test');await c.end()})()
JS
node_modules/.bin/jest --runInBand --testNamePattern='webinar' --runTestsByPath src/auto-classification/auto-classification.mysql.spec.ts src/demo-data/onboarding/webinar.mysql.spec.ts
)
```

## Local integration — 2026-12-24

Base main 9abe3d0b, fetched origin/main 15bc6eca, candidate 8ece4ffa including 897cd12a. Resolved the dashboard cache conflict by requiring overview permission and excluding webinar owners. Local start configuration verified via node frontend/scripts/start-local.js --print-config, environment.ts, backend PORT and process overrides. Frontend 4200, backend 3000, API http://localhost:3000/.

The first focused run passed 356/357 backend tests. The remaining regression fixture referenced obsolete graphic-design IDs. Only that test changed. It passed with the four webinar MySQL cases on the isolated rerun (87 filtered, including 14 non-webinar SQL cases). ChromeHeadless passed 127/127 including home access and demo cache guards. Nest and Angular production compilation passed (Angular 2fb5b9fe17de11ac, nonfatal bundle size, unused import and CommonJS warnings). Nest reformats the JSON asset, so deep equality of parsed data was checked. No live providers, manual walkthrough, push or deployment.

Verification commands (each block starts from repository root, with the same disposable MySQL setup as above). The isolated browser config included src/test.ts, src/polyfills.ts, declarations and the selected specs, with Karma port 9897.

```bash
git diff --name-only 9abe3d0b...897cd12a | sort > /tmp/wb-mergepaths
cd backend && node_modules/.bin/jest --runInBand --runTestsByPath $(sed -n '/^backend\/.*\.spec\.ts$/ { /mysql/!s@^backend/@@p; }' /tmp/wb-mergepaths)
```

```bash
node_modules/.bin/jest --runInBand --testNamePattern='webinar' --runTestsByPath src/auto-classification/auto-classification.service.spec.ts src/auto-classification/auto-classification.mysql.spec.ts src/demo-data/onboarding/webinar.mysql.spec.ts
```

```bash
(cd backend && npm run build && node -e "require('assert').deepStrictEqual(require('./src/demo-data/onboarding/webinar.json'),require('./dist/demo-data/onboarding/webinar.json'))")
cd frontend
NG_BUILD_MAX_WORKERS=2 NODE_OPTIONS=--max-old-space-size=4608 ./node_modules/.bin/ng test --watch=false --source-map=false --progress=false --browsers=ChromeHeadless --ts-config=.test-tmp/webinar-integration.json --karma-config=.test-tmp/karma-webinar-integration.cjs $(node -e 'console.log(require("./.test-tmp/webinar-integration.json").include.slice(1).map(x=>"--include="+x.slice(3)).join(" "))')
NG_BUILD_MAX_WORKERS=2 NODE_OPTIONS=--max-old-space-size=5120 npm run build -- --configuration production --progress=false
```
