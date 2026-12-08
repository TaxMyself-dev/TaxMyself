# Booking account dialog buttons

- Date: 2026-11-29; base: 71c6a879; branch: eharel-branch-0.
- Request: make booking-account dialog actions black and explain the three
  computer-related rows in the supplied screenshot.
- Acceptance: nine footer actions across edit, activate, dependency blockers,
  create card and create section dialogs use BLACK; confirmation actions use
  the existing black class. Preserve events, validation and row icon styling.
- Scope: local presentation only. No database, schema, accounting, API,
  authorization or external-service changes. No main integration or push.
- Findings: 8050 and 8150 are inactive balance-sheet reference rows. Active
  account 61310 carries 6111 code 3580 and the computer equipment defaults.
  References remain unchanged when activated; activation creates another
  operational account. Depreciation postings debit 61300 and credit the
  source account; there is no automatic link from 61310 to those two references.
- Verification tier: local presentation. No isolated component spec exists;
  unrelated behavioral suites do not apply.
  - Static check passed: nine footer buttons and confirmation style classes.
  - Headless Chrome fixture passed with extracted footer templates and shared
    black SCSS: all nine backgrounds black and text white; screenshot inspected.
    Native button stubs were used, not an authenticated live Angular session.
    Sandbox Chrome launch timed out; elevated local-only rendering succeeded.
  - `git diff --cached --check`: passed.
  - Angular CLI `build --configuration production --progress=false`: exit 0
    (explicit native exit-code capture). Existing bundle/style budget,
    CommonJS and unused-import warnings; no compilation errors. The first
    build also generated all artifacts, but PowerShell reported stderr as a
    command error; the rerun verified Angular's native exit code.
- Delivery: complete locally; no main integration, push or data modifications.
- Documentation: nearest topic AGENTS.md updated via docs-sync-on-commit.
