import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ReportReviewService } from './report-review.service';
import { MatchingService } from './matching.service';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { User } from '../users/user.entity';

const uid = 'owner';
const businessNumber = '123456789';
const base = { id: 8, userId: uid, businessNumber, externalTransactionId: 'bank-id',
  isRecognized: true, isRejected: false, confirmed: false, isLocked: false, matchedDocumentId: 12 };

function fixture(row: any = { ...base }) {
  const slim = { findOne: jest.fn().mockResolvedValue(row), update: jest.fn().mockResolvedValue({ affected: 1 }) };
  const docs = { findOne: jest.fn().mockResolvedValue({ id: 12, userId: 3, businessNumber,
    status: ExtractedDocStatus.PENDING_REVIEW, matchedTransactionId: 8 }), update: jest.fn() };
  const users = { findOneOrFail: jest.fn().mockResolvedValue({ index: 3 }) };
  const manager = { getRepository: jest.fn(entity => entity === SlimTransaction ? slim : entity === ExtractedDocument ? docs : entity === User ? users : undefined) };
  const ds = { transaction: jest.fn(callback => callback(manager)) };
  const review: any = Object.create(ReportReviewService.prototype);
  Object.assign(review, { dataSource: ds, assertBusinessOwnership: jest.fn().mockResolvedValue(undefined),
    slimRepo: slim, cacheRepo: { findOne: jest.fn() }, expensesService: { addExpense: jest.fn() } });
  const matching = new MatchingService(docs as any, slim as any, {} as any, ds as any);
  return { review, matching, slim, docs, ds };
}

describe('durable bank transaction rejection', () => {
  it.each(['deferred', 'annual'])('persists %s routing and blocks stale approval/linking', async disposition => {
    const { review, slim } = fixture({ ...base, matchedDocumentId: null });
    await review.routeTx(uid, businessNumber, 8, disposition);
    expect(slim.update).toHaveBeenCalledWith({ id: 8, userId: uid, businessNumber }, {
      reviewDisposition: disposition, reviewDispositionDocumentId: null,
    });
    slim.findOne.mockResolvedValue({ ...base, matchedDocumentId: null, reviewDisposition: disposition });
    await expect(review.loadTxPair(uid, businessNumber, 8)).rejects.toThrow();
  });

  it.each([{ ...base }, { ...base, confirmed: true }, { ...base, isLocked: true }, { ...base, isRejected: true }])('refuses routing a changed or resolved row', async row => {
    const { review, slim } = fixture(row);
    await expect(review.routeTx(uid, businessNumber, 8, 'deferred')).rejects.toThrow();
    expect(slim.update).not.toHaveBeenCalled();
  });
  it('persists the decision under owner/business lock, detaches but retains the document and classification', async () => {
    const { review, slim, docs } = fixture();
    await expect(review.rejectTx(uid, businessNumber, 8)).resolves.toEqual({ ok: true });
    expect(review.assertBusinessOwnership).toHaveBeenCalledWith(uid, businessNumber);
    expect(slim.findOne).toHaveBeenCalledWith({ where: { id: 8, userId: uid, businessNumber }, lock: { mode: 'pessimistic_write' } });
    expect(slim.update).toHaveBeenCalledWith({ id: 8, userId: uid, businessNumber }, { isRejected: true, matchedDocumentId: null });
    expect(docs.update).toHaveBeenCalledWith({ userId: 3, businessNumber, matchedTransactionId: 8 },
      { matchedTransactionId: null, matchStatus: null });
  });

  it('restores only by explicit action, without inventing a new match or changing catalog law', async () => {
    const { review, slim, docs } = fixture({ ...base, isRejected: true, matchedDocumentId: null });
    await review.restoreTx(uid, businessNumber, 8);
    expect(slim.update).toHaveBeenCalledWith({ id: 8, userId: uid, businessNumber }, { isRejected: false });
    expect(docs.update).not.toHaveBeenCalled();
  });

  it.each([null, { ...base, confirmed: true }, { ...base, isLocked: true }])('refuses unavailable, confirmed or locked rows', async row => {
    const { review, slim, docs } = fixture(row);
    await expect(review.rejectTx(uid, businessNumber, 8)).rejects.toThrow();
    await expect(review.restoreTx(uid, businessNumber, 8)).rejects.toThrow();
    expect(slim.update).not.toHaveBeenCalled();
    expect(docs.update).not.toHaveBeenCalled();
  });

  it('stops before a transaction when business ownership is invalid', async () => {
    const { review, ds } = fixture();
    review.assertBusinessOwnership.mockRejectedValue(new NotFoundException());
    await expect(review.rejectTx('intruder', businessNumber, 8)).rejects.toThrow();
    expect(ds.transaction).not.toHaveBeenCalled();
  });

  it('blocks stale approval and linking requests before reading financial cache', async () => {
    const { review } = fixture({ ...base, isRejected: true });
    await expect(review.approveTxNoDoc(uid, businessNumber, 8)).rejects.toBeInstanceOf(BadRequestException);
    await expect(review.loadTxPair(uid, businessNumber, 8)).rejects.toBeInstanceOf(BadRequestException);
    expect(review.cacheRepo.findOne).not.toHaveBeenCalled();
    expect(review.expensesService.addExpense).not.toHaveBeenCalled();
  });

  it('rechecks rejection inside matched approval after the initial read', async () => {
    const { review } = fixture({ ...base, isRejected: true });
    review.loadMatchedPair = jest.fn().mockResolvedValue({ slim: base, cache: { transactionDate: '2026-01-01', amount: -100 },
      doc: { id: 12, amount: 100, currency: 'ILS', date: '2026-01-01' } });
    await expect(review.approveMatched(uid, businessNumber, 12, 8)).rejects.toBeInstanceOf(BadRequestException);
    expect(review.expensesService.addExpense).not.toHaveBeenCalled();
  });

  it.each(['linkDocToTx', 'linkQueuedDocToTx'])('%s cannot attach evidence to a rejected payment', async method => {
    const { matching, slim, docs } = fixture({ ...base, isRejected: true, matchedDocumentId: null });
    const result = method === 'linkDocToTx' ? matching.linkDocToTx(uid, businessNumber, 12, 8)
      : matching.linkQueuedDocToTx(uid, 3, businessNumber, 12, 8);
    await expect(result).rejects.toThrow();
    expect(slim.update).not.toHaveBeenCalled();
    expect(docs.update).not.toHaveBeenCalled();
  });
});

