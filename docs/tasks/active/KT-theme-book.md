# KT-theme-book — Application appearance
- Status: LOCAL INTEGRATION approved by Shmuel
- Manager: design thread 01a2c5dd. Fresh worker W2 KT-theme-book, owner shmuel-theme-01a2c5dd. RESERVED W2, codex/app-theme-book.
- Base: 01969f519d99391e2baa5ae2cc9203731ee41f94 (verified local main, contains origin/main).

## Acceptance
- Preserve existing light rendering. Cover all Angular screens, shared and inline styles, charts, overlays and controls with semantic dark colors from the design book. Keep documents and exports unchanged.
- System default, persistent light/dark override, synchronized desktop and mobile quick action plus settings, no startup flash.
- Themed defaults and enforceable prevention of new single-theme colors. Document usage.
- Focused tests, compile/build, representative visual checks in both modes including admin tabs and settings. Check diff for Ionic additions.
- No backend, data, production, integration, push or deployment. Record handoff and risks.

## Worker handoff

W2 at TaxMyself-W2, local frontend 4212, backend 3012. Shared styles,
startup, settings, navigation and canvas chart changes use the shared UI and
build-infrastructure verification tier. No backend, accounting, schema,
credentials, production or provider protocol changes. Payment styles travel
in the existing init. The worker did not start an app or API server.

- Design book colors live in frontend/src/theme/_tokens.scss. See
  frontend/README.md for maintenance, checks and intentional exceptions.
  PrimeNG uses the root attribute. Material and existing shadow-root screens
  inherit the same palette. New UI uses the semantic --kit-* roles directly.
- The manager's compiled SCSS comparison against the recorded base passed
  for 17,957 declarations in 165 inputs with original light fallbacks, paired
  source-file splits recombined, and obsolete system-dark rules excluded.
  This checks declarations, not full screenshot equality.
- Node v20.20.2, npm, frontend directory. Synced via ~/.local/bin/kit-pool sync.
  The default test tsconfig compiled unrelated old specs and library types
  despite --include, exiting 1 before Chrome tests ran (35 TypeScript errors,
  including missing Node types and obsolete component exports). A dedicated
  spec config follows the existing admin-layout/settings-cutover pattern.
- Focused browser command (exit 0, 50/50 ChromeHeadless, no skipped cases):

```sh
NG_BUILD_MAX_WORKERS=2 npm test -- --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.theme.spec.json --include='src/app/services/theme.service.spec.ts' --include='src/app/services/files.service.spec.ts' --include='src/app/widgets/*/*.component.spec.ts' --include='src/app/components/topNav/topNav.component.spec.ts' --include='src/app/pages/settings-new/appearance-settings.component.spec.ts' --include='src/app/pages/settings-new/settings-new.page.spec.ts' --include='src/app/pages/admin-panel/admin-layout.spec.ts'
```

- Covers preference restore, blocked storage and tab changes, real settings
  selector, both navigation actions, chart palette refresh, admin label hit
  testing and layout at widths 320, 360, 390, 768, 1024, 1366 and 1440.
  The browser run preceded final style adjustments for login, print, inherited
  colors, the guide toolbar, and the extended static color checks.
- The first production build (8f8ac9520fdf1aaa, exit 0) was a diagnostic
  snapshot. The final build supersedes it. Live account, bank and card flows
  were excluded. Separate hosted frames and popup windows snapshot the
  palette when opened. No release, merge, remote push or deployment.

## Final verification

- `node --test scripts/check-theme.test.cjs` passed 2/2, exit 0.
- `NG_BUILD_MAX_WORKERS=3 npm run build -- --configuration production --progress=false`
  passed including the automatic `npm run check:theme`, exit 0.
  Build hash 4df5dee58da22c3c, 117230 ms. 28 warnings comprised 23 style
  and initial-bundle budget warnings (4.12 MB initial), four CommonJS
  dependencies and the unused InboundEmailComponent import in SettingsNewPage.
  No budget or dependency changes.
- `git diff --cached --check` passed. Inspection of the staged additions
  found no added Ionic API, module, control, icon, controller or dependency.
  The existing shadow roots receive CSS palette variables.
- Final changed-style consumer rerun, exit 0, ChromeHeadless 8/8 passed.
  The existing shared select logged reactive-form disabled-input warnings.

```sh
NG_BUILD_MAX_WORKERS=1 npm test -- --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.theme.spec.json --include='src/app/pages/settings-new/appearance-settings.component.spec.ts' --include='src/app/pages/admin-panel/admin-layout.spec.ts'
```

- Manager visual review on 4df5dee58da22c3c with Chrome and intercepted local
  build, exit 0. Login at widths 1312 and 390, OS scheme, explicit preference
  across refresh, white print body and control-style fixture were covered.
  Registration rendered the first step and logged an error with outbound
  networking blocked. No live backend or authenticated customer data used.
  The manager's local diagnostic scripts were `node /tmp/ktvisual.cjs` and
  `node /tmp/ktcompare.cjs`, outside the repository.

## Manager integration — 2026-12-30

Shmuel tested c8b7a5f6a in W2 and authorized local main integration only.
Main advanced to cf374ec72 during verification. Integration commit 5fd2ebbf3
retains the Home actions, HTML and tests from fce4202f5, replacing obsolete
span styling with per-evidence marker colors. Recommendations use purple,
not-required blue and rejected red in dark mode. No backend changes.
W2 remains reserved while the user's servers are running. No push or deploy.

- Before combining, the focused 50-case command above passed again on
  c8b7a5f6a in the integration checkout. No complete release suite run.
- Combined tree, frontend, Node 20.20.2, exit 0, 111 ChromeHeadless cases:

```sh
NG_BUILD_MAX_WORKERS=2 node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --karma-config=karma.onboarding.conf.cjs
```

- Combined npm run check:theme and node --test scripts/check-theme.test.cjs
  passed. Local node /tmp/ktcompare-merge.cjs compared compiled light rules
  to cf374ec72, 17,979 declarations over 165 inputs matched.
- NG_BUILD_MAX_WORKERS=3 npm run build -- --configuration production --progress=false
  passed on 5fd2ebbf3 (hash d5dda3705a4278a6, 28 warnings). No thresholds changed.
- Main frontend/scripts/start-local.js --print-config and backend/scripts/start-watch.js
  --print-config confirmed 4200, 3000 and http://localhost:3000/. Angular
  serve uses the default port. No conflicting environment port was present.
