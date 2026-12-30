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
// Apply to decoded paths, including redirects, without interpreting opaque tokens.
function unsubscribeDestination(url: URL) {
  return /unsubscribe/i.test(decodeURIComponent(url.pathname)) ||
    [...url.searchParams].some(([key, value]) =>
      /^unsubscribe$/i.test(key) || (/^(action|command|mode)$/i.test(key) && /^unsubscribe$/i.test(value)));
}
export function publicLink(value: string): URL {
  try {
    const u = new URL(value);
    if (
      value.length > 4096 ||
      u.protocol !== 'https:' ||
      unsubscribeDestination(u) ||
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
  const host = url.hostname.toLowerCase();
  if ((host === 'www.google.com' && /^\/maps(?:\/|$)/i.test(url.pathname)) ||
      (host === 'www.adobe.com' && /^\/products\/acrobat\/readstep2\.html$/i.test(url.pathname)))
    return {skip:'LINK_GENERIC_NAVIGATION'};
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

// Generic buttons require local evidence. A sender name or a query token alone
// should never turn an unrelated marketing link into a download.
function contextualAction(value: string, label: string, subject: string, before: string) {
  const name = label.trim();
  if (/^בלחיצה כאן[.!]?$/i.test(name)) {
    try {
      const url = new URL(value);
      if (url.hostname === 'files.ezcount.co.il' && /^\/front\/documents\/get\/[^/]+\/?$/i.test(url.pathname))
        return 'document';
    } catch { return; }
  }
  if (/^לצפי[י]?ה$/.test(name) && /ממתין עבורך מסמך חדש לקריאה/.test(subject))
    return 'document';
  if (!/^(?:לחצו? כאן|כאן|בלחיצה כאן)[.!]?$/.test(name)) return;
  if (/להוריד את קבלת המקור[?]?(?: לחצו)?$/.test(before)) return 'original';
  if (/לא מצליחים להוריד את המסמך[?]?(?: לחצו)?$/.test(before)) return 'backup';
  if (/לצפות ב(?:חשבונית|קבלה|מסמך)$/.test(before)) return 'document';
}

// Only the words immediately introducing this action may disambiguate a
// generic button. Never infer an exclusion from the sender or host alone.
function mailAction(label: string, preceding: string) {
  const clean = (s: string) => s.replace(/[\u200b-\u200f\u00ad]/g, '').replace(/\s+/g, ' ').trim();
  const name = clean(label);
  const generic = /^(?:לחץ כאן|לחצו כאן|כאן|לחצי כאן|click here)[.!]?$/i.test(name);
  const prompt = generic ? clean(preceding).slice(-150) : name.slice(-180);
  const action = prompt.replace(/(?:\s+(?:לחץ|לחצו|לחצי|click))?\s*(?:כאן|here)?[.!?:–— -]*$/i, '');
  if (/(?:לתרומה מהירה וקבלה מיידית|למעבר לרכישת כרטיסים|להצטרפות בשקל אחד(?: בלבד)?)$/i.test(action))
    return 'LINK_UNSAFE_ACTION';
  if (/(?:להסרה מ(?:רשימת התפוצה|המשך קבלת דברי פרסומת באמצעות דוא"ל)|להסיר את עצמכם מרשימת (?:תפוצה זו|התפוצה, אנא)|לבטל את הכרטיס בלחיצה|to unsubscribe|להסרה מרשימת התפוצה, אנא)$/i.test(action))
    return 'LINK_UNSAFE_ACTION';
  if (/^(?:view (?:this email )?in (?:your )?browser|לצפייה בדפדפן|הצג את האימייל הזה בדפדפן שלך)$/i.test(action) ||
      /(?:אם אינכם רואים מייל זה(?: אנא)?|לא ניתן לצפות במייל|קיבלתם את המייל מחבר\/ה|להתקנת תוכנת Adobe Reader|למילוי הסקר)$/i.test(action))
    return 'LINK_GENERIC_NAVIGATION';
}

// Never use tracker hosts to decide what a button means. Use the immediate
// instruction, and retain explicit document URLs and accounting actions.
function auxiliaryAction(label: string, before: string) {
  const name = label.replace(/[\u200b-\u200f\u00ad]/g, '').replace(/\s+/g, ' ').trim()
    .replace(/[\s\[(<\]]+$/, '');
  if (/(?:לצפייה בדפדפן|view in browser|אם אינכם רואים מייל זה לחצו כאן|לצפייה בתגובה|שעות קבלה וסניפים|קישור המשרה המקורי|מקור רשמי: דף משרות [^:]{1,60}|download cursor)$/i.test(name))
    return 'LINK_GENERIC_NAVIGATION';
  if (!/^(?:לחצו כאן|לחץ כאן|כאן|click here|להורדה)[.!]?$/i.test(name)) return;
  const prompt = before.replace(/[\u200b-\u200f]/g, '').trim().slice(-100)
    .replace(/(?:\s+(?:לחצו|לחץ|לחצ\/י))?[!?.,:–—\s|-]*$/, '');
  if (/(?:לשנות את הגדרות החשבון שלך|לערוך את פרטיך האישיים|למעבר לשאלה|להרשמה ולקבלת ההטבה|לפרטים והרשמה|להרשמה)$/.test(prompt))
    return 'LINK_UNSAFE_ACTION';
  if (/(?:לקבוצת הוואטסאפ [^.!?]{1,32}|קיבלתם אותו מחבר\/ה|להוריד את אפליקציית [^.!?]{1,28}|לתמיכה בכל נושא שהוא|לעיין בתנאים החדשים|לצפייה ישירה בהקלטה המלאה|לפירוט בכתבה|אנו עומדים לרשותך|let['’]s connect)$/i.test(prompt))
    return 'LINK_GENERIC_NAVIGATION';
}

export type LinkEdition = 'original' | 'copy';
function editionOf(label: string, intent?: string): LinkEdition | undefined {
  const text = label.replace(/\s+/g, ' ').trim();
  const original = intent === 'original' ||
    /(?:קבלת המקור|חשבונית (?:ה)?מקור|מסמך (?:ה)?מקור|מקור (?:ה)?(?:קבלה|חשבונית)|\boriginal (?:invoice|receipt|document)\b)/i.test(text);
  const copy = /(?:עותק|העתק) (?:של )?(?:ה)?(?:קבלה|חשבונית|מסמך)|\bcopy (?:of (?:the |your )?)?(?:receipt|invoice|document)\b/i.test(text);
  if (original !== copy) return original ? 'original' : 'copy';
}

export function extractDocumentLinks(message: EmailMessage) {
  type DiscoveredLink = { edition?: LinkEdition; path: string; url: string; label: string; skip?: string; deferred?: string };
  const found = new Map<string, DiscoveredLink>();
  const filtered = new Map<string, DiscoveredLink>();
  const unsafeUrls = new Set<string>();
  const subject =
    message.payload.headers?.find((h) => h.name?.toLowerCase() === 'subject')
      ?.value || '';
  const add = (value: string, label: string, context: string, nearby = '', before = '') => {
    // A blocked button can also occur in the text part as an opaque URL.
    if (/^(?:הסרה(?: מרשימת התפוצה)?|unsubscribe|remove me|ביטול כרטיס)$/i.test(label.trim())) {
      try {
        const href = publicLink(value).href;
        unsafeUrls.add(href);
        found.delete(href);
      } catch { /* Invalid URLs cannot enter the download queue. */ }
      return;
    }
    if (unsafeAction(label) || unrelatedAction(label)) return;
    const decision = classifyDiscoveredLink(value, label, nearby);
    const intent = contextualAction(value, label, context, before);
    if (intent && !decision.skip) {
      if (intent === 'backup') decision.deferred = 'LINK_BACKUP_ACTION';
      else delete decision.deferred;
    }
    if (
      !intent && !decision.skip && !decision.deferred && !explicitDocumentAction(label) &&
      !isDocumentCandidate({id:'',text:'',url:value,tag:'A'}) &&
      !(
        /click|view|open|לחצ|לחץ|כאן|צפייה|צפה|פתח/i.test(label) &&
        matchesAccountingDocumentKeyword(context)
      )
    )
      return;
    const edition = editionOf(label, intent);
    const action = mailAction(label, before) || (!edition && auxiliaryAction(label, before));
    if (action === 'LINK_UNSAFE_ACTION') decision.skip = action;
    else if (action && !isDocumentCandidate({id:'',text:'',url:value,tag:'A'}) &&
             !matchesAccountingDocumentKeyword(label) && !edition) decision.skip = action;
    if (edition && !decision.skip) delete decision.deferred;
    if (decision.skip) delete decision.deferred;
    try {
      const { skip, deferred } = decision;
      const url = publicLink(value).href;
      // An unsafe HTML action must also veto its plain-text alternative.
      if (skip === 'LINK_UNSAFE_ACTION') {
        unsafeUrls.add(url);
        found.delete(url);
      } else if (unsafeUrls.has(url)) return;
      if (skip && found.has(url)) return;
      if (!skip) filtered.delete(url);
      const destination = skip ? filtered : found;
      // A repeated URL may have appeared first with a weaker label in plain text.
      const previous = destination.get(url);
      if (edition === 'original' && !previous && destination === found && found.size >= 10) {
        // A newsletter footer must not fill the page before the original.
        const weak = [...found.values()].reverse().find(x => x.deferred === 'LINK_AMBIGUOUS_ACTION' && !x.edition);
        if (weak) found.delete(weak.url);
      }
      if ((previous && ((!previous.edition && edition) || (previous.deferred && !deferred))) ||
          (!previous && destination.size < 10))
        destination.set(url, {
          path: 'link:' + createHash('sha256').update(url).digest('hex'),
          url,
          label: label.slice(0, 160),
          ...(edition ? { edition } : {}),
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
        let preceding = '';
        const visit = (n: any, depth = 0) => {
          if (depth > 100) return;
          if (['script', 'style', 'noscript'].includes(n.tagName)) return;
          if (n.nodeName === '#text') {
            preceding = (preceding + ' ' + n.value.slice(-160)).slice(-160);
          }
          if (n.tagName === 'a') {
            const href = n.attrs?.find((a) => a.name === 'href')?.value;
            if (href) {
              const parent = n.parentNode;
              const siblings = ['p', 'span', 'strong', 'td', 'li'].includes(parent?.tagName)
                ? (parent.childNodes || []).filter((node: any) => node !== n && node.nodeName === '#text').map((node: any) => node.value).join(' ')
                : '';
              const before = preceding.replace(/[\u200b-\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
              add(href, text(n), subject, siblings, before);
            }
          }
          for (const child of n.childNodes || []) visit(child, depth + 1);
          if (n.tagName === 'a') preceding = '';
        };
        visit(root);
      } else
        for (const match of body.matchAll(/https:\/\/[^\s<>"']+/g)) {
          const index = match.index || 0;
          add(
            match[0].replace(/[\]).,;]+$/, ''),
            body.slice(Math.max(0, index - 80), index).trim(),
            subject,
          );
        }
    }
    for (const child of part.parts || []) walk(child, depth + 1);
  };
  walk(message.payload, 0);
  const links = [...found.values()];
  if (links.some(link => link.edition === 'original')) {
    for (const link of links) {
      if (link.edition === 'copy') link.deferred = 'LINK_COPY_FALLBACK';
    }
    const rank = (link: DiscoveredLink) => {
      if (link.edition !== 'original') return link.edition === 'copy' ? 3 : 2;
      return link.url.startsWith('https://www.jgive.com/download_invoice/') ? 0 : 1;
    };
    links.sort((a,b) => rank(a) - rank(b));
  }
  return [...links, ...filtered.values()];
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
    (c) => /original|מקור/i.test(c.text) && !/copy|העתק|עותק/i.test(c.text),
  );
  if (original.length === 1) return original[0].id;
  return safe.length === 1 ? safe[0].id : null;
}

export function isDocumentCandidate(candidate: LinkCandidate): boolean {
  if (classifyDiscoveredLink(candidate.url || '', candidate.text).skip || /^(?:(?:קישור ל)?דף הבית(?:\s|$)|(?:link to )?(?:the )?home ?page\b)/i.test(candidate.text.trim())) return false;
  if (candidate.url) {
    try {
      if (unsubscribeDestination(new URL(candidate.url, 'https://relative.example'))) return false;
    } catch { return false; }
  }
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
