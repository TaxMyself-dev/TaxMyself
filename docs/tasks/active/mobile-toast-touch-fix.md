# Mobile toast touch blocking

- Status: `INTEGRATED`
- Task manager / implementation: Codex, single task
- Worktree: TaxMyself-toast-touch-fix
- Branch: codex/toast-touch-fix
- Base commit: f7dd6f8a

## Business outcome

Mobile settings remain tappable after collapsing payment history or creating/removing a notification. An empty top-positioned PrimeNG toast must not cover the page.

## Cause and fix

The global max-width:768px rule applied bottom safe-area clearance to every .p-toast. PrimeNG top toasts also have inline top:20px; setting both edges stretched the empty notification container across the screen. On the connected phone it measured 364 x 651 CSS pixels and intercepted hit testing. The mounted container belonged to settings categories, not the payment-history collapse handler. That handler only toggles mobileTableExpanded; categories are lazily activated by settings navigation/scroll. The user's repeated trigger was collapsing payment history; the exact lazy-activation timing was not captured before the first incident.

Restrict bottom clearance to .p-toast-bottom-left, .p-toast-bottom-center and .p-toast-bottom-right. Preserve the existing mobile width and horizontal spacing for all positions, and desktop styling. Do not change billing behavior or disable pointer events on active notifications.

## Acceptance and verification

- [x] Empty top/center/bottom containers have zero height; underlying actions receive real browser taps.
- [x] Active messages remain tappable and collapse to zero height on dismissal.
- [x] Bottom notifications retain 80px mobile clearance; desktop retains 20px.
- [x] Compiled global.scss tested at widths 360,388,768,769,1280 for seven positions (35 cases).
- [x] Connected phone: two open/collapse cycles via DOM click; each state changed and button hit testing remained exposed with temporary equivalent CSS. This is separate from the isolated browser's real touch input.
- [x] Final frontend production build (exit 0).

Commands: npm ci --no-audit --no-fund in frontend and smoke-tests (both exit 0); node frontend/scripts/toast-layout-regression.cjs (35 cases, exit 0); npm run build -- --configuration production in frontend (exit 0; 2026-12-13 11:48-11:53 Asia/Jerusalem). Build emitted size-budget and CommonJS warnings in unchanged files; no baseline rebuild was run. Detailed times/logs/screenshots are private ignored .verification/ artifacts. Node v24.13.0 emits the existing package engine warning (^20.11.1).

The regression script uses the worktree's own frontend Sass and smoke-tests Playwright dependencies and local Chrome. It compiles the real global stylesheet and uses a minimal DOM fixture reproducing PrimeNG vertical positioning; it is not a full authenticated application test. The phone checks provide additional direct-consumer evidence. No unrelated suite or release/deployment checks were run.

## Boundaries

No backend, schema, accounting calculations, auth, security contract or external API changes. No production deployment, local-main integration or push. Temporary phone CSS is not a deployed fix and lasts only for the current document. Integration requires Elazar's explicit approval; main push additionally requires his personal testing and explicit approval of the current main revision.

## Expanded code/CSS audit (2026-12-13)

User requested a wider investigation after reporting two locks immediately after collapsing payment history.

### Scope and confirmed findings

- Pattern scan of all 149 frontend SCSS/CSS files for positioned layers, opacity/visibility, pointer-events and touch-action; review of matching candidates and relevant TypeScript event handlers. This is a targeted interaction audit, not a manual review of every line or every application flow.
- Reviewed settings lazy activation, ResizeObserver/scroll anchoring, generic-table collapse animation and floating actions, row-menu listener lifecycle, payment detail dialogs, PrimeNG overlay overrides, global loader ownership, PWA banners, chat resize handles and representative custom dialog/decorative layers.
- Confirmed a second CSS defect: mobile left:12px conflicted with PrimeNG's translateX(-50%) for centered toasts. Actual installed-library styles produced x=-156 at width360. Corrected centered toast anchors to left:50%,right:auto; retained the library's transforms and the existing 12px visual gutter.
- The first fixture modeled vertical positioning but omitted PrimeNG's horizontal center transforms. It was replaced with the installed library's actual inline-position factory and theme; the expanded diagnostic failed before the second fix and passed afterward. Do not treat the original 35-case run as proof of centered horizontal placement.
- Phone runtime audit after temporary repair: no additional viewport-covering input layer in the observed settings state; 3x3 hit-test grid reached page content. Empty PWA banner padding has pointer-events:none. No global loader/dialog backdrop was present. This does not prove every screen is defect-free.
- No further confirmed cause of this incident. The earlier HTTP504 failures remain a separate server-side symptom; this audit does not diagnose their backend cause.

