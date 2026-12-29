import { businessNotes, noteChanges, validateBusinessNotes } from './business-notes';
import { verifiedDemoOwner } from '../demo-data/onboarding/access';
import {
  SetupAnswers,
  setupAdditionalValues,
  setupAdditionalMissing,
  setupAdditionalFromFacts,
  setupFromFields,
  setupFacts,
} from './setup.domain';
import { correctedSetupAnswers } from './understanding-corrections';
import { DataSource } from 'typeorm';
import { AiCostsService } from '../ai-costs/ai-costs.service';
import { openAiUnits } from '../ai-costs/ai-costs.units';
import { getAgentModelId } from '../agent-harness/agent-model.config';
import {
  Injectable,
  Optional,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OnboardingService } from './onboarding.service';
import { AgentDomainService } from '../agent-harness/agent-domain.service';
import { AgentHarnessUser } from '../agent-harness/agent-harness.service';
import { assertSelf } from '../auto-classification/auto-classification.policy';
import {
  APPROVED_BUSINESS_PREFIX,
  approvedBusinessFact,
  setupMissing,
  setupValues,
  validateSetup,
} from './setup.domain';
import {
  BusinessUnderstandingModel,
  UnderstandingInput,
  UnderstandingOutput,
  UnderstandingBinding,
  understandingHash,
  understandingSupportedFacts,
  validateUnderstandingInput,
} from './business-understanding';
const Ajv = require('ajv');
export interface PreviewRequest {
  businessNumber: string;
  version: { person: number; business: number };
  answers?: unknown;
  businessNotes?: unknown;
  continuation?: string;
  reply?: string;
}
interface Continuation {
  settings?: { answers: SetupAnswers; notes: string[] };
  output?: UnderstandingOutput;
  operationId?: string;
  demoGeneration?: number;
  owner: string;
  business: string;
  version: PreviewRequest['version'];
  input: UnderstandingInput;
  question: string;
  expires: number;
}
// Only user-supplied sources belong in memory. The model may legitimately
// omit personal details from its business summary. Keep the latest reply first.
function draftNotes(input: UnderstandingInput) {
  const notes = input.sources
    .filter(s => s.kind === 'narrative' && s.id.startsWith('business-note-'))
    .map(s => s.text);
  for (const source of input.sources) {
    if (source.kind === 'clarification' && !notes.includes(source.text))
      notes.unshift(source.text);
  }
  return validateBusinessNotes(notes);
}

function additionalNotes(notes: string[], saved: string[]) {
  const remaining = [...saved];
  return notes.filter(note => {
    const i = remaining.indexOf(note);
    if (i < 0) return true;
    remaining.splice(i, 1);
    return false;
  });
}

