import {
  advanceSupport,
  SupportEvent,
  SupportState,
  SupportTransition,
} from './support-flow';
export type SupportInput = Extract<SupportEvent, { type: 'MESSAGE' }>;
export class SupportVerificationRequired extends Error {
  constructor(readonly caseId: string) {
    super('Use scoped OTP verification for this message');
  }
}
/** Interpret controls only in the stage that asked for them. Never infer VERIFIED. */
export function interpretSupportInput(
  state: SupportState,
  input: SupportInput,
): { event: SupportEvent; transition: SupportTransition } {
  if (
    !Number.isFinite(input.at) ||
    input.at < 0 ||
    !input.message.id ||
    (!input.message.text.trim() && !input.message.attachmentIds.length)
  )
    throw new Error('Invalid support input');
  const text = input.message.text.trim();
  const noAttachments = !input.message.attachmentIds.length;
  let event: SupportEvent = input;
  if (noAttachments && state.stage === 'CATEGORY') {
    const choices = {
      '1': 'BUG',
      תקלה: 'BUG',
      '2': 'USAGE',
      'עזרה בשימוש': 'USAGE',
      '3': 'PROFESSIONAL',
      'שאלה מקצועית': 'PROFESSIONAL',
    } as const;
    if (Object.prototype.hasOwnProperty.call(choices, text))
      event = { type: 'CATEGORY', category: choices[text] };
  } else if (noAttachments && state.stage === 'CONTINUE_OR_NEW') {
    if (['1', 'המשך', 'המשך לפנייה הקודמת'].includes(text))
      event = { type: 'CONTINUE' };
    if (['2', 'נושא חדש', 'פנייה חדשה'].includes(text))
      event = { type: 'NEW_TOPIC' };
  } else if (
    noAttachments &&
    ['QUEUED', 'CLOSED'].includes(state.stage) &&
    text === 'פנייה חדשה'
  ) {
    event = { type: 'NEW_TOPIC' };
  } else if (
    noAttachments &&
    state.stage === 'DESCRIPTION' &&
    state.messages.length &&
    ['סיום', 'זה הכול'].includes(text)
  ) {
    event = { type: 'SUBMIT_DESCRIPTION' };
  }
  const transition = advanceSupport(state, event);
  transition.state = {
    ...transition.state,
    lastMessageAt: Math.max(transition.state.lastMessageAt ?? 0, input.at),
  };
  if (state.stage === 'CATEGORY' && event.type === 'MESSAGE')
    transition.effects = ['ASK_CATEGORY'];
  return { event, transition };
}
