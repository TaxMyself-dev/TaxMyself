'use strict';
const { join } = require('node:path');
require('dotenv').config({ path: join(__dirname, '../.env'), quiet: true });
require('ts-node').register({
  transpileOnly: true,
  project: join(__dirname, '../tsconfig.json'),
});
require('tsconfig-paths').register({
  baseUrl: join(__dirname, '..'),
  paths: { 'src/*': ['src/*'] },
});
const { DataSource } = require('typeorm');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { writeFileSync, mkdirSync } = require('node:fs');
const {
  OnboardingService,
} = require('../src/agent-onboarding/onboarding.service');
const {
  developmentOptions,
  assertDevelopmentDatabase,
  cleanupOwners,
} = require('./onboarding-test-target.cjs');
if (process.argv[2] !== '--database=keepintax-dev')
  throw Error('Explicit dev target required');
const label = process.argv[3] || 'baseline';
const prepOnly = process.argv.includes('--prep-only');
const quickAnswer = process.argv.includes('--quick-answer');
process.env.JOURNEY_TIMINGS_FILE = join(
  __dirname,
  '../../.local-ai-dev',
  `onboarding-prep-${label}.ndjson`,
);
mkdirSync(join(__dirname, '../../.local-ai-dev'), { recursive: true });
if (prepOnly) delete process.env.OPENAI_API_KEY;
if (!/^[a-z0-9-]+$/.test(label)) throw Error('Invalid label');
process.env.ONBOARDING_APPROVED_DATABASE = 'keepintax-dev';
for (const key of ['HOST', 'PORT', 'USERNAME', 'PASSWORD', 'DATABASE'])
  process.env['AGENT_DB_' + key] =
    process.env['DB_' + key] || (key === 'PORT' ? '3306' : '');
process.env.AGENT_APP_ORIGINS = 'http://onboarding-latency.test';
const owner = `onboarding-qa-${randomUUID()}-http`;
const user = {
  actorFirebaseId: owner,
  firebaseId: owner,
  businessNumber: null,
  delegationScopes: [],
  isDelegatedAccess: false,
  isAdminImpersonation: false,
};
const db = new DataSource({
  type: 'mysql',
  ...developmentOptions(),
  synchronize: false,
  dateStrings: true,
});
const report = {
  label,
  boundary:
    'agent HTTP after Firebase authentication; real model/dev MySQL; synthetic authorization',
  tools: [],
  model: [],
  sql: [],
};
let active = false,
  origin = 0,
  http;
