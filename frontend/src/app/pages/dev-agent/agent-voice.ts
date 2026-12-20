import type { AudioSourceHandlers } from '@soniox/client';
import { signal } from '@angular/core';

export interface VoiceSession {
  stop(): Promise<void>;
  cancel(): void;
}
export interface VoiceOptions {
  key(): Promise<string>;
  locale: 'he' | 'en';
  meter?: boolean;
  current(): boolean;
  send(text: string): void;
}
export interface VoiceEvents {
  captureStarted(): void;
  level?(amplitude: number): void;
  connected(): void;
  text(text: string): void;
  error(error: Error): void;
}
export type VoiceFactory = (options: VoiceOptions, events: VoiceEvents) => Promise<VoiceSession>;

export function connectVoiceMeter(context: AudioContext, stream: MediaStream): () => number | undefined {
  // Read the microphone on the render thread's audio callback. The output
  // buffers stay silent, so the microphone is never played to the speakers.
  const processor = context.createScriptProcessor(1024, 1, 1);
  let amplitude: number | undefined;
  processor.onaudioprocess = event => {
    const samples = event.inputBuffer.getChannelData(0);
    let power = 0;
    for (const value of samples) power += value * value;
    amplitude = Math.min(1, Math.sqrt(power / samples.length) * 12);
  };
  context.createMediaStreamSource(stream).connect(processor);
  processor.connect(context.destination);
  return () => amplitude;
}

// Loaded only when voice is used. The browser owns permission persistence;
// never store a fake permission flag or keep the microphone alive between uses.
export const createVoiceSession: VoiceFactory = async (options, events) => {
  // Resume during the recording click, before the SDK import or permission prompt.
  const meter = options.meter && typeof AudioContext !== 'undefined' ? new AudioContext() : undefined;
  const meterReady = meter?.resume().then(() => true, () => false);
  const { SonioxClient, MicrophoneSource } = await import('@soniox/client').catch(error => {
    if (meter) void meter.close().catch(() => {});
    throw error;
  });
  if (!options.current()) {
    if (meter) void meter.close().catch(() => {});
    throw new Error('Canceled');
  }
  const client = new SonioxClient({ config: async () => {
    if (!options.current()) throw new Error('Canceled');
    const api_key = await options.key();
    if (!options.current()) throw new Error('Canceled');
    return { api_key };
  } });
  class VoiceMicrophone extends MicrophoneSource {
    private frame = 0;

    override async start(handlers: AudioSourceHandlers) {
      await super.start(handlers);
      if (!options.current()) return;
      if (!options.meter) {
        events.captureStarted();
        return;
      }
      // The pinned SDK holds the same stream it sends to the recorder.
      const stream: unknown = Reflect.get(this, 'stream');
      if (!meter || !(stream instanceof MediaStream) || !await meterReady) {
        throw new Error('AudioUnavailable: volume meter unavailable');
      }
      if (!options.current() || meter.state !== 'running') return;
      const amplitude = connectVoiceMeter(meter, stream);
      let sampledAt = -Infinity;
      let started = false;
      const sample = (now: number) => {
        if (!options.current() || meter.state === 'closed') return;
        if (now - sampledAt >= 30) {
          sampledAt = now;
          const level = amplitude();
          if (level !== undefined) {
            if (!started) {
              events.captureStarted();
              started = true;
            }
            events.level?.(level);
          }
        }
        this.frame = requestAnimationFrame(sample);
      };
      this.frame = requestAnimationFrame(sample);
    }

    override stop() {
      cancelAnimationFrame(this.frame);
      super.stop();
    }
  }
  function stopCapture() {
    source.stop();
    if (meter && meter.state !== 'closed') void meter.close().catch(() => {});
  }
  const source = new VoiceMicrophone();
  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  // A provider error can arrive before the user presses send.
  void ready.catch(() => {});
  const recording = client.realtime.record({ model: 'stt-rt-v6', language_hints: [options.locale], source });
  recording.on('connected', () => { resolveReady(); events.connected(); });
  recording.on('error', error => { rejectReady(error); events.error(error); });
  recording.on('result', result => {
    // Results contain new final tokens and revisable partials. Only commit final
    // tokens, once; the graceful stop delivers the last words before resolving.
    events.text(result.tokens.filter(t => t.is_final && !/^<[^>]+>$/.test(t.text)).map(t => t.text).join(''));
  });
  return {
    stop: async () => {
      // End microphone capture immediately, even while the SDK buffers audio
      // during key issuance/connection. Finalize only once that buffer can drain.
      stopCapture();
      await ready;
      await recording.stop();
    },
    cancel: () => { rejectReady(new Error('Canceled')); stopCapture(); recording.cancel(); },
  };
};

