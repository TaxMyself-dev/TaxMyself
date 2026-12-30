# link-parity — staged document downloads

- Status: WORKER_COMPLETE
- Assigned worker W1, owner shmuel-link-parity-01a2c6d0, branch codex/link-parity
- Base 7317b89cd0678b3c088fc6317e9255f4fb172b42
- No server started. The manager handles reservation release and separate integration approval.

## Scope and acceptance

- Preserve valid links for separate documents, recognize evidenced generic controls and keep distinct backup routes.
- Stop identified access challenges and expired links before Chrome. Preserve uncertain rendering, isolated PDF inspection, authorization checks, browser isolation and paid-action fences.
- Refill the progressive combined link pass without waiting on a whole database page. Drain all workers before advancing.
- No change to ordinary attachment-only scans, accounting matching, storage identity, schema, production settings or dependencies.

## Worker checks

Focused backend service tier, ts-jest with diagnostics. From the assigned checkout after kit-pool sync:

```bash
cd backend && node_modules/.bin/jest --runInBand --silent --runTestsByPath src/email-intake/links/{link-policy,link-intake,link-browser-failure,link-empty-capture,link-retained-limit,link-non-document}.spec.ts src/email-intake/email-pipeline.spec.ts
cd backend && node_modules/.bin/jest --runInBand --silent --runTestsByPath src/email-intake/links/{link-policy,link-intake,link-browser-failure,link-empty-capture,link-retained-limit,link-non-document}.spec.ts
```

The first run passed 198 of 200 including all 79 pipeline tests. Two new discovery tests used a documentation hostname that the existing policy filters.
Corrected those synthetic hosts and checked the filtered and eligible cases. Added expired-message and empty-render guards with two regressions.
The second run passed all 123 tests across six link suites. The unchanged pipeline scheduler and its mocked downloader used the first run's passing evidence.
No claim of a full release run, deployment, paid model test or real database integration. The manager reports separate mailbox evidence.
See [linked document behavior](../../features/email-document-links.md). Monitor false access matches and evolving sender templates. Text equivalence alone does not establish duplicate accounting evidence.
