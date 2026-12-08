import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';

describe('private extracted document files', () => {
  function subject() {
    const doc = { id: 42, userId: 7, businessNumber: 'business', driveFileId: 'private-file', driveFileName: 'חשבונית.pdf' };
    const context = {
      userRepo: { findOne: jest.fn().mockResolvedValue({ index: 7 }) },
      businessRepo: { findOne: jest.fn().mockResolvedValue({ id: 1 }) },
      extractedDocRepo: { findOne: jest.fn().mockResolvedValue(doc) },
      googleDriveService: { downloadFile: jest.fn().mockResolvedValue(Buffer.from('pdf')) },
      assertBusinessOwnership: (DocumentsService.prototype as any).assertBusinessOwnership,
    };
    const load = () => DocumentsService.prototype.getExtractedDocumentFile.call(context, 'owner', 'business', 42);
    return { context, load };
  }

  it('scopes lookup to the effective owner, business and nondeleted document before downloading', async () => {
    const { context, load } = subject();
    const result = await load();
    expect(context.businessRepo.findOne).toHaveBeenCalledWith({ where: { firebaseId: 'owner', businessNumber: 'business' }, select: ['id'] });
    expect(context.extractedDocRepo.findOne).toHaveBeenCalledWith({ where: { id: 42, userId: 7, businessNumber: 'business', deletedAt: expect.anything() } });
    expect(context.googleDriveService.downloadFile).toHaveBeenCalledWith('private-file');
    expect(result.contentType).toBe('application/pdf');
  });

  it('does not download for a business belonging to another owner', async () => {
    const { context, load } = subject();
    context.businessRepo.findOne.mockResolvedValue(null);
    await expect(load()).rejects.toMatchObject({ status: 403 });
    expect(context.extractedDocRepo.findOne).not.toHaveBeenCalled();
    expect(context.googleDriveService.downloadFile).not.toHaveBeenCalled();
  });

  it('does not download a missing, deleted or out-of-scope document', async () => {
    const { context, load } = subject();
    context.extractedDocRepo.findOne.mockResolvedValue(null);
    await expect(load()).rejects.toMatchObject({ status: 404 });
    expect(context.googleDriveService.downloadFile).not.toHaveBeenCalled();
  });

  it('returns private, non-cacheable bytes without exposing a Drive URL', async () => {
    const getExtractedDocumentFile = jest.fn().mockResolvedValue({ buffer: Buffer.from('pdf'), contentType: 'application/pdf', filename: 'חשבונית.pdf' });
    const controller = new DocumentsController({ getExtractedDocumentFile } as any);
    const response = { setHeader: jest.fn(), send: jest.fn() };
    await controller.getExtractedDocumentFile({ user: { firebaseId: 'represented-owner' } } as any, 42, ' business ', response as any);
    expect(getExtractedDocumentFile).toHaveBeenCalledWith('represented-owner', 'business', 42);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(response.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(response.send).toHaveBeenCalledWith(Buffer.from('pdf'));
  });
});
