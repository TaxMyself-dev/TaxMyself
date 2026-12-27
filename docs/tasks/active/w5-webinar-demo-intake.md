# w5-webinar-demo-intake - Webinar demo user

- Status: IN_PROGRESS — webinar transaction realism review. Consent issue still awaiting reproduction details.
- Manager: primary integration manager
- Allocation: RESERVED W5 (webinar-dev), eharel-branch-4
- Owner: 01a2b68e-aee3-7640-a516-ce3b7e37f8ef
- Base: 753f256f38c0e94fcc8f7958c6159c87082f0778 (origin/main)
- Ports: none allocated

Elazar released the prior webinar hold. Acceptance requires a clean fast-forward from 1ff1fd3aa to the fetched main, a dedicated KeepInTax chat and no implementation before Elazar supplies the brief directly. W5 verified clean at 0/0. Retain ignored files. Initial intake completed before the direct brief.

## Direct brief — Tamar Cohen demo banking consent

Reproduce the first Connect now click during onboarding with synthetic demo data. The consent prompt currently appears only after navigating back. If reproduced, fix the immediate cause in the affected Angular flow only. If not reproduced, report evidence before changing behavior.

- First click shows required consent before provider navigation. Cancel stays on the current step. Accept opens the simulated provider once. Returning must not trigger a stale or duplicate prompt. Preserve existing consent rules and real banking behavior.
- Focused Angular ChromeHeadless tests for first click, consent, simulated navigation and return. Verify test port availability, use existing UI controls and no new Ionic. Record repro, results, ports and remaining risks in the handoff.
- No live banking, production, schema changes, integration, push or deployment. Local worker commits only. Manager owns shared documentation and review.

## W5 handoff — no application changes

Worker reports Angular ChromeHeadless synthetic Tamar flow 2/2 at two widths and 3/3 related consent, selection and return checks. One temporary timing check was corrected to wait for transition completion. Port 9955 closed. Ignored local fixtures only. Verified clean worker at 753f256f3. Consent visibility is independent of the step, which could explain persistence on back, not the original delay. No real browser session with this account was tested. Hold W5 pending affected browser, environment and exact click/return sequence. No integration.

### Screenshot follow-up

W5 reports one additional AOT ChromeHeadless first-click and footer test passed after including shared.module.ts in the temporary test config. No app change. Manager confirmed agent-setup identical between W5 and main f0da675d0. setup.component.html:515 selects the next-step label only outside step 1, where the footer instead starts classification or offers available transactions. The reported screenshot is inconsistent with a fully refreshed banking step. Interrupted rendering remains a hypothesis. Capture the first redacted browser error, environment and transition sequence before deciding on a fix.

## W5 scope extension — webinar results

Same worker, branch and base. No conflicting edits or unique commits in the affected demo and onboarding modules across the pool. Remote main f0da675d0 matches local main and has no changes to these modules since the W5 base.

- Elazar approved the agent-setup results label for all users. When the group contains only הנהלת חשבונות, display הנהלת חשבונות even for multiple rows. Mixed groups retain הנהלת חשבונות וראיית חשבון. Preserve other groups, grouping keys, counts, totals and category identities. Verify both the single-category and mixed group cases in focused tests. Merchant name edits remain restricted to webinar.json and matching demo mappings and tests.
- Replace generic demo merchant names with plausible synthetic names in onboarding scenarios. Keep recurring names and linked examples consistent. Preserve all amounts, dates, classifications, matches and expected outcomes. No database edits, catalog changes, live providers or production.
- Focus tests on changed fixtures and affected rendering. Return results, limitations and local commit. No integration or push. Consent investigation remains separate and unresolved.

## Tamar demo — separate read-only investigation

Owner reports 16/18 covered, two missing documents totaling ILS 699.90 versus zero potential on the home dashboard. No current parallel changes found in home-beta, onboarding and demo scope. Keep label and merchant work in a separate commit. Trace both synthetic rows from onboarding through home-beta. Compare business, period, matching, eligibility, calculation inputs, rounding, caching and UI fallbacks. Distinguish gross transaction amounts from potential savings. Report evidence before any fix. No edits for this investigation, DB access, live accounts, integration or deployment.

## Partial review — 5187006e8

