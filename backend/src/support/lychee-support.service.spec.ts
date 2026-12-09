import { LycheeSupportService } from './lychee-support.service';
import type { LycheeEvent } from '../whatsapp/lychee-webhook.controller';
const event: LycheeEvent = {
  event: 'message.received',
  event_id: 'e1',
  channel_id: 'support',
  occurred_at: '2026-12-09T10:00:00Z',
  message_id: 'media',
  whatsapp_message_id: 'wamid.1',
  contact_phone: '972526204910',
  sender_phone: null,
  message_type: 'image',
  has_media: true,
  text: 'צילום תקלה',
  reply_to_whatsapp_message_id: null,
};
describe('support channel receiver', () => {
  const original = { ...process.env };
  let service: LycheeSupportService;
  let conversation: any, cases: any, transport: any;
  beforeEach(() => {
    process.env.SUPPORT_ENABLED = 'true';
    process.env.NODE_ENV = 'development';
    process.env.LYCHEE_SUPPORT_TEST_PHONES = '0526204910';
    process.env.LYCHEE_SUPPORT_CHANNEL_ID = 'support';
    process.env.LYCHEE_CHANNEL_ID = 'documents';
    delete process.env.SUPPORT_SEND_ENABLED;
    conversation = {
      accept: jest.fn().mockResolvedValue({
        route: 'SUPPORT',
        handled: true,
        status: 'ACCEPTED',
      }),
    };
    cases = { db: { query: jest.fn() }, clock: () => new Date() };
    transport = { sendSupport: jest.fn() };
    service = new LycheeSupportService(cases, conversation, transport, null, {
      createQueryBuilder: jest.fn(),
    } as any);
  });
  afterEach(() => {
    service.onModuleDestroy();
    process.env = { ...original };
  });
  it('persists support attachments as references, never imports or downloads them', async () => {
    await service.accept(event);
    expect(conversation.accept).toHaveBeenCalledWith(
      { channelId: 'support', contactId: '972526204910' },
      expect.stringMatching(/^lychee:[a-f0-9]{64}$/),
      expect.objectContaining({
        at: Date.parse(event.occurred_at),
        message: {
          id: 'wamid.1',
          text: 'צילום תקלה',
          attachmentIds: ['media'],
        },
      }),
      { explicitIntent: 'SUPPORT' },
    );
    expect(transport.sendSupport).not.toHaveBeenCalled();
  });
  it('rejects document events even if passed directly to support', async () => {
    await expect(
      service.accept({ ...event, channel_id: 'documents' }),
    ).rejects.toThrow();
    expect(conversation.accept).not.toHaveBeenCalled();
  });
  it('is disabled by default without affecting the document receiver', async () => {
    delete process.env.SUPPORT_ENABLED;
    await expect(service.accept(event)).rejects.toThrow();
    expect(conversation.accept).not.toHaveBeenCalled();
  });
  it('requires stable provider time for deduplication', async () => {
    await expect(
      service.accept({ ...event, occurred_at: undefined }),
    ).rejects.toThrow();
    expect(conversation.accept).not.toHaveBeenCalled();
  });
  it('does not acknowledge a failed durable write', async () => {
    conversation.accept.mockRejectedValue(new Error('database offline'));
    await expect(service.accept(event)).rejects.toThrow('database offline');
  });
  it('keeps verification input away from documents when OTP configuration is missing', async () => {
    conversation.accept.mockResolvedValue({
      route: 'SUPPORT',
      handled: false,
      status: 'NEEDS_VERIFICATION',
      caseId: 'case',
    });
    await expect(service.accept(event)).rejects.toThrow('not configured');
    expect(transport.sendSupport).not.toHaveBeenCalled();
  });
  it('does not store a non-test customer in development', async () => {
    await expect(
      service.accept({ ...event, contact_phone: '972545401296' }),
    ).rejects.toThrow('allowlisted');
    expect(conversation.accept).not.toHaveBeenCalled();
  });
});