@Injectable()
export class UnderstandingPreviewService {
  private readonly secret = randomBytes(32);
  private readonly active = new Set<string>();
  constructor(
    private readonly profiles: OnboardingService,
    private readonly domain: AgentDomainService,
    @Optional() private readonly costs?: AiCostsService,
    @Optional() private readonly db?: DataSource,
  ) {}
  protected analyzer(
    reportUsage?: (data: {
      usage: unknown;
      requestId?: string;
      model: string;
    }) => Promise<void>,
  ) {
    const root = join(__dirname, '../assets/business-understanding');
    const instructions = readFileSync(join(root, 'skill.he.md'), 'utf8'),
      schema = JSON.parse(
        readFileSync(join(root, 'output.schema.json'), 'utf8'),
      );
    return new BusinessUnderstandingModel(
      {
        instructions,
        schema,
        validateShape: new Ajv({ allErrors: true, strict: false }).compile(
          schema,
        ),
      },
      { reportUsage },
    );
  }
  private sign(data: Continuation) {
    const text = Buffer.from(JSON.stringify(data)).toString('base64url');
    const token = text + '.' +
      createHmac('sha256', this.secret).update(text).digest('base64url');
    if (token.length > 64000)
      throw new BadRequestException('המידע ארוך מדי. יש לקצר את פרטי העסק ולנסות שוב.');
    return token;
  }
  private decode(raw: string): Continuation {
    try {
      if (typeof raw !== 'string' || raw.length > 64000) throw Error();
      const parts = raw.split('.');
      if (parts.length !== 2) throw Error();
      const expected = createHmac('sha256', this.secret)
          .update(parts[0])
          .digest(),
        actual = Buffer.from(parts[1], 'base64url');
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      )
        throw Error();
      const data = JSON.parse(
        Buffer.from(parts[0], 'base64url').toString('utf8'),
      );
      if (
        !Number.isSafeInteger(data.expires) ||
        data.expires < Date.now() ||
        typeof data.question !== 'string'
      )
        throw Error();
      validateUnderstandingInput(data.input);
      return data;
    } catch {
      throw new BadRequestException(
        'הבדיקה הקודמת אינה זמינה. יש להתחיל בדיקה מחדש.',
      );
    }
  }
  async preview(user: AgentHarnessUser, body: PreviewRequest) {
    assertSelf(user);
    if (
      !body ||
      Object.keys(body).some(
        (k) =>
          ![
            'businessNumber',
            'version',
            'answers',
            'businessNotes',
            'continuation',
            'reply',
          ].includes(k),
      ) ||
      typeof body.businessNumber !== 'string' ||
      body.businessNumber.length > 32 ||
      !body.version ||
      !Number.isSafeInteger(body.version.person) ||
      !Number.isSafeInteger(body.version.business)
    )
      throw new BadRequestException('בקשת בדיקה לא תקינה');
    if (this.active.has(user.firebaseId))
      throw new ConflictException('בדיקת הפרופיל כבר מתבצעת.');
    this.active.add(user.firebaseId);
    try {
      const scope = await this.profiles.scope(user, body.businessNumber);
      let latest: Awaited<ReturnType<OnboardingService['readMemory']>>;
      const current = async (): Promise<UnderstandingBinding> => {
        await this.domain.assertAiAccess(user);
        const now = await this.profiles.scope(user, scope.business),
          snapshot = await this.profiles.readMemory(user, scope.business);
        if (
          now.owner !== scope.owner ||
          now.business !== scope.business ||
          snapshot.version.person !== body.version.person ||
          snapshot.version.business !== body.version.business
        )
          throw new ConflictException(
            'הפרופיל השתנה. יש לרענן ולהתחיל בדיקה מחדש.',
          );
        latest = snapshot;
        return {
          ownerUid: scope.owner,
          businessNumber: scope.business,
          snapshotVersion: understandingHash(body.version),
        };
      };
      const binding = await current();
      const demo = await verifiedDemoOwner(this.db, scope.owner, scope.business);
      let input: UnderstandingInput;
      let settings: Continuation['settings'];
      if (body.continuation) {
        if (
          body.answers !== undefined ||
          body.businessNotes !== undefined ||
          typeof body.reply !== 'string' ||
          !body.reply.trim() ||
          body.reply.length > 1500
        )
          throw new BadRequestException('נדרשת תשובת הבהרה של עד 1500 תווים.');
        const prior = this.decode(body.continuation);
        if (
          prior.demoGeneration !== demo?.generation ||
          prior.owner !== scope.owner ||
          prior.business !== scope.business ||
          prior.version.person !== body.version.person ||
          prior.version.business !== body.version.business
        )
          throw new BadRequestException('הבדיקה אינה שייכת לפרופיל הנוכחי.');
        settings = prior.settings;
        const count =
          prior.input.sources.filter((s) => s.kind === 'clarification').length +
          1;
        const restart =
          prior.input.clarificationBudgetRemaining < 1 ||
          prior.output?.status === 'ready';
        input = {
          ...prior.input,
          sources: [
            ...prior.input.sources,
            {
              id: 'clarification-' + count,
              kind: 'clarification',
              text: body.reply.trim(),
            },
          ],
          askedQuestions: restart
            ? [prior.question]
            : [...prior.input.askedQuestions, prior.question],
          clarificationBudgetRemaining: restart
            ? 1
            : prior.input.clarificationBudgetRemaining - 1,
        };
      } else {
        if (body.reply !== undefined)
          throw new BadRequestException('יש להתחיל בדיקה לפני תשובת המשך.');
        const answers = validateSetup(body.answers);
        if (
          setupMissing(answers).length ||
          setupAdditionalMissing(answers).length
        )
          throw new BadRequestException(
            'יש להשלים את השאלות הקבועות לפני בדיקת התיאור.',
          );
        input = {
          sources: Object.entries({
            ...setupValues(answers),
            ...setupAdditionalValues(answers),
          })
            .filter(([, value]) => !!value)
            .map(([id, text]) => ({
              id,
              kind: 'fixed_answer' as const,
              text: text!,
            })),
          askedQuestions: [],
          clarificationBudgetRemaining: 2,
          userDeferred: false,
        };
        if (body.businessNotes !== undefined) {
          settings = { answers, notes: validateBusinessNotes(body.businessNotes) };
        }
        if (answers.businessStory)
          input.sources.push({
            id: 'narrative',
            kind: 'narrative',
            text: answers.businessStory,
          });
        const notes = settings?.notes ?? businessNotes(latest!.facts ?? []);
        notes.forEach((text, index) => input.sources.push({
          id: 'business-note-' + index, kind: 'narrative', text,
        }));
      }
      const pendingNotes = additionalNotes(
        draftNotes(input),
        businessNotes(latest!.facts ?? []),
      );
      const result = demo ? { output: demoUnderstanding(input) } : this.costs
        ? await this.costs.measure(
            {
              owner: scope.owner,
              actor: user.actorFirebaseId,
              business: scope.business,
            },
            {
              feature: 'business_understanding',
              service: 'language_model',
              operation: 'preview',
              provider: 'openai',
              model: getAgentModelId(),
            },
            (report) =>
              this.analyzer(async (data) =>
                report({
                  units: openAiUnits(data.usage, false, data.model),
                  requestId: data.requestId,
                }),
              ).analyze(input, binding, current),
          )
        : await this.analyzer().analyze(input, binding, current);
      await current();
      const corrections = result.output.answerCorrections;
      const correctedAnswers = result.output.status === 'ready' && corrections?.length
        ? correctedSetupAnswers(settings?.answers ?? {
            ...setupFromFields(latest!.fields),
            ...setupAdditionalFromFacts(latest!.facts),
          }, corrections, input)
        : undefined;
      return {
        correctedAnswers,
        pendingNotes,
        output: result.output,
        supportedFacts: understandingSupportedFacts(result.output),
        continuation: this.sign({
          owner: scope.owner,
          business: scope.business,
          version: body.version,
          input,
          settings,
          output: result.output,
          operationId: randomUUID(),
          demoGeneration: demo?.generation,
          question: result.output.question?.text || 'מה נתקן בתיאור העסק?',
          expires: Date.now() + 15 * 60 * 1000,
        }),
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error?.getStatus?.() === 403
      )
        throw error;
      throw new ServiceUnavailableException(
        'לא הצלחנו לבדוק את התיאור כעת. הפרטים נשארו בטופס ואפשר לנסות שוב.',
      );
    } finally {
      this.active.delete(user.firebaseId);
    }
  }
  async accept(
    user: AgentHarnessUser,
    body: { businessNumber: string; continuation: string },
  ) {
    assertSelf(user);
    if (
      !body ||
      Object.keys(body).sort().join(',') !== 'businessNumber,continuation'
    )
      throw new BadRequestException();
    const prior = this.decode(body.continuation),
      scope = await this.profiles.scope(user, body.businessNumber);
    await this.domain.assertAiAccess(user);
    const demo = await verifiedDemoOwner(this.db, scope.owner, scope.business);
    if (
      prior.demoGeneration !== demo?.generation ||
      prior.owner !== scope.owner ||
      prior.business !== scope.business ||
      !prior.operationId ||
      prior.output?.status !== 'ready' ||
      prior.output.question ||
      prior.output.issues.length ||
      prior.output.facts.some((f) => f.state === 'disputed')
    )
      throw new BadRequestException('יש להשלים את בירור העסק לפני אישור');
    const snapshot = await this.profiles.readMemory(user, scope.business);
    if (snapshot.facts.some((f) => f.operation_id === prior.operationId)) {
      await this.requeue(scope.owner, scope.business, prior.operationId);
      return { accepted: true };
    }
    if (
      snapshot.version.person !== prior.version.person ||
      snapshot.version.business !== prior.version.business
    )
      throw new ConflictException('הפרופיל השתנה. יש לבדוק מחדש.');
    const text = [
      prior.output.summary.replace(/\s+/g, ' ').trim(),
      ...prior.output.facts
        .filter((f) => f.state === 'supported')
        .map((f) => f.value),
    ].join('\n');
    if (text.length > 2000)
      throw new BadRequestException('יש למקד את תיאור העסק לפני שמירה');
    const old = approvedBusinessFact(snapshot.facts),
      statement = APPROVED_BUSINESS_PREFIX + text;
    const corrections = prior.output.answerCorrections || [];
    const corrected = corrections.length
      ? correctedSetupAnswers(
          prior.settings?.answers ?? {
            ...setupFromFields(snapshot.fields),
            ...setupAdditionalFromFacts(snapshot.facts),
          },
          corrections,
          prior.input,
        )
      : null;
    const settings = prior.settings;
    // A settings preview is read-only. Only its signed answers and notes can
    // be committed alongside the revised summary. Onboarding has already
    // saved the form, so there only explicit clarification patches apply.
    const answers = settings
      ? { ...(corrected ?? settings.answers), businessStory: settings.answers.businessStory }
      : corrected;
    const answerFacts = answers
      ? setupFacts(answers, snapshot.fields, snapshot.facts).flatMap(
          (fact) => {
            const related = corrections.filter(
              (c) =>
                fact.field === c.field ||
                (fact.field === 'vehicle' && c.field === 'vehicleUse') ||
                (fact.field === 'materials' && c.field === 'materialDetails') ||
                (fact.field === null &&
                  fact.statement.startsWith(
                    'שאלת היכרות נוספת: ' + c.field + ': ',
                  )),
            );
            return related.length
              ? [
                  {
                    ...fact,
                    evidence: related.flatMap((c) =>
                      c.evidence.map((e) => e.quote),
                    ),
                  },
                ]
              : settings ? [fact] : [];
          },
        )
      : [];
    if (settings || prior.input.sources.some(s => s.kind === 'clarification')) {
      answerFacts.push(...noteChanges(draftNotes(prior.input), snapshot.facts));
    }
    const message = [
      statement,
      ...answerFacts.map((f) => f.statement),
      ...corrections.flatMap((c) => c.evidence.map((e) => e.quote)),
    ].join('\n');
    await this.profiles.prepareChanges(
      user,
      {
        businessNumber: scope.business,
        version: prior.version,
        operationId: prior.operationId,
        message,
        extraction: {
          intent: 'share',
          clarification: null,
          facts: [
            ...answerFacts,
            {
              field: null,
              scope: 'business',
              statement,
              value: text,
              state: 'known',
              replaces: old?.id ?? null,
              change: old ? 'correction' : 'add',
              effectiveDate: null,
              precision: 'unknown',
              evidence: statement,
            },
          ],
        },
      },
      snapshot,
    );
    await this.profiles.commit(user, scope.business, prior.operationId, true);
    await this.requeue(scope.owner, scope.business, prior.operationId);
    return { accepted: true };
  }
  private async requeue(owner: string, business: string, operation: string) {
    if (!this.db) return;
    await this.db.query(
      "UPDATE agent_auto_items i JOIN agent_onboarding_profiles p ON p.owner_uid=i.owner_uid AND p.scope_key=i.business_number JOIN agent_onboarding_facts f ON f.profile_id=p.id AND f.status='active' JOIN agent_onboarding_changes ch ON ch.id=f.change_id AND ch.proposal_id=? SET i.state='pending',i.retry_at=NULL,i.question=NULL,i.read_at=NULL,i.updated_at=NOW(3) WHERE i.owner_uid=? AND i.business_number=? AND i.state IN ('waiting','failed') " +
        "AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.clarificationKind')),'') <> 'manual' " +
        "AND i.updated_at<f.recorded_at AND NOT EXISTS(SELECT 1 FROM slim_transactions s WHERE s.userId=i.owner_uid AND s.externalTransactionId=i.external_id AND s.classificationType IS NOT NULL)",
      [operation, owner, business],
    );
  }
}

