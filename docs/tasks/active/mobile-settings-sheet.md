# Mobile settings bottom sheet

- Status: `WORKER_COMPLETE`
- Branch: `codex/mobile-settings-sheet`
- Base commit: `f154c45a`

## Acceptance

- The gear opens a bottom sheet at viewport widths up to 700px. Desktop keeps the existing sidebar.
- The sheet and sidebar use the same labels, icons, grouping and selected state.
- Choosing a section closes the sheet and scrolls to the existing anchor in the continuous settings page.
- The menu can scroll on a short screen and logout remains in its footer with the existing confirmation.

## Verification

- Karma with Chrome Headless 158 ran the settings page, navigation, native scroll and top-nav specs. The first run passed 38 of 45; six failures came from a missing AI-chat fixture provider and one from a missing logout fixture. After fixture corrections, the two affected files passed 15 of 15. The 30 passes in the two unchanged spec files are from the first run.
- The isolated Angular and PrimeNG browser fixture rendered the actual settings navigation template and styles at 390×844, 390×480, 700×844, 701×844 and 1200×900. It verified the bottom edge, fixed logout during internal menu scrolling, close-button focus and desktop sidebar. It used synthetic content outside the navigation.
- Build command: `node node_modules/@angular/cli/bin/ng.js build --configuration=production --progress=false`, run from `frontend` with Node 20.20.2. The first build caught an unsupported close-button property; the focused fix passed the final layout check and production build (exit 0), with bundle, style, and CommonJS warnings.
- No authenticated device session or deployment verification was performed.

## Integration

Local main and GitHub delivery require separate approval.
