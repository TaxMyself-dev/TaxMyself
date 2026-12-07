export type AttachmentRejectionCode =
  | 'ATTACHMENT_EMPTY'
  | 'ATTACHMENT_TOO_LARGE'
  | 'ATTACHMENT_UNSUPPORTED_TYPE';

/** The bytes already returned by the provider cannot pass the intake contract. */
export class AttachmentRejectedError extends Error {
  constructor(readonly code: AttachmentRejectionCode) {
    super(code);
    this.name = 'AttachmentRejectedError';
  }
}
