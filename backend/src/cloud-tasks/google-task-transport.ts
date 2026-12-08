/** Shared Google wire transport only; queue, identity and business policy stay with each caller. */
export interface GoogleTaskTransport {
  create(parent: string, task: Record<string, unknown>, options?: {signal?: AbortSignal; timeoutMs?: number}): Promise<void>;
  verify(token: string, audience: string): Promise<Record<string, any>>;
}

export class GoogleHttpTaskTransport implements GoogleTaskTransport {
  async create(parent: string, task: Record<string, unknown>, options?: {signal?: AbortSignal; timeoutMs?: number}): Promise<void> {
    const {google} = require('googleapis');
    const auth = new google.auth.GoogleAuth({scopes: ['https://www.googleapis.com/auth/cloud-platform']});
    const client = await auth.getClient();
    // ADC may complete after the caller's deadline; never enqueue late in that case.
    if (options?.signal?.aborted) throw Error('TASK_ENQUEUE_ABORTED');
    await client.request({url: `https://cloudtasks.googleapis.com/v2/${parent}/tasks`, method: 'POST',
      data: {task},
      // One caller-owned deadline covers ADC/token refresh + HTTP. Gaxios 7 can
      // replace an already-aborted signal when a separate timeout is also set.
      ...(options?.signal ? {signal: options.signal, retry: false}
        : {timeout: options?.timeoutMs ?? 10000})});
  }
  async verify(token: string, audience: string): Promise<Record<string, any>> {
    const {google} = require('googleapis');
    const ticket = await new google.auth.OAuth2().verifyIdToken({idToken: token, audience});
    return ticket.getPayload() ?? {};
  }
}
