# onboarding-panel-close · 2026-12-30

W2, shmuel-panel-close-3012, local branch codex/onboarding-panel-close.
Base 352d6c2e27afbd543bc59d61f8299b97b58f3b6e.

Both demo profiles and regular onboarding use the existing full panel with one
accessible X on success. Only a failure can offer retry. Removed the minimized
view, reopen link and results-only buttons and filters. Normal transaction and
document views, match highlights and archive access remain.

Acknowledging a visible result does not collapse the current panel on refresh.
The Angular Home component also acknowledges a finished foreground result on
destruction if the user scrolled past it. An active scan, ongoing classification
save or hidden page is not acknowledged on destruction. Explicit close hides
the current summary immediately. A later visit uses the existing server
acknowledgement. The introductory period remains available.

## Verification

95/95 tests passed in Chrome Headless including Angular template compilation,
close-only controls, desktop and narrow layout, active and finished departure,
acknowledgement echo, returning Home, both demos and retry.

```sh
cd frontend && NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/onboarding-ai-stack.component.spec.ts
```

Git whitespace and new Ionic usage checks passed. No live provider or database
tests, end-to-end run, release build, main integration or push. No schema,
security, accounting or API contract changes.
