# Immediate banking discovery updates

Date: 2026-12-10. Base: 42f2864f, codex/dev-onboarding-timing.
Target approved by Elazar: codex/onboarding-setup. No main integration or push.

## Implementation

Successful Feezback source discovery publishes an owner-scoped revision after
persistence. The existing authenticated self-owner setup API holds a cancellable
long-poll for up to25seconds and answers immediately on an update. Initial and
reconnected requests reconcile a missed revision. The popup reloads only connection
metadata without replacing unsaved or settling profile answers. Explicit provider
failure feedback is preserved. Close/destroy/owner change cancels the listener.
The four-second state read remains fallback; immediate delivery is process-local,
so ngrok/webhook and the browser must reach the same backend instance. No schema,
provider polling, transaction pull, classification or permission changes added.

## Verification

Backend: npm test -- --runInBand --runTestsByPath src/feezback/banking-source-updates.spec.ts src/feezback/feezback-connection-state.spec.ts src/agent-onboarding/setup.controller.spec.ts
Result: 3 suites,29 tests passed,87.936s, exit0. Log:
.local-ai-dev/banking-notifications-backend-tests.log; process27272/session82817.
Backend sources unchanged after this passing run.

Frontend: node node_modules/@angular/cli/bin/ng.js test --watch=false --progress=false --source-map=false --browsers=ChromeHeadlessDesktop --karma-config=../.local-ai-dev/karma-banking.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts --include=src/app/pages/onboarding-demo-provider/*.spec.ts --include=src/app/pages/agent-onboarding/onboarding-invitation.component.spec.ts
Result: 78/78 passed, exit0; session30412. Log:
.local-ai-dev/banking-notifications-ui-final.log. Includes transport lifecycle,
source-to-popup notification, unsaved/settling form preservation, tenant boundaries,
existing collection/return flow and real dialog rendering at desktop viewport.
No source edits after this final passing frontend run.

Environment attempts: initial Angular process crash; CLI/path-selection errors
before tests; an interrupted disk-full browser run exposed an incorrect test URL
matcher (expected no businessNumber). Corrected that fixture without weakening
payload/form assertions. Removed only verified own Angular cache2496MiB with no
active task Node processes. Final run used CI=true (local Angular cache disabled),
NG_BUILD_MAX_WORKERS=1, NODE_OPTIONS=--max-old-space-size=3072. No other task's files
or processes were removed. Details: .local-ai-dev/banking-notifications-record.md.

Builds already performed: backend npm run build passed exit0 at06:31:28Z.
Frontend production build crashed with exit-1073740791 at06:34:02Z; no passing
production-build claim. Disk/memory pressure observed; exact crash cause not proven.
Logs: .local-ai-dev/banking-notifications-backend-build.log and
.local-ai-dev/banking-notifications-frontend-build.log; session28389.
Elazar then required focused checks rather than whole-app builds for small fixes.
No new build or test is needed for a nonoverlapping integration with identical
executable blobs; verify Git merge, file identity, whitespace and preserved changes.

Real Feezback/ngrok E2E and latency measurement remain unexecuted. No servers,
provider/model requests, database writes, deployment, main integration or push.

## SETUP integration checkpoint

Approved integration completed as81f4d782 (source c215c522 onto a99ffc76), with
no conflicts. Verified all12 changed executable/test blobs are identical to the
source versions covered by29 backend and78 frontend passing tests. Confirmed
existing SETUP executable changes from c05f414c remain unchanged. Both worktrees
were clean after merge; git diff --check passed. Main remains c88953f5, no push.
No test/build rerun: source inputs match and there is no overlapping executable
integration. This reuses focused evidence; it is not a full-suite claim on SETUP.
Future onboarding work continues on codex/onboarding-setup only.
