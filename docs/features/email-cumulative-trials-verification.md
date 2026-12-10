# Independent cumulative email trials: verification

Base: fddd6d6f; branch codex/email-import-fixes. The implementation commit contains this record. Local evidence is under ignored .local-ai-dev/. No Nest server, mailbox import, live database, Drive mutation, AI call, schema application, deployment or production operation was performed.

## Backend

- `node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/email-pipeline-reset.spec.ts src/email-intake/email-pipeline.spec.ts src/integrations/providers/email-message-cache.spec.ts` — 80 passed, 3 suites, exit 0. Log cumulative-email-backend-rerun.log; session 62471, 2026-12-10 13:55–13:56 Israel time.
- Two explicit start/no-implicit-reset cases were added afterwards. `node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/email-pipeline.spec.ts` — 54 passed, exit 0. Log cumulative-email-boundaries-final.log; session 28293, 13:56–13:57. Reset/cache inputs remained unchanged; their 28 passing cases are reused. Thus 82 distinct backend cases have passing evidence, not a single final 82-case run.
- The first final run caught a controller string-quoting compile error; it was fixed before the passing rerun. An earlier invocation had an invalid log directory and is not relied upon as evidence.

Reset tests use an offline transactional model, not MySQL: explicit confirmation; original report/count/time retention after deletion; idempotence; exact owner/DEV guard; live-lease/shared/preexisting/reviewed/ambiguous-work refusal; opt-in Drive identification; rollback and restoration on deletion failure; cold per-trial MIME namespaces. The coordinator tests verify no implicit reset, fresh manual options and all stage boundaries. These do not prove actual deployed schema compatibility or Google permissions.

## Frontend and responsive checks

Command from frontend: `node node_modules/@angular/cli/bin/ng.js test --watch=false --karma-config=karma.pipeline-visual.conf.cjs --ts-config=tsconfig.pipeline-visual-spec.json --include=src/app/pages/settings/gmail-integration/email-pipeline.visual.spec.ts --include=src/app/pages/settings/gmail-integration/email-pipeline.component.spec.ts --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts --include=src/app/services/gmail-sync-state.spec.ts --include=src/app/services/email-sync-messages.spec.ts`.

58/58 passed, exit 0; log cumulative-email-ui.log; session 27278, 13:53–13:54. All HTTP mocked. Existing shared reactive-form disabled warnings remain. Manual reset checkbox defaults off; opening the dialog sends no POST; confirmation sends the explicit selected flag; report browsing preserves next-run settings; archived timing/count comparisons render.

`node scripts/capture-email-pipeline.cjs` (session 26241) passed at widths 1280 and 375. Screenshots and geometry in .local-ai-dev/pipeline-verification/ were reviewed. Panel widths were 1076 and 351, document widths equalled viewport widths. The wide report table scrolls within its container on mobile. The Karma status overlay at the top is fixture infrastructure, not application UI. These captures show the panel, not the open reset dialog.

## Final builds

`node node_modules/@nestjs/cli/bin/nest.js build` — passed, exit 0; cumulative-email-nest-build.log, session 67465, 13:57:37–13:58:55 Israel time. `node node_modules/@angular/cli/bin/ng.js build --configuration production` — passed, exit 0; cumulative-email-angular-build.log, session 1950, 13:59–14:01 Israel time, hash da73fcfe124b8096. Non-fatal existing component-style/initial bundle budget, CommonJS and unused InboundEmailComponent warnings remain. Builds compile only; no app servers are started.

## Operational limits

The prior three-table SQL is still preparation only; this task did not activate EMAIL_PIPELINE_ENABLED. Before a real DEV trial, review/apply that existing schema and activate the feature in the intended local configuration. Start with a small LIST/READ trial, inspect its report, explicitly reset, then choose the next stop stage. Reset is DEV-only and can refuse shared, reviewed, unknown or still-active data. If Drive cleanup is omitted, the files remain for manual handling. Usage/billing records are not reset. Drive and SQL cannot be committed atomically; restoration failure is recorded for manual recovery. Real DB integration and real Drive trash/restore remain unexecuted in this offline development task.