// Submitted text is already validated by the same structured setup form.
// Never expose future transactions or the scenario answer key in the summary.
function demoUnderstanding(input: UnderstandingInput): UnderstandingOutput {
  validateUnderstandingInput(input);
  const dimensions: Record<string, string> = {
    activity: 'activity', workplace: 'workplace', vehicle: 'resources', materials: 'resources',
    employees: 'people', subcontractors: 'people', paidPremises: 'workplace',
    businessTravelAbroad: 'work_mode', imports: 'resources',
  };
  const facts: UnderstandingOutput['facts'] = [];
  for (const { id, text, kind } of input.sources) {
    if (kind !== 'fixed_answer' || !dimensions[id]) continue;
    let value = text;
    if (id === 'subcontractors' && text.endsWith('? כן')) value = 'עבודה עם פרילנסרים או ספקי משנה';
    if (id === 'subcontractors' && text.endsWith('? לא')) value = 'ללא פרילנסרים או ספקי משנה';
    if (id === 'paidPremises' && text.endsWith('? כן')) value = 'מקום עבודה בתשלום';
    if (id === 'paidPremises' && text.endsWith('? לא')) value = 'ללא מקום עבודה נוסף בתשלום';
    facts.push({
      id, dimension: dimensions[id], value: value.slice(0, 1000), origin: 'explicit', state: 'supported',
      evidence: [{ sourceId: id, quote: text }],
    });
  }
  const story = input.sources.find(source => source.id === 'narrative')?.text;
  const activity = facts.find(f => f.id === 'activity')?.value;
  const workplace = facts.find(f => f.id === 'workplace')?.value;
  const description = story || [
    'תחום הפעילות של העסק הוא ' + activity + '.',
    workplace && !workplace.startsWith('אחר') ? 'העבודה מתבצעת ' + workplace + '.' : '',
    facts.some(f => f.id === 'subcontractors' && f.value.startsWith('עבודה עם'))
      ? 'חלק מהעבודה נעשה בשיתוף עם ספקים חיצוניים.' : '',
  ].filter(Boolean).join(' ');
  // Keep the signed description and its supporting facts within the approval limit.
  const summary = description.slice(0, 900);
  let remaining = 2000 - summary.length;
  const supported = facts.filter(f => {
    if (f.value.length + 1 > remaining) return false;
    remaining -= f.value.length + 1;
    return true;
  });
  return {
    status: 'ready', facts: supported, question: null, issues: [], unknowns: [], summary,
  };
}
