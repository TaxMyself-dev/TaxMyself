# Local/remote main synchronization — 2026-12-10

Status: INTEGRATED_LOCAL_MAIN; no push/deploy.
Local base: 487a43ceb21a882d81cbc636514423722ed6c8a2.
Remote main: b6302e70d75991330b17a8d527029c874e5db022.
Common base: ad0efa33f9986161b1bf8e405b3411db64b7ee25.
Branch/worktree: codex/main-sync-dec10 / C:/Users/user/Keepintax/TaxMyself-main-sync-dec10.

Acceptance: retain all 22 local and 8 remote commits and functionality; combine
settings history with bank/document-number settings; scoped tests/builds pass;
main ports 4200/3000/API http://localhost:3000/; no production/schema mutation,
no push, preserve existing backend/journey-timings.local.

## Acquisition and merge

Git HTTPS fetch repeatedly failed with connection resets (Windows TLS and OpenSSL).
Read remote branch/compare/commit/tree/blob objects via connected GitHub GET tools.
Reproduced and verified SHA-1 IDs for all 8 original commits, 58 trees, 54 blobs
before git hash-object import; no new/rebased remote history. Verified complete
object graph with git rev-list --objects --missing=print. Updated origin/main
tracking ref with compare-and-swap from ad0efa33 to the verified remote head.
No remote writes. Temporary import payload/scripts are ignored in primary .test-tmp.

One conflict in settings-new.page.ts standalone component metadata: preserve
ConversationHistoryComponent plus BusinessDocumentNumberingComponent and the new
business-settings-section.scss. Imports/template changes otherwise merge cleanly.
Incoming governance files are preserved as upstream content, not rewritten by this task.

## Verification plan and record

Focused backend: document-number-settings.spec.ts (controller/service ownership,
unused-series update, validation, refusal after issuance). Focused Angular combined
session: document-workspace, doc-create-request, business-bank-settings,
conversation-history and ai-chat; dedicated port 9891 and debugger 9341. Settings
standalone/template graph includes both formerly conflicting imports. Existing
remote desktop/mobile layout evidence applies to unchanged numbering styles;
local chat layout evidence applies to unchanged global styles. No new visual claim.

Run offline verify-release/deploy-build-cache fixture tests, not the full release
or live deployment. Final Nest and Angular production builds are required here
because the combined standalone wiring and settings/template graph cross both
feature sets. No dependency manifest changes, no unrelated billing/provider suites.
Heavy checks serialized, outputs in worktree .test-tmp; statuses record start/end,
exit and tested input hash. Backend/.env copied privately and verified ignored;
no other source root/backend/frontend/agent .env local file was found.

Main pre-integration gate: launch scripts printed frontend4200/backend3000,
API http://localhost:3000/, backend synchronize=false. Primary main tracked index
clean, existing untracked backend/journey-timings.local preserved. No servers
started or stopped for setup.

## Completed checks

- Backend npm ci: exit 0, 1171 packages; frontend npm ci: exit 0, 1492 packages.
  Existing deprecation/engine warnings are in private install logs; lockfiles unchanged.
- `node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/documents/document-number-settings.spec.ts`
  in backend: exit 0, 9/9 passed, 56.194 seconds. Start 14:28:47+02, task runner PID7588/session85983.
- `npm run build` in backend: exit 0, 14:29:46–14:30:41+02.
- `scripts/tests/verify-release.Tests.ps1`: exit 0, verification-only offline tests passed.
- `scripts/tests/deploy-build-cache.Tests.ps1`: exit 0, build-reuse fixture tests passed.
  These are orchestration fixtures, not a full release verification or cloud operation.
- First Angular test attempt did not execute cases: temporary tsconfig lived outside
  frontend and could not resolve jasmine/node type roots (TS2688). Fixed only the
  ignored fixture's typeRoots to ../frontend/node_modules/@types. No product/test
  assertions changed. Original failed log retained, no passing claim for that run.
- Final Angular combined invocation: exit 0, 95/95 passed in Chrome Headless158,
  14:35:19–14:36:19+02, task runner PID4692/session24853. Same five explicit spec
  files; --watch=false --browsers=ChromeHeadlessMerge --progress=false,
  --karma-config=../.test-tmp/karma.merge.cjs,
  --ts-config=../.test-tmp/merged-frontend.spec.json, one --include per listed spec.
  NG_BUILD_MAX_WORKERS=2. No screenshot capture or live/provider/browser account flow.
