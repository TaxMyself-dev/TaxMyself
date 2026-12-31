import { DocumentsService } from './documents.service';
import { ExtractedDocStatus } from './extracted-document.entity';
function queryBuilder(rows: any[]) {
  const q: any = {};
  for (const method of ['innerJoinAndMapOne', 'where', 'andWhere', 'orderBy', 'addOrderBy'])
    q[method] = () => q;
  q.getMany = async () => rows;
  return q;
}
function fixture() {
  const service: any = Object.create(DocumentsService.prototype);
  const docs: any[] = [];
  service.userRepo = { findOne: async () => ({ index: 7 }) };
  service.assertBusinessOwnership = jest.fn();
  service.sharedService = { isRepresentedByAccountant: async () => false };
  service.extractedDocRepo = { createQueryBuilder: () => queryBuilder(docs) };
  service.expenseRepo = { find: async () => [] };
  service.slimTransactionRepo = { createQueryBuilder: () => queryBuilder([]) };
  service.emailStore = {
    enabled: () => true,
    decorateArchive: async (_o, _b, items) => items,
    completedArchive: async (_o, _b, items) => items,
    archiveSources: async () => [],
  };
  service.emailRouting = {
    initial: async () => ({ initialBusiness: 'business' }),
    assertAllowed: jest.fn(),
  };
  return { service, docs };
}
describe('unified final archive outcomes', () => {
  it('does not publish a processing claim or duplicate row', async () => {
    const { service, docs } = fixture();
    docs.push(
      { id: 1, status: ExtractedDocStatus.PROCESSING },
      {
        id: 2,
        status: ExtractedDocStatus.REJECTED,
        rejectionReason: 'קובץ כפול',
      },
      { id: 3, status: ExtractedDocStatus.PENDING_REVIEW },
    );
    expect(
      (await service.getArchivedForUser('owner', 'business')).map((r) => r.id),
    ).toEqual([3]);
  });
  it('projects unavailable sources as ordinary rows, deduplicates links and keeps secrets out of the response', async () => {
    const { service } = fixture();
    const source = {
      id: 'source1',
      part_path: 'link:same',
      error_code: 'LINK_ACCESS_REQUIRED',
      source_metadata_json: {
        documentLink: 'https://example.org/secret-token',
        gmailSubject: 'invoice',
      },
    };
    service.emailStore.archiveSources = async () => [
      source,
      { ...source, id: 'source2' },
      {
        ...source,
        id: 'source3',
        part_path: 'root.1',
        error_code: 'ATTACHMENT_RETRY',
      },
    ];
    const rows = await service.getArchivedForUser('owner', 'business');
    expect(rows).toHaveLength(2);
    expect(
      rows.every(
        (r) =>
          r.itemType === 'DOCUMENT' &&
          r.processingIssue === 'DOWNLOAD_REQUIRED' &&
          !r.canResolve,
      ),
    ).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('secret-token');
  });
  it('does not reveal source rows routed to another business', async () => {
    const { service } = fixture();
    service.emailStore.archiveSources = async () => [
      { id: 'source', part_path: 'link:hash', source_metadata_json: {} },
    ];
    service.emailRouting.initial = async () => ({ initialBusiness: 'other' });
    expect(await service.getArchivedForUser('owner', 'business')).toEqual([]);
  });
  it('hides queued analysis and offers review for retained limits', async () => {
    const { service } = fixture();
    service.analysisQueue = {
      pendingForBusiness: async () => [
        { sequence: 1, state: 'IN_FLIGHT', drive_file_id: 'active' },
        {
          sequence: 2,
          state: 'BLOCKED',
          error_code: 'PDF_LIMIT',
          drive_file_id: 'large',
        },
      ],
    };
    const rows = await service.getArchivedForUser('owner', 'business');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      driveFileId: 'large',
      processingIssue: 'LIMIT_EXCEEDED',
      canResolve: true,
      manualReviewRequired: true,
      canRetryProcessing: false,
    });
  });
});

it.each(['BLOCKED','UNKNOWN','FAILED'])('exposes explicit analysis failure %s as a retained error with manual handling',async state=>{
 const {service}=fixture();service.analysisQueue={pendingForBusiness:async()=>[{sequence:3,state,error_code:'PROVIDER_REJECTED_400',drive_file_id:'retained-pdf',filename:'test.pdf'}]};
 const rows=await service.getArchivedForUser('owner','business');
 expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({status:'ERROR',driveFileId:'retained-pdf',processingIssue:'ANALYSIS_FAILED',processingBlocked:true,analysisActive:false,manualReviewRequired:true,canResolve:true,canRetryProcessing:true});
});

it('uses only scoped, active card suffixes as advisory evidence', async () => {
  const { service, docs } = fixture();
  const find = jest.fn().mockResolvedValue([{sourceName:'4321-USD'}]);
  service.dataSource = {getRepository:()=>({find})};
  const rawResponse=JSON.stringify({invoices:[
    {payment_card_last4:'4321'}, {payment_card_last4:'0123'}, {payment_card_last4:'not-a-suffix'},
  ]});
  for(let i=0;i<3;i++) docs.push({id:i+1,status:ExtractedDocStatus.PENDING_REVIEW,
    driveFileId:'file',subIndex:i,rawResponse:i===0?rawResponse:null});
  const rows=await service.getArchivedForUser('owner','business');
  expect(find).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({
    userId:'owner',sourceType:'CREDIT_CARD',providerDeletedAt:expect.anything(),
  })}));
  expect(rows.filter(r=>r.missingCardLast4)).toEqual([expect.objectContaining({id:2,missingCardLast4:'0123'})]);
  expect(JSON.stringify(rows)).not.toContain('payment_card_last4');
});
