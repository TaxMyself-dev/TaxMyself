import { parseCardInstallment } from '../feezback/card-installment';
import { evidenceRank, EvidenceCharge, EvidenceDocument } from './evidence-rank';

type Charge = EvidenceCharge & {
  id: number; businessNumber: string; note?: unknown; matchedDocumentId?: number;
  isRejected?: boolean; isLocked?: boolean; confirmed?: boolean; reviewDisposition?: string;
  hasPhysicalDocument?: boolean; privateOverride?: boolean;
};
type Document = EvidenceDocument & {
  id: number; businessNumber: string; matchedTransactionId?: number; matchStatus?: string;
  status: string; confirmedExpenseId?: number; deletedAt?: string;
};
export interface AuditSnapshot {
  owner: string;
  documents: Document[];
  charges: Charge[];
  dismissed?: {transactionId:number;documentId:number}[];
}

// Offline only. Each snapshot must be exported for one verified owner. Never
// output source descriptions, names, account identifiers, dates or amounts.
export function auditEvidence(snapshot: AuditSnapshot) {
  const { owner, documents, charges } = snapshot;
  if (!owner || !Array.isArray(documents) || !Array.isArray(charges)) throw Error('Single owner snapshot required');
  for (const rows of [documents, charges]) {
    if (rows.some(r => !Number.isSafeInteger(r.id) || !r.businessNumber || ('owner' in r && r.owner !== owner))
        || new Set(rows.map(r => r.id)).size !== rows.length) throw Error('Ambiguous snapshot');
  }
  const installments = charges.flatMap(c => {
    const parsed = parseCardInstallment(c.note);
    if (!parsed || c.confirmed || c.isLocked || c.isRejected || c.reviewDisposition) return [];
    if (parsed.installmentNumber === c.installmentNumber && parsed.installmentCount === c.installmentCount &&
        c.purchaseDate && ('chargeDate' in c && c.chargeDate)) return [];
    return [{ transactionId: c.id, ...parsed, action: 'verify_provider_dates' }];
  });
  const links = [];
  const unlinked = [];
  const dismissed = new Set((snapshot.dismissed ?? []).map(pair => pair.transactionId + ':' + pair.documentId));
  for (const doc of documents) {
    if (doc.status !== 'pending_review' || doc.deletedAt || doc.confirmedExpenseId ||
        (doc.matchStatus && doc.matchStatus !== 'matched')) continue;
    const open = (c: Charge) => !c.confirmed && !c.isLocked && !c.isRejected && !c.reviewDisposition &&
      !c.hasPhysicalDocument && !c.privateOverride && Number(c.amount) < 0 && c.businessNumber === doc.businessNumber;
    const best = charges.filter(c => !c.matchedDocumentId && open(c) && !dismissed.has(c.id + ':' + doc.id))
      .map(c => ({ id: c.id, score: evidenceRank(doc,c) })).filter(x => x.score > 0)
      .sort((a,b) => b.score - a.score);
    if (!doc.matchStatus && !doc.matchedTransactionId && best.length) {
      unlinked.push({documentId:doc.id,candidateIds:best.map(x=>x.id),reason:'review_unlinked'});
      continue;
    }
    if (doc.matchStatus !== 'matched' || !doc.matchedTransactionId) continue;
    const current = charges.find(c => c.id === doc.matchedTransactionId);
    if (!current || !open(current) || current.matchedDocumentId !== doc.id) continue;
    const score = evidenceRank(doc,current);
    if (score && (!best.length || best[0].score <= score)) continue;
    links.push({ documentId: doc.id, currentId: current.id,
      suggestedId: best.length && best[0].score !== best[1]?.score ? best[0].id : null,
      reason: score ? 'stronger_candidate' : 'outside_eligibility' });
  }
  return { reviewOnly: true, installments, links, unlinked };
}
