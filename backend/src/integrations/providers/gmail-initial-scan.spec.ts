import {
  GmailReadBudget,
  gmailMinuteLimit,
  InitialGmailReads,
  gmailScan,
} from './gmail-initial-scan';
import {
  gmailBatchBody,
  parseGmailMessageBatch,
  plainTextOnly,
} from './gmail-message-batch';
import { ComposioGmailProvider } from './composio-gmail.provider';
import { GmailReaderService } from '../services/gmail-reader.service';
import { ComposioClientService } from '../services/composio-client.service';

const text = { name: 'Content-Type', value: 'text/plain; charset=UTF-8' };
const account = {
  firebaseId: 'owner',
  connectedAccountId: 'mailbox',
  environment: 'dev',
};
const integration: any = {
  ...account,
  provider: 'GOOGLE',
  status: 'ACTIVE',
  connectionBackend: 'COMPOSIO',
};
const scope = () => ({
  reads: new InitialGmailReads('fixture'),
  textOnly: new Map(),
});

it('charges per inner read, waits for refill, honors longer throttling and recovers gradually', async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const b = new GmailReadBudget('6000');
    expect(b.groupSize).toBe(3);
    const initial = b.take(300);
    await jest.advanceTimersByTimeAsync(1200);
    await initial;
    const pending = b.take(95);
    await jest.advanceTimersByTimeAsync(1000);
    await pending;
    b.throttle(90000);
    expect(b.groupSize).toBe(2);
    await jest.advanceTimersByTimeAsync(89999);
    await expect(b.take(5)).rejects.toMatchObject({ category: 'RATE_LIMIT' });
    await jest.advanceTimersByTimeAsync(1);
    const reduced = b.take(95);
    await jest.advanceTimersByTimeAsync(2000);
    await reduced;
    for (let i = 0; i < 10; i++) b.recordRead(true);
    expect(b.groupSize).toBe(2);
    await jest.advanceTimersByTimeAsync(30000);
    b.recordRead(true);
    b.recordRead(true);
    await b.take(300);
    const recovering = b.take(95);
    await jest.advanceTimersByTimeAsync(1653);
    await recovering;
    b.recordRead(true);
    b.recordRead(true);
    expect(b.groupSize).toBe(3);
  } finally {
    jest.useRealTimers();
  }
});

it('does not mistake missing, multipart, file or conflicting headers for plain mail', () => {
  for (const headers of [
    [],
    [text, text],
    [{ ...text, value: 'multipart/related' }],
    [{ ...text, value: 'text/plain; name=file.pdf' }],
    [text, { name: 'Content-Disposition', value: 'inline' }],
  ]) {
    expect(plainTextOnly({ headers })).toBe(false);
  }
  expect(plainTextOnly({ headers: [text], filename: 'a.pdf' })).toBe(false);
  expect(plainTextOnly({ headers: [text], parts: [{}] })).toBe(false);
  expect(plainTextOnly({ headers: [text] })).toBe(true);
  const wire = Buffer.from(
    gmailBatchBody(['a', 'b'], true).base64,
    'base64',
  ).toString();
  expect(wire.match(/format=metadata/g)).toHaveLength(2);
  const body =
    '--x\r\nContent-ID: <response-msg-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n' +
    JSON.stringify({ id: 'a', threadId: 'a', payload: { headers: [text] } }) +
    '\r\n--x--';
  expect(
    parseGmailMessageBatch(
      ['a', 'b'],
      'multipart/mixed; boundary=x',
      body,
      true,
    ).has('a'),
  ).toBe(true);
  expect(
    parseGmailMessageBatch(['a', 'b'], 'multipart/mixed; boundary=x', body)
      .size,
  ).toBe(0);
  expect(() =>
    parseGmailMessageBatch(
      ['a', 'b'],
      'multipart/mixed; boundary=x',
      body.replace('200 OK', '429 Limited'),
    ),
  ).toThrow('RATE_LIMIT');
});

