# Automatic Soniox cost reconciliation

- Branch: codex/ai-cost-analytics, existing feature worktree
- Base: ebdab21de7a977172e15b14105619eddd075ae1d
- User explicitly requested automatic synchronization without separate activation.

## Change

Removed AI_COST_SONIOX_SYNC_ENABLED from production logic. The existing ten-minute cron now follows only overall AiCostsService.enabled plus the existing overlap lock. Existing false/unset secondary-switch values no longer block synchronization. No additional environment configuration or frontend action is required. Provider key/read permission, two-day lookback, ten-page bound, idempotent matching, failure isolation and manual recovery remain unchanged.

## Verification

- Backend `npm test -- --runInBand ai-costs/soniox-costs.service.spec.ts ai-costs/ai-costs.spec.ts`: exit 0; 2 suites / 17 tests passed. Five new tests cover absent/leftover false switch, overall tracking disabled, overlapping execution with failure recovery, and bounded pagination. Warning logs are expected from synthetic outage/backlog cases. First compilation took 133.389 seconds.
- `npm run build`: passed, exit 0. No frontend/agent change, so their unchanged prior evidence is retained.
- Real immediate reconciliation: ran the actual SonioxCostsService.sync against the identity-checked keepintax-dev database, using existing ignored .env credentials without printing them. Read-only Soniox usage metadata (no paid transcription calls), then idempotent settlement of existing server-bound recording only. Matched 1, unrelated logs skipped 2, no more pages.
- Verified development recording status completed, provider cost USD 0.000206000000, converted cost ILS 0.00067835800000000000. Existing FX/pricing snapshots retained.
- No schema application, main integration, push, credentials changes or flag changes. Pre-existing untracked backend/journey-timings.local preserved and excluded from the commit.

## Operation

New recording cost can take until the next ten-minute poll plus provider publication latency to appear. The app must be running with overall cost tracking enabled and the existing Soniox project key. This follow-up also synchronized the already-pending recording so the user can refresh the dashboard now.