### Verification

- Actual-library toast geometry/touch checks: 35/35 passed, exit0; log .verification/toast-full-position-final.log. Seven positions, five widths, empty/active/dismissed messages and real browser taps. Before-fix diagnostic exit1 at centered x=-156 instead of12; log .verification/toast-full-position-diagnostic.log.
- Angular interaction checks: 57/57 passed, exit0; log .verification/angular-touch-audit.log. Includes a new repeated table-collapse/reopen DOM regression plus settings scroll/navigation, historical charge dialog dismissal and row-menu lifecycle tests. No TypeScript diagnostics disabled.
- Exact executed command (frontend):
  `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.touch-audit.local.json --include=src/app/pages/settings-new/settings-scroll.spec.ts --include=src/app/pages/settings-new/settings-navigation.spec.ts --include=src/app/pages/settings-new/settings-new-subscription.history.spec.ts --include=src/app/components/generic-table/generic-table.component.spec.ts --include=src/app/components/table-row-actions-menu/table-row-actions-menu.component.spec.ts`
- The tracked repeatable config is tsconfig.touch-audit.spec.json. Its normalized JSON was checked equal to the executed temporary .local.json configuration; only formatting/name changed. Future runs should use --ts-config=tsconfig.touch-audit.spec.json with those same include flags. The prior passing evidence is reused for identical source/configuration content.
- New final `npm run build -- --configuration production`: exit0; log .verification/frontend-build-expanded.log. Size-budget/CommonJS warnings in unchanged files remain; no baseline rebuild was performed. Initial build predates the second CSS fix and is not final-revision evidence.
- No unrelated backend/release/deployment suite run. No production settings, data, main integration or push changed.
## Authorized local main integration (2026-12-13)

Elazar explicitly requested merging into main. Main was f7dd6f8a, the exact feature base. `git merge --ff-only codex/toast-touch-fix` advanced local main to 0afaa19c6a776cfc8767ff2097bd454fb74f63de without conflicts. `git diff --exit-code codex/toast-touch-fix HEAD` passed: integration is the exact already-tested tree. Reused the matching 35-case actual-PrimeNG CSS run, 57 Angular checks and final expanded production build; no duplicate suite/build was launched. Documentation-only integration notes do not invalidate those results.

Pre-integration effective-port checks: `node frontend/scripts/start-local.js --print-config` reported frontend4200,backend3000,apiUrl http://localhost:3000/,main defaults. `node backend/scripts/start-watch.js --print-config` reported backend3000 and synchronize:false. Main's existing untracked backend/journey-timings.local was preserved unchanged.

Feature cleanup: verified clean feature status, HEAD0afaa19c, branch codex/toast-touch-fix, ancestor of main, and no node/browser process command line referencing this worktree. Backed up backend/.env, the temporary test config and all .verification evidence to C:/Users/user/.codex/private-worktree-backups/toast-touch-fix-20261213; all13 copied files were SHA256-verified without printing secrets. Regenerable dependencies/build caches were not backed up. Measured pre-removal file payload:2155797773bytes (about2.01GiB),107962files. `git worktree remove C:/Users/user/Keepintax/TaxMyself-toast-touch-fix` completed without force; directory absence verified. Feature branch/commits retained. Approximately2.01GiB of file payload removed; allocated disk-space recovery was not separately measured.

No push or deployment. Elazar must personally test current local main and explicitly authorize a main push before publication.
