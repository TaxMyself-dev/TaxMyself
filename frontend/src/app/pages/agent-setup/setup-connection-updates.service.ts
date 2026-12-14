import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, Subscription } from 'rxjs';
export interface ConnectionUpdate { revision: string; phase?: 'waiting' | 'processing' | 'ready' | 'failed'; }

import { environment } from 'src/environments/environment';

/** Authenticated long-poll: the server answers immediately after discovery,
 * rather than waiting for the UI's periodic state refresh. */
@Injectable({ providedIn: 'root' })
export class SetupConnectionUpdates {
  private readonly http = inject(HttpClient);
  watch(attempt?: string): Observable<ConnectionUpdate> {
    return new Observable(subscriber => {
      let stopped = false;
      let revision: string | undefined;
      let request: Subscription | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const schedule = (delay: number) => {
        if (!stopped) timer = setTimeout(read, delay);
      };
      const read = () => {
        if (stopped) return;
        request = this.http.get<ConnectionUpdate>(
          environment.apiUrl.replace(/\/?$/, '/') + 'api/agent-setup/connection-updates',
          { params: { ...(revision ? { after: revision } : {}), ...(attempt ? { attempt } : {}) } },
        ).subscribe({
          next: result => {
            if (typeof result?.revision !== 'string') { schedule(2000); return; }
            const changed = revision !== result.revision;
            revision = result.revision;
            if (changed) subscriber.next(result);
            schedule(0);
          },
          error: error => {
            // Loss of entitlement/identity must not create an authorization retry loop.
            if ([401,403].includes(error?.status)) subscriber.complete();
            else schedule(2000);
          },
        });
      };
      read();
      return () => { stopped = true; clearTimeout(timer); request?.unsubscribe(); };
    });
  }
}
