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

## Related topics
See [setup](../agent-setup/AGENTS.md) and [demo data](../../../../../backend/src/demo-data/AGENTS.md).
