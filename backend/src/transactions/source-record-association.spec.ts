import { TransactionsService } from './transactions.service';
import { SourceType } from '../enum';
import { Bill } from './bill.entity';
import { Source } from './source.entity';
import { FullTransactionCache } from './full-transaction-cache.entity';
import { User } from '../users/user.entity';
describe('bill association by permanent source', () => {
  function setup(rows: any[]) {
    const bill = { id: 7, userId: 'u', billName: 'Business', businessNumber: '123' };
    const sources = { find: jest.fn().mockResolvedValue(rows), save: jest.fn() };
    const cache = { update: jest.fn() };
    const owner = { findOne: jest.fn().mockResolvedValue({ firebaseId: 'u' }) };
    const bills = { findOne: jest.fn().mockResolvedValue(bill) };
    const repos = new Map<any, any>([[Bill, bills], [Source, sources], [FullTransactionCache, cache], [User, owner]]);
    const manager = { transaction: jest.fn(async work => work({ getRepository: entity => repos.get(entity) })) };
    const service = new TransactionsService({} as any, {} as any,
      bills as any, { ...sources, manager } as any, {} as any,
      {} as any, cache as any, {} as any, {} as any, {} as any);
    return { service, sources, cache, owner, manager };
  }
  it('backfills only the chosen source even when the spouse has the same number', async () => {
    const { service, sources, cache, owner, manager } = setup([{ id: 22, userId: 'u', sourceName: '1234', sourceType: SourceType.CREDIT_CARD, connectionRole: 'spouse' }]);
    await service.addSourceToBill(7, '1234', SourceType.CREDIT_CARD, 'u', 22);
    expect(manager.transaction).toHaveBeenCalledTimes(1);
    expect(owner.findOne).toHaveBeenCalledWith({ where: { firebaseId: 'u' }, lock: { mode: 'pessimistic_write' } });
    expect(sources.find).toHaveBeenCalledWith({ where: { userId: 'u', id: 22, sourceName: '1234' } });
    expect(cache.update).toHaveBeenCalledWith({ userId: 'u', sourceRecordId: 22 }, { billId: 7, billName: 'Business', businessNumber: '123' });
  });
  it('rejects ambiguous legacy requests without changing associations', async () => {
    const { service, sources, cache } = setup([{ id: 11 }, { id: 22 }]);
    await expect(service.addSourceToBill(7, '1234', SourceType.CREDIT_CARD, 'u')).rejects.toThrow('unique sourceRecordId');
    expect(sources.save).not.toHaveBeenCalled(); expect(cache.update).not.toHaveBeenCalled();
  });
});
