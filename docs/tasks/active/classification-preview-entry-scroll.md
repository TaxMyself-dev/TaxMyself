# Classification preview entry points and scrolling — 2026-12-06

Scope: continue codex/classification-preview in its existing worktree. No main integration, push, deployment, backend/data/schema changes.

Acceptance: demo owner can open preview for the selected business from business details without enabling automation; full preview list scrolls in the constrained application content area; preserve AI/owner/DEV gates and unsaved onboarding protection.

Implementation: shared app-p-button in onboarding business-details step and Settings business card. Settings entry limited to DEV-page flag, AI access, two fixed demo business IDs and owner context; route/backend guards unchanged. Existing onboarding navigation guards reject unsaved answers. Preview host owns overflow-y:auto/min-height:0 and its main content does not shrink inside the application's flex shell.

Verification:
- npx.cmd ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.classification-preview.spec.json --include=src/app/pages/classification-preview/classification-preview.page.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts: 39/39 passed. Includes real DOM scrollTop/overflow checks with 20 rows; no model calls. Two initial scroll test attempts failed because Ionic hides body before hydration; followed existing settings-scroll fixture hydration setup, retained scroll assertions, final run passed.
- npm.cmd run build:dev: exit 0; current runtime changes compiled, existing bundle/style/CommonJS warnings. Only test harness was amended after build, no executable application change.
- git diff --check passed. No live browser end-to-end or cloud deployment performed. Logs ignored at .test-tmp/preview-entry-tests.log and preview-entry-build.log.
