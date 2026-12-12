import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { environment } from 'src/environments/environment';
import { MyAgentService } from '../my-agent/my-agent.service';
import { AiChatService } from './ai-chat.service';
import { AiChatWarmupService } from './ai-chat-warmup.service';

describe('AI chat entry warmup', () => {
  let owner: ReturnType<typeof signal<string | null>>;
  let currentUser: any;
  let token: jasmine.Spy;
  let request: jasmine.Spy;
  let warmup: AiChatWarmupService;
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

  beforeEach(() => {
    owner = signal<string | null>(null);
    token = jasmine.createSpy('getIdToken').and.resolveTo('owner-token');
    currentUser = { uid: 'owner', getIdToken: token };
    request = spyOn(window, 'fetch').and.resolveTo(new Response('{}'));
    TestBed.configureTestingModule({ providers: [
      { provide: MyAgentService, useValue: { onboardingContext: owner } },
      { provide: AngularFireAuth, useValue: { get currentUser() { return Promise.resolve(currentUser); } } },
    ] });
    warmup = TestBed.inject(AiChatWarmupService);
  });

  it('starts once when the app shell gains chat eligibility without mounting a chat', async () => {
    const chat = TestBed.inject(AiChatService);
    TestBed.flushEffects();
    await settle();
    expect(request).not.toHaveBeenCalled();
    owner.set('owner');
    TestBed.flushEffects();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    const [url, options] = request.calls.mostRecent().args;
    expect(url).toBe(`${environment.apiUrl.replace(/\/?$/, '/')}api/agent/fn/readAgentSession`);
    expect(options.headers).toEqual({ Authorization: 'Bearer owner-token' });
    expect(options.headers['x-client-user-id']).toBeUndefined();
    expect(chat.mounted()).toBeFalse();
    expect(chat.isOpen()).toBeFalse();
    chat.open();
    TestBed.flushEffects();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not request a token or send a request without eligibility', async () => {
    warmup.prepare(null);
    await settle();
    expect(token).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('does not send a request for a different Firebase identity', async () => {
    owner.set('owner');
    currentUser = { uid: 'someone-else', getIdToken: token };
    warmup.prepare('owner');
    await settle();
    expect(token).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('rechecks eligibility after waiting for a token', async () => {
    let finish!: (token: string) => void;
    token.and.returnValue(new Promise<string>(resolve => finish = resolve));
    owner.set('owner');
    warmup.prepare('owner');
    await settle();
    owner.set(null);
    finish('old-token');
    await settle();
    expect(request).not.toHaveBeenCalled();
  });

  it('aborts pending work on sign-out and can warm a later login', async () => {
    request.and.callFake((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    owner.set('owner');
    warmup.prepare('owner');
    await settle();
    const abort = request.calls.mostRecent().args[1].signal as AbortSignal;
    warmup.prepare('owner');
    expect(request).toHaveBeenCalledTimes(1);
    owner.set(null);
    warmup.prepare(null);
    expect(abort.aborted).toBeTrue();
    request.and.resolveTo(new Response('{}'));
    owner.set('owner');
    warmup.prepare('owner');
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('contains warmup failures without retry loops or blocking normal chat', async () => {
    request.and.rejectWith(new TypeError('offline'));
    owner.set('owner');
    const chat = TestBed.inject(AiChatService);
    TestBed.flushEffects();
    await settle();
    warmup.prepare('owner');
    chat.open();
    expect(chat.isOpen()).toBeTrue();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