interface Run {
  options: VoiceOptions;
  session?: VoiceSession;
  text: string;
  timer?: ReturnType<typeof setInterval>;
  deadline?: ReturnType<typeof setTimeout>;
}

/** One recording, bound to its starting chat. No audio or transcript is persisted here. */
export class AgentVoice {
  readonly state = signal<'idle' | 'connecting' | 'recording' | 'processing'>('idle');
  readonly levels = signal<number[]>(Array(64).fill(0));
  readonly seconds = signal(0);
  readonly error = signal<string | null>(null);
  private run?: Run;
  constructor(private readonly factory: VoiceFactory = createVoiceSession) {}

  get minutes() { return Math.floor(this.seconds() / 60); }

  get active() { return this.state() !== 'idle'; }

  async start(options: VoiceOptions) {
    if (this.active || !options.current()) return;
    this.error.set(null);
    this.seconds.set(0);
    this.levels.set(Array(64).fill(0));
    this.state.set('connecting');
    const run: Run = { options, text: '' };
    this.run = run;
    run.deadline = setTimeout(() => this.fail(run, new Error('timeout')), 45_000);
    try {
      const session = await this.factory({ ...options, current: () => this.run === run && options.current() }, {
        captureStarted: () => {
          if (!this.live(run) || this.state() !== 'connecting') return;
          this.state.set('recording');
          const started = Date.now();
          run.timer = setInterval(() => {
            if (!this.live(run)) return;
            this.seconds.set(Math.floor((Date.now() - started) / 1000));
            if (this.seconds() >= 120) void this.finish();
          }, 250);
        },
        level: amplitude => {
          if (this.run === run && this.state() === 'recording')
            this.levels.update(levels => [...levels.slice(1), amplitude]);
        },
        connected: () => {
          if (this.live(run) && this.state() !== 'processing') clearTimeout(run.deadline);
        },
        text: text => { if (this.live(run)) run.text += text; },
        error: error => this.fail(run, error),
      });
      if (!this.live(run)) { session.cancel(); return; }
      run.session = session;
    } catch (error) {
      this.fail(run, error);
    }
  }

  async finish() {
    const run = this.run;
    if (!run?.session || this.state() !== 'recording' || !this.live(run)) return;
    this.state.set('processing');
    clearInterval(run.timer);
    run.deadline = setTimeout(() => this.fail(run, new Error('timeout')), 15_000);
    try {
      await run.session.stop();
      if (!this.live(run)) return;
      const text = run.text.trim();
      this.cancel();
      if (text) run.options.send(text);
      else this.error.set('לא זוהה דיבור. אפשר להקליט שוב.');
    } catch (error) { this.fail(run, error); }
  }

  cancel() {
    const run = this.run;
    this.run = undefined;
    this.state.set('idle');
    if (!run) return;
    clearTimeout(run.deadline);
    clearInterval(run.timer);
    run.session?.cancel();
    run.text = '';
  }

  private live(run: Run) {
    if (this.run !== run) return false;
    if (!run.options.current()) { this.cancel(); return false; }
    return true;
  }

  private fail(run: Run, error: unknown) {
    if (!this.live(run)) return;
    const name = error instanceof Error ? error.name + ' ' + error.message : '';
    const status = typeof error === 'object' && error !== null && 'statusCode' in error ? error.statusCode : undefined;
    this.cancel();
    if (status === 402) {
      this.error.set('יתרת השימוש בשירות התמלול אזלה. ההקלטה לא נשלחה.');
      return;
    }
    if (status === 429) {
      this.error.set('הגעת למגבלת הבקשות בשירות התמלול. אפשר לנסות שוב בעוד דקה.');
      return;
    }
    this.error.set(/NotAllowed|Permission|permission|denied/.test(name)
      ? 'אין הרשאה למיקרופון. אפשר לאפשר גישה בהגדרות האתר בדפדפן.'
      : /NotFound|NotReadable|AudioDevice/.test(name) ? 'המיקרופון אינו זמין. בדקו שהוא מחובר ואינו בשימוש.'
      : /AudioUnavailable/.test(name) ? 'הקלטה אינה זמינה בדפדפן זה. אפשר לכתוב הודעה או לנסות דפדפן אחר.'
      : 'ההקלטה לא נשלחה. בדקו את החיבור ונסו להקליט שוב.');
  }
}
