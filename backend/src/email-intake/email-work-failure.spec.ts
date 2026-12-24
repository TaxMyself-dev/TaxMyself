import { emailWorkFailure, EmailWorkStageError } from './email-work-failure';
const work = {
  id: 7,
  email_run_id: 'run',
  email_work_state: 'READY',
  email_attempts: 2,
};
describe('safe original work failures', () => {
  it('preserves database causes through storage wrappers without SQL or parameters', () => {
    const cause = Object.assign(new Error('SELECT private document payload'), {
      code: 'ER_LOCK_DEADLOCK',
      sqlState: '40001',
      errno: 1213,
      sql: 'private SQL',
      parameters: ['secret'],
    });
    const error = Object.assign(
      new Error('Durable Gmail storage unavailable'),
      { cause },
    );
    const d = emailWorkFailure(work, 'queue_analysis', error);
    expect(d.causes[1]).toMatchObject({
      code: 'ER_LOCK_DEADLOCK',
      sqlState: '40001',
      errno: 1213,
    });
    expect(JSON.stringify(d)).not.toMatch(/private|secret|SELECT/);
  });
  it('uses the precise nested deletion stage rather than a generic outer stage', () => {
    const d = emailWorkFailure(
      work,
      'delete_document',
      new EmailWorkStageError(
        'check_delete_references',
        new Error('No deletion authorization'),
      ),
    );
    expect(d.stage).toBe('check_delete_references');
    expect(d.causes[0].reason).toBe('No deletion authorization');
  });
  it('records HTTP status and safe provider reason, never headers, body or raw message', () => {
    const d = emailWorkFailure(work, 'read_analysis_file', {
      name: 'GaxiosError',
      message: 'https://secret.example/?token=private',
      code: 403,
      response: {
        status: 403,
        data: {
          error: { errors: [{ reason: 'insufficientFilePermissions' }] },
          private: 'body',
        },
        headers: { authorization: 'Bearer private' },
      },
    });
    expect(d.causes[0]).toMatchObject({
      httpStatus: 403,
      providerReason: 'insufficientFilePermissions',
    });
    expect(JSON.stringify(d)).not.toMatch(/private|secret|Bearer|https/);
  });
  it('records the missing AI setting name without admitting arbitrary configuration text', () => {
    const expected = emailWorkFailure(work, 'queue_analysis', new Error('AI_CONFIG_REQUIRED: DOCUMENT_AI_OPENAI_MODEL'));
    expect(expected.causes[0].reason).toBe('AI_CONFIG_REQUIRED: DOCUMENT_AI_OPENAI_MODEL');
    const unexpected = emailWorkFailure(work, 'queue_analysis', new Error('AI_CONFIG_REQUIRED: DOCUMENT_AI_OPENAI_MODEL secret'));
    expect(JSON.stringify(unexpected)).not.toContain('secret');
  });
  it('bounds cyclic cause chains and stores only local source frames', () => {
    const e: any = new Error('private');
    e.cause = e;
    e.stack =
      'Error: private\n    at fn (C:/repo/backend/src/email-intake/example.ts:2:3)\n    at remote (https://secret.example/?token=private)';
    const d = emailWorkFailure(work, 'queue_analysis', e);
    expect(d.causes).toHaveLength(1);
    expect(d.causes[0].frames).toEqual([
      'backend/src/email-intake/example.ts:2:3)',
    ]);
    expect(JSON.stringify(d)).not.toMatch(/private|secret|C:\/repo/);
  });
});

it('retains both Drive account failures when fallback also fails', () => {
  const first = {
      name: 'GaxiosError',
      response: { status: 403 },
      message: 'private primary',
    },
    second = {
      name: 'GaxiosError',
      code: 'ETIMEDOUT',
      message: 'private fallback',
    };
  const d = emailWorkFailure(
    work,
    'move_to_inbox',
    Object.assign(new Error('wrapper'), {
      cause: Object.assign(new Error('fallback'), { errors: [first, second] }),
    }),
  );
  expect(d.causes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ httpStatus: 403 }),
      expect.objectContaining({ code: 'ETIMEDOUT' }),
    ]),
  );
  expect(JSON.stringify(d)).not.toContain('private');
});

it.each([
  'Routing duplicate is not safely completed',
  'Routing duplicate file is unavailable or changed',
  'Routing duplicate changed during verification',
])('retains the safe routing-duplicate failure reason: %s', (reason) => {
  expect(
    emailWorkFailure(work, 'complete_routing', new Error(reason)).causes[0]
      .reason,
  ).toBe(reason);
});
