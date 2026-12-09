# Document workspace preservation and explicit drafts

- Status: `READY_FOR_REVIEW`
- Worktree: `TaxMyself-document-drafts`
- Branch: `codex/document-drafts`
- Base commit: `c46490a71dca24ca07250b1ae9233047b72b4a41` (main and origin/main verified equal after fetch)

## Acceptance criteria

- Preserve the complete partial document workspace across navigation and refresh in the same tab, scoped by actor/effective owner.
- Explicit save creates/updates a durable draft and clears every selection and field only on success; failure retains work.
- No standalone Clear action; successful save/issuance keeps the existing automatic reset behavior.
- List/open/delete multiple server drafts with business authorization and version checks.
- Issuance consumes only the selected draft atomically and cannot issue it twice; failed issuance retains the draft.
- Public draft service/API supports future agent access; no changes to the agent itself.
- Preserve existing SHAAM/OAuth behavior and prevent pending-allocation duplicate issuance.

## Boundaries and verification

No main integration/push/deployment or live database changes. SQL is prepared for manual application.
Backend focused domain/controller/issuance tests + Nest build. Frontend workspace/request tests + Angular production build.
Backend changes owned by draft_backend worker; frontend/integration review owned by root.
Independent npm dependencies in this worktree. Existing local environment copied and verified ignored.

## Final verification (2026-11-25)

Risk tier: frontend state/service/component behavior + backend service/controller/domain.
Base: c46490a71dca24ca07250b1ae9233047b72b4a41. No main integration/push.

