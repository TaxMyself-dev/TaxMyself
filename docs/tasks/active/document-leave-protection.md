# Document leave protection

- Status: `COMPLETE_LOCAL` (on main; not pushed)
- Branch: `main`, direct work explicitly requested by the user; single agent.
- Base: `20d1506e7`

## Acceptance and scope

- In-app navigation from an edited document offers save draft or discard; dismissing stays.
- Await successful draft persistence before leaving; errors/conflicts retain content.
- Include partial fields, lines/payments and source metadata; clean new pages and unchanged saved drafts leave freely.
- Browser reload/tab close uses the native unsaved-changes warning, without claiming asynchronous saving on close.
- Preserve explicit-only restoration and the exact SHAAM return snapshot.
- No backend, schema, existing document data, push or deployment changes.

## Verification selected before implementation

Focused document workspace/entry and negative-receipt tests, new leave-guard tests, and SHAAM callback consumer tests with TypeScript diagnostics. Search/update existing constructor and save/OAuth fixtures. One frontend production build covers the new guard registration in the lazy route. No backend or unrelated suites. Update doc-create topic documentation before local commit.

## Verification

- Focused four-file run: 71 passing; one new OAuth test required a valid payload fixture. Synthetic window-wide beforeunload dispatch was also replaced with a handler/listener-lifecycle test because Karma treats that event as an actual reload.
- After fixture correction, the workspace file passed 56/56. After review added payment-method change detection, the final workspace file passed 56/56 again (exit 0). The unchanged guard, negative-receipt and SHAAM callback suites contribute 16 passing checks from the four-file run; no unrelated suites were run.
- Final workspace command: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-entry.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --progress=false`. The four-file run additionally included `document-leave.guard.spec.ts`, `negative-receipt.spec.ts` and `../shaam-callback/shaam-callback.page.spec.ts` at their full src paths. TypeScript diagnostics enabled. Chrome required elevation due to the previously observed sandbox startup limitation.
- Coverage: clean/expanded forms, partial inputs and payment method, parent links, duplicate navigation, save success and server/conflict failure, missing save prerequisites, unchanged/edited saved drafts, native unload listener cleanup, exact SHAAM bypass and restoration on connection failure.
- No live document issuance, tax-authority login or production data changes. Native beforeunload is browser-controlled and cannot provide custom Save/Discard buttons or guaranteed saving on tab close.
- `npm run build -- --configuration production`: passed, exit 0, including lazy-route integration, Angular templates and service-worker generation. Existing bundle/style budgets and CommonJS dependency warnings remain. An earlier in-progress build was stopped before the final payment-method change; only the final successful build is claimed.
- Reviewed the implementation and test diff; updated the doc-create topic AGENTS.md. No full release, Docker/cloud or live OAuth verification is claimed.
