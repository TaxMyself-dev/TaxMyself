# diagnostics-mock-stage1 - Local diagnostics service with synthetic logs

- Status: IN_PROGRESS
- Task manager: primary integration manager
- Worker and owner: KeepInTax Debug 01a2acd0-8ac5-7663-b636-e4ab20ca5a26
- Allocation: RESERVED W2, eharel-branch-1
- Base commit: 511e0c4586e16aefb9de0d222e364ed6a5c9dba4
- No frontend, backend or external API target. No persistent server.

## Business outcome

Demonstrate that an isolated diagnostics worker can request a limited error summary for an authorized incident and cannot access other cases. No real data or production connectivity.

## Acceptance criteria

- [ ] Standalone service under diagnostics-service/ only, synthetic fixtures and local demo. No external dependencies or outbound calls. No real log provider, database, cloud, installed broker, secrets or environment loading.
- [ ] Authenticate the test caller independently of request claims. Deny by default. Bound grants to identity, incident, time range, expiry and quota. Check revocation before returning results. Audit successes and denials without sensitive values.
- [ ] Test allowed sanitized output, wrong identity or incident, missing or expired grant, revocation, request limits, malicious log content, no free queries or writes. Document offline demo, test commands and simulation limits.
- [ ] Keep the service independent of Nest, application startup, existing MCP configuration, permissions and deploy scripts. No production identity claims.

## Scope and constraints

Read AGENTS.md and coordination workflow, pool, authority, production policy and quality gates. Synthetic data only. No accounting, schema or infrastructure changes. Worker commits locally, no integration, push or deployment.

## Handoff

Dispatched to the existing Debug chat. Worker acknowledged the scope and started W2 preflight. Pending worker result, commit range, files, focused test outcomes, demo steps, limitations, residual changes and running processes.

## Integration

Pending manager review. No production authorization.
