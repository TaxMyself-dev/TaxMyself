import { advanceSupport, INACTIVITY_MS, newSupportState, SupportState } from './support-flow';
import { resolveWhatsappWorkflow } from './whatsapp-workflow';
const message = (id: string, text = 'תקלה בדוח', attachmentIds: string[] = []) => ({ id, text, attachmentIds });
function queued(): SupportState {
  let s = advanceSupport(newSupportState(), { type: 'MESSAGE', at: 100, message: message('first') }).state;
  s = advanceSupport(s, { type: 'CATEGORY', category: 'BUG' }).state;
  return advanceSupport(s, { type: 'SUBMIT_DESCRIPTION' }).state;
}
describe('support intake decisions', () => {
  it('collects category before acknowledgement and preserves initial description', () => {
    const first = advanceSupport(newSupportState(), { type: 'MESSAGE', at: 100, message: message('first') });
    expect(first.effects).toEqual(['ASK_CATEGORY']);
    const category = advanceSupport(first.state, { type: 'CATEGORY', category: 'BUG' });
    expect(category.effects).toEqual(['ASK_DESCRIPTION']);
    expect(category.state.messages[0].text).toBe('תקלה בדוח');
    const submit = advanceSupport(category.state, { type: 'SUBMIT_DESCRIPTION' });
    expect(submit.effects).toEqual(['ACKNOWLEDGE', 'NOTIFY_AGENT']);
  });
  it('does not accept empty descriptions but accepts attachments', () => {
    const s = advanceSupport(newSupportState(), { type: 'CATEGORY', category: 'BUG' }).state;
    expect(advanceSupport(s, { type: 'SUBMIT_DESCRIPTION' }).effects).toEqual([]);
    const next = advanceSupport(s, { type: 'MESSAGE', at: 1, message: message('file', '', ['photo-id']) });
    expect(next.state.messages[0].attachmentIds).toEqual(['photo-id']);
    expect(next.state.stage).toBe('QUEUED');
    expect(() => advanceSupport(s, { type: 'MESSAGE', at: 2, message: message('empty', '   ') })).toThrow();
  });
  it('requires trusted verification completion before acknowledgement when flagged', () => {
    let s = advanceSupport(newSupportState(), { type: 'REQUIRE_VERIFICATION' }).state;
    s = advanceSupport(s, { type: 'CATEGORY', category: 'PROFESSIONAL' }).state;
    const described = advanceSupport(s, { type: 'MESSAGE', at: 1, message: message('sensitive') });
    expect(described.effects).toEqual(['REQUEST_EMAIL_VERIFICATION']);
    const otpText = advanceSupport(described.state, { type: 'MESSAGE', at: 2, message: message('code', '123456') });
    expect(otpText.state.verified).toBe(false);
    expect(advanceSupport(otpText.state, { type: 'VERIFIED' }).effects).toEqual(['ACKNOWLEDGE', 'NOTIFY_AGENT']);
  });
  it('does not repeat the acknowledgement after a later verification', () => {
    const s = advanceSupport(queued(), { type: 'REQUIRE_VERIFICATION' }).state;
    expect(advanceSupport(s, { type: 'VERIFIED' }).effects).toEqual(['NOTIFY_AGENT']);
  });
  it('keeps recent replies in the same case without another questionnaire', () => {
    const next = advanceSupport(queued(), { type: 'MESSAGE', at: 200, message: message('followup') });
    expect(next.effects).toEqual(['NOTIFY_AGENT']);
    expect(next.state.category).toBe('BUG');
  });
  it('asks once on the first inbound after 24 hours and buffers subsequent messages', () => {
    const first = advanceSupport(queued(), { type: 'MESSAGE', at: 100 + INACTIVITY_MS, message: message('late') });
    expect(first.effects).toEqual(['ASK_CONTINUE_OR_NEW']);
    const second = advanceSupport(first.state, { type: 'MESSAGE', at: 101 + INACTIVITY_MS, message: message('extra') });
    expect(second.effects).toEqual([]);
    const resumed = advanceSupport(second.state, { type: 'CONTINUE' });
    expect(resumed.state.messages.map(m => m.id)).toEqual(['first', 'late', 'extra']);
    expect(resumed.effects).toEqual(['NOTIFY_AGENT']);
  });
  it('uses outbound messages in the conversation inactivity clock', () => {
    const s = advanceSupport(queued(), { type: 'OUTBOUND_MESSAGE', at: INACTIVITY_MS }).state;
    expect(advanceSupport(s, { type: 'MESSAGE', at: INACTIVITY_MS + 200, message: message('reply') }).effects).toEqual(['NOTIFY_AGENT']);
  });
  it('asks for a closed case even before 24 hours', () => {
    const closed = advanceSupport(queued(), { type: 'CLOSE' }).state;
    expect(advanceSupport(closed, { type: 'MESSAGE', at: 200, message: message('return') }).effects).toEqual(['ASK_CONTINUE_OR_NEW']);
  });
  it('starts a fresh category with the buffered message, no old verification or old content', () => {
    const stale = advanceSupport({ ...queued(), verified: true }, { type: 'MESSAGE', at: INACTIVITY_MS + 100, message: message('new', 'שאלה חדשה', ['attachment']) }).state;
    const next = advanceSupport(stale, { type: 'NEW_TOPIC' });
    expect(next.effects).toEqual(['ASK_CATEGORY']);
    expect(next.state.messages.map(m => m.id)).toEqual(['new']);
    expect(next.state.category).toBeUndefined();
    expect(next.state.verified).toBe(false);
    expect(next.state.acknowledged).toBe(false);
    expect(stale.messages).toHaveLength(1);
  });
  it('does not repeat effects for a duplicate message or rewind the clock for delayed messages', () => {
    const s = queued();
    expect(advanceSupport(s, { type: 'MESSAGE', at: 100 + INACTIVITY_MS, message: message('first') }).effects).toEqual([]);
    const later = advanceSupport(s, { type: 'MESSAGE', at: 90, message: message('delayed') });
    expect(later.state.lastMessageAt).toBe(100);
  });
  it('ignores invalid transitions and rejects invalid event timestamps', () => {
    expect(advanceSupport(newSupportState(), { type: 'VERIFIED' }).state.verified).toBe(false);
    expect(() => advanceSupport(newSupportState(), { type: 'MESSAGE', at: NaN, message: message('bad') })).toThrow();
  });
});
describe('shared WhatsApp workflow routing policy', () => {
  it('requires a workflow choice for unclassified messages, including attachments', () => {
    expect(resolveWhatsappWorkflow({})).toBe('ASK_WORKFLOW');
  });
  it('keeps support attachments in support and business prompt replies in documents', () => {
    expect(resolveWhatsappWorkflow({ activeOwner: 'SUPPORT' })).toBe('SUPPORT');
    expect(resolveWhatsappWorkflow({ replyOwner: 'DOCUMENTS' })).toBe('DOCUMENTS');
  });
  it('does not guess ownership when reply context and current workflow disagree', () => {
    expect(resolveWhatsappWorkflow({ replyOwner: 'DOCUMENTS', activeOwner: 'SUPPORT' })).toBe('ASK_WORKFLOW');
    expect(resolveWhatsappWorkflow({ explicitIntent: 'SUPPORT', activeOwner: 'DOCUMENTS' })).toBe('ASK_WORKFLOW');
  });
});
