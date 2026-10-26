# WhatsApp customer support

This module owns support flow decisions only. It MUST NOT create a second Lychee
webhook, API client or media downloader. Those are owned by the shared WhatsApp
integration in codex/whatsapp-integration.

No runtime registration, outbound messaging or database writes are enabled in
this checkpoint. The pure flow is not a durable ticket store. An adapter must
persist state and deduplicate events transactionally before dispatching effects.
Verification results must come from a server-side OTP validator, never customer
text or a client-provided verified flag. Account-specific data remains blocked
until verification succeeds. Never route attachments to accounting by MIME type.
