import { DestroyRef, Injectable, NgZone, inject } from '@angular/core';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { environment } from 'src/environments/environment';
import { MyAgentService } from '../my-agent/my-agent.service';

/** Best-effort startup only; never mounts a chat or calls a model. */
@Injectable({ providedIn: 'root' })
export class AiChatWarmupService {
  private readonly auth = inject(AngularFireAuth);
  private readonly access = inject(MyAgentService);
  private readonly zone = inject(NgZone);
  private owner: string | null = null;
  private request: AbortController | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.request?.abort());
  }

  prepare(owner: string | null): void {
    if (owner === this.owner) return;
    this.owner = owner;
    this.request?.abort();
    this.request = null;
    if (!owner) return;

    const request = new AbortController();
    this.request = request;
    // Keep startup/router stability independent of this optional request.
    this.zone.runOutsideAngular(() => void this.warm(owner, request));
  }

  private async warm(owner: string, request: AbortController): Promise<void> {
    const timeout = setTimeout(() => request.abort(), 15_000);
    try {
      const user = await this.auth.currentUser;
      if (!user || user.uid !== owner || request.signal.aborted) return;
      const token = await user.getIdToken();
      if (request.signal.aborted || this.owner !== owner || this.access.onboardingContext() !== owner) return;
      await fetch(`${environment.apiUrl.replace(/\/?$/, '/')}api/agent/fn/readAgentSession`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: request.signal,
      });
    } catch {
      // Login stays usable; opening chat performs its normal authenticated setup.
    } finally {
      clearTimeout(timeout);
      if (this.request === request) this.request = null;
    }
  }
}
