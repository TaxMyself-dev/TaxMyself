/** Provider-neutral read boundary. No write/proxy/tool-execution API is exposed. */
export interface EmailPart {
  filename?: string;
  mimeType?: string;
  headers?: { name?: string; value?: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: EmailPart[];
}

export interface EmailMessage {
  id: string;
  threadId?: string;
  snippet?: string;
  payload: EmailPart;
}

export type EmailToolkit = 'gmail' | 'outlook';

export interface EmailAccountContext {
  toolkit?: EmailToolkit;
  /** Only the scanner's attachment discovery can use a verified text-only result. */
  attachmentDiscovery?: boolean;
  /** Known sender for rule checks at each attachment-provider boundary. */
  senderEmail?: string | null;
  firebaseId: string;
  connectedAccountId: string;
  environment: string;
}

export abstract class EmailProvider {
  abstract listMessages(account: EmailAccountContext, query: string, limit: number, cursor?: string):
    Promise<{ ids: string[]; nextPageToken?: string }>;
  async getMessageBatch(_account: EmailAccountContext, _ids: readonly string[]): Promise<Map<string, EmailMessage>> {
    return new Map();
  }
  abstract getMessage(account: EmailAccountContext, messageId: string, options?: { fresh?: boolean }): Promise<EmailMessage>;
  assertCachedAccess?(account: EmailAccountContext): Promise<void>;
  abstract downloadAttachment(account: EmailAccountContext, messageId: string, attachmentId: string, filename: string): Promise<Buffer>;
}
