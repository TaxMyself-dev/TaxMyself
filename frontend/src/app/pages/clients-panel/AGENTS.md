## Purpose
Accountant-facing panel: onboard clients through a referral link, manage client links, drill into a client's account, and use a "Tasks" tab for tracking/creating accountant tasks (VAT report, advance tax, annual report, custom) and marking report workflows as filed.

## Key entities/files
- `clients-panel.page.ts` — `ClientPanelPage`; three PrimeNG `Tabs` views — "הלקוחות שלי" (clients list), "משימות" (tasks), and "קטלוג וכרטיסים" (Phase 6.2 catalog management) — each with its own filters, modals, and CRUD actions. Keep this on the current `Tabs` API; the deprecated `TabView` shares a conflicting dynamic-style key with `TabMenu` in PrimeNG 19.
- `clients-panel.module.ts` / `-routing.module.ts` — standard page module wiring.
- Depends on `ClientPanelService` (`src/app/services/clients-panel.service.ts` — `Client` type), `ReferralService`, `TaskDataService`, `ReportWorkflowService`, `AuthService`.

## Main flows
- Fetch and list clients grouped by user with their linked businesses (`groupedClients`); onboard through the existing referral link or remove a client link (`confirmDeleteClient`/`deleteClient`). Each business row has its own Drive-upload action, passing both that business's `businessNumber` and its owner's firebase id explicitly to the shared quick-upload dialog.
- Onboarding offers referral link copy, loading and retry states. The accountant-created-account form and legacy invitation client methods were removed after Elazar approved retirement. The page never sends an invitation email automatically. The shared ID/phone tests retain current registration/settings coverage; obsolete create-client-form cases were removed with that form.
- Client removal consumes the HTTP 200 revocation result. It removes the client
  from the active list but warns when Drive cleanup is pending or independent
  access remains. Pending cleanup can be retried by the owner in settings; the
  server retains the revoked record instead of deleting the retry anchor.
- "Enter" a client's account (impersonation-like view-as) — sets selected client + active business number, then navigates to `/my-account`.
- Tasks tab: fetch/filter accountant tasks by status/business/type/year, add a manual task, toggle completion, delete/hide auto-generated tasks, manually trigger the periodic task generator (`runGeneration`).
- For report-workflow-backed tasks (VAT/advance-tax/annual): mark/unmark as "reported", view the stored report file, or jump into the client's `/annual-report` page.
- Catalog tab (Phase 6.2): pending-approvals queue (`GET bookkeeping/pending-approvals` — MISSING/PENDING sub_categories across all ACTIVE-delegation clients with blocked-expense counts); per-client catalog overview (`GET bookkeeping/catalog-overview`, sent with a per-request `x-client-user-id` so the delegation-aware context merges CLIENT > ACCOUNTANT > SYSTEM; owner badges + isEffective); D11 "כרטיס חדש" dialog → `POST bookkeeping/accounts` (sections from `GET bookkeeping/sections`; CURRENT_CLIENT rides the impersonation header + dto.businessNumber). All via `BookkeepingCatalogService` (`src/app/services/bookkeeping-catalog.service.ts`).

## Related topics
- Backend `clients` module (client CRUD via `ClientPanelService`).
- Backend `accountant-tasks` module (`TaskDataService` — task list/add/update/delete, periodic generation).
- Backend `report-workflow` module (`ReportWorkflowService` — mark reported, fetch report file).
- Frontend `annual-report` — deep-links into it with a "view-as-client" context.
