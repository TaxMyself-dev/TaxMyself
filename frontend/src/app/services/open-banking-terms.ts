/** Must match the immutable published document and the server's accepted version. */
export const OPEN_BANKING_TERMS_VERSION = 'open-banking-2026-12-25-v1';
export interface OpenBankingTermsAcceptance {
  accepted: true;
  version: string;
}

/** Transient Router extras.info only. Never persist acceptance in history or storage. */
export class BankingConsentNavigation {
  readonly version = OPEN_BANKING_TERMS_VERSION;
  constructor(readonly ownerId: string) {}
}
