import { IntegrationProvider } from '../enums/integrations.enums';
import { GmailSyncCronService } from './gmail-sync-cron.service';
describe('Gmail nightly synchronization', () => {
  it('leaves scheduled dispatch to the shared worker when a named local worker is running', async () => {
    const overrides = {NODE_ENV:'development', COMPOSIO_ENVIRONMENT:'dev', DB_DATABASE:'keepintax-dev', EMAIL_WORKER_SCOPE:'local', EMAIL_WORKER_ID:'shmuel'};
    const previous = {...process.env};
    try {
      Object.assign(process.env, overrides);
      const repo = {findGmailSyncCandidates:jest.fn()};
      await new GmailSyncCronService(repo as any, {} as any).processEligibleSyncs();
      expect(repo.findGmailSyncCandidates).not.toHaveBeenCalled();
    } finally {
      for (const key of Object.keys(overrides)) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });
  it('runs the eligible-account flow without activation switches and retains outcome counts', async () => {
    const candidates=[{id:17},{id:18},{id:19}].map(row=>({...row,initialImportCompletedAt:new Date()}));
    const integrations={findGmailSyncCandidates:jest.fn().mockResolvedValue(candidates)};
    const sync={runIncrementalSync:jest.fn().mockResolvedValueOnce({outcome:'success'}).mockResolvedValueOnce({outcome:'skipped'}).mockResolvedValueOnce({outcome:'error'})};
    const service=new GmailSyncCronService(integrations as any,sync as any);
    expect(await service.processEligibleSyncs()).toEqual({eligible:3,queued:0,succeeded:1,skipped:1,errors:1,gmail:{eligible:3,queued:0,succeeded:1,skipped:1,errors:1},outlook:{eligible:0,queued:0,succeeded:0,skipped:0,errors:0}});
    expect(sync.runIncrementalSync).toHaveBeenCalledTimes(3);
    for(const candidate of candidates)expect(sync.runIncrementalSync).toHaveBeenCalledWith(candidate);
  });
  it('emits structured start and results for both providers even if a dispatch rejects', async () => {
    const candidates = [
      { id: 17, provider: IntegrationProvider.GOOGLE, initialImportCompletedAt:new Date() },
      { id: 18, provider: IntegrationProvider.MICROSOFT, initialImportCompletedAt:new Date() },
      { id: 19, provider: IntegrationProvider.MICROSOFT, initialImportCompletedAt:new Date() },
    ];
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const integrations = {
        findGmailSyncCandidates: jest.fn(async () => {
          expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
            severity: 'INFO',
            event: 'nightly_email_sync_started',
          });
          return candidates;
        }),
      };
      const sync = {
        runIncrementalSync: jest.fn()
          .mockResolvedValueOnce({ outcome: 'queued', detail: 'private' })
          .mockRejectedValueOnce(new Error('private'))
          .mockResolvedValueOnce({ outcome: 'skipped', detail: 'private' }),
      };
      const service = new GmailSyncCronService(integrations as any, sync as any);

      await service.runNightlySyncCron();

      expect(log).toHaveBeenCalledTimes(2);
      expect(JSON.parse(log.mock.calls[1][0])).toEqual({
        severity: 'INFO',
        event: 'nightly_email_sync_completed',
        message: 'Nightly Gmail and Outlook sync completed',
        durationMs: expect.any(Number),
        eligible: 3, queued: 1, succeeded: 0, skipped: 1, errors: 1,
        gmail: { eligible: 1, queued: 1, succeeded: 0, skipped: 0, errors: 0 },
        outlook: { eligible: 2, queued: 0, succeeded: 0, skipped: 1, errors: 1 },
      });
    } finally {
      log.mockRestore();
    }
  });

  it('processes no more than three eligible connections concurrently',async()=>{
    let active=0,peak=0;
    const integrations={findGmailSyncCandidates:async()=>Array.from({length:7},(_,id)=>({id,initialImportCompletedAt:new Date()}))};
    const sync={runIncrementalSync:jest.fn(async()=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;return {outcome:'success'};})};
    const service=new GmailSyncCronService(integrations as any,sync as any);
    expect(await service.processEligibleSyncs()).toEqual({eligible:7,queued:0,succeeded:7,skipped:0,errors:0,gmail:{eligible:7,queued:0,succeeded:7,skipped:0,errors:0},outlook:{eligible:0,queued:0,succeeded:0,skipped:0,errors:0}});expect(peak).toBe(3);
  });
  it('automatically starts a recent scan for connected accounts with no completed initial import',async()=>{
    const integrations={findGmailSyncCandidates:async()=>[{id:8,firebaseId:'owner'}]};
    const sync={startRecentImport:jest.fn().mockResolvedValue({started:true}),runIncrementalSync:jest.fn()};
    expect(await new GmailSyncCronService(integrations as any,sync as any).processEligibleSyncs())
      .toMatchObject({eligible:1,skipped:1,errors:0});
    expect(sync.startRecentImport).toHaveBeenCalledWith('owner',8);
    expect(sync.runIncrementalSync).not.toHaveBeenCalled();
  });

});
