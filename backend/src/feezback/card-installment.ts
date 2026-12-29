export interface CardInstallment {
  installmentNumber: number;
  installmentCount: number;
}

// The provider can send transactionDetails as a label or as a JSON object.
// Only the explicit payment description is trusted, never arbitrary JSON values.
function description(details: unknown): string {
  if (typeof details === 'string') {
    const text = details.trim();
    if (!text.startsWith('{')) return text;
    try { details = JSON.parse(text); } catch { return ''; }
  }
  const label = (details as { dealDescription?: unknown } | null)?.dealDescription;
  return typeof label === 'string' ? label.trim() : '';
}

export function parseCardInstallment(details: unknown): CardInstallment | null {
  const label = description(details).normalize('NFKC')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/\s+/gu, ' ');
  // Anchor both ends to avoid cancellations, free text and date substrings.
  const match = /^(?:עסקה בתשלומים[.,: ־–—-]+)?תשלום (?:מספר |מס['׳]? )?(\d{1,6}) *(?:מתוך|מ *[-־–—]?|\/) *(\d{1,6})[.]?$/u.exec(label);
  if (!match) return null;
  const installmentNumber = Number(match[1]);
  const installmentCount = Number(match[2]);
  return installmentCount > 1 && installmentNumber >= 1 && installmentNumber <= installmentCount
    ? { installmentNumber, installmentCount } : null;
}
