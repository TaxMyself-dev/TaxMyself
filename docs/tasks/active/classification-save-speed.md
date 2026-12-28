# Classification save speed

Branch codex/classification-save-speed, base a8d8f587e16de8195cb4d5d3b3eed77b50a192be.

Reused transaction-scoped locked rows, combined locked profile and reporting reads, and overlapped independent catalog and row validation for explicit classification. Kept one writer, per-row commits, owner and stale checks. DEV explicit write.window emits every 25 saves and at completion. Compare roundTripMs on full windows against transaction open, owner/cache locks and preflight. Nested phases overlap and must not be summed.

## Verification

Run from backend with AUTO_CLASSIFICATION_TEST_MYSQL_URL pointing only to a disposable auto_classification_test database and AUTO_CLASSIFICATION_TEST_MYSQL_SOCKET for local socket use. The fixture resets test data.

    SAVE_REPLAY=1 node_modules/.bin/jest --runInBand --runTestsByPath src/auto-classification/auto-classification.mysql.spec.ts -t 'replays identical'
    SAVE_REPLAY=1 node_modules/.bin/jest --runInBand --runTestsByPath src/auto-classification/auto-classification.service.spec.ts src/auto-classification/classification-telemetry.spec.ts src/transactions/agent-classification-transaction.spec.ts src/auto-classification/auto-classification.mysql.spec.ts

Measured milliseconds on isolated MySQL 8.0.46 with deterministic synthetic inputs, two thirds classified and one third awaiting clarification. Real persistence, simulated decisions and dependencies. Counts cover instrumented query runners including transaction control, not all server traffic. Injected delays are per intercepted call. Results in chronological order.

| Rows / added ms | Base | First optimization | Base recheck | Final | Calls before / after |
|---|---:|---:|---:|---:|---:|
| 24 / 0 | 535 | 345 | — | 326 | 521 / 449 |
| 381 / 0 | 6532 | 5038 | 5750 | 5220 | 8257 / 7114 |
| 881 / 0 | 14828 | 11655 | 12474 | 11647 | 19098 / 16453 |
| 24 / 14 | 8296 | 7177 | — | 7190 | 521 / 449 |
| 24 / 56 | 30389 | 26147 | — | 26326 | 521 / 449 |

Initial baseline replay passed 5, skipped 20 by filter. First full run passed 163 with one stale grouped-supplier assertion also failing with original runtime (2 passed, 1 failed, 22 filtered). Corrected expected model grouping and asserted both persisted results and single rule. Final focused run passed 164/164, four suites. No full repository suite or live customer replay.

Increasing delay alone reproduced a similar multiplier. Row count alone did not. The historical slowdown's trigger remains unknown. Measure the next long DEV run before choosing a UI wait budget. No onboarding UI, provider or production changes.
