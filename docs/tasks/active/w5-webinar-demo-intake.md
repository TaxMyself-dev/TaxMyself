# w5-webinar-demo-intake - Webinar demo user

- Status: PUSHED — walkthrough delivered and both DEV owners reset once. Previous scope PUSHED — ZIP and periods verified on local and remote main at fdcec9408. Earlier scope integrated locally and DEV reset verified. Consent issue still awaiting reproduction details.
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

## Realism handoff and new demo requirements

At 0471ff0ca the worker reports 18/18 Jest checks. Manager compared webinar.json to 753f256f3. Only merchant names on 262 of 318 transactions and supplier names on 54 of 96 documents changed cumulatively. The latest commit alone changed 173 and 29 respectively. Diff whitespace check clean.

Elazar requested exactly 9 clarification questions for Tamar and 8 for Amit, plus several genuinely missing business documents for each. The 0471ff0ca fixture has 9 and 2 respectively, with 54 documents for Tamar and 42 for Amit. Keep Tamar at 9 and add 6 to Amit. Verify actual prompts in the complete demo flow as well as fixture counts.

For new synthetic imports only, omit selected straightforward documents and clear their references. Keep all 318 payments, amounts, dates and intended classifications after clarification. Preserve the ambiguous TAD44 and AVD29 examples separately. Check missing expenses have no remaining matching candidate and are visible in the demonstrated period. No exact missing-document count was specified. Record final counts and IDs per persona, update dependent expectations and the walkthrough, and run focused checks for questions, document links and completion. No reset of existing accounts, DB changes, production, integration or push.

## WORKER_COMPLETE — 987a4d35c, local review

Manager verified W5 clean, 7 commits from 753f256f3 through 987a4d35c. Full diff whitespace check passed, no new Ionic. Worker reports 18/18 final focused Jest checks. The changed MySQL expectations and an authenticated demo journey were not executed. No active worker process reported.

Independently compared all 318 fixture rows against the base by ID, date, amount, source, kind and category. Verified document references and candidate IDs, unique targets, clarification counts and missing amounts in agorot after all sources and scripted replies. After single-choice approvals but before the ambiguous choice, Tamar has 4 unlinked payments (866.51 ILS), Amit 4 (1202.31 ILS). After selecting the 23rd for TAD44 and AVD29:

- Tamar: 9 questions, 52 documents, 51/54 covered. TA3-15, TA3-17 and TA3-19 missing, 516.56 ILS.
- Amit: 8 questions including two KSP purchases, 40 documents, 39/42 covered. AV3-08, AV3-11 and AV3-13 missing, 1041.36 ILS.

All six missing expenses are in the last scenario month. Updated walkthrough agrees. Fresh synthetic import required. No reset, integration, push or deployment. Keep W5 reserved.

## Local integration — 1f9c34e06

Elazar requested all W5 changes on main and a DEV-only reset of both webinar profiles after integration. Kept the six remote updates through c2148ea0f. Verified pre-merge start script, serve options, environment, running processes and local PORT. Main frontend 4200, API http://localhost:3000/, backend 3000. No local overrides staged. Reviewed merged setup result grouping and progress. No new Ionic. Git diff --check clean.
Integrated TypeScript noEmit, 31 focused Jest tests in six suites including guarded reset, and 8 focused ChromeHeadless tests with Angular templates passed. Other tests were filtered out. git diff --check clean.
Isolated Linux socket MySQL suites unavailable on this Windows host. No production, deployment or schema changes. W5 reserved until reset verified.

## DEV handoff

Local main 58e92cffc. Angular 4200 and Nest 3000 responded, local API URL confirmed. Compiled webinar fixture contains 40 and 52 documents. The legacy CLI manifest was absent. Used the admin panel service resetProfile with the exact two onboarding keys on verified keepintax-dev only, no schema synchronization. Verified both synthetic owners before execution. Initial classification lock blocked the first attempt without changes. Waited for release and rechecked generations before retrying. Both generations advanced once. After reset both had zero bills, sources, cache and slim transactions, extracted documents, onboarding profiles, attempts, mailboxes and classification items. Banking disconnected. No new session was started. W5 notified to avoid another reset. No remote push or deployment. Slot remains reserved pending disposition.

