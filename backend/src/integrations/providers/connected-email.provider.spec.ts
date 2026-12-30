import { ConnectedEmailProvider } from './connected-email.provider';

describe('Owner authorization at the mailbox provider boundary', () => {
  it.each(['gmail', 'outlook'] as const)('blocks all %s reads until the owner authorizes document search', async toolkit => {
    const methods = { assertCachedAccess: jest.fn(), listMessages: jest.fn(), getMessage: jest.fn(), getMessageBatch: jest.fn(), downloadAttachment: jest.fn() };
    const integrations = { isEmailDocumentSearchAuthorized: jest.fn().mockResolvedValue(false) };
    const provider = new ConnectedEmailProvider(methods as any, methods as any, integrations as any);
    const account = { firebaseId: 'owner', connectedAccountId: 'account', environment: 'dev', toolkit };
    const operations = [
      () => provider.listMessages(account, 'query', 1),
      () => provider.assertCachedAccess(account),
      () => provider.getMessage(account, 'message'),
      () => provider.getMessageBatch(account, ['message']),
      () => provider.downloadAttachment(account, 'message', 'attachment', 'receipt.pdf'),
    ];
    for (const operation of operations) {
      await expect(operation()).rejects.toMatchObject({details: {providerCode: 'EMAIL_DOCUMENT_SEARCH_NOT_AUTHORIZED'}});
    }
    for (const method of Object.values(methods)) expect(method).not.toHaveBeenCalled();
    expect(integrations.isEmailDocumentSearchAuthorized).toHaveBeenCalledWith('owner');
    integrations.isEmailDocumentSearchAuthorized.mockResolvedValue(true);
    for (const operation of operations) await operation();
    for (const method of Object.values(methods)) expect(method).toHaveBeenCalledTimes(1);
  });
});
