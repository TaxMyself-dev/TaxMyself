import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import {
  CaseRow,
  decodeSupportState,
  SupportCaseStore,
  SupportScope,
  assertScope,
} from './support-case.store';

export interface SupportEmailSender {
  sendMail(to: string, subject: string, text: string): Promise<unknown>;
}
export function hashSupportCode(
  pepper: string,
  challengeId: string,
  caseId: string,
  accountId: string,
  code: string,
): string {
  return createHmac('sha256', pepper)
    .update(JSON.stringify([challengeId, caseId, accountId, code]))
    .digest('hex');
}
/** Internal service; no HTTP route. Sending is opt-in and is disabled by default. */
export class SupportOtpService {
  constructor(
    private readonly store: SupportCaseStore,
    private readonly sender: SupportEmailSender,
    private readonly pepper: string,
    private readonly sendEnabled = false,
  ) {
    if (typeof pepper !== 'string' || Buffer.byteLength(pepper) < 32)
      throw new Error('Support OTP pepper must be at least 32 bytes');
  }

  async issue(
    scope: SupportScope,
    caseId: string,
    accountId: string,
  ): Promise<{ accepted: true }> {
    assertScope(scope);
    const response = { accepted: true } as const; // Same customer response for every account/delivery outcome.
    if (!this.sendEnabled || !accountId || accountId.length > 128)
      return response;
    const challenge = await this.store.db.transaction(async (tx) => {
      const [row] = await tx.query(
        `SELECT * FROM support_cases WHERE id=? AND channel_id=? AND current_contact=? FOR UPDATE`,
        [caseId, scope.channelId, scope.contactId],
      );
      if (!row || decodeSupportState(row).stage !== 'VERIFY') return null;
      // Locks the registered account across all contacts/cases before checking per-account limits.
      const matches = await tx.query(
        'SELECT email,`index` FROM user WHERE firebaseId=?',
        [accountId],
      );
      if (matches.length !== 1) return null;
      const users = await tx.query(
        'SELECT email FROM user WHERE `index`=? AND firebaseId=? FOR UPDATE',
        [matches[0].index, accountId],
      );
      if (
        users.length !== 1 ||
        typeof users[0].email !== 'string' ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(users[0].email)
      )
        return null;
      const now = this.store.clock();
      const [last] = await tx.query(
        `SELECT resend_after FROM support_otp_challenges WHERE case_id=? ORDER BY created_at DESC LIMIT 1`,
        [caseId],
      );
      if (last && new Date(last.resend_after).getTime() > now.getTime())
        return null;
      const [budget] = await tx.query(
        `SELECT COUNT(*) AS total FROM support_otp_challenges
        WHERE (account_id=? OR case_id=?) AND created_at>? FOR UPDATE`,
        [accountId, caseId, new Date(now.getTime() - 60 * 60_000)],
      );
      if (Number(budget.total) >= 5) return null;
      await tx.query(
        `UPDATE support_otp_challenges SET invalidated_at=?
        WHERE case_id=? AND consumed_at IS NULL AND invalidated_at IS NULL`,
        [now, caseId],
      );
      const id = randomUUID();
      const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
      const hash = hashSupportCode(this.pepper, id, caseId, accountId, code);
      await tx.query(
        `INSERT INTO support_otp_challenges
        (id,case_id,account_id,code_hash,expires_at,resend_after,created_at) VALUES (?,?,?,?,?,?,?)`,
        [
          id,
          caseId,
          accountId,
          hash,
          new Date(now.getTime() + 10 * 60_000),
          new Date(now.getTime() + 60_000),
          now,
        ],
      );
      return { id, code, email: users[0].email as string };
    });
    if (!challenge) return response;
    try {
      // Destination comes ONLY from the stored account, never customer input.
      await this.sender.sendMail(
        challenge.email,
        'קוד אימות לתמיכת Keepintax',
        `קוד האימות שלך הוא ${challenge.code}. הקוד תקף ל־10 דקות ולשימוש חד־פעמי. אם לא ביקשת קוד, אפשר להתעלם מההודעה.`,
      );
      await this.store.db.query(
        `UPDATE support_otp_challenges SET sent_at=? WHERE id=? AND invalidated_at IS NULL`,
        [this.store.clock(), challenge.id],
      );
    } catch {
      await this.store.db.query(
        'UPDATE support_otp_challenges SET invalidated_at=? WHERE id=?',
        [this.store.clock(), challenge.id],
      );
      // No provider error payload, code, email or account identifier is logged or returned.
    }
    return response;
  }

