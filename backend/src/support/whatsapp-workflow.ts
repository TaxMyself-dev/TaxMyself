export type WhatsappWorkflow = 'SUPPORT' | 'DOCUMENTS';
export interface WorkflowContext {
  /** Resolved by looking up the quoted outbound prompt in the shared store. */
  replyOwner?: WhatsappWorkflow;
  activeOwner?: WhatsappWorkflow;
  explicitIntent?: WhatsappWorkflow;
}
/** Unknown or conflicting intent must never fall through to accounting imports. */
export function resolveWhatsappWorkflow(context: WorkflowContext): WhatsappWorkflow | 'ASK_WORKFLOW' {
  const owners = [context.replyOwner, context.activeOwner, context.explicitIntent].filter(Boolean);
  if (!owners.length || new Set(owners).size !== 1) return 'ASK_WORKFLOW';
  return owners[0] as WhatsappWorkflow;
}
