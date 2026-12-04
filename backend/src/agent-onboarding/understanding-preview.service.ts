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
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OnboardingService } from './onboarding.service';
import { AgentDomainService } from '../agent-harness/agent-domain.service';
import { AgentHarnessUser } from '../agent-harness/agent-harness.service';
import { assertSelf } from '../auto-classification/auto-classification.policy';
import { setupMissing, setupValues, validateSetup } from './setup.domain';
import {
  BusinessUnderstandingModel,
  UnderstandingInput,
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
  continuation?: string;
  reply?: string;
}
interface Continuation {
  owner: string;
  business: string;
  version: PreviewRequest['version'];
  input: UnderstandingInput;
  question: string;
  expires: number;
}
@Injectable()
export class UnderstandingPreviewService {
  private readonly secret = randomBytes(32);
  private readonly active = new Set<string>();
  constructor(
    private readonly profiles: OnboardingService,
    private readonly domain: AgentDomainService,
    @Optional() private readonly costs?: AiCostsService,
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
    return (
      text +
      '.' +
      createHmac('sha256', this.secret).update(text).digest('base64url')
    );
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
        return {
          ownerUid: scope.owner,
          businessNumber: scope.business,
          snapshotVersion: understandingHash(body.version),
        };
      };
      const binding = await current();
      let input: UnderstandingInput;
      if (body.continuation) {
        if (
          body.answers !== undefined ||
          typeof body.reply !== 'string' ||
          !body.reply.trim() ||
          body.reply.length > 1500
        )
          throw new BadRequestException('נדרשת תשובת הבהרה של עד 1500 תווים.');
        const prior = this.decode(body.continuation);
        if (
          prior.owner !== scope.owner ||
          prior.business !== scope.business ||
          prior.version.person !== body.version.person ||
          prior.version.business !== body.version.business ||
          prior.input.clarificationBudgetRemaining < 1
        )
          throw new BadRequestException('הבדיקה אינה שייכת לפרופיל הנוכחי.');
        const count = prior.input.askedQuestions.length + 1;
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
          askedQuestions: [...prior.input.askedQuestions, prior.question],
          clarificationBudgetRemaining:
            prior.input.clarificationBudgetRemaining - 1,
        };
      } else {
        if (body.reply !== undefined)
          throw new BadRequestException('יש להתחיל בדיקה לפני תשובת המשך.');
        const answers = validateSetup(body.answers);
        if (setupMissing(answers).length)
          throw new BadRequestException(
            'יש להשלים את השאלות הקבועות לפני בדיקת התיאור.',
          );
        input = {
          sources: Object.entries(setupValues(answers))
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
        if (answers.businessStory)
          input.sources.push({
            id: 'narrative',
            kind: 'narrative',
            text: answers.businessStory,
          });
      }
      const result = this.costs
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
      return {
        output: result.output,
        supportedFacts: understandingSupportedFacts(result.output),
        continuation:
          result.output.question && input.clarificationBudgetRemaining > 0
            ? this.sign({
                owner: scope.owner,
                business: scope.business,
                version: body.version,
                input,
                question: result.output.question.text,
                expires: Date.now() + 15 * 60 * 1000,
              })
            : null,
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
}
