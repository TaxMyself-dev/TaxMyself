import { DocumentKind } from '../enum';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { User } from '../users/user.entity';
import { MatchingService } from './matching.service';

function fixture(recognized = true, crossBusiness = false) {
  const date = new Date('2026-12-20');
  const doc = {
    id: 10, userId: 100, businessNumber: 'business-a', driveFileId: 'drive-file',
    status: ExtractedDocStatus.PENDING_REVIEW, documentKind: DocumentKind.EXPENSE_INVOICE,
    date, amount: 100, currency: 'ILS',
  };
  const transaction = (id: number, externalTransactionId: string, amount: number) =>
    ({ id, userId: 'owner', externalTransactionId, amount, currency: 'ILS', transactionDate: date, billId: null });
  const other = transaction(1, 'other', -100);
  const preferred = transaction(2, 'preferred', -100.5);
  const classification = { id: 20, businessNumber: crossBusiness ? 'business-b' : 'business-a',
    externalTransactionId: (crossBusiness ? other : preferred).externalTransactionId, isRecognized: true };
  const docs = { find: jest.fn().mockResolvedValue([doc]), findOne: jest.fn().mockResolvedValue(doc), update: jest.fn() };
  const cache = { find: jest.fn().mockResolvedValue(recognized ? [other, preferred] : [other]),
    findOne: jest.fn().mockImplementation(({ where }) =>
      where.externalTransactionId === preferred.externalTransactionId ? preferred : other) };
  const slims = { find: jest.fn().mockResolvedValue(recognized && !crossBusiness ? [classification] : []),
    findOne: jest.fn().mockImplementation(({ where }) =>
      recognized && where.externalTransactionId === classification.externalTransactionId ? classification : null),
    update: jest.fn(), create: jest.fn().mockImplementation(value => value), save: jest.fn().mockResolvedValue({ id: 30 }) };
  const user = { findOne: jest.fn().mockResolvedValue({ index: 100, hasOpenBanking: true }) };
  const getRepository = entity => new Map<any, any>([
    [User, user], [ExtractedDocument, docs], [FullTransactionCache, cache], [SlimTransaction, slims],
  ]).get(entity);
  const query = jest.fn().mockResolvedValue([]);
  const db = { getRepository, transaction: jest.fn(fn => fn({ getRepository, query })) };
  return { docs, cache, slims, query, matcher: new MatchingService(docs as any, slims as any, cache as any, db as any) };
}

describe('automatic intake matching', () => {
  it('stops at the first fitting same-business recognized expense', async () => {
    const { matcher, docs, slims } = fixture();
    const score = jest.spyOn(matcher as any, 'intakeStrength');
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(1);
    expect(docs.update).toHaveBeenCalledWith(10, { matchedTransactionId: 20, matchStatus: 'matched' });
    expect(slims.findOne).toHaveBeenCalledTimes(1);
    expect(score.mock.calls.map(([, candidate]) => (candidate as FullTransactionCache).externalTransactionId))
      .toEqual(['preferred', 'preferred']);
    expect(slims.save).not.toHaveBeenCalled();
  });

  it('links a cache-only transaction without assigning it a business or category', async () => {
    const { matcher, docs, slims, cache } = fixture(false);
    await expect(matcher.matchPendingDocuments('owner', { businessNumber: 'business-a', driveFileId: 'drive-file' })).resolves.toBe(1);
    expect(cache.find).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'owner' }) }));
    expect(slims.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner', category: '', billId: null, classificationType: null }));
    expect(slims.create.mock.calls[0][0]).not.toHaveProperty('businessNumber');
    expect(docs.update).toHaveBeenCalledWith(10, { matchedTransactionId: 30, matchStatus: 'matched' });
  });

  it('links a fallback transaction in another business without changing its classification', async () => {
    const { matcher, docs, slims } = fixture(true, true);
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(1);
    expect(docs.update).toHaveBeenCalledWith(10, { matchedTransactionId: 20, matchStatus: 'matched' });
    expect(slims.update).toHaveBeenCalledWith(20, { matchedDocumentId: 10 });
  });

  it('preserves existing links on either side when matching is rerun', async () => {
    const { matcher, docs, slims } = fixture();
    slims.findOne.mockResolvedValueOnce({ id: 20, matchedDocumentId: 9 });

    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(1);
    expect(slims.update).toHaveBeenCalledTimes(1);
    expect(slims.update).toHaveBeenCalledWith(30, { matchedDocumentId: 10 });
    expect(docs.update).toHaveBeenCalledWith(10, { matchedTransactionId: 30, matchStatus: 'matched' });

    const document = await docs.findOne();
    docs.findOne.mockResolvedValue({ ...document, matchedTransactionId: 30 });
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(0);
    expect(docs.update).toHaveBeenCalledTimes(1);
    expect(slims.update).toHaveBeenCalledTimes(1);
  });

  it('leaves pending documents alone with an empty cache', async () => {
    const { matcher, docs, cache } = fixture();
    cache.find.mockResolvedValue([]);
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(0);
    expect(docs.update).not.toHaveBeenCalled();
  });

  it('waits for an explicit upload-to-transaction link to finish', async () => {
    const { matcher, docs, query } = fixture(false);
    query.mockResolvedValue([{ found: 1 }]);
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(0);
    expect(docs.update).not.toHaveBeenCalled();
  });
});
