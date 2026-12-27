# Onboarding demo provider

## Purpose
Simulate owner-authorized bank and mailbox connections for webinar accounts.

## Key files
The provider component renders the choices returned by the demo API.
The connector service and demo page handle the return to setup.

## Main flows
An includedWithAccount card appears with its account in the choice and review
labels. Approval adds both source IDs to the selection. Replacing the account
selection removes its bundled card while preserving separate Max selections.
Only independent cards appear under Max. Return after server verification.

The routed page fills the workspace and centers a scrollable Gmail panel.
The Google account screen shows one masked identity. Continue opens consent,
and only approval submits the primary mailbox key. Actions use black buttons.
Approval shows a centered connecting panel until both four seconds and server
verification have completed. Settings displays Outlook disabled beside Gmail.
The app shell gives the mail flow the available height below navigation.
No simulated failure menu is exposed during mailbox selection or consent.
Masked mailbox labels are display-only. The API receives the original mailbox
key. The bank flow prompts for the displayed code and needs no personal ID.

## Related topics
See [setup](../agent-setup/AGENTS.md) and [demo data](../../../../../backend/src/demo-data/AGENTS.md).
