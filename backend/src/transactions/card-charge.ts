export const MONTHLY_CARD_CHARGE = 'חיוב אשראי חודשי';

export function hasDebitCardEvidence(merchant: string, note?: string | null): boolean {
  return [merchant, note].some(text => Boolean(text && /(?<![\p{L}\p{N}])(?:דביט|דיירקט|דירקט|debit|direct\s+card|card\s+direct|חיוב\s+(?:מיידי|מידי|ישיר))(?![\p{L}\p{N}])/iu.test(text)));
}
