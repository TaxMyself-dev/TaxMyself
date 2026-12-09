import { HttpContextToken } from '@angular/common/http';

/** Captured before a cache miss waits for Firebase. Never includes a token. */
export interface TransactionRequestIdentity {
  owner: string;
  clientId: string | null;
  businessNumber: string | null;
}

export const TRANSACTION_REQUEST_IDENTITY = new HttpContextToken<TransactionRequestIdentity | null>(() => null);
