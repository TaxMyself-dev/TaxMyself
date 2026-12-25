# Home activity and clarification banners

Branch `codex/activity-banners`, based on local main `65b0a6d3`. Frontend only. Ready for review, pending approval for local integration.

A completion shows successful counts for six seconds with a close control. Questions stay in the continuation prompt. Manual-review links, draft counts and outcome breakdowns are omitted from Home. Mobile keeps the compact resume control. Data and backend workflows are unchanged.

Checked from frontend on the feature tree before commit:

    npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/continuation.component.spec.ts
    node_modules/.bin/ngc -p tsconfig.app.json --noEmit

53/53 on each of desktop and mobile. Angular compilation passed with NG8113 for InboundEmailComponent in SettingsNewPage. No live account or production deployment tests.
