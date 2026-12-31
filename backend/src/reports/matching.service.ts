import { DocumentPairingService } from '../documents/document-pairing.service';
import { availableForMatch, evidenceIdentity, protectedExpense } from './evidence-payment';
import { appendLinkEvent, hasUnresolvedUnlink } from './link-history';
import { dismissedPairs, pairKey, recordDecision, recordManualLink } from './evidence-decisions';
import { sharedInvoices } from '../transactions/installment-evidence';
import { beginActivity } from '../transactions/automation-activity';
import { GoogleDriveService } from '../google-drive/google-drive.service';
import { HomeFileMove } from './home-beta.move';
import { paymentBusiness, transferIntakeEvidence } from './intake-transfer';
import { ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, Between, In, IsNull, LessThan, Not } from 'typeorm';
import { User } from '../users/user.entity';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { DocumentKind, ExpenseReportScope } from '../enum';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';

import { assessEvidence, decideEvidence, evidenceRank, EvidenceCharge, maxEvidenceDays, NameScore } from './evidence-rank';
import { documentChange, paymentChange, processChanges } from './evidence-delta';
import { correctEvidence } from './evidence-correction';
import { loadMerchantScorer } from './merchant-score';

interface HomeMatchScope { documents: Set<number>; payments: Set<string> }
interface TxForMatching extends EvidenceCharge { slimId: number; date: Date }

export function intakeStrength(document: ExtractedDocument, cached: FullTransactionCache): number {
  return evidenceRank(document, cached);
}

@Injectable()
export class MatchingService {
  /**
   * Automatic intake/sync matching. Existing report and explicit-link callers
   * keep their own business and accounting rules.
   */
  async matchPendingDocuments(owner: string, scope?: { businessNumber?: string; driveFileId?: string; home?: HomeMatchScope; payments?: Partial<FullTransactionCache>[] }): Promise<number> {
    const user = await this.dataSource.getRepository(User).findOne({
      where: { firebaseId: owner }, select: ['index', 'hasOpenBanking'],
    });
    if (!user?.hasOpenBanking) return 0;
    const { primaryIds } = await this.pairing.pairInvoicesAndReceiptsForBusiness(
      user.index, scope?.businessNumber, scope?.home ? { documents: [...scope.home.documents], driveFileId: scope.driveFileId } : scope);
    const readOpen = () => this.docRepo.find({
      where: {
        userId: user.index,
        ...(scope?.businessNumber ? {businessNumber:scope.businessNumber} : {}),
        status: ExtractedDocStatus.PENDING_REVIEW,
        documentKind: DocumentKind.EXPENSE_INVOICE,
        deletedAt: IsNull(),
        matchedTransactionId: IsNull(),
        confirmedExpenseId: IsNull(),
        date: Not(IsNull()),
        amount: Not(IsNull()),
      },
      order: { date: 'ASC', id: 'ASC' },
    });

    let documents = await readOpen();
    let corrected = 0;
    if (scope && !scope.home) {
      const inputs = [
        ...(scope.payments ?? []).filter(c => c.externalTransactionId).map(c => paymentChange(owner,c)),
        ...documents.filter(d => !scope.driveFileId || d.driveFileId === scope.driveFileId)
          .map(d => documentChange(owner,d)),
      ];
      let scorer: NameScore;
      try {
        corrected = await processChanges(this.dataSource,owner,user.index,inputs,async proposal => {
          scorer ??= await loadMerchantScorer(this.dataSource,owner);
          return this.dataSource.transaction(manager => correctEvidence(manager,owner,user.index,proposal,scorer));
        });
      } catch (error) {
        // The delta batch is retryable. Preserve normal open matching even during a rolling migration.
        this.logger.warn('Automatic correction deferred: ' + (error?.code || 'database error'));
        documents = await readOpen();
      }
      if (corrected) documents = await readOpen();
    }
    const selected = documents.filter(d => (!scope?.driveFileId || d.driveFileId === scope.driveFileId || primaryIds.includes(d.id)) &&
      (!scope?.home || scope.home.documents.has(d.id)));
    const totals = new Map<string, number>();
    for (const doc of selected) totals.set(doc.businessNumber, (totals.get(doc.businessNumber) ?? 0) + 1);
    const runs = new Map<string, { count: number; finish: Awaited<ReturnType<typeof beginActivity>> }>();
    for (const [business, total] of totals) {
      runs.set(business, { count: 0, finish: await beginActivity(this.dataSource, owner, business, 'match', total) });
    }
    let failed = true;
    try {
      await this.matchActivityGroup(owner, selected, documents, business => runs.get(business).count++, scope?.home);
      failed = false;
      return corrected + [...runs.values()].reduce((sum, run) => sum + run.count, 0);
    } finally {
      for (const run of runs.values()) await run.finish(run.count, failed);
    }
  }

