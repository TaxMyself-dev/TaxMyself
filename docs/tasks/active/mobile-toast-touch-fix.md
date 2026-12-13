# Mobile toast touch blocking

- Status: `MANAGER_REVIEW`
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
