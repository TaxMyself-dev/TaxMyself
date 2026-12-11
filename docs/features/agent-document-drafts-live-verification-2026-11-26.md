# Live chat customer and draft verification — 2026-11-26

## Result

PASS for one real browser journey using the actual model, authenticated app, Nest adapter and development MySQL database, on executable revision d6033d944c7881c0fb3619de30893bc3272e141b. No executable change was needed after this test.

The resulting receipt draft remains open in the document editor. It has not been issued and no email was sent by this journey. No local main integration, push or deployment was performed by this task.

## Development setup

- Verified backend/.env targets exactly keepintax-dev before connecting. Credentials were not printed.
- Applied only backend/scripts/migrations/2026-11-26_agent_document_operations.sql with mysql2 from the feature worktree, then verified the id primary key and JSON result column. document_draft already existed.
- Worktree uses ignored .local-ai-dev/ports.json: frontend 4226; backend 3026; effective frontend API 127.0.0.1:3026. Started backend with SKIP_BOOT_SEED=true through npm run start:watch, which enforces DISABLE_SYNCHRONIZE=true. Runtime explicitly reported synchronize=false and port 3026. Frontend started with NG_BUILD_MAX_WORKERS=2 and npm start -- --no-open.
- Existing authenticated browser session was restored by the user. The final automation claimed only the localhost:4226 chat tab after matching that exact local origin. Authentication and browser-control recovery attempts before the successful journey are not counted as completed application checks.

## Observed browser journey

Conversation: a25d95c4-b09d-4f27-ad70-6a2399bebcdb.

1. Requested standalone creation of customer “לקוח בדיקת צאט E2E-261126-01”, email e2e-chat-drafts@example.com, explicitly without a document.
2. Agent searched listClients, presented createClient approval with the exact name/email, and did not create until Approve was clicked. Server result: status=created, clientRowId=17. No business selection was required for this standalone operation.
3. Requested a receipt draft for that existing customer, description “בדיקת ייעוץ”, issuing business “נגרות”, intentionally without amount/date/payment details.
4. Agent found the existing customer and called prepareDocumentDraft. It asked for document date, currency, quantity, price, payment method/amount/date, and whether to email after manual issuance. It did not save an incomplete draft on its own.
5. Supplied 26/11/2026, ILS, one unit at 100, cash received 100 on the same date, and email after manual issuance. Explicitly requested draft-only saving.
6. Agent prepared/validated and saved, returned the persisted handoff card and stated that issuance was still manual.
7. Clicked “פתיחת הטיוטה לבדיקה”. The app navigated to the document editor with draftId=4. The business-number query parameter is intentionally omitted here; it was checked against the owned draft and selected business.
8. Verified the visible editor: business “נגרות”, type “קבלה”, date 26/11/2026, customer name and email, ILS, item quantity 1 at 100, total 100, a saved payment dated 26/11/2026 for 100, and checked “שלח מסמך למייל הלקוח”. The “צור מסמך” action was available but was not clicked. No preview/PDF or issuance action was invoked.

## Independent database audit

Ran the task-local agent-documents-live-audit.cjs via Node. It connects only when DB_DATABASE is exactly keepintax-dev and queries only the marked customer/draft and corresponding receipts. Exit 0 at 18:25 Israel time.

- Exactly one matching owned customer, clientRowId=17; legacy businessNumber empty, confirming owner-wide scope.
- Draft 4, version 1, type RECEIPT, status ACTIVE, source AGENT, documentId null.
- Draft recipient clientRowId/name match the created customer; owner matches the customer's owner.
- Email address and sendEmailToRecipient=true retained canonically.
- Exactly one line, quantity 1 and price 100; exactly one CASH payment for 100.
- Exactly two committed operation receipts: one customer creation and one draft save.
- Zero issued Documents rows with the unique test-recipient marker.

Full local machine evidence is retained in ignored .local-ai-dev/live-e2e-evidence.json. No credentials, owner Firebase UID or recipient business/tax identifier are committed in this report.

## Scope and remaining limits

- This live check covers a receipt, not live issuance of every supported type. Seven-type validation remains covered by the prior automated tests.
- No model regression batch, live concurrent replay test, actual PDF issuance or actual email delivery was run; issuance/email were intentionally outside the authorized stop point.
- No application test/build rerun is needed for this evidence-only update; executable inputs are unchanged from d6033d94.
- The earlier Windows application-control block of type-aware lint remains unresolved; no policy bypass was attempted.
- The feature worktree and local servers remain available for review. A runtime-generated backend/journey-timings.local file is retained untracked and is excluded from the evidence commit.
- Main advanced independently while other tasks were running and was observed with an unrelated integration in progress. This task did not modify, resolve, rebase or integrate into main.
