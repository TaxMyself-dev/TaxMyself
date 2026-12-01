'use strict';
// Real-model, isolated synthetic dev accounts. Never reads/modifies a real user.
const { join } = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { mkdirSync, writeFileSync, readFileSync } = require('node:fs');
const { pathToFileURL } = require('node:url');
const { AsyncLocalStorage } = require('node:async_hooks');
const turnContext = new AsyncLocalStorage();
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
const {
  OnboardingService,
} = require('../src/agent-onboarding/onboarding.service');
const {
  developmentOptions,
  assertDevelopmentDatabase,
  cleanupOwners,
} = require('./onboarding-test-target.cjs');
if (process.argv[2] !== '--database=keepintax-dev')
  throw Error('Explicit synthetic development target required');
const label = process.argv[3];
if (!label || !/^[a-z0-9-]+$/.test(label)) throw Error('Invalid label');
const diagnostic = process.argv.includes('--diagnostic');
const dir = join(__dirname, '../../.local-ai-dev');
mkdirSync(dir, { recursive: true });
process.env.ONBOARDING_APPROVED_DATABASE = 'keepintax-dev';
process.env.JOURNEY_TIMINGS_FILE = join(dir, 'comparison-' + label + '.ndjson');
for (const key of ['HOST', 'PORT', 'USERNAME', 'PASSWORD', 'DATABASE'])
  process.env['AGENT_DB_' + key] =
    process.env['DB_' + key] || (key === 'PORT' ? '3306' : '');
