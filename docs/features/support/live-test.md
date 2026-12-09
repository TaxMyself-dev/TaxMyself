# Controlled support-number pilot

> 2026-12-09 update: the DB preflight blocker below has a verified local
> workaround: development-only Cloud SQL Auth Proxy on 127.0.0.1:13318.
> 3 connections / 9 SELECTs and minimal TypeORM initialization passed.
> Keep the proxy running; see the feature document for local restart/backup paths.


Status: prepared in the support feature branch; not activated or deployed.
The four support tables were created previously in development, but the current
CLI metadata-only connection check ended with ECONNRESET. This does not prove
that tables are absent or that production is down. DB settings match the existing
primary and document-development .env settings; no DB setting was overwritten.
Resolve/verify development connectivity before enabling the pilot. No repeated
network probes, schema re-creation or full application boot were performed.

## Channel identity

- Support phone: 0552610838 (international 972552610838).
- Support channel: 6402498a-34e2-4edf-a147-42713760915f.
- Documents stay on 73971d88-8e11-4f58-958c-7472129063e7.
- Both IDs were obtained from list_channels, not inferred from the phone number.

## Local preparation completed

The ignored backend/.env now contains the support channel, two previously supplied
test-phone candidates, and a local random OTP pepper. Existing shared Lychee API,
HMAC and document-channel settings were copied only when missing. Every existing
value and the original file prefix were preserved. Never expose these values.

These settings remain false:

```dotenv
SUPPORT_ENABLED=false
SUPPORT_SEND_ENABLED=false
SUPPORT_EMAIL_ENABLED=false
```

The backend's development allowlist is LYCHEE_SUPPORT_TEST_PHONES. An unlisted
sender is rejected before support persistence and before any development send.
The channel's live API-key permissions/access have not been validated by a send.
The base application has not been started by this task.

## Preconditions for a real test (approval pending)

1. Confirm connection to keepintax-dev and the four existing support tables.
   Never boot against production or a production copy; never use synchronize.
2. Run only the feature build for the test. Reserved local ports are backend 3018
   and frontend 4218; do not replace the primary checkout's 3000/4200 defaults.
   Disable unrelated scheduled tasks and boot seeds when preparing a local pilot.
3. Review the exact HTTPS test webhook URL before modifying the Lychee account.
   A temporary test callback can target the feature receiver directly; no change
   to the completed document channel is needed. If using the shared proxy instead,
   deploy its reviewed support-routing code only with explicit deployment approval.
4. Confirm the support-channel signing secret matches the receiver. Use
   LYCHEE_SUPPORT_WEBHOOK_SECRET if it differs from the existing shared secret.
   Enter/transfer secrets securely; never print provider responses containing them.
5. Limit the first test to the user-owned 0526204910. The second candidate
   0545401296 can be included later. Supplying a number earlier did not authorize
   sending messages to it. No other customer may enter the development pilot.
6. Only after approval, enable SUPPORT_ENABLED and SUPPORT_SEND_ENABLED in the
   test process. Keep email disabled for the first basic-support sequence.
   No published native automation is needed for this server-managed basic flow.

## Basic acceptance sequence

- Customer sends a greeting to 0552610838 -> category menu arrives.
- Customer selects 1 -> description prompt arrives.
- Customer describes a problem or attaches a non-sensitive image -> final
  acknowledgement promises a response within one business day.
- Confirm the conversation appears in the support Lychee inbox and can be seen
  by both agents. Confirm native assignment does not hide it from the other agent.
- Confirm support media is NOT imported into Drive/accounting document queues.
- Customer writes another message -> same case; no repeated opening questionnaire.
- Controlled synthetic idle test -> continuation/new-topic question on next inbound;
  new topic preserves the initial message and resets category.
- Confirm no changes in the document channel. Do not replay old document events.
- Restore test activation/callback configuration as agreed after the supervised run.

## Scope still requiring separate acceptance

- Native Lychee agent close/reopen actions are not yet synchronized into backend
  case state. Do not claim that marking a conversation closed in Lychee closes a
  support case until this is implemented/verified.
- Manual agent outbound activity in Lychee is not yet synchronized into the
  backend idle clock; automation-generated outgoing messages are recorded.
- An agent-facing trigger for requesting optional account verification is not
  exposed yet. The durable OTP engine and delivery hooks exist, but the basic
  pilot does not claim a complete customer identity journey or enable email.
- Customer text remains subject to the real WhatsApp messaging window at the
  shared provider text endpoint. No approved support template currently exists.
- Frontend builds passed; desktop/mobile visual acceptance is still manual.

## Delivery gates

No integration to local main without explicit integration approval. No main push
without personal testing of that exact current main revision plus explicit push
approval. A feature-branch push also requires user authorization. No production
schema, webhook change, automation activation or deployment was performed here.
Keep this worktree while the pilot/integration work is unfinished.
