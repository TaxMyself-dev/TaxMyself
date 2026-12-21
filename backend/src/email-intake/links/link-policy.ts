import { createHash } from 'crypto';
import { parse } from 'parse5';
import {
  EmailMessage,
  EmailPart,
} from '../../integrations/providers/email-provider';
import { matchesAccountingDocumentKeyword } from '../../integrations/utils/accounting-document-keywords.util';

export const LINK_MAX_BYTES = 10 * 1024 * 1024;
export const LINK_TIMEOUT_MS = 45_000;
export const LINK_MODEL_BUDGET_USD = 0.01;
export type LinkReason =
  | 'LINK_ACCESS_REQUIRED'
  | 'LINK_EXPIRED'
  | 'LINK_INVALID_FILE'
  | 'LINK_UNSAFE_DESTINATION'
  | 'LINK_DOWNLOAD_UNAVAILABLE'
  | 'LINK_BUDGET_EXHAUSTED'
  | 'LINK_BROWSER_UNAVAILABLE'
  | 'LINK_MANUAL_REQUIRED'
  | 'LINK_ATTEMPT_INTERRUPTED';
export class LinkDownloadError extends Error {
  constructor(readonly code: LinkReason) {
    super(code);
  }
}
export interface LinkCandidate {
  id: string;
  text: string;
  url?: string;
  tag: string;
}
export const unsafeAction = (text: string) =>
  /delete|remove|unsubscribe|\bpay(?:ment)?\b|checkout|purchase|מחיק|תשלום|הסרה|רכישה/i.test(
    text,
  );
const explicitDocumentAction = (text: string) =>
  /download|original|invoice|receipt|document|\bpdf\b|הורד|הורדה|הורדת|מקור|חשבונית|קבלה|מסמך/i.test(
    text,
  );
export const documentAction = (text: string) => explicitDocumentAction(text) || /לצפייה/i.test(text);
export const unrelatedAction = (text: string) =>
  /catalog|newsletter|privacy|terms of use|download (?:our )?app|קטלוג|אפליקציה|מדיניות|תנאי שימוש|sign in|log in/i.test(
    text,
  );
export function publicLink(value: string): URL {
  try {
    const u = new URL(value);
    if (
      value.length > 4096 ||
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      (u.port && u.port !== '443') ||
      !u.hostname.includes('.') ||
      /(?:^|\.)(localhost|local|internal|test|invalid)$/i.test(u.hostname)
    )
      throw Error();
    u.hash = '';
    return u;
  } catch {
    throw new LinkDownloadError('LINK_UNSAFE_DESTINATION');
  }
}
const text = (n: any, depth = 0): string =>
  depth > 100
    ? ''
    : n.nodeName === '#text'
    ? n.value
    : (n.childNodes || []).map((child) => text(child, depth + 1)).join(' ');