- Frontend `npm ci --no-audit --no-fund`: exit 0, independent 1492 packages. Host Node 24.13.0 triggered existing frontend engine requirement (^20.11.1) warning; tests and builds executed successfully on the actual host runtime.
- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-workspace.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false`: final exit 0, 41/41 tests. Includes real component route recreation, expanded fields/unfinished inputs, clear behavior, partial save, stale versions/identity/lifecycle and existing allocation/preview/create regressions.
- Frontend `npm run build -- --configuration production`: final exit 0, hash 81383021817ed4f6, 54953 ms. Warnings: style/initial bundle budgets, unused SettingsNewPage import and CommonJS dependencies; no warning thresholds changed. An earlier passing build preceded final lifecycle/editor guard changes; only the hash above is the final build evidence.
- Backend `npm ci --no-audit --no-fund`: exit 0, independent 1177 packages.
- Backend `npm run build`: exit 0. Backend executable source unchanged after build.
- Backend `npm test -- --runInBand --runTestsByPath src/documents/document-drafts.service.spec.ts src/documents/document-drafts.controller.spec.ts src/documents/documents.controller.scope.spec.ts --silent`: exit 0, 3 suites / 41 tests.
- Backend `npm test -- --runInBand --runTestsByPath src/documents/documents-explicit-draft-issuance.spec.ts --silent`: exit 0, 5/5 tests.
- Backend existing regression `npm test -- --runInBand --runTestsByPath src/documents/document-drafts.service.spec.ts src/documents/documents-draft-issuance.spec.ts src/documents/documents.controller.scope.spec.ts`: exit 0, 3 suites / 38 tests (overlaps the final targeted service batch; do not sum).
- `git diff --check`: passed; CRLF conversion warnings only.
- Root independently reviewed backend authorization, draft lock-before-counter, source consumption/rollback and frontend diff.
- Intermediate frontend runs failed due new test fixture setup (getter assignment / missing reset mock) and a fixture enum typo; corrected. Final tests pass. No baseline failures claimed.
- Repository-wide suites skipped: changes are covered by affected state/domain and direct issuance/request regression suites; no shared infrastructure changes.

## Delivery limitations

SQL prepared in docs/features/document-drafts.sql and appended to docs/redesign/cutover.sql, NOT executed against any DB. No application boot against external databases, live DB transaction tests, authenticated end-to-end UI verification, deployment or agent changes. Server list currently returns latest 200 active drafts per business. Tab-local work ends when tab is closed; explicit server drafts persist. Manual acceptance scenarios are in docs/features/document-drafts.md. Apply SQL to the intended development database before running this feature.

Feature worktree retained pending Elazar's explicit local main integration approval. Push requires his manual test of the integrated current main revision and separate explicit push approval.
## Authorized development schema application — 2026-11-25

Elazar explicitly requested applying the SQL. Verified the worktree environment targets keepintax-dev on the shared development host. Read-only preflight confirmed document_draft did not exist. Applied exactly docs/features/document-drafts.sql (SHA-256 1e90c21fda7d032c806dd766f6163c50cff6d569eb01bf44d98aa0408cab6b43), using mysql2 directly without booting Nest or synchronize. The runner was C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/apply-document-drafts.cjs: `node <runner>` for review and `node <runner> --apply` for execution; both final invocations exited 0. Verification confirmed 15 columns, types/nullability/defaults, full document-type enum, auto-increment primary key, business/owner/status/updatedAt index, InnoDB and utf8mb4. Only the new table was created; no application rows or existing schema were modified. Production untouched. This supersedes the earlier implementation-time note that SQL had not been applied to any DB. Live authenticated application/end-to-end tests remain unexecuted. No executable code changed; application builds/tests were reused from the feature commit.


## Draft footer presentation follow-up — 2026-11-25

Elazar selected design option 2 and explicitly limited the change to the existing document page's action buttons and bottom bar, in the existing codex/document-drafts worktree. Implementation base: 387d8117b78ca4bf3371deba23c886901c2a437b; worktree initially clean.

- Moved the existing Save as Draft, Saved Drafts and Clear actions into the fixed bottom bar. Issuance/preview/save form the left group; saved drafts/clear form the right group. Local pill styles, existing PrimeIcons and a quiet clear action match the selected option. Narrow screens wrap the groups.
- Existing create/preview labels, visibility, handlers, loading and disabled bindings remain unchanged. Existing conflict-only Save as Separate Draft remains conditional. Draft dialogs and all non-footer form markup are unchanged, verified by whitespace-normalized comparison against the implementation base. No TypeScript, shared components/styles, backend, schema, production, security, accounting or external-contract changes.
- Only footer clearance was adjusted to keep the last fields reachable, including the conflict state; duplicate old mobile clearance was removed. The page's other fields, headings and sections retain their original markup/styles.

Verification (local presentation tier):

- Frontend `npm run build -- --configuration production`: exit 0 on final executable tree. First run also passed (165 seconds); final run followed the footer-clearance correction and passed in 152 seconds (build hash 233aab80d77ef17c). Warning categories: size budgets (document page stylesheet 9.16 kB versus 6 kB warning / below 16 kB error, initial bundle 3.16 MB versus 2 MB warning), unused InboundEmailComponent and CommonJS dependencies. No warning thresholds changed; unrelated warning sources were not edited.
- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-workspace.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-draft-footer.cjs"`: exit 0, 41/41 tests. Ran on the same HTML/TypeScript as final; only footer-clearance SCSS changed afterward. Test logs include expected error-path console output and Chrome shutdown warning. An initial invocation using unsupported `--port=9893` stopped before tests; corrected with an untracked external Karma config using port 9893.
- `node "C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/verify-draft-footer.cjs"` and the same command with `--conflict`: exit 0 on final tree. Verified all action/disabled/loading bindings match the base, non-footer template is unchanged, and normal/conflict footer controls remain inside the viewport without overlaps or horizontal overflow at 1440, 820, 768, 390 and 320 px. Screenshots inspected for desktop/mobile. Visual check uses an isolated footer with actual local/global SCSS; existing shared PrimeNG button hosts are represented by equivalent native buttons. It is not a live authenticated full-page end-to-end check. Evidence is outside Git at `C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/output/draft-footer/`.
- `git diff --check` / final `git show --check`: passed. Backend and repository-wide suites skipped: no affected backend/shared logic. No new implementation-mirroring tests added.

No integration into main, push, deployment or worktree cleanup. Existing feature worktree retained for review and Elazar's separate integration approval.

