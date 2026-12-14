# Negative receipt prefill and issuance

- Status: `INTEGRATED_LOCAL` (not pushed)
- Task manager / implementer: Codex (single-agent task)
- Worktree: current checkout
- Branch: `main` (user requested direct work on main after implementation)
- Base commit: `f154c45a4d897f2bf274d085d72a48d0861abe1a`

## Acceptance criteria

- [x] Cancelling a receipt prefills its line amounts and original payment details with negative amounts.
- [x] A complete negative receipt with matching negative payments enables preview and issuance.
- [x] Incomplete or mismatched receipts remain blocked; ordinary positive document validation remains intact.
- [x] Source loading is scoped to the authenticated effective owner's business and exact document type/number. A failed read does not open an incomplete cancellation.

## Scope and verification

Frontend document/incomes behavior and an internal read endpoint only. No schema, journal, report, production data, external service contract or authorization-policy changes.
Verification selected before implementation: focused negative-receipt component/readiness/navigation tests, existing readiness assertions, and backend source-reader/controller tests. TypeScript diagnostics cover changed code; no HTML changes. No unrelated module/release suites.
The user explicitly approved moving this fix to main and requested future work directly on main. Push remains unrequested.

## Verification evidence

- Frontend: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.negative-receipt.spec.json --include=src/app/pages/doc-create/negative-receipt.spec.ts --progress=false`: **10 passed**, exit 0. Covers actual page initialization/payload readiness, manual negative payment entry, source navigation, HTTP identity and partial-row rejection. First sandboxed launch compiled but Chrome GPU subprocess startup was denied; the same focused command passed with elevated execution.
- Backend: `npm test -- --runInBand --runTestsByPath src/documents/documents-source-details.spec.ts`: **9 passed**, exit 0, with ts-jest diagnostics. The initial 8-test pass was repeated only after adding the missing-identity guard/assertion.
- Backend: `npm run build`: **passed**, exit 0.
- Frontend: `npm run build` (production default): **passed**, exit 0, hash `729edcc293328032`. Warnings: CSS/initial-bundle budgets, CommonJS dependencies and an unused SettingsNewPage import; no changes to those styles/imports/dependencies in this task. Builds are required here because the change introduces a frontend/backend read contract; they do not imply release verification.
- Nearest topic documents updated: documents, book-keeping and doc-create.
- No live document issuance, database connection, signing, email, deployment, Docker/cloud verification or full release suite was performed. Local synthetic fixtures only.
- Full change reviewed; `git diff --cached --check` passed. No application checks repeated for documentation-only updates.

## Local main integration — 2026-12-13

- Before integration, both refs were clean and main `f154c45a4` was an ancestor of the tested fix `e8df61779`.
- Verified canonical frontend/backend start scripts with `--print-config`, Angular development serve configuration/schema, backend `.env` PORT, current process environment and launch settings. No ignored worktree port override was present. Effective local frontend: **4200**; backend: **3000**; frontend API: **http://localhost:3000/**. VS Code's 9229 setting is the debugger port.
- Fast-forwarded local main to `e8df61779`. Reused the exact tested code's 19 focused passing tests and both passing builds; only this task record changed afterward. No push or deployment.
