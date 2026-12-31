import { createHash } from 'crypto';
import { DocumentsService } from '../documents/documents.service';
import { AnalysisInputError } from './document-ai.types';
const bytes = Buffer.from('artificial attachment'),
  hash = createHash('sha256').update(bytes).digest('hex');
const saved = { ...process.env };
beforeEach(() =>
  Object.assign(process.env, {
    DOCUMENT_AI_PROVIDER: 'anthropic', DOCUMENT_AI_ANTHROPIC_MODEL: 'claude-test', DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT: '0', DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP: 'test',
    DOCUMENT_AI_MAX_CONCURRENCY: '2',
    DOCUMENT_AI_ANTHROPIC_RPM: '60',
    DOCUMENT_AI_ANTHROPIC_ITPM: '60000',
    DOCUMENT_AI_ANTHROPIC_OTPM: '6000',
    DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS: '1000',
    DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS: '1000',
    DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS: '100',
  }),
);
afterEach(() => {
  process.env = { ...saved };
});
function subject() {
  const job: any = {
    id: 'id',
    owner: 'owner',
    business: 'biz',
    state: 'UPLOADING',
    filename: 'sample.png',
    mime_type: 'image/png',
    source: 'MANUAL_UPLOAD',
    content_hash: hash,
    lease_token: 'lease',
    purpose: 'DOCUMENT',
    context_json: {},
  };
  const queue: any = {
    enqueue: jest.fn(async (input) => ({
      ...job,
      ...(input.fileId ? { state: 'READY', drive_file_id: input.fileId } : {}),
      purpose: input.purpose,
      context_json: input.context,
    })),
    claimUpload: jest.fn(async (j) => ({ ...j, lease_token: 'lease' })),
    bindUpload: jest.fn(async (j, id, folder) => ({
      ...j,
      state: 'READY',
      drive_file_id: id,
      drive_folder_id: folder,
    })),
    reusableResult: jest.fn().mockResolvedValue(null),
    get: jest.fn().mockResolvedValue(job),
    unfinishedUploads: jest.fn().mockResolvedValue([job]),
    patch: jest.fn(async (j, v) => Object.assign(j, v)),
  };
  const drive: any = {
    ensureAnalysisTemporary: jest.fn().mockResolvedValue('temp'),
    ensureIntakeStaging: jest.fn().mockResolvedValue('staging'),
    findProtectedUploads: jest.fn().mockResolvedValue([]),
    uploadProtectedFile: jest.fn().mockResolvedValue('file'),
    getIntakeFileMetadata: jest
      .fn()
      .mockResolvedValue({ parents: ['inbox'], md5Checksum: 'md5' }),
    downloadFile: jest.fn().mockResolvedValue(bytes),
    deleteIntakeFile: jest.fn(),
  };
  Object.assign(queue, {
    canonicalFile: jest.fn().mockResolvedValue(null),
    expiredPrefills: jest.fn().mockResolvedValue([]),
    finishCleanup: jest.fn(),
    query: jest.fn().mockResolvedValue([]),
  });
  const service: any = Object.create(DocumentsService.prototype);
  Object.assign(service, {
    analysisQueue: queue,
    googleDriveService: drive,
    documentProcessor: { isSupportedMimeType: () => true, extract: jest.fn() },
    importedDocumentRepo: { findOne: jest.fn().mockResolvedValue(null) },
    extractedDocRepo: { save: jest.fn() },
    dataSource: { transaction: jest.fn() },
    emailStore: {
      assertRetained: jest.fn(),
      work: jest
        .fn()
        .mockResolvedValue({ email_lease_token: 'lease', size: bytes.length }),
      updateWork: jest.fn(),
    },
    assertBusinessOwnership: jest.fn(),
    analysisBusiness: jest
      .fn()
      .mockResolvedValue({
        user: { index: 1 },
        business: {
          driveFolderId: 'business',
          driveInboxFolderId: 'inbox',
          driveProcessedFolderId: 'processed',
        },
      }),
  });
  service.extractedDocRepo.find = jest.fn().mockResolvedValue([]);
  Object.assign(service.emailStore, {
    transaction: async (fn) => fn({ transactionIdentity: 'handoff' }),
    query: jest.fn().mockResolvedValue({ affectedRows: 1 }),
  });
  return { service, queue, drive, job };
}
describe('all-source queue entry points (offline)', () => {
  it('reports ready work as pending processing while it waits for admission',async()=>{const t=subject();t.queue.pendingForBusiness=jest.fn().mockResolvedValue([{state:'READY'}]);await expect(t.service.getInboxProcessingStatus('owner','biz')).resolves.toEqual({pendingDocuments:1,processing:true});});
  it('returns the dedicated locked status while retaining the protected original', async () => {
    const t = subject();
    t.service.protectedPdf = {
      inspection: {
        inspect: jest.fn().mockResolvedValue({ kind: 'password_required' }),
      },
      storeLocked: jest
        .fn()
        .mockResolvedValue({ driveFileId: 'locked-original' }),
    };
    t.drive.getFolderParents = jest.fn().mockResolvedValue(['blocked']);
    t.queue.markPassword = jest.fn(async (j) => ({
      ...j,
      state: 'PASSWORD_REQUIRED',
    }));
    await expect(
      t.service.queueBufferAnalysis(
        'owner',
        'biz',
        bytes,
        'locked.pdf',
        'application/pdf',
        'DOCUMENT',
      ),
    ).resolves.toMatchObject({
      state: 'PASSWORD_REQUIRED',
      driveFileId: 'locked-original',
    });
    expect(t.service.documentProcessor.extract).not.toHaveBeenCalled();
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('reuses a retained owned file across intake purposes without uploading another copy', async () => {
    const t = subject();
    t.queue.canonicalFile.mockResolvedValue({
      driveFileId: 'existing-file',
      driveFolderId: 'processed',
    });
    await t.service.queueBufferAnalysis(
      'owner',
      'biz',
      bytes,
      'sample.png',
      'image/png',
      'TRANSACTION_LINK',
      { transactionId: 17 },
    );
    expect(t.queue.enqueue.mock.calls[0][0]).toMatchObject({
      fileId: 'existing-file',
      purpose: 'TRANSACTION_LINK',
    });
    expect(t.drive.uploadProtectedFile).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, 'UNSPECIFIED'],
    ['private text', 'UNSPECIFIED'],
    ['DOCUMENT_ANALYSIS_VAT_MISMATCH', 'DOCUMENT_ANALYSIS_VAT_MISMATCH'],
    ['DOCUMENT_ANALYSIS_UNCERTAIN', 'DOCUMENT_ANALYSIS_UNCERTAIN'],
  ])('diagnoses null invoices without leaking content or changing failure: %s', async (technicalCode, cause) => {
    const t = subject();
    const warn = jest.fn();
    t.service.logger = { warn };
    Object.assign(t.job, { claim_id: 7, provider: 'openai', attempts: 1, completion_attempts: 2 });
    await expect(t.service.completeQueuedAnalysis(t.job, {
      invoices: null, rawResponse: 'private text', technicalCode,
      decisionReason: technicalCode === 'DOCUMENT_ANALYSIS_UNCERTAIN' ? 'unreadable' : 'private text',
    })).rejects.toThrow('INVALID_AI_RESPONSE');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0])).toStrictEqual({
      event: 'document_ai_invalid_response', stage: 'complete', errorCode: 'INVALID_AI_RESPONSE',
      jobId: 'id', documentId: 7, provider: 'openai', attempt: 1, completionAttempt: 2,
      cause, responseChars: 12,
      ...(technicalCode === 'DOCUMENT_ANALYSIS_UNCERTAIN' ? { decisionReason: 'unreadable' } : {}),
    });
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('retries file completion without overwriting reviewed fields or sending AI again', async () => {
    const t = subject();
    const matchPendingDocuments = jest.fn().mockResolvedValue(0);
    t.service.queuedMatching = { matchPendingDocuments };
    Object.assign(t.job, {
      drive_file_id: 'file',
      drive_folder_id: 'staging',
      claim_id: 7,
    });
    const claim: any = { id: 7, status: 'processing', driveFileId: 'file' },
      repository = {
        findOne: jest.fn().mockResolvedValue(claim),
        save: jest.fn(),
        find: jest.fn().mockResolvedValue([claim]),
      };
    t.service.dataSource.transaction.mockImplementation((fn) =>
      fn({ getRepository: () => repository }),
    );
    t.service.buildExtractionCatalog = jest.fn().mockResolvedValue([]);
    t.service.extractedDocRepo.findOneBy = jest.fn().mockResolvedValue(claim);
    t.drive.moveFile = jest
      .fn()
      .mockRejectedValueOnce(new Error('Drive busy'))
      .mockResolvedValue(undefined);
    await expect(
      t.service.completeQueuedAnalysis(t.job, {
        invoices: [],
        rawResponse: 'valid empty',
      }),
    ).rejects.toThrow('Drive busy');
    expect(claim.status).toBe('no_invoice_found');
    expect(matchPendingDocuments).not.toHaveBeenCalled();
    expect(repository.save).toHaveBeenCalledTimes(1);
    claim.supplier = 'edited after result save';
    await t.service.completeQueuedAnalysis(t.job, {
      invoices: [],
      rawResponse: 'valid empty',
    });
    expect(repository.save).toHaveBeenCalledTimes(1);
    expect(claim.supplier).toBe('edited after result save');
    expect(t.service.documentProcessor.extract).not.toHaveBeenCalled();
    expect(matchPendingDocuments).toHaveBeenCalledWith(t.job.owner, {
      businessNumber: t.job.business, driveFileId: 'file',
    });

  });
  it('never deletes a shared temporary file', async () => {
    const t = subject();
    Object.assign(t.job, {
      purpose: 'FORM_FILL',
      drive_file_id: 'file',
      context_json: { temporaryUpload: true },
    });
    t.drive.getIntakeFileMetadata.mockResolvedValue({
      parents: ['temp'],
      appProperties: { keepintaxProtectedOperation: 'id' },
    });
    t.queue.query.mockResolvedValue([{ reason: 'document' }]);
    await t.service.cleanupQueuedPrefill(t.job);
    expect(t.queue.finishCleanup).toHaveBeenCalledWith(t.job, 'SHARED');
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('does not delete a form-fill reference to an original document', async () => {
    const t = subject();
    Object.assign(t.job, {
      purpose: 'FORM_FILL',
      drive_file_id: 'file',
      context_json: { temporaryUpload: false },
    });
    await t.service.cleanupQueuedPrefill(t.job);
    expect(t.queue.finishCleanup).toHaveBeenCalledWith(t.job, 'DONE');
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('requires positive deletion acknowledgement for an owned expired temporary file', async () => {
    const t = subject();
    Object.assign(t.job, {
      purpose: 'FORM_FILL',
      drive_file_id: 'file',
      context_json: { temporaryUpload: true },
    });
    t.drive.getIntakeFileMetadata.mockResolvedValue({
      parents: ['temp'],
      appProperties: { keepintaxProtectedOperation: 'id' },
    });
    t.drive.deleteIntakeFile.mockResolvedValue('UNCONFIRMED');
    await expect(t.service.cleanupQueuedPrefill(t.job)).rejects.toThrow(
      'unconfirmed',
    );
    expect(t.queue.finishCleanup).not.toHaveBeenCalled();
  });
  it('does not delete a file with a changed operation tag', async () => {
    const t = subject();
    Object.assign(t.job, {
      purpose: 'FORM_FILL',
      drive_file_id: 'file',
      context_json: { temporaryUpload: true },
    });
    t.drive.getIntakeFileMetadata.mockResolvedValue({
      parents: ['temp'],
      appProperties: { keepintaxProtectedOperation: 'other' },
    });
    await t.service.cleanupQueuedPrefill(t.job);
    expect(t.queue.finishCleanup).toHaveBeenCalledWith(t.job, 'ATTENTION');
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('reserves a private temporary form-fill job before upload without executing AI or creating archive rows', async () => {
    const t = subject();
    const result = await t.service.queueBufferAnalysis(
      'owner',
      'biz',
      bytes,
      'sample.png',
      'image/png',
      'FORM_FILL',
      {},
      'actor',
    );
    expect(result.queued).toBe(true);
    expect(t.queue.enqueue.mock.calls[0][0]).toMatchObject({
      owner: 'owner',
      business: 'biz',
      actor: 'actor',
      purpose: 'FORM_FILL',
      context: { temporaryUpload: true },
    });
    expect(t.queue.enqueue.mock.invocationCallOrder[0]).toBeLessThan(
      t.drive.uploadProtectedFile.mock.invocationCallOrder[0],
    );
    expect(t.drive.ensureAnalysisTemporary).toHaveBeenCalledWith('business');
    expect(t.service.documentProcessor.extract).not.toHaveBeenCalled();
    expect(t.service.extractedDocRepo.save).not.toHaveBeenCalled();
  });
  it('returns an upload receipt for manual documents, not a synchronous extraction', async () => {
    const t = subject();
    const result = await t.service.queueBufferAnalysis(
      'owner',
      'biz',
      bytes,
      'sample.png',
      'image/png',
      'DOCUMENT',
    );
    expect(result).toMatchObject({
      queued: true,
      state: 'READY',
      driveFileId: 'file',
    });
    expect(t.drive.ensureIntakeStaging).toHaveBeenCalled();
    expect(t.service.documentProcessor.extract).not.toHaveBeenCalled();
  });
  it('does not upload when business ownership fails', async () => {
    const t = subject();
    t.service.analysisBusiness.mockRejectedValue(new Error('foreign'));
    await expect(
      t.service.queueBufferAnalysis(
        'owner',
        'other',
        bytes,
        'sample.png',
        'image/png',
        'DOCUMENT',
      ),
    ).rejects.toThrow('foreign');
    expect(t.drive.uploadProtectedFile).not.toHaveBeenCalled();
    expect(t.queue.enqueue).not.toHaveBeenCalled();
  });
  it('hands Gmail work to the shared queue in the same transaction instead of calling the model', async () => {
    const t = subject();
    const work: any = {
      id: 17,
      firebase_id: 'owner',
      business_number: 'biz',
      content_hash: hash,
      filename: 'sample.png',
      mime_type: 'image/png',
      drive_file_id: 'file',
      drive_folder_id: 'inbox',
    };
    await t.service.queueEmailWork(work, 'lease');
    expect(t.queue.enqueue.mock.calls[0][0]).toMatchObject({
      purpose: 'GMAIL',
      context: { importId: 17 },
      fileId: 'file',
    });
    const manager = t.queue.enqueue.mock.calls[0][2];
    expect(manager).toEqual({ transactionIdentity: 'handoff' });
    expect(t.service.emailStore.query.mock.calls[0][2]).toBe(manager);
    expect(work.email_work_state).toBe('AI_QUEUED');
    expect(t.service.documentProcessor.extract).not.toHaveBeenCalled();
  });
  it('rejects a stale Gmail lease before enqueueing', async () => {
    const t = subject();
    await expect(
      t.service.queueEmailWork(
        { id: 17, firebase_id: 'owner', business_number: 'biz' },
        'stale',
      ),
    ).rejects.toThrow('lease changed');
    expect(t.queue.enqueue).not.toHaveBeenCalled();
  });
  it('fails changed content before claim or AI', async () => {
    const t = subject();
    await expect(
      t.service.prepareQueuedAnalysis(
        { ...t.job, drive_file_id: 'file', content_hash: 'f'.repeat(64) },
        {},
      ),
    ).rejects.toThrow('CONTENT_CHANGED');
    expect(t.service.dataSource.transaction).not.toHaveBeenCalled();
  });
  it('rejects a foreign folder before downloading the file', async () => {
    const t = subject();
    t.drive.getIntakeFileMetadata
      .mockResolvedValueOnce({ parents: ['foreign-folder'] })
      .mockResolvedValueOnce({ parents: ['other-business'] });
    await expect(
      t.service.prepareQueuedAnalysis({ ...t.job, drive_file_id: 'file' }, {}),
    ).rejects.toThrow('FOREIGN_DOCUMENT');
    expect(t.drive.downloadFile).not.toHaveBeenCalled();
  });
  it('form-fill completion does not create documents or delete a file', async () => {
    const t = subject();
    const result = await t.service.completeQueuedAnalysis(
      { ...t.job, purpose: 'FORM_FILL' },
      { invoices: [{ amount: 25 }], rawResponse: 'private' },
    );
    expect(result).toEqual({ invoice: { amount: 25 }, invoicesCount: 1 });
    expect(t.service.dataSource.transaction).not.toHaveBeenCalled();
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('recovers the tagged uploaded bytes without a second upload', async () => {
    const t = subject();
    t.drive.findProtectedUploads.mockResolvedValue(['already-uploaded']);
    await t.service.recoverQueuedUploads();
    expect(t.queue.bindUpload).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'id' }),
      'already-uploaded',
      'staging',
    );
    expect(t.drive.uploadProtectedFile).not.toHaveBeenCalled();
  });
  it('status exposes no provider/raw-response/context payload', async () => {
    const t = subject();
    Object.assign(t.job, {
      state: 'COMPLETED',
      completion_json: { invoice: null },
      result_json: { rawResponse: 'private' },
      context_json: { private: 'data' },
      provider: 'private-provider',
    });
    const status = await t.service.getAnalysisStatus('owner', 'biz', 'id');
    expect(status).toEqual({
      jobId: 'id',
      state: 'COMPLETED',
      errorCode: undefined,
      completion: { invoice: null },
    });
  });

  it('alternates upload recovery and temporary cleanup without new deletion rules',async()=>{
    const t=subject(),order:string[]=[];
    t.queue.unfinishedUploads.mockResolvedValue([{...t.job,id:'u1'},{...t.job,id:'u2'}]);
    t.queue.expiredPrefills.mockResolvedValue([{...t.job,id:'c1'},{...t.job,id:'c2'}]);
    t.queue.claimCleanup=jest.fn(async j=>j);
    t.service.recoverQueuedUpload=jest.fn(async j=>{order.push(j.id);});
    t.service.cleanupQueuedPrefill=jest.fn(async j=>{order.push(j.id);});
    await t.service.recoverQueuedUploads(()=>true);expect(order).toEqual(['u1','c1','u2','c2']);
  });
  it('does not claim maintenance items after the budget ends',async()=>{
    const t=subject();await t.service.recoverQueuedUploads(()=>false);
    expect(t.queue.claimUpload).not.toHaveBeenCalled();expect(t.queue.expiredPrefills).not.toHaveBeenCalled();expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('does not mark a partially scanned upload missing when time runs out',async()=>{
    const t=subject();let available=true;t.drive.findProtectedUploads.mockResolvedValue(['candidate-1','candidate-2']);
    t.drive.downloadFile.mockImplementation(async()=>{available=false;return Buffer.from('different');});
    await t.service.recoverQueuedUploads(()=>available);
    expect(t.drive.downloadFile).toHaveBeenCalledTimes(1);expect(t.queue.patch).not.toHaveBeenCalled();expect(t.queue.bindUpload).not.toHaveBeenCalled();
  });
  it('continues cleanup after a recoverable upload failure',async()=>{
    const t=subject();t.service.logger={warn:jest.fn()};t.drive.ensureIntakeStaging.mockRejectedValue(new Error('Drive unavailable'));
    t.queue.expiredPrefills.mockResolvedValue([t.job]);t.queue.claimCleanup=jest.fn(async j=>j);t.service.cleanupQueuedPrefill=jest.fn();
    await t.service.recoverQueuedUploads(()=>true);expect(t.service.cleanupQueuedPrefill).toHaveBeenCalledTimes(1);
  });
  it.each(['foreign-tag','foreign-folder','shared','changed-hash'])('maintenance retains temporary files failing %s',async reason=>{
    const t=subject();Object.assign(t.job,{purpose:'FORM_FILL',drive_file_id:'file',context_json:{temporaryUpload:true}});
    t.queue.unfinishedUploads.mockResolvedValue([]);t.queue.expiredPrefills.mockResolvedValue([t.job]);t.queue.claimCleanup=jest.fn(async j=>j);
    t.drive.getIntakeFileMetadata.mockResolvedValue({parents:[reason==='foreign-folder'?'foreign':'temp'],appProperties:{keepintaxProtectedOperation:reason==='foreign-tag'?'foreign':'id'}});
    if(reason==='shared')t.queue.query.mockResolvedValue([{reason:'document'}]);
    if(reason==='changed-hash')t.drive.downloadFile.mockResolvedValue(Buffer.from('changed'));
    await t.service.recoverQueuedUploads(()=>true);expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('maintenance deletes only the existing owned tagged unreferenced hash-matching temporary file',async()=>{
    const t=subject();Object.assign(t.job,{purpose:'FORM_FILL',drive_file_id:'file',context_json:{temporaryUpload:true}});
    t.queue.unfinishedUploads.mockResolvedValue([]);t.queue.expiredPrefills.mockResolvedValue([t.job]);t.queue.claimCleanup=jest.fn(async j=>j);
    t.drive.getIntakeFileMetadata.mockResolvedValue({parents:['temp'],appProperties:{keepintaxProtectedOperation:'id'}});t.drive.deleteIntakeFile.mockResolvedValue('DELETED');
    await t.service.recoverQueuedUploads(()=>true);expect(t.drive.deleteIntakeFile).toHaveBeenCalledWith('file');expect(t.queue.finishCleanup).toHaveBeenCalledWith(t.job,'DONE');expect(t.service.documentProcessor.extract).not.toHaveBeenCalled();
  });
});

describe('tasks handoff for both connected mailbox providers',()=>{
 it.each(['GMAIL','OUTLOOK'])('enqueues %s only after its shared handoff commits',async provider=>{
  process.env.DOCUMENT_AI_DISPATCH_MODE='tasks';const t=subject();let committed=false;
  t.queue.dispatch=jest.fn(async()=>{expect(committed).toBe(true);return false;});
  t.service.emailStore.transaction=async(fn:any)=>{const result=await fn({transactionIdentity:'handoff'});expect(t.queue.dispatch).not.toHaveBeenCalled();committed=true;return result;};
  const work:any={id:17,provider,firebase_id:'owner',business_number:'biz',content_hash:hash,filename:'mock.png',mime_type:'image/png',drive_file_id:'file',drive_folder_id:'inbox'};
  await t.service.queueEmailWork(work,'lease');expect(t.queue.dispatch).toHaveBeenCalledWith('id');expect(work.email_work_state).toBe('AI_QUEUED');expect(t.service.documentProcessor.extract).not.toHaveBeenCalled();
 });
 it('rolled back mailbox handoff never calls Cloud Tasks',async()=>{
  process.env.DOCUMENT_AI_DISPATCH_MODE='tasks';const t=subject();t.queue.dispatch=jest.fn();
  t.service.emailStore.transaction=async(fn:any)=>{await fn({transactionIdentity:'handoff'});throw Error('commit failed');};
  await expect(t.service.queueEmailWork({id:17,firebase_id:'owner',business_number:'biz',content_hash:hash,filename:'mock.png',mime_type:'image/png',drive_file_id:'file',drive_folder_id:'inbox'},'lease')).rejects.toThrow('commit failed');expect(t.queue.dispatch).not.toHaveBeenCalled();
 });
});

it('keeps the saved result without resending the original PDF if rendering fails', async () => {
  const {job, service, queue} = subject();
  const originalPdfResult = { invoices:null, technicalCode:'DOCUMENT_ANALYSIS_INVALID_AMOUNT' };
  Object.assign(job, {provider:'openai', mime_type:'application/pdf', drive_file_id:'file',
    context_json:{automaticPdfRetry:true, renderPdf:true, originalPdfResult}});
  service.protectedPdf = {inspection:{inspect:jest.fn().mockResolvedValue({kind:'readable', pages:6})}};
  service.buildExtractionCatalog = jest.fn().mockResolvedValue([]);
  service.documentProcessor.estimatePromptTokens = () => 100;
  service.logger = {warn:jest.fn()};
  const input = await service.prepareQueuedAnalysis(job, {pdfPageTokens:200,imageTokens:300});
  expect(input.cached).toEqual(originalPdfResult);
  expect(input.renderedPages).toBeUndefined();
  expect(queue.reusableResult).not.toHaveBeenCalled();
  expect(service.logger.warn).toHaveBeenCalledWith(expect.stringContaining('PDF_RENDER_LIMIT'));
});
