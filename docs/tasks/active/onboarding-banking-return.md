# Restore Feezback onboarding after a cross-tab return

- Status: `WORKER_COMPLETE`
- Branch: `codex/onboarding-banking-return`
- Base commit: `381999a1f93298f16d9d8bc65471542553bc867f`

## Acceptance criteria

- A recent callback that matches the authenticated owner and the latest bank attempt opens onboarding at the bank step, even when the original tab's session storage is unavailable in the callback tab.
- Browser success starts the pending state. Webhook processing and stored sources remain the server's responsibility.
- Cancellation preserves the prior connection snapshot. Expired, superseded and different-owner callbacks cannot open the onboarding loader or trigger the ordinary dashboard post-consent flow.
- Ordinary dashboard returns and normal setup entry retain their existing behavior.

## Scope and handoff

Frontend launch and callback handlers, their browser state and focused regression coverage. No provider request, schema, authorization, transaction pull or classification changes. Live Feezback callback and webhook delivery need manual DEV verification after explicitly authorized integration.

## Verification

- Build/test scope: isolated Angular compilation and Karma callback, setup state and setup render specs. No full production build required by the component/routing verification tier.
- From frontend, run `npm test -- --watch=false --browsers=ReturnDesktop,ReturnNarrow --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup-return.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts --karma-config=<local config>`. The local config extends the repository Karma config with ChromeHeadless at 1365 and 500 outer pixels. The render fixtures measured 1334 and 485 viewport pixels.
- Initial run on the base plus feature diff: 126 passed and 2 failed, exit 1. The expired callback test captured the clock after installing its spy, so it evaluated a non-expired attempt in both browsers. Only the test fixture changed after that run.
- Reran the same command with only `--include=src/app/pages/agent-setup/setup-return.spec.ts` after fixing the clock: 16 passed, exit 0. The other 56 tests per browser were already passing with unchanged inputs.
