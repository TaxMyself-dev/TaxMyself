import { ConflictException } from '@nestjs/common';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import { DocumentKind } from '../enum';
import { Expense } from '../expenses/expenses.entity';
import { Bill } from '../transactions/bill.entity';
import { paymentBusiness, transferIntakeEvidence } from './intake-transfer';

describe('intake evidence ownership', () => {
  const scope = { userId: 17, businessNumber: 'a', documentKind: DocumentKind.EXPENSE_INVOICE };
  function fixture() {
    const receipt = { ...scope, id: 3, documentType: ExtractedDocumentType.INVOICE_RECEIPT_PAIR,
      status: ExtractedDocStatus.PENDING_REVIEW, pairedWithDocumentId: 4 };
    const invoice = { ...scope, id: 4, documentType: ExtractedDocumentType.INVOICE,
      status: ExtractedDocStatus.PAIRED, pairedWithDocumentId: 3 };
    const manager = {
      findOne: jest.fn(async (entity: any) => entity === ExtractedDocument ? invoice : null),
      query: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const move = { move: jest.fn() };
    const run = () => transferIntakeEvidence(manager as any, move as any, 'alice', receipt as any, 'b', 91);
    return { manager, move, run, receipt, invoice };
  }

  it('moves reciprocal pairs together without copying the link to the hidden invoice', async () => {
    const { manager, move, run, receipt, invoice } = fixture();
    await run();
    expect(move.move).toHaveBeenCalledWith(manager, 'alice', 17, 'a', 'b', [receipt, invoice]);
    expect(manager.update.mock.calls.map(([, key, data]) =>
      [key.userId, key.businessNumber, key.id, data.businessNumber, data.matchedTransactionId]))
      .toEqual([[17,'a',3,'b',undefined], [17,'a',4,'b',undefined]]);
  });

  it.each([
    { pairedWithDocumentId: 99 }, { deletedAt: new Date() }, { confirmedExpenseId: 1 },
    { matchStatus: 'manual_link' }, { matchedTransactionId: 42 }, { vatReportingDate: '10/2026' },
  ])('leaves both files untouched on an unsafe partner %j', async change => {
    const { run, invoice, move } = fixture();
    Object.assign(invoice, change);
    await expect(run()).rejects.toThrow(ConflictException);
    expect(move.move).not.toHaveBeenCalled();
  });

  it('refuses a document already used for an expense', async () => {
    const { manager, move, run } = fixture();
    manager.findOne.mockResolvedValueOnce(null);
    await expect(run()).rejects.toThrow(ConflictException);
    const other = fixture();
    other.manager.findOne.mockImplementation(async entity => entity === Expense ? ({} as any) : other.invoice);
    await expect(other.run()).rejects.toThrow(ConflictException);
    expect(other.move.move).not.toHaveBeenCalled();
    expect(move.move).not.toHaveBeenCalled();
  });

  it('preserves owner decisions on document overrides', async () => {
    const { manager, move, run } = fixture();
    manager.query.mockResolvedValue([{ found: 1 }]);
    await expect(run()).rejects.toThrow(ConflictException);
    expect(move.move).not.toHaveBeenCalled();
  });

  it('uses the same slim/cache/owned bill scope as the Home query', async () => {
    const manager = { findOne: jest.fn().mockResolvedValue({ businessNumber: 'bill' }) };
    const read = (slim?: string, cache?: string) =>
      paymentBusiness(manager as any, 'alice', {businessNumber: slim} as any, { businessNumber: cache, billId: 15 } as any);
    expect(await read('slim', 'cache')).toBe('slim');
    expect(await read(undefined, 'cache')).toBe('cache');
    expect(manager.findOne).not.toHaveBeenCalled();
    expect(await read()).toBe('bill');
    expect(manager.findOne).toHaveBeenCalledWith(Bill, expect.objectContaining({ where: {id:15,userId:'alice'} }));
    manager.findOne.mockResolvedValue(null);
    await expect(read()).rejects.toThrow(ConflictException);
  });
});
