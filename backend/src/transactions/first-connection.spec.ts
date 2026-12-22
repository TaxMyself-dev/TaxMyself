import { UserSyncStateService } from './user-sync-state.service';
import { User } from '../users/user.entity';

describe('first verified Feezback connection', () => {
  it('only persists a positive, non-stale discovery under the owner lock', async () => {
    const owner = {findOne: jest.fn(async () => ({firebaseId:'a'})), update: jest.fn()};
    const state = {findOne: jest.fn(), upsert: jest.fn()};
    const manager = {getRepository: (entity: unknown) => entity === User ? owner : state, query: jest.fn()};
    const service = new UserSyncStateService({manager:{transaction: fn => fn(manager)}} as any, null!, null!);
    const at = new Date('2026-12-21T22:01:00Z');
    await service.recordSourcesRefreshResult('a', at, {connected:false,complete:true});
    await service.recordSourcesRefreshResult('a', at, {connected:true,complete:true,sourcesRefreshed:false});
    state.findOne.mockResolvedValueOnce({lastSourcesRefreshAt:new Date('2026-12-23T00:00Z')});
    expect(await service.recordSourcesRefreshResult('a', at, {connected:true,complete:true})).toBe(false);
    expect(manager.query).not.toHaveBeenCalled();
    await service.recordSourcesRefreshResult('a', at, {connected:true,complete:true});
    expect(owner.findOne).toHaveBeenCalledWith({where:{firebaseId:'a'},lock:{mode:'pessimistic_write'}});
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('ON DUPLICATE KEY UPDATE connected_on = connected_on'), ['a','2026-12-22']);
  });
});