## Saved drafts popup and application UI rule — 2026-11-25

Requested by Elazar: polish the Saved Drafts popup using application controls; record a permanent component-reuse rule; propose three mobile-footer alternatives without implementing any of them. Base: 9c22536b, codex/document-drafts, existing feature worktree initially clean.

- Popup uses app-input-select and app-p-button with existing application variants, a business filter/refresh row, readable draft type/customer/amount/date metadata and clear edit/delete actions. Includes loading, empty and error states. No shared component/style or backend changes.
- Small reactive-form adapter initializes the shared business selector on open and forwards business changes to existing business-scoped draft refresh. Added two focused tests for initialization and stale-response/business isolation.
- Root AGENTS.md now requires existing application controls, inspection/reuse of their variants and behavior, and page-local CSS limited to layout/spacing. Explicit user authorization covers this permanent rule.
- Footer HTML and the complete footer SCSS section (including mobile rules) are identical to the base after line-ending normalization. Mobile footer changes remain deferred pending Elazar's choice.

Verification:

- `npm run build -- --configuration production`: exit 0; hash c08bb2b3c5c5edd1; 85.886 seconds. Warning categories remain size budgets (document stylesheet now 10.14 kB, below 16 kB error threshold; initial bundle 3.16 MB), unused import and CommonJS dependencies. No thresholds changed.
- `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-workspace.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-draft-footer.cjs"`: exit 0, 43/43 tests. Expected error-path console output retained in the external log. No executable source changed after these tests/build.
- Temporary browser fixture compiled the exact saved-drafts template/local SCSS with real shared app components, the app's Aura theme and animations. `npm test -- --watch=false --ts-config=tsconfig.draft-popup-visual.spec.json --include=src/app/pages/doc-create/draft-popup.visual.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-popup-visual.cjs"`: final exit 0, 1/1 integration fixture test. `node "C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/capture-draft-popup.cjs"`: exit 0. Checked visible nonzero dialog geometry, shared controls, no horizontal overflow at 1100/390/320 px, empty/loading/error states, disabled loading controls, real dropdown selection, and edit/delete/refresh output wiring (native DOM click dispatch). This was an isolated popup fixture, not an authenticated full-page test.
- Earlier visual attempts were reviewed: detached/unhydrated fixture produced blank images; then missing theme provider produced unthemed controls. Both were corrected before final visual inspection. An intermediate themed fixture failed afterAll because the capture script removed the Jasmine reporter DOM; fixed by hiding it. Selector-overlay pointer interception in the NoopAnimations fixture led to using the app's animations and explicit DOM events for output wiring. Final themed fixture and capture pass; do not count failed/intermediate visual runs as passing application tests.
- Final screenshots, metrics, logs and a copy of the temporary fixture are outside Git at `C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/output/draft-popup/` and `output/draft-footer/popup-*.log`. Temporary spec/tsconfig removed from worktree after completion. `git diff --check` and local commit `git show --check` passed; LF/CRLF warnings only.
- Backend and broad repository suites skipped: popup/control adapter only. No schema, production, accounting, security or external-contract changes. Main integration/push/deployment not performed.

## Mobile-only draft action menu — 2026-11-25

Elazar requested a draft icon at the bottom right of the current mobile document page, opening the draft action menu. Base: 753cc7f6; codex/document-drafts; existing feature worktree initially clean.

- Reused app-menu-button (and its shared app-p-button trigger), with a file/edit icon and upward overlay positions. Normal menu: Save as Draft, Saved Drafts, Clear. Existing separate-save remains conditional on a draft conflict. Existing callbacks, save prerequisites and busy guards are reused.
- Mobile footer is one 50px row plus safe-area inset, with existing create/preview controls on the left and draft icon on the right. This matches the unmodified payment-summary component's existing 50px bottom offset. A <=360px layout-only gap/padding adjustment prevents clipping with a desktop scrollbar in narrow test viewports. Existing create/preview controls, text, size variants and action bindings are unchanged.
- Desktop retains its existing visible draft actions. All document form markup outside the footer, the saved-draft dialog, and shared controls/styles are unchanged. No backend/schema/production/security/accounting/external-contract changes.

