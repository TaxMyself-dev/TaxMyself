import { DocumentType } from 'src/enum';
import { DocumentDraft } from './document-draft.entity';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { SettingDocuments } from './settingDocuments.entity';

describe('correcting a document starting number', () => {
  const docType = DocumentType.RECEIPT;
  const where = { userId: 'owner', issuerBusinessNumber: '123', docType };
  const findOne = jest.fn();
  const save = jest.fn();
  const findHeld = jest.fn();
  const exist = jest.fn();
  const getBusinessByNumber = jest.fn();
  const service: DocumentsService = Object.assign(Object.create(DocumentsService.prototype), {
    businessService: { getBusinessByNumber },
    settingDocuments: { findOne },
    documentsRepo: { exist },
    dataSource: {
      transaction: (run: Function) => run({
        getRepository: (entity: unknown) => entity === SettingDocuments
          ? { findOne, save, create: (value: object) => ({ ...value }) }
          : entity === DocumentDraft ? { findOne: findHeld } : { exist },
      }),
    },
  });
  const correct = (initialIndex = 23) => service.saveInitialNumbers('owner', '123', [{ docType, initialIndex }]);

  beforeEach(() => {
    jest.resetAllMocks();
    getBusinessByNumber.mockResolvedValue({ businessNumber: '123' });
    findOne.mockResolvedValue({ ...where, initialIndex: 88, currentIndex: 88 });
    findHeld.mockResolvedValue(null);
    exist.mockResolvedValue(false);
  });

  it('locks and corrects the unused counter for just the requested business and type', async () => {
    await expect(correct()).resolves.toEqual([{ docType, initialIndex: 23, editable: true }]);
    expect(getBusinessByNumber).toHaveBeenCalledWith('123', 'owner');
    expect(findOne).toHaveBeenCalledWith({ where, lock: { mode: 'pessimistic_write' } });
    expect(exist).toHaveBeenCalledWith({
      where: { issuerBusinessNumber: '123', docType, docStatus: expect.objectContaining({ value: 'DRAFT' }) },
    });
    expect(save).toHaveBeenCalledWith([{ ...where, initialIndex: 23, currentIndex: 23 }]);
  });

  it('blocks a counter already consumed by issuance', async () => {
    findOne.mockResolvedValue({ ...where, initialIndex: 88, currentIndex: 89 });
    await expect(correct()).rejects.toMatchObject({ status: 409 });
    expect(save).not.toHaveBeenCalled();
  });

  it('blocks a legacy counter when an official document exists despite equal indices', async () => {
    exist.mockResolvedValue(true);
    await expect(correct()).rejects.toMatchObject({ status: 409 });
    expect(save).not.toHaveBeenCalled();
  });

  it('creates an unused counter and denies a different business owner', async () => {
    findOne.mockResolvedValue(null);
    await expect(correct()).resolves.toEqual([{ docType, initialIndex: 23, editable: true }]);
    expect(save).toHaveBeenCalledWith([{ ...where, initialIndex: 23, currentIndex: 23 }]);
    save.mockClear();
    getBusinessByNumber.mockResolvedValue(null);
    await expect(correct()).rejects.toMatchObject({ status: 403 });
    expect(save).not.toHaveBeenCalled();
  });

  it('rejects invalid numbers and internal counters', async () => {
    await expect(correct(0)).rejects.toMatchObject({ status: 400 });
    await expect(correct(1.5)).rejects.toMatchObject({ status: 400 });
    await expect(service.saveInitialNumbers('owner', '123', [{ docType: DocumentType.GENERAL, initialIndex: 23 }]))
      .rejects.toMatchObject({ status: 400 });
    expect(findOne).not.toHaveBeenCalled();
  });

  it('denies delegated and impersonated settings access', () => {
    const controller = new DocumentsController(service);
    expect(() => controller.getInitialNumberSettings({
      user: { firebaseId: 'owner', actorFirebaseId: 'agent' }, isDelegatedAccess: true,
    } as any, '123')).toThrow();
    expect(() => controller.saveInitialNumbers({
      user: { firebaseId: 'owner' }, isAdminImpersonation: true,
    } as any, { issuerBusinessNumber: '123', changes: [{ docType, initialIndex: 23 }] })).toThrow();
    expect(getBusinessByNumber).not.toHaveBeenCalled();
  });

  it('protects a held invoice series even before an official document exists', async () => {
    const type = DocumentType.TAX_INVOICE;
    findHeld.mockResolvedValueOnce({ id: 91 });
    await expect(service.saveInitialNumbers('owner', '123', [{ docType: type, initialIndex: 25 }]))
      .rejects.toMatchObject({ status: 409, response: { code: 'ALLOCATION_SERIES_HELD' } });
    expect(findHeld).toHaveBeenCalledWith({
      where: { ownerFirebaseId: 'owner', businessNumber: '123', docType: type, status: 'ALLOC_HELD' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('does not save any edits if a later counter has already been used', async () => {
    findOne.mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...where, initialIndex: 88, currentIndex: 88 })
      .mockResolvedValueOnce({ ...where, docType: DocumentType.TAX_INVOICE, initialIndex: 20000, currentIndex: 20001 });
    await expect(service.saveInitialNumbers('owner', '123', [
      { docType: DocumentType.TAX_INVOICE, initialIndex: 25 }, { docType, initialIndex: 23 },
    ])).rejects.toMatchObject({ status: 409 });
    expect(save).not.toHaveBeenCalled();
  });

  it('reports editability for a configured but unused series, and withholds it for a delegate', async () => {
    const controller = new DocumentsController(service);
    await expect(controller.getSettingDocByType(docType, '123', { user: { firebaseId: 'owner' } } as any))
      .resolves.toMatchObject({ docIndex: 88, isInitial: false, canEditInitialIndex: true });
    const delegated = await controller.getSettingDocByType(docType, '123', {
      user: { firebaseId: 'owner', actorFirebaseId: 'agent' }, isDelegatedAccess: true,
    } as any);
    expect(delegated).not.toHaveProperty('canEditInitialIndex');
  });

  it('reports the next number without editability after issuance', async () => {
    findOne.mockResolvedValue({ ...where, initialIndex: 88, currentIndex: 89 });
    await expect(service.getCurrentIndexes('owner', docType, '123', true))
      .resolves.toMatchObject({ docIndex: 89, canEditInitialIndex: false });
  });
});
