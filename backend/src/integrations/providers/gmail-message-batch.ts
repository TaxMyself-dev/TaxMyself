import { EmailProviderError } from './email-provider.error';
import { randomUUID } from 'node:crypto';

export function gmailBatchBody(ids: readonly string[], metadata = false) {
  if (ids.length < 2 || ids.length > 50 || new Set(ids).size !== ids.length || ids.some(id => !/^[A-Za-z0-9_-]+$/.test(id))) throw new Error('GMAIL_BATCH_INVALID_IDS');
  const boundary = 'mail_' + randomUUID();
  const body = ids.map((id, index) => [
    '--' + boundary, 'Content-Type: application/http', 'Content-ID: <msg-' + index + '>', '',
    'GET /gmail/v1/users/me/messages/' + id + (metadata ? '?format=metadata' : '?format=full') + ' HTTP/1.1', '', '',
  ].join('\r\n')).join('') + '--' + boundary + '--\r\n';
  return { base64: Buffer.from(body).toString('base64'), content_type: 'multipart/mixed; boundary=' + boundary };
}

export function parseGmailMessageBatch(ids: readonly string[], contentType: string, body: string, metadata = false) {
  const found = new Map<string, Record<string, any>>();
  if (!/^multipart\/mixed\b/i.test(contentType)) return found;
  const boundary = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const marker = boundary?.[1] || boundary?.[2];
  if (!marker || !body.includes('--' + marker + '--')) return found;
  const seen = new Set<number>();
  for (const part of body.split('--' + marker).slice(1)) {
    const match = /(?:^|\r?\n)Content-ID:\s*<response-msg-(\d+)>/i.exec(part.split(/\r?\n\r?\n/, 1)[0]);
    if (!match) continue;
    const index = Number(match[1]), id = ids[index];
    if (!id) continue;
    if (seen.has(index)) { found.delete(id); continue; }
    seen.add(index);
    const status = /(?:^|\r?\n)HTTP\/1\.[01] (\d+)\b/.exec(part);
    if (status?.[1] === '429' || (status?.[1] === '403' && /(?:userRateLimitExceeded|rateLimitExceeded|quotaExceeded)/i.test(part)))
      throw new EmailProviderError('RATE_LIMIT');
    if (status?.[1] === '401') throw new EmailProviderError('AUTH');
    if (status?.[1] !== '200') continue;
    const http = part.slice(status.index + status[0].length);
    const separator = /\r?\n\r?\n/.exec(http);
    if (!separator) continue;
    try {
      const data = JSON.parse(http.slice(separator.index + separator[0].length));
      if (data?.id === id && typeof data.threadId === 'string' && Array.isArray(data.payload?.headers) && (metadata ? plainTextOnly(data.payload) : completeMime(data.payload))) found.set(id, data);
    } catch { /* Fall back for this message if its part was not readable. */ }
  }
  return found;
}

function completeMime(part: any, depth = 0): boolean {
  if (depth > 30 || !part || typeof part.mimeType !== 'string' || !Number.isInteger(part.body?.size) || part.body.size < 0) return false;
  if (part.headers !== undefined && (!Array.isArray(part.headers) || part.headers.some(header => typeof header?.name !== 'string' || typeof header.value !== 'string'))) return false;
  if (part.parts !== undefined && (!Array.isArray(part.parts) || !part.parts.every(child => completeMime(child, depth + 1)))) return false;
  if (part.mimeType.toLowerCase().startsWith('multipart/')) return !!part.parts?.length;
  return Boolean(part.parts?.length || part.body.size === 0 ||
    (typeof part.body.attachmentId === 'string' && part.body.attachmentId) ||
    (typeof part.body.data === 'string' && /^[A-Za-z0-9_=-]+$/.test(part.body.data) && Buffer.byteLength(part.body.data, 'base64url') === part.body.size));
}

// A search miss alone cannot exclude a document. Only an explicit, unambiguous
// single text body is a negative. Never treat a multipart header as a leaf.
export function plainTextOnly(part: any): boolean {
  if (!Array.isArray(part?.headers) || part.filename || part.parts?.length || part.body?.attachmentId) return false;
  if (part.mimeType && !/^text\/(plain|html)$/i.test(part.mimeType)) return false;
  let count = 0;
  for (const h of part.headers) {
    if (typeof h?.name !== 'string' || typeof h.value !== 'string') return false;
    if (/^(content-disposition|content-id|content-location|x-attachment-id)$/i.test(h.name.trim())) return false;
    if (h.name.trim().toLowerCase() === 'content-type') {
      if (!/^text\/(plain|html)(?:\s*;\s*charset=(?:[a-z0-9._-]+|"[a-z0-9._-]+"))?$/i.test(h.value.trim())) return false;
      count++;
    }
  }
  return count === 1;
}
