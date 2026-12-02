# AI cost filters and searchable named users

- Branch: codex/ai-cost-analytics; existing feature worktree
- Base: 7c2984d83503a5727450a04ab19b6ed666854066
- User requested explicit All options, named user selection with all users/search, and diagnosis of empty document/OCR filtering.

## Delivered

- Explicit All in every select: user, feature, service, environment. Dimension All omits its filter; environment All includes production + development in the connected DB. Removed test from the environment UI as previously requested. Existing API environment default remains production.
- Admin-only minimal directory endpoint returns all users independently of recorded usage; existing real-actor admin guards retained. Names shown in selector, duplicate names disambiguated by email, IDs used internally only. Search uses the existing shared app-input-select filter. Failure has a dedicated retry without erasing usage data.
- Renamed documents UI label to העלאת מסמכים and clarified cumulative filters and email OCR mapping inline. Data taxonomy unchanged.

## Filter diagnosis (read-only DEV)

- Actual aggregated November data: chat/language_model 8, voice_recording/transcription 1, email_intake/document_analysis 1. No documents/document_analysis rows.
- Executed the actual AiCostsService.report against identity-checked keepintax-dev: uploaded OCR 0, email OCR 1, all-environment total 10. Actual listUsers returned 21 choices, all named. No names/emails/credentials printed in diagnostic output.
- Anonymous GET http://127.0.0.1:3002/admin/ai-costs/users returned 401. No schema/data modification, external AI calls or production database access.

## Verification

- Backend: `npm test -- --runInBand ai-costs/ai-costs.spec.ts` exit 0, 14/14 tests passed. Covers parameterized All-environment scope and exact cumulative feature/service filters; directory is independent of ai_cost_events.
- Backend `npm run build`: exit 0.
- Frontend: `npm test -- --watch=false --browsers=ChromeHeadless --karma-config=karma.ai-costs.cjs --ts-config=tsconfig.ai-costs.spec.json --include=src/app/pages/admin-panel/admin-ai-costs.component.spec.ts`: exit 0, 12/12 passed. Includes real PrimeNG dropdown opening, Hebrew name search, exclusion of nonmatching users and choosing the named user; All serialization, full directory, duplicate names, errors, existing report behavior covered.
- Initial real-component test fixture lacked ActivatedRoute required by the existing shared button. Added provideRouter([]), retained real controls/assertions, and reran successfully. Expected shared reactive-form disabled-binding warnings remain; no shared control change was made for this unrelated warning.
- Frontend `$env:NODE_OPTIONS='--max-old-space-size=6144'; npm run build -- --configuration production`: exit 0. Existing style budgets/CommonJS/initial bundle warning (3.17 MB vs 2 MB) reported; no baseline failure claimed because the build passed. Subsequent changes were test-fixture imports only, not production sources.
- `git diff --check`: passed. No agent changes; previous agent evidence retained. No paid/broad evals needed.

## Delivery

Local commit only, no merge/main/push/deployment. Existing backend/journey-timings.local preserved and excluded. Worktree local ports 4202/3002 unchanged. User should refresh the dashboard and select All or קליטת מיילים for OCR from email.
