import { DataSource, EntityManager } from 'typeorm';
import { ReviewRow } from './dtos/report-review.dto';

export type ItemKind = 'transaction' | 'document';
export type ItemOverride = {
  kind: ItemKind;
  id: number;
  category: string;
  subCategory: string;
  vat: number | null;
  tax: number | null;
};

export function itemKey(kind: ItemKind, id: number) {
  return kind + ':' + id;
}

// Key by immutable source identity, not report period, supplier or card ID.
// A category-only reassignment (null rates) continues to inherit new defaults.
export async function loadItemOverrides(
  db: DataSource | EntityManager, uid: string, business: string, transactions: number[], documents: number[],
) {
  const items = new Map<string, ItemOverride>();
  if (!transactions.length && !documents.length) return items;
  const rows: ItemOverride[] = await db.query(
    'SELECT item_type AS kind, item_id AS id, category_name AS category, sub_name AS subCategory, ' +
    'vat_percent AS vat, tax_percent AS tax FROM home_beta_item_override WHERE owner_uid=? AND business_number=? ' +
    "AND ((item_type='transaction' AND item_id IN (?)) OR (item_type='document' AND item_id IN (?)))",
    [uid, business, transactions.length ? transactions : [-1], documents.length ? documents : [-1]],
  );
  for (const row of rows) {
    items.set(itemKey(row.kind, row.id), {
      ...row, vat: row.vat == null ? null : Number(row.vat), tax: row.tax == null ? null : Number(row.tax),
    });
  }
  return items;
}

export function matchingItem(items: Map<string, ItemOverride>, kind: ItemKind, id: number,
  category: string, subCategory: string) {
  const item = items.get(itemKey(kind, id));
  return item && item.category === category && item.subCategory === subCategory ? item : null;
}

// Only the pending review projection. Approval permissions and posted expenses are unchanged.
export function applyReviewOverrides(items: Map<string, ItemOverride>, rows: ReviewRow[]) {
  for (const row of rows) {
    const c = row.classification;
    if (c.status !== 'READY') continue;
    const tx = row.type === 'doc_only' ? null : row.transaction;
    const doc = row.type === 'tx_only' ? null : row.document;
    const item = (tx && matchingItem(items, 'transaction', tx.slimTransactionId, c.categoryName, c.subCategoryName))
      || (doc && matchingItem(items, 'document', doc.documentId, c.categoryName, c.subCategoryName));
    if (!item || item.tax == null) continue;
    c.vatPercent = item.vat ?? c.vatPercent;
    c.taxPercent = item.tax;
    if (tx) Object.assign(tx, { vatPercent: c.vatPercent, taxPercent: c.taxPercent });
    if (doc) Object.assign(doc, { vatPercent: c.vatPercent, taxPercent: c.taxPercent });
  }
}
