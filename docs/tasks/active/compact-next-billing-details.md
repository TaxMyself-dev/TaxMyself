# Compact next-charge details

User requested keeping the subscription table compact: date and net/gross sums
stay visible; additional upgrade/personal-price details require a small button.
No commits authorized.

The existing shared button (X_SMALL, text variant, "פירוט") appears only when
the row has a next-charge breakdown. It opens the existing PrimeNG dialog with
the full unchanged explanation, RTL content and responsive width. Closing
clears the selected row. The breakdown is derived from current subscription
data; this action performs no network request or billing mutation.

Scope: subscription component/template/layout and its existing focused test,
plus topic documentation. No backend, schema, pricing calculation, production,
permissions, dependencies, commit, push or deployment changes.

Validation: only the subscriptions component spec and required Angular
production build. The existing breakdown test now checks collapsed initial
state, retained totals, conditional button, open/close and original detail text.
Main launch configuration: frontend 4200, backend 3000,
API http://localhost:3000/, synchronize=false.

Results: all 30 component tests passed. Chrome's first sandboxed startup was
blocked before tests ran; the same isolated suite passed with the required
process permission. Angular production build passed with existing bundle/style
budget and CommonJS warnings. No broader test suite was run. Reviewed files
were copied with baseline and SHA256 checks, preserving earlier local changes.

Follow-up: the close handler incorrectly relied on post-close `onHide` while
visibility was constant true. It now clears selection on `visibleChange(false)`.
The regression test clicks the real PrimeNG X, reopens, and dispatches Escape;
all 30 component tests and the production build passed. Copied to the local
checkout after baseline/hash checks; no commits. Payment-history UI currently
shows summary amounts/receipts, not the persisted deferred-proration breakdown;
the user's follow-up question was answered without implementing a new feature.
