# Compact Home matching refresh button

The dashboard matching refresh control next to the last sync timestamp is 20 × 20 pixels with no border. The existing button keeps its accessible label and an outline for keyboard focus. Its icon color stays visible on hover.

Verification in frontend on base 15716137f with the compact control changes. Ran:

    node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts

Chrome Headless passed 39 tests, exit 0. The assertions measured width, height, border and RTL placement at 320 and 1000 px. The focused test compiled the dashboard template. No manual hover check, full build or application development server.

Log: home-rematch-compact.log. Session 40115. Start=2026-12-25T10:37:37.4150927+02:00 Base=15716137f ShellPID=6224. End 2026-12-25 10:38:26 +02:00.
