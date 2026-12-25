import { DESIGNER_SANDBOX_PROFILE } from '../demo-data/profiles/designer-sandbox.profile';
import { FeezbackDisconnectionService } from './feezback-disconnection.service';
import { FeezbackController } from './feezback.controller';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { FeezbackHttpError } from './core/feezback-errors';
import { connectionOperation } from './consent/connection-operation';

describe('Feezback disconnection', () => {
  it('acquires the connection lock before the subscription guard and performs no provider work when guard rejects', async () => {
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const existing = connectionOperation('guard-owner', () => barrier);
    const guarded = new FeezbackDisconnectionService({} as any,{} as any,{} as any,{} as any,{} as any);
    const guard = jest.fn(async () => null);
    const result = guarded.disconnect('guard-owner',{ scope: 'all' },guard);
    await Promise.resolve();
    expect(guard).not.toHaveBeenCalled();
    release(); await existing;
    expect(await result).toBeNull();
    expect(guard).toHaveBeenCalledTimes(1);
  });
  let api: any, users: any, sources: any, sync: any, service: FeezbackDisconnectionService, user: any;
  let cacheCleanup: any;
  let permissions: Record<string, any[]>;
  beforeEach(() => {
    user = { firebaseId: 'owner', hasOpenBanking: true, hasSpouseFeezbackIdentity: true };
    permissions = { owner_sub: [{ resourceId: 'c1', consentStatus: 'valid' }],
      owner_sub_spouse: [{ resourceId: 'c2', consentStatus: 'received' }] };
    api = {
      getUserConsents: jest.fn(async sub => ({ consents: permissions[sub] })),
      getUserAccounts: jest.fn(async sub => ({ accounts: [{ resourceId: 'a1', consentId: permissions[sub]?.[0]?.resourceId }] })),
      getUserCards: jest.fn().mockResolvedValue({ cards: [] }),
      terminateConsent: jest.fn(async (sub, id) => { permissions[sub] = permissions[sub].map(c => c.resourceId === id ? { ...c, consentStatus: 'terminatedByTpp' } : c); }),
    };
    users = { findOne: jest.fn().mockResolvedValue(user), update: jest.fn(async (_where, patch) => Object.assign(user, patch)) };
    sources = { find: jest.fn().mockResolvedValue([
      { id: 11, userId: 'owner', connectionRole: 'primary', sourceName: '1234567', sourceType: 'BANK_ACCOUNT', bill: { id: 99 } },
    ]) };
    sync = { getSyncState: jest.fn().mockResolvedValue(null), recordSourcesRefreshResult: jest.fn().mockResolvedValue(true),
      getSourceResults: jest.fn().mockResolvedValue([
      { sourceRecordId: 11, sourceId: '1234567', resourceId: 'a1', consentId: 'c1', connectionRole: 'primary' },
    ]), clearConsentInitiated: jest.fn().mockResolvedValue(undefined), upsertSourceConsents: jest.fn().mockResolvedValue(undefined), clearConsentOnSources: jest.fn().mockResolvedValue(1) };
    cacheCleanup = { cleanup: jest.fn().mockResolvedValue({ deleted: 0, full: false }) };
    service = new FeezbackDisconnectionService(api, users, sources, sync, cacheCleanup);
  });
  it.each(['consent','all'] as const)('returns a correlated safe support issue for %s cancellation failures', async scope => {
    const log=jest.spyOn((service as any).logger,'error').mockImplementation(()=>{});
    api.terminateConsent.mockRejectedValue(new FeezbackHttpError({method:'DELETE',url:'https://provider.test/consents/c1',status:403,code:'DENIED',message:'secret account details'}));
    const result=await service.disconnect('owner',scope==='all'?{scope}:{scope,consentId:'c1',connectionRole:'primary'});
    expect(result.status).toBe('partial');expect(result.supportError).toMatchObject({code:'OB-05',errorId:expect.any(String)});
    expect(result.results[0].supportError?.errorId).toBe(result.supportError?.errorId);
    expect(log.mock.calls.some(([line])=>String(line).includes(result.supportError!.errorId))).toBe(true);
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret account details');
    expect(JSON.stringify(log.mock.calls)).toContain('consent_termination_request_failed');
    expect(JSON.stringify(log.mock.calls)).toContain('403');
    expect(api.terminateConsent).toHaveBeenCalledTimes(scope==='all'?2:1);log.mockRestore();
  });
  it('continues full disconnect after one consent fails and reports the verified successful subset', async()=>{
    api.terminateConsent.mockImplementation(async(sub,id)=>{if(id==='c1')throw Error('failed before HTTP');permissions[sub]=[];});
    const result=await service.disconnect('owner',{scope:'all'});
    expect(result.status).toBe('partial');expect(result.results.map(r=>r.status)).toEqual(['failed','terminated']);
    expect(result.supportError?.code).toBe('OB-05');expect(result.remainingConsents.map(c=>c.consentId)).toEqual(['c1']);
  });
  it('reports unconfirmed asynchronous termination with a support ID even without a thrown exception',async()=>{
    api.terminateConsent.mockResolvedValue(undefined);
    const result=await service.disconnect('owner',{scope:'consent',consentId:'c1',connectionRole:'primary'});
    expect(result.results[0].status).toBe('pending');expect(result.supportError?.code).toBe('OB-05');
  });
  it('accepts authoritative terminal verification after a failed transport response',async()=>{
    api.terminateConsent.mockImplementation(async(sub)=>{permissions[sub]=[];throw Error('timeout after completion');});
    const result=await service.disconnect('owner',{scope:'all'});
    expect(result.status).toBe('success');expect(result.supportError).toBeUndefined();
    expect(result.results.every(r=>r.status==='terminated'&&!r.supportError)).toBe(true);
  });
  it('full disconnect includes separate consents granted within the same primary identity',async()=>{
    permissions.owner_sub.push({resourceId:'wife-consent',consentStatus:'valid'});
    const result=await service.disconnect('owner',{scope:'all'});
    expect(api.terminateConsent.mock.calls).toEqual(expect.arrayContaining([['owner_sub','c1'],['owner_sub','wife-consent'],['owner_sub_spouse','c2']]));
    expect(result.status).toBe('success');expect(result.remainingConsents).toEqual([]);
  });
  it('returns an issue if an initial identity read failed even when the final list is empty',async()=>{
    permissions.owner_sub=[];permissions.owner_sub_spouse=[];
    api.getUserConsents.mockRejectedValueOnce(Error('initial read failed'));
    const result=await service.disconnect('owner',{scope:'all'});
    expect(result.status).toBe('partial');expect(result.supportError?.code).toBe('OB-01');
  });
  it('keeps another primary consent outside a source-specific cancellation',async()=>{
    permissions.owner_sub.push({resourceId:'wife-consent',consentStatus:'valid'});
    const result=await service.disconnect('owner',{scope:'consent',consentId:'c1',connectionRole:'primary'});
    expect(api.terminateConsent.mock.calls).toEqual([['owner_sub','c1']]);
    expect(result.status).toBe('success');expect(result.remainingConsents.some(c=>c.consentId==='wife-consent')).toBe(true);
  });
  it('protects the support ID when restored from stored failure state',async()=>{
    sync.getSyncState.mockResolvedValue({sourcesRefreshFailureReason:'OB-05|12345678-1234-1234-1234-123456789012'});
    expect((await service.storedTargets('owner')).supportError?.code).toBe('OB-05');
  });
  it('protects synthetic demo connections before provider or source access', async () => {
    user.email = DESIGNER_SANDBOX_PROFILE.email;
    await expect(service.targets('owner')).rejects.toMatchObject({ response: { code: 'SYNTHETIC_OPEN_BANKING' } });
    await expect(service.disconnect('owner', { scope: 'all' })).rejects.toMatchObject({ response: { code: 'SYNTHETIC_OPEN_BANKING' } });
    expect(api.getUserConsents).not.toHaveBeenCalled();
    expect(api.terminateConsent).not.toHaveBeenCalled();
    expect(sources.find).not.toHaveBeenCalled();
    expect(users.update).not.toHaveBeenCalled();
    expect(user.hasOpenBanking).toBe(true);
  });
  it('returns a support error rather than full success if disconnect outcome persistence fails',async()=>{
    sync.recordSourcesRefreshResult.mockRejectedValue(Object.assign(new Error('private database details'),{code:'ER_LOCK_DEADLOCK'}));
    const result=await service.disconnect('owner',{scope:'all'});
    expect(result).toMatchObject({status:'partial',supportError:{code:'OB-02',errorId:expect.any(String)}});
    expect(JSON.stringify(result)).not.toContain('private database details');
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
  });
  it('records verification freshness without copying permission lists after disconnect',async()=>{
    await service.disconnect('owner',{scope:'consent',consentId:'c1',connectionRole:'primary'});
    expect(sync.recordSourcesRefreshResult).toHaveBeenCalledWith('owner',expect.any(Date),
      expect.objectContaining({complete:true,failureReason:undefined}));
    const metadata=sync.recordSourcesRefreshResult.mock.calls[0][2];
    expect(Object.keys(metadata).sort()).toEqual(['complete','connected','failureReason','sourcesRefreshed']);
    expect(metadata.sourcesRefreshed).toBe(false);
  });
  it('does not report success when a newer refresh supersedes disconnect verification',async()=>{
    sync.recordSourcesRefreshResult.mockResolvedValue(false);
    const result=await service.disconnect('owner',{scope:'consent',consentId:'c1',connectionRole:'primary'});
    expect(result.status).toBe('partial');
    expect(result.supportError?.code).toBe('OB-02');
  });
  it('lists pending and unknown permissions and covers spouse, with preserved source IDs', async () => {
    permissions.owner_sub_spouse.push({ resourceId: 'c3', consentStatus: 'futureStatus' });
    const preview = await service.targets('owner');
    expect(preview.consents).toHaveLength(3);
    expect(preview.consents[0].sources).toEqual([{ sourceRecordId: 11, sourceName: '1234567', sourceType: 'BANK_ACCOUNT' }]);
    expect(api.getUserConsents).toHaveBeenCalledWith('owner_sub_spouse', true);
  });
  it('previews every provider-linked instrument, including ones absent from permanent sources', async () => {
    api.getUserAccounts.mockResolvedValue({ accounts: [
      { resourceId: 'a1', consentId: 'c1', iban: 'IL000001234567' },
      { resourceId: 'a2', relatedConsents: [{ resourceId: 'c1' }], iban: 'IL000007654321', currency: 'USD' },
    ] });
    api.getUserCards.mockResolvedValue({ cards: [
      { resourceId: 'card1', consentId: 'c1', maskedPan: '************9876' },
      { resourceId: 'card2', consentId: 'c1' },
    ] });
    const preview = await service.targets('owner');
    expect(preview.consents[0].sources).toEqual([
      { sourceRecordId: 11, sourceName: '1234567', sourceType: 'BANK_ACCOUNT' },
      { sourceRecordId: null, resourceId: 'a2', sourceName: '•••7654321 USD', sourceType: 'BANK_ACCOUNT' },
      { sourceRecordId: null, resourceId: 'card1', sourceName: '•••9876', sourceType: 'CREDIT_CARD' },
      { sourceRecordId: null, resourceId: 'card2', sourceName: 'אמצעי תשלום נוסף', sourceType: 'CREDIT_CARD' },
    ]);
    expect(JSON.stringify(preview.consents[0].sources)).not.toContain('IL00000');
    expect(api.terminateConsent).not.toHaveBeenCalled();
    expect(sync.upsertSourceConsents).not.toHaveBeenCalled();
  });
  it('terminates every identity, verifies state and changes no retained source data', async () => {
    const snapshot = JSON.stringify(await sources.find());
    const result = await service.disconnect('owner', { scope: 'all' });
    expect(result).toMatchObject({ status: 'success', hasOpenBanking: false, remainingConsents: [] });
    expect(api.terminateConsent.mock.calls).toEqual([['owner_sub', 'c1'], ['owner_sub_spouse', 'c2']]);
    expect(sync.clearConsentOnSources).toHaveBeenCalledWith('owner', 'c1', false);
    // Spouse has no persisted source metadata in this fixture.
    expect(sync.clearConsentOnSources).not.toHaveBeenCalledWith('owner', 'c2', true);
    expect(JSON.stringify(await sources.find())).toBe(snapshot);
    expect(user.hasSpouseFeezbackIdentity).toBe(false);
    expect(sync.clearConsentInitiated).toHaveBeenCalledWith('owner');
  });
  it('complete empty provider preview remains read-only', async () => {
    permissions.owner_sub = [];
    permissions.owner_sub_spouse = [{ resourceId: 'old', consentStatus: 'terminatedByTpp' }];
    const snapshot = JSON.stringify(await sources.find());
    const result = await service.targets('owner');
    expect(result).toMatchObject({ complete: true, hasOpenBanking: false, consents: [] });
    expect(users.update).not.toHaveBeenCalled();
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
    expect(JSON.stringify(await sources.find())).toBe(snapshot);
    expect(api.getUserConsents.mock.calls).toEqual([['owner_sub', true], ['owner_sub_spouse', true]]);
    expect(api.terminateConsent).not.toHaveBeenCalled();
  });
  it('remaining pending permission preserves spouse and onboarding flags despite no usable connection', async () => {
    permissions.owner_sub = [];
    const preview = await service.targets('owner');
    expect(preview).toMatchObject({ complete: true, hasOpenBanking: false });
    expect(preview.consents).toHaveLength(1);
    expect(user.hasSpouseFeezbackIdentity).toBe(true);
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
  });
  it('partial preview cannot reset spouse or onboarding flags when one identity is unknown', async () => {
    api.getUserConsents.mockImplementation(async sub => {
      if (sub.endsWith('spouse')) throw Error('unavailable');
      return { consents: [] };
    });
    expect((await service.targets('owner')).complete).toBe(false);
    expect(user.hasOpenBanking).toBe(true);
    expect(user.hasSpouseFeezbackIdentity).toBe(true);
    expect(users.update).not.toHaveBeenCalled();
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
  });
  it('single cancellation of the final permission also clears fully disconnected flags', async () => {
    permissions.owner_sub_spouse = [];
    const result = await service.disconnect('owner', { scope: 'consent', consentId: 'c1', connectionRole: 'primary' });
    expect(result).toMatchObject({ status: 'success', hasOpenBanking: false, remainingConsents: [] });
    expect(user.hasSpouseFeezbackIdentity).toBe(false);
    expect(sync.clearConsentInitiated).toHaveBeenCalledWith('owner');
  });
  it('full disconnection with pending or failed termination preserves spouse and onboarding flags', async () => {
    permissions.owner_sub = [];
    api.terminateConsent.mockRejectedValue(Error('failed'));
    const result = await service.disconnect('owner', { scope: 'all' });
    expect(result).toMatchObject({ status: 'partial', hasOpenBanking: false });
    expect(user.hasSpouseFeezbackIdentity).toBe(true);
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
  });
  it('partial POST result does not clear spouse or onboarding flags even when final snapshot becomes empty', async () => {
    let reads = 0;
    api.getUserConsents.mockImplementation(async () => {
      if (++reads === 1) throw Error('temporarily unavailable');
      return { consents: [] };
    });
    const result = await service.disconnect('owner', { scope: 'all' });
    expect(result).toMatchObject({ status: 'partial', complete: true, remainingConsents: [] });
    expect(user.hasSpouseFeezbackIdentity).toBe(true);
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
  });
  it('cleans only once after POST final verification and keeps cleanup evidence internal', async () => {
    const result = await service.disconnect('owner', { scope: 'all' });
    expect(cacheCleanup.cleanup).toHaveBeenCalledTimes(1);
    expect(cacheCleanup.cleanup).toHaveBeenCalledWith('owner', expect.objectContaining({ complete: true, consents: [],
      sources: [expect.objectContaining({ sourceRecordId: 11, consentId: 'c1' })] }));
    expect(cacheCleanup.cleanup.mock.invocationCallOrder[0]).toBeGreaterThan(api.terminateConsent.mock.invocationCallOrder[1]);
    expect(cacheCleanup.cleanup.mock.invocationCallOrder[0]).toBeGreaterThan(sync.clearConsentOnSources.mock.invocationCallOrder[0]);
    expect(result).not.toHaveProperty('cacheProof');
  });
  it('does not report completion or reset spouse flags when cache cleanup fails', async () => {
    cacheCleanup.cleanup.mockRejectedValue(Error('cache transaction failed'));
    await expect(service.disconnect('owner', { scope: 'all' })).resolves.toMatchObject({status:'partial',supportError:{code:'OB-02'}});
    expect(user.hasSpouseFeezbackIdentity).toBe(true);
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
  });
  it('never invokes cache cleanup from a provider preview', async () => {
    permissions.owner_sub = []; permissions.owner_sub_spouse = [];
    cacheCleanup.cleanup.mockRejectedValue(Error('cache transaction failed'));
    await expect(service.targets('owner')).resolves.toMatchObject({complete:true,consents:[]});
    expect(cacheCleanup.cleanup).not.toHaveBeenCalled();
    expect(user).toMatchObject({ hasOpenBanking: true, hasSpouseFeezbackIdentity: true });
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
  });
  it('does not selectively clean GET cache before stale consent pointers are reconciled', async () => {
    permissions.owner_sub = [];
    const preview = await service.targets('owner');
    expect(preview.consents).toHaveLength(1);
    expect(cacheCleanup.cleanup).not.toHaveBeenCalled();
  });
  it('single cancellation leaves another valid identity connected', async () => {
    permissions.owner_sub_spouse[0].consentStatus = 'valid';
    const result = await service.disconnect('owner', { scope: 'consent', consentId: 'c1', connectionRole: 'primary' });
    expect(result).toMatchObject({ status: 'success', hasOpenBanking: true });
    expect(result.remainingConsents).toHaveLength(1);
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
    expect(user.hasSpouseFeezbackIdentity).toBe(true);
    expect(api.terminateConsent).toHaveBeenCalledTimes(1);
  });
  it('refuses a consent belonging to another owner/identity before DELETE', async () => {
    await expect(service.disconnect('owner', { scope: 'consent', consentId: 'foreign', connectionRole: 'primary' })).rejects.toThrow('owned');
    expect(api.terminateConsent).not.toHaveBeenCalled();
  });
  it('reports partial failure and leaves an active connection on a remaining permission', async () => {
    permissions.owner_sub_spouse[0].consentStatus = 'valid';
    api.terminateConsent.mockImplementation(async (sub, id) => {
      if (sub.endsWith('spouse')) throw Error('provider');
      permissions[sub] = [];
    });
    const result = await service.disconnect('owner', { scope: 'all' });
    expect(result).toMatchObject({ status: 'partial', hasOpenBanking: true });
    expect(result.results.map(r => r.status)).toEqual(['terminated', 'failed']);
  });
  it('does not declare async acceptance complete while consent is still present', async () => {
    api.terminateConsent.mockResolvedValue(undefined);
    const result = await service.disconnect('owner', { scope: 'all' });
    expect(result.status).toBe('partial');
    expect(result.results.every(r => r.status === 'pending')).toBe(true);
    expect(sync.clearConsentInitiated).not.toHaveBeenCalled();
    expect(sync.clearConsentOnSources).not.toHaveBeenCalled();
  });
  it('preserves flag and reports uncertainty if final consent verification fails', async () => {
    api.terminateConsent.mockImplementation(async () => { api.getUserConsents.mockRejectedValue(Error('offline')); });
    const result = await service.disconnect('owner', { scope: 'all' });
    expect(result).toMatchObject({ status: 'partial', complete: false, hasOpenBanking: true });
    expect(sync.clearConsentOnSources).not.toHaveBeenCalled();
  });
  it('fails closed on malformed consent metadata and does not erase prior connection', async () => {
    api.getUserConsents.mockResolvedValue({ consents: [{ consentStatus: 'valid' }] });
    const result = await service.disconnect('owner', { scope: 'all' });
    expect(result.status).toBe('partial'); expect(user.hasOpenBanking).toBe(true);
    expect(api.terminateConsent).not.toHaveBeenCalled();
  });
  it.each([123, {}, '   '])('rejects malformed consent ID %p without DELETE', async resourceId => {
    api.getUserConsents.mockResolvedValue({ consents: [{ resourceId, consentStatus: 'valid' }] });
    expect((await service.disconnect('owner', { scope: 'all' })).status).toBe('partial');
    expect(api.terminateConsent).not.toHaveBeenCalled();
  });
  it('retries full disconnect idempotently without retained-data writes', async () => {
    await service.disconnect('owner', { scope: 'all' });
    api.terminateConsent.mockClear();
    expect((await service.disconnect('owner', { scope: 'all' })).status).toBe('success');
    expect(api.terminateConsent).not.toHaveBeenCalled();
  });
  it('queries pending spouse onboarding even without historical flag or spouse sources', async () => {
    user.hasSpouseFeezbackIdentity = false;
    await service.disconnect('owner', { scope: 'all' });
    expect(api.terminateConsent).toHaveBeenCalledWith('owner_sub_spouse', 'c2');
  });
  it('accepts an absent provider identity normalized to an empty consent list', async () => {
    api.getUserConsents.mockImplementation(async sub => {
      if (sub.endsWith('spouse')) return { consents: [] };
      return { consents: permissions[sub] };
    });
    expect((await service.disconnect('owner', { scope: 'all' })).status).toBe('success');
  });
  it('never interprets an unattributed provider 404 as proof of disconnection', async () => {
    api.getUserConsents.mockRejectedValue({ status: 404 });
    expect((await service.disconnect('owner', { scope: 'all' })).status).toBe('partial');
    expect(user.hasOpenBanking).toBe(true);
  });
  it.each([
    ['POST', 'https://proxy.test/proxy/feezback/token', 'authentication', 401],
    ['GET', 'https://proxy.test/proxy/feezback/tpp/v1/users/private-id/consents', 'provider', 503],
  ])('reports safe %s read diagnostics without exposing provider data', async (method, url, stage, httpStatus) => {
    api.getUserConsents.mockImplementation(async sub => {
      if (sub.endsWith('spouse')) throw new FeezbackHttpError({ method, url, status: httpStatus,
        message: 'secret-message', responseBody: { token: 'secret-token', account: 'private-account' } });
      return { consents: [] };
    });
    const result = await service.targets('owner');
    expect(result).toMatchObject({ complete: false, hasOpenBanking: true });
    expect(result.errors).toEqual([{ connectionRole: 'spouse', code: 'consents_unavailable', operation: 'consents', stage, httpStatus }]);
    expect(JSON.stringify(result.errors)).not.toMatch(/secret|private|https/);
    expect(users.update).not.toHaveBeenCalled();
    expect(api.terminateConsent).not.toHaveBeenCalled();
  });
  it('identifies malformed and failed source reads without treating the preview as complete', async () => {
    api.getUserAccounts.mockResolvedValue({ accounts: [{}] });
    api.getUserCards.mockRejectedValue(new FeezbackHttpError({ method: 'GET', url: 'https://proxy.test/cards', status: 403, message: 'secret' }));
    const result = await service.targets('owner');
    expect(result.complete).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      { connectionRole: 'primary', code: 'accounts_unavailable', operation: 'accounts', stage: 'response' },
      { connectionRole: 'primary', code: 'cards_unavailable', operation: 'cards', stage: 'provider', httpStatus: 403 },
    ]));
    expect(users.update).not.toHaveBeenCalled();
  });
  it('clears stale consent pointers on already-terminal no-op disconnect', async () => {
    permissions.owner_sub = [{ resourceId: 'c1', consentStatus: 'terminatedByTpp' }];
    permissions.owner_sub_spouse = [];
    expect((await service.disconnect('owner', { scope: 'all' })).status).toBe('success');
    expect(sync.clearConsentOnSources).toHaveBeenCalledWith('owner', 'c1', false);
    expect(api.terminateConsent).not.toHaveBeenCalled();
  });
  it('rebinds a shared source to remaining valid permission before clearing old pointer', async () => {
    permissions.owner_sub.push({ resourceId: 'shared', consentStatus: 'valid' });
    api.getUserAccounts.mockResolvedValue({ accounts: [{ resourceId: 'a1', consentId: 'shared', relatedConsents: [{ resourceId: 'c1' }] }] });
    sync.getSourceResults.mockResolvedValue([{ sourceRecordId: 11, sourceId: '1234567', type: 'bank', resourceId: 'a1', consentId: 'c1', connectionRole: 'primary' }]);
    await service.disconnect('owner', { scope: 'consent', consentId: 'c1', connectionRole: 'primary' });
    expect(sync.upsertSourceConsents).toHaveBeenCalledWith('owner', [expect.objectContaining({ sourceRecordId: 11, consentId: 'shared' })]);
    expect(sync.upsertSourceConsents.mock.invocationCallOrder[0]).toBeLessThan(sync.clearConsentOnSources.mock.invocationCallOrder[0]);
  });
  it('prefers valid unexpired shared consent over pending, suspended or expired candidates', async () => {
    permissions.owner_sub.push({ resourceId: 'pending', consentStatus: 'received' },
      { resourceId: 'suspended', consentStatus: 'suspendedByASPSP' },
      { resourceId: 'old', consentStatus: 'valid', validUntil: '2000-01-01' },
      { resourceId: 'replacement', consentStatus: 'valid' });
    api.getUserAccounts.mockResolvedValue({ accounts: [{ resourceId: 'a1', relatedConsents:
      ['c1', 'pending', 'suspended', 'old', 'replacement'].map(resourceId => ({ resourceId })) }] });
    sync.getSourceResults.mockResolvedValue([{ sourceRecordId: 11, sourceId: '1234567', type: 'bank', resourceId: 'a1', consentId: 'c1', connectionRole: 'primary' }]);
    await service.disconnect('owner', { scope: 'consent', consentId: 'c1', connectionRole: 'primary' });
    expect(sync.upsertSourceConsents).toHaveBeenCalledWith('owner', [expect.objectContaining({ consentId: 'replacement' })]);
  });
  it('does not rebind to a valid consent whose actual provider source is invalid', async () => {
    permissions.owner_sub.push({ resourceId: 'replacement', consentStatus: 'valid' });
    api.getUserAccounts.mockResolvedValue({ accounts: [{ resourceId: 'a1', consentStatus: 'revokedByPsu',
      relatedConsents: [{ resourceId: 'c1' }, { resourceId: 'replacement' }] }] });
    sync.getSourceResults.mockResolvedValue([{ sourceRecordId: 11, sourceId: '1234567', type: 'bank', resourceId: 'a1', consentId: 'c1', connectionRole: 'primary' }]);
    await service.disconnect('owner', { scope: 'consent', consentId: 'c1', connectionRole: 'primary' });
    expect(sync.upsertSourceConsents).not.toHaveBeenCalled();
    expect(sync.clearConsentOnSources).toHaveBeenCalledWith('owner', 'c1', false);
  });
  it('retains spouse discovery through permanent sources even if historical flag is absent', async () => {
    user.hasSpouseFeezbackIdentity = false;
    sources.find.mockResolvedValue([{ id: 12, connectionRole: 'spouse' }]);
    await service.disconnect('owner', { scope: 'all' });
    expect(api.terminateConsent).toHaveBeenCalledWith('owner_sub_spouse', 'c2');
  });
});

