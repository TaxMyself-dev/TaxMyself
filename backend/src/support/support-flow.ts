export type SupportCategory = 'BUG' | 'USAGE' | 'PROFESSIONAL';
export type SupportStage = 'CATEGORY' | 'DESCRIPTION' | 'VERIFY' | 'QUEUED' | 'CLOSED' | 'CONTINUE_OR_NEW';
export interface SupportMessage {
  id: string;
  text: string;
  attachmentIds: string[];
}
export interface SupportState {
  stage: SupportStage;
  category?: SupportCategory;
  messages: SupportMessage[];
  pending: SupportMessage[];
  lastMessageAt?: number;
  verificationRequired: boolean;
  verified: boolean;
  acknowledged: boolean;
}
export type SupportEvent =
  | { type: 'MESSAGE'; at: number; message: SupportMessage }
  | { type: 'CATEGORY'; category: SupportCategory }
  | { type: 'CONTINUE' }
  | { type: 'NEW_TOPIC' }
  | { type: 'REQUIRE_VERIFICATION' }
  | { type: 'VERIFIED' }
  | { type: 'CLOSE' }
  | { type: 'SUBMIT_DESCRIPTION' }
  | { type: 'OUTBOUND_MESSAGE'; at: number };
export type SupportEffect = 'ASK_CATEGORY' | 'ASK_DESCRIPTION' | 'ASK_CONTINUE_OR_NEW'
  | 'REQUEST_EMAIL_VERIFICATION' | 'ACKNOWLEDGE' | 'NOTIFY_AGENT';
export interface SupportTransition { state: SupportState; effects: SupportEffect[]; }
export const INACTIVITY_MS = 24 * 60 * 60 * 1000;
export const SUPPORT_ACKNOWLEDGEMENT = 'פנייתך התקבלה והועברה לטיפול. נחזור אליך בתוך יום עסקים אחד.';
export const SUPPORT_CONTINUATION_QUESTION = 'האם ההודעה קשורה לפנייה הקודמת, או שתרצה לפתוח פנייה בנושא חדש?';
export function newSupportState(): SupportState {
  return { stage: 'CATEGORY', messages: [], pending: [], verificationRequired: false, verified: false, acknowledged: false };
}
function enqueue(state: SupportState): SupportTransition {
  if (state.verificationRequired && !state.verified) {
    return { state: { ...state, stage: 'VERIFY' }, effects: ['REQUEST_EMAIL_VERIFICATION'] };
  }
  return { state: { ...state, stage: 'QUEUED', acknowledged: true }, effects: state.acknowledged ? ['NOTIFY_AGENT'] : ['ACKNOWLEDGE', 'NOTIFY_AGENT'] };
}
/** Pure decision layer. Persistence, event deduplication and delivery are adapter responsibilities. */
export function advanceSupport(state: SupportState, event: SupportEvent): SupportTransition {
  if (event.type === 'MESSAGE') {
    if (!Number.isFinite(event.at) || event.at < 0 || !event.message.id || (!event.message.text.trim() && !event.message.attachmentIds.length)) throw new Error('Invalid support message');
    if (state.messages.some(m => m.id === event.message.id) || state.pending.some(m => m.id === event.message.id)) {
      return { state, effects: [] };
    }
    // Do not rewind the idle clock when an older event arrives late.
    const lastMessageAt = Math.max(state.lastMessageAt ?? event.at, event.at);
    const message = { ...event.message, attachmentIds: [...event.message.attachmentIds] };
    if (state.stage === 'CONTINUE_OR_NEW') {
      return { state: { ...state, pending: [...state.pending, message], lastMessageAt }, effects: [] };
    }
    if (state.stage === 'CLOSED' ||
      (state.stage === 'QUEUED' && state.lastMessageAt !== undefined && event.at - state.lastMessageAt >= INACTIVITY_MS)) {
      return { state: { ...state, stage: 'CONTINUE_OR_NEW', pending: [message], lastMessageAt }, effects: ['ASK_CONTINUE_OR_NEW'] };
    }
    // OTP input must be consumed by the verifier and never retained in case history.
    if (state.stage === 'VERIFY') return { state: { ...state, lastMessageAt }, effects: [] };
    const next = { ...state, messages: [...state.messages, message], lastMessageAt };
    if (state.stage === 'CATEGORY') return { state: next, effects: state.messages.length ? [] : ['ASK_CATEGORY'] };
    if (state.stage === 'DESCRIPTION') return enqueue(next);
    if (state.stage === 'QUEUED') return { state: next, effects: ['NOTIFY_AGENT'] };
    return { state: next, effects: [] };
  }
  if (event.type === 'OUTBOUND_MESSAGE') {
    if (!Number.isFinite(event.at) || event.at < 0) throw new Error('Invalid timestamp');
    return { state: { ...state, lastMessageAt: Math.max(state.lastMessageAt ?? event.at, event.at) }, effects: [] };
  }
  if (event.type === 'SUBMIT_DESCRIPTION' && state.stage === 'DESCRIPTION' && state.messages.length) return enqueue(state);
  if (event.type === 'CATEGORY' && state.stage === 'CATEGORY') {
    if (!['BUG', 'USAGE', 'PROFESSIONAL'].includes(event.category)) throw new Error('Invalid category');
    const next = { ...state, category: event.category };
    return { state: { ...next, stage: 'DESCRIPTION' }, effects: ['ASK_DESCRIPTION'] };
  }
  if (event.type === 'CONTINUE' && state.stage === 'CONTINUE_OR_NEW') {
    const next = { ...state, messages: [...state.messages, ...state.pending], pending: [] };
    // Verification may have been required before the previous case was closed.
    if (next.verificationRequired && !next.verified) {
      return { state: { ...next, stage: 'VERIFY' }, effects: ['REQUEST_EMAIL_VERIFICATION'] };
    }
    return { state: { ...next, stage: 'QUEUED' }, effects: ['NOTIFY_AGENT'] };
  }
  if (event.type === 'NEW_TOPIC' && (state.stage === 'QUEUED' || state.stage === 'CLOSED' || state.stage === 'CONTINUE_OR_NEW')) {
    // The adapter must archive the previous ticket before committing this transition.
    return { state: { ...newSupportState(), messages: state.pending, lastMessageAt: state.lastMessageAt }, effects: ['ASK_CATEGORY'] };
  }
  if (event.type === 'REQUIRE_VERIFICATION' && state.stage !== 'CLOSED' && state.stage !== 'CONTINUE_OR_NEW') {
    const next = { ...state, verificationRequired: true, verified: false };
    if (state.stage === 'QUEUED' || state.stage === 'VERIFY') {
      return { state: { ...next, stage: 'VERIFY' }, effects: ['REQUEST_EMAIL_VERIFICATION'] };
    }
    return { state: next, effects: [] };
  }
  if (event.type === 'VERIFIED' && state.stage === 'VERIFY') return enqueue({ ...state, verified: true });
  if (event.type === 'CLOSE' && (state.stage === 'QUEUED' || state.stage === 'VERIFY')) {
    return { state: { ...state, stage: 'CLOSED' }, effects: [] };
  }
  return { state, effects: [] };
}