  async verify(
    scope: SupportScope,
    caseId: string,
    accountId: string,
    code: string,
    eventKey?: string,
  ): Promise<boolean> {
    assertScope(scope);
    if (eventKey !== undefined && (!eventKey || eventKey.length > 191))
      throw new Error('Invalid support event identifier');
    return this.store.db.transaction(async (tx) => {
      const [row] = await tx.query(
        `SELECT * FROM support_cases WHERE id=? AND channel_id=? AND current_contact=? FOR UPDATE`,
        [caseId, scope.channelId, scope.contactId],
      );
      if (!row) return false;
      const fingerprint = eventKey
        ? hashSupportCode(
            this.pepper,
            'event:' + eventKey,
            caseId,
            accountId,
            typeof code === 'string' ? code : '',
          )
        : null;
      if (eventKey) {
        const [prior] = await tx.query(
          'SELECT * FROM support_events WHERE channel_id=? AND event_key=? FOR UPDATE',
          [scope.channelId, eventKey],
        );
        if (prior) {
          if (
            prior.case_id !== caseId ||
            prior.contact_id !== scope.contactId ||
            prior.event_hash !== fingerprint
          )
            throw new Error('Support event identifier reused');
          return prior.event_type === 'OTP_SUCCESS';
        }
      }
      if (decodeSupportState(row).stage !== 'VERIFY') return false;
      const [challenge] = await tx.query(
        `SELECT * FROM support_otp_challenges
        WHERE case_id=? AND account_id=? AND consumed_at IS NULL AND invalidated_at IS NULL
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [caseId, accountId],
      );
      const now = this.store.clock();
      if (
        !challenge ||
        !challenge.sent_at ||
        Number(challenge.attempts) >= 5 ||
        new Date(challenge.expires_at).getTime() <= now.getTime()
      )
        return false;
      const attempts = Number(challenge.attempts) + 1;
      const candidate = hashSupportCode(
        this.pepper,
        challenge.id,
        caseId,
        accountId,
        typeof code === 'string' ? code : '',
      );
      const stored = Buffer.from(challenge.code_hash, 'hex');
      const correct =
        typeof code === 'string' &&
        /^\d{6}$/.test(code) &&
        stored.length === 32 &&
        timingSafeEqual(stored, Buffer.from(candidate, 'hex'));
      await tx.query(
        `UPDATE support_otp_challenges SET attempts=?,consumed_at=?,invalidated_at=? WHERE id=?`,
        [
          attempts,
          correct ? now : null,
          !correct && attempts >= 5 ? now : null,
          challenge.id,
        ],
      );
      if (eventKey) {
        await tx.query(
          `INSERT INTO support_events (id,case_id,channel_id,contact_id,event_key,event_hash,event_type) VALUES (?,?,?,?,?,?,?)`,
          [
            randomUUID(),
            caseId,
            scope.channelId,
            scope.contactId,
            eventKey,
            fingerprint,
            correct ? 'OTP_SUCCESS' : 'OTP_FAILURE',
          ],
        );
      }
      const nextState = decodeSupportState(row);
      nextState.lastMessageAt = Math.max(
        nextState.lastMessageAt ?? 0,
        now.getTime(),
      );
      row.state_json = nextState;
      if (!correct) {
        await tx.query(
          'UPDATE support_cases SET state_json=?,version=version+1 WHERE id=?',
          [JSON.stringify(nextState), caseId],
        );
        return false;
      }
      // Consuming the code, marking the scoped case and enqueuing acknowledgement are atomic.
      await this.store.completeVerification(
        tx,
        row as CaseRow,
        challenge.id,
        accountId,
      );
      return true;
    });
  }
}
