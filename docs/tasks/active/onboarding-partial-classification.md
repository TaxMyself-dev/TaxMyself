# Classify available onboarding transactions when bank import is incomplete

- Status: `WORKER_COMPLETE`
- Branch: `codex/onboarding-partial-classification`
- Base: `ca9073a9bad192707ce114ed7eb7cede50832609`

## Acceptance

- Dispatch classification of already saved, eligible transactions after the explicit button action. An incomplete, active or unconfirmed bank import is informational, and the button launches no additional bank pull.
- Show an inline warning for unconfirmed coverage on the bank and results steps. A same-run intentional Direct skip is expected coverage; a failed or stale source remains a warning.
- Preserve consent, verified banking, entitlement, owner/business, date-window, eligibility and guarded write checks. Demo/experiment pulls retain their own behavior.

## Verification

- Frontend `npm test -- --watch=false --browsers=ReturnDesktop,ReturnNarrow --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup-collection.service.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts --karma-config=<local Karma config>` passed 130 tests, 65 per browser, exit 0. The local config uses two headless Chrome window sizes. The render fixtures measured 1332 and 489 viewport pixels.
- Backend `npm test -- --runInBand --runTestsByPath src/auto-classification/auto-classification.service.spec.ts` passed 47 tests, exit 0. Coverage includes active or partial import, missing/stale coverage, intentional Direct skip, a status-read error, and active banking authorization.
- `npm run build` passed from backend and from frontend, each exit 0. Frontend emitted bundle/style budget and CommonJS warnings. No live Feezback or model run was performed.