Verification:

- `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-workspace.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-draft-footer.cjs"`: exit 0, 46/46 tests, including three new menu routing, prerequisites/busy-state and conflict-action cases. Same final HTML/TypeScript; only <=360px SCSS spacing changed afterward. Focused results reused rather than rerunning unaffected behavior checks.
- Final `npm run build -- --configuration production`: exit 0. Build metadata appended below. First build before the final narrow-gap adjustment also passed (hash 196c8a10b66ba60e, 46.533 seconds). Existing warning categories: stylesheet/initial size budgets, unused import and CommonJS dependencies; no thresholds changed.
- Temporary exact-footer/shared-components browser fixture with app Aura theme, icon font, animations and actual ItemsTotalSummaryComponent: `npm test -- --watch=false --ts-config=tsconfig.mobile-draft-visual.spec.json --include=src/app/pages/doc-create/mobile-draft-menu.visual.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-mobile-draft-visual.cjs"`: final exit 0, 1/1. `node "C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/capture-mobile-draft-menu.cjs"`: exit 0 on final executable tree. Verified 390/320/768px mobile footer, all controls fully within the footer bounds on a single row, icon at right, upward menu inside viewport, totals above closed footer, Escape closure, actual pointer clicks for save/list/clear with automatic closure, disabled save without document selection, busy trigger disabled, and desktop 1440px retaining five visible buttons/no menu. Desktop/mobile screenshots reviewed. This is an isolated integration fixture, not an authenticated full-page test.
- Earlier visual run was reviewed: the TestBed view lacked automatic change detection after clicks, so open=true did not attach the overlay; corrected in the temporary fixture. Icon font was also added to the fixture to match production. A real 320px clipping issue was found by image review and stricter bounds, fixed with local gap/padding only; affected visual cases and required final build rerun. Initial helper parse failure wrote nothing (clean diff verified). Automatic-review helper rerun rejections were resolved through read-only proof of a clean worktree / explicit duplicate-test guard and unchanged test hash; no permission safeguards bypassed. A helper hash path typo stopped before tests and was corrected.
- Final `git diff --check` and local `git show --check`: passed (LF/CRLF warnings only). Backend and broad suites skipped: local menu integration with no shared control changes. Temporary visual fixture/config removed after copying evidence outside Git to `C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/output/mobile-draft-menu/`; logs remain in adjacent `output/draft-footer/mobile-menu-*.log`.

No main integration, push, deployment, or worktree cleanup. Feature worktree retained.

Final production build: Build at: 2026-11-25T12:36:59.550Z - Hash: 332469fc3e2e89ff - Time: 44341ms

## Authorized local main integration — 2026-11-25

Elazar explicitly approved integrating the complete draft feature into local main and explicitly prohibited GitHub push. Local main before integration: 902d335afe2cb00f01571fac2c0aa96e0bc7b1e6. Feature tip before integration: eaa1cbeec5e207c63db71111e6b559e97b2c9c1b. Both checkouts were clean.

Combined current local main into codex/document-drafts, preserving all newer main commits. Resolved five files: additive backend/frontend topic documentation and cutover DDL retained both sections; SCSS retained draft and bank-decision styles with separate closing media blocks; TypeScript retained both imports and combined savingDraft/savingTransferDefaults in documentRequestBusy. Restoring a draft now explicitly resets transfer fields before applying its snapshot, so even an empty saved snapshot wins over current business bank defaults. Added two direct combined-feature regression cases for empty/nonempty snapshot precedence and both saving locks.

Tested executable integration revision: f397a0431032980e9d438571a78bd0d412032506. Local main was fast-forwarded to this exact commit after checks; no feature changes were pushed or deployed. Subsequent delivery commit changes this task documentation only; executable inputs remain the tested revision.