describe('Feezback disconnect actor authorization', () => {
  let controller: FeezbackController, users: any, disconnect: any;
  beforeEach(() => {
    users = { isAdmin: jest.fn().mockResolvedValue(false) };
    disconnect = { targets: jest.fn().mockResolvedValue({ consents: [] }), storedTargets: jest.fn().mockResolvedValue({ consents: [] }), disconnect: jest.fn().mockResolvedValue({ status: 'success' }) };
    controller = new FeezbackController({} as any, users, {} as any, {} as any, undefined, disconnect, {} as any);
  });
  it('allows owner even without subscription metadata and uses Firebase guard only', async () => {
    await controller.disconnect({ user: { firebaseId: 'owner', actorFirebaseId: 'owner' } } as any, { scope: 'all' });
    expect(disconnect.disconnect).toHaveBeenCalledWith('owner', { scope: 'all' });
    expect(Reflect.getMetadata(GUARDS_METADATA, FeezbackController.prototype.disconnect)).toEqual([FirebaseAuthGuard]);
  });
  it('verifies the real administrator actor when targeting a customer', async () => {
    users.isAdmin.mockResolvedValue(true);
    await controller.disconnectionTargets({ user: { firebaseId: 'admin', actorFirebaseId: 'admin' } } as any, 'customer');
    expect(users.isAdmin).toHaveBeenCalledWith('admin');
    expect(disconnect.storedTargets).toHaveBeenCalledWith('customer');
  });
  it('rejects accountant delegation and forged admin flags without trusting subject role', async () => {
    await expect(controller.disconnect({ user: { firebaseId: 'customer', actorFirebaseId: 'accountant' }, isAdminImpersonation: true, isDelegatedAccess: true } as any, { scope: 'all' })).rejects.toThrow('owner or an administrator');
    expect(users.isAdmin).toHaveBeenCalledWith('accountant');
    expect(disconnect.disconnect).not.toHaveBeenCalled();
  });
  it('does not allow owner to choose another customer', async () => {
    await expect(controller.disconnectionTargets({ user: { firebaseId: 'owner', actorFirebaseId: 'owner' } } as any, 'other')).rejects.toThrow();
    expect(disconnect.targets).not.toHaveBeenCalled();
  });
});
