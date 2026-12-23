import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { DocumentKind, ExpenseReportScope } from '../enum';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';

/** Matching tolerances. Tuned against Israeli card / bank statements where
 *  the merchant clearing date often drifts a day or two from the invoice
 *  date, and rounding can shift agorot by a few cents. Bumping either side
 *  starts producing false-positive pairs in noisy data. */
const DATE_TOLERANCE_DAYS = 3;
const AMOUNT_TOLERANCE_ILS = 1;

/**
 * One pending tx scoped to a single business + period, joined to its cache
 * row so we have amount + date for matching. The shape is internal — the
 * service hands back nothing; callers re-query via getReportPreview after
 * the matcher has written its links.
 */
interface TxForMatching {
  slimId: number;
  amount: number;          // positive ILS value
  date: Date;
}

@Injectable()
export class MatchingService {
  /** Async uploads must recheck both sides inside the write transaction, not before the AI wait. */
  async linkQueuedDocToTx(owner:string,userIndex:number,business:string,documentId:number,transactionId:number):Promise<void>{
    await this.dataSource.transaction(async manager=>{
      const docs=manager.getRepository(ExtractedDocument),slims=manager.getRepository(SlimTransaction);
      const slim=await slims.findOne({where:{id:transactionId,userId:owner,businessNumber:business},lock:{mode:'pessimistic_write'}});
      const doc=await docs.findOne({where:{id:documentId,userId:userIndex,businessNumber:business},lock:{mode:'pessimistic_write'}});
      if(!doc||!slim||doc.deletedAt)throw new Error('Queued link target unavailable');
      if(slim.isRejected||slim.reviewDisposition||slim.isLocked)throw new Error('Queued link target unavailable');
      if(doc.matchedTransactionId===transactionId&&slim.matchedDocumentId===documentId)return;
      if(doc.confirmedExpenseId||slim.confirmed||slim.isRejected||slim.reviewDisposition)throw new Error('Queued link target unavailable');
      if((doc.matchedTransactionId&&doc.matchedTransactionId!==transactionId)||(slim.matchedDocumentId&&slim.matchedDocumentId!==documentId))throw new Error('Queued link target changed');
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
  ) {}

  /**
   * Pair each pending document with the best-fitting unmatched transaction
   * in the [from, to] window, for one business. Idempotent:
   *   • already-matched documents are skipped (their link survives)
   *   • already-matched transactions are excluded from the candidate pool
   *   • running the matcher twice over the same period produces the same
   *     result (modulo new docs or txs arriving in between)
   *
   * Tolerances: ±3 days on date, ±1 NIS on amount. First-fit, not optimal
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

    // Date filter: only an upper bound (date <= to). The lower bound is
    // intentionally dropped — late-arriving docs from previous periods
    // (e.g. a December invoice that lands in March) should still be
    // reviewable when the user runs a later report; only docs DATED AFTER
    // the period (i.e. belonging to a later period) are excluded. Same
    // rule on the tx-candidate query below.
    const documentQuery = this.docRepo
      .createQueryBuilder('d')
      .where('d.userId = :uid', { uid: userIndex })
      .andWhere('d.businessNumber = :bn', { bn: businessNumber })
      .andWhere('d.status = :st', { st: ExtractedDocStatus.PENDING_REVIEW })
      .andWhere('d.deletedAt IS NULL')
      .andWhere('d.matchedTransactionId IS NULL')
      .andWhere('d.date <= :to', { to: range.to })
      .andWhere(scope ? 'd.id IN (:...docs) AND d.date >= :from' : '1=1', scope ? {docs:scope.documents,from:range.from} : {})
      .andWhere('d.amount IS NOT NULL')
      .andWhere('d.date IS NOT NULL');
    if (scope?.automaticEmail) {
      documentQuery
        .andWhere('d.documentKind = :kind', { kind: DocumentKind.EXPENSE_INVOICE })
        .andWhere('d.confirmedExpenseId IS NULL')
        .andWhere('(d.currency = :ils OR d.ilsAmount IS NOT NULL)', { ils: 'ILS' })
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
    //    `COALESCE(cache.ilsAmount, ABS(cache.amount))` matches the FX
    //    handling everywhere else: ilsAmount is the pre-converted absolute
    //    ILS value for non-ILS rows; for ILS rows it's NULL and we fall
    //    back to ABS(amount) since expense amounts are stored negative.
    const transactionQuery = this.slimRepo
      .createQueryBuilder('slim')
      .innerJoin(
        FullTransactionCache,
        'cache',
        'cache.userId = slim.userId AND cache.externalTransactionId = slim.externalTransactionId',
      )
      .select([
        'slim.id AS slimId',
        // ABS on BOTH branches: cache.amount is signed (negative for
        // expenses) and so is cache.ilsAmount for non-ILS rows. The doc
        // side is always positive (invoice totals), so we compare
        // magnitudes only.
        'COALESCE(ABS(cache.ilsAmount), ABS(cache.amount)) AS amount',
        'cache.transactionDate AS date',
      ])
      .where('slim.userId = :uid', { uid: firebaseId })
      .andWhere('slim.businessNumber = :bn', { bn: businessNumber })
      .andWhere('slim.isRecognized = true')
      .andWhere('slim.isRejected = false')
      .andWhere('slim.reviewDisposition IS NULL')
      .andWhere('slim.confirmed = false')
      .andWhere('slim.matchedDocumentId IS NULL')
      // Upper bound only — see docs query above for rationale.
      .andWhere('cache.transactionDate <= :to', { to: range.to })
      .andWhere(scope?.transactions ? 'slim.id IN (:...txs) AND cache.transactionDate >= :from' : '1=1',
        scope?.transactions ? { txs: scope.transactions, from: range.from } : {});
    if (scope?.automaticEmail) {
      transactionQuery
        .andWhere('cache.confirmed = false AND cache.isLocked = false')
        .andWhere('cache.transactionDate >= :from', { from: range.from })
        .andWhere('cache.amount < 0')
        .andWhere('(cache.currency = :ils OR cache.ilsAmount IS NOT NULL)', { ils: 'ILS' })
        .andWhere('slim.privateOverride = false AND slim.hasPhysicalDocument = false AND slim.isLocked = false')
        .andWhere('slim.reportScope = :pnl', { pnl: ExpenseReportScope.PNL });
    }
    const txRows = await transactionQuery.getRawMany<{ slimId: number; amount: string | number; date: Date | string }>();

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
      slimId: Number(r.slimId),
      amount: Number(r.amount),
      // getRawMany loses runtime type info — MySQL DATE columns come back
      // as ISO strings via the driver, not Date instances. Always wrap.
      date: new Date(r.date as any),
    }));

    const txLines = [`[matcher] ${candidates.length} candidate tx(s):`];
    for (const c of candidates) {
      txLines.push(`  slimId=${c.slimId} ${c.date.toISOString().slice(0, 10)} ₪${c.amount}`);
    }
    console.log(txLines.join('\n'));

    // 3) Pair greedily — first match wins. Track consumed slimIds so a tx
    //    can pair with at most one doc per run. We deliberately don't try
    //    a Hungarian/optimal-assignment match: it's a much heavier
    //    algorithm and the user-visible benefit (a few percent fewer
    //    misalignments) doesn't justify the complexity. If our first-fit
    //    produces too many wrong pairs in practice, we can revisit.
    const consumed = new Set<number>();
    const links: Array<{ docId: number; txId: number }> = [];
    const fits = (doc: ExtractedDocument, candidate: TxForMatching) => {
      const amount = Number(doc.ilsAmount ?? doc.amount);
      return Math.abs(this.daysBetween(new Date(doc.date as any), candidate.date)) <= DATE_TOLERANCE_DAYS &&
        Math.abs(candidate.amount - amount) <= AMOUNT_TOLERANCE_ILS;
    };

    for (const doc of docs) {
      // doc.date is typed `string | null` on the entity but TypeORM may
      // hand back a Date for MySQL DATE columns depending on driver
      // version. Wrap unconditionally — new Date(Date) clones safely.
      const docDate = new Date(doc.date as any);
      // Prefer the ILS-normalized amount (populated at OCR time for
      // non-ILS docs via FxRateService) so the comparison against the
      // tx side — which is also ILS via cache.ilsAmount — is apples to
      // apples. Falls back to doc.amount for ILS docs and pre-migration
      // legacy rows that lack ils_amount.
      const docAmount = doc.ilsAmount != null ? Number(doc.ilsAmount) : Number(doc.amount);

      const available = (candidate: TxForMatching) => !consumed.has(candidate.slimId) && fits(doc, candidate);
      let match: TxForMatching | undefined;
      if (scope?.automaticEmail) {
        const possible = candidates.filter(available);
        if (possible.length === 1 && !docs.some(other => other.id !== doc.id && fits(other, possible[0]))) {
          match = possible[0];
        }
      } else {
        match = candidates.find(available);
      }

      if (match) {
        consumed.add(match.slimId);
        links.push({ docId: doc.id, txId: match.slimId });
        console.log(
          `[matcher] PAIRED docId=${doc.id} (${docDate.toISOString().slice(0, 10)}, ${docAmount}) ` +
          `↔ slimId=${match.slimId} (${match.date.toISOString().slice(0, 10)}, ₪${match.amount}) | ${tag}`,
        );
      } else {
        console.log(
          `[matcher] NO MATCH docId=${doc.id} (${docDate.toISOString().slice(0, 10)}, ${docAmount}) — ` +
          `tried ${candidates.length} candidate(s), none within ±${DATE_TOLERANCE_DAYS}d / ±${AMOUNT_TOLERANCE_ILS}₪ | ${tag}`,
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
      for (const { docId, txId } of links) {
        const slim = await slimTx.findOne({ where: { id: txId, userId: firebaseId, businessNumber }, lock: { mode: 'pessimistic_write' } });
        if (!slim || slim.isRejected || slim.reviewDisposition || slim.confirmed || slim.isLocked || slim.matchedDocumentId != null) continue;
        const doc = await docTx.findOne({ where: { id: docId, userId: userIndex, businessNumber }, lock: { mode: 'pessimistic_write' } });
        if (!doc || doc.deletedAt || doc.status !== ExtractedDocStatus.PENDING_REVIEW || doc.matchedTransactionId != null) continue;
        if (scope?.automaticEmail && (!slim.isRecognized || slim.privateOverride || slim.hasPhysicalDocument ||
            slim.reportScope !== ExpenseReportScope.PNL || doc.confirmedExpenseId ||
            doc.documentKind !== DocumentKind.EXPENSE_INVOICE)) continue;
        if (scope?.automaticEmail) {
          const cached = await manager.getRepository(FullTransactionCache).findOne({
            where: { userId: firebaseId, externalTransactionId: slim.externalTransactionId },
            lock: { mode: 'pessimistic_write' },
          });
          const amount = cached?.ilsAmount ?? (cached?.currency === 'ILS' ? cached.amount : null);
          if (!cached || cached.confirmed || cached.isLocked || Number(cached.amount) >= 0 || amount == null ||
              !fits(doc, { slimId: slim.id, amount: Math.abs(Number(amount)), date: new Date(cached.transactionDate) })) continue;
        }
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

  /** Whole-day difference, ignoring time-of-day. Both inputs are stored as
   *  DATE columns in MySQL so the time component is 00:00 UTC already, but
   *  we round defensively in case anyone passes a Date constructed from a
   *  full timestamp. */
  private daysBetween(a: Date, b: Date): number {
    const ms = a.getTime() - b.getTime();
    return Math.round(ms / (1000 * 60 * 60 * 24));
  }
}
