# Home and cashflow transaction rendering

- Status: `WORKER_COMPLETE`
- Branch: `codex/transaction-rendering`
- Base: `c2e7e338`

## Acceptance

- Cashflow publishes income and expense rows independently, including empty results.
- Home and both cashflow tables render long lists virtually on desktop and mobile.
- Identical refresh responses leave formatted rows intact. A changed existing row still updates even when the sync reports zero inserts.
- Superseded filter reads are canceled. Mobile details stay expanded when their cards leave and reenter the rendered window.

## Verification

Commands ran from the frontend directory with Node 24.14.0.

```sh
NG_BUILD_MAX_WORKERS=2 npm test -- --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.transaction-cache.conf.js --ts-config=tsconfig.transaction-cache.spec.json --include=src/app/interceptors/transaction-cache.interceptor.spec.ts --include=src/app/interceptors/transaction-cache-navigation.spec.ts --include=src/app/shared/auth/identity-session-storage.service.spec.ts --include=src/app/pages/transactions/transactions-disconnected.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --include=src/app/services/sync-status.reliability.spec.ts --include=src/app/components/generic-table/generic-table.component.spec.ts
NG_BUILD_MAX_WORKERS=2 npm test -- --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.transaction-cache.conf.js --ts-config=tsconfig.transaction-cache.spec.json --include=src/app/components/generic-table/generic-table.component.spec.ts
NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production
```

The seven-spec profile passed 82 tests before the final mobile expansion-state adjustment. The shared-table rerun on the final source passed 29 tests, with the other six specs' inputs unchanged. The final production build passed with bundle and stylesheet budget warnings. Its hash is `a78eaa42de79b4de`.

The initial command without explicit includes resolved unrelated specs outside the focused TypeScript profile. The explicit seven-spec command ran successfully. The desktop regression scrolls a 160-row table to row 120 and asserts that the rendered row count is bounded. The mobile test checks mounting, recycling and restoring expanded details with controlled observer callbacks. No latency measurement with an authenticated account or real financial rows was performed.

Local main integration requires Elazar's approval.
