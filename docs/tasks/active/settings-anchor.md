# Keep category settings visible while data loads

- Status: INTEGRATED_LOCAL
- Base: local main 2da71978
- Branch: codex/settings-anchor
- Worktree: TaxMyself-settings-anchor

## Acceptance and scope

Keep the selected categories section in view while business information and billing history grow and the category tables switch from loading to populated or empty. Preserve smooth scrolling and manual navigation. No API, persistence or deployment changes.

## Diagnosis

Chrome can clamp scrollTop during an intermediate, shorter render. When the content grows again before ResizeObserver runs, the calculated destination can match the cached destination while the actual position still differs. Skip repeated destinations only while a smooth scroll is in flight. Settled positions already within one pixel need no scroll call.

## Checks

From the worktree root, install with `cd frontend && npm ci --offline --no-audit --no-fund`. Run the following from the worktree root.

```sh
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.settings-scroll.spec.json --include=src/app/pages/settings-new/settings-scroll.spec.ts --include=src/app/pages/settings-new/settings-navigation.spec.ts --include=src/app/pages/settings-new/settings-new.page.spec.ts
```

- Unchanged application on 2da71978, scroll spec only, long content: 21 passed. With a shorter tail and navigation spec included, 28 passed and 2 failed. Scroll spec alone with a one-second wait confirmed both failures (19 passed, 2 failed). At 1366×768 after switching to a second business, the heading was 60px from the top instead of 32px with both immediate and delayed responses. No premature empty messages observed.
- Final run: 48 passed, 0 failed in Chrome Headless 158.
- Eight combinations of 360×640 and 1366×768, one and two businesses, immediate and delayed responses. Native Chrome scrolling and ResizeObserver, real categories component with HTTP testing controller, simulated surrounding sections. A separate regression forces a transient collapse that exposes payment history. No live account, physical device or real network outage was used. No production build because focused tests compile the affected page.
- Integrated locally by fast-forward from 2da71978 to 6abdf816. Verified identical tested tree and git diff --check. No push.
