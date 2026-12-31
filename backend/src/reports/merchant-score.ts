import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { normalizeSupplierName, normalizeSupplierTaxId } from '../shared/supplier-identity.util';

type Name = string | null | undefined;
type Identity = { supplierId?: Name; merchantTaxId?: Name };
export interface MerchantScorer {
  (business: Name, supplier: Name, merchant: Name, identity?: Identity): number;
  conflicts?(business: Name, supplier: Name, merchant: Name): boolean;
  needsReview?(business: Name, supplier: Name, merchant: Name,
    details: { days: number; gap: number; installment: boolean }): boolean;
}

// Whole normalized labels only. A merchant incorporating a brand in its own
// name (e.g. a repair shop or reseller) is not automatically that brand.
const aliases = [
  ['ituran', 'איתוראן', 'איתורן', 'איתוראן איתור ושליטה', 'ituran location and control'],
  ['ayalon', 'איילון', 'איילון חברה לביטוח', 'איילון ביטוח', 'איילון רכב חובה', 'ayalon insurance'],
  ['bezeq', 'בזק', 'בזק החברה הישראלית לתקשורת'],
  ['partner', 'פרטנר', 'פרטנר תקשורת', 'partner communications'],
  ['cellcom', 'סלקום', 'סלקום ישראל', 'cellcom israel'],
  ['shufersal', 'שופרסל'],
  ['el al', 'אל על', 'אלעל', 'el al israel airlines', 'אל על נתיבי אויר לישראל'],
  ['sonol', 'סונול', 'סונול ישראל'],
  ['cello', 'סלו', 'סלופארק', 'cellopark'],
  ['כביש 6', 'דרך ארץ הייווייז', 'דרך ארץ הייווייז 1997'],
  ['icount', 'אייקאונט מערכות', 'icount co il', 'אייקאונט', 'איי קאונט'],
  ['rami levy', 'רמי לוי', 'רמי לוי שיווק השקמה'],
  ['aroma', 'ארומה'],
];
const brands = new Map(aliases.flatMap(group => group.map(label => [label, group[0]] as const)));

function label(name: Name): string {
  const normalized = normalizeSupplierName(name?.replace(/[\u0591-\u05bd\u05bf-\u05c7\u200e\u200f]/g, ''));
  const key = normalized
    .replace(/(?:^| )(?:הוראות קב(?:ע)?|הוראת קבע|חיוב קבוע)$/, '')
    .replace(/(?:^| )(?:בע מ|בעמ|ltd|limited|inc|llc)$/, '')
    .trim();
  return /\p{L}/u.test(key) && !/^(?:unknown|לא ידוע|לא זוהה|שונות|עסקה|כרטיס אשראי)$/.test(key) ? key : '';
}

// Weak evidence: equal consonant sequence in opposite scripts, never prefix
// or edit-distance matches. Reject short, mixed, numeric and generic labels.
const sounds: Record<string, string> = {
  ב:'b', ג:'g', ד:'d', ז:'z', ח:'h', ט:'t', כ:'k', ך:'k', ל:'l', מ:'m', ם:'m',
  נ:'n', ן:'n', ס:'s', פ:'p', ף:'p', צ:'ts', ץ:'ts', ק:'k', ר:'r', ש:'sh', ת:'t',
};

function phonetic(hebrew: string, latin: string): boolean {
  if (!/^[א-ת ]{5,64}$/.test(hebrew) || !/^[a-z ]{5,64}$/.test(latin)) return false;
  const left = Array.from(hebrew, ch => sounds[ch] ?? '').join('');
  const right = latin.replace(/(?:kh|ch)/g, 'h').replace(/[cq]/g, 'k').replace(/[aeiouy ]/g, '');
  return left.length >= 4 && new Set(left).size >= 3 && left === right;
}

function scoreNames(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b && a.replace(/ /g, '').length >= 3) return 3;
  if (brands.has(a) && brands.get(a) === brands.get(b)) return 2;
  return phonetic(a, b) || phonetic(b, a) ? 1 : 0;
}

// Never infer a contradiction from transliteration failure or an unknown processor.
// Only distinct identified brands or an unambiguous trade label vs a known brand.
export function conflictingMerchants(supplier: Name, merchant: Name): boolean {
  const a = label(supplier), b = label(merchant);
  const left = brands.get(a), right = brands.get(b);
  if (left && right) return left !== right;
  const trade = /^(?:חומרי בניי?ן|תחנת דלק|building materials|gas station)$/;
  return !!((left && trade.test(b)) || (right && trade.test(a)));
}

/** Positive ranking signal only. A missing or unrelated name is neutral. */
export function merchantScore(supplier: Name, merchant: Name): number {
  return scoreNames(label(supplier), label(merchant));
}

// Persist only scoped comparison keys. A name in a different account or
// business produces a different key. Financial fields stay in the cache.
function fingerprint(owner: string, business: Name, normalized: string): string | null {
  return business && normalized
    ? createHash('sha256').update(JSON.stringify([owner, business, normalized])).digest('hex') : null;
}

export function merchantKey(owner: string, business: Name, name: Name): string | null {
  return fingerprint(owner, business, label(name));
}