it('retains the broad cursor and finds an inline PDF absent from the Gmail attachment hint', async () => {
  const all = [
    'first',
    'second',
    'plain',
    'inline',
    'named',
    'plain2',
    'plain3',
  ];
  const from = { name: 'From', value: 'sender@example.invalid' };
  const payload = (id: string) =>
    id.startsWith('plain')
      ? { headers: [from, text] }
      : {
          headers: [from, { name: 'Content-Type', value: 'multipart/mixed' }],
          parts: [
            {
              filename: id + '.pdf',
              mimeType: 'application/pdf',
              body: {
                size: 128,
                data: Buffer.alloc(128, 42).toString('base64url'),
              },
            },
          ],
        };
  const calls: string[][] = [];
  const client: any = {
    assertAccount: async () => true,
    execute: jest.fn(async (_: unknown, tool: string, args: any) => {
      if (tool !== 'GMAIL_FETCH_EMAILS') throw Error('unexpected single read');
      const hint = args.query.includes('has:attachment');
      return {
        messages: (hint ? ['named'] : all).map((messageId) => ({ messageId })),
        nextPageToken: hint ? 'ignore' : 'broad',
      };
    }),
    fetchGmailMessageBatch: async (
      _: unknown,
      ids: string[],
      _d: unknown,
      metadata: boolean,
    ) => {
      calls.push(ids);
      return new Map(
        ids.map((id) => [
          id,
          {
            id,
            threadId: id,
            payload: metadata ? { headers: payload(id).headers } : payload(id),
          },
        ]),
      );
    },
  };
  const integrations: any = {
    findByConnectedAccountId: async () => integration,
  };
  const provider = new ComposioGmailProvider(client, integrations, {} as any);
  const reader = new GmailReaderService(integrations, provider);
  await gmailScan.run(scope(), async () => {
    const page = await reader.durablePage(integration, 'after:100 before:200');
    expect(page.ids).toEqual(all);
    expect(page.nextPageToken).toContain(
      Buffer.from('broad').toString('base64url'),
    );
    await reader.durableMessageBatch(integration, page.ids.slice(0, 2));
    expect(client.execute).toHaveBeenCalledTimes(1);
    await reader.durableMessageBatch(integration, page.ids.slice(2));
    expect(calls).toEqual([
      ['first', 'second'],
      ['plain', 'inline', 'plain2', 'plain3'],
      ['inline', 'named'],
    ]);
    for (const id of all) {
      const parts = await reader.durableParts(
        integration,
        id,
        undefined,
        'attachments',
      );
      expect(parts).toHaveLength(id.startsWith('plain') ? 0 : 1);
    }
    expect(
      await reader.durableDownload(integration, 'inline', 'root.0'),
    ).toEqual(Buffer.alloc(128, 42));
  });
});

it('refuses foreign environments and Outlook before contacting the proxy', async () => {
  const service = new ComposioClientService();
  jest.spyOn(service, 'environment').mockReturnValue('dev');
  const verify = jest
    .spyOn(service, 'assertAccount')
    .mockRejectedValue(Error('unexpected'));
  await gmailScan.run(scope(), async () => {
    for (const other of [
      { ...account, environment: 'wrong' },
      { ...account, toolkit: 'outlook' as const },
    ]) {
      await expect(
        service.fetchGmailMessageBatch(other, ['a', 'b'], jest.fn()),
      ).rejects.toMatchObject({ category: 'ACCESS' });
    }
  });
  expect(verify).not.toHaveBeenCalled();
});

it('defaults safely when the quota value is missing, malformed or out of bounds', () => {
  for (const raw of ['', 'unknown', '1e4', '5999', '15001', '9999.5']) {
    expect(gmailMinuteLimit(raw)).toBe(6000);
  }
  expect(gmailMinuteLimit('10000')).toBe(10000);
});

it('ramps only after consecutive complete reads and ignores late successes during a pause', () => {
  const budget = new GmailReadBudget('10000');
  expect(budget.groupSize).toBe(3);
  for (let i = 0; i < 5; i++) budget.recordRead(true);
  expect(budget.groupSize).toBe(4);
  budget.recordRead(false);
  expect(budget.groupSize).toBe(4);
  budget.recordRead(true);
  expect(budget.groupSize).toBe(4);
  budget.recordRead(true);
  expect(budget.groupSize).toBe(5);
  budget.throttle();
  for (let i = 0; i < 10; i++) budget.recordRead(true);
  expect(budget.groupSize).toBe(2);
});

it('rechecks the rolling cap for racing file and message reservations at expiry', async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const b = new GmailReadBudget('6000');
    await b.take(180);
    for (let i = 0; i < 19; i++) {
      await jest.advanceTimersByTimeAsync(3000);
      await b.take(300);
    }
    await jest.advanceTimersByTimeAsync(1200);
    await b.take(120);
    const admissions: number[] = [];
    const jobs = [20, 180].map((cost) =>
      b.take(cost).then(() => admissions.push(Date.now())),
    );
    await jest.advanceTimersByTimeAsync(1799);
    expect(admissions).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    expect(admissions).toEqual([60000]);
    await jest.advanceTimersByTimeAsync(3000);
    await Promise.all(jobs);
    expect(admissions).toEqual([60000, 63000]);
  } finally {
    jest.useRealTimers();
  }
});

