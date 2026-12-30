# Deployment terminal and Feezback fixture

Approved for local main only. Branch codex/deploy-tty-feezback, base
7dd4a06a6631c31461630450f1820caa38d5ce35. No live actions.

The duplicate notification fixture lacked the transaction manager query for
onboarding isolation. Reproduced OB-04 with 1 failed and 6 passed. Mock an
empty session result and verify the owner lookup alongside the mail assertions.
No service, schema, security, accounting or external contract changes.

On Linux, an unanswered ESC[6n from Write-Progress stalled the original renderer
in a pseudo-terminal until the 8s timeout. Unix now prints periodic lines with
no cursor lookup, including at failure and shutdown. Windows keeps its bars.
No changes to auth, gates, deployment commands or failure propagation.

Focused checks on the committed code, after kit-pool sync:

- (cd backend && npm test -- --runInBand --silent --runTestsByPath src/feezback/feezback.service.admin-date-range.spec.ts) passed 7/7.
- pwsh -NoProfile -File scripts/tests/deploy-progress.Tests.ps1 passed, including
  silent heartbeat, cancellation, error, capture and simulated Windows rendering.
- bash scripts/tests/deploy-progress-tty.sh passed, including child exits 0 and 1.

No native Windows run, full release suite, build or cloud deployment.

Integration repeated all three checks above on c8f9f16a7 successfully.
Main port verification: node frontend/scripts/start-local.js --print-config
reported 4200, 3000 and http://localhost:3000/. Angular development has no
port or environment replacement override. Backend dotenv resolved PORT to 3000.
No active listener on either port or conflicting shell override.
