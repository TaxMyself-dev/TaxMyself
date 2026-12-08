# Document generation: authorized local-main integration — 2026-11-26

User explicitly requested local main integration. Previous main:
`0ef08ea1112d9855304960c6349a111c1adb04d8`; feature tip:
`42011e01cd777d4734b7ec9a33ed0a7aacc31b0d`. Fetched origin/main remained
`941379df2b7b3112ae32bb47acdd35bee15998d4`; local main already contained it
and was 37 commits ahead. No remote main or feature publication in this step.

## Integration and semantic review

Merged the feature into current clean main, preserving newer main functionality.
Seven conflict files were reviewed: document service/module/topic instructions,
cutover SQL, and creation-page TypeScript/template/topic instructions. Kept both
draft/email providers and constructor dependencies; preserved workspace recovery,
draft visibility, saved-bank-default behavior, header identity wrapper and draft
button, adding selected-business branding within that wrapper. Destruction now
cleans both workspace/draft subscriptions and PDF preload. Kept both additive
prepared SQL sections without executing either. No package/lockfile/environment
or local-port configuration changes were included.

New regression checks cover selected/no/stale business header branding, retaining
a selected issuer without a logo, and explicit-draft/email transaction ordering.
The latter exposed signed files remaining when draft consumption fails after
upload. Added all-settled best-effort cleanup only for that known pre-commit
failure, retaining the draft error, rollback and no email dispatch. No change
to accounting calculations, numbering semantics or SHAAM behavior.

## Executed verification on the integrated tree

Risk tier: backend service/controller plus frontend state/component integration.
No application servers, production/database/schema/provider/signing/mail calls
were started for verification. Karma's temporary test runner is not an app server.

Backend initial focused command (from backend):
`npm test -- --runInBand --silent --runTestsByPath src/documents/pdf/pdf-entry-preload.spec.ts src/documents/pdf/document-pdf-routing.spec.ts src/documents/pdf/document-pdf-upload-overlap.spec.ts src/documents/pdf/document-pdf-client.spec.ts src/documents/document-email-issuance.spec.ts src/documents/document-email-queue.spec.ts src/documents/document-email-scheduler.guard.spec.ts src/documents/documents-draft-issuance.spec.ts src/documents/documents-explicit-draft-issuance.spec.ts src/documents/document-drafts.spec.ts src/documents/transfer-details.spec.ts src/identity-images/image-cache.spec.ts src/identity-images/identity-images.spec.ts src/identity-images/pdf-logo-encoding.spec.ts src/mail/mail-attachment-options.spec.ts`

14 real suites / 148 tests passed, 95.701s; command exit 1 solely because
`document-drafts.spec.ts` was a mistaken nonexistent selector. This was not a
successful complete invocation. Correct filenames are service/controller specs.
Corrected additional command:
`npm test -- --runInBand --silent --runTestsByPath src/documents/document-email-issuance.spec.ts src/documents/document-drafts.service.spec.ts src/documents/document-drafts.controller.spec.ts`
— two draft suites passed; 45 tests overall, 44 passed / 1 failed, 35.822s. The
failed new mail/draft case exposed the cleanup gap described above, then fixed.

Final affected command after the fix:
`npm test -- --runInBand --silent --runTestsByPath src/documents/document-email-issuance.spec.ts src/documents/documents-explicit-draft-issuance.spec.ts src/documents/documents-draft-issuance.spec.ts src/documents/pdf/document-pdf-upload-overlap.spec.ts`
— 4 suites / 27 passed, zero snapshots, exit 0, 32.285s. The other passing checks
are reused because their inputs are unchanged. These are separate scoped runs,
not a claimed full backend-suite run on the final revision.
`npm run build` in backend — exit 0 after the final source correction.

Frontend command:
`npx ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-workspace.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false`
— initial 57 cases had 3 failures from the old workspace API mock lacking the
new preload method. Updated only that fixture and added three header cases;
final 60/60 passed, exit 0. Expected mocked failure-path logs are not failures.
`npm run build` in frontend — production build exit 0, existing initial/CSS
budget, unused-import and CommonJS warnings retained. Application code unchanged
after that frontend build. No visual browser acceptance is claimed.

PDF service initial `npm test`: 26/27 passed, one transfer-details assertion
failed because ignored template dist was stale. `npm run build` then `npm test`:
27/27 passed, exit 0, approximately 586ms. No source fix was needed there.
The feature's historical performance comparisons remain evidence on their named
revisions; no new performance or Belgium deployment claim is made by this merge.
Diff/whitespace checks and newly added relative Markdown links checked.

## Ports, publication and worktree retention

Before integration and again on the combined tree,
`node frontend/scripts/start-local.js --print-config` reported frontend 4200,
backend 3000, API `http://localhost:3000/`; ignored backend/.env PORT is 3000 and
tracked frontend environment agrees. No worktree overrides were copied to main.

The completed feature worktree cannot be removed now: PID 1100 is an existing
backend running `TaxMyself-document-generation-speed/backend/dist/main`; 3002
and 4202 have existing listeners. No such server was started/stopped by this
integration. Retain feature worktree and branch to avoid disrupting that work;
no cleanup, environment backup or storage recovery is claimed. Its committed
feature tip is preserved/reachable from the local merge.

User must personally verify the resulting local main and explicitly approve
before any main push. No push or deployment is authorized by this merge alone.
