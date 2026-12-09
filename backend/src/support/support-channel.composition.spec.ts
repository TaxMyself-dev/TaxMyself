import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { INestApplication } from '@nestjs/common';
import { json } from 'express';
import * as request from 'supertest';
import { createHmac } from 'crypto';
import { User } from '../users/user.entity';
import { LycheeWebhookController } from '../whatsapp/lychee-webhook.controller';
import { LycheeIntakeService } from '../whatsapp/lychee-intake.service';
import { LycheeEventStore } from '../whatsapp/lychee-event.store';
import { ConfiguredLycheeTransport } from '../whatsapp/lychee-prompt.transport';
import { MailService } from '../mail/mail.service';
import { SupportModule } from './support.module';
import { SupportCaseStore } from './support-case.store';
import { LycheeSupportService } from './lychee-support.service';

describe('signed shared receiver composed with real support module (no external I/O)', () => {
  let app: INestApplication;
  const original = { ...process.env };
  const receive = jest
    .fn()
    .mockResolvedValue({ caseId: 'case', duplicate: false });
  const documentAccept = jest.fn();
  const sendSupport = jest.fn();
  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.SUPPORT_ENABLED = 'true';
    process.env.SUPPORT_SEND_ENABLED = 'false';
    process.env.LYCHEE_CHANNEL_ID = 'documents';
    process.env.LYCHEE_SUPPORT_CHANNEL_ID = 'support';
    process.env.LYCHEE_WEBHOOK_SECRET = 'document-secret';
    process.env.LYCHEE_SUPPORT_WEBHOOK_SECRET = 'support-secret';
    process.env.LYCHEE_SUPPORT_TEST_PHONES = '0526204910';
    delete process.env.SUPPORT_OTP_PEPPER;
    const module = await Test.createTestingModule({
      imports: [SupportModule],
      controllers: [LycheeWebhookController],
      providers: [
        LycheeSupportService,
        { provide: LycheeIntakeService, useValue: { accept: documentAccept } },
        { provide: LycheeEventStore, useValue: { ownsReply: jest.fn() } },
        { provide: ConfiguredLycheeTransport, useValue: { sendSupport } },
        { provide: getRepositoryToken(User), useValue: {} },
      ],
    })
      .overrideProvider(SupportCaseStore)
      .useValue({ receive, db: { query: jest.fn() }, clock: () => new Date() })
      .overrideProvider(MailService)
      .useValue({ sendSensitiveMail: jest.fn() })
      .compile();
    app = module.createNestApplication({ bodyParser: false });
    app.use(
      '/webhooks/lychee',
      json({
        verify: (req: any, _res, buf) => {
          req.rawBody = buf;
        },
      }),
    );
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    process.env = { ...original };
  });
  it('persists signed support media using the actual adapter without calling documents or sending', async () => {
    const body = JSON.stringify({
      event: 'message.received',
      event_id: 'composed-support',
      channel_id: 'support',
      occurred_at: '2026-12-09T10:00:00Z',
      message_id: 'image-reference',
      whatsapp_message_id: 'wamid.support',
      sender_phone: null,
      contact_phone: '972526204910',
      message_type: 'image',
      has_media: true,
      text: 'צילום תקלה',
      reply_to_whatsapp_message_id: null,
    });
    const signature =
      'sha256=' +
      createHmac('sha256', 'support-secret').update(body).digest('hex');
    await request(app.getHttpServer())
      .post('/webhooks/lychee')
      .set('Content-Type', 'application/json')
      .set('x-lychee-signature', signature)
      .send(body)
      .expect(200);
    expect(receive).toHaveBeenCalledWith(
      { channelId: 'support', contactId: '972526204910' },
      expect.any(String),
      expect.objectContaining({
        message: {
          id: 'wamid.support',
          text: 'צילום תקלה',
          attachmentIds: ['image-reference'],
        },
      }),
    );
    expect(documentAccept).not.toHaveBeenCalled();
    expect(sendSupport).not.toHaveBeenCalled();
  });
});
