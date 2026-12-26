import { recordClassificationWrite } from '../auto-classification/classification-feedback';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { EntityManager, IsNull } from 'typeorm';
import { CatalogService, CatalogContext } from '../bookkeeping/catalog.service';
import { transactionClassification } from '../bookkeeping/pending-classification';
import { Business } from '../business/business.entity';
import { DocumentKind, ExpenseApprovalStatus, OwnerType } from '../enum';
import { Expense } from '../expenses/expenses.entity';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { ClassificationType } from '../transactions/enums/classification-type.enum';
import { calculateHome, usableSub, validRuleRate } from './home-beta.calculation';
import { HomePayment } from './home-beta.model';

export interface HomeRule {
  business: string;
  period: string;
  target: string;
  subId: number;
  vat: number | null;
  tax: number | null;
  reset?: boolean;
}

type Scope = { uid: string; owner: { index: number }; business: { id: number } };
const lock = { mode: 'pessimistic_write' } as const;
function stale(): never {
  throw new ConflictException('הסיווג או מצב ההוצאה השתנו. יש לטעון מחדש את התצוגה.');
}

export async function saveHomeRule(manager: EntityManager, catalog: CatalogService, context: CatalogContext,
  ctx: Scope, body: HomeRule, view: ReturnType<typeof calculateHome>, payments: HomePayment[],
  docs: ExtractedDocument[]) {
  const uid = ctx.uid;
  const bn = body.business;
  if (context.userId !== uid || context.businessNumber !== bn) throw new ForbiddenException();
  const business = await manager.getRepository(Business).findOne({
    where: { id: ctx.business.id, firebaseId: uid, businessNumber: bn }, lock, select: ['id'],
  });
  if (!business) throw new ForbiddenException();
  const group = view.categories.find(c => c.target === body.target && c.editable);
  const parent = view.categories.find(c => c.lines.some(l => l.target === body.target && l.editable && !view.standalone.some(d => d.target === l.target)));
  const line = parent?.lines.find(l => l.target === body.target);
  const standalone = view.standalone.find(d => d.target === body.target);
  if (!group && !line && !standalone) stale();
  const sub = (await catalog.getMergedExpenseCatalog(context)).find(s => s.id === body.subId);
  if (!usableSub(sub)) throw new BadRequestException('יש לבחור תת־קטגוריה עסקית זמינה');
  const card = sub.account;
  const inherit = body.reset === true;
  if (inherit && group) throw new BadRequestException();
  if (!inherit && (!validRuleRate(body.tax) || (view.showVat ? !validRuleRate(body.vat) : body.vat != null)))
    throw new BadRequestException('אחוז לא תקין');
  const vat = view.showVat && !inherit ? body.vat : Number(card.vatPercent);
  const tax = inherit ? Number(card.taxPercent) : body.tax;
  if (group) {
    if (group.subId !== sub.id || group.parent !== sub.category.name || group.name !== sub.name) stale();
    if (vat === Number(card.vatPercent) && tax === Number(card.taxPercent)) return;
    const variant = await catalog.findOrCreateVariantAccount(catalog.buildScope(OwnerType.CLIENT, context), {
      vatPercent: vat, taxPercent: tax, isEquipment: card.isEquipment ?? false,
      reductionPercent: Number(card.reductionPercent ?? 0), recognitionType: card.recognitionType,
    }, sub.name, card, sub.category.name, true);
    if (!variant) stale();
    // Repoint creates a same-named CLIENT override without changing a shared card.
    // The catalog's pending refresh has no date bound and skips reported/posted rows.
    await catalog.repointSubCategoryAccount(sub.id, variant.id, context);
    return;
  }

  const payment = line && payments.find(p => p.externalTransactionId === line.id);
  const txId = payment?.slim?.id;
  if (line && !txId) stale();
  const docId = standalone?.documentId ?? payment?.slim?.matchedDocumentId;
  const tx = txId ? await manager.getRepository(SlimTransaction).findOne({
    where: { userId: uid, id: txId }, lock,
  }) : null;
  const cache = tx ? await manager.getRepository(FullTransactionCache).findOne({
    where: { userId: uid, externalTransactionId: tx.externalTransactionId }, lock,
  }) : null;
  if (line && (!tx || !cache || tx.confirmed || tx.isLocked || tx.isRejected || tx.reviewDisposition ||
      cache.confirmed || cache.isLocked || (tx.businessNumber ?? cache.businessNumber) !== bn ||
      tx.externalTransactionId !== line.id || tx.category !== parent.parent || tx.subCategory !== parent.name ||
      (tx.matchedDocumentId ?? null) !== (docId ?? null))) stale();
  const doc = docId ? await manager.getRepository(ExtractedDocument).findOne({
    where: { id: docId, businessNumber: bn, userId: ctx.owner.index, deletedAt: IsNull() }, lock,
  }) : null;
  const previous = docs.find(d => d.id === docId);
  if (docId && (!doc || !previous || doc.status !== ExtractedDocStatus.PENDING_REVIEW ||
      doc.documentKind !== DocumentKind.EXPENSE_INVOICE || doc.confirmedExpenseId != null ||
      (doc.matchedTransactionId ?? null) !== (txId ?? null) ||
      previous.category !== doc.category || previous.subCategory !== doc.subCategory)) stale();
  if (!tx && !doc) stale();
  const sources = [
    ...(tx ? [{ externalTransactionId: tx.externalTransactionId }] : []),
    ...(doc ? [{ sourceDocumentId: doc.id }] : []),
  ];
  const frozen = await manager.getRepository(Expense).findOne({
    where: sources.flatMap(source => [
      { ...source, userId: uid, businessNumber: bn, approvalStatus: ExpenseApprovalStatus.APPROVED },
      { ...source, userId: uid, businessNumber: bn, isReported: true },
    ]), select: ['id'], lock,
  });
  if (frozen) stale();
  const changed = (parent?.subId ?? standalone?.subId) !== sub.id;
  if (tx && changed) {
    const resolved = await catalog.resolveSubCategory(sub.id, context);
    const patch = { ...transactionClassification(resolved), classificationType: ClassificationType.ONE_TIME,
      classificationSource: 'USER' as const };
    await manager.getRepository(SlimTransaction).update({ id: tx.id, userId: uid },
      { ...patch, classificationRuleId: null });
    await manager.getRepository(FullTransactionCache).update({ id: cache.id, userId: uid }, patch);
    recordClassificationWrite(manager, uid, bn, 'feedback.home_edit', tx.externalTransactionId,
      () => ({ transactionId: cache.id, previous: { subCategoryId: tx.subCategoryId }, final: patch }));
  }
  if (doc && (changed || !tx)) {
    await manager.getRepository(ExtractedDocument).update(
      { id: doc.id, businessNumber: bn, userId: ctx.owner.index },
      { category: sub.category.name, subCategory: sub.name, subCategoryId: sub.id,
        vatPercent: String(card.vatPercent), taxPercent: String(card.taxPercent), isEquipment: card.isEquipment },
    );
  }
  // A linked pair has one authoritative classification. Keep any document-side
  // exception in sync when the owner explicitly edits the pair.
  for (const [kind, id] of [['transaction', txId], ['document', docId]] as const) {
    if (!id) continue;
    if (inherit && kind === 'transaction') {
      await manager.query('DELETE FROM home_beta_item_override WHERE owner_uid=? AND business_number=? ' +
        'AND item_type=? AND item_id=?', [uid, bn, kind, id]);
      continue;
    }
    if (kind === 'document' && tx && !changed && (doc.category !== sub.category.name || doc.subCategory !== sub.name)) continue;
    await manager.query(
      'INSERT INTO home_beta_item_override (owner_uid,business_number,item_type,item_id,category_name,sub_name,vat_percent,tax_percent) ' +
      'VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE category_name=VALUES(category_name),sub_name=VALUES(sub_name),' +
      'vat_percent=VALUES(vat_percent),tax_percent=VALUES(tax_percent)',
      [uid, bn, kind, id, sub.category.name, sub.name, inherit || !view.showVat ? null : vat, inherit ? null : tax],
    );
  }
}
