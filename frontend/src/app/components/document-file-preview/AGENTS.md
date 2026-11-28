## Purpose

Preview private expense source documents through the authenticated backend,
without relying on the browser's Google session or public Drive sharing.

## Key entities/files

- `document-file-preview.component.ts` accepts a document ID and business number,
  fetches bytes through DriveDocsService and displays supported PDF/image types.

## Main flows

- Cancel the previous request and revoke its Blob URL when inputs change or the
  component is destroyed. Only accepted MIME types can become preview URLs.
- Show loading and retryable failure states. Backend ownership checks remain
  authoritative; the component does not alter documents or sharing permissions.

## Related topics

- `backend/src/documents/AGENTS.md`
- `frontend/src/app/components/report-review-edit-dialog/AGENTS.md`
