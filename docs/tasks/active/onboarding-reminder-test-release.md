# Dismiss onboarding reminder and deploy shared TEST — 2026-12-05

User explicitly authorized adding X to the small incomplete-onboarding reminder, integrating the current feature into test and deploying TEST. No main integration/push or production action authorized. Source starts at codex/classification-preview 96682bbdb794f59b0874513ceb133f2342c2822c, including read-only demo classification preview and the twenty-payment fixtures. TEST currently e48111579aa4eed93f3b0f70b55bfb1539a13955 is an ancestor, so no divergent source merge is needed.

## Acceptance / implementation

Only the small reminder closes, immediately and without API writes or readiness changes. Shared icon-only pi-times button with Hebrew accessible label; page-local layout reserves its corner space. State is owner-scoped for the tab using sessionStorage, memory fallback when storage fails. Main dialog, collection progress, explicit settings access and actual setup completion remain independent. No schema, backend classification or provider change for this UI adjustment.

## Focused verification

npx.cmd ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts: 30/30 passed, exit 0. Includes actual shared X click/rendering, no consent/profile write, continued incompleteness, refresh persistence and owner isolation/restoration. Existing reactive-form disabled warnings remain; no new failure. npm.cmd run build:dev passed, exit 0. Existing CommonJS/style/initial-size warnings remain (3.32 MB vs 2 MB warning budget); no budget changes. Previously passing backend/preview/fixture evidence is reused because backend inputs are unchanged.

## Fixed deployment scope

Cloud Run taxmyself-prod / me-west1 / taxmys16elf-dev only; Firebase taxmyself-5d8a0 / hosting:app only. Existing gcloud access and DEV database checked. Firebase reauthentication required and completed by user; using existing Codex bundled Node avoids system Node shutdown assertion. Main and production are excluded.

Deployed service has model/quota settings but demo flag is disabled. Update only ONBOARDING_DEMO_ENABLED=true on DEV as part of candidate deployment, preserving all other env values. Cost tracking stays as deployed (optional, currently off). No schema scripts, seed/reset, or payment/provider calls. The existing 20-row DEV fixtures are reused.

Use the exact fresh test remote commit and clean source archive for backend, preserving tracked .gcloudignore; no local env/secrets upload. Reuse this checkout's independently installed dependencies and prior unchanged backend build/test evidence; do not rerun unrelated full suites/installs. Build a fresh optimized DEV frontend, verify its ngsw file hashes, and deploy only the app target. Backend first, then frontend, because earlier servers reject new setup input fields. Candidate tagged without traffic, then exact revision promotion after health checks. No production deploy script/smoke jobs.

Runtime baseline is held privately as per-variable hashes (no secret values logged). Deployment metadata and post-deploy evidence stay in ignored .test-tmp. Update this task with final outcome after deployment.