## W5 continuation — ZIP visibility and download for webinar demos

Same reservation, owner and branch. Review only the new range after 987a4d35c5065f215715c18b470f7c197d4f421b. No conflicts found in active worktrees, local main 58e92cffc or upstream c2148ea0f for the affected dashboard, file and demo modules.

- Keep the existing accountant ZIP control visible on desktop and mobile for authorized Tamar and Amit profiles even when there are no eligible files. In that case disable it, explain when it becomes available and do not start a download. Preserve normal users, represented users and existing access checks.
- For all users authorized for the home-beta export, export a documents-only ZIP without generating or attaching the Excel workbook. Name the download for the selected reporting period consistently in the browser and server. Preserve the existing מסמכים משויכים and מסמכים ללא תנועה folders only when populated, deduplication and size limits. Verify exact archive entries for one and both folders. Elazar confirmed identical archive format for all. Keep the regular Drive path. For webinar demos resolve only authorized collected synthetic documents for the same owner, business, reporting selection and current demo generation. Reject stale or mismatched identities and missing files without fallback to Drive. Preserve version checks and eligibility. Confirm no workbook for either path and update affected tests and help text.
- Read applicable reports and demo instructions. Focused tests for archive contents, authorization, stale and empty states, no real provider calls for demos, normal path and responsive Angular rendering. No live accounts, reset, schema or data changes, integration, push or deployment. Return local commits, tests and risks for review.

## W5 follow-up — exempt business periods

Separate local commit after the ZIP work. For demo and regular users on home-beta, show monthly and annual periods only for the active exempt business. Preserve existing two-month and annual behavior for others and the accessible history. Use an unambiguous period selection and verified business type. Keep displayed dates, payment and document filtering, related actions, matching, archive contents and filename consistent. Do not alter other reports, recognition, access policies or data.

Check adjacent months including even months, year rollover, annual selection, date boundaries, business changes in both directions, stale responses and ZIP naming/content. No reset, integration, push or deployment.

## W5 local ZIP handoff and initial demo period

2914a5af5 passed git show --check. Worker reports 7 backend and 5 browser checks passed. ZIP review pending together with period changes.

Manager coordinated demo-only initial selection to match generated dates. Use the last completed month relative to the saved active generation webinarMonth, falling back to the demo Jerusalem clock before initialization. Amit selects that month. Tamar selects its containing two-month period. Preserve a manual selection through delayed responses and refreshes. Regular users retain current-period defaults. Keep eligibility checks and disabled state when empty. Check both month parities, year rollover, prior generation context, business switching and archive period. No data changes or delivery authorized.

## W5 integrated verification — b94e87f32

Elazar authorized main push. Preserved upstream 6c585a868 including classification totals and grouped clarifications, local main 58e92cffc and W5 through 2914a5af5 and 094ce2c47. Reviewed the automatic setup component and test merges. Main launch script, serve options, local environment, process overrides and listeners verified before integration: 4200 frontend, 3000 backend, http://localhost:3000/ API. No new Ionic or whitespace issues.
Integrated checks passed: 25 focused ts-jest tests for home periods, ZIP, estimates and webinar decisions, plus 14 ChromeHeadless tests covering Angular templates, mobile and desktop behavior, onboarding groups, manual period choice and business switching. Other tests filtered out. Worker confirmed the final webinarStart test passed.
No live demo session, reset, real file retrieval, schema change or deployment. Retain W5 for user review.

## Follow-up — synthetic demo walkthrough

