import { appendRunId, beginOnboarding, onboardingIsolated, patchOnboarding, readOnboarding } from './onboarding-isolation';
import { AsyncLocalStorage } from 'node:async_hooks';
import { FeezbackService } from '../feezback/feezback.service';

const row = {
  session_key: 'session', business_number: 'biz', first_day: '2026-10-01', last_day: '2026-12-22',
  run_ids: '["first"]', expected_mailboxes: [7], saving: 0, state: 'setup', acknowledged: 0,
};

describe('persistent onboarding isolation', () => {
  it('retains a deferred setup on a new device, without changing its period or staged mailbox', async () => {
    const db = { query: jest.fn().mockResolvedValueOnce({ affectedRows: 0 }).mockResolvedValue([row]) };
    expect(await beginOnboarding(db, 'owner', 'other')).toMatchObject({
      key:'session', business:'biz', startDate:'2026-10-01', endDate:'2026-12-22', runIds:['first'], expectedMailboxes:[7],
    });
    expect(db.query).toHaveBeenCalledTimes(2);
    expect(db.query.mock.calls[0][0]).toContain('ON DUPLICATE KEY UPDATE owner_uid=owner_uid');
  });

  it('never lets another owner, obsolete save or old document run release the current session', async () => {
    const db = { query: jest.fn().mockResolvedValue({ affectedRows: 0 }) };
    expect(await patchOnboarding(db, 'a','old',{saving:false},'obsolete','running')).toBe(false);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('owner_uid=? AND session_key=? AND saving_run=? AND (saving=1'),
      [false,'a','old','obsolete','running']);
    expect(await appendRunId(db,'a','old','id')).toBe(false);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('JSON_ARRAY_APPEND'), ['id','id','a','old']);
  });

  it('distinguishes an expired save from an unfinished setup, and fails closed on storage errors', async () => {
    const db = { query: jest.fn().mockResolvedValueOnce([{...row,saving:1,live_save:0}])
      .mockResolvedValueOnce([{isolated:1}]).mockRejectedValueOnce(new Error('storage unavailable')) };
    expect(await readOnboarding(db,'a',true)).toMatchObject({state:'setup',saving:false,savingFailed:true});
    expect(db.query.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(await onboardingIsolated(db,'a')).toBe(true);
    expect(db.query.mock.calls[1][0]).toContain("state IN ('setup','running') OR");
    await expect(onboardingIsolated(db,'b')).rejects.toThrow('storage unavailable');
  });

  it('blocks login, queued and in-flight writes under the owner lock, but admits bounded onboarding work', async () => {
    const manager = { getRepository: () => ({ findOne: async () => ({hasOpenBanking:true}) }), query:jest.fn(async () => [{isolated:1}]) };
    const service = Object.assign(Object.create(FeezbackService.prototype), {
      onboardingPullWindow: new AsyncLocalStorage(), runningFullSyncByUser:new Map(),
      sourceRepository: {manager:{transaction: callback => callback(manager)}},
      userSyncStateService:{getSyncState:jest.fn()},
      processingService:{process:jest.fn(async()=>({savedToCacheOnly:0}))},
    });
    await service.triggerFullSync('owner','login');
    expect(service.userSyncStateService.getSyncState).not.toHaveBeenCalled();
    await service.processTransactionsWithDuplicateAlert('owner',[{transactionDate:'2025-01-01'}],'queued');
    expect(service.processingService.process).toHaveBeenCalledWith('owner',[]);
    const run = jest.fn(async () => 'allowed');
    expect(await service.onboardingPullWindow.run({from:row.first_day,to:row.last_day}, () =>
      service.withConnectedUserLock('owner',run,async () => 'blocked',true))).toBe('allowed');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