it('fast start halves once per pause and waits two active minutes before increasing', async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const b = new GmailReadBudget('10000', 'fast-start');
    expect(b.groupSize).toBe(5);
    b.throttle();
    b.throttle();
    expect(b.groupSize).toBe(2);
    await jest.advanceTimersByTimeAsync(59999);
    await expect(b.take(5)).rejects.toMatchObject({ category: 'RATE_LIMIT' });
    await jest.advanceTimersByTimeAsync(1);
    const reduced = b.take(250);
    await jest.advanceTimersByTimeAsync(3000);
    await reduced;
    await jest.advanceTimersByTimeAsync(116999);
    b.recordRead(true);
    b.recordRead(true);
    expect(b.groupSize).toBe(2);
    await jest.advanceTimersByTimeAsync(1);
    b.recordRead(true);
    b.recordRead(true);
    expect(b.groupSize).toBe(3);
    // A full bucket drains immediately. At 5,500/min the next 275 cost 3s.
    await b.take(300);
    let admitted = false;
    const next = b.take(275).then(() => { admitted = true; });
    await jest.advanceTimersByTimeAsync(2999);
    expect(admitted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await next;
  } finally {
    jest.useRealTimers();
  }
});

it('learns within a single run, ignores partial streaks and backs off again on later limits', async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const b = new GmailReadBudget('15000', 'learn');
    expect(b.minuteTarget).toBe(6000);
    b.recordRead(true);
    b.recordRead(false);
    for (const target of [7000, 8000, 9000, 10000, 10000]) {
      const before = b.minuteTarget;
      b.recordRead(true);
      expect(b.minuteTarget).toBe(before);
      b.recordRead(true);
      expect(b.minuteTarget).toBe(target);
    }
    for (let i = 0; i < 20; i++) {
      await jest.advanceTimersByTimeAsync(2000);
      await b.take(300);
    }
    b.throttle(90000);
    b.throttle();
    expect(b.minuteTarget).toBe(5700);
    await jest.advanceTimersByTimeAsync(89999);
    await expect(b.take(5)).rejects.toMatchObject({ category: 'RATE_LIMIT' });
    await jest.advanceTimersByTimeAsync(120001);
    for (let i = 0; i < 20; i++) b.recordRead(true);
    expect(b.minuteTarget).toBe(5700);
    b.throttle();
    expect(b.minuteTarget).toBe(1800);
    expect(new GmailReadBudget('10000', 'learn').minuteTarget).toBe(6000);
    expect(new GmailReadBudget('6000').minuteTarget).toBe(6000);
  } finally {
    jest.useRealTimers();
  }
});

it('uses only available credit for larger groups and respects throttle recovery', async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const budget = new GmailReadBudget('6000');
    expect(budget.readyGroupSize).toBe(3);
    await budget.take(180);
    await jest.advanceTimersByTimeAsync(2400);
    expect(budget.readyGroupSize).toBe(4);
    await jest.advanceTimersByTimeAsync(600);
    expect(budget.readyGroupSize).toBe(5);
    budget.throttle();
    await jest.advanceTimersByTimeAsync(70000);
    expect(budget.readyGroupSize).toBe(2);
  } finally { jest.useRealTimers(); }
});

it('declines speculative reads when the rolling window is full or throttled', async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const budget = new GmailReadBudget('6000');
    expect(budget.canPrefetch).toBe(true);
    await budget.take(180);
    expect(budget.canPrefetch).toBe(false);
    for (let i = 0; i < 19; i++) {
      await jest.advanceTimersByTimeAsync(3000);
      await budget.take(300);
    }
    await jest.advanceTimersByTimeAsync(2000);
    expect(budget.canPrefetch).toBe(false);
    await jest.advanceTimersByTimeAsync(1000);
    expect(budget.canPrefetch).toBe(true);
    budget.throttle();
    expect(budget.canPrefetch).toBe(false);
  } finally { jest.useRealTimers(); }
});

it('retains the admission margin even if a full batch wakes at exactly one minute',async()=>{
  jest.useFakeTimers({now:0});
  try {
    const b=new GmailReadBudget('6000');
    b.reserveDispatchMargin();
    await b.take(180);
    for(let i=0;i<19;i++){
      await jest.advanceTimersByTimeAsync(3000);
      await b.take(300);
    }
    await jest.advanceTimersByTimeAsync(1200);
    await b.take(120);
    let ready=false;
    const next=b.take(120).then(()=>ready=true);
    await jest.advanceTimersByTimeAsync(1899);
    expect(ready).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await next;
    expect(ready).toBe(true);
  } finally {jest.useRealTimers();}
});