  private async matchActivityGroup(owner: string, documents: ExtractedDocument[], peers: ExtractedDocument[], onPair: (business: string) => void, home?: HomeMatchScope) {
    const window = maxEvidenceDays * 86_400_000;
    if (!documents.length) return;
    const scorer = await loadMerchantScorer(this.dataSource, owner);
    const dismissed = await dismissedPairs(this.dataSource, owner, peers.map(d => d.id), peers);
    for (const document of documents) {
      const date = new Date(document.date).getTime();
      if (!Number.isFinite(date)) continue;
      const limits = Between(new Date(date - window), new Date(date + window));
      const eligible = { userId: owner, amount: LessThan(0), confirmed: false, isLocked: false };
      const candidates = await this.cacheRepo.find({
        where: [
          { ...eligible, transactionDate: limits },
          { ...eligible, installmentNumber: 1, purchaseDate: limits },
        ],
        order: { transactionDate: 'ASC', id: 'ASC' },
      });
      const stats = {event:'document_match_candidates',documentId:document.id,candidates:candidates.length,
        unavailable:0,dismissed:0,insufficient:0,changed:0,result:'no_match'};
      if (!candidates.length) { this.logger?.debug?.(JSON.stringify(stats)); continue; }
      const existing = await this.slimRepo.find({
        where: {
          userId: owner,
          externalTransactionId: In(candidates.map(candidate => candidate.externalTransactionId)),
        },
        select: ['id', 'externalTransactionId', 'businessNumber', 'reportScope', 'matchedDocumentId', 'confirmed', 'isLocked', 'isRejected', 'reviewDisposition', 'hasPhysicalDocument', 'privateOverride'],
      });
      const byExternal = new Map(existing.map(s => [s.externalTransactionId, s]));
      const preferredIds = new Set<string>();
      // Let all known same-business candidates compete across the full window,
      // including strong unclassified merchant matches from newly loaded cards.
      for (const c of candidates) {
        const business = byExternal.get(c.externalTransactionId)?.businessNumber ?? c.businessNumber;
        if (business === document.businessNumber || (!business &&
            scorer(document.businessNumber,document.supplier,c.merchantName,{supplierId:document.supplierId}) >= 2))
          preferredIds.add(c.externalTransactionId);
      }
      const preferred = candidates.filter(candidate => preferredIds.has(candidate.externalTransactionId));
      const remaining = candidates.filter(candidate => !preferredIds.has(candidate.externalTransactionId));
      for (const tier of [preferred, remaining]) {
        const ranked = tier.filter(c => {
          const s = byExternal.get(c.externalTransactionId);
          if(!availableForMatch(c,s)){stats.unavailable++;return false;}
          if(s && dismissed.has(pairKey(s.id,document.id))){stats.dismissed++;return false;}
          return true;
        }).map(candidate => ({ candidate, strength: this.intakeStrength(document, candidate, scorer,
          byExternal.get(candidate.externalTransactionId)?.businessNumber ?? document.businessNumber) }))
          .filter(({ strength }) => { if(strength>0)return true;stats.insufficient++;return false; })
          .sort((left, right) => right.strength - left.strength);
        let linked: boolean | null = false;
        for (const [index, { candidate, strength }] of ranked.entries()) {
          if (ranked[index + 1]?.strength === strength) { stats.result='tie'; linked = null; break; }
          const business = byExternal.get(candidate.externalTransactionId)?.businessNumber ?? document.businessNumber;
          const fit = assessEvidence(document,candidate,scorer,business);
          const rivals = ranked.slice(index+1).map(r => assessEvidence(document,r.candidate,scorer,
            byExternal.get(r.candidate.externalTransactionId)?.businessNumber ?? document.businessNumber));
          const slimId = byExternal.get(candidate.externalTransactionId)?.id;
          for (const other of peers) {
            if (other.id !== document.id && other.businessNumber === document.businessNumber &&
                !dismissed.has(pairKey(slimId,other.id))) rivals.push(assessEvidence(other,candidate,scorer,business));
          }
          if (!fit || !decideEvidence(fit,rivals.filter(Boolean))) {
            stats.result='conflicting_evidence';
            linked = null;
            break;
          }
          // Out-of-period rivals still count, but never authorize a scoped Home write.
          if (home && !home.payments.has(candidate.externalTransactionId)) { stats.result='outside_scope'; linked = null; break; }
          linked = await this.linkIntakeCandidate(owner, document, candidate, scorer, strength, business, !!home);
          if (linked === null) {stats.result='review';break;}
          if (!linked)stats.changed++;
          if (linked) {
            stats.result='linked';
            onPair(document.businessNumber);
            break;
          }
        }
        if (linked !== false) break;
      }
      this.logger?.debug?.(JSON.stringify(stats));
    }
  }

