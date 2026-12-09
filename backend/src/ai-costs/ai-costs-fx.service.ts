import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { AiCostsService } from './ai-costs.service';
import { day, decimal, period } from './ai-costs.validation';
// Verified against the BOI EXR CSV contract, not the latest-rate endpoint.
export function parseFxCsv(csv: string): { date: string; rate: string }[] {
  const lines = csv
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  const split = (line: string) => {
    const out: string[] = [];
    let value = '',
      quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (quoted && line[i + 1] === '"') {
          value += '"';
          i++;
        } else quoted = !quoted;
      } else if (c === ',' && !quoted) {
        out.push(value);
        value = '';
      } else value += c;
    }
    out.push(value);
    return out;
  };
  const header = split(lines.shift() || '');
  for (const name of [
    'SERIES_CODE',
    'BASE_CURRENCY',
    'COUNTER_CURRENCY',
    'TIME_PERIOD',
    'OBS_VALUE',
    'UNIT_MULT',
  ])
    if (!header.includes(name)) throw new Error('Invalid BOI CSV');
  return lines
    .filter(Boolean)
    .map((line) => {
      const row = split(line),
        get = (key: string) => row[header.indexOf(key)];
      if (
        get('SERIES_CODE') !== 'RER_USD_ILS' ||
        get('BASE_CURRENCY') !== 'USD' ||
        get('COUNTER_CURRENCY') !== 'ILS' ||
        get('UNIT_MULT') !== '0'
      )
        throw new Error('Unexpected BOI series');
      return {
        date: day(get('TIME_PERIOD')),
        rate: decimal(get('OBS_VALUE'), true),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}
// Close each Israeli calendar day for FX after 22:00; never freeze today's rate early.
export function finalizedFxDay(now = new Date(Date.now())): string {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now),
  );
  return hour >= 22
    ? date
    : new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
}
@Injectable()
export class AiCostsFxService {
  private readonly logger = new Logger(AiCostsFxService.name);
  constructor(
    private readonly db: DataSource,
    private readonly costs: AiCostsService,
  ) {}
  @Cron('0 0,1,22,23 * * *', { timeZone: 'Asia/Jerusalem', name: 'aiCostFx' })
  async tick() {
    if (!this.costs.enabled) return;
    const to = finalizedFxDay(),
      from = new Date(Date.parse(to) - 8 * 86400000).toISOString().slice(0, 10);
    try {
      await this.sync({ from, to });
      let cursor: string | undefined;
      for (let batch = 0; batch < 10; batch++) {
        const result = await this.costs.reprice({
          from,
          to,
          ...(cursor ? { cursor } : {}),
        });
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      if (cursor) this.logger.warn('AI_COST_FX_REPRICE_BACKLOG');
    } catch {
      this.logger.warn('AI_COST_FX_SYNC_FAILED');
    }
  }
  async sync(query: Record<string, string>) {
    const { from, to } = period(query);
    const finalized = finalizedFxDay();
    const start = new Date(Date.parse(from) - 7 * 86400000)
      .toISOString()
      .slice(0, 10);
    const url = new URL(
      'https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS/EXR/1.0/RER_USD_ILS',
    );
    url.searchParams.set('startperiod', start);
    url.searchParams.set('endperiod', to);
    url.searchParams.set('format', 'csv');
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('BOI unavailable');
    const rates = parseFxCsv(await response.text());
    let inserted = 0,
      missing = 0;
    for (
      let time = Date.parse(from);
      time <= Date.parse(to);
      time += 86400000
    ) {
      const date = new Date(time).toISOString().slice(0, 10);
      if (date > finalized) {
        missing++;
        continue;
      }
      const rate = rates.filter((r) => r.date <= date).at(-1);
      if (!rate || time - Date.parse(rate.date) > 7 * 86400000) {
        missing++;
        continue;
      }
      await this.db.query(
        'INSERT IGNORE INTO ai_cost_fx(rate_date,effective_date,ils_per_usd,source) VALUES (?,?,?,?)',
        [date, rate.date, rate.rate, url.toString()],
      );
      inserted++;
    }
    return { processed: inserted, missing };
  }
}
