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