- Backend evidence tree 9f62e513 and final frontend evidence tree d0628789 differ
  only in settings-new/AGENTS.md; executable/dependency inputs are identical.
- Angular production build: final Node22 invocation passed, exit0, hash 3f8d0d42d80f6da3, Angular time285348ms. Details below.

Applied docs-sync-on-commit: the settings topic now explicitly preserves both
standalone imports and numbering styles. All other incoming topic/governance docs
retained. No unrelated governance rewrite, business-policy change or migration.
Build environment failure: first Angular production build on Node24.13.0 used
2 workers and default ~4288MiB heap; exited -1073741819 (0xC0000005 native access
violation) at 14:40:12+02 after ~232 seconds, with no compiler diagnostic.
This is not passing build evidence. Retry only that build with one worker and
NODE_OPTIONS=--max-old-space-size=6144; product/source/assertions unchanged.
No duplicate tests or installs. Final Node22 build passed as recorded below.
## Final production build and review

Second Node24 build (one worker, 6144MiB heap) also exited -1073741819 with no
compiler diagnostic, 14:41:07–14:44:59+02. Diagnosed installed Node24.13.0 as
outside Angular19.2's documented Node compatibility range. Selected temporary
Node22.24.0 through npm exec, without changing package manifests/lockfiles or the
machine runtime. Official reference: https://angular.dev/reference/versions.
This identifies a runtime compatibility concern, not a proven native crash cause.

Final frontend command (NG_BUILD_MAX_WORKERS=1, NODE_OPTIONS=--max-old-space-size=6144):
`npm exec --yes --package=node@22 -- node node_modules/@angular/cli/bin/ng.js build --configuration production --progress=false`.
PASS exit0, start14:46:49+02, build timestamp2026-12-10T12:51:48.680Z,
hash3f8d0d42d80f6da3, Angular285348ms. Session40617/PID11488; status and full
output saved separately. Existing initial bundle3.63MB versus2MB warning budget,
stylesheet/unused imports/CommonJS warnings retained; no thresholds weakened.
No executable change after the final95 frontend checks. Existing9 backend checks
and successful Nest build remain valid; source-tree differences were docs only.
This is focused integration evidence, not a full scripts/verify-release run,
container-build verification, personal acceptance or production readiness test.

Reviewed complete merge diff and checked absence of conflict markers. Billing
source trees match remote main and retain local history. Root topic docs retain
both sides. git diff --cached --check passed. Only settings component metadata
required manual conflict resolution. No SQL/env/dependency changes introduced.

Main port gate repeated before integration: frontend4200, backend3000,
API http://localhost:3000/, synchronizefalse, backend/.env PORT3000 and no process
PORT override. Original main487a43ce tracked files clean, journey-timings.local
preserved. Final GitHub branch check still b6302e70.

Backup prepared and environment hash-verified:
C:/Users/user/.codex/private-backups/TaxMyself-main-sync-dec10-20261210.
Verification logs/statuses/temporary configs were copied there and all 24 evidence
files were hash-verified before cleanup.

## Local delivery and cleanup

Committed merge231e081606c273ae118ac821ae5f5d0fef9910d8 with parents487a43ce
and b6302e70. Fast-forwarded primary main to that exact tested executable tree
after checking the original main/index were unchanged. Both original histories
are ancestors of main. Rechecked launch scripts:4200/3000/API localhost3000,
synchronizefalse. No second application verification for this exact-tree
fast-forward or this documentation-only follow-up.

Removed C:/Users/user/Keepintax/TaxMyself-main-sync-dec10 with git worktree remove
without force. Verified exact path, branch, clean tracked/staged/untracked status,
HEAD equal to main, no dependent server/process, ignored-file inventory and
private environment/evidence backups. Pre-removal contents measured3659458385
bytes (about3.41GiB). Feature branch and merge commit retained. Primary main's
pre-existing backend/journey-timings.local remains untouched and untracked.
Removed this task's temporary Git object import payload/helper from primary
.test-tmp after import; original Git objects and history remain intact.

No push, production access, deployment, schema/data mutation or deletion of
legacy subscription columns. GitHub main remains b6302e70; local main includes
it plus the previously local commits and this merge. A future main push requires
personal testing of current main and separate explicit approval.
