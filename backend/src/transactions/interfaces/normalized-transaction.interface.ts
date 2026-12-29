export interface NormalizedTransaction {
  externalTransactionId: string;
  /**
   * Original transaction/purchase identifier supplied by the bank/ASPSP.
   * May repeat across distinct installments; never sufficient for dedup alone.
   * Ingestion-only metadata: it is intentionally not persisted in the cache.
   * Feezback V2 can emit two transactionIds for one ASPSP transaction.
   */
  providerOriginalId?: string | null;
  /** Used only to choose the V1-compatible canonical row during provider dedup. */
  providerEntryReference?: string | null;
  /**
   * ISO timestamp captured immediately after the Feezback HTTP response resolves.
   * Ingestion-only metadata used in duplicate alerts; it is not persisted.
   */
  providerResponseReceivedAt?: string | null;
  /** Ingestion-only comparison date. Cards require valueDate; null disables
   * provider dedup. Legacy callers without this field use transactionDate. */
  providerDedupDate?: Date | null;
  merchantName: string;
  amount: number;
  currency: string | null;
  originalAmount?: number;
  originalCurrency?: string;
  transactionDate: Date;
  /** Source dates stay separate from the day used in cashflow. */
  purchaseDate?: Date | null;
  chargeDate?: Date | null;
  installmentNumber?: number | null;
  installmentCount?: number | null;
  installmentSeriesKey?: string | null;
  paymentDate: Date | null;
  paymentIdentifier: string | null;
  sourceRecordId?: number | null;
  billId: number | null;
  billName: string | null;
  businessNumber: string | null;
  note: string | null;
}