const stamp = () => Math.round(performance.now() - origin);
report.gatewaySql = [];
const mysql = require('../agent/node_modules/mysql2/promise');
const originalPool = mysql.createPool;
mysql.createPool = (...args) => {
  const pool = originalPool(...args);
  const acquire = pool.getConnection.bind(pool);
  const observed = new WeakSet();
  report.gatewayConnections = [];
  report.gatewayStatements = [];
  pool.getConnection = async () => {
    const startMs = stamp();
    const connection = await acquire();
    if (active)
      report.gatewayConnections.push({
        startMs,
        acquiredMs: stamp() - startMs,
        connection: connection.threadId,
      });
    if (!observed.has(connection)) {
      observed.add(connection);
      const query = connection.query.bind(connection);
      connection.query = async (...queryArgs) => {
        const began = stamp();
        try {
          return await query(...queryArgs);
        } finally {
          if (active) {
            const sql = typeof queryArgs[0] === "string" ? queryArgs[0] : queryArgs[0].sql;
            report.gatewayStatements.push({
              startMs: began,
              ms: stamp() - began,
              connection: connection.threadId,
              kind: sql.trim().split(/\s/)[0],
              table: /(?:FROM|INTO|UPDATE)\s+`?([a-z_]+)/i.exec(sql)?.[1],
            });
          }
        }
      };
    }
    return connection;
  };
  pool.query = async (...sqlArgs) => {
    const startMs = stamp();
    try {
      const acquired = await pool.getConnection();
      const acquiredMs = stamp() - startMs;
      try {
        const result = await acquired.query(...sqlArgs);
        if (active) report.gatewayAcquire ??= [];
        if (active)
          report.gatewayAcquire.push({
            acquiredMs,
            sqlMs: stamp() - startMs - acquiredMs,
          });
        return result;
      } finally {
        acquired.release();
      }
    } finally {
      if (active) {
        const sql =
          typeof sqlArgs[0] === 'string' ? sqlArgs[0] : sqlArgs[0].sql;
        const table = /(?:FROM|INTO|UPDATE)\s+`?([a-z_]+)/i.exec(sql)?.[1];
        report.gatewaySql.push({
          kind: sql.trim().split(/\s/)[0],
          table,
          startMs,
          ms: stamp() - startMs,
        });
      }
    }
  };
  return pool;
};
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url || String(input);
  if (!active || !url.includes('api.openai.com/'))
    return originalFetch(input, init);
  const item = { startMs: stamp() };
  report.model.push(item);
  const response = await originalFetch(input, init);
  item.headersMs = stamp();
  item.status = response.status;
  return new Response(
    response.body.pipeThrough(
      new TransformStream({
        transform(chunk, c) {
          c.enqueue(chunk);
        },
        flush() {
          item.endMs = stamp();
        },
      }),
    ),
    { status: response.status, headers: response.headers },
  );
};
const timed =
  (name, fn) =>
  async (...args) => {
    const item = {
      name,
      startMs: stamp(),
      version: args[0]?.version,
      fields: args[0]?.extraction?.facts?.map((f) => f.field),
      facts: args[0]?.extraction?.facts,
    };
    if (active) report.tools.push(item);
    try {
      return await fn(...args);
    } catch (error) {
      item.error = error.message;
      throw error;
    } finally {
      item.endMs = stamp();
    }
  };
(async () => {
  try {
    await db.initialize();
    await assertDevelopmentDatabase(db);
    const makeRunner = db.createQueryRunner.bind(db);
    db.createQueryRunner = (...args) => {
      const runner = makeRunner(...args),
        query = runner.query.bind(runner);
      runner.query = async (...q) => {
        const start = performance.now();
        try {
          return await query(...q);
        } finally {
          if (active)
            report.sql.push({
              kind: String(q[0]).trim().split(/\s/)[0],
              ms: Math.round(performance.now() - start),
            });
        }
      };
      return runner;
    };
    const service = new OnboardingService(db, {
      ownerBusinesses: async () => [
        { businessNumber: '111', businessName: 'עסק בדיקת ביצועים' },
      ],
    });
    let initial = await service.read(user, '111');
    if (quickAnswer) {
      const proposal = await service.prepareChanges(user, {
        businessNumber: '111',
        version: initial.version,
        message: 'אני נגר עצמאי',
        operationId: randomUUID(),
        extraction: {
          facts: [
            {
              field: 'activity',
              scope: 'business',
              statement: 'אני נגר עצמאי',
              value: 'נגרות',
              state: 'known',
              change: 'add',
              replaces: null,
              effectiveDate: null,
              precision: 'unknown',
              evidence: 'אני נגר עצמאי',
            },
          ],
          clarification: null,
        },
      });
      initial = await service.commit(user, '111', proposal.id);
    }
    http = await new Function('url', 'return import(url)')(
      pathToFileURL(join(__dirname, '../agent/dist/agent-http.mjs')).href,
    );
    const requestProfile = service.forRequest(user);
    const profile = {
      read: timed('profile.read', (b) => requestProfile.read(b)),
      update: timed('profile.update', (input) => requestProfile.update(input)),
      answerChoice: timed('profile.answerChoice', (input) =>
        requestProfile.answerChoice(input),
      ),
    };
    const domain = {
      authorizeOnboarding: async () => {},
      listBusinesses: async () => ({
        businesses: [{ businessNumber: '111', name: 'עסק בדיקת ביצועים' }],
      }),
      profile,
      readOnboardingContext: timed('profile.context', (b) =>
        service.context(user, b),
      ),
    };
    const call = (path, init = {}) =>
      http.handleAgentHttpRequest(
        new Request('http://onboarding-latency.test' + path, init),
        user,
        domain,
      );
    const session = await call('/api/agent/fn/readAgentSession');
    let value = JSON.parse(await session.text());
    if (typeof value === 'string') value = JSON.parse(value);
    if (!value.userId) throw Error('Session contract mismatch');
    const conversation = randomUUID();
    origin = performance.now();
    active = true;
    const response = await call('/api/agent/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://onboarding-latency.test',
      },
      body: JSON.stringify({
        userId: value.userId,
        id: conversation,
        message: {
          id: randomUUID(),
          role: 'user',
          parts: [
            {
              type: 'text',
              text: quickAnswer
                ? 'מצב העסק: פעיל'
                : 'אני נגר עצמאי. העסק שלי כבר פעיל ואני עובד מהבית.',
            },
          ],
        },
        conversation: { name: null, pinned: false },
        onboarding: { businessNumber: '111' },
        ...(quickAnswer && {
          onboardingAnswer: {
            field: 'business_stage',
            choice: 'פעיל',
            version: initial.version,
          },
        }),
        locale: 'he',
      }),
    });
    report.responseHeadersMs = stamp();
    report.status = response.status;
    report.events = [];
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    let buffer = '',
      text = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
          let event;
          try {
            event = JSON.parse(line.slice(6));
          } catch {
            continue;
          }
          if (event.type === 'text-delta') {
            report.firstTextMs ??= stamp();
            text += event.delta || event.textDelta || '';
          }
          if (
            [
              'tool-input-start',
              'tool-output-available',
              'error',
              'finish-step',
              'finish',
            ].includes(event.type)
          )
            report.events.push({
              type: event.type,
              tool: event.toolName,
              atMs: stamp(),
              error: event.errorText,
            });
        }
      }
    }
    report.streamEndMs = stamp();
    active = false;
    for (let i = 0; i < 60; i++) {
      const follow = await call(`/api/agent/chats/${conversation}/stream`);
      await follow.text();
      if (follow.status === 204) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    report.persistedMs = stamp();
    const state = await service.read(user, '111');
    report.savedFacts = state.facts
      .filter((f) => f.status === 'active')
      .map((f) => f.field_key);
    report.answerChars = text.length;
    report.quickAnswer = quickAnswer;
    if (
      quickAnswer &&
      !prepOnly &&
      (report.model.length !== 1 ||
        report.events.some((e) => e.type === 'tool-input-start'))
    )
      throw Error('Quick-answer model-step acceptance failed');
    report.sqlCount = report.sql.length;
    report.sqlMs = report.sql.reduce((sum, q) => sum + q.ms, 0);
    if (response.status !== 200) throw Error('Diagnostic preparation failed');
    if (
      !prepOnly &&
      (report.events.some((e) => e.type === 'error') ||
        !text.length ||
        !report.savedFacts.includes('business_stage'))
    )
      throw Error('Diagnostic acceptance failed');
  } finally {
    active = false;
    if (http) await http.disposeAppRuntime();
    if (db.isInitialized) {
      await cleanupOwners(db, [owner]);
      await db.query(
        'DELETE FROM agent_users WHERE firebase_id=? AND data_owner_firebase_id=?',
        [owner, owner],
      );
      const remaining = await db.query(
        'SELECT COUNT(*) AS n FROM agent_users WHERE firebase_id=? OR data_owner_firebase_id=?',
        [owner, owner],
      );
      report.cleanupVerified = Number(remaining[0].n) === 0;
      await db.destroy();
    }
    const dir = join(__dirname, '../../.local-ai-dev');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `onboarding-latency-${label}.json`),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report));
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