  private intakeStrength(document: ExtractedDocument, cached: FullTransactionCache, score?: NameScore, business?: string): number {
    return evidenceRank(document, cached, score, business);
  }

  private async linkIntakeCandidate(owner: string, document: ExtractedDocument, candidate: FullTransactionCache,
    scorer: NameScore, expected: number, business: string, home = false): Promise<boolean | null> {
    const move = this.drive && new HomeFileMove(this.drive);
    try {
      return await this.dataSource.transaction(async manager => {
        const slims = manager.getRepository(SlimTransaction);
        const docs = manager.getRepository(ExtractedDocument);
        const identity = { userId: owner, externalTransactionId: candidate.externalTransactionId };
        const slim = await slims.findOne({ where: identity, lock: { mode: 'pessimistic_write' } });
        if (!availableForMatch(candidate,slim)) return false;
        const current = await docs.findOne({
          where: { id: document.id, userId: document.userId, businessNumber: document.businessNumber },
          lock: { mode: 'pessimistic_write' },
        });
        if (!current || current.deletedAt || current.matchedTransactionId || current.matchStatus || current.confirmedExpenseId ||
            current.status !== ExtractedDocStatus.PENDING_REVIEW ||
            current.documentKind !== DocumentKind.EXPENSE_INVOICE || !current.date || current.amount == null) return false;
        // Let an explicit upload-to-transaction job finish linking its own file.
        const explicit = await manager.query(
          "SELECT 1 FROM document_processing_jobs WHERE owner=? AND business=? AND drive_file_id=? " +
          "AND purpose='TRANSACTION_LINK' AND state IN ('RESULT_SAVED','COMPLETING') LIMIT 1",
          [owner, current.businessNumber, current.driveFileId],
        );
        if (explicit.length) return false;
        const cache = await manager.getRepository(FullTransactionCache).findOne({
          where: identity, lock: { mode: 'pessimistic_write' },
        });
        if (!cache || !availableForMatch(cache,slim) ||
            this.intakeStrength(current, cache, scorer, business) !== expected) return null;
        if (await hasUnresolvedUnlink(manager,owner,slim?.id ?? 0,current.id) ||
            (current.pairedWithDocumentId && await hasUnresolvedUnlink(manager,owner,slim?.id ?? 0,current.pairedWithDocumentId))) return null;
        const target = await paymentBusiness(manager, owner, slim, cache);
        if (home && target !== current.businessNumber) return null;
        if (await protectedExpense(manager,owner,cache.externalTransactionId,current.businessNumber,current.id,current.pairedWithDocumentId)) return null;
        const moving = !!target && target !== current.businessNumber;
        if (moving && (!move || slim?.privateOverride || cache.privateOverride)) return null;
        const fit = assessEvidence(current,cache,scorer,business);
        if (!fit?.auto) return null;
        const linked = slim ?? await slims.save(slims.create(evidenceIdentity(cache, target)));
        await recordDecision(manager,owner,target || current.businessNumber,linked.id,current.id,'auto',
          fit.reason + ' · פער ימים ' + fit.days);
        await appendLinkEvent(manager,{owner,business:target || current.businessNumber,transactionId:linked.id,
          documentId:current.id,action:'auto',reason:fit.reason + ' · פער ימים ' + fit.days,score:fit.score,doc:current,charge:cache});
        if (moving) await transferIntakeEvidence(manager, move, owner, current, target, linked.id);
        await docs.update(current.id, { matchedTransactionId: linked.id, matchStatus: 'matched' });
        await slims.update(linked.id, {
          matchedDocumentId: current.id,
          ...(target && !slim?.businessNumber ? { businessNumber: target } : {}),
        });
        return true;
      });
    } catch (error) {
      await move?.restore();
      // A protected document must not fall through to a weaker candidate.
      if (error instanceof ConflictException) return null;
      throw error;
    }
  }

