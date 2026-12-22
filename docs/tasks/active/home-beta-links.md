# Home beta — payments, evidence and classification

- Status: VERIFIED
- Manager and implementer: Home beta chat
- Worktree: .test-tmp/home-beta-links
- Branch: codex/home-beta-links
- Base commit: f8946707f9b2972d90f2d6c3c3b11f627d69bee6 (origin/main and eharel-branch-1)
- Scope: opted-in dashboard, its server endpoints and narrowly scoped rule processing.
- Acceptance: documents with and without payments, archive statuses and optional rejection reason, external ZIP without confirmation, preview before manual linking, separate invoice/receipt pair counted once, document-only estimates. Shared inline classification from row and breakdown, business/private choices, one-off percentages and prior/future merchant rules for the same name, business and account/card protecting frozen and manual entries. Category rules only in breakdown.
- Constraints: no report posting or approval changes, no live data, push or deployment. Respect catalog D1–15 and project scope guards. Schema requires explicit permission.
- Verification selected: focused home beta server and component tests, affected rule and overview consumers, both builds for changed cross-package contract. Synthetic data only.

## Beta decisions and handoff

- No schema migration. The proposed "no further document needed" disposition was explicitly deferred. A paper declaration does not clear the task. Keep entry to reports, posting and accountant permissions unchanged.
- The two views derive from existing representation. The represented owner sees document approval status and optional rejection details without a new task. The external owner can download eligible files without marking delivery. The legacy confirmation route is unused here.
- Business coverage is transaction based. Recognition estimates are document based. Draft invoice contributes VAT only, receipt contributes income tax only, combined or reciprocal pair contributes once to both. Approved snapshots are read as posted. Figures are estimates, not journal entries.
- Manual suggestions use the visible period, equal full amount and currency. Review the preview and supplier before linking. Same-amount candidates are not proof of identity. Partial payments, many payments per document, different periods, unmatched duplicates and missing conversion data need subsequent review. In particular, separately imported, unpaired documents remain independent until explicitly linked.
- The recurring classification covers eligible earlier cache rows and future transactions under the same merchant name, bill and business. Individual rates stay on the selected item. Historical rows outside the active transaction cache are not backfilled. No preview count for the historical change. Classification rules for a subcategory are edited only from the calculation.
- Server commit a21373f4a. Jest in-band paths home-beta.spec.ts and agent-classification-transaction.spec.ts passed 37/37. After pair checks, home-beta.spec.ts and home-beta.actions.spec.ts passed 25/25 (41 distinct server tests). Nest build passed.
- Frontend ChromeHeadless with tsconfig.home-beta.spec.json and explicit includes. 11 my-account-profile-refresh specs passed in the combined run. Following a template fix and an assertion for cancellation of the stale 409 refresh, home-beta.component.spec.ts passed 19/19. Shared reactive-control disabled warnings were non-blocking.
- Remaining acceptance on a synthetic dev business: use both accountant modes, verify authenticated file previews, ZIP file contents and linking with actual storage, persistence under a concurrent refresh, classification of past/future rows and non-impact on an approved expense. No real account, external banking, production, SQL deployment, cloud or release verification.
- Angular build (npm run build -- --progress=false) passed. Size warnings include home-beta 8.63 kB versus 6 kB warning and 16 kB error, overall initial bundle 3.93 MB versus 2 MB warning and 5 MB error. Also unused settings import and CommonJS warnings. Node 22.23.5 / npm 10.9.9 (frontend declares Node 20). Very low disk space during verification. Reinstall dependencies independently with npm ci per package before running this isolated checkout. No shared dependency directories.
- Integration and rollout pending review. The beta uses the existing home access gate, including eligible AI owners. No change to main, remote or local development ports.

## Follow-up on eharel-branch-1

- Requested directly in the feature checkout, base b741a5a37. Hide attachment actions for a private draft, retain category where valid, clarify scope and use a single Save label.
- Verify with focused home component tests, home classification and affected rule/refresh consumers plus compilation of changed contracts. No release, client data or main integration.

- User explicitly approved storing privateOverride on classified_transactions in DEV. Added the idempotent block to docs/redesign/cutover.sql, applied the single column only on the verified development database, and verified non-null/default false and six import field names. Production untouched. Apply the column separately under release approval before any deployment. No migration of previous rules.
- For multiple businesses use the source by default and reload the destination catalog/rates on change. A business change moves the selected pending payment, attached invoice/receipt and its Drive file(s) and import ownership. Preserve other historical payments with documents. Only eligible open history for the same source business, name and bill moves when creating a rule. Keep one-time and posted decisions. Future matching uses the rule's destination.
- Drive is external to the database transaction. Restore attempted moves on failure and reject shared files, duplicates or unexpected folders. A process crash or failed compensation may need manual reconciliation. Actual storage transfer and live open banking remain untested. Exercise a synthetic pair, file parents, both business archives, and a recurring import in DEV before rollout.
- Local follow-up checks on this branch: 21/21 home-beta.component Chrome specs, 31/31 Jest in home-beta.actions, home-beta.move, effective-classification, pending-classification and rule-business-scope. Fixed controller fixture for new Drive dependency, both selected home-beta access specs passed (20 intentionally skipped). Nest and Angular builds passed for changed contracts. Nonblocking bundle/style, CommonJS, unused import and reactive form warnings. No main integration, push or deployment.


## Integration verification — 2026-12-22

- Elazar authorized delivery to main. Reviewed a21373f4a, b741a5a37 and 59c126530. Local integration advanced from origin/main f8946707f through each commit, matching the tested feature tree exactly. No code conflict. Reused recorded Angular and Nest builds and focused tests. Git whitespace checks passed.
- Main startup scripts verified frontend 4200, backend 3000 and http://localhost:3000/. The local backend PORT is 3000. No port override in process, user or machine environment or ignored local launch settings. No deployment or production schema change.