Same reserved W5 owner and original base. Resume at 094ce2c47. No active competing edits in W1–W4. Compare setup, progress, grouping and home-mail-run with main fdcec9408 before editing. Preserve current main behavior on integration.
Enrich both demo summaries with vehicle, supplier and professional context from fixtures. Open missing documents, select an expense and attach an authorized synthetic demo document. Verify refreshed state, duplicates, business and period isolation, and unchanged ordinary user behavior with focused UI and demo tests. No live sessions, reset, external OCR, Drive, schema changes, accounting approval, integration, push or deployment.

### Preview and attachment scope
Approved for W5 local implementation only. Reuse server-side owner, business, active generation and fixture checks for private synthetic PDF preview and ZIP. Never fall back to Drive on invalid demo keys. Preserve ordinary preview. Explicit selection may create and link one pending synthetic document atomically to a verified missing scenario transaction. Test stale versions, duplicate requests, rollback, access boundaries and preview/ZIP visibility before and after linking using mocks. No live writes. Keep initial import unchanged. Limit demo profile enrichment to understanding-preview.

### Admin-only demo reset
Elazar requested removal of self-reset for every demo profile. Remove dashboard control and client call, stop granting canSelfResetDemoData, reject direct test-reset requests including older clients. Preserve admin profile reset and its ownership checks, internal reset services and DEV tooling. Verify with mocks only, including old client flags and authorized admin dispatch. No actual reset. Sample document attachment requires explicit confirmation for a predefined missing expense in the verified scenario.

### Tamar merchant display
Rename פיט פלוס – כרמל to גלי הכרמל – מועדון ספורט for TA1-25, TA2-25 and TA3-25 only. Preserve exact prior aliases per transaction including the separate AV1/2/3-18 mapping. Check fresh and cached synthetic display, decisions, links, home actions and audit compatibility. Update rehearsal instructions. No persisted data changes, reimport, reset, classification or amount changes.

Include cached results and questions in auto-classification.service.ts and continuation.ts as needed. Map verified Tamar IDs and aliases on response copies after grouping only. Preserve main fdcec9408 grouping, progress, original action values and cache. Leave ambiguous rows unchanged and report gaps. Test unchanged grouping, actions, Amit and unrelated owners.

## Review only — W5 through 00434ee89
Reviewed c111329ac and 00434ee89 over 094ce2c47. W5 clean. Static merge preview against fdcec9408 had no conflicts and retained questionGroups, clarificationGroupId, progress tracking and setup changes. Diff checks clean, no added Ionic. Verified three sample candidates per profile in fixtures, owner checks, transactional pending link, private PDF route and disabled self-reset. Existing mixed groups and free text may keep original merchant names.
Worker reported focused mocked Jest and ChromeHeadless checks passed. No live DB, demo interaction, reset, integration or push. Keep W5 reserved. At integration check combined main grouping and setup rendering. Actual rehearsal and MySQL concurrency remain unverified.

## Approved delivery — 1fd7b712a
Elazar authorized push then one admin reset per verified webinar owner in keepintax-dev. W5 commits c111329ac and 00434ee89 merged over fdcec9408. Main launch script, environment, overrides, actual listeners 4200/3000 and served http://localhost:3000/ API verified before integration. No port config override. Code identical to reviewed merge preview. No new Ionic. Combined Jest 4/4 (group IDs, outcomes and cached labels) and Angular ChromeHeadless 5/5 on 9955 (setup, questions, aliases, bookkeeping labels and profile). Reactive form disabled warning. No other tests selected. Keep W5 for rehearsal. No production deployment.

## Rehearsal handoff
Verified local main, origin/main and integration at f0ac66d35. Angular 4200 served webinar-evidence. Nest 3000 ran updated dist/main directly after watch restarted repeatedly. Both HTTP 200. DEV admin resetProfile only on verified keepintax-dev after push. Licensed generation 15 to 16, exempt 9 to 10. Confirmed zero bills, sources, cache, slim rows, extracted documents, banking connection, setup profiles, attempts/mailboxes and classification items for each. No login, flow start or deployment. Do not repeat reset. W5 notified.
