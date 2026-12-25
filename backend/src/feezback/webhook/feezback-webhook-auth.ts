import { Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

/** Authenticate both public webhook entry points before ACK or side effects. */
export function assertFeezbackWebhookAuthentication(
  providedSecret: unknown,
  logger: Pick<Logger, 'error' | 'warn'>,
): void {
  const expectedSecret = process.env.FEEZBACK_WEBHOOK_SECRET;
  if (!expectedSecret || !expectedSecret.trim()) {
    logger.error('[FeezbackWebhook] configuration_error: authentication is not configured; request blocked');
    throw new ServiceUnavailableException();
  }

  // Reject missing/multiple/non-string headers. Do not normalize credentials.
  const expected = Buffer.from(expectedSecret, 'utf8');
  const provided = typeof providedSecret === 'string'
    ? Buffer.from(providedSecret, 'utf8')
    : undefined;
  if (!provided || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    logger.warn('[FeezbackWebhook] authentication_failed: request blocked');
    throw new UnauthorizedException();
  }
}
