# Webinar and calculator hub
- Status: VERIFIED
- Task manager and worker: Codex, local isolated implementation
- Branch: codex/webinar-calculators
- Worktree: .test-tmp/webinar-dev
- Base commit: f8946707f9b2972d90f2d6c3c3b11f627d69bee6
## Business outcome and acceptance criteria
A mobile-accessible calculators link, four public 2026 calculator routes and an admin-only 18-slide presenter use the same widgets and pure formulas. Preserve monthly guide behavior, annual presenter inputs, RTL and money formatting.
## Scope and constraints
Astro landing, pure TypeScript estimates and compatibility exports, no database, production, analytics or external data changes. Read AGENTS, coordination workflow, quality gates and admin-panel guidance. No release or main integration.
## Current handoff
The admin content card opens /admin-panel/webinar/2026 in the authenticated tab because Firebase sessions are tab-scoped. Browser Back returns to the panel. The protected admin/webinars/2026 endpoint supplies the bundled presenter. The public site serves /calculators/ and four calculators.

After changing presenter or shared calculator sources, run npm run build:webinar from landing and include backend/src/assets/webinars/2026.html with the backend build. Run npm run build from landing for the public site. Run node tests/calculators.mjs and node tests/webinar-boundary.mjs from landing. Both passed locally, as did Angular template compilation.

The development backend built with the packaged deck identical to the source asset. An anonymous GET of /admin/webinars/2026 returned HTTP 401. The layout fixture now checks the same-tab link separately from the existing guide button.

Authenticated local follow-up: the original blob iframe remained blank in the in-app browser. Rendering the same fixed, server-supplied HTML via sandboxed srcdoc passed two launches from the admin content card, all 18 slides, full-screen enter/exit, previous/next, and all four live input changes. Browser Back from the webinar now selects Content before rendering. Verified with authenticated local Angular dev build and browser Back. Added a focused panel spec, not run separately. No production testing.

Elazar authorized main integration and push after this fix. Include the entire task branch from the recorded base through the final Back fix, including 372aa679c, eab8eda82 and e1721f2b9. The primary manager must reconcile with current origin/main before delivery.

## Earlier iterations (superseded)
Check Astro build, annual boundary examples, shared imports and interactive routes locally.
Local review ready. Astro build generated 7 routes. From landing run node tests/calculators.mjs (passed). Browser verified 15 navigation controls, all four presenter widgets and matching updated study-fund output on both surfaces (125000 -> 5625). Guide imports checked through esbuild. No full Angular or release verification. Review prices and financial assumptions before publishing. Presenter noindex is public by URL when deployed. Build requires frontend/src/app/shared/calculators alongside landing.
Slide 14 now uses the three-plan preview. Local Astro build passed. Checked four price combinations and navigation retention in the browser. Fees of 160/290 are placeholders. No billing, database or public pricing changes.
Slides 3-5: simplified introduction, VAT comparison and calculator. Presenter starts with 0% insurance for parity. Standalone retains 18%. Local build passed and browser verified 236/380 example results and onward navigation.
- Shared expense calculator now uses one editable expense and whole-point rate sliders with shortcuts and decimal entry. Local Astro build passed. Slide 5 checked in browser for 7.7% preset, arrow adjustment, amount editing and reset.
- Shared expense savings now includes the 52% NI-only adjustment. Verified landing/tests/calculators.mjs, additional non-work/custom split checks and slide 5 in browser (380 at 0%, 536 at 18%). Angular specs updated but not run in this worktree without frontend dependencies.
- Replaced former slide 11 with an illustrated expense trail on slide 6. Updated navigation and contents. Local Astro build passed and checked 5 → 6 → 7 in browser.
- Slide 7 shows sample transaction matches and a missing invoice. Local Astro build and 16-slide sequence passed, browser checked 6 to 7 to 8.

## Integration review 2026-12-25
Elazar approved main delivery after the return to Content fix. No deployment. Preserve the active webinar-dev demo.
Merged all 44 commits through 81426f19c onto 087f57538. Both parallel navigation edits retained. Angular production build (lazy route), 9 admin and 22 calculator Chrome Headless tests, Nest build with identical presentation asset, 4 admin guard tests, Astro webinar and public builds, calculator and webinar-boundary scripts passed. Worker verified authenticated presentation navigation and anonymous 401. Main defaults 4200/3000, API http://localhost:3000/. No database changes.
