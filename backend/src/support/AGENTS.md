# WhatsApp customer support

This module owns support decisions, persistence and scoped email OTP. It MUST NOT create a second Lychee
webhook, API client or media downloader. Those are owned by the shared WhatsApp
integration in codex/whatsapp-integration.

The four support tables were approved and created in keepintax-dev on 2026-10-28.
Use scripts/migrate-support.js --apply-dev; never TypeORM synchronize. Do not touch
production or boot the full app for schema work. SupportModule is imported through the existing LycheeModule. LycheeSupportService
uses the common signed controller and shared transport; its immediate/polling
worker is gated by SUPPORT_ENABLED and SUPPORT_SEND_ENABLED. Both default off;
email also defaults off. No real sends or app boot for agent verification.
Shared ingress must deduplicate events and revalidate current case/lease before
network dispatch. OTP verify must receive a stable provider event key, not an
ordinary apply(MESSAGE) beforehand. Never persist or log OTP text.
Verification results must come from a server-side OTP validator, never customer
text or a client-provided verified flag. Account-specific data remains blocked
until verification succeeds. Never route attachments to accounting by MIME type.

SupportConversationAdapter.receive decisions run under the case row lock. Branch
on explicit route; NEEDS_VERIFICATION remains support-owned and must never fall
through into document intake. SupportOutboxDispatcher needs an injected common
sender, is disabled by default and has no timer. requireOpenWindow must be honored
by the common sender against actual last customer activity. No second API client.

Separate support channel is configured by LYCHEE_SUPPORT_CHANNEL_ID and must differ
from LYCHEE_CHANNEL_ID. Support attachments never enter document queues. In dev,
LYCHEE_SUPPORT_TEST_PHONES is required at intake and send boundaries. Proxy support
replies bypass accounting prompt ownership; never add a production fallback on
support dev failure. Native Lychee UI closure/verification actions remain separate
acceptance items, not inferred from the backend state machine.