interface ManualPair {
  business: string; supplier: string; merchant: string; savedSupplier: string; savedMerchant: string;
}
interface Feedback { supplierKey: string; merchantKey: string; reason: string; documentId: number }

// A live reciprocal manual link remains authoritative. If the cache expired,
// reuse its recorded merchant only while its supplier and source still agree.
export async function loadMerchantScorer(db: Pick<DataSource, 'query'>, owner: string): Promise<MerchantScorer> {
  if (!owner || !db.query) return (_, supplier, merchant) => merchantScore(supplier, merchant);
  const pairs: ManualPair[] = await db.query(
    `SELECT d.business_number AS business, d.supplier AS supplier, c.merchantName AS merchant,
            h.supplier_key AS savedSupplier, h.merchant_key AS savedMerchant
       FROM \`user\` u
       JOIN extracted_document d ON d.user_id=u.\`index\`
       JOIN slim_transactions s ON s.id=d.matched_transaction_id AND s.matched_document_id=d.id
          AND HEX(s.userId)=HEX(u.firebaseId) AND HEX(s.businessNumber)=HEX(d.business_number)
       LEFT JOIN full_transactions_cache c ON c.userId=s.userId AND c.externalTransactionId=s.externalTransactionId
       LEFT JOIN evidence_link_events h ON h.id=(
          SELECT MAX(e.id) FROM evidence_link_events e WHERE e.owner_uid=?
            AND e.transaction_id=s.id AND e.document_id=d.id)
          AND HEX(h.business_number)=HEX(d.business_number) AND h.action IN ('manual','undo')
      WHERE u.firebaseId=? AND HEX(u.firebaseId)=HEX(?) AND d.match_status='manual_link'
        AND d.status IN ('pending_review','approved') AND d.deleted_at IS NULL
        AND s.isRejected=0 AND s.reviewDisposition IS NULL AND d.business_number IS NOT NULL
        AND d.supplier IS NOT NULL AND (
          (c.merchantName IS NOT NULL AND HEX(c.userId)=HEX(s.userId)
            AND HEX(c.externalTransactionId)=HEX(s.externalTransactionId)
            AND (c.businessNumber IS NULL OR HEX(c.businessNumber)=HEX(d.business_number)))
          OR (c.userId IS NULL AND h.merchant_key IS NOT NULL))`,
    [owner,owner,owner]);
  const learned = new Map<string, string | null>();
  for (const pair of pairs) {
    const supplier = merchantKey(owner, pair.business, pair.supplier);
    const merchant = pair.merchant == null && supplier === pair.savedSupplier
      ? pair.savedMerchant : merchantKey(owner, pair.business, pair.merchant);
    if (!supplier || !merchant) continue;
    learned.set(merchant, learned.has(merchant) && learned.get(merchant) !== supplier ? null : supplier);
  }

  // Count independent documents once. Undo and a later explicit relink of
  // the same pair revoke the signal. Duplicate/other never generalize.
  const rows: Feedback[] = await db.query(
    `SELECT e.supplier_key AS supplierKey, e.merchant_key AS merchantKey, e.reason, e.document_id AS documentId
       FROM evidence_link_events e WHERE e.owner_uid=? AND e.action IN ('unlink','dismiss')
        AND e.reason IN ('supplier','amount','date','installment')
        AND e.supplier_key IS NOT NULL AND e.merchant_key IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM evidence_link_events newer WHERE newer.owner_uid=e.owner_uid
          AND newer.transaction_id=e.transaction_id AND newer.document_id=e.document_id AND newer.id>e.id)`,
    [owner]);
  const feedback = new Map<string, Set<number>>();
  for (const row of rows) {
    const key = row.supplierKey + row.merchantKey + row.reason;
    if (!feedback.has(key)) feedback.set(key,new Set());
    feedback.get(key).add(row.documentId);
  }

  const score: MerchantScorer = (business, supplier, merchant, identity) => {
    const source = normalizeSupplierTaxId(identity?.supplierId);
    const target = normalizeSupplierTaxId(identity?.merchantTaxId);
    if (source && target) return source === target ? 4 : 0;
    const a = label(supplier), b = label(merchant);
    if (learned.size && business && a && b &&
        learned.get(fingerprint(owner,business,b)) === fingerprint(owner,business,a)) return 4;
    return scoreNames(a, b);
  };
  score.conflicts = (business,supplier,merchant) => {
    if (!learned.size) return false;
    const known = learned.get(merchantKey(owner,business,merchant));
    const supplied = known && merchantKey(owner,business,supplier);
    return !!supplied && known !== supplied && !merchantScore(supplier,merchant);
  };
  score.needsReview = (business,supplier,merchant,details) => {
    if (!feedback.size) return false;
    const a = merchantKey(owner,business,supplier), b = merchantKey(owner,business,merchant);
    if (!a || !b) return false;
    const repeated = (reason: string) => feedback.get(a+b+reason)?.size >= 2;
    return repeated('supplier') || (details.days > 0 && repeated('date')) ||
      (details.gap > 0 && repeated('amount')) || (details.installment && repeated('installment'));
  };
  return score;
}
