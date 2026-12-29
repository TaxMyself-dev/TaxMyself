import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export function localResearchEnabled() {
  return process.env.NODE_ENV === 'development' && process.env.DB_DATABASE === 'keepintax-dev' && !process.env.K_SERVICE;
}

export const logRoot = () => join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'state'), 'Keepintax', 'logs');
let cached: { path: string; key: Buffer } | undefined;

// A single machine-local key links later feedback across restarts without writing account IDs.
// No directory or key is touched outside local development.
export function researchKey() {
  if (!localResearchEnabled()) throw Error('RESEARCH_DISABLED');
  const directory = join(logRoot(), 'classification-private-dev');
  const path = join(directory, '.link-key');
  if (cached?.path === path) return cached.key;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dir = lstatSync(directory);
  if (!dir.isDirectory() || (process.platform !== 'win32' && (dir.mode & 0o077))) throw Error('INSECURE_DIRECTORY');
  try { writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
  catch (err) { if (err.code !== 'EEXIST') throw err; }
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size !== 32 || (process.platform !== 'win32' && (stat.mode & 0o077))) throw Error('INSECURE_KEY');
  const key = readFileSync(path);
  cached = { path, key };
  return key;
}

// Free text (including questions, merchant names and answers) is not reliably
// de-identifiable by regexp. Keep equality, safe structure and fixed vocabulary only.
const vocabulary = new Set(('business private mixed clarify annual clarification model rule system policy recurring manual ' +
  'selected unavailable classified waiting unclassified rejected deferred pending failed technical question approved ' +
  'created applied resolved completed retry USER SYSTEM ONE_TIME RULE low medium high home unknown ' +
  'missing_decision missing_information invalid_output unresolved_answer category_unavailable debit_conflict ' +
  'purpose_or_catalog stale_checks write_error accepted model_error existing_rule imported_rule backfill duplicate ' +
  'explicit background preview automation confirmed restored changed matched direct user').split(' '));
const numeric = /^(?:id|categoryIds|transactionId|leader|leaderId|followers|ruleId|subCategoryId|categoryId|index|group|status|attempts|attempt|elapsedMs|durationMs|confidence|score|input_tokens|output_tokens|total_tokens|cached_tokens|reasoning_tokens|maxOutputTokens|rows|count|backfillCount|rowIds|transactionIds|transactions|ordinal|version|errno|providerHttpStatus|taxPercent|vatPercent|reductionPercent)$/;
const knownFields = new Set(('input operation requestId auditRunId continuationRun assessment purchaseKnown purposeEvidence permanentRuleSupported uncertainties invalidEvidence parentId profile categories history categoryIds promptVersion model schema instructions name type required properties items enum format strict ' +
  'sources text sourceId quote evidence answer answerContext missingInformation missingProfile activityMap catalog amount currency note ' +
  'reason question modelReason modelQuestion purpose label decision classification subCategory category subCategoryName source action ' +
  'rule rules ruleCount ruleMatched matched accountPurpose merchant transaction date externalId externalTransactionId row requests request result ' +
  'entry decision status outputs output raw validated kind code message providerOutcome usage input_tokens_details output_tokens_details ' +
  'attemptId effort previous final proposed context checks outcome origin modelCalled invalidModelOutput needsClarification deferred ' +
  'profileVersion catalogSnapshot catalogContainsId banking modules sourceMatches rulesMatch itemPending hasBill outgoing locked categorized onboardingDate experimentDate snapshotMatches classificationStarted scheduleMatches consentEnabled consentMatches classified businessMatches fingerprintMatches cacheMatches profileMatches catalogMatches ' +
  'isPrivate isRecognized isEquipment privateOverride confirmed isRejected reportScope classificationType classificationSource ' +
  'reasonCode allowed values current available sent mappingStatus description enabled fields allowPrivateOverride annualRouting ' +
  'rows data snapshotId sourceType sourceRecordId entries choices options facts confidence wasClassified modelPurpose').split(' '));
const blocked = /password|secret|credential|cookie|authorization|access.?token|refresh.?token|bearer|api.?key|headers|iban|account.?number|card.?number|bank.?number|routing.?number|paymentIdentifier|phone|e.?mail|identityNumber|^stack$|^sql$|^reasoning$|^chainOfThought$/i;

export function project(owner: string, business: string, payload: Record<string, unknown>) {
  const key = researchKey();
  const tag = (...values: string[]) => createHmac('sha256', key).update(JSON.stringify(values)).digest('hex').slice(0, 32);
  const ownerKey = tag('owner', owner);
  const businessKey = tag('business', owner, business);
  let budget = 16000, truncated = false;
  const visit = (value: any, field: string, depth: number): any => {
    if (--budget < 0 || depth > 18) { truncated = true; return null; }
    if (value == null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && numeric.test(field) && Math.abs(value) < 1e12) return value;
    if (Array.isArray(value)) {
      if (value.length > 600) truncated = true;
      return value.slice(0,600).map(x => visit(x, field, depth + 1));
    }
    if (typeof value === 'object' && !(value instanceof Date)) {
      const result = Object.create(null);
      for (const [k,v] of Object.entries(value)) {
        if (budget <= 0) { truncated = true; break; }
        if (!/^[a-zA-Z][a-zA-Z0-9_]{0,60}$/.test(k) || blocked.test(k)) continue;
        const name = knownFields.has(k) || numeric.test(k) ? k : 'field_' + tag('field', owner, business, k);
        result[name] = visit(v, k, depth + 1);
      }
      return result;
    }
    const text = String(value);
    if (field === 'externalId' || field === 'externalTransactionId') return tag('tx', owner, text);
    if (vocabulary.has(text)) return text;
    if (field === 'sourceId' || field === 'id') {
      const kind = /^(profile|transaction|answer|merchant|history|group)(:|$)/.exec(text)?.[1];
      if (kind) return { kind, masked: tag('value', owner, business, text) };
    }
    if (field === 'model' && /^(gpt-|o[1-9])[-a-z0-9.]{1,40}$/.test(text)) return text;
    if (field === 'operation' && /^(purpose_|activity_map|transaction_)[a-z_]{0,70}$/.test(text)) return text;
    if (field === 'code' && /^[A-Z][A-Z_]{2,70}$/.test(text)) return text;
    if (['attemptId', 'auditRunId', 'continuationRun'].includes(field) && /^[0-9a-f-]{36}$/.test(text)) return text;
    if (field === 'promptVersion' && /^[0-9a-f]{64}$/.test(text)) return text;
    return { masked: tag('value', owner, business, text), length: text.length };
  };
  const data = visit(payload, '', 0);
  return { data, ownerKey, businessKey, truncated };
}