Required port preflight in primary checkout passed: `node frontend/scripts/start-local.js --print-config` returned frontend 4200, backend 3000, apiUrl http://localhost:3000/, source main defaults. `node backend/scripts/start-watch.js --print-config` returned backend 3000, source process/environment, synchronize false. Confirmed backend/.env PORT=3000, no current-process PORT override, no main ignored port override; normal Angular development serve config and API target preserved. Feature-local 4201/3001 overrides remain ignored in its own .local-ai-dev directory; they were not copied to main.

Integration checks on f397a043 (all exit 0):

- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=../.local-ai-dev/tsconfig.draft-integration.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --include=src/app/pages/doc-create/doc-create-transfer.spec.ts --include=src/app/components/create-doc-success-dialog/create-doc-success-dialog.component.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-draft-footer.cjs"`: 89/89 passed. Config is ignored and includes only these four specs plus declarations; includes explicit frontend @types roots because the config lives outside frontend. It covers drafts, request guards, bank defaults/snapshots, and existing success-dialog download behavior.
- Frontend `npm run build -- --configuration production`: passed, hash bb931140194c4220, 146.976 seconds. Warning categories: component/initial size budgets (document stylesheet 11.48 kB versus 6 kB warning, below 16 kB error), unused import, CommonJS dependencies. No thresholds changed.
- Backend `npm test -- --runInBand --runTestsByPath src/documents/document-drafts.service.spec.ts src/documents/document-drafts.controller.spec.ts src/documents/documents.controller.scope.spec.ts src/documents/documents-explicit-draft-issuance.spec.ts src/documents/documents-draft-issuance.spec.ts src/business/business-transfer-details.spec.ts --silent`: 6 suites, 55/55 tests passed; 142.647 seconds.
- Backend `npm run build`: passed. No backend boot, live database writes, schema application, PDF signing, mail, deployment or authenticated end-to-end main test performed as part of verification. Existing feature development processes remain active independently.
- Reviewed resolved diff, original draft persistence/ownership/version/issuance wiring, `git diff --check`, and `git show --check`. No conflict markers remain. Broad unrelated suites skipped; no passing checks rerun after documentation-only delivery changes.

Cleanup audit: feature worktree is exactly C:/Users/user/Keepintax/TaxMyself-document-drafts, branch codex/document-drafts, HEAD f397a0431032980e9d438571a78bd0d412032506; tracked/staged/untracked-important status clean and commits reachable from local main. Retained rather than removed because its frontend development server is actively listening on 4201 (PID 4304). The backend listened on 3001 during preflight but was not listening at the final cleanup audit. Removing the worktree would disrupt the active frontend and potentially the user's current tab-local work. Primary main checkout and feature branch preserved; ignored backend/.env and local config remain intact in place. No deletion, backup-for-removal or storage recovery performed. Cleanup can proceed once no active task/server needs that worktree.

GitHub push remains prohibited until Elazar personally tests the current local main revision and separately explicitly approves push. No inference from the earlier feature test or merge authorization.

## Draft actions and all-business desktop visibility — 2026-11-26

Elazar requested removing the standalone Clear action completely and moving Saved Drafts to the desktop page header's upper left, visible only if the user has saved drafts across any available business. Continued in the existing codex/document-drafts worktree; fast-forwarded the branch from f397a043 to current local main cbaad237 (documentation-only difference) before editing. Main itself was not modified by this follow-up.

- Removed the desktop Clear button, mobile Clear menu action, unused handler and styles. Existing automatic reset after successful save/issuance remains intact. Mobile keeps the existing compact trigger and Save/Saved Drafts actions; its Saved Drafts item remains accessible even when empty, since the conditional visibility request concerns desktop.
- Desktop Saved Drafts now uses app-p-button in the upper-left page header and is removed from the footer. Header/avatar/title and other document fields retain their existing controls. When the selected business has no drafts, opening the list defaults to an available business with a confirmed saved draft.
- Checks every distinct available business through the existing authorized per-business list route, with at most four concurrent requests. Results arrive incrementally; no new backend API, schema, dependency or shared UI component changes. Scope includes actor/effective-owner identity and all business numbers, independent of editor selection. Scope changes cancel stale checks and hide previous identity results. Ordinary change detection does not repeat scans for an unchanged scope; save/delete/issuance refresh availability. Popup refresh updates its business's presence, including the last deletion. Failed requests do not invent presence or clear a previously confirmed same-context result. Destroying the page cancels the scan.