  /** Async uploads must recheck both sides inside the write transaction, not before the AI wait. */
  async linkQueuedDocToTx(owner:string,userIndex:number,business:string,documentId:number,transactionId:number,homeEvidenceOnly=false):Promise<void>{
    await this.dataSource.transaction(async manager=>{
      const docs=manager.getRepository(ExtractedDocument),slims=manager.getRepository(SlimTransaction);
      const slim=await slims.findOne({where:{id:transactionId,userId:owner,businessNumber:business},lock:{mode:'pessimistic_write'}});
      const doc=await docs.findOne({where:{id:documentId,userId:userIndex,businessNumber:business},lock:{mode:'pessimistic_write'}});
      if(!doc||!slim||doc.deletedAt)throw new Error('Queued link target unavailable');
      const annualEvidence = homeEvidenceOnly && slim.reviewDisposition === 'annual';
      if (slim.isRejected || (slim.reviewDisposition && !annualEvidence) || (!homeEvidenceOnly && slim.isLocked))
        throw new Error('Queued link target unavailable');
      if (doc.matchedTransactionId === transactionId &&
          (slim.matchedDocumentId === documentId || (homeEvidenceOnly && doc.status === ExtractedDocStatus.ATTACHED)))
        return;
      if(doc.confirmedExpenseId||(!homeEvidenceOnly&&slim.confirmed))throw new Error('Queued link target unavailable');
      if (doc.matchedTransactionId && doc.matchedTransactionId !== transactionId)
        throw new Error('Queued link target changed');
      if (homeEvidenceOnly && (doc.status !== ExtractedDocStatus.PENDING_REVIEW ||
          doc.documentKind !== DocumentKind.EXPENSE_INVOICE || doc.pairedWithDocumentId))
        throw new Error('Queued link document unavailable');
      if (homeEvidenceOnly && (slim.confirmed || slim.isLocked || slim.matchedDocumentId)) {
        await docs.update({ id: doc.id }, {
          status: ExtractedDocStatus.ATTACHED, matchedTransactionId: slim.id, matchStatus: 'manual_link',
        });
        return;
      }
      if (slim.matchedDocumentId && slim.matchedDocumentId !== documentId)
        throw new Error('Queued link target changed');
      if ((await sharedInvoices(manager, owner, business, [slim.id])).has(slim.id))
        throw new ConflictException('Installment already covered by an invoice');
      const charge = await manager.getRepository(FullTransactionCache).findOne({
        where:{userId:owner,externalTransactionId:slim.externalTransactionId},lock:{mode:'pessimistic_write'}});
      if (homeEvidenceOnly && (!charge || charge.isLocked || charge.confirmed || !(Number(charge.amount)<0) ||
          await protectedExpense(manager,owner,slim.externalTransactionId,business,doc.id)))
        throw new Error('Queued link target unavailable');
      await recordManualLink(manager,owner,business,slim.id,doc,charge ?? {},'צירוף מסמך לתנועה');
      await docs.update({id:doc.id},{matchedTransactionId:slim.id,matchStatus:'manual_link'});
      await slims.update({id:slim.id},{matchedDocumentId:doc.id});
    });
  }
  private readonly logger = new Logger(MatchingService.name);

  constructor(
    @InjectRepository(ExtractedDocument)
    private readonly docRepo: Repository<ExtractedDocument>,
    @InjectRepository(SlimTransaction)
    private readonly slimRepo: Repository<SlimTransaction>,
    @InjectRepository(FullTransactionCache)
    private readonly cacheRepo: Repository<FullTransactionCache>,
    private readonly dataSource: DataSource,
    @Optional() private readonly drive?: GoogleDriveService,
    private readonly pairing: DocumentPairingService = new DocumentPairingService(docRepo),
  ) {}

