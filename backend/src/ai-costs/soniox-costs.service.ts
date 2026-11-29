import { Cron } from '@nestjs/schedule';
import { Logger } from '@nestjs/common';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AiCostsService } from './ai-costs.service';
import { decimal, period } from './ai-costs.validation';
@Injectable()
export class SonioxCostsService {
  constructor(
    private readonly db: DataSource,
    private readonly costs: AiCostsService,
  ) {}
  private readonly logger = new Logger(SonioxCostsService.name);
  private running = false;
  @Cron('*/10 * * * *', { name: 'aiCostSoniox' })
  async tick() {
    if (
      !this.costs.enabled ||
      process.env.AI_COST_SONIOX_SYNC_ENABLED !== 'true' ||
      this.running
    )
      return;
    this.running = true;
    try {
      const to = new Date().toISOString().slice(0, 10),
        from = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const result = await this.sync({
          from,
          to,
          ...(cursor ? { cursor } : {}),
        });
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      if (cursor)
        this.logger.warn('AI_COST_SONIOX_BACKLOG_REQUIRES_MANUAL_PAGINATION');
    } catch {
      this.logger.warn('AI_COST_SONIOX_SYNC_FAILED');
    } finally {
      this.running = false;
    }
  }
  async sync(input: Record<string, string>) {
    const { from, to } = period(input);
    if (Date.parse(to) - Date.parse(from) > 30 * 86400000)
      throw new Error('Soniox window exceeds 31 days');
    if (!process.env.SONIOX_API_KEY)
      throw new ServiceUnavailableException('Soniox not configured');
    const url = new URL('https://api.soniox.com/v1/usage-logs');
    url.searchParams.set('start_time', from + 'T00:00:00Z');
    url.searchParams.set(
      'end_time',
      new Date(Date.parse(to) + 86400000).toISOString(),
    );
    url.searchParams.set('limit', '1000');
    url.searchParams.set('sort', 'end_time_asc');
    if (input.cursor) url.searchParams.set('cursor', input.cursor);
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + process.env.SONIOX_API_KEY },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new ServiceUnavailableException('Soniox usage unavailable');
    const body = (await response.json()) as any;
    if (!Array.isArray(body.usage_logs))
      throw new Error('Invalid Soniox usage response');
    let matched = 0,
      unmatched = 0;
    for (const log of body.usage_logs) {
      if (
        typeof log.client_reference_id !== 'string' ||
        !log.client_reference_id.startsWith('ktcost:')
      ) {
        unmatched++;
        continue;
      }
      const id = log.client_reference_id.slice(7);
      const [event] = await this.db.query(
        "SELECT * FROM ai_cost_events WHERE id=? AND provider='soniox' AND operation='dictation'",
        [id],
      );
      if (!event) {
        unmatched++;
        continue;
      }
      decimal(log.cost_usd);
      await this.costs.record(
        {
          owner: event.owner_id,
          actor: event.actor_id,
          business: event.business,
        },
        {
          id,
          feature: event.feature,
          service: event.service,
          operation: event.operation,
          provider: 'soniox',
          model: log.model || event.model,
          requestId: log.uuid,
          status: 'completed',
          units: { audio_ms: log.input_audio_duration_ms },
          providerCostUsd: log.cost_usd,
        },
      );
      matched++;
    }
    return { matched, unmatched, nextCursor: body.next_page_cursor || null };
  }
}
