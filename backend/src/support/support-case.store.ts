import {
  interpretSupportInput,
  SupportInput,
  SupportVerificationRequired,
} from './support-input';
import { createHash, randomUUID } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import {
  advanceSupport,
  newSupportState,
  SupportEvent,
  SupportState,
  SupportTransition,
} from './support-flow';

export interface SupportScope {
  channelId: string;
  contactId: string;
}
export interface CaseRow {
  id: string;
  channel_id: string;
  contact_id: string;
  state_json: SupportState | string;
  handling_status?: string;
  version: number;
  verified_account_id: string | null;
  verified_until: Date | null;
}
export interface SupportJob {
  id: string;
  case_id: string;
  effect: string;
  lease_token: string;
  idempotency_key: string;
  payload_json: unknown;
  attempts: number;
}
export function decodeSupportState(row: CaseRow): SupportState {
  return typeof row.state_json === 'string'
    ? JSON.parse(row.state_json)
    : row.state_json;
}
export function assertScope(scope: SupportScope): void {
  if (
    ![scope.channelId, scope.contactId].every(
      (v) => typeof v === 'string' && v.length > 0 && v.length <= 191,
    )
  ) {
    throw new Error('Invalid support scope');
  }
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical((value as any)[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
/** Explicit SQL; no entity registration or synchronize. Never makes network sends. */
export class SupportCaseStore {
  constructor(
    readonly db: DataSource,
    readonly clock: () => Date = () => new Date(),
  ) {}

  async apply(
    scope: SupportScope,
    eventKey: string,
    event: Exclude<SupportEvent, { type: 'VERIFIED' }>,
    interpretIncoming = false,
  ) {
    assertScope(scope);
    if (
      !eventKey ||
      eventKey.length > 191 ||
      (event as SupportEvent).type === 'VERIFIED'
    ) {
      throw new Error('Invalid or untrusted support event');
    }
    const hash = createHash('sha256')
      .update(canonical({ scope, event }))
      .digest('hex');
    return this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO support_cases (id,channel_id,contact_id,state_json)
        VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE id=id`,
        [
          randomUUID(),
          scope.channelId,
          scope.contactId,
          JSON.stringify(newSupportState()),
        ],
      );
      const [row] = await tx.query(
        `SELECT * FROM support_cases
        WHERE channel_id=? AND current_contact=? FOR UPDATE`,
        [scope.channelId, scope.contactId],
      );
      const [prior] = await tx.query(
        `SELECT case_id,contact_id,event_hash,event_type FROM support_events
        WHERE channel_id=? AND event_key=? FOR UPDATE`,
        [scope.channelId, eventKey],
      );
      if (prior) {
        if (
          interpretIncoming &&
          prior.contact_id === scope.contactId &&
          ['OTP_SUCCESS', 'OTP_FAILURE'].includes(prior.event_type)
        )
          throw new SupportVerificationRequired(prior.case_id);
        if (prior.contact_id !== scope.contactId || prior.event_hash !== hash)
          throw new Error('Support event identifier reused');
        return { caseId: prior.case_id as string, duplicate: true };
      }
      const state = decodeSupportState(row);
      if (
        state.verified &&
        (!row.verified_until ||
          new Date(row.verified_until).getTime() <= this.clock().getTime())
      ) {
        state.verified = false;
      }
      if (interpretIncoming && state.stage === 'VERIFY')
        throw new SupportVerificationRequired(row.id);
      const resolved =
        interpretIncoming && event.type === 'MESSAGE'
          ? interpretSupportInput(state, event)
          : { event, transition: advanceSupport(state, event) };
      const transition = resolved.transition;
      const effectiveEvent = resolved.event;
      let target = row as CaseRow;
      if (effectiveEvent.type === 'NEW_TOPIC' && transition.state !== state) {
        await tx.query(
          `UPDATE support_cases SET is_current=0,handling_status='ARCHIVED',
          state_json=?,verified_account_id=NULL,verified_until=NULL WHERE id=?`,
          [JSON.stringify({ ...state, pending: [] }), row.id],
        );
        await tx.query(
          `UPDATE support_outbox SET status='CANCELLED',lease_token=NULL,lease_until=NULL
          WHERE case_id=? AND status='PENDING'`,
          [row.id],
        );
        const id = randomUUID();
        await tx.query(
          `INSERT INTO support_cases (id,channel_id,contact_id,state_json) VALUES (?,?,?,?)`,
          [
            id,
            scope.channelId,
            scope.contactId,
            JSON.stringify(transition.state),
          ],
        );
        target = {
          ...row,
          id,
          version: 0,
          verified_account_id: null,
          verified_until: null,
        };
      }
      await tx.query(
        `INSERT INTO support_events (id,case_id,channel_id,contact_id,event_key,event_hash,event_type)
        VALUES (?,?,?,?,?,?,?)`,
        [
          randomUUID(),
          target.id,
          scope.channelId,
          scope.contactId,
          eventKey,
          hash,
          effectiveEvent.type,
        ],
      );
      await this.persistTransition(tx, target, transition, eventKey);
      return { caseId: target.id, duplicate: false };
    });
  }

  receive(scope: SupportScope, eventKey: string, input: SupportInput) {
    return this.apply(scope, eventKey, input, true);
  }

  async dispatchContext(job: SupportJob) {
    const [row] = await this.db.query(
      `SELECT c.* FROM support_cases c JOIN support_outbox o ON o.case_id=c.id
      WHERE o.id=? AND o.status='LEASED' AND o.lease_token=? AND o.lease_until>?
        AND c.is_current=1 AND c.handling_status<>'CLOSED'`,
      [job.id, job.lease_token, this.clock()],
    );
    if (!row) return null;
    return {
      scope: { channelId: row.channel_id, contactId: row.contact_id },
      caseId: row.id as string,
    };
  }

  async cancel(job: SupportJob): Promise<void> {
    await this.db.query(
      `UPDATE support_outbox SET status='CANCELLED',lease_token=NULL,lease_until=NULL
      WHERE id=? AND status='LEASED' AND lease_token=?`,
      [job.id, job.lease_token],
    );
  }

  /** Used inside the same transaction that consumes a server-validated OTP. Not a public HTTP API. */
  async completeVerification(
    tx: EntityManager,
    row: CaseRow,
    challengeId: string,
    accountId: string,
  ) {
    const state = decodeSupportState(row);
    if (state.stage !== 'VERIFY')
      throw new Error('Support verification is not pending');
    await this.persistTransition(
      tx,
      row,
      advanceSupport(state, { type: 'VERIFIED' }),
      'otp:' + challengeId,
    );
    await tx.query(
      `UPDATE support_cases SET verified_account_id=?,verified_until=? WHERE id=?`,
      [accountId, new Date(this.clock().getTime() + 15 * 60_000), row.id],
    );
  }

  private async persistTransition(
    tx: EntityManager,
    row: CaseRow,
    transition: SupportTransition,
    eventKey: string,
  ) {
    const version = Number(row.version) + 1;
    const status =
      transition.state.stage === 'CLOSED'
        ? 'CLOSED'
        : row.handling_status === 'CLOSED'
        ? 'NEW'
        : null;
    await tx.query(
      `UPDATE support_cases SET state_json=?,category=?,version=?,
      handling_status=COALESCE(?,handling_status) WHERE id=?`,
      [
        JSON.stringify(transition.state),
        transition.state.category ?? null,
        version,
        status,
        row.id,
      ],
    );
    for (let i = 0; i < transition.effects.length; i++) {
      const key = createHash('sha256')
        .update(row.id + ':' + eventKey + ':' + i)
        .digest('hex');
      await tx.query(
        `INSERT INTO support_outbox
        (id,case_id,idempotency_key,effect,case_version,effect_index,payload_json) VALUES (?,?,?,?,?,?,?)`,
        [
          randomUUID(),
          row.id,
          key,
          transition.effects[i],
          version,
          i,
          JSON.stringify({
            caseId: row.id,
            category: transition.state.category ?? null,
          }),
        ],
      );
    }
  }

  async verifiedAccount(
    scope: SupportScope,
    caseId: string,
  ): Promise<string | null> {
    assertScope(scope);
    const [row] = await this.db.query(
      `SELECT * FROM support_cases WHERE id=? AND channel_id=? AND current_contact=?`,
      [caseId, scope.channelId, scope.contactId],
    );
    if (
      !row ||
      !row.verified_until ||
      new Date(row.verified_until).getTime() <= this.clock().getTime()
    )
      return null;
    const state = decodeSupportState(row);
    return state.verified && state.stage === 'QUEUED'
      ? row.verified_account_id
      : null;
  }

  async claim(channelId: string): Promise<SupportJob | null> {
    if (!channelId || channelId.length > 191)
      throw new Error('Invalid support channel');
    return this.db.transaction(async (tx) => {
      const now = this.clock();
      await tx.query(
        `UPDATE support_outbox SET status='FAILED',lease_token=NULL,lease_until=NULL,last_error_code='LEASE_EXPIRED'
        WHERE status='LEASED' AND lease_until<=? AND attempts>=5
          AND case_id IN (SELECT id FROM support_cases WHERE channel_id=?)`,
        [now, channelId],
      );
      const [job] = await tx.query(
        `SELECT o.* FROM support_outbox o JOIN support_cases c ON c.id=o.case_id
        WHERE c.is_current=1 AND c.channel_id=? AND c.handling_status<>'CLOSED' AND o.attempts<5
          AND ((o.status='PENDING' AND o.next_attempt_at<=?) OR (o.status='LEASED' AND o.lease_until<=?))
          AND NOT EXISTS (SELECT 1 FROM support_outbox p WHERE p.case_id=o.case_id
            AND (p.case_version<o.case_version OR (p.case_version=o.case_version AND p.effect_index<o.effect_index))
            AND p.status NOT IN ('DELIVERED','CANCELLED'))
        ORDER BY o.created_at,o.id LIMIT 1 FOR UPDATE`,
        [channelId, now, now],
      );
      if (!job) return null;
      const token = randomUUID();
      await tx.query(
        `UPDATE support_outbox SET status='LEASED',lease_token=?,lease_until=?,attempts=attempts+1 WHERE id=?`,
        [token, new Date(now.getTime() + 5 * 60_000), job.id],
      );
      return { ...job, lease_token: token, attempts: Number(job.attempts) + 1 };
    });
  }

  async delivered(
    job: SupportJob,
    providerMessageId?: string,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.query(
        'SELECT * FROM support_cases WHERE id=? FOR UPDATE',
        [job.case_id],
      );
      const now = this.clock();
      const result = await tx.query(
        `UPDATE support_outbox SET status='DELIVERED',delivered_at=?,provider_message_id=?,
        lease_token=NULL,lease_until=NULL,last_error_code=NULL WHERE id=? AND status='LEASED' AND lease_token=? AND lease_until>?`,
        [now, providerMessageId ?? null, job.id, job.lease_token, now],
      );
      if (!result.affectedRows) return false;
      if (providerMessageId && row) {
        const next = advanceSupport(decodeSupportState(row), {
          type: 'OUTBOUND_MESSAGE',
          at: now.getTime(),
        });
        await tx.query(
          'UPDATE support_cases SET state_json=?,version=version+1 WHERE id=?',
          [JSON.stringify(next.state), row.id],
        );
      }
      return true;
    });
  }

  async retry(job: SupportJob): Promise<void> {
    // No provider response, contact detail or secret is placed in error columns.
    await this.db.query(
      `UPDATE support_outbox SET status=IF(attempts>=5,'FAILED','PENDING'),
      next_attempt_at=?,last_error_code='DELIVERY_FAILED',lease_token=NULL,lease_until=NULL
      WHERE id=? AND status='LEASED' AND lease_token=?`,
      [
        new Date(
          this.clock().getTime() +
            Math.min(3600, 30 * 2 ** Math.min(job.attempts, 7)) * 1000,
        ),
        job.id,
        job.lease_token,
      ],
    );
  }
}
