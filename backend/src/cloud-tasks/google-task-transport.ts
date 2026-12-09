import { Readable } from 'node:stream';

/** Shared Google wire transport only; queue, identity and business policy stay with each caller. */
export interface GoogleTaskTransport {
  create(
    parent: string,
    task: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<void>;
  verify(token: string, audience: string): Promise<Record<string, any>>;
}

export class GoogleHttpTaskTransport implements GoogleTaskTransport {
  async create(
    parent: string,
    task: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<void> {
    const { google } = require('googleapis');
    const auth = new google.auth.GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    });
    const client = await auth.getClient();
    // ADC may complete after the caller's deadline; never enqueue late in that case.
    if (options?.signal?.aborted) throw Error('TASK_ENQUEUE_ABORTED');
    const url = `https://cloudtasks.googleapis.com/v2/${parent}/tasks`;
    if (!options?.signal) {
      // Keep the existing billing/non-cancellable transport and retry defaults.
      await client.request({
        url,
        method: 'POST',
        data: { task },
        timeout: options?.timeoutMs ?? 10000,
      });
      return;
    }

    // node-fetch turns a JSON string into an internal Readable without an error
    // owner. If OAuth finishes after cancellation, destroying that body can crash
    // Node even though the request promise rejects. Own the JSON stream instead.
    const body = Readable.from([JSON.stringify({ task })]);
    let rejectBody: (error: Error) => void;
    const bodyFailure = new Promise<never>((_, reject) => {
      rejectBody = reject;
    });
    body.on('error', (error) => rejectBody(error));
    try {
      await Promise.race([
        client.request({
          url,
          method: 'POST',
          data: body,
          headers: { 'Content-Type': 'application/json' },
          signal: options.signal,
          retry: false,
          // Runs after OAuth metadata/token acquisition. The owned stream also
          // covers cancellation during lazy fetch setup or an in-flight send.
          adapter: async (request, send) => {
            if (options.signal.aborted) throw Error('TASK_ENQUEUE_ABORTED');
            return send(request);
          },
        }),
        bodyFailure,
      ]);
    } finally {
      // Retain the local error owner for any late SDK destroy/error event.
      body.destroy();
    }
  }
  async verify(token: string, audience: string): Promise<Record<string, any>> {
    const { google } = require('googleapis');
    const ticket = await new google.auth.OAuth2().verifyIdToken({
      idToken: token,
      audience,
    });
    return ticket.getPayload() ?? {};
  }
}