Verification on the final worktree based on cbaad237 (no executable source changed after passing checks):

- `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-workspace.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-draft-footer.cjs"`: exit 0, 56/56 tests. Covers another business with drafts, all-empty businesses, delayed business loading, business removal, no per-change-detection network repeat, owner switch/late responses, partial network failure, last deletion, mutation refresh, concurrency limit and destruction, alongside existing workspace/request regressions. The obsolete Clear-only test was removed because the user explicitly removed that action; document reset coverage remains.
- `npm run build -- --configuration production`: exit 0. Exact build metadata appended below. Existing warning categories: stylesheet/initial-bundle budgets, CommonJS dependencies, unused import. No budget thresholds were changed. Backend and broad unrelated suites skipped: no backend/shared infrastructure changes.
- Temporary exact-header/footer fixture used actual app-p-button, app-menu-button, AccountImageComponent and the actual availability/menu/open-list methods, with stubbed business API data, the app's Aura theme, animations and icon font. `npm test -- --watch=false --ts-config=tsconfig.saved-drafts-header-visual.spec.json --include=src/app/pages/doc-create/saved-drafts-header.visual.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-mobile-draft-visual.cjs"`: final exit 0, 1/1. `node "C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/capture-saved-drafts-header.cjs"`: exit 0. Verified upper-left placement at 1440/820px, hidden with no drafts, visible for drafts in the unselected business, click opens that business, no footer Saved Drafts/Clear on desktop, no Clear in mobile menu at 390/320px, and unchanged 50px mobile footer without clipped controls. Screenshots inspected. This is an isolated browser integration check, not an authenticated full-page/live-server test.
- Initial diagnostic runs were reviewed: prototype-only request/popup mocks lacked newly used services/business lists; one selected-business fixture omitted its supposedly selected business. Completed those fixtures without weakening assertions. The temporary visual service mock needed an explicit Observable return type and spy casts; compile-blocked visual runs are not counted as passing. Production logic was not changed to accommodate those mocks. Final behavior and visual runs pass.
- Final `git diff --check` and local `git show --check` pass. Temporary visual spec/config removed after copying evidence outside the feature worktree to `C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/output/draft-visibility-20261126/` (fixture, metrics, screenshots and logs).

This follow-up remains on the feature branch for review. No local main integration, GitHub push, deployment, database access or worktree cleanup performed. No authorization to push the updated main is inferred from earlier push requests or tests of an older revision.

Final production build metadata: Build at: 2026-11-26T10:32:51.306Z - Hash: 28d92c5387c73991 - Time: 37787ms

## Updated-main verification and approval boundary — 2026-11-26

User requested pushing to main. Current main had advanced to 5216cccf7ee12245dc2ee7e3ccb5253bf614b4f6 with email-intake/retry and uniform-file changes. Combined that main into the existing draft branch without conflicts; verified candidate 91297af883649866d31dd5cfc080e388eeb07498. Delta against main remains only the eight reviewed draft frontend/documentation files; no backend or dependency changes introduced by this follow-up.

- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-workspace.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-draft-footer.cjs"`: exit 0, 56/56 tests.
- Frontend `npm run build -- --configuration production`: exit 0; metadata below. Existing warning categories remain. Logs: output/draft-visibility-20261126/main-integration-tests.log and main-integration-build.log in the chat workspace.
- Prior isolated visual evidence reused because the changed header/footer/shared style inputs remain unchanged. Backend and unrelated email/uniform-file suites not rerun: backend is identical to current main, and the draft delta does not alter those contracts.
- Main port preflight passed: frontend 4200/backend 3000/API http://localhost:3000/, backend synchronize false. Feature processes and backend listener 3001 remain active; retain the worktree rather than disrupting them.
- Automatic approval review rejected the local-main fast-forward: the push request did not explicitly satisfy the separate local integration gate. No workaround/retry, local-main mutation or remote push performed. Main remains at 5216cccf. Await explicit local integration approval, then personal verification of the resulting current main plus explicit main-push approval.
- This delivery-note commit changes documentation only; executable source remains the tested 91297af8 candidate.
Build at: 2026-11-26T14:58:39.312Z - Hash: 64dbd7049d991b43 - Time: 95294ms

