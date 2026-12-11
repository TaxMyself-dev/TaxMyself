# Business-scoped customers

- Status: `VERIFIED` locally
- Worktree: primary checkout
- Feature branch: `codex/customers-per-business`
- Base commit: `abf4b177c`

## Outcome

The customers tab, document recipient picker and assistant use the selected
business. Customer names are unique per owner and business.

## Verification

- Feature commit `d90fffdbd` passed 58 Nest tests, 50 focused Angular tests and
  17 agent tool tests. Angular template compilation and Nest and agent type
  checks passed. The focused Angular run used its own spec configuration.
- Applied `backend/scripts/migrations/2026-12-11_business_customers.sql` to
  `keepintax-dev`. Both existing rows already had valid business assignments.
  Verified the new uniqueness rule and retained both rows. The backup table
  is `clients_before_business_scope_20261211112239`.

## Local integration

- Before integration, the frontend launcher's print-config reported port
  `4200` and API `http://localhost:3000/`. The backend watch launcher and
  local settings reported port `3000` and synchronization disabled. There
  was no worktree port file or shell PORT override. The feature commit contains
  no launcher or environment changes.
- On 2026-12-11, fast-forwarded local `main` to the previously tested feature
  commit. Remote integration and production rollout are outside the approved
  scope.
