import { SupportCaseStore, SupportScope } from './support-case.store';
import { SupportInput, SupportVerificationRequired } from './support-input';
import { resolveWhatsappWorkflow, WorkflowContext } from './whatsapp-workflow';
/** Called only AFTER the shared ingress verifies authenticity and resolves contact scope. */
export class SupportConversationAdapter {
  constructor(private readonly store: SupportCaseStore) {}
  async accept(
    scope: SupportScope,
    eventKey: string,
    input: SupportInput,
    routing: WorkflowContext,
  ) {
    const route = resolveWhatsappWorkflow(routing);
    if (route !== 'SUPPORT') return { route, handled: false } as const;
    try {
      const result = await this.store.receive(scope, eventKey, input);
      return { route, handled: true, status: 'ACCEPTED', ...result } as const;
    } catch (error) {
      if (error instanceof SupportVerificationRequired) {
        // Caller uses the original event key directly in OTP.verify; no premature event consume.
        return {
          route,
          handled: false,
          status: 'NEEDS_VERIFICATION',
          caseId: error.caseId,
        } as const;
      }
      throw error;
    }
  }
}
