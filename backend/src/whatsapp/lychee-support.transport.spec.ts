import axios from 'axios';
import { ConfiguredLycheeTransport } from './lychee-prompt.transport';
jest.mock('axios');
describe('shared Lychee transport for support (mock HTTP only)', () => {
  const original = { ...process.env };
  let db: any;
  let transport: ConfiguredLycheeTransport;
  const request = {
    channel_id: 'support',
    phone: '972526204910',
    text: 'קיבלנו את הפנייה',
  };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = 'development';
    process.env.DB_DATABASE = 'keepintax-dev';
    process.env.LYCHEE_CHANNEL_ID = 'documents';
    process.env.LYCHEE_SUPPORT_CHANNEL_ID = 'support';
    process.env.LYCHEE_API_KEY = 'test-only-key';
    process.env.SUPPORT_SEND_ENABLED = 'true';
    process.env.LYCHEE_SUPPORT_TEST_PHONES = '0526204910';
    db = {
      options: { database: 'keepintax-dev' },
      query: jest.fn().mockResolvedValue([{ db: 'keepintax-dev' }]),
    };
    transport = new ConfiguredLycheeTransport(db);
    (axios.post as jest.Mock).mockResolvedValue({
      status: 200,
      data: { ok: true, whatsapp_message_id: 'wamid.support' },
    });
  });
  afterEach(() => {
    process.env = { ...original };
  });
  it('uses the existing text endpoint without requiring a document quote', async () => {
    await expect(transport.sendSupport(request, 'operation')).resolves.toBe(
      'wamid.support',
    );
    expect(axios.post).toHaveBeenCalledWith(
      'https://app.lychee-ltd.com/api/wap/make-send-text',
      request,
      expect.objectContaining({
        headers: expect.objectContaining({
          'Idempotency-Key': expect.any(String),
        }),
      }),
    );
    expect(axios.get).not.toHaveBeenCalled();
  });
  it('is disabled by default even when document delivery is available', async () => {
    delete process.env.SUPPORT_SEND_ENABLED;
    await expect(transport.sendSupport(request, 'operation')).rejects.toThrow();
    expect(axios.post).not.toHaveBeenCalled();
  });
  it('cannot send support content through the document number', async () => {
    await expect(
      transport.sendSupport(
        { ...request, channel_id: 'documents' },
        'operation',
      ),
    ).rejects.toThrow();
    expect(axios.post).not.toHaveBeenCalled();
  });
  it('blocks a changed database or channel during the environment check', async () => {
    db.query.mockImplementation(async () => {
      process.env.LYCHEE_SUPPORT_CHANNEL_ID = 'changed';
      return [{ db: 'keepintax-dev' }];
    });
    await expect(transport.sendSupport(request, 'operation')).rejects.toThrow();
    expect(axios.post).not.toHaveBeenCalled();
  });
  it('keeps idempotency stable across repeated attempts', async () => {
    await transport.sendSupport(request, 'stable-operation');
    await transport.sendSupport(request, 'stable-operation');
    expect(
      (axios.post as jest.Mock).mock.calls[0][2].headers['Idempotency-Key'],
    ).toBe(
      (axios.post as jest.Mock).mock.calls[1][2].headers['Idempotency-Key'],
    );
  });
  it('does not fall back to a template when the provider rejects free text', async () => {
    (axios.post as jest.Mock).mockRejectedValue({
      response: { status: 403, data: { code: 'WINDOW_CLOSED' } },
    });
    await expect(
      transport.sendSupport(request, 'closed-window'),
    ).rejects.toThrow();
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect((axios.post as jest.Mock).mock.calls[0][0]).toContain(
      'make-send-text',
    );
  });
  it('blocks development sends outside the explicit test phone allowlist', async () => {
    await expect(
      transport.sendSupport(
        { ...request, phone: '972545401296' },
        'not-allowed',
      ),
    ).rejects.toThrow('allowlisted');
    expect(axios.post).not.toHaveBeenCalled();
  });
  it('does not send in development without a test allowlist', async () => {
    delete process.env.LYCHEE_SUPPORT_TEST_PHONES;
    await expect(transport.sendSupport(request, 'no-list')).rejects.toThrow(
      'allowlisted',
    );
    expect(axios.post).not.toHaveBeenCalled();
  });
});
