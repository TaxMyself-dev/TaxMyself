# Shared document AI queue

`AgentDocumentProvider` registers provider `agent` alongside Anthropic. It loads
the agent bundle's `analyzeDocument` export and requires the shared agent model.
The existing worker supplies scoped document bytes, catalog and cancellation.
Source rules are rechecked before generation. Validation failures retain raw
evidence and return unresolved results; ambiguous paid failures stay UNKNOWN.
Activation uses an explicit provider/model and measured OpenAI capacity group.
See backend/agent/GUIDE.md for prompt editing and token controls.

All document AI admission belongs here. One tenant may use all spare capacity; fairness applies only when tenants compete. Provider/model quotas and leases are shared through short DB transactions, never connection-holding locks during AI. Unknown paid outcomes must not be replayed or switched to another provider automatically. Preserve purpose-specific retention and ownership. No live DB, app bootstrap, schema application, existing-work migration, real providers or deletion during development.

Scheduler mode uses the OIDC-guarded request-bound round documented in ../../../docs/features/document-ai-scheduler.md. Use DOCUMENT_AI_MAX_CONCURRENCY as the shared global ceiling, including completion; never return while a round job/heartbeat is pending. Preserve the shared admission transaction and do not reclaim a still-leased saved result. Promise.race may wait for a freed processing slot; it must never replace final cancellation/drain. Scheduler mode suppresses document cron wrappers and provides separate authenticated upload/cleanup maintenance. It does not migrate Gmail, protected PDF or classification workers. Processing refills the configured number of slots for 60 seconds; maintenance starts items for at most 60 seconds (ten uploads/ten cleanup candidates), and both endpoints drain before responding.
## Email-origin routing in shared DEV

When EMAIL_WORKER_SCOPE is configured, GMAIL-purpose admission/completion/recovery
follows the owning imported document's email_run_id and exact run scope. Keep the
configured global ceiling and shared provider capacity unchanged. Other analysis
purposes and no-flag production behavior remain unchanged. See
docs/features/email-worker-scope.md.

## Cloud Tasks mode

DOCUMENT_AI_DISPATCH_MODE=tasks reuses this store and worker for ID/generation delivery. Follow docs/features/document-ai-cloud-tasks.md. Enqueue only after commit, including manual retry and upload bind. Manual counter resets must rotate context_json.taskEpoch. Old rounds are enqueue-only repair; document cron wrappers must stay suppressed. Generic retry never rearms unresolved paid work; UNKNOWN_OUTCOME requires investigation. Preserve the global admission lock, quota/fairness and saved-result completion.