describe('rejecting a complete matched review row', () => {
  it('rejects both owned records together, retains classification and records the document reason', async () => {
    const { review, slim, docs, ds } = fixture();
    await expect(review.rejectMatched(uid, businessNumber, 12, 8, ' duplicate ')).resolves.toEqual({ ok: true });
    expect(ds.transaction).toHaveBeenCalledTimes(1);
    expect(docs.findOne).toHaveBeenCalledWith({ where: { id: 12, userId: 3, businessNumber }, lock: { mode: 'pessimistic_write' } });
    expect(docs.update).toHaveBeenCalledWith({ id: 12, userId: 3, businessNumber }, {
      status: ExtractedDocStatus.REJECTED, rejectionReason: 'duplicate', matchedTransactionId: null, matchStatus: null,
    });
    expect(slim.update).toHaveBeenCalledWith({ id: 8, userId: uid, businessNumber }, { isRejected: true, matchedDocumentId: null });
  });

  it.each([null, { ...base, isLocked: true }, { ...base, confirmed: true },
    { ...base, isRejected: true }, { ...base, matchedDocumentId: 99 }])('refuses unavailable or changed transactions before any write', async row => {
    const { review, slim, docs } = fixture(row);
    await expect(review.rejectMatched(uid, businessNumber, 12, 8)).rejects.toThrow();
    expect(slim.update).not.toHaveBeenCalled(); expect(docs.update).not.toHaveBeenCalled();
  });

  it.each([null, { status: ExtractedDocStatus.APPROVED }, { confirmedExpenseId: 40 },
    { deletedAt: new Date() }, { matchedTransactionId: 99 }, { status: ExtractedDocStatus.REJECTED }])('refuses unavailable or changed documents before any write', async change => {
    const { review, slim, docs } = fixture();
    docs.findOne.mockResolvedValue(change === null ? null : { id: 12, status: ExtractedDocStatus.PENDING_REVIEW, matchedTransactionId: 8, ...change });
    await expect(review.rejectMatched(uid, businessNumber, 12, 8)).rejects.toThrow();
    expect(slim.update).not.toHaveBeenCalled(); expect(docs.update).not.toHaveBeenCalled();
  });

  it('includes the paired invoice without touching unrelated documents in the same file', async () => {
    const { review, docs } = fixture();
    docs.findOne.mockResolvedValueOnce({ id: 12, status: ExtractedDocStatus.PENDING_REVIEW, matchedTransactionId: 8, pairedWithDocumentId: 13 });
    docs.findOne.mockResolvedValueOnce({ id: 13, status: ExtractedDocStatus.PAIRED, pairedWithDocumentId: 12 });
    await review.rejectMatched(uid, businessNumber, 12, 8);
    expect(docs.update).toHaveBeenCalledTimes(2);
    expect(docs.update).toHaveBeenCalledWith({ id: 13, userId: 3, businessNumber }, expect.objectContaining({ status: ExtractedDocStatus.REJECTED }));
  });

  it('refuses a paired document that has already been approved', async () => {
    const { review, docs, slim } = fixture();
    docs.findOne.mockResolvedValueOnce({ id: 12, status: ExtractedDocStatus.PENDING_REVIEW, matchedTransactionId: 8, pairedWithDocumentId: 13 });
    docs.findOne.mockResolvedValueOnce({ id: 13, status: ExtractedDocStatus.APPROVED, pairedWithDocumentId: 12 });
    await expect(review.rejectMatched(uid, businessNumber, 12, 8)).rejects.toThrow();
    expect(docs.update).not.toHaveBeenCalled(); expect(slim.update).not.toHaveBeenCalled();
  });

  it('propagates a write failure to the transaction manager instead of accepting a partial rejection', async () => {
    const { review, docs, slim, ds } = fixture();
    slim.update.mockRejectedValue(new Error('write failed'));
    await expect(review.rejectMatched(uid, businessNumber, 12, 8)).rejects.toThrow('write failed');
    expect(docs.update).toHaveBeenCalled();
    expect(ds.transaction).toHaveBeenCalledTimes(1);
  });

  it('checks business ownership and reason length before any writes', async () => {
    const { review, ds } = fixture();
    await expect(review.rejectMatched(uid, businessNumber, 12, 8, 'x'.repeat(501))).rejects.toThrow();
    review.assertBusinessOwnership.mockRejectedValue(new NotFoundException());
    await expect(review.rejectMatched('intruder', businessNumber, 12, 8)).rejects.toThrow();
    expect(ds.transaction).not.toHaveBeenCalled();
  });
});
