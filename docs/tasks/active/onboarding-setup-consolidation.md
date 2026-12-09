# Consolidate onboarding work into setup — 2026-12-06

User authorized merging classification-preview into onboarding-setup and continuing subsequent work in setup, and requested an audit of remaining onboarding changes.

Destination worktree: C:/Users/user/Keepintax/TaxMyself-onboarding-setup
Destination branch: codex/onboarding-setup
Continue all subsequent work for this conversation in this worktree/branch.

Integration: clean setup 19021474 fast-forwarded to c434e7987bb24ffb1cda6d918bd08ce41fb043ba without conflicts. Includes preview, 20-row fixtures, reminder dismissal, business-details entries and scroll fix. Source and destination trees verified identical immediately after integration; reuse 39/39 selected frontend tests and successful build:dev from that exact source tree. No executable changes or new tests in this consolidation. App worktree attachment updated to setup.

Audit: fetched origin without pushes; inspected onboarding/profile-memory/classification/consent branch refs and all-ref unique history for onboarding runtime paths. Legacy agent-onboarding, popup, latency, main-chat, typed-latency and profile-memory branches have no additional unique onboarding runtime commits outside setup. Other old runtime worktrees contain only untracked backend/journey-timings.local logs; preserved.

Outstanding separate branch: codex/onboarding-knowledge at 4acb2548, seven unique commits including merge/documentation/evals; adds official knowledge corpus and retrieval tool, wider profile/classifier context, preserving independent source claims on correction, persisted/DB verification and paired diagnostics. It also predates newer setup/business-understanding paths. Not merged: user asked whether other changes exist, not to integrate every legacy experiment. Review/adapt relevant capabilities to current flow before integrating.

codex/onboarding-demo-users: df9d3450 patch-equivalent to already integrated demo implementation (git cherry marks '-'); only unique da92ff64 changes two documentation files, not code. Preserve source branches/worktrees. No main integration/push, test merge/push or deployment this turn.
