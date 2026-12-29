import { OnboardingMailService } from './onboarding-mail.service';
import { GmailSyncService } from './gmail-sync.service';
import { EmailRoutingService } from '../../email-intake/email-routing.service';
import { routingSettings } from '../../email-intake/email-routing.policy';
import { BadRequestException, ConflictException, Injectable, Logger, Optional, Inject, forwardRef } from '@nestjs/common';
import { ComposioClientService, objectValue } from './composio-client.service';
import { OauthStateService } from './oauth-state.service';
import { UserIntegrationsService } from './user-integrations.service';
import { IntegrationProvider, IntegrationStatus, IntegrationSyncStatus } from '../enums/integrations.enums';
import { randomUUID } from 'node:crypto';
import { correlateEmailConnection, emailAccessErrorFields, emailAccessScope, recordEmailAccess } from './email-access-audit';
import { EmailAccountContext } from '../providers/email-provider';
import { EmailProviderError } from '../providers/email-provider.error';

@Injectable()
export class EmailConnectionsService {
  private readonly logger = new Logger(EmailConnectionsService.name);
  constructor(private readonly composio: ComposioClientService, private readonly states: OauthStateService, private readonly integrations: UserIntegrationsService, @Optional() private readonly routing?: EmailRoutingService, @Optional() @Inject(forwardRef(()=>GmailSyncService)) private readonly sync?: GmailSyncService, @Optional() private readonly onboarding?: OnboardingMailService) {}

  private async trace<T>(
    operation: 'connect' | 'callback' | 'disconnect', provider: IntegrationProvider | undefined,
    integrationId: number | undefined, run: (stage: (name: string, deferredError?: unknown) => void) => Promise<T>,
  ): Promise<T> {
    return emailAccessScope.run({ traceId: randomUUID(), integrationId }, async () => {
      let stage = 'validate_request';
      let started = Date.now();
      const report = (outcome: string, error?: unknown) => recordEmailAccess(this.logger, {
        event: 'email.connection', operation, provider, stage, outcome, ms: Date.now() - started,
        ...(error !== undefined ? emailAccessErrorFields(error) : {}),
      }, outcome === 'failed' || outcome === 'deferred');
      report('started');
      try {
        const result = await run((next, deferredError) => {
          report(deferredError === undefined ? 'completed' : 'deferred', deferredError);
          stage = next;
          started = Date.now();
        });
        report('completed');
        return result;
      } catch (error) {
        report('failed', error);
        throw error;
      }
    });
  }
  async connect(firebaseId: string, targetIntegrationId?: number, businessNumber?: string, provider = IntegrationProvider.GOOGLE): Promise<{ url: string }> {
    return this.trace('connect', provider, targetIntegrationId, async stage => {
      this.composio.assertEnabled();
      this.assertEmailProvider(provider);
      let previousBusiness: string | null = null;
      if (targetIntegrationId !== undefined) {
        stage('verify_reconnect_target');
        const target = await this.integrations.findOwnedByIdOrThrow(targetIntegrationId, firebaseId);
        if (target.provider !== provider || target.lastSyncStatus === IntegrationSyncStatus.RUNNING) throw new ConflictException('Connection cannot be replaced');
        previousBusiness=routingSettings(target.emailRouting).businessNumber;
      }
      stage('resolve_business');
      const selectedBusiness=this.routing?await this.routing.connectionBusiness(firebaseId,businessNumber||previousBusiness):null;
      stage('validate_callback_configuration');
      const callback = new URL(process.env[provider === IntegrationProvider.MICROSOFT ? 'COMPOSIO_OUTLOOK_CALLBACK_URL' : 'COMPOSIO_GMAIL_CALLBACK_URL'] || '');
      if (callback.protocol !== 'https:' && !(this.composio.environment() === 'dev' && callback.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(callback.hostname))) throw new BadRequestException('Invalid callback configuration');
      stage('create_oauth_state');
      const state = selectedBusiness?await this.states.createState(firebaseId,provider,null,selectedBusiness):await this.states.createState(firebaseId, provider);
      correlateEmailConnection(state);
      callback.searchParams.set('state', state);
      stage('request_provider_consent');
      const request = provider === IntegrationProvider.GOOGLE
        ? await this.composio.link(firebaseId, callback.toString())
        : await this.composio.link(firebaseId, callback.toString(), 'outlook');
      stage('save_pending_connection');
      await this.states.bindConnection(state, request.id, targetIntegrationId);
      return { url: request.redirectUrl };
    });
  }

