import { MatchingService } from '../reports/matching.service';
import { ExtractedDocument } from '../documents/extracted-document.entity';
describe('queued transaction-link completion (mock DB)', () => {
  function subject() {
    const doc: any = {
        id: 1,
        userId: 8,
        businessNumber: 'biz',
        matchedTransactionId: null,
      },
      slim: any = {
        id: 2,
        userId: 'owner',
        businessNumber: 'biz',
        matchedDocumentId: null,
      };
    const docs = {
        findOne: jest.fn().mockResolvedValue(doc),
        update: jest.fn(),
      },
      slims = { findOne: jest.fn().mockResolvedValue(slim), update: jest.fn() };
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: (entity: any) =>
        entity === ExtractedDocument ? docs : slims,
    };
    const db = { transaction: async (fn: any) => fn(manager) };
    return {
      manager,
      doc,
      slim,
      docs,
      slims,
      service: new MatchingService(
        docs as any,
        slims as any,
        {} as any,
        db as any,
      ),
    };
  }
  it.each(['queued', 'direct'])('blocks a second primary invoice on a covered installment (%s)', async path => {
    const t = subject();
    t.manager.query.mockResolvedValue([{ id: 2, evidenceId: 99 }]);
    await expect(path === 'queued' ? t.service.linkQueuedDocToTx('owner', 8, 'biz', 1, 2)
      : t.service.linkDocToTx('owner', 'biz', 1, 2)).rejects.toThrow('already covered');
    expect(t.docs.update).not.toHaveBeenCalled();
    expect(t.slims.update).not.toHaveBeenCalled();
  });
  it('locks and revalidates ownership of both rows inside the transaction', async () => {
    const t = subject();
    await t.service.linkQueuedDocToTx('owner', 8, 'biz', 1, 2);
    expect(t.docs.findOne).toHaveBeenCalledWith({
      where: { id: 1, userId: 8, businessNumber: 'biz' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(t.slims.findOne).toHaveBeenCalledWith({
      where: { id: 2, userId: 'owner', businessNumber: 'biz' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(t.docs.update).toHaveBeenCalledTimes(1);
    expect(t.slims.update).toHaveBeenCalledTimes(1);
  });
  it('does not overwrite another link that appeared during the AI wait', async () => {
    const t = subject();
    t.slim.matchedDocumentId = 99;
    await expect(
      t.service.linkQueuedDocToTx('owner', 8, 'biz', 1, 2),
    ).rejects.toThrow('changed');
    expect(t.docs.update).not.toHaveBeenCalled();
  });
  it('does not attach to a transaction that was approved meanwhile', async () => {
    const t = subject();
    t.slim.confirmed = true;
    await expect(
      t.service.linkQueuedDocToTx('owner', 8, 'biz', 1, 2),
    ).rejects.toThrow('unavailable');
    expect(t.docs.update).not.toHaveBeenCalled();
  });
  it('completes an explicit home upload to an approved and locked payment without changing its accounting fields', async () => {
    const t = subject();
    t.slim.confirmed = true;
    t.slim.isLocked = true;
    t.slim.matchedDocumentId = 44;
    t.doc.status = 'pending_review';
    t.doc.documentKind = 'EXPENSE_INVOICE';
    await t.service.linkQueuedDocToTx('owner', 8, 'biz', 1, 2, true);
    expect(t.slims.update).not.toHaveBeenCalled();
    expect(t.docs.update).toHaveBeenCalledWith({ id: 1 },
      { status: 'attached', matchedTransactionId: 2, matchStatus: 'manual_link' });
  });
  it('acknowledges its already completed link after a completion-status crash', async () => {
    const t = subject();
    t.doc.matchedTransactionId = 2;
    t.slim.matchedDocumentId = 1;
    t.slim.confirmed = true;
    await t.service.linkQueuedDocToTx('owner', 8, 'biz', 1, 2);
    expect(t.docs.update).not.toHaveBeenCalled();
  });
  it('rejects an absent/foreign target before writing', async () => {
    const t = subject();
    t.slims.findOne.mockResolvedValue(null);
    await expect(
      t.service.linkQueuedDocToTx('owner', 8, 'biz', 1, 2),
    ).rejects.toThrow('unavailable');
    expect(t.docs.update).not.toHaveBeenCalled();
  });
});
