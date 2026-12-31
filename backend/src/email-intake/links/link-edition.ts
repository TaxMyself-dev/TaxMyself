import { createHash } from 'crypto';
import { extractPdfText } from '../../integrations/utils/pdf-text-extraction.util';
import type { LinkEdition } from './link-policy';

// A button is only a hint. Compare the entire single-page text, including
// identifiers and amounts, replacing only the one isolated edition marker.
export function receiptEdition(text: string, hint: LinkEdition) {
  if (text.length < 80 || text.length >= 18000) return;
  const normalized = text.replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
  if (!/(?:קבלה|הלבק|חשבונית|תינובש)/.test(normalized) ||
      new Set(normalized.match(/\d{5,}/g)).size < 2) return;
  const markers = normalized.match(/(?<![\p{L}\p{N}])(?:מקור|רוקמ|עותק|קתוע|העתק|קתעה)(?![\p{L}\p{N}])/gu);
  if (markers?.length !== 1) return;
  const kind = /^(מקור|רוקמ)$/.test(markers[0]) ? 'original' : 'copy';
  if (kind !== hint) return;
  const fingerprint = createHash('sha256').update(normalized.replace(markers[0], '\0')).digest('hex');
  return { kind, fingerprint };
}

export async function inspectEdition(content: Buffer, hint: unknown) {
  if (hint !== 'original' && hint !== 'copy') return;
  try {
    const parsed = await extractPdfText(content);
    if (parsed.outcome === 'EXTRACTED' && parsed.pages === 1)
      return receiptEdition(parsed.text, hint);
  } catch {
    // Optional comparison must never block normal retention.
    return;
  }
}