  /**
   * Pair each pending document with the best-fitting unmatched transaction
   * in the [from, to] window, for one business. Idempotent:
   *   • already-matched documents are skipped (their link survives)
   *   • already-matched transactions are excluded from the candidate pool
   *   • running the matcher twice over the same period produces the same
   *     result (modulo new docs or txs arriving in between)
   *
   * Type-specific date windows, exact amounts beyond three days. Unique best fit per document, not global
   * assignment — a doc that arrives later won't displace an earlier doc's
   * existing link even if it's a tighter fit. That tradeoff keeps the
   * implementation simple and matches user expectations ("nothing I
   * already linked will silently move").
   *
   * All writes happen inside one DB transaction so a crash mid-loop can't
   * leave one side of a pair pointing at the other side without the
   * reverse pointer.
   */
  async matchDocumentsForBusiness(
    firebaseId: string,
    userIndex: number,
    businessNumber: string,
    range: { from: Date; to: Date },
    scope?: { documents: number[]; transactions?: number[]; automaticEmail?: boolean },
  ): Promise<{ paired: number; docsConsidered: number; txsConsidered: number }> {
    const tag = `biz=${businessNumber} [${range.from.toISOString().slice(0, 10)}..${range.to.toISOString().slice(0, 10)}]`;
    console.log(`[matcher] START ${tag}`);

    // Adjacent periods are read only as rivals. Never write a pair outside
    // the original review scope just because its comparison window is wider.
    const padding = maxEvidenceDays * 86400000;
    const bounds = { beyond: new Date(range.to.getTime()+padding), before: new Date(range.from.getTime()-padding) };
    const inPeriod = (date: Date, lower: boolean) => date <= range.to && (!lower || date >= range.from);
    // Report preview already pairs before building the unscoped pool.
    if (scope) await this.pairing.pairInvoicesAndReceiptsForBusiness(userIndex, businessNumber, scope);
    const requestedDocs = scope && new Set(scope.documents);
    const requestedTxs = scope?.transactions && new Set(scope.transactions);
    const documentQuery = this.docRepo
      .createQueryBuilder('d')
      .where('d.userId = :uid', { uid: userIndex })
      .andWhere('d.businessNumber = :bn', { bn: businessNumber })
      .andWhere('d.status = :st', { st: ExtractedDocStatus.PENDING_REVIEW })
      .andWhere('d.deletedAt IS NULL')
      .andWhere('d.matchedTransactionId IS NULL')
      .andWhere('d.date <= :beyond', bounds)
      .andWhere(scope ? 'd.date >= :before' : '1=1', bounds)
      .andWhere('d.documentKind = :kind AND d.confirmedExpenseId IS NULL AND d.matchStatus IS NULL', {kind:DocumentKind.EXPENSE_INVOICE})
      .andWhere('d.amount IS NOT NULL')
      .andWhere('d.date IS NOT NULL');
    if (scope?.automaticEmail) {
      documentQuery
        .andWhere('d.documentKind = :kind', { kind: DocumentKind.EXPENSE_INVOICE })
        .andWhere('d.confirmedExpenseId IS NULL')
        .orderBy('d.date', 'ASC')
        .addOrderBy('d.id', 'ASC');
    }
    const docs = await documentQuery.getMany();

    if (docs.length === 0) {
      if(scope) return {paired:0,docsConsidered:0,txsConsidered:0};
      const wider = await this.docRepo
        .createQueryBuilder('d')
        .where('d.userId = :uid', { uid: userIndex })
        .andWhere('d.businessNumber = :bn', { bn: businessNumber })
        .orderBy('d.date', 'DESC')
        .limit(30)
        .getMany();
      const lines = [`[matcher] 0 candidate docs | wider doc pool for biz=${businessNumber}:`];
      if (wider.length === 0) {
        lines.push(`  (no extracted_document rows for this business — OCR may have failed)`);
      } else {
        for (const d of wider) {
          lines.push(`  docId=${d.id} "${d.supplier ?? '?'}" ${d.date} ${d.amount} ${d.currency ?? 'ILS'} status=${d.status} matched=${d.matchedTransactionId ?? '∅'}`);
        }
      }
      console.log(lines.join('\n'));
      return { paired: 0, docsConsidered: 0, txsConsidered: 0 };
    }

    const docLines = [`[matcher] ${docs.length} doc(s):`];
    for (const d of docs) {
      docLines.push(`  docId=${d.id} "${d.supplier ?? '?'}" ${d.date} ${d.amount} ${d.currency ?? 'ILS'}`);
    }
    console.log(docLines.join('\n'));

    // 2) Candidate transactions: expense-classified, not yet confirmed as
    //    an Expense, not already linked to a document, owned by this
    //    business. Join the cache for amount + date.
    //
    const transactionQuery = this.slimRepo
      .createQueryBuilder('slim')
      .innerJoin(
        FullTransactionCache,
        'cache',
        'cache.userId = slim.userId AND cache.externalTransactionId = slim.externalTransactionId',
      )
      .select([
        'slim.id AS slimId',
        'cache.amount AS amount',
        'cache.currency AS currency',
        'cache.merchantName AS merchantName',
        'cache.originalAmount AS originalAmount',
        'cache.originalCurrency AS originalCurrency',
        'cache.ilsAmount AS ilsAmount',
        'cache.transactionDate AS date',
        'cache.installmentNumber AS installmentNumber',
        'cache.installmentCount AS installmentCount',
        'cache.purchaseDate AS purchaseDate',
      ])
      .where('slim.userId = :uid', { uid: firebaseId })
      .andWhere('slim.businessNumber = :bn', { bn: businessNumber })
      .andWhere('slim.isRecognized = true')
      .andWhere('slim.isRejected = false')
      .andWhere('slim.reviewDisposition IS NULL')
      .andWhere('slim.confirmed = false')
      .andWhere('slim.matchedDocumentId IS NULL')
      .andWhere('cache.amount < 0 AND slim.isLocked = false AND slim.hasPhysicalDocument = false')
      .andWhere('slim.privateOverride=false AND cache.isLocked=false AND cache.confirmed=false')
      .andWhere('(cache.transactionDate <= :beyond OR (cache.installmentNumber=1 AND cache.purchaseDate <= :beyond))', bounds)
      .andWhere(scope ? 'cache.transactionDate >= :before' : '1=1', bounds);
    if (scope?.automaticEmail) {
      transactionQuery
        .andWhere('cache.confirmed = false AND cache.isLocked = false')
        .andWhere('cache.amount < 0')
        .andWhere('slim.privateOverride = false AND slim.hasPhysicalDocument = false AND slim.isLocked = false')
        .andWhere('slim.reportScope = :pnl', { pnl: ExpenseReportScope.PNL });
    }
    const txRows = await transactionQuery.getRawMany<Omit<TxForMatching, 'date'> & { date: Date | string }>();

    if (txRows.length === 0) {
      if(scope) return {paired:0,docsConsidered:docs.length,txsConsidered:0};
      // Dump every slim row for THIS USER (any business, any state) so we
      // can spot the common failure modes: row exists but isRecognized=false,
      // confirmed=true, on a different businessNumber, or no slim row at
      // all because classify never reached the DB.
      const wider = await this.slimRepo
        .createQueryBuilder('slim')
        .innerJoin(
          FullTransactionCache,
          'cache',
          'cache.userId = slim.userId AND cache.externalTransactionId = slim.externalTransactionId',
        )
        .select([
          'slim.id AS slimId',
          'slim.isRecognized AS isRecognized',
          'slim.confirmed AS confirmed',
          'slim.matchedDocumentId AS matchedDocumentId',
          'slim.businessNumber AS slimBn',
          'cache.transactionDate AS date',
          'cache.merchantName AS merchantName',
          'COALESCE(ABS(cache.ilsAmount), ABS(cache.amount)) AS amount',
        ])
        .where('slim.userId = :uid', { uid: firebaseId })
        .orderBy('cache.transactionDate', 'DESC')
        .limit(50)
        .getRawMany<any>();
      const lines: string[] = [
        `[matcher] 0 candidate tx for biz=${businessNumber} | wider slim pool for this user:`,
      ];
      if (wider.length === 0) {
        lines.push(`  (none — user has NO slim_transactions rows at all — classify never created them)`);
      } else {
        for (const r of wider) {
          const onTarget = r.slimBn === businessNumber ? '' : ` ⚠ on biz=${r.slimBn ?? '∅'} (not ${businessNumber})`;
          lines.push(
            `  slimId=${r.slimId} "${r.merchantName ?? '?'}" ${r.date} ₪${r.amount} ` +
              `isRecognized=${r.isRecognized} confirmed=${r.confirmed} matched=${r.matchedDocumentId ?? '∅'}${onTarget}`,
          );
        }
      }
      console.log(lines.join('\n'));
      return { paired: 0, docsConsidered: docs.length, txsConsidered: 0 };
    }

    const candidates: TxForMatching[] = txRows.map(r => ({
      ...r,
      slimId: Number(r.slimId),
      // getRawMany loses runtime type info — MySQL DATE columns come back
      // as ISO strings via the driver, not Date instances. Always wrap.
      date: new Date(r.date as any),
    }));

    const txLines = [`[matcher] ${candidates.length} candidate tx(s):`];
    for (const c of candidates) {
      txLines.push(`  slimId=${c.slimId} ${c.date.toISOString().slice(0, 10)} ${c.amount} ${c.currency ?? 'ILS'}`);
    }
    console.log(txLines.join('\n'));

    // Require a unique best candidate in either currency and respect competing documents.
    const consumed = new Set<number>();
    const links: Array<{ docId: number; txId: number; strength: number }> = [];
    const scorer = await loadMerchantScorer(this.dataSource, firebaseId);
    const score = (doc: ExtractedDocument, candidate: TxForMatching) =>
      evidenceRank(doc, candidate, scorer, businessNumber);
    const dismissed = await dismissedPairs(this.dataSource, firebaseId, docs.map(d => d.id), docs);
    const byPayment = new Map<number, Array<{docId:number; fit:ReturnType<typeof assessEvidence>}>>();
    const ranked = docs.map(doc => {
      const possible = candidates.flatMap(candidate => {
        if (dismissed.has(pairKey(candidate.slimId,doc.id))) return [];
        const fit = assessEvidence(doc,candidate,scorer,businessNumber);
        if (!fit) return [];
        if (!byPayment.has(candidate.slimId)) byPayment.set(candidate.slimId,[]);
        byPayment.get(candidate.slimId).push({docId:doc.id,fit});
        return [{candidate,fit}];
      }).sort((a,b) => b.fit.score-a.fit.score);
      return {doc,possible,best:possible[0]?.fit.score ?? 0};
    });
    for (const { doc, best, possible } of ranked.sort((a, b) => b.best - a.best)) {
      const docDate = new Date(doc.date);
      const docAmount = Number(doc.amount);
      const winner = possible[0];
      const rivals = winner ? byPayment.get(winner.candidate.slimId).filter(x => x.docId !== doc.id).map(x=>x.fit) : [];
      const match = winner && !consumed.has(winner.candidate.slimId) &&
        decideEvidence(winner.fit, [...rivals,...possible.slice(1).map(x=>x.fit)]) ? winner.candidate : undefined;

      if (match && inPeriod(docDate,!!scope) && inPeriod(match.date,!!scope) &&
          (!requestedDocs || requestedDocs.has(doc.id)) && (!requestedTxs || requestedTxs.has(match.slimId))) {
        consumed.add(match.slimId);
        links.push({ docId: doc.id, txId: match.slimId, strength: best });
        console.log(
          `[matcher] PAIRED docId=${doc.id} (${docDate.toISOString().slice(0, 10)}, ${docAmount}) ` +
          `↔ slimId=${match.slimId} (${match.date.toISOString().slice(0, 10)}, ${match.amount} ${match.currency ?? 'ILS'}) | ${tag}`,
        );
      } else {
        console.log(
          `[matcher] NO MATCH docId=${doc.id} (${docDate.toISOString().slice(0, 10)}, ${docAmount}) — ` +
          `tried ${candidates.length} candidate(s), no unique eligible fit | ${tag}`,
        );
      }
    }

    if (links.length === 0) {
      console.log(
        `[matcher] DONE 0 pairs | considered ${docs.length} docs × ${candidates.length} txs | ${tag}`,
      );
      return { paired: 0, docsConsidered: docs.length, txsConsidered: candidates.length };
    }

    // 4) Write all pairs in one DB transaction. Two updates per pair (doc
    //    + tx); if any fails, none persist, so we never get the dangling
    //    "doc points to tx, tx doesn't point back" state that would
    //    confuse the review UI.
    let paired = 0;
    await this.dataSource.transaction(async manager => {
      const docTx = manager.getRepository(ExtractedDocument);
      const slimTx = manager.getRepository(SlimTransaction);
      for (const { docId, txId, strength } of links) {
        const slim = await slimTx.findOne({ where: { id: txId, userId: firebaseId, businessNumber }, lock: { mode: 'pessimistic_write' } });
        if (!slim || !slim.isRecognized || slim.privateOverride || slim.hasPhysicalDocument || slim.isRejected || slim.reviewDisposition || slim.confirmed || slim.isLocked || slim.matchedDocumentId != null) continue;
        const doc = await docTx.findOne({ where: { id: docId, userId: userIndex, businessNumber }, lock: { mode: 'pessimistic_write' } });
        if (!doc || doc.deletedAt || doc.confirmedExpenseId || doc.matchStatus || doc.documentKind !== DocumentKind.EXPENSE_INVOICE || doc.status !== ExtractedDocStatus.PENDING_REVIEW || doc.matchedTransactionId != null) continue;
        if (scope?.automaticEmail && (!slim.isRecognized || slim.privateOverride || slim.hasPhysicalDocument ||
            slim.reportScope !== ExpenseReportScope.PNL || doc.confirmedExpenseId ||
            doc.documentKind !== DocumentKind.EXPENSE_INVOICE)) continue;
        const cached = await manager.getRepository(FullTransactionCache).findOne({
          where: { userId: firebaseId, externalTransactionId: slim.externalTransactionId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!cached || cached.privateOverride || cached.confirmed || cached.isLocked || Number(cached.amount) >= 0 ||
            !inPeriod(new Date(cached.transactionDate),!!scope) || !inPeriod(new Date(doc.date),!!scope) ||
            score(doc, { ...cached, slimId: slim.id, date: new Date(cached.transactionDate) }) !== strength) continue;
        const fit = assessEvidence(doc,cached,scorer,businessNumber);
        if (!fit?.auto || await hasUnresolvedUnlink(manager,firebaseId,txId,docId) ||
            (doc.pairedWithDocumentId && await hasUnresolvedUnlink(manager,firebaseId,txId,doc.pairedWithDocumentId))) continue;
        await appendLinkEvent(manager,{owner:firebaseId,business:businessNumber,transactionId:txId,documentId:docId,
          action:'auto',reason:fit.reason + ' · פער ימים ' + fit.days,score:fit.score,doc,charge:cached});
        await recordDecision(manager,firebaseId,businessNumber,txId,docId,'auto',fit.reason + ' · פער ימים ' + fit.days);
        await docTx.update(
          { id: docId },
          { matchedTransactionId: txId, matchStatus: 'matched' },
        );
        await slimTx.update({ id: txId }, { matchedDocumentId: docId });
        paired++;
      }
    });

    console.log(
      `[matcher] DONE paired ${paired} doc↔tx (${docs.length} docs / ${candidates.length} txs considered) | ${tag}`,
    );
    return {
      paired,
      docsConsidered: docs.length,
      txsConsidered: candidates.length,
    };
  }

  /**
   * Manual pair from the review modal — the user clicked "link to
   * existing doc" on a tx_only row. Symmetric writeback like the auto
   * matcher, but `match_status` is stamped "manual_link" so we can later
   * distinguish hand-confirmed pairs from algorithmic ones (useful for
   * tuning the auto thresholds).
   *
   * Caller is responsible for verifying both rows belong to the same user
   * and business; we just re-check ownership defensively before writing.
   */
  async linkDocToTx(
    firebaseId: string,
    businessNumber: string,
    documentId: number,
    slimTransactionId: number,
  ): Promise<void> {
    const doc = await this.docRepo.findOne({ where: { id: documentId } });
    const slim = await this.slimRepo.findOne({ where: { id: slimTransactionId } });
    if (!doc || !slim) {
      throw new Error(`linkDocToTx: doc=${documentId} or tx=${slimTransactionId} not found`);
    }
    if (slim.userId !== firebaseId || doc.businessNumber !== businessNumber || slim.businessNumber !== businessNumber) {
      throw new Error(`linkDocToTx: doc/tx don't belong to business ${businessNumber}`);
    }
    if (doc.matchedTransactionId && doc.matchedTransactionId !== slimTransactionId) {
      throw new Error(`linkDocToTx: doc ${documentId} is already linked to tx ${doc.matchedTransactionId}`);
    }
    if (slim.matchedDocumentId && slim.matchedDocumentId !== documentId) {
      throw new Error(`linkDocToTx: tx ${slimTransactionId} is already linked to doc ${slim.matchedDocumentId}`);
    }

    await this.dataSource.transaction(async manager => {
      const current = await manager.getRepository(SlimTransaction).findOne({
        where: { id: slim.id, userId: firebaseId, businessNumber }, lock: { mode: 'pessimistic_write' },
      });
      if (!current || current.isRejected || current.reviewDisposition || current.confirmed || current.isLocked) throw new Error('Transaction is not available for linking');
      if ((current.matchedDocumentId && current.matchedDocumentId !== documentId) ||
          (await sharedInvoices(manager, firebaseId, businessNumber, [current.id])).has(current.id))
        throw new ConflictException('Transaction already covered by an invoice');
      const fresh = await manager.getRepository(ExtractedDocument).findOne({
        where:{id:documentId,userId:doc.userId,businessNumber},lock:{mode:'pessimistic_write'}});
      if (!fresh || fresh.deletedAt || fresh.confirmedExpenseId || fresh.status !== ExtractedDocStatus.PENDING_REVIEW ||
          (fresh.matchedTransactionId && fresh.matchedTransactionId !== slimTransactionId))
        throw new ConflictException('המסמך השתנה');
      if (fresh.matchedTransactionId === slimTransactionId && current.matchedDocumentId === documentId) return;
      const charge = await manager.getRepository(FullTransactionCache).findOne({
        where:{userId:firebaseId,externalTransactionId:current.externalTransactionId},lock:{mode:'pessimistic_write'}});
      await recordManualLink(manager,firebaseId,businessNumber,slimTransactionId,fresh,charge ?? {});
      await manager.getRepository(ExtractedDocument).update(
        { id: documentId },
        { matchedTransactionId: slimTransactionId, matchStatus: 'manual_link' },
      );
      await manager.getRepository(SlimTransaction).update(
        { id: slimTransactionId },
        { matchedDocumentId: documentId },
      );
    });
    console.log(
      `MatchingService: manual link doc=${documentId} ↔ tx=${slimTransactionId} (biz=${businessNumber})`,
    );
  }
}
