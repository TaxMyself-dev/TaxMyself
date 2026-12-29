import type { DataSource } from 'typeorm';
import { normalizeSupplierName, normalizeSupplierTaxId } from '../shared/supplier-identity.util';

type Name = string | null | undefined;
type Identity = { supplierId?: Name; merchantTaxId?: Name };
export type MerchantScorer = (business: Name, supplier: Name, merchant: Name, identity?: Identity) => number;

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
  ['icount', 'icount co il', 'אייקאונט', 'איי קאונט'],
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

/** Positive ranking signal only. A missing or unrelated name is neutral. */
export function merchantScore(supplier: Name, merchant: Name): number {
  return scoreNames(label(supplier), label(merchant));
}

interface ManualPair { business: string; supplier: string; merchant: string }

/** A per-operation snapshot, never a global model. Revoke a lesson simply by
 * unlinking its source. Bypass historical aliases when that merchant has more
 * than one supplier within this business. HEX comparisons also protect owner
 * identity on case-insensitive MySQL columns with different collations. */
export async function loadMerchantScorer(db: Pick<DataSource, 'query'>, owner: string): Promise<MerchantScorer> {
  const pairs: ManualPair[] = owner && db.query ? await db.query(
    `SELECT d.business_number AS business, d.supplier AS supplier, c.merchantName AS merchant
       FROM \`user\` u
       JOIN extracted_document d ON d.user_id=u.\`index\`
       JOIN slim_transactions s ON s.id=d.matched_transaction_id AND s.matched_document_id=d.id
          AND HEX(s.userId)=HEX(u.firebaseId) AND HEX(s.businessNumber)=HEX(d.business_number)
       JOIN full_transactions_cache c ON c.userId=s.userId AND c.externalTransactionId=s.externalTransactionId
          AND HEX(c.userId)=HEX(s.userId) AND HEX(c.externalTransactionId)=HEX(s.externalTransactionId)
          AND (c.businessNumber IS NULL OR HEX(c.businessNumber)=HEX(d.business_number))
      WHERE u.firebaseId=? AND HEX(u.firebaseId)=HEX(?) AND d.match_status='manual_link'
        AND d.status IN ('pending_review','approved') AND d.deleted_at IS NULL
        AND s.isRejected=0 AND s.reviewDisposition IS NULL AND d.business_number IS NOT NULL
        AND d.supplier IS NOT NULL AND c.merchantName IS NOT NULL`,
    [owner, owner],
  ) : [];
  const learned = new Map<string, string | null>();
  for (const pair of pairs) {
    const supplier = label(pair.supplier), merchant = label(pair.merchant);
    if (!pair.business || !supplier || !merchant) continue;
    const key = JSON.stringify([pair.business, merchant]);
    learned.set(key, learned.has(key) && learned.get(key) !== supplier ? null : supplier);
  }

  return (business, supplier, merchant, identity) => {
    const source = normalizeSupplierTaxId(identity?.supplierId);
    const target = normalizeSupplierTaxId(identity?.merchantTaxId);
    if (source && target) return source === target ? 4 : 0;
    const a = label(supplier), b = label(merchant);
    if (business && a && b && learned.get(JSON.stringify([business, b])) === a) return 4;
    return scoreNames(a, b);
  };
}
