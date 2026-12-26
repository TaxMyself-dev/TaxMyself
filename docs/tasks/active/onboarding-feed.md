# Onboarding classification feed

Branch `codex/onboarding-feed` from verified origin/main `fb3592126c2148ec1f63fc4df29967126e40f6c5`. Local frontend only.

Category details start expanded. Native disclosure state survives subsequent polls.
Use bundled Ionicons for the expense catalog and separate electricity and water subcategories.
Show up to five results without internal scrolling. New decisions enter every 1500 ms
with a 420 ms merchant reveal unless reduced motion is enabled. Historical rows appear immediately.
Totals and grouped transactions use the complete server response. On completion only the
last five queued arrivals play. Completion checks the final decision in the full snapshot
and the rendered window so older rows need not remain visible.

## Verification

From the worktree root with Node 20.20.2 for Angular

```sh
cd frontend && export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH" && ./node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.onboarding.conf.cjs --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --include=src/app/pages/agent-setup/setup.render.spec.ts
```

Four passing executions across two Chrome Headless launchers. Reported inner widths
1265 and 485 CSS pixels. The mobile launcher requested 390, so a physical phone and
390 CSS pixels remain unverified. Existing reactive form disabled-attribute warnings.
The render suite compiles the Angular template and tests the live batch, repeated poll,
historical cap, full breakdown, manual collapse and completion outside the visible window.
No live bank connection, production build or unrelated suites. No main integration or push.
