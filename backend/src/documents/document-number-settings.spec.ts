import { DocumentType } from 'src/enum';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { SettingDocuments } from './settingDocuments.entity';

describe('correcting a document starting number', () => {
  const docType = DocumentType.RECEIPT;
  const where = { userId: 'owner', issuerBusinessNumber: '123', docType };
  const findOne = jest.fn();
  const save = jest.fn();
  const exist = jest.fn();
  const getBusinessByNumber = jest.fn();
  const service: DocumentsService = Object.assign(Object.create(DocumentsService.prototype), {
    businessService: { getBusinessByNumber },
    dataSource: {
      transaction: (run: Function) => run({
        getRepository: (entity: unknown) => entity === SettingDocuments
          ? { findOne, save, create: (value: object) => ({ ...value }) } : { exist },
      }),
    },
  });
  const correct = (initialIndex = 23) => service.saveInitialNumbers('owner', '123', [{ docType, initialIndex }]);

  beforeEach(() => {
    jest.resetAllMocks();
    getBusinessByNumber.mockResolvedValue({ businessNumber: '123' });
    findOne.mockResolvedValue({ ...where, initialIndex: 88, currentIndex: 88 });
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

  it('does not save any edits if a later counter has already been used', async () => {
    findOne.mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...where, initialIndex: 88, currentIndex: 88 })
      .mockResolvedValueOnce({ ...where, docType: DocumentType.TAX_INVOICE, initialIndex: 20000, currentIndex: 20001 });
    await expect(service.saveInitialNumbers('owner', '123', [
      { docType: DocumentType.TAX_INVOICE, initialIndex: 25 }, { docType, initialIndex: 23 },
    ])).rejects.toMatchObject({ status: 409 });
    expect(save).not.toHaveBeenCalled();
  });
});