## Explicitly approved local update integration — 2026-11-26

Elazar explicitly approved merging the draft update into local main. Verified both worktrees clean, primary checkout on main 5216cccf, and feature tip 153fd176. Required local ports/API preflight passed again (4200/3000/http://localhost:3000/, synchronize false). Verified frontend/backend/AGENTS/cutover executable inputs are identical to tested integration candidate 91297af883649866d31dd5cfc080e388eeb07498; only task documentation changed afterward. Reused the passing 56/56 frontend tests, production build and unchanged visual evidence rather than rerunning unchanged checks.

Executed `git merge --ff-only 153fd176` in the primary main checkout: exit 0. Main now contains the updated header visibility/all-business check and removed Clear action while preserving newer email/uniform-file main commits. This delivery commit changes task documentation only. `git show --check`, clean status and tested-source equality verified. No remote push/deployment performed; main-push approval still requires Elazar's personal verification of this current code and explicit push authorization.

Cleanup audit: retained C:/Users/user/Keepintax/TaxMyself-document-drafts, branch codex/document-drafts, integrated tip 153fd176, clean Git status. Its backend development server is actively listening on 3001 (PID 5596) with feature-local Node/watch processes still active. Removal would disrupt those processes. No files/environments/branches deleted, no backup-for-removal or storage reclamation performed; primary main checkout preserved.

## Remove the desktop fixed action banner — 2026-11-29

Elazar reported that the desktop screenshot still showed the full-width fixed footer, and clarified the intended behavior: retain the original document actions and add Save as Draft, without that desktop banner. Continued in the existing codex/document-drafts worktree, clean at start; fast-forwarded it to verified current local main a3281a53 before editing. Frontend dependency manifests were unchanged, so existing independent worktree dependencies were reused.

- Cause: fixed positioning, border/shadow and 150px reserved page padding still applied to desktop as well as mobile. Moved the fixed-bar decoration/positioning into the <=768px mobile rule only; desktop actions now occupy normal flow at the end of the form with original bottom spacing, no fixed banner/border/shadow/reserved clearance.
- Preserved create/preview labels, controls and bindings. Desktop Save and conflict-only separate-save now use existing app-p-button variants instead of native buttons/duplicated styles; the existing handlers and disabled predicates remain unchanged. Header Saved Drafts/all-business detection and mobile action menu are unchanged. No TypeScript, business logic, API, shared component/style, dependency, backend, schema or production changes.
- Added an explicit desktop-normal-flow/mobile-only-fixed-bar invariant to the feature and nearest topic docs to prevent recurrence.

Verification on final worktree based on a3281a53 (no executable inputs changed after these checks):

- `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-workspace.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-draft-footer.cjs"`: exit 0, 60/60 tests (includes the current main's newer document preload regressions). No new implementation-mirroring unit tests added.
- `npm run build -- --configuration production`: exit 0, build hash bd94e69ef5610ea7, 93.407 seconds. Existing warning categories include size budgets, CommonJS dependencies and unused import; thresholds unchanged. Backend and unrelated suites skipped for this page-local presentation/binding change.
- Temporary long-form fixture used exact current header/footer/local SCSS and real application buttons/menu/avatar with app theme and icon font. `npm test -- --watch=false --ts-config=tsconfig.desktop-document-flow-visual.spec.json --include=src/app/pages/doc-create/desktop-document-flow.visual.spec.ts --progress=false --karma-config="C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/karma-mobile-draft-visual.cjs"`: exit 0, 1/1. `node "C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/capture-desktop-document-flow.cjs"`: exit 0. At 1902/1280/820px verified static positioning, no desktop shadow/top border/reserved padding, actions below the form (outside initial viewport), reachable on scrolling, and shared Save/separate-save actual pointer output clicks. At 390/320px verified the same 50px mobile fixed footer, stable position while scrolling, no clipped controls, unchanged two-action draft menu and Escape closure. Screenshots inspected. This is an isolated scroll-host check, not an authenticated full-page browser test.
- Initial visual attempt was reviewed: fixture did not have Ionic's viewport-height scroll host, so its body-fixed test surface could not scroll to the normal-flow footer. Confirmed the actual scroll-container metrics, corrected only the temporary wrapper to simulate that viewport host, and repeated the visual check successfully. No production code was changed to accommodate that fixture.
- `git diff --check` / final local `git show --check` passed. Visual fixture/config copied to chat evidence then removed from worktree; no generated output, secrets or dependency files committed. Evidence/logs: C:/Users/user/Documents/ChatGPT/Keepintax - הפקת מסמך/output/desktop-banner-20261129/.

Change remains on codex/document-drafts for review. No local main integration, remote push, deployment, database access or worktree cleanup performed in this follow-up.


## Move desktop draft save into header — 2026-11-29

Continued codex/document-drafts in its recreated worktree, fast-forwarded from the
completed previous feature to clean local main cf0a08f7. Copied ignored local
environment files from main without overwriting existing files or exposing values.
Desktop Save as Draft and its existing conflict-only separate-save action now
share a wrapping header group with Saved Drafts. Existing handlers, shared button
variants and disabled/loading conditions are unchanged. Saving is independent of
hasSavedDrafts(); only Saved Drafts remains conditional on all-business presence.
Create/preview remain in normal flow at the form end. Mobile template/menu/CSS
are unchanged. Updated page/feature placement invariants. No backend, API,
dependency manifest, main integration or push changes.

Verification: independent frontend npm ci --no-audit --no-fund exited 0 (1492 packages). npm run build -- --configuration production exited 0; existing CommonJS/size-budget warning categories remain. Log: chat workspace/draft-header-build.log. node chat-workspace/verify-draft-header.cjs exited 0: one desktop save action in header independent of saved-draft visibility, unchanged remaining footer bindings and unchanged mobile styles. git diff --check passed. No new unit tests for this reversible placement-only change; prior behavior tests were not rerun. No authenticated browser/visual verification claimed. main remains unchanged at cf0a08f7; this update requires separate integration approval.


## Restore desktop save to bottom — 2026-11-29

Continued existing codex/document-drafts from clean main f3eca62f in its recreated
worktree. Copied ignored environment files from main. Moved the existing shared
Save/separate-save controls back beside create/preview, preserving all bindings.
Saved Drafts remains conditional in the header. Desktop-only flex column fills
the page, with flexible content and bottom actions so empty forms do not pull
actions upward; long forms retain normal flow. No desktop fixed banner. Mobile
markup/menu/styles unchanged. Updated placement docs. No main integration/push.

Verification: npm ci --no-audit --no-fund exited 0 (1492 packages, independent frontend dependencies). git diff 1d6ad9fa --exit-code -- frontend/src/app/pages/doc-create/doc-create.page.html exited 0: template exactly matches the previously checked bottom-action version, retaining all predicates/handlers and mobile markup. node chat-workspace/check-draft-bottom-layout.cjs exited 0 in Edge: isolated compiled page-CSS checks at 1902/820/390px with empty and 1400px content; desktop empty actions bottom at viewport edge, long-form actions follow content, mobile remains fixed; screenshot inspected. This fixture uses placeholder controls and is not an authenticated full-page test. Initial Chrome launch closed before opening a page; switching the tool browser to Edge passed without production changes. Evidence: chat-workspace/output/draft-bottom-20261129. No new unit tests for placement-only changes and no backend tests; business logic unchanged.

Final production build: npm run build -- --configuration production exited 0; existing CommonJS/size-budget warnings remain. Log: chat-workspace/draft-bottom-build.log. git diff --check passed. Branch only; no local main integration or remote push.
