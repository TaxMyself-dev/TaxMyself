# Native Lychee support pilot

Status: two drafts created, disabled and not published. No real messages sent.
The support process runs in Lychee; do not start Keepintax workers or enable the
removed backend workflow for this pilot.

## Prepared configuration

Support number: 0552610838. Select its channel, not the document number.
Open Lychee's automation screen and find:

- תמיכת Keepintax — קליטת פנייה והעברה לנציג
- תמיכת Keepintax — סימון פנייה כסגורה

Review the category buttons, description prompt, final one-business-day
acknowledgment and unassigned handoff. Three native field definitions already
exist. The manual close operation sets the support status field; ordinary UI
close/reopen synchronization is not yet verified.

## Before publishing

1. Use Lychee's no-send simulator to exercise all category branches and the
   description continuation. The MCP simulator currently stops at the buttons
   despite the supplied simulated answers; do not infer success from draft lint.
2. Inspect the native elapsed-time condition and test previous customer activity
   and recent agent activity. Keep all activity tracking in Lychee; do not add a
   Keepintax support-state service as a fallback.
3. Check how closing/reopening a conversation affects the native status field.
4. From the two personal admin logins, verify shared visibility after assigning
   a designated test conversation to one agent, then transfer it back.
5. Confirm no support callback points at the document importer. No callback was
   changed by this task; preserve the working document channel configuration.
6. If any change is needed, keep it in the support draft, rerun its affected
   checks and show the exact resulting flow before activation.

UI tooling was unavailable during implementation. Screens/live checks are still
required; no draft is claimed production-ready on structural checks alone.

## Controlled phone test

After explicit activation approval, use a designated test phone (0526204910 or
0545401296 were supplied earlier) and restrict the pilot to that phone through
Lychee's verified native controls. Prior provision of a phone number is not
permission to send to it. No WhatsApp templates or proactive idle messages are
part of the draft. Review the actual publication impact before enabling it.

Customer path: website button opens WhatsApp; customer sends; category choice;
description or reference to the previous description; final acknowledgment;
human handoff. Test old/open and closed conversations as well as a new contact.
Verify attachments stay in the support inbox and never enter Drive/accounting.

No automatic account identity verification is connected. Staff must follow an
approved verification process before sharing personal information. Identity
integration is separate from native conversation management.

No main integration/push, production deployment, support-table drop or document
callback change is authorized by this pilot procedure. See
[current design](whatsapp-support.md) for exact evidence and remaining gaps.