export type NonDocumentLinkReason = 'LINK_APP_LISTING' | 'LINK_SOCIAL_PROFILE';
// Exact hosts and narrowly recognized paths only. Uncertain URLs stay eligible.
export function nonDocumentLinkReason(value: string): NonDocumentLinkReason | undefined {
  let u: URL;
  try { u = new URL(value); } catch { return undefined; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return undefined;
  const h = u.hostname.toLowerCase();
  if (h === 'play.google.com' && /^\/store\/apps\/details\/?$/.test(u.pathname) && u.searchParams.has('id')) return 'LINK_APP_LISTING';
  if (h === 'apps.apple.com' && /^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id\d+\/?$/.test(u.pathname) && !u.search) return 'LINK_APP_LISTING';
  if (u.search || u.hash || /\.(?:pdf|xml|csv|zip|docx?|xlsx?|png|jpe?g)\/?$/i.test(u.pathname)) return undefined;
  if (['linkedin.com', 'www.linkedin.com'].includes(h) && /^\/(?:company|in)\/[a-z0-9_.-]+\/?$/i.test(u.pathname)) return 'LINK_SOCIAL_PROFILE';
  if (['facebook.com', 'www.facebook.com', 'instagram.com', 'www.instagram.com'].includes(h) && /^\/[a-z0-9_.-]+\/?$/i.test(u.pathname) && !/^\/(?:l\.php|share|sharer|redirect|reel|p|stories|download|documents?|files?)\/?$/i.test(u.pathname)) return 'LINK_SOCIAL_PROFILE';
  return undefined;
}

export function classifyDiscoveredLink(value: string, label: string, context = ''): { skip?: string; deferred?: string } {
  const known = nonDocumentLinkReason(value);
  if (known) return { skip: known };
  let url: URL;
  try { url = new URL(value); } catch { return {}; }
  const name = label.trim().replace(/\s+/g, ' ');
  const path = url.pathname;
  const genericContext = !/\/(?:redirect|download|files?|documents?)(?:\/|$)/i.test(path);
  if (/\.(?:png|jpe?g|gif|webp|svg|ico)$/i.test(path) && !url.search) return { skip: 'LINK_IMAGE_ASSET' };
  if (/\.(?:pdf|xml|zip|docx?|xlsx?)$/i.test(path) || /\/documents?\/(?:view|download)(?:\/|$)/i.test(path)) return {};
  if (/\b(?:download|view|open)\s+(?:your\s+|the\s+)?(?:invoice|receipt|document|pdf)\b|(?:הורדת|להורדת|לצפייה ב)\s*(?:ה?מסמך|ה?חשבונית|ה?קבלה)/i.test(name)) return {};
  if (/^(?:help center|support site|documentation|contact (?:us|support)|learn more about your workspace invoice and charges|מרכז העזרה|תיעוד|צור קשר)$/i.test(name) ||
      (/^(?:support|help|docs|knowledge)\./i.test(url.hostname) && !url.search && !/\/(?:redirect|download|files?)(?:\/|$)/i.test(path))) return { skip: 'LINK_HELP_OR_DOCUMENTATION' };
  if (/^(?:home(?:page)?|(?:link to )?(?:the )?home ?page\b.*|(?:קישור ל)?דף הבית(?:\s.*)?)$/i.test(name) ||
      (path === '/' && !url.search && /^(?:auth|login)\./i.test(url.hostname) && !/^(?:לחצו כאן|click here|להורדה)$/i.test(name))) return { skip: 'LINK_GENERIC_NAVIGATION' };
  if (/^(?:shop now|claim (?:your|my) .+ deal|לקנייה עכשיו)$/i.test(name)) return { skip: 'LINK_MARKETING' };
  if (/^(?:click here|לחצו? כאן|כאן|לחצי כאן)[.!]?$/i.test(name) &&
      !matchesAccountingDocumentKeyword(context)) return { deferred: 'LINK_AMBIGUOUS_ACTION' };
  return {};
}

export function extractDocumentLinks(message: EmailMessage) {
  type DiscoveredLink = { path: string; url: string; label: string; skip?: string; deferred?: string };
  const found = new Map<string, DiscoveredLink>();
  const filtered = new Map<string, DiscoveredLink>();
  const subject =
    message.payload.headers?.find((h) => h.name?.toLowerCase() === 'subject')
      ?.value || '';
  const add = (value: string, label: string, context: string, nearby = '') => {
    if (unsafeAction(label) || unrelatedAction(label)) return;
    const decision = classifyDiscoveredLink(value, label, nearby);
    if (
      !decision.skip && !decision.deferred && !explicitDocumentAction(label) &&
      !isDocumentCandidate({id:'',text:'',url:value,tag:'A'}) &&
      !(
        /click|view|open|לחצ|לחץ|כאן|צפייה|צפה|פתח/i.test(label) &&
        matchesAccountingDocumentKeyword(context)
      )
    )
      return;
    try {
      const { skip, deferred } = decision;
      const url = publicLink(value).href;
      const destination = skip ? filtered : found;
      if (!destination.has(url) && destination.size < 10)
        destination.set(url, {
          path: 'link:' + createHash('sha256').update(url).digest('hex'),
          url,
          label: label.slice(0, 160),
          ...(skip ? { skip } : {}),
          ...(deferred ? { deferred } : {}),
        });
    } catch {
      /* Unsupported schemes are never queued or opened. */
    }
  };
  let remaining = 256 * 1024;
  const walk = (part: EmailPart, depth: number) => {
    if (depth > 20 || remaining <= 0) return;
    if (
      !part.filename &&
      part.body?.data &&
      ['text/html', 'text/plain'].includes(part.mimeType?.toLowerCase())
    ) {
      const bytes = Buffer.from(part.body.data.slice(0, 350000), 'base64url');
      const body = bytes.subarray(0, remaining).toString('utf8');
      remaining -= bytes.length;
      if (part.mimeType.toLowerCase() === 'text/html') {
        const root = parse(body);
        const visit = (n: any, depth = 0) => {
          if (depth > 100) return;
          if (['script', 'style', 'noscript'].includes(n.tagName)) return;
          if (n.tagName === 'a') {
            const href = n.attrs?.find((a) => a.name === 'href')?.value;
            if (href) {
              const parent = n.parentNode;
              const siblings = ['p', 'span', 'strong', 'td', 'li'].includes(parent?.tagName)
                ? (parent.childNodes || []).filter((node: any) => node !== n && node.nodeName === '#text').map((node: any) => node.value).join(' ')
                : '';
              add(href, text(n), subject, siblings);
            }
          }
          for (const child of n.childNodes || []) visit(child, depth + 1);
        };
        visit(root);
      } else
        for (const match of body.matchAll(/https:\/\/[^\s<>"']+/g)) {
          const index = match.index || 0;
          add(
            match[0].replace(/[).,;]+$/, ''),
            body.slice(Math.max(0, index - 80), index).trim(),
            subject,
          );
        }
    }
    for (const child of part.parts || []) walk(child, depth + 1);
  };
  walk(message.payload, 0);
  return [...found.values(), ...filtered.values()];
}
export function chooseDeterministically(
  candidates: LinkCandidate[],
): string | null {
  const safe = candidates.filter(
    (c) =>
      !unsafeAction(c.text) &&
      !unrelatedAction(c.text) &&
      isDocumentCandidate(c),
  );
  const original = safe.filter(
    (c) => /original|מקור/i.test(c.text) && !/copy|העתק/i.test(c.text),
  );
  if (original.length === 1) return original[0].id;
  return safe.length === 1 ? safe[0].id : null;
}

export function isDocumentCandidate(candidate: LinkCandidate): boolean {
  if (classifyDiscoveredLink(candidate.url || '', candidate.text).skip || /^(?:(?:קישור ל)?דף הבית(?:\s|$)|(?:link to )?(?:the )?home ?page\b)/i.test(candidate.text.trim())) return false;
  if (documentAction(candidate.text)) return true;
  // Hostnames and signed query tokens are not evidence that a link is a document.
  // In particular a "back to all scenarios" link on an invoice-named host must
  // never take precedence over a JavaScript download button.
  try {
    const pathname = decodeURIComponent(
      new URL(candidate.url, 'https://relative.example').pathname,
    );
    return (
      matchesAccountingDocumentKeyword(pathname) || /\.pdf$/i.test(pathname)
    );
  } catch {
    return false;
  }
}