Worker reports 11 focused scenario/decision checks, two summary checks and two ChromeHeadless group checks passed. Manager verified clean commit check, bookkeeping-only label with stable mixed group, and JSON differences limited to 178 merchant and 40 supplier fields (38 prior names). Compatibility review pending for previously imported names in webinarDecision. No reset. Demo guide corrections pending separately.

TA3-18 and TA3-19 each cost ILS 349.95 on Nov 23 and 24. TAD44 is a candidate for both. Missing gross is 699.90 but possibleMatch excludes both from incremental estimates, returning null, not a rounded zero. Confirmed in fixture, home-beta calculation, existing ambiguity test and missingTotal. Demo target is Nov 23, leaving Nov 24 for follow-up. No live verification or dashboard changes. No integration.

## WORKER_COMPLETE — local review accepted for names, labels and guide

W5 clean at b5f598e22 on 753f256f3. Reviewed 5187006e8, f86794782 (exact prior names) and b5f598e22 (walkthrough). Manager compared all 178 ID/name pairs to the original fixture, exact match with no extra entries. The guard retains profile, amount, payment source and currency checks. Full diff --check clean. Walkthrough reflects the TAD44 choice and remaining unlinked purchase.

Worker reports decisions 9, summaries 2 across separate runs, scenarios 4 and Angular groups 2 passing. No live account or database verification. Prior imports retain old display names, no automatic reset. Consent issue remains unreproduced. W5 held for disposition. No merge, push or deployment.

## Approved follow-up — document completion card

Elazar superseded the read-only investigation for this card. Resume W5 after b5f598e22 with a separate commit. No overlap found in home-beta or its consumers across the pool or fetched main f0da675d0. Scope is the existing completion card, affected projection, detail and direct consumers, tests and nearest docs. Read the accounting master plan before changes.

- TAD44 arrives with a VAT breakdown but no category. For a valid pending document unpriced only for missing classification, require all possible matches to be eligible, match the gross and agree on recognized amounts to the agora using actual document type, VAT and applicable overrides. Otherwise leave unknown. Include the new contribution once in completion and once in full potential. Never add an already priced document again. Preserve missing gross. Candidate estimateIds serve drill-down only. Count contributions, not candidate IDs. Check competing documents. Separately verify webinar-links compatibility with exact old names.
- Make the card and drill-down consistent. Distinguish a pending document from an additional missing transaction. Preserve unknown vs zero. No double count on linkage or approval. No changes to actual reporting, matching, approvals, DB, catalog or production.
- Focused checks for Tamar TAD44 with two candidate payments, transition after matching and approval, unmatched-only and mixed cases, real zero and unavailable values, exempt VAT and relevant UI bindings. Verify full potential changes only by the previously unpriced contribution. Report results, risks and commit for review. No integration or push.

### Scope clarification — all dashboard users

Use the existing estimate source for an eligible unclassified pending document without any demo-specific condition. Keep documented amounts separate. In documentOnly detail, sum the displayed category amounts including this estimate once. Do not add standalone rows again or include estimates for payments without documents in that subtotal. Preserve the other detail mode, null versus zero and the API contract. Verify the mixed breakdown in a focused UI test alongside the home-beta calculation cases. No reporting or approval changes.

## Local handoff and next scope — 318 webinar payments

- 2b344c655 implements the dashboard contribution and detail for all users. Worker reports 8/8 focused Jest and 3/3 ChromeHeadless passes with a disabled-form warning. 92953bc1b covers previous statement names for document matching, 5/5 focused checks reported. Manager inspected changes and verified diff --check. No integration or deployment.
- Elazar requested a realism review of all 318 synthetic transactions. Verified 132 distinct AV rows for Amit and 186 distinct TA rows for Tamar. Both currently repeat the same cellular and internet providers for three months. Differentiate plausible provider names and spending patterns between personas without changing amounts, dates, IDs, categories, classification behavior or expected matches. Preserve believable recurrences within each profile. Review every row, change only those that need it.
- Keep supplier names, descriptions, demo guidance and fixtures consistent. Preserve exact original and intermediate names per ID in classification and document matching. Reject unrelated names. Compare all 318 rows before and after, verify matching and recurring charges for both profiles with focused tests. Isolate in a separate commit. No database edits, resets, production, push or deployment.
