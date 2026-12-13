import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';
import { DocumentType, DocumentStatusType } from '../enum';

describe('issued document source details', () => {
  let service: DocumentsService;
  let business: any, documents: any, lines: any, payments: any;
  beforeEach(() => {
    service = Object.create(DocumentsService.prototype);
    business = {getBusinessByNumber: jest.fn().mockResolvedValue({businessNumber: 'b1'})};
    documents = {findOne: jest.fn().mockResolvedValue({generalDocIndex: '101', docStatus: DocumentStatusType.OPEN})};
    lines = {find: jest.fn().mockResolvedValue([{description: 'Source'}])};
    payments = {find: jest.fn().mockResolvedValue([{paymentAmount: '1000.0000'}])};
    Object.assign(service, {businessService: business, documentsRepo: documents, docLinesRepo: lines, docPaymentsRepo: payments});
  });
  it('loads exact type/number within the owned issuer, then scopes both child collections', async () => {
    const result = await service.getDocDetails('owner', 'b1', '3001', DocumentType.RECEIPT);
    expect(business.getBusinessByNumber).toHaveBeenCalledWith('b1', 'owner');
    expect(documents.findOne).toHaveBeenCalledWith({where: {issuerBusinessNumber: 'b1', docNumber: '3001', docType: DocumentType.RECEIPT}});
    expect(lines.find).toHaveBeenCalledWith({where: {issuerBusinessNumber: 'b1', generalDocIndex: '101', docType: DocumentType.RECEIPT}, order: {lineNumber: 'ASC'}});
    expect(payments.find).toHaveBeenCalledWith({where: {issuerBusinessNumber: 'b1', generalDocIndex: '101'}, order: {paymentLineNumber: 'ASC'}});
    expect(result.linesData).toEqual([{description: 'Source'}]);
    expect(result.paymentData).toEqual([{paymentAmount: '1000.0000'}]);
  });
  it('does not read another owner\'s document or payments', async () => {
    business.getBusinessByNumber.mockResolvedValue(null);
    await expect(service.getDocDetails('other', 'b1', '3001', DocumentType.RECEIPT)).rejects.toMatchObject({status: 403});
    expect(documents.findOne).not.toHaveBeenCalled(); expect(payments.find).not.toHaveBeenCalled();
  });
  it('does not fall back to an unscoped business lookup without an authenticated identity', async () => {
    await expect(service.getDocDetails('', 'b1', '3001', DocumentType.RECEIPT)).rejects.toBeInstanceOf(BadRequestException);
    expect(business.getBusinessByNumber).not.toHaveBeenCalled();
  });
  it.each([
    ['', '3001', DocumentType.RECEIPT], ['b1', '', DocumentType.RECEIPT], ['b1', '3001', 'invalid'],
  ])('rejects incomplete source identity', async (issuer, number, type) => {
    await expect(service.getDocDetails('owner', issuer, number, type as DocumentType)).rejects.toBeInstanceOf(BadRequestException);
    expect(documents.findOne).not.toHaveBeenCalled();
  });
  it.each([null, {generalDocIndex: '101', docStatus: DocumentStatusType.DRAFT}])('does not load missing/draft sources', async doc => {
    documents.findOne.mockResolvedValue(doc);
    await expect(service.getDocDetails('owner', 'b1', '3001', DocumentType.RECEIPT)).rejects.toBeInstanceOf(NotFoundException);
    expect(lines.find).not.toHaveBeenCalled(); expect(payments.find).not.toHaveBeenCalled();
  });
  it('takes ownership identity from the authenticated controller request', () => {
    const read = jest.spyOn(service, 'getDocDetails').mockResolvedValue({docData: {} as any, linesData: [], paymentData: []});
    new DocumentsController(service).getDocDetails('b1', '3001', DocumentType.RECEIPT, {user: {firebaseId: 'owner'}} as any);
    expect(read).toHaveBeenCalledWith('owner', 'b1', '3001', DocumentType.RECEIPT);
  });
});
