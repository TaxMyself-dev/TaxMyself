# agent-profile — Business knowledge and recent conversations

- Status: VERIFIED (local main)
- Manager: Codex. Workers: profile, automation, cleanup (finished).
- Allocation: integrated, cleared for cleanup, user-requested dedicated worktree TaxMyself-agent-profile, branch codex/agent-profile.
- Base: c996c5c45bac641652d7de2c36806982541e6f93, verified against origin/main at allocation.
- Ports: Karma 9917 and 9876. No application server or live API.

## Outcome and acceptance

- [x] Show business identity and the app selector, separate approved summaries, notes and editable questionnaire responses by business.
- [x] Search, open in the assistant, rename and delete recent chats. Retain access to older unassigned chats.
- [x] Remove the bell, duplicate questions and classification permission controls. Keep the home review path and independent initial start.
- [x] Preserve owner authorization, banking consent and financial safeguards.

## Handoff

Review the base through the agent-profile commit on the feature branch. Scope covers settings, chat persistence, setup, home, classification scheduling and diagnostic guards. See docs/features/assistant-auto-classification.md and backend/src/agent-onboarding/README.md.

Backend and agent builds and agent typecheck passed. Profile 53/53, chat adapter 13/13, classification 148 passed with 20 MySQL skips, locking follow-up 5/5, diagnostic guards 3/3. Chrome settings 35/35 and final notes 4/4. First home/setup batch 226/244, corrected overlapping subsets 211/211 and 73/73. These are successive revisions. Agent lint reported 19 findings on untouched lines.

Angular production build passed with warnings on retry. The initial run was terminated. A diagnostic unoptimized build exceeded style budgets on three unchanged files. No budget changes or new Ionic usage.

Before release, test with disposable MySQL and a signed-in multi-business owner. Check summary preview and conflict handling, switching during searches, unassigned history, and home review. No live model, bank or DB changes. Follow backend/scripts/migrations/2026-12-28_classification_schedule.sql before deploying the worker. Legacy fields retained for rollback. No automatic activation of previously disabled accounts.

## Integration

User-approved local fast-forward from c996c5c45 to 6d4fa18bc on 2026-12-28. Identical source tree verified, diff checks clean and all three diagnostic guard tests passed again. No push or production rollout authorized.
