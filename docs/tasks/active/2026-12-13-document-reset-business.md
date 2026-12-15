# Restore the sole business after document reset

- Status: `LOCALLY_VERIFIED`
- Task manager / implementer: Codex (no delegation)
- Worktree: existing taxmyself-dev checkout
- Branch: `main`, direct edit explicitly requested by Elazar
- Base commit: `728d445e4164e49ec13b9154d0613fad6e5787c7`

## Acceptance criteria

- After document reset, select the current sole business and hide its selector.
- Continue clearing document content, draft identity, and unsaved-change state.
- Preserve explicit business selection after reset with multiple or no businesses.

## Scope and verification

- Component behavior: shared document-reset path and its workspace tests.
- Run only document-workspace.spec.ts with an isolated TypeScript configuration;
  its Angular test compilation covers the changed TypeScript graph. No template,
  public component contract, or routing changes; no broader suite/build required.
- No schema, production, security, accounting, or external API changes.
- No merge or push requested. Direct local main change overrides isolated-worktree
  workflow for this task.
- Local configuration: frontend start-local --print-config reports 4200/3000,
  API http://localhost:3000/, main defaults (no ignored port override). Angular
  serve uses development; environment.ts has that API URL. Backend start-watch
  --print-config reports 3000; backend .env PORT=3000 and no PORT override in the
  current process environment. Existing process command-line inspection through
  Get-CimInstance was unavailable (access denied); no integration was performed.

## Results

- Implemented sole-business selection at the end of reset, before workspace
  capture and clean-state marking. Other business-count cases retain behavior.
- `npm test -- --watch=false --browsers=ChromeHeadless
  --ts-config=tsconfig.document-reset.spec.json
  --include=src/app/pages/doc-create/document-workspace.spec.ts --progress=false`
  in frontend: exit 0, 59/59 passed, including three new business-count regression
  cases. TypeScript diagnostics enabled; no template changes.
- Initial sandbox invocation compiled but ChromeHeadless could not start
  (access-denied/GPU subprocess failure); zero tests ran. Retried outside the
  sandbox successfully. The first attempt used identical narrow config contents
  temporarily in tsconfig.document-workspace.spec.json; its original contents
  were restored and the dedicated document-reset config is retained.
- Reviewed source/test/documentation diff and git diff --check. No broader
  suites or release build required for this component behavior change.
- Documentation: doc-create/AGENTS.md and this task record.
- Local main commit contains these changes; no push or deployment performed.
- Live production UI/issuance was not exercised; verification is local only.
