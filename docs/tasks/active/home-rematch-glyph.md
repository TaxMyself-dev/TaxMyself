# Match the refresh glyph to the dashboard preview

The refresh glyph uses 13 px, matching the DevTools adjustment. The button
keeps its 20 × 20 px borderless footprint.

From frontend on c404b70fb plus this change, ran:

    node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts

Chrome Headless passed 39/39, exit 0, including computed glyph size and button
geometry. Session 3750, shell PID 17208, 2026-12-25 10:43:31–10:44:19 +02:00.
Log: home-rematch-glyph.log. No development server or production build.
