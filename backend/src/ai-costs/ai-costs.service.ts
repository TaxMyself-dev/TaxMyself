import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  BadRequestException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { AiCostCall } from './ai-costs.contract';
import { quote, pricingAudit } from './ai-costs.pricing';
import { day, decimal, label, period } from './ai-costs.validation';

export interface CostOwner {
  owner?: string;
  actor?: string;
  business?: string;
}
@Injectable()
export class AiCostsService {
  private readonly logger = new Logger(AiCostsService.name);
  constructor(private readonly db: DataSource) {}
  get enabled() {
    return process.env.AI_COST_TRACKING_ENABLED === 'true';
  }
  private environment() {
    const environment = process.env.AI_COST_ENVIRONMENT;
    if (!['production', 'development', 'test'].includes(environment))
      throw new ServiceUnavailableException('AI_COST_ENVIRONMENT_REQUIRED');
    return environment;
  }
  async record(owner: CostOwner, call: AiCostCall): Promise<void> {
    if (!this.enabled) return;
    for (const key of [
      'id',
      'feature',
      'service',
      'operation',
      'provider',
      'model',
    ] as const)
      label(call[key]);
    const units = call.units
      ? Object.fromEntries(
          Object.entries(call.units).map(([key, value]) => {
            label(key, 64);
            if (!Number.isSafeInteger(value) || value < 0)
              throw new BadRequestException('Invalid usage');
            return [key, value];
          }),
        )
      : null;
    if (!['pending', 'completed', 'failed', 'unknown'].includes(call.status))
      throw new BadRequestException('Invalid status');
    if (call.providerCostUsd !== undefined) decimal(call.providerCostUsd);
    // Identity/dimensions are immutable. A replay may fill a pending event, never replace measured usage.
    await this.db.query(
      `INSERT INTO ai_cost_events
      (id,owner_id,actor_id,business,feature,service,operation,provider,model,parent_id,request_id,environment,status,units_json,provider_cost_usd,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE
      model=IF(units_json IS NULL,VALUES(model),model),
      request_id=IF(units_json IS NULL,VALUES(request_id),request_id),
      provider_cost_usd=IF(units_json IS NULL,VALUES(provider_cost_usd),provider_cost_usd),
      status=IF(units_json IS NULL,VALUES(status),status),
      units_json=IF(units_json IS NULL,VALUES(units_json),units_json)`,
      [
        call.id,
        owner.owner || null,
        owner.actor || null,
        owner.business || null,
        call.feature,
        call.service,
        call.operation,
        call.provider,
        call.model,
        call.parentId || null,
        call.requestId || null,
        this.environment(),
        call.status,
        units ? JSON.stringify(units) : null,
        call.providerCostUsd ?? null,
      ],
    );
    await this.price(call.id);
  }
  async settle(owner: CostOwner, call: AiCostCall) {
    for (let retry = 0; retry < 3; retry++) {
      try {
        await this.record(owner, call);
        return;
      } catch {
        /* Keep the durable pending event for investigation. */
      }
    }
    this.logger.error('AI_COST_SETTLEMENT_FAILED event=' + call.id);
  }
  async begin(owner: CostOwner, call: Omit<AiCostCall, 'id' | 'status'>) {
    const event: AiCostCall = { ...call, id: randomUUID(), status: 'pending' };
    await this.record(owner, event); // No paid request without a durable attempt.
    return event;
  }
  async measure<T>(
    owner: CostOwner,
    call: Omit<AiCostCall, 'id' | 'status'>,
    work: (
      report: (usage: Pick<AiCostCall, 'units' | 'requestId'>) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T> {
    const event = await this.begin(owner, call);
    let reported = false;
    try {
      const result = await work(async (usage) => {
        await this.settle(owner, { ...event, ...usage, status: 'completed' });
        reported = true;
      });
      if (!reported) await this.settle(owner, { ...event, status: 'unknown' });
      return result;
    } catch (error) {
      if (!reported) await this.settle(owner, { ...event, status: 'unknown' });
      throw error;
    }
  }
  async price(id: string) {
    await this.db.query(
      `UPDATE ai_cost_events e SET
      pricing_json=IF(e.cost_usd IS NULL AND (${quote}) IS NOT NULL,${pricingAudit},e.pricing_json),
      cost_usd=COALESCE(e.cost_usd,(${quote})),
      fx_json=COALESCE(e.fx_json,(SELECT JSON_OBJECT('date',f.rate_date,'effectiveDate',f.effective_date,'source',f.source) FROM ai_cost_fx f WHERE f.rate_date=DATE(e.created_at))),
      fx_rate=COALESCE(e.fx_rate,(SELECT f.ils_per_usd FROM ai_cost_fx f WHERE f.rate_date=DATE(e.created_at))) WHERE e.id=?`,
      [id],
    );
  }
  async bill(input: any) {
    const { from, to } = period(input);
    await this.db.query(
      'INSERT INTO ai_cost_bills(reference,provider,environment,period_from,period_to,cost_usd,billed_ils,source) VALUES (?,?,?,?,?,?,?,?)',
      [
        label(input.reference),
        label(input.provider, 64),
        label(input.environment, 32),
        from,
        to,
        decimal(input.costUsd),
        input.billedIls == null ? null : decimal(input.billedIls),
        this.source(input.source),
      ],
    );
    return { saved: true };
  }
  async reprice(query: Record<string, string>) {
    const { from, to } = period(query);
    const cursor = query.cursor ? label(query.cursor) : '';
    const rows = await this.db.query(
      'SELECT id FROM ai_cost_events WHERE created_at>=? AND created_at<DATE_ADD(?,INTERVAL 1 DAY) AND id>? AND (cost_usd IS NULL OR fx_rate IS NULL) ORDER BY id LIMIT 500',
      [from, to, cursor],
    );
    for (const row of rows) await this.price(row.id);
    return {
      processed: rows.length,
      nextCursor: rows.length === 500 ? rows.at(-1).id : null,
    };
  }
  async prices(input: any) {
    const provider = label(input.provider, 64),
      model = label(input.model),
      unit = label(input.unit, 64);
    const validFrom = day(input.validFrom),
      price = decimal(input.usdPerUnit);
    const source = this.source(input.source);
    // Immutable versions prevent accidental historical repricing.
    await this.db.query(
      'INSERT INTO ai_cost_prices(provider,model,unit,valid_from,usd_per_unit,source) VALUES (?,?,?,?,?,?)',
      [provider, model, unit, validFrom, price, source],
    );
    return { saved: true };
  }
  async fx(input: any) {
    const date = day(input.date),
      effective = day(input.effectiveDate);
    if (
      effective > date ||
      Date.parse(date) - Date.parse(effective) > 7 * 86400000
    )
      throw new BadRequestException('Invalid effective FX date');
    await this.db.query(
      'INSERT INTO ai_cost_fx(rate_date,effective_date,ils_per_usd,source) VALUES (?,?,?,?)',
      [
        date,
        effective,
        decimal(input.ilsPerUsd, true),
        this.source(input.source),
      ],
    );
    return { saved: true };
  }
  private source(value: unknown): string {
    if (typeof value !== 'string' || !value.trim() || value.length > 500)
      throw new BadRequestException('Source required');
    return value.trim();
  }
  async listUsers(): Promise<{ id: string; name: string; email: string }[]> {
    return this.db.query(
      "SELECT firebaseId AS id, TRIM(CONCAT_WS(' ',NULLIF(fName,''),NULLIF(lName,''))) AS name,email FROM `user` WHERE firebaseId IS NOT NULL AND firebaseId<>'' ORDER BY fName,lName,firebaseId",
    );
  }
  async report(query: Record<string, string>) {
    if (!this.enabled)
      throw new ServiceUnavailableException(
        'AI_COST_SCHEMA_AND_ACTIVATION_REQUIRED',
      );
    return this.db.transaction('REPEATABLE READ', async (reader) => {
      const { from, to } = period(query),
        environments =
          query.environment === 'all'
            ? ['production', 'development']
            : [query.environment || 'production'],
        params: any[] = [from, to, ...environments];
      const environmentSlots = environments.map(() => '?').join(',');
      let filter =
        'e.created_at>=? AND e.created_at<DATE_ADD(?,INTERVAL 1 DAY) AND e.environment IN (' +
        environmentSlots +
        ')';
      for (const [key, column] of Object.entries({
        owner: 'owner_id',
        actor: 'actor_id',
        feature: 'feature',
        service: 'service',
        provider: 'provider',
        model: 'model',
        parentId: 'parent_id',
      })) {
        if (query[key]) {
          filter += ' AND e.' + column + '=?';
          params.push(label(query[key]));
        }
      }
      const offset = Number(query.offset || 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000)
        throw new BadRequestException('Invalid offset');
      // Estimates are a read-only projection; immutable ledger snapshots are never replaced.
      // Never use a future observation or one more than seven days old.
      const cte = `WITH valued AS (
        SELECT e.*,COALESCE(e.fx_rate,f.ils_per_usd) AS display_fx_rate,
        (e.fx_rate IS NULL AND f.rate_date IS NOT NULL) AS estimated_fx,
        IF(e.fx_rate IS NULL,IF(f.rate_date IS NULL,NULL,
          JSON_OBJECT('date',f.rate_date,'effectiveDate',f.effective_date,'source',f.source)),e.fx_json) AS display_fx_json
        FROM ai_cost_events e LEFT JOIN ai_cost_fx f ON e.fx_rate IS NULL AND f.rate_date=(
          SELECT MAX(recent.rate_date) FROM ai_cost_fx recent
          WHERE recent.rate_date<=DATE(e.created_at)
          AND recent.effective_date<=DATE(e.created_at)
          AND recent.effective_date>=DATE_SUB(DATE(e.created_at),INTERVAL 7 DAY))
        WHERE ${filter}
      ), costs AS (SELECT valued.*,cost_usd*display_fx_rate AS cost_ils FROM valued) `;
      const totals = await reader.query(
        cte +
          `SELECT COUNT(*) AS events,SUM(cost_ils) AS costIls,SUM(cost_usd) AS costUsd,
      COALESCE(SUM(cost_ils IS NULL),0) AS incomplete,COALESCE(SUM(units_json IS NULL),0) AS missingUsage,
      COALESCE(SUM(cost_usd IS NULL),0) AS missingPrice,COALESCE(SUM(display_fx_rate IS NULL),0) AS missingFx,
      COALESCE(SUM(estimated_fx AND cost_ils IS NOT NULL),0) AS estimatedFx,
      COALESCE(SUM(status IN ('failed','unknown')),0) AS failed FROM costs`,
        params,
      );
      const group = async (columns: string, grouping = columns) =>
        reader.query(
          cte +
            `SELECT ${columns},COUNT(*) AS events,SUM(cost_ils) AS costIls,COALESCE(SUM(cost_ils IS NULL),0) AS incomplete,COALESCE(SUM(estimated_fx AND cost_ils IS NOT NULL),0) AS estimatedFx FROM costs GROUP BY ${grouping} ORDER BY costIls DESC`,
          params,
        );
      const features = await group('feature,service'),
        users = await group('owner_id'),
        daily = await group('DATE(created_at) AS day', 'DATE(created_at)');
      const ownerIds = users.map((user) => user.owner_id).filter(Boolean);
      if (ownerIds.length) {
        const names = await reader.query(
          'SELECT firebaseId,fName,lName FROM `user` WHERE firebaseId IN (' +
            ownerIds.map(() => '?').join(',') +
            ')',
          ownerIds,
        );
        const byId = new Map(
          names.map((user) => [
            user.firebaseId,
            [user.fName, user.lName].filter(Boolean).join(' '),
          ]),
        );
        for (const user of users)
          user.name = byId.get(user.owner_id) || user.owner_id;
      }
      const events = await reader.query(
        cte +
          `SELECT * FROM costs ORDER BY created_at DESC,id LIMIT 100 OFFSET ${offset}`,
        params,
      );
      const bills = Object.keys(query).some(
        (key) =>
          [
            'owner',
            'actor',
            'feature',
            'service',
            'provider',
            'model',
            'parentId',
          ].includes(key) && query[key],
      )
        ? []
        : await reader.query(
            `SELECT b.*,(SELECT SUM(e.cost_usd) FROM ai_cost_events e WHERE e.provider=b.provider AND e.environment=b.environment AND e.created_at>=b.period_from AND e.created_at<DATE_ADD(b.period_to,INTERVAL 1 DAY)) AS measured_usd, b.cost_usd-(SELECT SUM(e.cost_usd) FROM ai_cost_events e WHERE e.provider=b.provider AND e.environment=b.environment AND e.created_at>=b.period_from AND e.created_at<DATE_ADD(b.period_to,INTERVAL 1 DAY)) AS difference_usd FROM ai_cost_bills b WHERE b.environment IN (${environmentSlots}) AND b.period_from=? AND b.period_to=?`,
            [...environments, from, to],
          );
      return {
        bills,
        currency: 'ILS',
        totals: totals[0],
        features,
        users,
        daily,
        events,
        offset,
        nextOffset: events.length === 100 ? offset + 100 : null,
      };
    });
  }
}
