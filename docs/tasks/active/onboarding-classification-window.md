# Pin onboarding classification to the bank pull

Branch `codex/onboarding-classification-window` based on `0f1da9f31`.
The bank claim and verified coverage reuse persist the requested date range.
Only explicit onboarding consumes the range in the shared classifier.
See [the onboarding flow](../../features/owner-onboarding-setup.md#initial-classification-dispatch-and-window)
for rollout, partial imports, retries, and pre-migration behavior.

The disposable MySQL regression creates 881 debits, 287 within the requested
dates and 594 before the start. It checks the imported count, pending count,
bounded first and second pages, and continued access to history for ordinary
automation. Home continuation exercises older questions with a newer pin.
No shared database or live provider is required to run these checks.
