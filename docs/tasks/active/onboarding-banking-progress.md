# Onboarding open-banking return and verification

2026-12-14. Feature checkout TaxMyself-classification-start on
codex/classification-start, base 38801c11. The existing user-run servers were
left in place. The payment-purpose table and existing account-assignment API
client were adopted selectively from 1bbc439e; no branch was merged.

The setup-only consent request adds an opaque attempt ID to the existing
Feezback context and return URL. The browser begins waiting only on a matched
provider callback. A correlated webhook advances to processing; the existing
discovery service must finish successfully, with the relevant verified
permission and persisted sources, before the setup notification reveals those
sources. The two stages use the existing authorized long-poll. Notifications
are scoped to the authenticated owner and matching attempt.

The browser remembers bounded return state and the previous source IDs and
assignments in the tab. The old list is hidden during active waiting and is
reused when the attempt is delayed or fails. Match-free polling cannot mark the
new connection as ready. A manual permission refresh uses the existing endpoint
without pulling transactions. The server checks a newly verified permission
instead of treating an already-connected account as success. Browser generation
checks and persisted attempt context isolate owner changes and late responses.

Database schema, ordinary banking settings, transaction sync and classification
logic are unchanged. Immediate progress is process-local, like the existing
update channel. A real run still needs ngrok and the browser on the same
backend, proof that Feezback echoes the attempt context, and a check of the
provider success, late or missing webhook, and cancellation handling.

Verification: focused backend 54 tests, 5 suites, session 58685, exit 0.
See the private onboarding-bank-progress-verification.md for exact selective
browser commands, viewport results and the checked local dependency repair.
No full application build, real bank authorization, merge, push or deployment.
Browser verification: final affected component session 27909 passed all 51 tests. The renderer/return/transport specs passed on the previous browser inputs at 1409px and 485px; only timer scheduling and cleanup changed afterward. No real Feezback requests were made.
