# Webinar banking walkthrough for onboarding demos

- Branch: codex/webinar-banking-demo
- Base: 720c8374b
- Scope: existing DEV synthetic connection component and its focused tests.

## Acceptance

- Show shared Feezback entry and completion for Bank Hapoalim and Max.
- Review fixture accounts or cards and optionally add a second provider.
- Submit only fixture IDs through the existing outcome API and use its return target.
- Preserve the mailbox flows, real-provider paths, and DEV access boundaries.

No schema, endpoint, external provider, or production configuration changes.

## Verification

- Isolated frontend dependency install: npm ci --prefer-offline --no-audit --no-fund, exit 0.
- Angular/Karma ChromeHeadless component spec with tsconfig.onboarding-demo-spec.json
  and isolated port 9887: 6 passed, exit 0. Session 30752, 2026-12-20 22:30:32 +02.
- Initial iterations caught a duplicate declaration and a missing router provider
  in the DOM test fixture. Both were corrected before the passing run.
- Focused Angular compilation covered the changed template. No route, build
  configuration, or package contract changed.
