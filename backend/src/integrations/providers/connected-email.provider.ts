import { emailAccessScope } from '../services/email-access-audit';
import { Injectable } from '@nestjs/common';
import { EmailAccountContext, EmailProvider } from './email-provider';
import { UserIntegrationsService } from '../services/user-integrations.service';
import { EmailProviderError } from './email-provider.error';
import { ComposioGmailProvider } from './composio-gmail.provider';
import { ComposioOutlookProvider } from './composio-outlook.provider';

@Injectable()
export class ConnectedEmailProvider extends EmailProvider {
  constructor(
    private readonly gmail: ComposioGmailProvider,
    private readonly outlook: ComposioOutlookProvider,
    private readonly integrations: UserIntegrationsService,
  ) { super(); }

  private async provider(account: EmailAccountContext): Promise<EmailProvider> {
    const scope = emailAccessScope.getStore();
    if (!(await this.integrations.isEmailDocumentSearchAuthorized(account.firebaseId)) &&
        !(scope?.runId && scope.integrationId && await this.integrations.canReadSetupRun(
          account.firebaseId,scope.integrationId,scope.runId,account.connectedAccountId))) {
      throw new EmailProviderError('ACCESS', { providerCode: 'EMAIL_DOCUMENT_SEARCH_NOT_AUTHORIZED' });
    }
    return account.toolkit === 'outlook' ? this.outlook : this.gmail;
  }

  async listMessages(account: EmailAccountContext, query: string, limit: number, cursor?: string) {
    return (await this.provider(account)).listMessages(account, query, limit, cursor);
  }

  async getMessageBatch(account: EmailAccountContext, ids: readonly string[]) {
    return (await this.provider(account)).getMessageBatch(account, ids);
  }

  async getMessage(account: EmailAccountContext, id: string, options?: { fresh?: boolean }) {
    return (await this.provider(account)).getMessage(account, id, options);
  }

  async assertCachedAccess(account: EmailAccountContext) {
    const provider = await this.provider(account);
    if (!provider.assertCachedAccess) throw new EmailProviderError('ACCESS');
    await provider.assertCachedAccess(account);
  }

  async downloadAttachment(account: EmailAccountContext, id: string, attachment: string, filename: string) {
    return (await this.provider(account)).downloadAttachment(account, id, attachment, filename);
  }
}
