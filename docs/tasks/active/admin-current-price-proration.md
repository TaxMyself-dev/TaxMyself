# Current-period personal-price correction

User requested fixing the next charge after setting the upgraded demo plan to
50 NIS VAT-inclusive. Existing code changed the monthly base but left the
previous 159 NIS-net upgrade adjustment unchanged. No commits are authorized.

The pricing-settings transaction now appends a deferred remaining-period
adjustment using saved monthly terms and the new effective price. It preserves
period dates, settled history, customer upgrade collection and canonical debt.
Repeated identical saves are idempotent. Future/other-plan prices that do not
change the current price produce no adjustment. Open obligations and missing
paid terms remain blocking conditions. No new background job or provider call.

Verification: 36 tests passed in admin-current-price.spec.ts and
admin-pricing.spec.ts; Nest build passed. Tests cover the reported amounts,
repeat saves, old saved overrides, future/other-plan edits, zero-price credit,
audit failure rollback and open obligations. No unrelated suites/frontend build.
Main launch configuration verified: frontend 4200, backend 3000,
API http://localhost:3000/, synchronize=false.

Development demo subscription 60: guarded append-only repair uses original
pricing audit 159's timestamp, 2026-12-08T22:01:59.551Z. The existing upgrade
delta 12383 net agorot is offset by -11645 net agorot, leaving 738 net agorot.
Next bill: base 4237 net plus 738 adjustment = 4975 net / 5871 gross agorot.
The repair refuses production, changed demo state and open/unresolved debt;
its sourcePricingAuditEventId prevents reapplication. No actual payment.

No schema, production, authorization, VAT-rate, receipt or accounting changes.
Reviewed source is copied to the user's checkout after baseline/hash checks,
preserving existing uncommitted work. No commit, push or deployment.
