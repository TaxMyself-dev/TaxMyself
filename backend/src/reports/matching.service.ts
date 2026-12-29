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
import { isCardFxFee } from '../transactions/utils/card-fx-fee';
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
  amount: number | string;
  currency?: string | null;
  merchantName?: string | null;
  originalAmount?: number | string | null;
  originalCurrency?: string | null;
  ilsAmount?: number | string | null;
  date: Date;
}

function matchStrength(doc: ExtractedDocument, tx: Omit<TxForMatching, 'slimId' | 'date'>): number {
  const currency = doc.currency || 'ILS';
  if (currency !== 'ILS' && isCardFxFee(tx.merchantName)) return 0;
  const matchesOriginal = (amount: number | string) =>
    Math.round(Math.abs(Number(amount)) * 100) === Math.round(Number(doc.amount) * 100);
  if (currency !== 'ILS') {
    if (tx.originalCurrency === currency && tx.originalAmount != null) {
      return matchesOriginal(tx.originalAmount) ? 2 : 0;
    }
    if (tx.currency === currency) return matchesOriginal(tx.amount) ? 2 : 0;
  }
  const docIls = currency === 'ILS' ? doc.amount : doc.ilsAmount;
  const txIls = !tx.currency || tx.currency === 'ILS' ? tx.amount : tx.ilsAmount;
  return docIls != null && txIls != null &&
    Math.abs(Math.abs(Number(txIls)) - Number(docIls)) <= AMOUNT_TOLERANCE_ILS ? 1 : 0;
}

export function intakeStrength(document: ExtractedDocument, cached: FullTransactionCache): number {
  const days = (new Date(document.date).getTime() - new Date(cached.transactionDate).getTime()) / 86_400_000;
  return Math.abs(Math.round(days)) <= DATE_TOLERANCE_DAYS ? matchStrength(document, cached) : 0;
}

