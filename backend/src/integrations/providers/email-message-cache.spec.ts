import { EmailMessageCache } from './email-message-cache';
import { ComposioGmailProvider } from './composio-gmail.provider';
import { EmailProviderError } from './email-provider.error';
import { pipelineTrace } from '../../email-intake/email-pipeline.telemetry';
const message = (id='m', data='x') => ({ id, payload: { headers: [{name:'From',value:'sender@example.com'}], body: {data} } });
it('coalesces concurrent MIME reads and returns independent copies', async () => {
  const cache=new EmailMessageCache(); let finish:any;
  const load=jest.fn(()=>new Promise<any>(resolve=>finish=resolve));
  const a=cache.get('a',load), b=cache.get('a',load); finish(message());
  const [one,two]=await Promise.all([a,b]); one.payload.body!.data='changed';
  expect(two.payload.body!.data).toBe('x'); expect((await cache.get('a',load)).payload.body!.data).toBe('x');
  expect(load).toHaveBeenCalledTimes(1); expect(cache.stats.coalesced).toBe(1);
});
it('expires, refreshes, evicts and does not cache failures or oversized MIME',async()=>{
  let now=0; const cache=new EmailMessageCache(100,1,10000,()=>now);
  const load=jest.fn(async()=>message());
  await cache.get('a',load); await cache.get('b',load); await cache.get('a',load);
  expect(load).toHaveBeenCalledTimes(3);
  now=101; await cache.get('a',load); await cache.get('a',load,true); expect(load).toHaveBeenCalledTimes(5);
  const fail=jest.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValue(message());
  await expect(cache.get('bad',fail)).rejects.toThrow('offline'); await cache.get('bad',fail); expect(fail).toHaveBeenCalledTimes(2);
  const huge=jest.fn(async()=>message('large','x'.repeat(20000)));
  await cache.get('huge',huge);await cache.get('huge',huge);expect(huge).toHaveBeenCalledTimes(2);
});
describe('cached Gmail MIME keeps live security boundaries',()=>{
  const account={firebaseId:'a',connectedAccountId:'ca',environment:'dev'};
  function setup(){
    const execute=jest.fn(async()=>({messageId:'m',payload:message().payload}));
    const assertAccount=jest.fn(async()=>true);
    const fetchGmailMessageBatch=jest.fn(async()=>new Map([['m', {id:'m',payload:message().payload}]]));
    const integrations:any={findByConnectedAccountId:jest.fn(async()=>({status:'ACTIVE',connectionBackend:'COMPOSIO'})),expireConnectedAccount:jest.fn()};
    const provider=new ComposioGmailProvider({execute,assertAccount,fetchGmailMessageBatch} as any,integrations,{} as any);
    return {provider,execute,assertAccount,integrations};
  }
  it('reuses the message but rechecks remote membership and current sender rules',async()=>{
    const t=setup();await t.provider.getMessage(account,'m');await t.provider.getMessage(account,'m');
    expect(t.execute).toHaveBeenCalledTimes(1);expect(t.assertAccount).toHaveBeenCalledTimes(1);
    t.integrations.findByConnectedAccountId.mockResolvedValue({status:'ACTIVE',connectionBackend:'COMPOSIO',emailRouting:{rules:[{sender:'sender@example.com',action:'BLOCK'}]}});
    await expect(t.provider.getMessage(account,'m')).rejects.toThrow('EMAIL_SENDER_BLOCKED');expect(t.execute).toHaveBeenCalledTimes(1);
  });
  it('reuses a validated batch message only inside its run and still checks account access', async () => {
    const t = setup();
    const previous = process.env.LOCAL_EMAIL_JOBS;
    process.env.LOCAL_EMAIL_JOBS = 'true';
    try {
      const trace = {runId:'a', stage:'LINKS' as const, record:jest.fn()};
      await pipelineTrace.run(trace, async () => {
        expect((await t.provider.getMessageBatch(account, ['m','other'])).has('m')).toBe(true);
        await t.provider.getMessage(account, 'm');
        expect(t.execute).not.toHaveBeenCalled();
        expect(t.assertAccount).toHaveBeenCalledTimes(1);
      });
      await pipelineTrace.run({...trace, runId:'b'}, () => t.provider.getMessage(account, 'm'));
      expect(t.execute).toHaveBeenCalledTimes(1);
    } finally {
      if (previous === undefined) delete process.env.LOCAL_EMAIL_JOBS;
      else process.env.LOCAL_EMAIL_JOBS = previous;
    }
  });
  it('rejects revoked remote accounts and local disconnects even on a cache hit',async()=>{
    const t=setup();await t.provider.getMessage(account,'m');t.assertAccount.mockRejectedValue(new EmailProviderError('AUTH'));
    await expect(t.provider.getMessage(account,'m')).rejects.toMatchObject({category:'AUTH'});
    expect(t.integrations.expireConnectedAccount).toHaveBeenCalledWith('ca','a');
    t.integrations.findByConnectedAccountId.mockResolvedValue(null);
    await expect(t.provider.getMessage(account,'m')).rejects.toMatchObject({category:'AUTH'});
  });
  it('isolates owners, mailboxes and environments and supports explicit refresh',async()=>{
    const t=setup();for(const a of [account,{...account,firebaseId:'b'},{...account,connectedAccountId:'cb'},{...account,environment:'prod'}])await t.provider.getMessage(a,'m');
    expect(t.execute).toHaveBeenCalledTimes(4);await t.provider.getMessage(account,'m',{fresh:true});expect(t.execute).toHaveBeenCalledTimes(5);
  });
});

it('passes batch throttling to the scanner instead of issuing single reads', async () => {
  const previous = process.env.LOCAL_EMAIL_JOBS;
  process.env.LOCAL_EMAIL_JOBS = 'true';
  try {
    const client = {fetchGmailMessageBatch: jest.fn().mockRejectedValue(new EmailProviderError('RATE_LIMIT'))};
    const integrations = {findByConnectedAccountId: async () => ({status:'ACTIVE',connectionBackend:'COMPOSIO'})};
    const provider = new ComposioGmailProvider(client as any, integrations as any, {} as any);
    await expect(provider.getMessageBatch({firebaseId:'a',connectedAccountId:'ca',environment:'dev'},['a','b']))
      .rejects.toMatchObject({category:'RATE_LIMIT'});
  } finally {
    if(previous === undefined) delete process.env.LOCAL_EMAIL_JOBS;
    else process.env.LOCAL_EMAIL_JOBS = previous;
  }
});

it('expires derived sources without extending their lifetime on read', () => {
  let now = 0;
  const cache = new EmailMessageCache<string>(100, 2, 100, () => now);
  cache.remember('a', 'url');
  now = 99;
  expect(cache.peek('a')).toBe('url');
  now = 100;
  expect(cache.peek('a')).toBeUndefined();
});
