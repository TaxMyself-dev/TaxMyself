# Business bank defaults

- Status: VERIFIED_AWAITING_MAIN_APPROVAL
- Worktree: C:/Users/user/Keepintax/TaxMyself-business-bank-defaults
- Branch: codex/business-bank-defaults
- Base commit: c46490a7
- Owner: current task; no delegation.

## Acceptance criteria
- Business-owned defaults automatically populate supported new document forms.
- First-time/changed bank details ask permanent vs document-only vs return to edit before issuance.
- Show saved/current values and highlight changes; mobile layout is one column.
- No prompt for unchanged/empty initial details or previews; drafts retain their own snapshot.
- Settings My Businesses exposes payment details using the existing business editor.
- Preserve existing authorization and immutable issued-document snapshots.
- Schema and SQL preparation explicitly approved by Elazar in chat 2026-11-25.
- No DB application, production access, main integration or push authorized.

## Verification
Backend focused tests: 38 passed / 4 suites, Nest build passed.
Frontend focused tests: 65 initial + 6 affected-suite follow-up (68 unique cases); production build passed (hash 2969da705b47ee26).
Actual Angular/PrimeNG visual fixtures checked desktop/mobile/short viewport:
no horizontal overflow; actions reachable by scrolling. No full authenticated E2E.
Exact commands, warnings, skips and impacts: ../../features/business-bank-defaults.md.
No main integration, push, database application or production access performed.
Feature commit recorded in Git history; task file intentionally does not self-embed its hash.

## Authorized DEV SQL follow-up
2026-11-25: Elazar explicitly requested SQL execution. Applied docs/features/business-bank-defaults.sql to keepintax-dev only. Verified business.transferDetails is nullable JSON; command exit 0. Main integration and push remain unapproved.

## Bank selector and preview repair
Bank selection uses the existing application select/list in both screens. 43 focused frontend tests and production build passed. DEV documents.transfer_details was absent and added after explicit approval. Configured loopback PDF renderer on 8082 was stopped; started it and verified HTTP 200 + synthetic PDF through the backend client. See ../../features/business-bank-defaults.md for exact commands, results and limits. Main/push remain unapproved.

## Download loading and bank label
Added independent original/copy loading spinners, duplicate-call guards and
retryable failure state in the existing success dialog. Removed the saved-value
bank-label suffix without changing stored values. 41 focused frontend tests and
production build passed; exact commands and scope in the feature document.
No main integration or push performed.
