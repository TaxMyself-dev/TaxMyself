import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { Documents } from '../../documents/documents.entity';
import { DocumentStatusType, DocumentType } from '../../enum';
import { ShaamInvoiceAllocationAttempt } from '../entities/shaam-invoice-allocation-attempt.entity';
import { ShaamInvoiceAllocationAttemptState as State } from '../entities/shaam.enums';
import { ShaamInvoiceAllocationResolutionAction as ResolutionAction } from '../entities/shaam.enums';
import { ShaamAllocationOrchestratorService } from './shaam-allocation-orchestrator.service';

describe('ShaamAllocationOrchestratorService', () => {
  const document: any = {
    id: 10,
    issuerBusinessNumber: '123456789',
    recipientId: '987654321',
    docNumber: '20000',
    docType: DocumentType.TAX_INVOICE,
    generalDocIndex: '100001',
    docStatus: DocumentStatusType.PENDING_ALLOCATION,
    allocationNum: null,
    sumBefDisBefVat: 100,
    disSum: 0,
    sumAftDisBefVAT: 100,
    vatSum: 18,
    sumAftDisWithVAT: 118,
    docDate: '2026-10-21',
    issueDate: '2026-10-21',
  };

  function setup(latest: any = null) {
    const testDocument = { ...document, allocationNum: null };
    let currentAttempt: any = latest;
    const documentsRepo = { findOne: jest.fn().mockResolvedValue(testDocument) };
    const attemptsRepo = {
      findOne: jest.fn().mockImplementation(() => Promise.resolve(currentAttempt)),
      find: jest.fn(),
      save: jest.fn().mockImplementation(async (value) => {
        currentAttempt = value;
        return value;
      }),
    };
    let nextAttemptId = 55;
    const txDocumentsRepo = {
      update: jest.fn(async (_, changes) => Object.assign(testDocument, changes)),
      findOne: jest.fn().mockResolvedValue(testDocument),
      save: jest.fn().mockResolvedValue(testDocument),
    };
    const txAttemptsRepo = {
      findOne: jest.fn().mockImplementation(() => Promise.resolve(currentAttempt)),
      create: jest.fn().mockImplementation((value) => value),
      save: jest.fn().mockImplementation(async (value) => {
        if (!value.id) value.id = nextAttemptId++;
        currentAttempt = value;
        return value;
      }),
    };
    const manager = {
      getRepository: jest.fn().mockImplementation((entity) =>
        entity === Documents ? txDocumentsRepo : txAttemptsRepo),
    };
    const dataSource = {
      transaction: jest.fn().mockImplementation((callback) => callback(manager)),
    };
    const invoices = { submitApproval: jest.fn() };
    const documentsService = { finalizeAllocation: jest.fn().mockResolvedValue({ success: true, docNumber: '20000' }) };
    const service = new ShaamAllocationOrchestratorService(
      documentsRepo as any, attemptsRepo as any, dataSource as any,
      invoices as any, documentsService as any,
    );
    return { txAttemptsRepo, service, testDocument, invoices, documentsService, attemptsRepo, txDocumentsRepo, getAttempt: () => currentAttempt };
  }

  it('persists the attempt before Approval and stores success before local finalization', async () => {
    const ctx = setup();
    ctx.invoices.submitApproval.mockResolvedValue({
      status: 200,
      approved: true,
      confirmation_number: '123456789',
    });

    await ctx.service.requestAndFinalize('token', 'owner', 'actor', '123456789', '20000', DocumentType.TAX_INVOICE);

    expect(ctx.invoices.submitApproval).toHaveBeenCalledTimes(1);
    expect(ctx.txDocumentsRepo.save).toHaveBeenCalledWith(expect.objectContaining({ allocationNum: '123456789' }));
    expect(ctx.getAttempt().state).toBe(State.APPROVED);
    expect(ctx.getAttempt().providerHttpStatus).toBe(200);
    expect(ctx.documentsService.finalizeAllocation).toHaveBeenCalledTimes(1);
  });

  it('marks a timeout unknown and blocks automatic replay', async () => {
    const ctx = setup();
    ctx.invoices.submitApproval.mockRejectedValue(new HttpException('timeout', HttpStatus.REQUEST_TIMEOUT));

    await expect(ctx.service.requestAndFinalize('token', 'owner', 'actor', '123456789', '20000', DocumentType.TAX_INVOICE))
      .rejects.toMatchObject({ status: 409 });

    expect(ctx.getAttempt().state).toBe(State.UNKNOWN_OUTCOME);
    expect(ctx.documentsService.finalizeAllocation).not.toHaveBeenCalled();
  });

  it('treats a malformed 2xx response as unknown rather than rejected', async () => {
    const ctx = setup();
    ctx.invoices.submitApproval.mockResolvedValue({ status: 200, message: 'unexpected shape' });

    await expect(ctx.service.requestAndFinalize('token', 'owner', 'actor', '123456789', '20000', DocumentType.TAX_INVOICE))
      .rejects.toMatchObject({ status: 409 });
    expect(ctx.getAttempt().state).toBe(State.UNKNOWN_OUTCOME);
    expect(ctx.documentsService.finalizeAllocation).not.toHaveBeenCalled();
  });

  it('does not call Approval while an existing lease is active', async () => {
    const ctx = setup({
      id: 9, documentId: document.id, attemptNumber: 1,
      requestId: 'request-id', state: State.PROCESSING,
      payloadSha256: 'irrelevant', leaseExpiresAt: new Date(Date.now() + 60000),
    });

    await expect(ctx.service.requestAndFinalize('token', 'owner', 'actor', '123456789', '20000', DocumentType.TAX_INVOICE))
      .rejects.toMatchObject({ status: 409 });
    expect(ctx.invoices.submitApproval).not.toHaveBeenCalled();
  });

  it('records admin evidence before permitting an exact retry', async () => {
    const ctx = setup({
      id: 9, documentId: document.id, attemptNumber: 1,
      requestId: 'request-id', state: State.UNKNOWN_OUTCOME,
    });

    await expect(ctx.service.resolveUnknown(9, 'admin', {
      action: ResolutionAction.CONFIRMED_NOT_ACCEPTED,
      evidenceReference: 'tax-support:123',
    })).resolves.toEqual({ state: State.SAFE_TO_RETRY });
    expect(ctx.getAttempt()).toEqual(expect.objectContaining({
      state: State.SAFE_TO_RETRY,
      resolutionEvidence: 'tax-support:123',
      resolvedByFirebaseId: 'admin',
    }));
  });

  it('stores an externally verified allocation in the admin transaction', async () => {
    const ctx = setup({
      id: 9, documentId: document.id, attemptNumber: 1,
      requestId: 'request-id', state: State.UNKNOWN_OUTCOME,
    });

    await expect(ctx.service.resolveUnknown(9, 'admin', {
      action: ResolutionAction.CONFIRMED_APPROVED,
      evidenceReference: 'tax-support:124',
      allocationNumber: '444555666',
    })).resolves.toEqual({ state: State.APPROVED_MANUAL });
    expect(ctx.txDocumentsRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ allocationNum: '444555666' }),
    );
  });
  const submit = (ctx: ReturnType<typeof setup>) => ctx.service.requestAndFinalize(
    'synthetic', 'owner', 'actor', document.issuerBusinessNumber, document.docNumber, document.docType);
  const status = (ctx: ReturnType<typeof setup>, admin = false) => ctx.service.getStatus(
    document.issuerBusinessNumber, document.docNumber, document.docType, admin);

  async function rejectedRecipient() {
    const ctx = setup();
    Object.assign(ctx.testDocument, { recipientId: '012345675', recipientName: 'Test', journalEntryId: 13,
      docType: DocumentType.TAX_INVOICE_RECEIPT });
    ctx.invoices.submitApproval.mockRejectedValueOnce(new HttpException({
      errors: [{ param: 'customer_vat_number' }],
    }, 400));
    await expect(submit(ctx)).rejects.toThrow();
    const correction = { rejectedRequestId: ctx.getAttempt().requestId, recipientId: '012345674', confirmed: true };
    const correct = () => ctx.service.requestAndFinalize('token', 'owner', 'owner', document.issuerBusinessNumber,
      document.docNumber, ctx.testDocument.docType, correction);
    return { ctx, correction, correct };
  }

  it('records the old identity and retries the same invoice receipt once, including a legacy validation refusal', async () => {
    const { ctx, correct } = await rejectedRecipient();
    Object.assign(ctx.getAttempt(), { failureCategory: 'validation', providerErrorCode: null });
    expect((await status(ctx)).canCorrectRecipient).toBe(true);
    ctx.invoices.submitApproval.mockResolvedValueOnce({ approved: true, status: 200, confirmation_number: '123456789' });
    await correct();
    const calls = ctx.invoices.submitApproval.mock.calls;
    expect(calls[1][1]).toEqual({ ...calls[0][1], customer_vat_number: 12345674 });
    expect(ctx.getAttempt()).toMatchObject({
      correctedAttemptId: 55, previousRecipientId: '012345675', previousRecipientName: 'Test',
      portalRejectionConfirmed: true, actorFirebaseId: 'owner', id: 56,
    });
    expect(ctx.testDocument.recipientId).toBe('012345674');
    expect(ctx.txDocumentsRepo.update).toHaveBeenCalledWith(10, { recipientId: '012345674', recipientName: 'Test' });
    expect(ctx.testDocument.journalEntryId).toBe(13);
    expect(ctx.documentsService.finalizeAllocation).toHaveBeenCalledTimes(1);
    await expect(correct()).rejects.toThrow();
    expect(ctx.invoices.submitApproval).toHaveBeenCalledTimes(2);
  });

  it('blocks changed, ambiguous, stale, unrelated or incomplete corrections before writing or sending', async () => {
    for (const [target, change] of [
      ['attempt', { state: State.UNKNOWN_OUTCOME }], ['attempt', { state: State.PROCESSING }],
      ['attempt', { providerErrorCode: ':invoice_date' }], ['attempt', { failureCategory: 'local_amount_mismatch' }],
      ['doc', { journalEntryId: null }], ['doc', { file: 'issued' }], ['doc', { disSum: 2 }],
      ['input', { rejectedRequestId: 'stale' }], ['input', { confirmed: false }], ['input', { recipientId: '012345675' }],
    ] as const) {
      const { ctx, correct, correction } = await rejectedRecipient();
      Object.assign(target === 'attempt' ? ctx.getAttempt() : target === 'doc' ? ctx.testDocument : correction, change);
      await expect(correct()).rejects.toThrow();
      expect(ctx.txAttemptsRepo.create).toHaveBeenCalledTimes(1);
      expect(ctx.txDocumentsRepo.update).not.toHaveBeenCalled();
      expect(ctx.invoices.submitApproval).toHaveBeenCalledTimes(1);
    }
  });

  it('links successive corrections and keeps identities out of status and admin history', async () => {
    const { ctx, correct, correction } = await rejectedRecipient();
    const original = ctx.getAttempt();
    expect(original).toMatchObject({ correctedAttemptId: null, previousRecipientId: null,
      previousRecipientName: null, portalRejectionConfirmed: null });
    Object.assign(correction, { recipientName: 'First correction' });
    ctx.invoices.submitApproval.mockRejectedValueOnce(new HttpException({
      errors: [{ param: 'customer_vat_number' }],
    }, 400));
    await expect(correct()).rejects.toMatchObject({ status: 400 });
    const first = ctx.getAttempt();
    expect(first).toMatchObject({ correctedAttemptId: original.id, previousRecipientName: 'Test' });
    Object.assign(correction, { rejectedRequestId: first.requestId, recipientId: '123456782', recipientName: 'Final' });
    ctx.invoices.submitApproval.mockResolvedValueOnce({ approved: true, status: 200, confirmation_number: '123456789' });
    await correct();
    expect(ctx.getAttempt()).toMatchObject({ correctedAttemptId: first.id,
      previousRecipientId: '012345674', previousRecipientName: 'First correction' });
    expect(ctx.testDocument).toMatchObject({ recipientId: '123456782', recipientName: 'Final' });
    ctx.attemptsRepo.find.mockResolvedValue([ctx.getAttempt(), first, original]);
    for (const admin of [true, false]) {
      expect(JSON.stringify(await status(ctx, admin))).not.toMatch(/previousRecipient|01234567|First correction|123456782/);
    }
  });

  it('does not submit or edit the invoice if storing the retry fails', async () => {
    const { ctx, correct } = await rejectedRecipient();
    ctx.txAttemptsRepo.save.mockRejectedValueOnce(new Error('duplicate correction'));
    await expect(correct()).rejects.toThrow('duplicate correction');
    expect(ctx.txDocumentsRepo.update).not.toHaveBeenCalled();
    expect(ctx.invoices.submitApproval).toHaveBeenCalledTimes(1);
  });

  it('blocks a contradictory refusal containing an allocation number', async () => {
    const ctx = setup();
    ctx.invoices.submitApproval.mockResolvedValue({ approved: false, confirmation_number: '123456789',
      errors: [{ param: 'customer_vat_number' }], status: 200 });
    await expect(submit(ctx)).rejects.toMatchObject({ status: 409 });
    expect(ctx.getAttempt().state).toBe(State.UNKNOWN_OUTCOME);
    expect((await status(ctx)).canCorrectRecipient).toBe(false);
  });

  it('does not replay a correction after a timeout', async () => {
    const { ctx, correct } = await rejectedRecipient();
    ctx.invoices.submitApproval.mockRejectedValueOnce(new Error('timeout'));
    await expect(correct()).rejects.toThrow();
    expect(ctx.getAttempt().state).toBe(State.UNKNOWN_OUTCOME);
    await expect(correct()).rejects.toThrow();
    expect(ctx.invoices.submitApproval).toHaveBeenCalledTimes(2);
    expect(ctx.documentsService.finalizeAllocation).not.toHaveBeenCalled();
  });

  it('returns the same safe detail immediately and on reload without enabling retries', async () => {
    const ctx = setup();
    ctx.invoices.submitApproval.mockRejectedValue(new HttpException({
      errors: [{ code: '434', field: 'invoice_date', message: 'PrivateMarker' }],
    }, 400));
    const detail = { state: State.VALIDATION_FAILED, providerValidation: true, field: 'invoice_date', code: '434',
      requestId: expect.any(String), submittedAt: expect.any(Date) };
    await expect(submit(ctx)).rejects.toMatchObject({ status: 400, response: { allocation: detail } });
    expect(await status(ctx)).toMatchObject({ ...detail, canRequest: false });
    expect(ctx.attemptsRepo.find).not.toHaveBeenCalled();
    expect(JSON.stringify(ctx.getAttempt())).not.toContain('PrivateMarker');
    await expect(submit(ctx)).rejects.toMatchObject({ status: 409 });
    expect(ctx.invoices.submitApproval).toHaveBeenCalledTimes(1);
  });

  it('limits history to the selected document and drops opaque historical codes', async () => {
    const ctx = setup({ state: State.REJECTED, providerErrorCode: 'PrivateMarker' });
    ctx.attemptsRepo.find.mockResolvedValue([ctx.getAttempt()]);
    const result = await status(ctx, true);
    expect(ctx.attemptsRepo.find).toHaveBeenCalledWith({
      where: { documentId: document.id }, order: { attemptNumber: 'DESC' }, take: 5,
    });
    expect(result.history[0]).toMatchObject({ state: State.REJECTED, code: null, field: null });
    expect(JSON.stringify(result)).not.toContain('PrivateMarker');
  });

  it('identifies local validation before a provider attempt', async () => {
    const ctx = setup();
    ctx.testDocument.recipientId = '';
    await expect(submit(ctx)).rejects.toMatchObject({
      response: { allocation: { state: 'LOCAL_VALIDATION', field: 'customer_vat_number' } },
    });
    expect(await status(ctx)).toMatchObject({ state: 'NEVER_SENT', field: 'customer_vat_number' });
    expect(ctx.invoices.submitApproval).not.toHaveBeenCalled();
  });

  it('distinguishes local completion failure after approval', async () => {
    const ctx = setup();
    ctx.invoices.submitApproval.mockResolvedValue({ status: 200, approved: true, confirmation_number: '1' });
    ctx.documentsService.finalizeAllocation.mockRejectedValue(new Error('PrivateMarker'));
    await expect(submit(ctx)).rejects.toMatchObject({
      response: { allocation: { state: 'ALLOCATED_LOCAL_FINALIZATION_PENDING' } },
    });
    expect(ctx.getAttempt().state).toBe(State.APPROVED);
  });
  it('keeps local amount failures terminal without attributing an HTTP status to SHAAM', async () => {
    const ctx = setup();
    ctx.invoices.submitApproval.mockRejectedValue(new BadRequestException({ code: 'LOCAL_AMOUNT_MISMATCH' }));
    await expect(submit(ctx)).rejects.toMatchObject({ status: 400 });
    expect(await status(ctx)).toMatchObject({ state: State.VALIDATION_FAILED, localAmountMismatch: true, canRequest: false });
    expect(ctx.getAttempt().providerHttpStatus).toBeNull();
  });
  it('identifies a provider 400 even when every error field is unrecognized', async () => {
    const ctx = setup();
    ctx.invoices.submitApproval.mockRejectedValue(new BadRequestException({ errors: [{ code: 'PrivateMarker' }] }));
    await expect(submit(ctx)).rejects.toMatchObject({ status: 400 });
    expect(await status(ctx)).toMatchObject({ providerValidation: true, code: null, field: null });
  });
});
