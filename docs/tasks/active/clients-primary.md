# Primary business on the bookkeeping clients tab

- Status: INTEGRATED_LOCAL
- Base: local main 2be268f6
- Branch: codex/clients-primary
- Worktree: TaxMyself-clients-primary

## Behavior

Initialize the clients query and picker with the numbered PRIMARY business. Legacy accounts fall back to the first numbered business in server order. Preserve valid choices across refreshes. Keep the single-business picker hidden. The desktop business field or mobile filter sits at the right edge of the action row and the add action at the left.

## Checks

From the worktree root:

```sh
(cd frontend && npm ci --offline --no-audit --no-fund)
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.clients-primary.spec.json --include=src/app/pages/book-keeping/clients/clients-primary.spec.ts --include=src/app/pages/book-keeping/clients/clients-owner-scope.spec.ts
git diff --cached --check
```

The initial test command preceded dependency installation completion and did not start. After installation, 4/5 passed. The desktop field and button centers differed by 5.5px and the button was 40px from the viewport edge. The revised grid aligns controls independently of the label. The test measures the actual toolbar edges within 1px (independent of scrollbar width), desktop title alignment and vertical centers within 2px.

Chrome Headless 158 with the actual page and mocked clients and dialog services, 360×640 and 1366×768, one and two businesses, delayed options, primary second, manual changes, refresh and missing businesses. Existing HTTP scope test included. No real client changes, production build or push.

Final result: 5/5 passed. Staged diff check passed.
Integrated locally from 2be268f6 to 1fd860bb by fast-forward. Verified identical tested tree and git diff --check. No push.
