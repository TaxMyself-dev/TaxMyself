# Document AI result persistence retries

After a provider returns an analysis outcome, the worker retains that exact
outcome in memory and makes at most three save attempts. Delays before attempts
two and three are 100ms and 200ms. These attempts never call the provider, create
another cost event or change the frozen model, identity or admission limits.
Request cancellation and lost ownership stop further attempts; a definite result
fence mismatch is not retried. Existing transactional rollback restores the
in-memory job before retrying.

If a commit succeeded but its acknowledgement was lost, a repeated save accepts
only RESULT_SAVED with the same owner/business lookup, lease, nonempty attempt ID
and exact JSON-equivalent outcome. It adopts the saved state without another
result write or a second capacity reconciliation. Other states/identities/results
remain fenced. UNKNOWN updates are conditioned on IN_FLIGHT so an already
durable result cannot be overwritten by a stale quarantine attempt. Completion
then uses the existing saved-result lifecycle.

## Diagnostics

- Each failed save emits document_ai_result_save_failed with job/attempt IDs,
  save attempt number, provider request ID when available and sanitized causes.
- UNKNOWN timings_json and document_ai_unknown identify failureStage
  (provider_call or save_result), providerOutcomeReceived and resultSaveAttempts.
- providerOutcomeReceived means the adapter returned an analysis outcome. False
  does not prove the provider did no work or did not charge for the request.
- Failure diagnostics allow only bounded error types, codes, SQLSTATE/errno and
  HTTP status. They exclude raw messages, provider bodies, SQL and documents.

## Limits

There is no new schema or automatic retry of a paid AI call. Exhausted save
attempts remain UNKNOWN; process death before durable persistence can still lose
an in-memory answer. This fix does not repair or replay historical UNKNOWN jobs,
and cannot recover a result that was never saved. No production access or rollout
is part of implementation verification; DB/provider behavior is exercised through
offline failure-injection fixtures.

## Capacity-row lock acquisition

The shared-to-exclusive lock upgrade fix and its real MySQL concurrency regression
are documented in [document-ai-capacity-locking.md](document-ai-capacity-locking.md).
Existing local persistence retries remain bounded and never re-call the provider.
