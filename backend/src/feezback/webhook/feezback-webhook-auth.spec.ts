import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { assertFeezbackWebhookAuthentication } from './feezback-webhook-auth';

describe('Feezback webhook credential boundary', () => {
  const originalSecret = process.env.FEEZBACK_WEBHOOK_SECRET;
  const fixtureSecret = 'local-webhook-fixture';
  const logger = { error: jest.fn(), warn: jest.fn() };

  beforeEach(() => {
    process.env.FEEZBACK_WEBHOOK_SECRET = fixtureSecret;
    jest.clearAllMocks();
  });
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.FEEZBACK_WEBHOOK_SECRET;
    else process.env.FEEZBACK_WEBHOOK_SECRET = originalSecret;
  });

  it.each([undefined, '', '   '])('blocks unconfigured authentication (%s)', configured => {
    if (configured === undefined) delete process.env.FEEZBACK_WEBHOOK_SECRET;
    else process.env.FEEZBACK_WEBHOOK_SECRET = configured;
    expect(() => assertFeezbackWebhookAuthentication(fixtureSecret, logger))
      .toThrow(ServiceUnavailableException);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('configuration_error'));
    expect(logger.warn).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(fixtureSecret);
  });

  it.each([
    undefined, null, '', ' ', 'wrong', 'local-webhook-fixturE',
    `${fixtureSecret} `, ` ${fixtureSecret}`, [fixtureSecret],
    [fixtureSecret, fixtureSecret], { value: fixtureSecret },
  ].map(provided => ({ provided })))('rejects invalid or ambiguous credentials ($provided)', ({ provided }) => {
    expect(() => assertFeezbackWebhookAuthentication(provided, logger))
      .toThrow(UnauthorizedException);
    expect(logger.warn).toHaveBeenCalledWith('[FeezbackWebhook] authentication_failed: request blocked');
    expect(logger.error).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(fixtureSecret);
  });

  it('accepts the exact configured value without error logging', () => {
    expect(() => assertFeezbackWebhookAuthentication(fixtureSecret, logger)).not.toThrow();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
