# IonicDashboard
Ionic frontend app for bussiness dashboard

## Appearance

The app follows the device by default. The sun/moon action in the desktop
header and mobile drawer sets an explicit mode. Personal settings → תצוגה
במכשיר זה → לפי הגדרות המכשיר restores automatic changes. This is a local
device preference shared by tabs. It does not edit the user or a represented
client. If browser storage is blocked the selection lasts for this tab.

- Use the existing Angular controls. Their defaults, PrimeNG Aura, Material
  overlays and the app shell follow the effective theme on the root element.
- Use semantic properties from [the palette](src/theme/_tokens.scss), e.g.
  `background: var(--kit-panel)`, `color: var(--kit-ink)` and
  `border-color: var(--kit-field)`. Use `--kit-onlime` for foregrounds on
  `--kit-lime`. If a role is missing, define both modes in the palette.
- In canvas/chart computations use `inject(ThemeService)` and read
  `theme.color('income')` inside the computed options to track palette changes.
  Never choose a local OS scheme. Keep the pre-paint key and startup colors in
  `src/index.html` aligned with the service and the palette.
- Existing `var(--night-…, original)` rules preserve historical light colors.
  Reserve these aliases for migration. Use `--kit-*` directly in new UI.
  Keep print, approved illustrations, receipts, logos and documents fixed.
  Separate popup documents and hosted payment fields get a palette snapshot
  at initialization via `externalTheme`. Reopen them to pick up a later change.
- Run `npm run check:theme` and `node --test scripts/check-theme.test.cjs`.
  The source check also runs before `npm run build` and with `npm run lint`.
  It validates both palettes and CSS references, and compares direct colors
  in app CSS, SCSS, templates and TypeScript against the reviewed per-file
  inventory in `scripts/theme-exceptions.json`. The fingerprint is the SHA-256
  of the JSON-encoded sorted list from `literalColors`, with duplicates.
  Review changed exceptions individually for artwork, document output,
  fixed-color content, startup colors, shadows or legacy fallbacks. Remove a
  file's entry when its last direct declaration is gone. Assets and tests are
  outside the source check. The checker cannot establish legibility, so inspect
  both modes, keyboard focus, overlays and responsive widths in the browser.
