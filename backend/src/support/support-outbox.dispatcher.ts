import { SupportCaseStore, SupportScope } from './support-case.store';
import {
  SUPPORT_ACKNOWLEDGEMENT,
  SUPPORT_CONTINUATION_QUESTION,
} from './support-flow';
export interface SupportDeliveryPort {
  /** Must enforce the customer's WhatsApp window, stable idempotency and current workflow. No bypass/template guess. */
  sendText(input: {
    scope: SupportScope;
    caseId: string;
    text: string;
    idempotencyKey: string;
    requireOpenWindow: true;
  }): Promise<{ messageId: string }>;
  handoff(input: {
    scope: SupportScope;
    caseId: string;
    idempotencyKey: string;
  }): Promise<void>;
  /** Must throw if account resolution or email delivery is not ready; never mark a no-op as completed. */
  requestVerification(input: {
    scope: SupportScope;
    caseId: string;
    idempotencyKey: string;
  }): Promise<void>;
}
export function supportEffectText(effect: string): string | null {
  switch (effect) {
    case 'ASK_CATEGORY':
      return 'שלום 👋 במה נוכל לעזור?\n1 — דיווח על תקלה\n2 — עזרה בשימוש\n3 — שאלה מקצועית';
    case 'ASK_DESCRIPTION':
      return 'אפשר לתאר את הפנייה ולצרף צילום מסך או קובץ. אם כבר כתבת את כל הפרטים, אפשר להשיב ״סיום״ — אין צורך לכתוב שוב.';
    case 'ASK_CONTINUE_OR_NEW':
      return (
        SUPPORT_CONTINUATION_QUESTION + '\n1 — המשך לפנייה הקודמת\n2 — נושא חדש'
      );
    case 'ACKNOWLEDGE':
      return SUPPORT_ACKNOWLEDGEMENT;
    default:
      return null;
  }
}
/** No scheduler or HTTP client. Explicitly disabled unless the caller opts in. */
export class SupportOutboxDispatcher {
  constructor(
    private readonly store: SupportCaseStore,
    private readonly port: SupportDeliveryPort,
    private readonly enabled = false,
  ) {}
  async runOnce(channelId: string): Promise<boolean> {
    if (!this.enabled) return false;
    const job = await this.store.claim(channelId);
    if (!job) return false;
    try {
      const context = await this.store.dispatchContext(job);
      if (!context) {
        await this.store.cancel(job);
        return true;
      }
      const input = { ...context, idempotencyKey: job.idempotency_key };
      const text = supportEffectText(job.effect);
      let messageId: string | undefined;
      if (text) {
        const result = await this.port.sendText({
          ...input,
          text,
          requireOpenWindow: true,
        });
        if (!result?.messageId)
          throw new Error('No provider message acknowledgement');
        messageId = result.messageId;
      } else if (job.effect === 'NOTIFY_AGENT') await this.port.handoff(input);
      else if (job.effect === 'REQUEST_EMAIL_VERIFICATION')
        await this.port.requestVerification(input);
      else throw new Error('Unsupported support effect');
      await this.store.delivered(job, messageId);
    } catch {
      await this.store.retry(job);
    }
    return true;
  }
}
