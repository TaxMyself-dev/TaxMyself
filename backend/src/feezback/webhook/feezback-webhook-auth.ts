import { Logger, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

/** Check both public webhook entry points before ACK or side effects when a secret is configured. */
export function assertFeezbackWebhookAuthentication(
  providedSecret: unknown,
  logger: Pick<Logger, 'error' | 'warn'>,
): void {
  const expectedSecret = process.env.FEEZBACK_WEBHOOK_SECRET;
  if (!expectedSecret || !expectedSecret.trim()) {
    // Temporary compatibility until Feezback sends x-feezback-secret.
    // Once both endpoints have the secret, restore the missing-config guard
    // below (and its Nest import) in place of the warning and return.
    // logger.error('[FeezbackWebhook] configuration_error: authentication is not configured; request blocked');
    // throw new ServiceUnavailableException();
    logger.warn('[FeezbackWebhook] authentication_unconfigured: accepting unverified request');
    return;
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
