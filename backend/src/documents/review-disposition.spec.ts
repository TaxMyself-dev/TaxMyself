import { DocumentsService } from './documents.service';
import { ExtractedDocStatus } from './extracted-document.entity';

describe('durable document review routing', () => {
  const route = (DocumentsService.prototype as any).resetMatchedSlimAndCascadePair;
  const setup = () => ({ slimTransactionRepo: { update: jest.fn().mockResolvedValue({ affected: 1 }) },
    extractedDocRepo: { update: jest.fn().mockResolvedValue({ affected: 1 }) } });

  it.each([[ExtractedDocStatus.ARCHIVED, 'deferred'], [ExtractedDocStatus.NOT_AN_EXPENSE, 'annual']])(
    'routes both the document and its bank payment for %s without changing recognition', async (status, disposition) => {
      const service = setup();
      await route.call(service, { id: 12, businessNumber: 'biz', matchedTransactionId: 8 }, status);
      expect(service.slimTransactionRepo.update).toHaveBeenCalledWith({ id: 8, matchedDocumentId: 12, businessNumber: 'biz' }, {
        matchedDocumentId: null, reviewDisposition: disposition, reviewDispositionDocumentId: 12,
      });
      expect(service.extractedDocRepo.update).toHaveBeenCalledWith({ id: 12 }, { matchedTransactionId: null, matchStatus: null });
    });

  it('clears a cross-business link without routing the other business payment', async () => {
    const service = setup();
    service.slimTransactionRepo.update.mockResolvedValueOnce({ affected: 0 }).mockResolvedValueOnce({ affected: 0 });
    await route.call(service, { id: 12, businessNumber: 'biz', matchedTransactionId: 8 }, ExtractedDocStatus.REJECTED);
    expect(service.slimTransactionRepo.update).toHaveBeenLastCalledWith(
      { id: 8, matchedDocumentId: 12 }, { matchedDocumentId: null },
    );
  });

  it('releases the payment by origin document when explicitly returned to pending from the archive', async () => {
    const service = setup();
    await route.call(service, { id: 12, businessNumber: 'biz', matchedTransactionId: null }, ExtractedDocStatus.PENDING_REVIEW);
    expect(service.slimTransactionRepo.update).toHaveBeenCalledWith(
      { reviewDispositionDocumentId: 12, businessNumber: 'biz' },
      { reviewDisposition: null, reviewDispositionDocumentId: null },
    );
  });

  it('changing deferred to annual keeps the payment excluded even after the match was cleared', async () => {
    const service = setup();
    await route.call(service, { id: 12, businessNumber: 'biz', matchedTransactionId: null }, ExtractedDocStatus.NOT_AN_EXPENSE);
    expect(service.slimTransactionRepo.update).toHaveBeenCalledWith(
      { reviewDispositionDocumentId: 12, businessNumber: 'biz' },
      { reviewDisposition: 'annual', reviewDispositionDocumentId: 12 },
    );
  });
});
