# WhatsApp customer support

This module owns support decisions, persistence and scoped email OTP. It MUST NOT create a second Lychee
webhook, API client or media downloader. Those are owned by the shared WhatsApp
integration in codex/whatsapp-integration.

The four support tables were approved and created in keepintax-dev on 2026-10-28.
Use scripts/migrate-support.js --apply-dev; never TypeORM synchronize. Do not touch
production or boot the full app for schema work. SupportModule has no controllers
or workers and is not imported into AppModule. Email sending defaults off.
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
