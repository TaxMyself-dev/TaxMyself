# WhatsApp support — Lychee-owned workflow

## Current architecture

Customer support is managed in Lychee, per Elazar's explicit decision on
2026-12-09. Keepintax only renders the website button opening WhatsApp number
0552610838 (972552610838). The customer must send the prepared greeting.

No backend support state machine, support webhook routing, polling worker,
case/event/outbox store or support-specific OTP service remains. Shared document
Lychee integration, mail wrapper and document proxy match verified main snapshot
88f1e8afc57e46e78dfddaded31d7f3feaaaedf5 exactly. The document channel remains
73971d88-8e11-4f58-958c-7472129063e7; support is a separate channel
6402498a-34e2-4edf-a147-42713760915f.

The four previously created development support tables were not dropped, queried
for content or migrated during cleanup. Their migration/creation scripts were
removed from this feature, and runtime code no longer uses them. A database drop
is a separate explicitly approved operation. No production database changes.

## Native configuration created

Three custom field definitions on the support channel only:

| Key | Purpose |
| --- | --- |
| support_category | Bug, product-usage or professional question |
| support_description | Description collected in WhatsApp |
| support_status | Collecting details, waiting for agent or closed |

Two disabled native automation drafts:

- Intake: `3dfbaf92-c4d5-48cc-8de3-27fa0214f06b`,
  `תמיכת Keepintax — קליטת פנייה והעברה לנציג`.
- Manual close status: `a36a3db9-9e99-435c-9664-8db0f0ccf724`,
  `תמיכת Keepintax — סימון פנייה כסגורה`.

Read-back snapshots are [intake](lychee-intake.draft.json) and
[manual closure](lychee-close.draft.json). They are review/configuration artifacts,
not application runtime code or a second source of support history. Lychee is the
runtime owner. No agent/AI classifier, outbound campaign, callback, credential,
publication or activation change was made.

The intake draft checks its native collection tag, opens a category menu for a
new customer, saves category and description, then acknowledges receipt and
hands off without assigning a named agent. The acknowledgment promises one
business day, Sunday–Thursday excluding holidays; it does not claim a verified
automatic business-day deadline calculation. Existing messages stay in Lychee.
A customer who already described the issue can answer that the description is
above rather than repeating it. Screenshots stay in the support conversation;
there is no Keepintax media import on this channel.

Existing status and the native since_last_inbound condition lead to the
follow-up/new-topic menu. The manual close draft only sets support_status to
closed and removes pending/collection tags; it does not send a message.

## Verification and publication limits

Both final drafts read back enabled=false. Native structural validation reports
no blocking issues or warnings. The close draft initially lacked an entry node;
that blocker was reviewed and corrected before final read-back.

The no-send intake simulation reached the category menu and proposed the expected
native field/tag actions. The published test_automation input contract does not
specify answer value shapes. A bounded diagnostic sample using string, port and
type/value forms did not advance simulated button answers; all results stopped
at the menu. Do not report category continuations, acknowledgment or handoff as
runtime-tested. Manual-close simulation completed its two non-trigger steps,
proposed all three expected changes, and returned sends_nothing=true.

Sanitized evidence is [draft verification](lychee-draft-verification.json).
Neither simulation sent messages nor changed contact values.

The following native acceptance checks remain before activation:

1. Button branches, description, media-only replies, timeout cleanup and final
   acknowledgment order, including no restart during an active collection.
2. Whether since_last_inbound refers to the previous inbound when a new message
   starts a run. It is not documented as measuring agent outbound activity, so
   the agreed last-message-from-either-side behavior is NOT verified.
3. Ordinary close/reopen UI behavior. The current draft uses a native manual
   status action, not a verified hook into the ordinary close button.
4. Both personal admin logins must see a designated test conversation after it
   is assigned to the other admin. Admin role alone does not prove this.

Browser and Windows UI tooling failed to initialize with 'failed to write kernel
assets', preventing those UI checks. No backend fallback will be rebuilt for
these gaps. Resolve them within Lychee, and review the resulting behavior before
publishing. See [pilot procedure](live-test.md).

Account-specific identity verification is not currently wired. Removing the
unused support OTP module does not authorize disclosure of personal account
information. Any future minimal account-verification integration must have an
explicit contract and scope; no duplicate case/history store is required for
native conversation management.

## Code verification — removal revision

- `npm.cmd test -- --runInBand --silent lychee-webhook.controller.spec.ts lychee-prompt.transport.spec.ts lychee-intake.service.spec.ts lychee-notification.service.spec.ts`:
  2 matching suites / 61 tests passed; the latter two selectors did not match
  filenames. Corrected follow-up command below covers the intended consumers.
- `npm.cmd test -- --runInBand --silent lychee-intake.spec.ts lychee-notification.spec.ts`:
  2 suites / 96 tests passed. Mocked boundaries, no live sends or worker boot.
- `node --test proxy/lychee-webhook.test.js`: 25 tests passed.
- `npm.cmd run build` in backend: passed.
- `git diff 88f1e8afc57e46e78dfddaded31d7f3feaaaedf5 --exit-code -- backend/src/whatsapp backend/src/mail proxy/lychee-webhook.js`: exit 0.
- `rg` found no support table/module/sender/enable-setting references in backend
  source, scripts or proxy. `git diff --check`: passed.
- Frontend unchanged in this removal; reuse the earlier successful frontend build
  recorded in Git history. No repeated frontend build or visual acceptance here.
- No main integration, push, deployment or full application startup.

## Local environment

Obsolete LYCHEE_SUPPORT_* and support enable/email/OTP settings were removed only
from the ignored support-worktree .env after a verified private backup under
%USERPROFILE%/.codex/private-backups/whatsapp-support/. Shared document settings
and the verified local development DB proxy settings were preserved. Native
support does not depend on the local backend or DB proxy running. The generic
read-only `backend/scripts/diagnose-dev-db.cjs` remains as an operational aid.

The DB proxy is development-only on 127.0.0.1:13318; its signed Google binary and
local restart helper live outside Git. It addresses the observed direct-route
connection failures without claiming their exact network root cause. Previous
backend implementation and DB investigation details are retained in Git history.
