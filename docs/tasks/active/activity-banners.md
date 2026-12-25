# Home activity and clarification banners

Branch `codex/activity-banners`, based on local main `65b0a6d3`. Frontend only. Approved for local integration. Integrated locally without push.

A completion shows successful counts for six seconds with a close control. Questions stay in the continuation prompt. Manual-review links, draft counts and outcome breakdowns are omitted from Home. Mobile keeps the compact resume control. Data and backend workflows are unchanged.

Checked from frontend on the feature tree before commit:

    npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/continuation.component.spec.ts
    node_modules/.bin/ngc -p tsconfig.app.json --noEmit

53/53 on each of desktop and mobile. Angular compilation passed with NG8113 for InboundEmailComponent in SettingsNewPage. No live account or production deployment tests.

Local integration f307d27c includes main 591f20ea. Resolved continuation template and spec overlap while retaining the newer removal of manual-review links and both sets of tests. Repeated the commands above on f307d27c, 55/55 per viewport, ngc passed with the same NG8113 warning. Karma reports an existing owner-switch spec without explicit expectations. Verified main 4200/3000 and http://localhost:3000/. No backend changes relative to main.
