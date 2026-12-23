// Feezback can repeat the purchase's FX fields on the separately billed fee.
export function isCardFxFee(label: unknown): boolean {
  return typeof label === 'string' &&
    /^עמלת\s+עסקאות\s+מט["״']?ח\s+בחו["״']?ל$/u.test(label.trim());
}
