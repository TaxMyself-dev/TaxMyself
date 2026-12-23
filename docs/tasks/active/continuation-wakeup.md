# Wake the classification worker after continuation commits

- Status: `WORKER_COMPLETE`
- Branch: `codex/continuation-wakeup`
- Base: `0d17d75e49acfc5630b28dc38608317e1b022663`

Submitting clarification answers or retrying a classification requests an immediate owner scan after the transaction commits. The response still returns as soon as the work is queued. A busy worker coalesces signals for the same owner and checks them after releasing its current connection and lock. The existing 15-second scan remains the recovery path when a signal is missed or another server instance owns the advisory lock.

The change uses the existing eligibility, locking, model, and accounting paths. No schema, external API, UI, deployment configuration, or permission change is required.

## Verification

From `backend`, `npm test -- --runInBand --runTestsByPath src/auto-classification/continuation.spec.ts src/auto-classification/auto-classification.service.spec.ts` passed 71 tests across two suites (exit 0). The focused run compiled the changed service and checked dispatch after commit, no dispatch on draft or rollback, coalescing while busy, and release of the advisory lock before the next dispatch. No full release run or production build was required for this isolated server behavior change.
