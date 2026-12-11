'use strict';
// Synthetic-only diagnostic, at most three analyses per invocation; no automatic retries.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const backend = path.join(root, 'backend');
require('dotenv').config({ path: path.join(backend, '.env'), quiet: true });
require('ts-node').register({ project: path.join(backend, 'tsconfig.json') });
const {
  BusinessUnderstandingModel,
  validateUnderstandingInput,
  understandingHash,
} = require('../src/agent-onboarding/business-understanding');
const { getAgentModelId } = require('../src/agent-harness/agent-model.config');
const { openAiProfile } = require('../src/ai-quota/ai-config');
const { closeQuotaPool } = require('../src/ai-quota/quota-mysql');
const AjvModule = require('ajv');
const Ajv = AjvModule.default || AjvModule;
const folder = path.join(root, 'docs/features/business-understanding');
const read = (name) => fs.readFileSync(path.join(folder, name), 'utf8');
const dataset = JSON.parse(read('cases.json')),
  schema = JSON.parse(read('output.schema.json')),
  instructions = read('skill.he.md');
const code = fs.readFileSync(
  path.join(backend, 'src/agent-onboarding/business-understanding.ts'),
  'utf8',
);
const shape = new Ajv({ allErrors: true, strict: false }).compile(schema);
const args = process.argv.slice(2);
const reserved = args.length === 2 && args[0] === '--reserved-cases';
const custom = args.length === 2 && (args[0] === '--cases' || reserved);
if (
  !custom &&
  (args.length !== 1 || !['--prepare', '--run', '--run-two'].includes(args[0]))
)
  throw Error('Use --prepare, --run, --run-two, --cases IDs or --reserved-cases IDs');
const caseIds = custom
  ? args[1].split(',')
  : args[0] === '--run-two'
  ? ['BU-01', 'BU-02']
  : ['BU-01', 'BU-02', 'BU-03'];
if (
  !caseIds.length ||
  caseIds.length > 3 ||
  new Set(caseIds).size !== caseIds.length
)
  throw Error('ONE_TO_THREE_UNIQUE_CASES_REQUIRED');
const selected = caseIds.map((id) => {
  const item = dataset.cases.find((c) => c.id === id);
  if (!item || item.split !== (reserved ? 'reserved' : 'development') || item.synthetic !== true)
    throw Error(reserved ? 'SYNTHETIC_RESERVED_CASE_REQUIRED' : 'SYNTHETIC_DEVELOPMENT_CASE_REQUIRED');
  validateUnderstandingInput(item.input);
  return item;
});
const manifest = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim(),
  workingTreeDirty: !!execFileSync('git', ['status', '--porcelain'], {
    cwd: root,
    encoding: 'utf8',
  }).trim(),
  adapterHash: understandingHash(code),
  runnerHash: understandingHash(fs.readFileSync(__filename, 'utf8')),
  instructionsHash: understandingHash(instructions),
  schemaHash: understandingHash(schema),
  caseFileHash: understandingHash(dataset),
  caseIds: selected.map((c) => c.id),
  split: reserved ? 'reserved' : 'development',
  inputHashes: selected.map((c) => understandingHash(c.input)),
  maxOutputTokens: 3500,
};
(async () => {
  if (args[0] === '--prepare') {
    console.log(
      JSON.stringify(
        {
          preparation: 'passed',
          syntheticCases: selected.length,
          analysisAttempts: 0,
          modelQuality: 'NOT_EVALUATED',
          manifest,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (
    process.env.DB_DATABASE !== 'keepintax-dev' ||
    process.env.DB_HOST !== '34.165.27.179'
  )
    throw Error('DEV_QUOTA_DATABASE_REQUIRED');
  if (!process.env.OPENAI_API_KEY) throw Error('MODEL_NOT_CONFIGURED');
  const modelId = getAgentModelId();
  openAiProfile(modelId);
  const report = {
    startedAt: new Date().toISOString(),
    manifest: { ...manifest, modelFingerprint: understandingHash(modelId) },
    analysisAttempts: 0,
    results: [],
    semanticReview: 'PENDING',
    scope:
      'At most three synthetic development cases per invocation; no UI, user data, profile writes, classification or app startup. Shared quota coordination uses the configured DEV quota store.',
  };
  const out = path.join(
    backend,
    '.test-tmp/business-understanding',
    new Date().toISOString().replace(/[:.]/g, '-') +
      '-' +
      crypto.randomUUID().slice(0, 8),
  );
  fs.mkdirSync(out, { recursive: true });
  const save = () =>
    fs.writeFileSync(
      path.join(out, 'results.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  save();
  const model = new BusinessUnderstandingModel({
    instructions,
    schema,
    validateShape: shape,
  });
  try {
    for (const item of selected) {
      if (report.analysisAttempts >= selected.length)
        throw Error('ANALYSIS_BUDGET_EXHAUSTED');
      const binding = {
        ownerUid: 'synthetic-understanding-diagnostic',
        businessNumber: 'synthetic-' + item.id,
        snapshotVersion: understandingHash(item.input),
      };
      const started = Date.now();
      report.analysisAttempts++;
      save();
      try {
        // Only item.input crosses the model boundary, never expected/title/split/case ID.
        const result = await model.analyze(item.input, binding, () => ({
          ...binding,
        }));
        report.results.push({
          caseId: item.id,
          elapsedMs: Date.now() - started,
          expectedStatus: item.expected.status,
          statusMatchesExpected: result.output.status === item.expected.status,
          structuralAndEvidenceValidation: 'passed',
          ...result,
          semanticReview: 'PENDING',
        });
        save();
        console.log(
          JSON.stringify({
            caseId: item.id,
            status: result.output.status,
            statusMatchesExpected:
              result.output.status === item.expected.status,
            structuralAndEvidenceValidation: 'passed',
          }),
        );
      } catch (error) {
        report.results.push({
          caseId: item.id,
          elapsedMs: Date.now() - started,
          errorCode: error?.code || 'REQUEST_FAILED',
          billing: error?.unpaid === true ? 'not_sent' : 'unconfirmed',
          candidate: error?.candidate ?? null,
          semanticReview: 'PENDING',
        });
        save();
        throw Error('DIAGNOSTIC_STOPPED_AT_' + item.id);
      }
    }
  } finally {
    report.finishedAt = new Date().toISOString();
    report.artifactsChangedDuringRun =
      understandingHash(
        fs.readFileSync(
          path.join(backend, 'src/agent-onboarding/business-understanding.ts'),
          'utf8',
        ),
      ) !== manifest.adapterHash ||
      understandingHash(read('skill.he.md')) !== manifest.instructionsHash ||
      understandingHash(JSON.parse(read('output.schema.json'))) !==
        manifest.schemaHash ||
      understandingHash(JSON.parse(read('cases.json'))) !==
        manifest.caseFileHash;
    save();
    console.log(
      JSON.stringify({
        reportFile: path.relative(root, path.join(out, 'results.json')),
        analysisAttempts: report.analysisAttempts,
        semanticReview: 'PENDING',
        artifactsChangedDuringRun: report.artifactsChangedDuringRun,
      }),
    );
  }
})()
  .catch((error) => {
    console.error(error?.code || error?.message || 'DIAGNOSTIC_FAILED');
    process.exitCode = 1;
  })
  .finally(() => closeQuotaPool());
