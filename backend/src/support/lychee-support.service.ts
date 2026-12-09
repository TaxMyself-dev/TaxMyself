import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { lycheeSender } from '../whatsapp/lychee-sender';
import { lycheeAccountsForPhone } from '../whatsapp/lychee-account-lookup';
import type { LycheeEvent } from '../whatsapp/lychee-webhook.controller';
import { ConfiguredLycheeTransport } from '../whatsapp/lychee-prompt.transport';
import { LycheeImmediateQueue } from '../whatsapp/lychee-immediate-queue';
import { SupportCaseStore, SupportScope } from './support-case.store';
import { SupportConversationAdapter } from './support-conversation.adapter';
import { SupportOutboxDispatcher } from './support-outbox.dispatcher';
import { SupportOtpService } from './support-otp.service';

/** Support channel only. No document queue, media download, importer or second HTTP client. */
@Injectable()
export class LycheeSupportService {
  private running = false;
  private readonly logger = new Logger(LycheeSupportService.name);
  private readonly immediate = new LycheeImmediateQueue(
    () => this.tick(),
    () => this.running,
    () =>
      this.logger.warn(
        'Support queue wake failed; no payload or credentials logged',
      ),
  );
  private readonly dispatcher: SupportOutboxDispatcher;
  constructor(
    private readonly cases: SupportCaseStore,
    private readonly conversation: SupportConversationAdapter,
    private readonly transport: ConfiguredLycheeTransport,
    private readonly otp: SupportOtpService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {
    this.dispatcher = new SupportOutboxDispatcher(
      cases,
      {
        sendText: async (request) => ({
          messageId: await this.transport.sendSupport(
            {
              channel_id: request.scope.channelId,
              phone: request.scope.contactId,
              text: request.text,
            },
            request.idempotencyKey,
          ),
        }),
        handoff: async (request) => {
          // The incoming WhatsApp conversation is already in the shared Lychee inbox.
          // Keep its native assignee untouched; queue it for human support and stop automatic intake prompts.
          await this.cases.db.query(
            "UPDATE support_cases SET handling_status='NEW' WHERE id=? AND channel_id=? AND current_contact=?",
            [request.caseId, request.scope.channelId, request.scope.contactId],
          );
        },
        requestVerification: (request) =>
          this.requestVerification(request.scope, request.caseId),
      },
      true,
    );
  }
  private enabled(): boolean {
    return (
      process.env.SUPPORT_ENABLED === 'true' &&
      !!process.env.LYCHEE_SUPPORT_CHANNEL_ID &&
      process.env.LYCHEE_SUPPORT_CHANNEL_ID !== process.env.LYCHEE_CHANNEL_ID
    );
  }
  async accept(event: LycheeEvent): Promise<void> {
    if (
      !this.enabled() ||
      event.channel_id !== process.env.LYCHEE_SUPPORT_CHANNEL_ID
    )
      throw new ServiceUnavailableException('Support intake is disabled');
    const phone = lycheeSender(event);
    const configuredPhones = (process.env.LYCHEE_SUPPORT_TEST_PHONES || '')
      .split(',')
      .map((contact_phone) =>
        lycheeSender({ contact_phone: contact_phone.trim() }),
      )
      .filter(Boolean);
    if (
      process.env.NODE_ENV === 'development' &&
      !configuredPhones.includes(phone)
    )
      throw new ServiceUnavailableException(
        'Support development sender is not allowlisted',
      );
    const at =
      typeof event.occurred_at === 'string'
        ? Date.parse(event.occurred_at)
        : NaN;
    if (!phone || !Number.isFinite(at))
      throw new BadRequestException(
        'Support requires a provider timestamp and matching sender',
      );
    const scope = { channelId: event.channel_id, contactId: phone };
    const eventKey =
      'lychee:' +
      createHash('sha256')
        .update(JSON.stringify([event.channel_id, event.event_id]))
        .digest('hex');
    const result = await this.conversation.accept(
      scope,
      eventKey,
      {
        type: 'MESSAGE',
        at,
        message: {
          id: event.whatsapp_message_id,
          text: event.text,
          attachmentIds: event.has_media ? [event.message_id] : [],
        },
      },
      { explicitIntent: 'SUPPORT' },
    );
    if ('status' in result && result.status === 'NEEDS_VERIFICATION') {
      if (!this.otp)
        throw new ServiceUnavailableException(
          'Support verification is not configured',
        );
      const accounts = await lycheeAccountsForPhone(this.users, phone);
      if (accounts.length !== 1)
        throw new ServiceUnavailableException(
          'Support account resolution needs human review',
        );
      await this.otp.verify(
        scope,
        result.caseId,
        accounts[0].firebaseId,
        event.text,
        eventKey,
      );
    }
    this.wake();
  }
  private async requestVerification(
    scope: SupportScope,
    caseId: string,
  ): Promise<void> {
    if (!this.otp || process.env.SUPPORT_EMAIL_ENABLED !== 'true')
      throw new Error('Support verification delivery disabled');
    const accounts = await lycheeAccountsForPhone(this.users, scope.contactId);
    if (accounts.length !== 1)
      throw new Error('Support account resolution needs human review');
    await this.otp.issue(scope, caseId, accounts[0].firebaseId);
    const [sent] = await this.cases.db.query(
      `SELECT id FROM support_otp_challenges WHERE case_id=? AND account_id=?
      AND sent_at IS NOT NULL AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>? LIMIT 1`,
      [caseId, accounts[0].firebaseId, this.cases.clock()],
    );
    if (!sent) throw new Error('Verification challenge is not ready');
  }
  wake(): void {
    if (this.enabled() && process.env.SUPPORT_SEND_ENABLED === 'true')
      this.immediate.request();
  }
  onModuleDestroy(): void {
    this.immediate.stop();
  }
  @Interval(10000)
  async tick(): Promise<void> {
    if (
      this.running ||
      !this.enabled() ||
      process.env.SUPPORT_SEND_ENABLED !== 'true'
    )
      return;
    this.running = true;
    try {
      for (let count = 0; count < 10; count++)
        if (
          !(await this.dispatcher.runOnce(
            process.env.LYCHEE_SUPPORT_CHANNEL_ID,
          ))
        )
          break;
    } catch {
      this.logger.warn(
        'Support delivery cycle failed; inspect scoped outbox status',
      );
    } finally {
      this.running = false;
    }
  }
}
