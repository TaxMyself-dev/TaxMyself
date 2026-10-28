import { hashSupportCode, SupportOtpService } from './support-otp.service';
import { SupportCaseStore } from './support-case.store';
import { newSupportState } from './support-flow';

describe('support OTP cryptography and delivery boundary', () => {
  const pepper = 'x'.repeat(32);
  const scope = { channelId: 'channel', contactId: 'contact' };
  it('binds hashes to challenge, case, account and a secret pepper', () => {
    const h = hashSupportCode(pepper, 'challenge', 'case', 'account', '012345');
    expect(h).toMatch(/^[a-f0-9]{64}$/);
    expect(h).not.toContain('012345');
    for (const args of [
      [pepper, 'other', 'case', 'account', '012345'],
      [pepper, 'challenge', 'other', 'account', '012345'],
      [pepper, 'challenge', 'case', 'other', '012345'],
      ['y'.repeat(32), 'challenge', 'case', 'account', '012345'],
    ]) {
      expect(
        hashSupportCode(...(args as [string, string, string, string, string])),
      ).not.toBe(h);
    }
  });
  it('rejects a weak pepper and does not send by default', async () => {
    const store = new SupportCaseStore({} as any);
    const sender = { sendMail: jest.fn() };
    expect(() => new SupportOtpService(store, sender, 'short')).toThrow();
    await expect(
      new SupportOtpService(store, sender, pepper).issue(
        scope,
        'case',
        'account',
      ),
    ).resolves.toEqual({ accepted: true });
    expect(sender.sendMail).not.toHaveBeenCalled();
  });
  function setup(
    options: {
      registered?: boolean;
      mailFails?: boolean;
      limited?: boolean;
      cooling?: boolean;
    } = {},
  ) {
    const writes: { sql: string; args: any[] }[] = [];
    const state = { ...newSupportState(), stage: 'VERIFY' };
    const query = jest.fn(async (sql: string, args: any[]) => {
      writes.push({ sql, args });
      if (sql.startsWith('SELECT * FROM support_cases'))
        return [{ id: 'case', state_json: state }];
      if (sql.startsWith('SELECT email'))
        return options.registered === false
          ? []
          : [{ email: 'registered@example.invalid', index: 7 }];
      if (sql.includes('SELECT resend_after'))
        return options.cooling
          ? [{ resend_after: new Date('2026-10-28T10:01:00Z') }]
          : [];
      if (sql.includes('COUNT(*)')) return [{ total: options.limited ? 5 : 0 }];
      return { affectedRows: 1 };
    });
    const db = { query, transaction: async (fn: any) => fn({ query }) } as any;
    const sender = {
      sendMail: options.mailFails
        ? jest.fn().mockRejectedValue(new Error('secret provider body'))
        : jest.fn().mockResolvedValue(undefined),
    };
    return {
      writes,
      sender,
      service: new SupportOtpService(
        new SupportCaseStore(db, () => new Date('2026-10-28T10:00:00Z')),
        sender,
        pepper,
        true,
      ),
    };
  }
  it('uses the registered email and persists a hash, never the email body or code', async () => {
    const { writes, sender, service } = setup();
    expect(await service.issue(scope, 'case', 'account')).toEqual({
      accepted: true,
    });
    expect(sender.sendMail.mock.calls[0][0]).toBe('registered@example.invalid');
    const body = sender.sendMail.mock.calls[0][2] as string;
    const code = body.match(/\d{6}/)[0];
    const insert = writes.find((w) =>
      w.sql.includes('INSERT INTO support_otp_challenges'),
    );
    expect(insert.args[3]).toBe(
      hashSupportCode(pepper, insert.args[0], 'case', 'account', code),
    );
    expect(insert.args).not.toContain(code);
    expect(insert.args).not.toContain(body);
  });
  it('returns the same response for unknown accounts, rate limits and mail failure', async () => {
    for (const options of [
      { registered: false },
      { limited: true },
      { cooling: true },
      { mailFails: true },
    ]) {
      const { service, sender, writes } = setup(options);
      expect(await service.issue(scope, 'case', 'account')).toEqual({
        accepted: true,
      });
      if (!options.mailFails) expect(sender.sendMail).not.toHaveBeenCalled();
      else
        expect(
          writes.some((w) => w.sql.includes('SET invalidated_at=? WHERE id=?')),
        ).toBe(true);
    }
  });
});
