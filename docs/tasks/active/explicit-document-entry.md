# Explicit document content loading

- Status: `COMPLETE_LOCAL` (on main; not pushed)
- Branch: `main`, direct work as explicitly requested by the user.
- Base commit: `084873034832d903c2292602ac608f018bde2524`
- Implementer: Codex, single agent.

## Acceptance criteria

- [x] Normal document entry, refresh and browser history never load prior document content without an explicit user choice.
- [x] Source-document actions load only for the current explicit navigation, never by replaying history state.
- [x] Saved drafts remain available through explicit selection; draft URLs ask before loading, including on a blank page.
- [x] SHAAM recovery restores the exact editor that left for authorization, including uncommitted fields, transfer details and saved draft version. A separate actor/owner-scoped snapshot cannot be replaced by ordinary work in the editor. Legacy recovery queries only its selected business/type, without guessing another draft.
- [x] Preserve negative receipt prefill and explicit saved-draft content/parent metadata.

## Scope and verification selected before implementation

Frontend state/navigation behavior only; no template, schema, backend, accounting, production or external API changes. Focused checks: document workspace/entry specs, negative-receipt direct consumer and SHAAM callback navigation specs with TypeScript diagnostics. These cover the changed graph; no unrelated allocation/request suite or full production build is required. Update impacted fixtures and nearest topic documentation. Commit directly on main; no push or deployment requested.

## Verification and review

- `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-entry.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/negative-receipt.spec.ts --include=src/app/pages/shaam-callback/shaam-callback.page.spec.ts --progress=false`: **61 passed**, exit 0. TypeScript diagnostics enabled; exact three-file selector avoids the broader request/allocation spec config. Chrome ran elevated because the same session previously demonstrated sandbox GPU startup denial.
- Coverage includes stale browser history, ordinary entry with OAuth session markers, URL draft confirmation before read, explicit negative receipt prefill, exact SHAAM continuation after intervening unrelated editor work, stale business/type refusal and no fallback to another draft on absence/error.
- Reviewed the diff and `git diff --check`. Updated the nearest doc-create, bookkeeping and SHAAM callback topic docs plus draft feature documentation. Updated the transfer-details constructor fixture for Router navigation context; its behavior is unchanged.
- No full production builds: focused Angular tests compile the changed TypeScript graph, with no template, dependency, route registration or cross-package contract changes. No release/live OAuth/signing/email/database verification was performed. No changes to existing issued documents or data.
