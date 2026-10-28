import { SupportConversationAdapter } from './support-conversation.adapter';
import { SupportOutboxDispatcher } from './support-outbox.dispatcher';
import { SupportVerificationRequired } from './support-input';
jest.setTimeout(90000);
import { DataSource } from 'typeorm';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parse } from 'dotenv';
import { randomUUID } from 'crypto';
import { SupportCaseStore, decodeSupportState } from './support-case.store';
import { hashSupportCode, SupportOtpService } from './support-otp.service';
import { INACTIVITY_MS } from './support-flow';
const integration =
  process.env.SUPPORT_TEST_DATABASE === 'keepintax-dev'
    ? describe
    : describe.skip;
integration(
  'support persistence on explicitly opted-in development database',
  () => {
    let db: DataSource;
    let now: Date;
    let store: SupportCaseStore;
    const channel = 'support-test-' + randomUUID();
    const scope = () => ({
      channelId: channel,
      contactId: 'test-' + randomUUID(),
    });
    beforeAll(async () => {
      const env = parse(readFileSync(join(process.cwd(), '.env')));
      if (
        env.DB_DATABASE !== 'keepintax-dev' ||
        process.env.NODE_ENV === 'production'
      )
        throw new Error('Development database only');
      db = new DataSource({
        type: 'mysql',
        host: env.DB_HOST,
        port: Number(env.DB_PORT || 3306),
        username: env.DB_USERNAME,
        password: env.DB_PASSWORD,
        database: env.DB_DATABASE,
        timezone: 'Z',
        synchronize: false,
        logging: false,
        entities: [],
      });
      await db.initialize();
      const [target] = await db.query('SELECT DATABASE() AS db');
      if (target.db !== 'keepintax-dev') throw new Error('Unexpected database');
    });
    beforeEach(() => {
      now = new Date('2026-10-28T12:00:00Z');
      store = new SupportCaseStore(db, () => now);
    });
    afterAll(async () => {
      if (db?.isInitialized) {
        await db.query('DELETE FROM support_cases WHERE channel_id=?', [
          channel,
        ]);
        await db.destroy();
      }
    });
    const msg = (id: string, at = 100, text = 'תיאור תקלה') => ({
      type: 'MESSAGE' as const,
      at,
      message: { id, text, attachmentIds: [] },
    });
    async function ready(s: ReturnType<typeof scope>, verify = false) {
      if (verify)
        await store.apply(s, 'require-' + s.contactId, {
          type: 'REQUIRE_VERIFICATION',
        });
      await store.apply(s, 'category-' + s.contactId, {
        type: 'CATEGORY',
        category: 'BUG',
      });
      return store.apply(s, 'description-' + s.contactId, msg('description'));
    }
    it('serializes concurrent duplicate events to one case and one effect', async () => {
      const s = scope();
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          store.apply(s, 'same-' + s.contactId, msg('one')),
        ),
      );
      expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
      const [cases] = await db.query(
        'SELECT COUNT(*) AS n FROM support_cases WHERE channel_id=? AND contact_id=?',
        [channel, s.contactId],
      );
      const [events] = await db.query(
        'SELECT COUNT(*) AS n FROM support_events WHERE channel_id=? AND contact_id=?',
        [channel, s.contactId],
      );
      const [effects] = await db.query(
        'SELECT COUNT(*) AS n FROM support_outbox WHERE case_id=?',
        [results[0].caseId],
      );
      expect([cases.n, events.n, effects.n].map(Number)).toEqual([1, 1, 1]);
    });
    it('rejects identifier reuse without changing case state', async () => {
      const s = scope();
      const r = await store.apply(s, 'conflict-' + s.contactId, msg('a'));
      await expect(
        store.apply(s, 'conflict-' + s.contactId, msg('b')),
      ).rejects.toThrow('identifier reused');
      const [row] = await db.query('SELECT * FROM support_cases WHERE id=?', [
        r.caseId,
      ]);
      expect(decodeSupportState(row).messages.map((m) => m.id)).toEqual(['a']);
    });
    it('rolls back case, event and outbox after a late transaction failure', async () => {
      const s = scope();
      const original = (store as any).persistTransition.bind(store);
      jest
        .spyOn(store as any, 'persistTransition')
        .mockImplementationOnce(async (...args: any[]) => {
          await original(...args);
          throw new Error('forced rollback');
        });
      await expect(
        store.apply(s, 'rollback-' + s.contactId, msg('a')),
      ).rejects.toThrow('forced rollback');
      const [count] = await db.query(
        'SELECT COUNT(*) AS n FROM support_cases WHERE channel_id=? AND contact_id=?',
        [channel, s.contactId],
      );
      expect(Number(count.n)).toBe(0);
    });
    it('archives the previous case and preserves buffered content on a new topic', async () => {
      const s = scope();
      const first = await ready(s);
      await store.apply(
        s,
        'late-' + s.contactId,
        msg('new-description', INACTIVITY_MS + 100),
      );
      const next = await store.apply(s, 'new-' + s.contactId, {
        type: 'NEW_TOPIC',
      });
      expect(next.caseId).not.toBe(first.caseId);
      const [old] = await db.query('SELECT * FROM support_cases WHERE id=?', [
        first.caseId,
      ]);
      const [current] = await db.query(
        'SELECT * FROM support_cases WHERE id=?',
        [next.caseId],
      );
      expect(Number(old.is_current)).toBe(0);
      expect(old.handling_status).toBe('ARCHIVED');
      expect(decodeSupportState(old).pending).toEqual([]);
      expect(decodeSupportState(current).messages.map((m) => m.id)).toEqual([
        'new-description',
      ]);
      expect(current.verified_account_id).toBeNull();
    });
    it('leases in effect order, rejects stale workers and records actual outbound activity', async () => {
      const s = scope();
      const r = await ready(s);
      const isolated = 'support-test-' + randomUUID();
      try {
        await db.query('UPDATE support_cases SET channel_id=? WHERE id=?', [
          isolated,
          r.caseId,
        ]);
        const first = await store.claim(isolated);
        expect(first.effect).toBe('ASK_DESCRIPTION');
        expect(await store.claim(isolated)).toBeNull();
        expect(
          await store.delivered({ ...first, lease_token: randomUUID() }, 'bad'),
        ).toBe(false);
        now = new Date(now.getTime() + 6 * 60_000);
        const recovered = await store.claim(isolated);
        expect(recovered.id).toBe(first.id);
        expect(recovered.lease_token).not.toBe(first.lease_token);
        expect(await store.delivered(first, 'old')).toBe(false);
        expect(await store.delivered(recovered, 'provider-prompt')).toBe(true);
        const second = await store.claim(isolated);
        expect(second.effect).toBe('ACKNOWLEDGE');
        await store.delivered(second, 'provider-ack');
        const third = await store.claim(isolated);
        expect(third.effect).toBe('NOTIFY_AGENT');
        await store.delivered(third);
        const [row] = await db.query('SELECT * FROM support_cases WHERE id=?', [
          r.caseId,
        ]);
        expect(decodeSupportState(row).lastMessageAt).toBe(now.getTime());
        expect(await store.claim(isolated)).toBeNull();
      } finally {
        await db.query('DELETE FROM support_cases WHERE channel_id=?', [
          isolated,
        ]);
      }
    });
    async function challenge(s: ReturnType<typeof scope>) {
      const result = await ready(s, true);
      const id = randomUUID();
      const pepper = 'integration-test-pepper-'.repeat(2);
      await db.query(
        `INSERT INTO support_otp_challenges
      (id,case_id,account_id,code_hash,expires_at,resend_after,sent_at,created_at) VALUES (?,?,?,?,?,?,?,?)`,
        [
          id,
          result.caseId,
          'test-account',
          hashSupportCode(pepper, id, result.caseId, 'test-account', '123456'),
          new Date(now.getTime() + 10 * 60_000),
          new Date(now.getTime() + 60_000),
          now,
          now,
        ],
      );
      const sender = { sendMail: jest.fn() };
      return {
        id,
        caseId: result.caseId,
        service: new SupportOtpService(store, sender, pepper),
        sender,
      };
    }
    it('consumes a scoped code once with atomic case verification and acknowledgement', async () => {
      const s = scope();
      const c = await challenge(s);
      expect(
        await c.service.verify(
          { ...s, contactId: 'other' },
          c.caseId,
          'test-account',
          '123456',
        ),
      ).toBe(false);
      expect(
        await c.service.verify(s, c.caseId, 'other-account', '123456'),
      ).toBe(false);
      expect(
        await c.service.verify(s, c.caseId, 'test-account', '123456'),
      ).toBe(true);
      expect(
        await c.service.verify(s, c.caseId, 'test-account', '123456'),
      ).toBe(false);
      expect(await store.verifiedAccount(s, c.caseId)).toBe('test-account');
      const [count] = await db.query(
        "SELECT COUNT(*) AS n FROM support_outbox WHERE case_id=? AND effect='ACKNOWLEDGE'",
        [c.caseId],
      );
      expect(Number(count.n)).toBe(1);
      now = new Date(now.getTime() + 16 * 60_000);
      expect(await store.verifiedAccount(s, c.caseId)).toBeNull();
      expect(c.sender.sendMail).not.toHaveBeenCalled();
    });
    it('locks a code after five failures including malformed input', async () => {
      const s = scope();
      const c = await challenge(s);
      for (let i = 0; i < 5; i++)
        expect(
          await c.service.verify(s, c.caseId, 'test-account', 'invalid'),
        ).toBe(false);
      expect(
        await c.service.verify(s, c.caseId, 'test-account', '123456'),
      ).toBe(false);
      const [row] = await db.query(
        'SELECT * FROM support_otp_challenges WHERE id=?',
        [c.id],
      );
      expect(Number(row.attempts)).toBe(5);
      expect(row.invalidated_at).not.toBeNull();
    });
    it('rejects an expired code', async () => {
      const s = scope();
      const c = await challenge(s);
      now = new Date(now.getTime() + 10 * 60_000);
      expect(
        await c.service.verify(s, c.caseId, 'test-account', '123456'),
      ).toBe(false);
      expect(await store.verifiedAccount(s, c.caseId)).toBeNull();
    });
    it('never retains OTP input text in case history', async () => {
      const s = scope();
      const r = await ready(s, true);
      await store.apply(
        s,
        'otp-text-' + s.contactId,
        msg('otp-message', 200, '987654'),
      );
      const [row] = await db.query('SELECT * FROM support_cases WHERE id=?', [
        r.caseId,
      ]);
      expect(JSON.stringify(decodeSupportState(row))).not.toContain('987654');
    });
    it('deduplicates provider OTP events without burning extra attempts or repeating acknowledgements', async () => {
      const s = scope();
      const c = await challenge(s);
      const key = 'otp-event-' + s.contactId;
      expect(
        await c.service.verify(s, c.caseId, 'test-account', '000000', key),
      ).toBe(false);
      expect(
        await c.service.verify(s, c.caseId, 'test-account', '000000', key),
      ).toBe(false);
      const [failed] = await db.query(
        'SELECT attempts FROM support_otp_challenges WHERE id=?',
        [c.id],
      );
      expect(Number(failed.attempts)).toBe(1);
      await expect(
        c.service.verify(s, c.caseId, 'test-account', '123456', key),
      ).rejects.toThrow('identifier reused');
      const successKey = 'otp-success-' + s.contactId;
      expect(
        await c.service.verify(
          s,
          c.caseId,
          'test-account',
          '123456',
          successKey,
        ),
      ).toBe(true);
      expect(
        await c.service.verify(
          s,
          c.caseId,
          'test-account',
          '123456',
          successKey,
        ),
      ).toBe(true);
      const [count] = await db.query(
        "SELECT COUNT(*) AS n FROM support_outbox WHERE case_id=? AND effect='ACKNOWLEDGE'",
        [c.caseId],
      );
      expect(Number(count.n)).toBe(1);
    });
    it('rolls back OTP consumption if case verification or outbox enqueue fails', async () => {
      const s = scope();
      const c = await challenge(s);
      const failure = jest
        .spyOn(store, 'completeVerification')
        .mockRejectedValueOnce(new Error('forced verification rollback'));
      await expect(
        c.service.verify(
          s,
          c.caseId,
          'test-account',
          '123456',
          'otp-rollback-' + s.contactId,
        ),
      ).rejects.toThrow('forced verification rollback');
      failure.mockRestore();
      const [row] = await db.query(
        'SELECT * FROM support_otp_challenges WHERE id=?',
        [c.id],
      );
      expect(row.consumed_at).toBeNull();
      expect(Number(row.attempts)).toBe(0);
      expect(await store.verifiedAccount(s, c.caseId)).toBeNull();
      expect(
        await c.service.verify(
          s,
          c.caseId,
          'test-account',
          '123456',
          'otp-rollback-' + s.contactId,
        ),
      ).toBe(true);
    });
    it('supports current locking reads for the account-wide OTP issue budget', async () => {
      await db.transaction(async (tx) => {
        const [budget] = await tx.query(
          'SELECT COUNT(*) AS total FROM support_otp_challenges WHERE (account_id=? OR case_id=?) AND created_at>? FOR UPDATE',
          [
            'unused-test-account-' + randomUUID(),
            randomUUID(),
            new Date(now.getTime() - 3600000),
          ],
        );
        expect(Number(budget.total)).toBe(0);
      });
    });
    it('runs a complete support conversation through real persistence and a simulated shared sender', async () => {
      const isolatedChannel = 'support-test-' + randomUUID();
      const s = { channelId: isolatedChannel, contactId: 'simulated-customer' };
      now = new Date(Date.now() + 60000);
      const adapter = new SupportConversationAdapter(store);
      const texts: string[] = [];
      const port = {
        sendText: jest.fn(async (request: any) => {
          expect(request.requireOpenWindow).toBe(true);
          texts.push(request.text);
          return { messageId: 'simulated-' + texts.length };
        }),
        handoff: jest.fn().mockResolvedValue(undefined),
        requestVerification: jest.fn().mockResolvedValue(undefined),
      };
      const dispatcher = new SupportOutboxDispatcher(store, port, true);
      const receive = async (id: string, text: string) => {
        now = new Date(now.getTime() + 1000);
        return adapter.accept(s, id, msg(id, now.getTime(), text), {
          explicitIntent: 'SUPPORT',
        });
      };
      const drain = async () => {
        for (let i = 0; i < 20; i++)
          if (!(await dispatcher.runOnce(isolatedChannel))) return;
        throw new Error('Unexpected dispatch loop');
      };
      try {
        await receive('hello', 'שלום, צריך עזרה');
        await drain();
        expect(texts).toHaveLength(1);
        expect(texts[0]).toContain('דיווח על תקלה');
        await receive('choose-bug', '1');
        await drain();
        expect(texts[1]).toContain('לתאר את הפנייה');
        await receive('describe', 'יש שגיאה בפתיחת דוח');
        await drain();
        expect(texts[2]).toContain('יום עסקים אחד');
        expect(port.handoff).toHaveBeenCalledTimes(1);
        now = new Date(now.getTime() + INACTIVITY_MS);
        await receive('later', 'יש לי שאלה מקצועית נוספת');
        await drain();
        expect(texts[3]).toContain('פנייה הקודמת');
        await receive('new-topic', '2');
        await drain();
        expect(texts[4]).toContain('שאלה מקצועית');
        await receive('choose-professional', '3');
        await drain();
        await receive('confirm-existing', 'סיום');
        await drain();
        expect(texts.filter((t) => t.includes('יום עסקים אחד'))).toHaveLength(
          2,
        );
        expect(port.handoff).toHaveBeenCalledTimes(2);
        const rows = await db.query(
          'SELECT * FROM support_cases WHERE channel_id=? ORDER BY is_current',
          [isolatedChannel],
        );
        expect(rows).toHaveLength(2);
        expect(rows[0].handling_status).toBe('ARCHIVED');
        expect(decodeSupportState(rows[1]).category).toBe('PROFESSIONAL');
        expect(decodeSupportState(rows[1]).messages.map((m) => m.text)).toEqual(
          ['יש לי שאלה מקצועית נוספת'],
        );
        expect(port.requestVerification).not.toHaveBeenCalled();
      } finally {
        await db.query('DELETE FROM support_cases WHERE channel_id=?', [
          isolatedChannel,
        ]);
      }
    });
    it('leaves OTP event consumption to the scoped verifier including provider redeliveries', async () => {
      const s = scope();
      const c = await challenge(s);
      const adapter = new SupportConversationAdapter(store);
      const key = 'adapter-otp-' + s.contactId;
      const incoming = msg('otp-provider', now.getTime(), '123456');
      const pending = await adapter.accept(s, key, incoming, {
        activeOwner: 'SUPPORT',
      });
      expect('status' in pending && pending.status).toBe('NEEDS_VERIFICATION');
      const [before] = await db.query(
        'SELECT COUNT(*) AS n FROM support_events WHERE channel_id=? AND event_key=?',
        [s.channelId, key],
      );
      expect(Number(before.n)).toBe(0);
      expect(
        await c.service.verify(s, c.caseId, 'test-account', '123456', key),
      ).toBe(true);
      const replay = await adapter.accept(s, key, incoming, {
        activeOwner: 'SUPPORT',
      });
      expect('status' in replay && replay.status).toBe('NEEDS_VERIFICATION');
      expect(
        await c.service.verify(s, c.caseId, 'test-account', '123456', key),
      ).toBe(true);
    });
  },
);
