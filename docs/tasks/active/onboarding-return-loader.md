# Show the banking loader as soon as the callback is captured

- Status: `WORKER_COMPLETE`
- Branch: `codex/onboarding-return-loader`
- Base commit: `f91b9c94201ea8943bd0b8a9d026540f28b0ae53`

## Acceptance criteria

- A stored owner-matched Feezback callback shows the banking waiting state when captured before or during setup loading, without a reload or webhook.
- An already visible matching business reacts to the same callback, starts attempt-scoped updates, and keeps the existing waiting, timeout and failure behavior.
- The browser callback does not mark the connection as verified or change transaction collection.

## Scope

Frontend callback state propagation, setup host, focused browser fixtures and feature documentation. No main integration, push, schema or backend change.

## Verification

- From frontend, `npm ci --prefer-offline --no-audit --no-fund` passed in the isolated checkout.
- `npm test -- --watch=false --browsers=ReturnDesktop,ReturnNarrow --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup-return.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts --karma-config=<local config>` passed, 132 tests total, exit 0. Local Karma configuration extends the repository settings with two ChromeHeadless window sizes. The render fixtures measured 1332 and 489 viewport pixels.
- Both callback order tests assert a rendered loader before the setup response is flushed, then assert the waiting state after the response. The existing actual-dialog render test now uses the callback capture event to update an open host.
- Focused compilation covered the changed service, dashboard callback consumer, setup component and templates. No full production build was needed for this local change. Live Feezback return was not exercised on this isolated checkout.
