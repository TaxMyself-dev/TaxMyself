# Webinar expense scenarios

Direct local main work based on fc2e9f8e6. Add separate monthly bank charges
for both owners and monthly sound editing for Amit. Preserve every previous
payment and document, the two clarification questions and one manual purchase
per owner. Include matching documents and update the walkthrough and chat totals.

Checked the original records against the supplied JSON, then ran the demo
decisions with the system catalog and the frontend grouping function. Before
clarifications and manual classification, Amit has 40 business payments in
7 groups (ILS 7,740), Tamar 52 in 8 groups (ILS 27,073).
No schema, production, accounting policy, security or external API changes.
No database reset or live provider access. Updated isolated MySQL and CLI
expectations without running those database workflows.

Completed locally. Backend fixture and classification checks with ts-jest
diagnostics passed 9/9 in three suites (exit 0, no warnings). From backend:

    npm test -- --runInBand --runTestsByPath src/demo-data/onboarding/webinar-scenario.spec.ts src/auto-classification/webinar-decisions.spec.ts src/agent-harness/webinar-summary.spec.ts

These cover the changed data, decision function and chat calculation.
