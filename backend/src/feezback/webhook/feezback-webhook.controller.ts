import { Body, Controller, Get, Headers, Logger, Post } from '@nestjs/common';
import { FeezbackWebhookService } from './feezback-webhook.service';
import { assertFeezbackWebhookAuthentication } from './feezback-webhook-auth';

@Controller('feezback')
export class FeezbackWebhookController {
  private readonly logger = new Logger(FeezbackWebhookController.name);

  constructor(private readonly webhookService: FeezbackWebhookService) {}

  @Get('webhook')
  handleWebhookVerification() {
    this.logger.log('[FeezbackWebhook] GET /feezback/webhook — verification request received');
    return { ok: true };
  }

  @Post('webhook')
  handleWebhook(
    @Body() body: any,
    @Headers('x-feezback-secret') providedSecret?: string,
  ): { success: boolean } {
    assertFeezbackWebhookAuthentication(providedSecret, this.logger);

    // ACK immediately — heavy processing runs asynchronously.
    this.logger.log('[FeezbackWebhook] Authenticated request accepted; async processing starting');
    this.processAsync(body);

    return { success: true };
  }

  private processAsync(body: any): void {
    void this.webhookService.handleWebhook(body)
      .then(() => {
        this.logger.log('[FeezbackWebhook] Async processing completed');
      })
      .catch(() => {
        this.logger.error('[FeezbackWebhook] Async processing failed');
      });
  }
}
