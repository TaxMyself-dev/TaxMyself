import { ComposioGmailProvider } from '../providers/composio-gmail.provider';
import { emailAccessScope } from './email-access-audit';
import { ComposioClientService, ComposioSdk } from './composio-client.service';
import { pipelineTrace } from '../../email-intake/email-pipeline.telemetry';
import { EmailProviderError } from '../providers/email-provider.error';

describe('Composio read-only SDK boundary', () => {
  let service: ComposioClientService;
  let sdk: ComposioSdk;
  const account = { firebaseId: 'user-a', connectedAccountId: 'ca-a', environment: 'dev' };
  const active = { id: 'ca-a', status: 'ACTIVE', isDisabled: false, toolkit: { slug: 'gmail' }, authConfig: { id: 'ac-dev', isComposioManaged: true, isDisabled: false } };
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env.COMPOSIO_EMAIL_ENABLED = 'true';
    process.env.COMPOSIO_ENVIRONMENT = 'dev';
    process.env.COMPOSIO_GMAIL_AUTH_CONFIG_ID = 'ac-dev';
    process.env.COMPOSIO_GMAIL_TOOLKIT_VERSION = '20261105_00';
    sdk = { connectedAccounts: { link: jest.fn(), list: jest.fn().mockResolvedValue({ items: [active] }), get: jest.fn().mockRejectedValue({ status: 404 }), delete: jest.fn() }, tools: { execute: jest.fn().mockResolvedValue({ successful: true, data: { messages: [] } }) } };
    service = new ComposioClientService();
    (service as any).sdk = sdk;
  });
  afterAll(() => { process.env = originalEnv; });
  it.each(['onboarding-demo-exempt-v1', 'onboarding-demo-licensed-v1'])(
    'blocks linking, scheduled imports and deletion before the SDK for %s', async firebaseId => {
      const demo = { ...account, firebaseId };
      for (const toolkit of ['gmail', 'outlook'] as const)
        await expect(service.link(firebaseId, 'https://example.invalid', toolkit)).rejects.toMatchObject({ category: 'ACCESS' });
      await expect(service.execute(demo, 'GMAIL_FETCH_EMAILS', {})).rejects.toMatchObject({ category: 'ACCESS' });
      await expect(service.remove(demo)).rejects.toMatchObject({ category: 'ACCESS' });
      expect(sdk.connectedAccounts.link).not.toHaveBeenCalled();
      expect(sdk.connectedAccounts.list).not.toHaveBeenCalled();
      expect(sdk.connectedAccounts.delete).not.toHaveBeenCalled();
      expect(sdk.tools.execute).not.toHaveBeenCalled();
    });
  it('uses an explicit account, pinned toolkit and authenticated me', async () => {
    await service.execute(account, 'GMAIL_FETCH_EMAILS', { ids_only: true, user_id: 'other' });
    expect(sdk.connectedAccounts.list).toHaveBeenCalledWith(expect.objectContaining({ userIds: [service.userId('user-a')], authConfigIds: ['ac-dev'] }));
    expect(sdk.tools.execute).toHaveBeenCalledWith('GMAIL_FETCH_EMAILS', expect.objectContaining({ connectedAccountId: 'ca-a', version: '20261105_00', arguments: { ids_only: true, user_id: 'me' } }), expect.anything());
  });
  it('shares one pending ownership check for four message reads but rechecks later reads', async () => {
    let resolve!: (value: {items: typeof active[]}) => void;
    const pending = new Promise<{items: typeof active[]}>(done => { resolve = done; });
    const list = sdk.connectedAccounts.list as jest.Mock;
    list.mockReturnValueOnce(pending);
    const reads = ['1', '2', '3', '4'].map(message_id =>
      service.execute(account, 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID', { message_id }),
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(sdk.tools.execute).not.toHaveBeenCalled();
    resolve({items:[active]});
    await Promise.all(reads);
    expect(sdk.tools.execute).toHaveBeenCalledTimes(4);
    expect(list).toHaveBeenCalledTimes(1);
    await service.execute(account, 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID', { message_id:'5' });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('shares one pending lookup across five Gmail read paths, denies all and retries fresh', async () => {
    const list = sdk.connectedAccounts.list as jest.Mock;
    const integrations = {
      findByConnectedAccountId: jest.fn().mockResolvedValue({ status: 'ACTIVE', connectionBackend: 'COMPOSIO' }),
      expireConnectedAccount: jest.fn(),
    };
    const provider = new ComposioGmailProvider(service, integrations as any, {} as any);
    (provider as any).messages.remember(JSON.stringify(['dev', 'user-a', 'ca-a', 'm']), { id: 'm', payload: {} });
    let deny!: (error: unknown) => void;
    const pending = new Promise<never>((_, reject) => { deny = reject; });
    list.mockReturnValue(pending);
    const reads = Promise.allSettled([
      service.execute(account, 'GMAIL_FETCH_EMAILS', {}),
      service.execute(account, 'GMAIL_GET_ATTACHMENT', {}),
      service.execute(account, 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID', {}),
      service.fetchGmailMessageBatch(account, ['m', 'n'], jest.fn()),
      provider.getMessage(account, 'm'),
    ]);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(sdk.tools.execute).not.toHaveBeenCalled();
    deny({ status: 403 });
    for (const result of await reads) expect(result).toMatchObject({ status: 'rejected', reason: { category: 'ACCESS' } });
    expect(list).toHaveBeenCalledTimes(1);
    expect(service.timingSnapshot().account_lookup.calls).toBe(1);
    list.mockResolvedValue({ items: [active] });
    await provider.getMessage(account, 'm');
    expect(list).toHaveBeenCalledTimes(2);
    expect(sdk.tools.execute).not.toHaveBeenCalled();
  });

  it('isolates runs, identity verification, connection validation and removal from pending reads', async () => {
    const read = (runId: string) => emailAccessScope.run({ runId }, () =>
      service.execute(account, 'GMAIL_GET_ATTACHMENT', {}));
    await emailAccessScope.run({ runId: 'a' }, () => Promise.all([
      read('a'), read('a'), read('b'), service.execute(account, 'GMAIL_WHO_AM_I', {}),
      service.assertAccount(account), service.assertAccount(account, false),
    ]));
    expect(sdk.connectedAccounts.list).toHaveBeenCalledTimes(5);
  });

  it('checks live sender rules again after verifying a cached source and expires a revoked account', async () => {
    const row = { status: 'ACTIVE', connectionBackend: 'COMPOSIO' };
    const blocked = { ...row, emailRouting: { rules: [{ sender: 'sender@example.com', action: 'BLOCK' }] } };
    const integrations = {
      findByConnectedAccountId: jest.fn().mockResolvedValue(row).mockResolvedValueOnce(row).mockResolvedValueOnce(blocked),
      expireConnectedAccount: jest.fn(),
    };
    const provider = new ComposioGmailProvider(service, integrations as any, {} as any);
    const source = { ...account, senderEmail: 'sender@example.com' };
    await expect(provider.assertCachedAccess(source)).rejects.toThrow('EMAIL_SENDER_BLOCKED');
    (sdk.connectedAccounts.list as jest.Mock).mockResolvedValue({ items: [{ ...active, status: 'REVOKED' }] });
    await expect(provider.assertCachedAccess(source)).rejects.toMatchObject({ category: 'AUTH' });
    expect(integrations.expireConnectedAccount).toHaveBeenCalledWith('ca-a', 'user-a');
    expect(sdk.tools.execute).not.toHaveBeenCalled();
  });

  it('keeps ownership checks separate across owners and connection IDs', async () => {
    const list = sdk.connectedAccounts.list as jest.Mock;
    list.mockImplementation(async ({userIds}) => ({
      items: userIds[0] === service.userId(account.firebaseId) ? [active] : [],
    }));
    const results = await Promise.allSettled([
      service.execute(account, 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID', {}),
      service.execute({...account, firebaseId:'user-b'}, 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID', {}),
      service.execute({...account, connectedAccountId:'ca-b'}, 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID', {}),
    ]);
    expect(list).toHaveBeenCalledTimes(3);
    expect(results.map(result => result.status)).toEqual(['fulfilled','rejected','rejected']);
    expect(sdk.tools.execute).toHaveBeenCalledTimes(1);
  });

  it('fails all shared reads closed and performs a fresh check after a denial', async () => {
    const list = sdk.connectedAccounts.list as jest.Mock;
    list.mockRejectedValueOnce({ status:403 });
    const read = () => service.execute(account, 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID', {});
    const results = await Promise.allSettled([read(), read()]);
    expect(results).toEqual([
      expect.objectContaining({status:'rejected',reason:expect.objectContaining({category:'ACCESS'})}),
      expect.objectContaining({status:'rejected',reason:expect.objectContaining({category:'ACCESS'})}),
    ]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(sdk.tools.execute).not.toHaveBeenCalled();
    await read();
    expect(list).toHaveBeenCalledTimes(2);
    expect(sdk.tools.execute).toHaveBeenCalledTimes(1);
  });

  it('records separate account and fetch timings for staged Gmail reads', async () => {
    const record = jest.fn().mockResolvedValue(undefined);
    await pipelineTrace.run({runId:'run',stage:'READ',record}, () =>
      service.execute(account,'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',{message_id:'m'}),
    );
    const succeeded = record.mock.calls.filter(([outcome])=>outcome==='DEPENDENCY_SUCCEEDED');
    expect(succeeded.map(([,input])=> input.reason)).toEqual([
      'GMAIL_ACCOUNT_CHECK', 'GMAIL_MESSAGE_FETCH', 'MAIL_PROVIDER_GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
    ]);
  });
  it('rejects a write tool even if passed outside TypeScript', async () => {
    await expect(service.execute(account, 'GMAIL_SEND_EMAIL' as any, {})).rejects.toMatchObject({ category: 'ACCESS' });
    expect(sdk.tools.execute).not.toHaveBeenCalled();
  });
  it('rejects an account absent from the user-scoped listing', async () => {
    (sdk.connectedAccounts.list as jest.Mock).mockResolvedValue({ items: [] });
    await expect(service.execute(account, 'GMAIL_FETCH_EMAILS', {})).rejects.toMatchObject({ category: 'ACCESS' });
    expect(sdk.tools.execute).not.toHaveBeenCalled();
  });
  it.each([
    { ...active, status: 'EXPIRED' },
    { ...active, isDisabled: true },
    { ...active, authConfig: { ...active.authConfig, id: 'ac-prod' } },
    { ...active, authConfig: { ...active.authConfig, isComposioManaged: false } },
  ])('rejects an invalid connection %j', async invalid => {
    (sdk.connectedAccounts.list as jest.Mock).mockResolvedValue({ items: [invalid] });
    await expect(service.assertAccount(account)).rejects.toMatchObject({ category: invalid.status === 'EXPIRED' ? 'AUTH' : 'ACCESS' });
  });
  it('continues membership lookup over pages', async () => {
    (sdk.connectedAccounts.list as jest.Mock).mockResolvedValueOnce({ items: [], nextCursor: 'page-2' }).mockResolvedValueOnce({ items: [active] });
    await service.assertAccount(account);
    expect(sdk.connectedAccounts.list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'page-2' }));
  });
  it('isolates environments before provider access', async () => {
    await expect(service.assertAccount({ ...account, environment: 'prod' })).rejects.toMatchObject({ category: 'ACCESS' });
    expect(sdk.connectedAccounts.list).not.toHaveBeenCalled();
  });
  it('rejects PROD credentials in a non-production runtime even with an initialized SDK', async () => {
    process.env.COMPOSIO_ENVIRONMENT = 'prod';
    process.env.NODE_ENV = 'test';
    await expect(service.assertAccount(account)).rejects.toMatchObject({ category: 'CONFIG' });
  });
  it('classifies a rejected Composio project key separately from mailbox access', async () => {
    (sdk.connectedAccounts.list as jest.Mock).mockRejectedValue({
      status: 401, error: { message: 'Invalid API Key' },
    });
    await expect(service.execute(account, 'GMAIL_FETCH_EMAILS', {})).rejects.toMatchObject({
      category: 'CONFIG', details: { httpStatus: 401, providerCode: 'invalid_api_key' },
    });
    expect(sdk.tools.execute).not.toHaveBeenCalled();
  });

  it('does not leak SDK error text or request credentials', async () => {
    (sdk.connectedAccounts.list as jest.Mock).mockRejectedValue({ status: 403, message: 'secret-token', config: { headers: { Authorization: 'secret-token' } } });
    await expect(service.assertAccount(account)).rejects.toEqual(new EmailProviderError('ACCESS', { httpStatus: 403 }));
  });
  it('creates links with intentional multi-account support', async () => {
    (sdk.connectedAccounts.link as jest.Mock).mockResolvedValue({ id: 'ca-new', redirectUrl: 'https://connect.composio.dev/link/test' });
    await service.link('user-a', 'http://localhost:3000/callback?state=opaque');
    expect(sdk.connectedAccounts.link).toHaveBeenCalledWith(service.userId('user-a'), 'ac-dev', expect.objectContaining({ allowMultiple: true }));
  });

  it('confirms an unlisted connection is absent by ID without issuing a deletion', async () => {
    (sdk.connectedAccounts.list as jest.Mock).mockResolvedValue({ items: [] });
    await service.remove(account);
    expect(sdk.connectedAccounts.get).toHaveBeenCalledWith(account.connectedAccountId);
    expect(sdk.connectedAccounts.delete).not.toHaveBeenCalled();
  });

  it('keeps an existing unlisted connection unresolved and does not delete it', async () => {
    (sdk.connectedAccounts.list as jest.Mock).mockResolvedValue({ items: [] });
    (sdk.connectedAccounts.get as jest.Mock).mockResolvedValue(active);
    await expect(service.remove(account)).rejects.toMatchObject({ category: 'ACCESS' });
    expect(sdk.connectedAccounts.delete).not.toHaveBeenCalled();
  });

  it.each([undefined, 404])('requires a direct 404 after deletion returns %s', async status => {
    if (status) (sdk.connectedAccounts.delete as jest.Mock).mockRejectedValue({ status });
    (sdk.connectedAccounts.get as jest.Mock).mockResolvedValueOnce(active);
    await expect(service.remove(account)).rejects.toMatchObject({ category: 'TRANSIENT' });
    expect(sdk.connectedAccounts.delete).toHaveBeenCalledWith(account.connectedAccountId);
    await expect(service.remove(account)).resolves.toBeUndefined();
  });

  it('keeps disconnection unresolved when the confirmation request fails', async () => {
    (sdk.connectedAccounts.get as jest.Mock).mockRejectedValue({ status: 503 });
    await expect(service.remove(account)).rejects.toMatchObject({ category: 'TRANSIENT', details: { httpStatus: 503 } });
  });

  it('finds matching provider subjects across pages within the owner and toolkit', async () => {
    (sdk.connectedAccounts.list as jest.Mock)
      .mockResolvedValueOnce({ items: [active, { ...active, id: 'ca-other' }], nextCursor: 'next' })
      .mockResolvedValueOnce({ items: [{ ...active, id: 'ca-orphan' }, { ...active, id: 'ca-expired', status: 'EXPIRED' }] });
    (sdk.tools.execute as jest.Mock)
      .mockResolvedValueOnce({ successful: true, data: { data: { sub: 'other', email: 'same@example.com' } } })
      .mockResolvedValueOnce({ successful: true, data: { data: { sub: 'target', email: 'different@example.com' } } })
      .mockResolvedValueOnce({ successful: false, error: 'invalid_grant' });
    await expect(service.findMailboxConnections(account, 'target', new Set(['ca-a'])))
      .resolves.toEqual({ ids: ['ca-orphan'], unresolved: true });
    expect(sdk.connectedAccounts.list).toHaveBeenLastCalledWith(expect.objectContaining({
      userIds: [service.userId('user-a')], authConfigIds: ['ac-dev'], toolkitSlugs: ['gmail'], cursor: 'next',
    }));
    expect(sdk.tools.execute).toHaveBeenCalledTimes(3);
    expect(sdk.tools.execute).toHaveBeenCalledWith('GMAIL_WHO_AM_I', expect.objectContaining({
      connectedAccountId: 'ca-orphan', userId: service.userId('user-a'),
    }), expect.anything());
  });

  it('bounds rate-limit retries and only retries the allowlisted read', async () => {
    jest.useFakeTimers();
    (sdk.tools.execute as jest.Mock).mockRejectedValue({ status: 429, message: 'signed-secret' });
    const result = service.execute(account, 'GMAIL_FETCH_EMAILS', {}).catch(error => error);
    await jest.runAllTimersAsync();
    expect(await result).toMatchObject({ category: 'RATE_LIMIT', message: 'Email provider failure: RATE_LIMIT' });
    expect(sdk.tools.execute).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });
  it('pins Outlook separately and rejects cross-provider and write tools', async () => {
    process.env.COMPOSIO_OUTLOOK_AUTH_CONFIG_ID = 'ac-ms';
    process.env.COMPOSIO_OUTLOOK_TOOLKIT_VERSION = '20261123_00';
    const microsoft = { ...active, toolkit: {slug:'outlook'}, authConfig:{...active.authConfig,id:'ac-ms'} };
    (sdk.connectedAccounts.list as jest.Mock).mockResolvedValue({items:[microsoft]});
    const msAccount = {...account,toolkit:'outlook' as const};
    await service.execute(msAccount,'OUTLOOK_GET_PROFILE',{user_id:'someone-else'});
    expect(sdk.tools.execute).toHaveBeenCalledWith('OUTLOOK_GET_PROFILE',expect.objectContaining({version:'20261123_00',arguments:{user_id:'me'}}),expect.anything());
    await expect(service.execute(msAccount,'GMAIL_FETCH_EMAILS',{})).rejects.toMatchObject({category:'ACCESS'});
    await expect(service.execute(msAccount,'OUTLOOK_SEND_EMAIL' as any,{})).rejects.toMatchObject({category:'ACCESS'});
    (sdk.connectedAccounts.list as jest.Mock).mockResolvedValue({items:[active]});
    await expect(service.assertAccount(msAccount)).rejects.toMatchObject({category:'ACCESS'});
  });

  it('logs only safe operation metadata for platform access denials', async () => {
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});
    (sdk.tools.execute as jest.Mock).mockRejectedValue({status:403,message:'secret-token owner@example.com https://signed.example/secret'});
    await expect(service.execute(account,'GMAIL_FETCH_EMAILS',{})).rejects.toMatchObject({category:'ACCESS',details:{httpStatus:403}});
    const logs=warn.mock.calls.map(x=>String(x[0])).join(' ');
    expect(logs).toContain('tool_execute'); expect(logs).toContain('403');
    expect(logs).not.toContain('secret');expect(logs).not.toContain('@');expect(logs).not.toContain('https:');
  });
  it('correlates a sanitized scope refusal to the run and to the tool-result layer', async () => {
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});
    (sdk.tools.execute as jest.Mock).mockResolvedValue({ successful: false, error: 'insufficient authentication scopes private-token' });
    await expect(emailAccessScope.run({ runId: 'run-123', integrationId: 17 },
      () => service.execute(account, 'GMAIL_FETCH_EMAILS', {}))).rejects.toMatchObject({ category: 'ACCESS' });
    const event = JSON.parse(String(warn.mock.calls[0][0]));
    expect(event).toMatchObject({ runId: 'run-123', integrationId: 17, tool: 'GMAIL_FETCH_EMAILS', layer: 'tool_result',
      providerCode: 'access_token_scope_insufficient' });
    expect(JSON.stringify(event)).not.toContain('private-token');
  });
  it.each([['invalid_grant secret-token','AUTH'],['ErrorAccessDenied secret-token','ACCESS'],['unauthorized secret-token','ACCESS']])('distinguishes explicit grant failure from access denial: %s',async(reason,category)=>{
    (sdk.tools.execute as jest.Mock).mockResolvedValue({successful:false,error:reason});
    await expect(service.execute(account,'GMAIL_FETCH_EMAILS',{})).rejects.toMatchObject({category});
  });

});
