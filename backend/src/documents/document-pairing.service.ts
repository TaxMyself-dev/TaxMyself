import { DocumentKind } from '../enum';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { User } from '../users/user.entity';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import {
  ExtractedDocument,
  ExtractedDocStatus,
  ExtractedDocumentType,
} from './extracted-document.entity';
import { normalizeSupplierName, normalizeSupplierTaxId } from '../shared/supplier-identity.util';

const normalizedNumber = (d: ExtractedDocument) => d.invoiceNumber?.trim().toLowerCase() || '';

/** Prefer a common invoice reference. Never break a tie by arrival order. */
export function pairingStrength(a: ExtractedDocument, b: ExtractedDocument): number {
  if (a.businessNumber !== b.businessNumber || a.userId !== b.userId ||
      (a.currency || 'ILS') !== (b.currency || 'ILS') ||
      !(Number(a.amount) > 0 && Number(b.amount) > 0) ||
      Math.abs(Math.round(Number(a.amount) * 100) - Math.round(Number(b.amount) * 100)) > 1) return 0;
  const left = normalizeSupplierTaxId(a.supplierId);
  const right = normalizeSupplierTaxId(b.supplierId);
  const name = normalizeSupplierName(a.supplier);
  if (left && right ? left !== right : !name || name !== normalizeSupplierName(b.supplier)) return 0;
  const x = normalizedNumber(a), y = normalizedNumber(b);
  if (x && y) return x === y ? 2 : 0;
  return a.date && b.date && Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= 3 * 86400000 ? 1 : 0;
}

function uniqueBest(doc: ExtractedDocument, candidates: ExtractedDocument[]) {
  let best = 0, winner: ExtractedDocument | undefined;
  for (const candidate of candidates) {
    const score = pairingStrength(doc, candidate);
    if (score > best) { best = score; winner = candidate; }
    else if (score === best) winner = undefined;
  }
  return winner;
}

@Injectable()
export class DocumentPairingService {
  private readonly logger = new Logger(DocumentPairingService.name);

  constructor(
    @InjectRepository(ExtractedDocument)
    private readonly docRepo: Repository<ExtractedDocument>,
  ) {}