@Injectable()
export class MatchingService {
  /**
   * Automatic intake/sync matching. Existing report and explicit-link callers
   * keep their own business and accounting rules.
   */
  async matchPendingDocuments(owner: string, scope?: { businessNumber: string; driveFileId?: string }): Promise<number> {
    const user = await this.dataSource.getRepository(User).findOne({
      where: { firebaseId: owner }, select: ['index', 'hasOpenBanking'],
    });
    if (!user?.hasOpenBanking) return 0;
    const documents = await this.docRepo.find({
      where: {
        userId: user.index,
        ...scope,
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

    const totals = new Map<string, number>();
    for (const doc of documents) totals.set(doc.businessNumber, (totals.get(doc.businessNumber) ?? 0) + 1);
    const runs = new Map<string, { count: number; finish: Awaited<ReturnType<typeof beginActivity>> }>();
    for (const [business, total] of totals) {
      runs.set(business, { count: 0, finish: await beginActivity(this.dataSource, owner, business, 'match', total) });
    }
    let failed = true;
    try {
      await this.matchActivityGroup(owner, documents, business => runs.get(business).count++);
      failed = false;
      return [...runs.values()].reduce((sum, run) => sum + run.count, 0);
    } finally {
      for (const run of runs.values()) await run.finish(run.count, failed);
    }
  }

  private async matchActivityGroup(owner: string, documents: ExtractedDocument[], onPair: (business: string) => void) {
    const window = DATE_TOLERANCE_DAYS * 86_400_000;
    for (const document of documents) {
      const date = new Date(document.date).getTime();
      if (!Number.isFinite(date)) continue;
      const candidates = await this.cacheRepo.find({
        where: {
          userId: owner,
          transactionDate: Between(new Date(date - window), new Date(date + window)),
          amount: LessThan(0),
          confirmed: false,
          isLocked: false,
        },
        order: { transactionDate: 'ASC', id: 'ASC' },
      });
      if (!candidates.length) continue;
      const recognized = await this.slimRepo.find({
        where: {
          userId: owner,
          businessNumber: document.businessNumber,
          isRecognized: true,
          externalTransactionId: In(candidates.map(candidate => candidate.externalTransactionId)),
        },
        select: ['externalTransactionId'],
      });
      const preferredIds = new Set(recognized.map(slim => slim.externalTransactionId));
      const preferred = candidates.filter(candidate => preferredIds.has(candidate.externalTransactionId));
      const remaining = candidates.filter(candidate => !preferredIds.has(candidate.externalTransactionId));
      for (const tier of [preferred, remaining]) {
        const ranked = tier.map(candidate => ({ candidate, strength: this.intakeStrength(document, candidate) }))
          .filter(({ strength }) => strength > 0)
          .sort((left, right) => right.strength - left.strength);
        let linked = false;
        for (const { candidate } of ranked) {
          linked = await this.linkIntakeCandidate(owner, document, candidate);
          if (linked === null) break;
          if (linked) {
            onPair(document.businessNumber);
            break;
          }
        }
        if (linked !== false) break;
      }
    }
  }

  private intakeStrength(document: ExtractedDocument, cached: FullTransactionCache): number {
    return intakeStrength(document, cached);
  }

  private async linkIntakeCandidate(owner: string, document: ExtractedDocument, candidate: FullTransactionCache): Promise<boolean | null> {
    const move = this.drive && new HomeFileMove(this.drive);
    try {
      return await this.dataSource.transaction(async manager => {
        const slims = manager.getRepository(SlimTransaction);
        const docs = manager.getRepository(ExtractedDocument);
        const identity = { userId: owner, externalTransactionId: candidate.externalTransactionId };
        const slim = await slims.findOne({ where: identity, lock: { mode: 'pessimistic_write' } });
        if (slim && (slim.matchedDocumentId || slim.confirmed || slim.isLocked || slim.isRejected ||
            slim.reviewDisposition || slim.hasPhysicalDocument)) return false;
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
        if (!cache || cache.isLocked || cache.confirmed || Number(cache.amount) >= 0 ||
            !this.intakeStrength(current, cache)) return false;
        const target = await paymentBusiness(manager, owner, slim, cache);
        const moving = !!target && target !== current.businessNumber;
        if (moving && (!move || slim?.privateOverride || cache.privateOverride)) return null;
        // Keep only the stable identity and link when classification is absent.
        const linked = slim ?? await slims.save(slims.create({
          ...identity,
          billId: cache.billId,
          sourceRecordId: cache.sourceRecordId,
          classificationType: null,
          classificationSource: null,
          category: '',
          subCategory: '',
        }));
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
      const closedAnnualEvidence = homeEvidenceOnly && slim.reviewDisposition === 'annual' &&
        (slim.isLocked || slim.confirmed);
      if (slim.isRejected || (slim.reviewDisposition && !closedAnnualEvidence) || (!homeEvidenceOnly && slim.isLocked))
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

    // Exact foreign-currency matches outrank conversions. Ambiguous foreign
    // matches require a human choice, including when Home invokes a batch match.
    const consumed = new Set<number>();
    const links: Array<{ docId: number; txId: number; strength: number }> = [];
    const score = (doc: ExtractedDocument, candidate: TxForMatching) =>
      Math.abs(this.daysBetween(new Date(doc.date), candidate.date)) <= DATE_TOLERANCE_DAYS
        ? matchStrength(doc, candidate) : 0;
    const ranked = docs.map(doc => {
      const scores = candidates.map(candidate => ({ candidate, strength: score(doc, candidate) }));
      const best = scores.reduce((value, { strength }) => Math.max(value, strength), 0);
      return { doc, best, possible: scores.filter(item => best > 0 && item.strength === best) };
    });

    for (const { doc, best, possible } of ranked.sort((a, b) => b.best - a.best)) {
      const docDate = new Date(doc.date);
      const docAmount = Number(doc.amount);
      const strict = scope?.automaticEmail || (doc.currency && doc.currency !== 'ILS');
      const candidate = possible.find(({ candidate }) => !consumed.has(candidate.slimId));
      const competing = strict && candidate && ranked.some(other =>
        other.doc.id !== doc.id &&
        other.best >= best &&
        other.possible.some(item => item.candidate.slimId === candidate.candidate.slimId));
      const match = candidate && (!strict || (possible.length === 1 && !competing))
        ? candidate.candidate : undefined;

      if (match) {
        consumed.add(match.slimId);
        links.push({ docId: doc.id, txId: match.slimId, strength: best });
        console.log(
          `[matcher] PAIRED docId=${doc.id} (${docDate.toISOString().slice(0, 10)}, ${docAmount}) ` +
          `↔ slimId=${match.slimId} (${match.date.toISOString().slice(0, 10)}, ${match.amount} ${match.currency ?? 'ILS'}) | ${tag}`,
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
      for (const { docId, txId, strength } of links) {
        const slim = await slimTx.findOne({ where: { id: txId, userId: firebaseId, businessNumber }, lock: { mode: 'pessimistic_write' } });
        if (!slim || slim.isRejected || slim.reviewDisposition || slim.confirmed || slim.isLocked || slim.matchedDocumentId != null) continue;
        const doc = await docTx.findOne({ where: { id: docId, userId: userIndex, businessNumber }, lock: { mode: 'pessimistic_write' } });
        if (!doc || doc.deletedAt || doc.status !== ExtractedDocStatus.PENDING_REVIEW || doc.matchedTransactionId != null) continue;
        if (scope?.automaticEmail && (!slim.isRecognized || slim.privateOverride || slim.hasPhysicalDocument ||
            slim.reportScope !== ExpenseReportScope.PNL || doc.confirmedExpenseId ||
            doc.documentKind !== DocumentKind.EXPENSE_INVOICE)) continue;
        if (scope?.automaticEmail || (doc.currency && doc.currency !== 'ILS')) {
          const cached = await manager.getRepository(FullTransactionCache).findOne({
            where: { userId: firebaseId, externalTransactionId: slim.externalTransactionId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!cached || cached.confirmed || cached.isLocked || Number(cached.amount) >= 0 ||
              score(doc, { ...cached, slimId: slim.id, date: new Date(cached.transactionDate) }) !== strength) continue;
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
