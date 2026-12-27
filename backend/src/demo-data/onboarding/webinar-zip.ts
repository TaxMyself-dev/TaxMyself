import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DataSource, In, IsNull } from 'typeorm';
import { ExtractedDocument } from '../../documents/extracted-document.entity';
import { AuthenticatedRequest } from '../../interfaces/authenticated-request.interface';
import { OnboardingDemoConnections } from './connection.service';
import { syntheticReceiptPdf } from './receipt-pdf';
import { fileKey } from './webinar-links';
import { completionDocuments, retiredReceipts, webinar } from './webinar-scenario';
import type { WaitingDocument } from './registration.fixture';

/** Bind the selected rows to one verified rehearsal before rendering any PDFs. */
export async function webinarZipDownload(
  db: DataSource,
  request: AuthenticatedRequest,
  businessNumber: string,
  selected: Pick<ExtractedDocument, 'id' | 'driveFileId'>[],
) {
  const documents = await new OnboardingDemoConnections(db).withOwner(request, async (m, root, user) => {
    if (root.business_number !== businessNumber) throw new ForbiddenException();
    const imported = await m.find(ExtractedDocument, {
      where: { userId: user.index, businessNumber, deletedAt: IsNull(), id: In(selected.map(d => d.id)) },
      select: ['id', 'driveFileId'],
    });
    const keys = new Map(imported.map(d => [d.id, d.driveFileId]));
    const current = webinar(root);
    const fixtures = new Map<string, WaitingDocument>(
      [...current.documents, ...retiredReceipts(root, current.payments), ...completionDocuments(root, current.payments)].map(d => [fileKey(root, d.fixtureId), d]),
    );
    return new Map(selected.map(({ id, driveFileId }) => {
      const fixture = fixtures.get(driveFileId);
      if (!fixture || keys.get(id) !== driveFileId) throw new ConflictException('STALE_DEMO_DOCUMENT');
      return [id, fixture] as const;
    }));
  });
  // Don't hold the owner lock while generating the archive.
  return async (id: number) => {
    const document = documents.get(id);
    if (!document) throw new ForbiddenException();
    return { buffer: await syntheticReceiptPdf(document), filename: document.fixtureId + '.pdf' };
  };
}