  async pairInvoicesAndReceiptsForBusiness(
    userIndex: number, businessNumber?: string, scope?: { driveFileId?: string; documents?: number[] },
  ) {
    const where = {
      userId: userIndex, businessNumber: businessNumber ?? Not(IsNull()),
      status: ExtractedDocStatus.PENDING_REVIEW, deletedAt: IsNull(), confirmedExpenseId: IsNull(),
      pairedWithDocumentId: IsNull(), documentKind: DocumentKind.EXPENSE_INVOICE,
      documentType: In([ExtractedDocumentType.INVOICE, ExtractedDocumentType.RECEIPT]),
    };
    const candidates = await this.docRepo.find({ where, select: [
      'id', 'userId', 'businessNumber', 'driveFileId', 'documentType', 'supplier', 'supplierId',
      'invoiceNumber', 'amount', 'currency', 'date', 'matchedTransactionId', 'matchStatus',
    ] });
    const invoices = candidates.filter(d => d.documentType === ExtractedDocumentType.INVOICE);
    const receipts = candidates.filter(d => d.documentType === ExtractedDocumentType.RECEIPT);
    const primaryIds: number[] = [];
    const allowed = scope?.documents && new Set(scope.documents);
    // For a single upload only inspect pairs involving that file. Still compare
    // against every rival on both sides before accepting a unique pair.
    const targets = scope?.driveFileId ? candidates.filter(d => d.driveFileId === scope.driveFileId) : receipts;
    const selected = new Set(targets.map(d => d.documentType === ExtractedDocumentType.INVOICE
      ? uniqueBest(d, receipts) : d));
    for (const r of selected) {
      if (!r) continue;
      const i = uniqueBest(r, invoices);
      if (!i || uniqueBest(i, receipts) !== r || !r.businessNumber ||
          (scope?.driveFileId && ![r.driveFileId, i.driveFileId].includes(scope.driveFileId)) ||
          (allowed && !(allowed.has(r.id) && allowed.has(i.id)))) continue;
      const linked = i.matchedTransactionId ? i : r;
      if (i.matchedTransactionId && r.matchedTransactionId) continue;
      const saved = await this.docRepo.manager.transaction(async manager => {
        const owner = await manager.findOne(User, {where: {index: userIndex}, select: ['firebaseId']});
        if (!owner?.firebaseId) return false;
        const lock = {mode: 'pessimistic_write' as const};
        const business = r.businessNumber;
        const tx = linked.matchedTransactionId;
        if (tx) {
          const slim = await manager.findOne(SlimTransaction, {
            where: {id: tx, userId: owner.firebaseId, businessNumber: business}, lock,
          });
          if (!slim || slim.matchedDocumentId !== linked.id || slim.isLocked || slim.confirmed ||
              slim.isRejected || slim.privateOverride || slim.reviewDisposition || slim.hasPhysicalDocument) return false;
        }
        const rows = await manager.find(ExtractedDocument, {
          where: {...where, businessNumber: business, id: In([i.id, r.id])}, order: {id: 'ASC'}, lock,
        });
        const invoice = rows.find(d => d.id === i.id);
        const receipt = rows.find(d => d.id === r.id);
        if (invoice?.documentType !== ExtractedDocumentType.INVOICE ||
            receipt?.documentType !== ExtractedDocumentType.RECEIPT ||
            invoice.matchedTransactionId !== i.matchedTransactionId || receipt.matchedTransactionId !== r.matchedTransactionId ||
            rows.some(d => !!d.matchStatus !== !!d.matchedTransactionId || !d.driveFileId) ||
            !pairingStrength(invoice, receipt)) return false;
        const jobs = await manager.query(
          "SELECT 1 FROM document_processing_jobs WHERE owner=? AND business=? AND drive_file_id IN (?,?) " +
          "AND purpose='TRANSACTION_LINK' AND state IN ('RESULT_SAVED','COMPLETING') LIMIT 1",
          [owner.firebaseId, business, invoice.driveFileId, receipt.driveFileId]);
        if (jobs.length) return false;
        // Snapshot the old link before clearing the secondary side.
        const previousStatus = invoice.matchStatus ?? receipt.matchStatus;
        const moveLink = !!invoice.matchedTransactionId;
        await manager.update(ExtractedDocument, invoice.id, {
          status: ExtractedDocStatus.PAIRED, pairedWithDocumentId: receipt.id,
          matchedTransactionId: null, matchStatus: null,
        });
        await manager.update(ExtractedDocument, receipt.id, {
          documentType: ExtractedDocumentType.INVOICE_RECEIPT_PAIR, pairedWithDocumentId: invoice.id,
          matchedTransactionId: tx ?? null, matchStatus: previousStatus,
          ...(invoice.vat != null ? {vat: invoice.vat, amountBeforeVat: invoice.amountBeforeVat,
            vatTaxableBase: invoice.vatTaxableBase, vatExemptAmount: invoice.vatExemptAmount} : {}),
        });
        if (moveLink) {
          await manager.update(SlimTransaction, tx, {matchedDocumentId: receipt.id});
        }
        return true;
      });
      if (saved) primaryIds.push(r.id);
    }
    return {paired: primaryIds.length, considered: candidates.length, primaryIds};
  }

  /**
   * Reverse a pair — either side can be the entry point (we follow the
   * back-pointer to find the partner). Sets the receipt back to type
   * RECEIPT, the invoice back to status PENDING_REVIEW, both back-
   * pointers to null. Idempotent: a row whose pairedWithDocumentId is
   * already NULL is left alone.
   */
  async unpair(documentId: number): Promise<{ ok: true; receiptId: number; invoiceId: number } | { ok: true; alreadyUnpaired: true }> {
    const doc = await this.docRepo.findOne({ where: { id: documentId } });
    if (!doc) {
      throw new Error(`unpair: document ${documentId} not found`);
    }
    if (!doc.pairedWithDocumentId) {
      return { ok: true, alreadyUnpaired: true };
    }
    const partner = await this.docRepo.findOne({ where: { id: doc.pairedWithDocumentId } });
    if (!partner) {
      // Stale back-pointer (partner deleted somehow). Best-effort: clear
      // our own pointer and treat as unpaired.
      await this.docRepo.update({ id: doc.id }, { pairedWithDocumentId: null });
      return { ok: true, alreadyUnpaired: true };
    }

    // Decide which side is the receipt (primary) and which is the
    // invoice (secondary) so we restore each to its pre-pair state.
    const receipt = doc.documentType === ExtractedDocumentType.INVOICE_RECEIPT_PAIR
      ? doc
      : partner;
    const invoice = receipt === doc ? partner : doc;

    await this.docRepo.update(
      { id: receipt.id },
      {
        documentType: ExtractedDocumentType.RECEIPT,
        pairedWithDocumentId: null,
      },
    );
    await this.docRepo.update(
      { id: invoice.id },
      {
        status: ExtractedDocStatus.PENDING_REVIEW,
        pairedWithDocumentId: null,
      },
    );

    this.logger.log(`[unpair] receipt=${receipt.id} / invoice=${invoice.id}`);
    return { ok: true, receiptId: receipt.id, invoiceId: invoice.id };
  }
}
