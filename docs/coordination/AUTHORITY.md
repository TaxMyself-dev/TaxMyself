# Manager authority and approval gates

Elazar authorizes a task manager to carry an approved task through delegated
implementation and task review without repeated approval. The primary
integration manager must first obtain Elazar's explicit approval after review of the exact revision before integration or push.

## No repeated approval for the standard workflow

Once Elazar approves a task, every ordinary delivery operation listed below is
pre-authorized for that task. The manager must execute the workflow continuously
and must not pause to ask Elazar again for each command or phase. This includes
worker creation, isolated dependency installation, tests, builds, staging,
local commits, fetches, worker-only fast-forwards, documentation updates, task-state updates, and verified slot reuse
under [WORKTREE_POOL.md](WORKTREE_POOL.md).

If the Codex host displays an operating-system or sandbox permission dialog,
that is a technical platform boundary rather than a new product approval. The
manager should use the narrowest reusable permission rule available so the same
standard operation does not repeatedly interrupt Elazar.

## Manager may decide and execute automatically

- Investigate code and run read-only diagnostics.
- Turn an approved requirement into technical acceptance criteria.
- Open, monitor, redirect or close tasks. The primary manager or a designated
  task manager may reserve an existing fixed pair for an approved task and
  fast-forward a clean, released worker branch to the verified task base.
- Choose implementation details that preserve the approved business behavior.
- Add focused tests, builds, validation, and documentation.
- Reject or return incomplete worker output for correction.
- Resolve purely additive documentation conflicts while preserving all entries.
- Create local commits. Integration and push require separate post-review authorization.
- Only after Elazar reviews and explicitly approves that revision for integration and push may the primary manager fast-forward and push
  `codex/integration` and `main` after all workflow gates pass, then update the
  clean local `main` checkout for Elazar's visual test.
- Only the primary integration manager releases a verified slot. Retain the
  worktree, branch and local configuration. Workers cannot change allocations.

## Explicit approval is required before

- Integrating or pushing changes to main. Task approval and dashboard status do not authorize this. Scheduled runs never integrate or push.

- Changing a business requirement or choosing between materially different UX
  outcomes that Elazar did not already decide.
- Changing tax, VAT, accounting recognition, journal behavior, or report totals
  beyond an already approved and precisely defined requirement.
- Adding or changing database schema, migrations, cutover SQL, or production
  data.
- Creating, removing or replacing a worktree, changing the seven-slot layout,
  or repurposing an owner-held branch or demo for an unrelated task.
- Destructive or hard-to-recover data or file operations.
- Changing authentication, authorization, delegation scopes, or security policy
  beyond the exact approved fix.
- Changing an external API contract, paid service, credential, or live webhook.
- Force-pushing, rewriting shared history, bypassing a failed quality gate, or
  merging when the user's `main` checkout has unresolved changes.
- Deploying to production, running production cutover, or restarting production
  services. Pushing `main` does not authorize deployment.

## Production access

Production access is denied except for Omer's supervised read-only log
searches and isolated diagnostics as defined in `PRODUCTION_POLICY.md`.
This exception is specific to Elazar's Codex team. It does not govern
Shmuel's own authorized log access or production connections.

Only in Shmuel's personal local profile, any Keepintax chat may request
support under that policy. Shmuel's scoped read consent
covers one investigation in the originating chat. Each production data
change requires a separate, authenticated, single-use approval after preview.
Neither consent is inherited by another chat or operator. Without verified
technical enforcement and host authorization, access remains disabled.

## Approval inheritance

Approval covers the stated acceptance criteria and necessary reversible
technical work. It does not cover newly discovered product decisions. If a
worker discovers a new decision, the manager records the blocker and asks one
focused question with the evidence and recommended option.