  async complete(state: string, connectedAccountId: string, status: string, provider = IntegrationProvider.GOOGLE): Promise<void> {
    return this.trace('callback', provider, undefined, async stage => {
      this.assertEmailProvider(provider);
      correlateEmailConnection(state);
      stage('consume_oauth_state');
      const attempt = await this.states.consumeState(state, provider);
      const scope = emailAccessScope.getStore();
      if (scope) scope.integrationId = attempt.targetIntegrationId ?? undefined;
      stage(status !== 'success' ? 'consent_not_completed' : 'validate_callback_account');
      if (status !== 'success' || !connectedAccountId || attempt.connectedAccountId !== connectedAccountId) throw new BadRequestException('Connection was canceled or invalid');
      stage('validate_callback_business');
      const businessNumber=this.routing?await this.routing.connectionBusiness(attempt.firebaseId,attempt.businessNumber):null;
      const account: EmailAccountContext = { firebaseId: attempt.firebaseId, connectedAccountId, environment: this.composio.environment(), ...(provider === IntegrationProvider.MICROSOFT ? { toolkit: 'outlook' as const } : {}) };
      stage('verify_provider_account');
      await this.composio.assertAccount(account);
      const microsoft = provider === IntegrationProvider.MICROSOFT;
      stage('read_mailbox_profile');
      const response = await this.composio.execute(account, microsoft ? 'OUTLOOK_GET_PROFILE' : 'GMAIL_WHO_AM_I', microsoft ? { select: ['id', 'mail', 'userPrincipalName'] } : {});
      stage('validate_mailbox_identity');
      const profile = microsoft ? objectValue(response) : objectValue(response.data);
      const identity = microsoft ? { sub: profile.id, email: profile.mail || profile.userPrincipalName } : profile;
      if (typeof identity.sub !== 'string' || !identity.sub || typeof identity.email !== 'string' || !identity.email.includes('@')) throw new BadRequestException('Mailbox identity unavailable');
      if (attempt.targetIntegrationId) {
        const target = await this.integrations.findOwnedByIdOrThrow(attempt.targetIntegrationId, attempt.firebaseId);
        if (target.provider !== provider || target.accountId !== identity.sub) throw new ConflictException('A different mailbox was selected');
      }
      if(businessNumber)await this.routing.connectionBusiness(attempt.firebaseId,businessNumber);
      stage('save_mailbox_connection');
      const saved = await this.integrations.upsertIntegration({ firebaseId: attempt.firebaseId, provider, accountId: identity.sub, accountEmail: identity.email, connectedAccountId,...(businessNumber?{businessNumber}:{}) });
      if (scope) scope.integrationId = saved.id;
      if (this.sync) {
        stage('start_recent_scan');
        try {
          if (!(await this.onboarding?.prefetch(attempt.firebaseId, saved.id)) &&
              await this.integrations.isEmailDocumentSearchAuthorized(attempt.firebaseId)) {
            await this.sync.startRecentImport(attempt.firebaseId, saved.id);
          }
        } catch {
          this.logger.warn('Mailbox connected; automatic recent scan could not start and may be retried from settings');
        }
      }
      if (saved.retiredConnectedAccountIds?.length) {
        stage('remove_retired_connections');
        try {
          for (const id of saved.retiredConnectedAccountIds) await this.composio.remove({ ...account, connectedAccountId: id });
          await this.integrations.clearRetiredConnections(saved.id, connectedAccountId);
        } catch (error) {
          stage('connection_saved_with_cleanup_pending', error);
        }
      }
    });
  }

  private assertEmailProvider(provider: IntegrationProvider): void {
    if (![IntegrationProvider.GOOGLE, IntegrationProvider.MICROSOFT].includes(provider)) throw new BadRequestException('Unsupported email provider');
  }

  async disconnect(firebaseId: string, integrationId: number): Promise<void> {
    return this.trace('disconnect', undefined, integrationId, async stage => {
      stage('verify_disconnect_target');
      const integration = await this.integrations.findOwnedByIdOrThrow(integrationId, firebaseId);
      if (![IntegrationProvider.GOOGLE, IntegrationProvider.MICROSOFT].includes(integration.provider) || !integration.connectedAccountId) throw new BadRequestException('Invalid email connection');
      const account = { firebaseId, connectedAccountId: integration.connectedAccountId, environment: this.composio.environment(), ...(integration.provider === IntegrationProvider.MICROSOFT ? { toolkit: 'outlook' as const } : {}) };
      // Local revocation stops new reads immediately. Remote failure remains retryable via DELETE.
      stage('revoke_local_connection');
      await this.integrations.disconnect(integrationId);
      stage('remove_provider_connection');
      if (!integration.accountId) throw new EmailProviderError('ACCESS');
      const knownIds = new Set([account.connectedAccountId, ...(integration.retiredConnectedAccountIds || [])]);
      for (const id of knownIds) await this.composio.remove({ ...account, connectedAccountId: id });

      stage('find_mailbox_connections');
      let remaining = await this.composio.findMailboxConnections(account, integration.accountId, knownIds);
      if (remaining.ids.length) {
        stage('remove_discovered_connections');
        await this.integrations.rememberDisconnectConnections(integrationId, account.connectedAccountId, remaining.ids);
        for (const id of remaining.ids) await this.composio.remove({ ...account, connectedAccountId: id });
        stage('confirm_mailbox_cleanup');
        remaining = await this.composio.findMailboxConnections(account, integration.accountId, new Set());
      }
      if (remaining.ids.length || remaining.unresolved) throw new EmailProviderError('TRANSIENT');
      stage('finalize_disconnect');
      await this.integrations.clearRetiredConnections(integrationId, account.connectedAccountId);
      await this.integrations.finishRemoteDisconnect(integrationId);
    });
  }
}
