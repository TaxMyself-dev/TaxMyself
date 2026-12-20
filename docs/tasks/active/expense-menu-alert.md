# Home expense menu and banking alert

- Status: INTEGRATED_LOCAL
- Branch: codex/expense-menu-alert
- Worktree: TaxMyself-expense-menu-alert
- Base: local main 84e214be

## Scope

While the home expense menu is open, the banking toast sits below the CDK overlay. The banking dismiss control and its icon do not count as outside clicks for this menu. Other outside clicks and action selection still close it. No sync behavior, notification lifetime or other menu configuration changed.

## Verification

From the worktree root, after `cd frontend && npm ci --offline --no-audit --no-fund`, run from the root:

```sh
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.expense-menu.spec.json --include=src/app/pages/my-account/expense-menu.spec.ts --include=src/app/components/open-banking-management/open-banking-error.component.spec.ts
git diff --cached --check
```

Chrome Headless 158, real PrimeNG toast, banking service and CDK menu in an isolated RTL host with simulated OB-03 and callback spies. Checks 320×568, 390×844 and 1366×768, menu and dismiss hit targets, close independence, manual action and normal outside dismissal. No live financial data, device test or production build. Integrated locally from 84e214be to f4544902 by fast-forward. Verified the tested tree is unchanged and git diff --check passed. No push.

Both runs passed 8/8. The final run also verifies actual overlap at 320px with the home positioning order. Staged diff check passed.
