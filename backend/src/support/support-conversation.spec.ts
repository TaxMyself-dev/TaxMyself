import { newSupportState } from './support-flow';
import { interpretSupportInput } from './support-input';
import { SupportConversationAdapter } from './support-conversation.adapter';
import { SupportOutboxDispatcher } from './support-outbox.dispatcher';
const input = (text: string) => ({
  type: 'MESSAGE' as const,
  at: 123,
  message: { id: 'incoming', text, attachmentIds: [] },
});
describe('support input interpretation', () => {
  it('interprets a number as a category only when the category was requested', () => {
    expect(interpretSupportInput(newSupportState(), input('1')).event).toEqual({
      type: 'CATEGORY',
      category: 'BUG',
    });
    const s = { ...newSupportState(), stage: 'QUEUED' as const };
    expect(interpretSupportInput(s, input('1')).event.type).toBe('MESSAGE');
  });
  it('preserves the first description and updates time on a category choice', () => {
    const s = { ...newSupportState(), messages: [input('תיאור קיים').message] };
    const r = interpretSupportInput(s, input('3'));
    expect(r.transition.state.messages[0].text).toBe('תיאור קיים');
    expect(r.transition.state.lastMessageAt).toBe(123);
    expect(r.transition.effects).toEqual(['ASK_DESCRIPTION']);
  });
  it('confirms existing description without storing the control response', () => {
    const s = {
      ...newSupportState(),
      stage: 'DESCRIPTION' as const,
      category: 'BUG' as const,
      messages: [input('תיאור').message],
    };
    const r = interpretSupportInput(s, input('סיום'));
    expect(r.event.type).toBe('SUBMIT_DESCRIPTION');
    expect(r.transition.effects).toEqual(['ACKNOWLEDGE', 'NOTIFY_AGENT']);
    expect(r.transition.state.messages).toHaveLength(1);
  });
  it('uses continuation choices only after asking and preserves buffered content', () => {
    const s = {
      ...newSupportState(),
      stage: 'CONTINUE_OR_NEW' as const,
      pending: [input('נושא אחר').message],
    };
    const r = interpretSupportInput(s, input('2'));
    expect(r.event.type).toBe('NEW_TOPIC');
    expect(r.transition.state.messages[0].text).toBe('נושא אחר');
    expect(interpretSupportInput(s, input('1')).event.type).toBe('CONTINUE');
  });
  it('does not parse captions on attachments as menu answers', () => {
    const i = input('1');
    i.message.attachmentIds = ['image'] as any;
    expect(interpretSupportInput(newSupportState(), i).event.type).toBe(
      'MESSAGE',
    );
  });
});
describe('shared ingress boundary', () => {
  it('never consumes a document or conflicting workflow in the support store', async () => {
    const store = { receive: jest.fn() } as any;
    const adapter = new SupportConversationAdapter(store);
    expect(
      await adapter.accept(
        { channelId: 'c', contactId: 'p' },
        'e',
        input('hi'),
        { replyOwner: 'DOCUMENTS' },
      ),
    ).toEqual({ route: 'DOCUMENTS', handled: false });
    expect(
      await adapter.accept(
        { channelId: 'c', contactId: 'p' },
        'e',
        input('hi'),
        { activeOwner: 'SUPPORT', replyOwner: 'DOCUMENTS' },
      ),
    ).toEqual({ route: 'ASK_WORKFLOW', handled: false });
    expect(store.receive).not.toHaveBeenCalled();
  });
});
describe('outbox dispatch safety', () => {
  const scope = { channelId: 'c', contactId: 'p' };
  function setup() {
    const job = {
      id: 'job',
      case_id: 'case',
      effect: 'ACKNOWLEDGE',
      idempotency_key: 'stable-key',
      lease_token: 'lease',
    };
    const store = {
      claim: jest.fn().mockResolvedValue(job),
      dispatchContext: jest.fn().mockResolvedValue({ scope, caseId: 'case' }),
      cancel: jest.fn(),
      delivered: jest.fn(),
      retry: jest.fn(),
    } as any;
    const port = {
      sendText: jest.fn().mockResolvedValue({ messageId: 'provider' }),
      handoff: jest.fn(),
      requestVerification: jest.fn(),
    };
    return { job, store, port };
  }
  it('does nothing while disabled', async () => {
    const { store, port } = setup();
    expect(await new SupportOutboxDispatcher(store, port).runOnce('c')).toBe(
      false,
    );
    expect(store.claim).not.toHaveBeenCalled();
    expect(port.sendText).not.toHaveBeenCalled();
  });
  it('passes a stable idempotency key and mandatory WhatsApp-window enforcement to the shared sender', async () => {
    const { store, port, job } = setup();
    await new SupportOutboxDispatcher(store, port, true).runOnce('c');
    expect(port.sendText).toHaveBeenCalledWith(
      expect.objectContaining({
        scope,
        idempotencyKey: 'stable-key',
        requireOpenWindow: true,
      }),
    );
    expect(store.delivered).toHaveBeenCalledWith(job, 'provider');
  });
  it('does not send for an expired lease or archived case', async () => {
    const { store, port, job } = setup();
    store.dispatchContext.mockResolvedValue(null);
    await new SupportOutboxDispatcher(store, port, true).runOnce('c');
    expect(store.cancel).toHaveBeenCalledWith(job);
    expect(port.sendText).not.toHaveBeenCalled();
  });
  it('retries failures without recording a false delivery', async () => {
    const { store, port, job } = setup();
    port.sendText.mockRejectedValue(
      new Error('window closed or network failure'),
    );
    await new SupportOutboxDispatcher(store, port, true).runOnce('c');
    expect(store.retry).toHaveBeenCalledWith(job);
    expect(store.delivered).not.toHaveBeenCalled();
  });
});
