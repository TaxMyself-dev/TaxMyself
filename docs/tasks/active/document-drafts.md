# Document workspace preservation and explicit drafts

- Status: `READY_FOR_REVIEW`
- Worktree: `TaxMyself-document-drafts`
- Branch: `codex/document-drafts`
- Base commit: `c46490a71dca24ca07250b1ae9233047b72b4a41` (main and origin/main verified equal after fetch)

## Acceptance criteria

- Preserve the complete partial document workspace across navigation and refresh in the same tab, scoped by actor/effective owner.
- Explicit save creates/updates a durable draft and clears every selection and field only on success; failure retains work.
- A confirmed Clear action resets all fields and choices without deleting server drafts.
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