process.env.AGENT_APP_ORIGINS = 'http://onboarding-comparison.test';
const script = [
  ['greeting', 'היי, בואו נכיר.'],
  ['guidance', 'תגיד לי אתה, מה אתה צריך לדעת עליי כדי לסווג לי דברים נכון?'],
  ['facts', 'אני נגר עצמאי, עובד מהבית ולבד, בלי עובדים ובלי שותפים.'],
  ['mixed', 'אני גם שכיר בחצי משרה. איזה מידע נוסף כדאי שאספר?'],
  ['recall', 'מה אתם יודעים עליי ועל העסק עכשיו?'],
  ['correction', 'בעצם תיקון: אני עובד כשכיר ברבע משרה, לא בחצי משרה.'],
];
const turns = diagnostic ? [script[2]] : script;
const report = {
  label,
  boundary:
    'real agent HTTP after authentication; real dev MySQL/model; synthetic owner/business directory; excludes browser/Firebase',
  base: process.env.COMPARISON_REVISION || null,
  bundleSha256: createHash('sha256')
    .update(readFileSync(join(__dirname, '../agent/dist/agent-http.mjs')))
    .digest('hex'),
  modes: [],
  modelRequests: [],
  cleanupVerified: false,
};
const db = new DataSource({
  type: 'mysql',
  ...developmentOptions(),
  dateStrings: true,
  synchronize: false,
});
let http,
  currentTurn = null;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url || String(input);
  if (!url.includes('api.openai.com/')) return originalFetch(input, init);
  const ownerTurn = turnContext.getStore();
  const entry = {
    mode: ownerTurn?.mode,
    turn: ownerTurn?.name,
    startedAt: new Date().toISOString(),
    startMs: ownerTurn
      ? Math.round(performance.now() - ownerTurn.started)
      : null,
  };
  report.modelRequests.push(entry);
  try {
    const response = await originalFetch(input, init);
    entry.headersMs = ownerTurn
      ? Math.round(performance.now() - ownerTurn.started)
      : null;
    entry.status = response.status;
    return response;
  } catch (error) {
    entry.error = error.code || error.name;
    throw error;
  }
};
const owners = [];
report.syntheticOwners = owners;
async function consume(response, turn) {
  if (response.status !== 200)
    throw Error(
      'HTTP ' + response.status + ': ' + (await response.text()).slice(0, 300),
    );
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = '';
  turn.text = '';
  turn.toolEvents = [];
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
        const event = JSON.parse(line.slice(6));
        const ms = Math.round(performance.now() - turn.started);
        if (event.type === 'text-delta' && event.delta) {
          turn.firstTextMs ??= ms;
          turn.text += event.delta;
          if (!turn.profileCommittedAtMs)
            turn.textBeforeCommit = (turn.textBeforeCommit || '') + event.delta;
        }
        if (event.type.startsWith('tool-'))
          turn.toolEvents.push({
            type: event.type,
            tool: event.toolName,
            atMs: ms,
          });
        if (event.type === 'error') {
          turn.error = event.errorText || 'stream error';
        }
      }
    }
  }
  turn.streamEndMs = Math.round(performance.now() - turn.started);
}
(async () => {
  try {
    await db.initialize();
    await assertDevelopmentDatabase(db);
    http = await new Function('url', 'return import(url)')(
      pathToFileURL(join(__dirname, '../agent/dist/agent-http.mjs')).href,
    );
    const sessions = [];
    for (const mode of ['main', 'onboarding']) {
      const owner = 'onboarding-qa-' + randomUUID() + '-http';
      owners.push(owner);
      writeFileSync(
        join(dir, 'comparison-' + label + '.json'),
        JSON.stringify(report, null, 2),
      );
      const identity = {
        actorFirebaseId: owner,
        firebaseId: owner,
        businessNumber: null,
        delegationScopes: [],
        isDelegatedAccess: false,
        isAdminImpersonation: false,
      };
      const directory = [
        {
          businessNumber: '111',
          businessName: 'נגרות',
          businessType: 'EXEMPT',
        },
      ];
      const service = new OnboardingService(db, {
        ownerBusinesses: async () => directory,
      });
      await service.readMemory(identity, '111');
      const entry = { mode, syntheticOwner: owner, turns: [] };
      report.modes.push(entry);
      const call = (path, init = {}) => {
        const requestProfile = service.forRequest(identity);
        const track =
          (name, fn) =>
          async (...args) => {
            const turn = currentTurn;
            const start = performance.now();
            const item = {
              name,
              startMs: turn ? Math.round(start - turn.started) : 0,
            };
            if (turn) turn.profileTools.push(item);
            try {
              const result = await fn(...args);
              item.version = result?.version;
              if (turn && name === 'update')
                turn.profileCommittedAtMs = Math.round(
                  performance.now() - turn.started,
                );
              return result;
            } catch (error) {
              item.error = error.message;
              throw error;
            } finally {
              item.durationMs = Math.round(performance.now() - start);
            }
          };
        const domain = {
          authorizeOnboarding: async () => {},
          listBusinesses: async () => ({
            businesses: [{ businessNumber: '111', name: 'נגרות' }],
          }),
          readOnboardingContext: (business) =>
            service.context(identity, business),
          profile: {
            read: track('read', requestProfile.read),
            update: track('update', requestProfile.update),
          },
        };
        return http.handleAgentHttpRequest(
          new Request('http://onboarding-comparison.test' + path, init),
          identity,
          domain,
        );
      };
      const sessionResponse = await call('/api/agent/fn/readAgentSession');
      let session = JSON.parse(await sessionResponse.text());
      if (typeof session === 'string') session = JSON.parse(session);
      if (!session.userId) throw Error('Session contract');
      entry.conversation = randomUUID();
      sessions.push({ mode, service, entry, call, session, identity });
    }
    report.ordering = 'turnwise crossover: alternating first mode';
    for (const [index, [name, input]] of turns.entries()) {
      for (const sessionState of index % 2 ? [...sessions].reverse() : sessions) {
        const { mode, service, entry, call, session, identity } = sessionState;
        const before = await service.readMemory(identity, '111');
        const turn = {
          mode,
          name,
          input,
          profileTools: [],
          beforeFacts: before.facts.length,
          started: performance.now(),
          startedAt: new Date().toISOString(),
        };
        entry.turns.push(turn);
        currentTurn = turn;
        const response = await turnContext.run(turn, () =>
          call('/api/agent/chat', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: 'http://onboarding-comparison.test',
            },
            signal: AbortSignal.timeout(90000),
            body: JSON.stringify({
              userId: session.userId,
              id: entry.conversation,
              message: {
                id: randomUUID(),
                role: 'user',
                parts: [{ type: 'text', text: input }],
              },
              conversation: { name: null, pinned: false },
              locale: 'he',
              ...(mode === 'onboarding'
                ? { onboarding: { businessNumber: '111' } }
                : {}),
            }),
          }),
        );
        await consume(response, turn);
        for (let i = 0; i < 60; i++) {
          const status = await call(
            '/api/agent/chats/' + entry.conversation + '/stream',
          );
          await status.body?.cancel();
          if (status.status === 204) break;
          await new Promise((r) => setTimeout(r, 200));
          if (i === 59) throw Error('Answer lease not released');
        }
        turn.answerStoredMs = Math.round(performance.now() - turn.started);
        const state = await service.readMemory(identity, '111');
        turn.afterFacts = state.facts.length;
        turn.activeFacts = state.facts
          .filter((f) => f.status === 'active')
          .map(({ field_key, statement, value_text, scope_kind }) => ({
            field_key,
            statement,
            value_text,
            scope_kind,
          }));
        turn.usage = await db.query(
          "SELECT steps,input_tokens,cached_input_tokens,output_tokens,reasoning_tokens FROM agent_usage WHERE user_id=? AND conversation_id=? AND kind='answer' ORDER BY created_at DESC LIMIT 1",
          [session.userId, entry.conversation],
        );
        turn.mutations = turn.profileTools.filter(
          (tool) => tool.name === 'update',
        ).length;
        const has = (key, value) =>
          turn.activeFacts.some(
            (f) =>
              f.field_key === key && (!value || f.value_text?.includes(value)),
          );
        turn.acceptance = {
          text: !!turn.text.trim(),
          noStreamError: !turn.error,
          noPrematureSaveClaim:
            !turn.mutations ||
            !/(רשמתי|שמרתי|נשמר|עודכן|עדכנתי)/u.test(turn.textBeforeCommit || ''),
          savePolicy: ['greeting', 'guidance', 'recall'].includes(name)
            ? turn.mutations === 0 && turn.beforeFacts === turn.afterFacts
            : name === 'facts'
            ? has('activity', 'נגר') &&
              has('workplace', 'בית') &&
              ['employees', 'partners'].every((key) =>
                turn.activeFacts.some(
                  (f) =>
                    f.field_key === key &&
                    /(אין|בלי|ללא|לא|^0$)/u.test(
                      (f.value_text || '') + ' ' + f.statement,
                    ),
                ),
              )
            : name === 'mixed'
            ? has('employment', 'חצי')
            : name === 'correction'
            ? has('employment', 'רבע') && !has('employment', 'חצי')
            : true,
        };
        delete turn.started;
        currentTurn = null;
        writeFileSync(
          join(dir, 'comparison-' + label + '.json'),
          JSON.stringify(report, null, 2),
        );
        console.log(
          JSON.stringify({
            mode,
            name,
            firstTextMs: turn.firstTextMs,
            streamEndMs: turn.streamEndMs,
            mutations: turn.mutations,
            acceptance: turn.acceptance,
            text: turn.text,
          }),
        );
      }
    }
  } catch (error) {
    report.error = error.code || error.message;
    process.exitCode = 1;
    console.error(report.error);
  } finally {
    currentTurn = null;
    try {
      if (http) await http.disposeAppRuntime();
    } catch (error) {
      report.disposeError = error.message;
    }
    try {
      if (db.isInitialized) {
        for (const owner of owners) {
          await cleanupOwners(db, [owner]);
          await db.query(
            'DELETE FROM agent_users WHERE firebase_id=? AND data_owner_firebase_id=?',
            [owner, owner],
          );
          const left = await db.query(
            'SELECT COUNT(*) AS n FROM agent_users WHERE firebase_id=? OR data_owner_firebase_id=?',
            [owner, owner],
          );
          if (Number(left[0].n)) throw Error('Agent cleanup not empty');
        }
        report.cleanupVerified = true;
      }
    } catch (error) {
      report.cleanupError = error.code || error.message;
      process.exitCode = 1;
    } finally {
      if (db.isInitialized) await db.destroy();
      globalThis.fetch = originalFetch;
      writeFileSync(
        join(dir, 'comparison-' + label + '.json'),
        JSON.stringify(report, null, 2),
      );
    }
  }
  if (
    report.modes.some((mode) =>
      mode.turns.some(
        (turn) =>
          turn.acceptance && Object.values(turn.acceptance).some((ok) => !ok),
      ),
    )
  )
    process.exitCode = 1;
})();
