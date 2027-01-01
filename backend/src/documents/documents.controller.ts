import { usesAllocationDraft } from './allocation-draft';
import { DocumentRetryService } from '../email-intake/document-retry.service';
import { measurePdfStage } from './pdf/pdf-diagnostics';
import { ProtectedPdfService } from '../protected-pdf/protected-pdf.service';
import { Optional } from '@nestjs/common';
import { ForbiddenException, BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req, Res, UploadedFile, UploadedFiles, UseGuards, UseInterceptors, UsePipes, ValidationPipe, } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ArchiveDocumentClassification, DocumentType, DocumentStatusType, ModuleName } from 'src/enum';
import { DocumentsService } from './documents.service';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import { onboardingDemoKey } from '../demo-data/onboarding/access';
import { FirebaseAuthGuard } from 'src/guards/firebase-auth.guard';
import { SubscriptionGuard } from 'src/guards/subscription.guard';
import { RequireModule } from 'src/decorators/require-module.decorator';
import { RequiredDelegationScope } from 'src/decorators/required-delegation-scope.decorator';
import { DelegationScope } from 'src/delegation/delegation.entity';
import { CreateDocDto } from './dtos/create-doc.dto';
import { AllowRepresentedClientOperation } from 'src/decorators/allow-represented-client-submission.decorator';



@Controller('documents')
@RequireModule(ModuleName.INVOICES)
@UseGuards(FirebaseAuthGuard, SubscriptionGuard)
export class DocumentsController {
  constructor(
    private readonly documentsService: DocumentsService,
    @Optional() private readonly protectedPdf?: ProtectedPdfService,
    @Optional() private readonly documentRetry?: DocumentRetryService,
  ) { }

  @Post('me/manual-review')
  async prepareManualReview(@Req() request:AuthenticatedRequest,@Body() body:{businessNumber?:string;fileId?:string}){
    const user=request.user;
    if(!user?.firebaseId||request.isDelegatedAccess||request.isAdminImpersonation||(user.actorFirebaseId&&user.actorFirebaseId!==user.firebaseId))throw new ForbiddenException('Only the owner can prepare manual review');
    if(!this.documentRetry)throw new BadRequestException('Manual review unavailable');
    return this.documentRetry.prepareManualReview(user.firebaseId,body?.businessNumber,body?.fileId);
  }
  @Post('me/retry-processing')
  async retryProcessing(@Req() request: AuthenticatedRequest, @Body() body: { businessNumber?: string; fileIds?: unknown; freshAnalysis?: boolean }) {
    const user=request.user;
    if (!user?.firebaseId || request.isDelegatedAccess || request.isAdminImpersonation ||
        (user.actorFirebaseId && user.actorFirebaseId!==user.firebaseId)) throw new ForbiddenException('Only the document owner can retry processing');
    if (!this.documentRetry) throw new BadRequestException('Document retry unavailable');
    if(body?.freshAnalysis===true) return this.documentRetry.retryFiles(user.firebaseId,body.businessNumber,body.fileIds,true);
    return this.documentRetry.retryFiles(user.firebaseId,body?.businessNumber,body?.fileIds);
  }

  @Post('me/retry-processing/status')
  async retryProcessingStatus(@Req() request: AuthenticatedRequest, @Body() body: { businessNumber?: string; identities?: unknown }) {
    const user=request.user;
    if (!user?.firebaseId || request.isDelegatedAccess || request.isAdminImpersonation || (user.actorFirebaseId && user.actorFirebaseId!==user.firebaseId)) throw new ForbiddenException('Only the document owner can follow processing');
    if (!this.documentRetry) throw new BadRequestException('Document retry unavailable');
    return this.documentRetry.retryStatuses(user.firebaseId,body?.businessNumber,body?.identities);
  }

  @Post('me/protected/:documentId/replacement')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  @AllowRepresentedClientOperation()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  async replaceProtectedPdf(@Req() request: AuthenticatedRequest, @Param('documentId', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { businessNumber?: string; idempotencyKey?: string; confirmed?: string }) {
    const owner = request.user?.firebaseId;
    if (!owner || !this.protectedPdf) throw new BadRequestException('Protected document handling unavailable');
    return this.protectedPdf.replace(owner, request.user.actorFirebaseId || owner, body?.businessNumber?.trim(), id, body?.idempotencyKey, body?.confirmed === 'true', file);
  }

  @Get('me/protected/:documentId/history')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  @AllowRepresentedClientOperation()
  async protectedPdfHistory(@Req() request: AuthenticatedRequest, @Param('documentId', ParseIntPipe) id: number,
    @Query('businessNumber') business: string) {
    if (!request.user?.firebaseId || !this.protectedPdf) throw new BadRequestException('Protected document handling unavailable');
    return this.protectedPdf.history(request.user.firebaseId, business?.trim(), id);
  }

  @Post('me/protected/:documentId/retry-delivery')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  @AllowRepresentedClientOperation()
  async retryProtectedDelivery(@Req() request: AuthenticatedRequest, @Param('documentId', ParseIntPipe) id: number,
    @Body() body: { businessNumber?: string }) {
    if (!request.user?.firebaseId || !this.protectedPdf) throw new BadRequestException('Protected document handling unavailable');
    await this.protectedPdf.retryDelivery(request.user.firebaseId, body?.businessNumber?.trim(), id);
    return { queued: true };
  }


  @Post('preload-pdf')
  async preloadPdf(@Req() request: AuthenticatedRequest, @Body() body: { issuerBusinessNumber?: string }) {
    const business = body?.issuerBusinessNumber;
    if (!request.user?.firebaseId || typeof business !== 'string' || !business.trim() || business.length > 32)
      throw new BadRequestException('issuerBusinessNumber is required');
    await this.documentsService.preloadPdf(business.trim(), request.user.firebaseId);
    return { accepted: true };
  }

  @Get('get-docs')
  async getFilteredDocs(
    @Req() request: AuthenticatedRequest,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('docType') docType?: DocumentType,
    @Query('issuerBusinessNumber') issuerBusinessNumber?: string,
  ) {

    if (!issuerBusinessNumber) {
      throw new BadRequestException('issuerBusinessNumber is required');
    }

    const firebaseId = request.user?.firebaseId;
    return this.documentsService.getDocuments(issuerBusinessNumber, firebaseId, startDate, endDate, docType);
  }

  @Get('get-doc-lines')
  async getDocLines(
    @Query('issuerBusinessNumber') issuerBusinessNumber: string,
    @Query('docNumber') docNumber: string,
    @Req() request: AuthenticatedRequest
  ) {
    return this.documentsService.getDocLinesByDocNumber(issuerBusinessNumber, docNumber);
  }

  @Get('get-doc-details')
  getDocDetails(
    @Query('issuerBusinessNumber') issuerBusinessNumber: string,
    @Query('docNumber') docNumber: string,
    @Query('docType') docType: DocumentType,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.documentsService.getDocDetails(request.user.firebaseId, issuerBusinessNumber, docNumber, docType);
  }


  @Get('get-setting-doc-by-type/:typeDoc')
  async getSettingDocByType(
    @Param('typeDoc') typeDoc: DocumentType,
    @Query('issuerBusinessNumber') issuerBusinessNumber: string,
    @Req() request: AuthenticatedRequest
  ) {
    const userId = request.user?.firebaseId;

    try {
      if (typeDoc !== DocumentType.GENERAL) {
        if (!issuerBusinessNumber || !issuerBusinessNumber.trim()) {
          throw new BadRequestException('issuerBusinessNumber is required');
        }
      }
      return await this.documentsService.getCurrentIndexes(
        userId, typeDoc, issuerBusinessNumber, this.isNumberingOwner(request),
      );
    } catch (error) {
      throw error;
    }
  }


  @Get('initial-number-settings')
  getInitialNumberSettings(
    @Req() request: AuthenticatedRequest,
    @Query('issuerBusinessNumber') businessNumber: string,
  ) {
    return this.documentsService.getInitialNumberSettings(this.numberingOwner(request), businessNumber);
  }

  @Patch('initial-number-settings')
  saveInitialNumbers(
    @Req() request: AuthenticatedRequest,
    @Body() body: { issuerBusinessNumber?: string; changes?: unknown },
  ) {
    return this.documentsService.saveInitialNumbers(
      this.numberingOwner(request), body?.issuerBusinessNumber, body?.changes,
    );
  }

  private isNumberingOwner(request: AuthenticatedRequest): boolean {
    const user = request.user;
    return !!user?.firebaseId && !request.isDelegatedAccess && !request.isAdminImpersonation &&
      (!user.actorFirebaseId || user.actorFirebaseId === user.firebaseId);
  }

  private numberingOwner(request: AuthenticatedRequest): string {
    if (!this.isNumberingOwner(request)) {
      throw new ForbiddenException('Only the business owner can manage document numbering');
    }
    return request.user.firebaseId;
  }

  @Post('setting-initial-index/:typeDoc')
  async setInitialDocDetails(
    @Param('typeDoc') typeDoc: DocumentType,
    @Body() body: any,
    @Req() request: AuthenticatedRequest
  ) {
    const userId = request.user?.firebaseId;
    const initialIndex = Number(body.initialIndex);
    const issuerBusinessNumber: string = body.issuerBusinessNumber;

    if (typeof initialIndex !== 'number' || isNaN(initialIndex)) {
      throw new BadRequestException('initialIndex must be a valid number');
    }

    if (!issuerBusinessNumber || !issuerBusinessNumber.trim()) {
      throw new BadRequestException('issuerBusinessNumber is required');
    }

    const docDetails = await this.documentsService.setInitialDocDetails(userId, typeDoc, initialIndex, issuerBusinessNumber);
    return docDetails;
  }


  @Post('create-doc')
  @UsePipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
    transformOptions: { enableImplicitConversion: true },
    skipMissingProperties: false,
    exceptionFactory: (errors) => {
      const errorDetails = errors.map(err => {
        const errorInfo: any = {
          property: err.property,
          constraints: err.constraints,
          value: err.value,
          valueType: typeof err.value
        };

        if (err.children && err.children.length > 0) {
          errorInfo.children = err.children.map(child => ({
            property: child.property,
            constraints: child.constraints,
            value: child.value,
            valueType: typeof child.value
          }));
        }

        return errorInfo;
      });

      console.error("❌ VALIDATION ERRORS:");
      console.error(JSON.stringify(errorDetails, null, 2));

      errorDetails.forEach((err, index) => {
        console.error(`  Error ${index + 1}:`);
        console.error(`    Property: ${err.property}`);
        console.error(`    Value: ${JSON.stringify(err.value)} (${err.valueType})`);
        console.error(`    Constraints:`, err.constraints);
        if (err.children) {
          console.error(`    Nested errors:`, err.children);
        }
      });

      return new BadRequestException({
        message: 'Validation failed',
        errors: errorDetails
      });
    }
  }))
  async createDoc(@Body() createDocDto: CreateDocDto, @Req() request: AuthenticatedRequest) {
    const userId = request.user?.firebaseId;
    const transformedData = await measurePdfStage('DTO_TRANSFORM', () => this.documentsService.transformDocumentData(createDocDto, userId));
    if (createDocDto.docData.docStatus === DocumentStatusType.PENDING_ALLOCATION &&
        usesAllocationDraft(createDocDto.docData.docType)) {
      return this.documentsService.stageAllocation(createDocDto, transformedData, userId,
        request.user.actorFirebaseId ?? userId);
    }
    const result = await this.documentsService.createDoc(transformedData, userId);
    return result;
  }


  @Post('preview-doc')
  @UsePipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
    transformOptions: { enableImplicitConversion: true },
    skipMissingProperties: false,
    exceptionFactory: (errors) => {
      const errorDetails = errors.map(err => {
        const errorInfo: any = {
          property: err.property,
          constraints: err.constraints,
          value: err.value,
          valueType: typeof err.value
        };

        if (err.children && err.children.length > 0) {
          errorInfo.children = err.children.map(child => ({
            property: child.property,
            constraints: child.constraints,
            value: child.value,
            valueType: typeof child.value
          }));
        }

        return errorInfo;
      });

      console.error("❌ VALIDATION ERRORS:");
      console.error(JSON.stringify(errorDetails, null, 2));

      errorDetails.forEach((err, index) => {
        console.error(`  Error ${index + 1}:`);
        console.error(`    Property: ${err.property}`);
        console.error(`    Value: ${JSON.stringify(err.value)} (${err.valueType})`);
        console.error(`    Constraints:`, err.constraints);
        if (err.children) {
          console.error(`    Nested errors:`, err.children);
        }
      });

      return new BadRequestException({
        message: 'Validation failed',
        errors: errorDetails
      });
    }
  }))
  async previewDoc(@Body() createDocDto: CreateDocDto, @Res() res: Response, @Req() request: AuthenticatedRequest) {
    const userId = request.user?.firebaseId;
    const transformedData = await measurePdfStage('DTO_TRANSFORM', () => this.documentsService.transformDocumentData(createDocDto, userId));
    const pdfBuffer = await this.documentsService.previewDoc(transformedData);
    res.setHeader('Content-Type', 'application/pdf');
    return res.send(pdfBuffer);
  }


  @Post('rollback')
  async rollback(@Body() body: { issuerBusinessNumber: string; generalDocIndex: string }) {
    const { issuerBusinessNumber, generalDocIndex } = body;
    return this.documentsService.rollbackDocumentAndIndexes(issuerBusinessNumber, generalDocIndex);
  }



  @Post('generate-multiple')
  async generateMultipleDocuments(@Body() body: { userId: string }) {
    return this.documentsService.generateMultipleDocs(body.userId);
  }

  @Post('finalize-allocation')
  async finalizeAllocation(
    @Body() body: { issuerBusinessNumber: string; docNumber: string; docType: DocumentType; allocationNum?: string | null },
    @Req() request: AuthenticatedRequest,
  ) {
    const userId = request.user?.firebaseId;
    const { issuerBusinessNumber, docNumber, docType } = body;
    if (!issuerBusinessNumber || !docNumber || !docType) {
      throw new BadRequestException('issuerBusinessNumber, docNumber and docType are required');
    }
    return this.documentsService.finalizeAllocation(userId, {
      issuerBusinessNumber,
      docNumber,
      docType,
      allocationNum: body.allocationNum ?? null,
    });
  }

  @Patch('update-status')
  async updateDocStatus(
    @Body() body: { issuerBusinessNumber: string; docNumber: string; docType: DocumentType; status: DocumentStatusType },
    @Req() request: AuthenticatedRequest
  ) {
    const { issuerBusinessNumber, docNumber, docType, status } = body;
    if (!issuerBusinessNumber || !docNumber || !docType || !status) {
      throw new BadRequestException('issuerBusinessNumber, docNumber, docType, and status are required');
    }
    return this.documentsService.updateDocStatus(issuerBusinessNumber, docNumber, docType, status);
  }

  @Post('save-draft')
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async saveDraft(
    @Body() createDocDto: CreateDocDto,
    @Req() request: AuthenticatedRequest
  ) {
    const userId = request.user?.firebaseId;
    const transformedData = await this.documentsService.transformDocumentData(createDocDto);
    const draft = await this.documentsService.saveDraft(userId, transformedData);
    return { success: true, draftId: draft.id };
  }

  @Get('load-draft')
  async loadDraft(
    @Query('issuerBusinessNumber') issuerBusinessNumber: string,
    @Query('docType') docType: DocumentType,
    @Req() request: AuthenticatedRequest
  ) {
    const userId = request.user?.firebaseId;
    if (!issuerBusinessNumber || !docType) {
      throw new BadRequestException('issuerBusinessNumber and docType are required');
    }
    const draft = await this.documentsService.loadDraft(userId, issuerBusinessNumber, docType);
    if (!draft) {
      return { exists: false };
    }
    return { exists: true, draft };
  }

  @Delete('delete-draft')
  async deleteDraft(
    @Query('issuerBusinessNumber') issuerBusinessNumber: string,
    @Query('docType') docType: DocumentType,
    @Req() request: AuthenticatedRequest
  ) {
    const userId = request.user?.firebaseId;
    if (!issuerBusinessNumber || !docType) {
      throw new BadRequestException('issuerBusinessNumber and docType are required');
    }
    await this.documentsService.deleteDraft(userId, issuerBusinessNumber, docType);
    return { success: true };
  }

  // =====================================================================
  // Drive-folder sync + OCR-extracted documents (Claude)
  // =====================================================================

  @Post('me/process-inbox')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  @AllowRepresentedClientOperation()
  async processMyInbox(
    @Req() request: AuthenticatedRequest,
    @Body() body: { businessNumber: string },
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    const businessNumber = body?.businessNumber?.trim();
    if (!businessNumber) throw new BadRequestException('businessNumber is required');
    return this.documentsService.processInboxForUser(firebaseId, businessNumber);
  }

  @Get('me/extracted/:documentId/file')
  async getExtractedDocumentFile(
    @Req() request: AuthenticatedRequest,
    @Param('documentId', ParseIntPipe) documentId: number,
    @Query('businessNumber') businessNumber: string,
    @Res() response: Response,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    if (!businessNumber?.trim()) throw new BadRequestException('businessNumber is required');
    const file = onboardingDemoKey(firebaseId)
      ? await this.documentsService.getExtractedDocumentFile(firebaseId, businessNumber.trim(), documentId, request)
      : await this.documentsService.getExtractedDocumentFile(firebaseId, businessNumber.trim(), documentId);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return response.send(file.buffer);
  }

  @Post('me/archive/:documentId')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  async archiveExtractedDoc(
    @Req() request: AuthenticatedRequest,
    @Param('documentId', ParseIntPipe) documentId: number,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    return this.documentsService.archiveDocument(firebaseId, documentId);
  }

  @Post('me/ocr-file')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  @AllowRepresentedClientOperation()
  @UseInterceptors(FileInterceptor('file', {limits:{fileSize:10*1024*1024,files:1}}))
  async ocrSingleFile(
    @Req() request: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { businessNumber?: string },
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    if (!file?.buffer) throw new BadRequestException('file is required');
    const businessNumber = body?.businessNumber?.trim();
    if (!businessNumber) throw new BadRequestException('businessNumber is required');
    return this.documentsService.ocrSingleFile(
      firebaseId,
      businessNumber,
      file.buffer,
      file.mimetype,
      file.originalname,
      request.user.actorFirebaseId || firebaseId,
    );
  }

  /** Drop one or more files straight into the business's Drive inbox/
   *  folder — no OCR, just storage. multipart/form-data with `files`
   *  (1..30) + `businessNumber` form field. */
  @Post('me/upload-to-inbox')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  @AllowRepresentedClientOperation()
  @UseInterceptors(
    FilesInterceptor('files', 30, { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async uploadFilesToInbox(
    @Req() request: AuthenticatedRequest,
    @UploadedFiles() files: Express.Multer.File[],
    @Body() body: { businessNumber?: string },
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    const businessNumber = body?.businessNumber?.trim();
    if (!businessNumber) throw new BadRequestException('businessNumber is required');
    if (!files?.length) throw new BadRequestException('At least one file is required');
    // multer/busboy decodes multipart headers as latin1 regardless of the
    // browser's actual UTF-8 filename bytes (no filename*= extended-param
    // support), so a Hebrew originalname arrives mojibake'd — re-decode it
    // as the UTF-8 it actually is. No-op for ASCII filenames. Same fix as
    // reports.controller.ts's upload-doc-to-tx.
    for (const file of files) {
      file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    }
    return this.documentsService.uploadFilesToInbox(firebaseId, businessNumber, files,request.user.actorFirebaseId||firebaseId);
  }

  @Get('me/analysis/:jobId')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  @AllowRepresentedClientOperation()
  async analysisStatus(@Req() request:AuthenticatedRequest,@Param('jobId') jobId:string,@Query('businessNumber') businessNumber:string){
    if(!request.user?.firebaseId||!businessNumber?.trim()||!/^[a-f0-9-]{36}$/i.test(jobId))throw new BadRequestException('Invalid analysis request');
    return this.documentsService.getAnalysisStatus(request.user.firebaseId,businessNumber.trim(),jobId);
  }

  @Get('me/catalog')
  async getMyCatalog(
    @Req() request: AuthenticatedRequest,
    @Query('businessNumber') businessNumber: string,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    if (!businessNumber?.trim()) {
      throw new BadRequestException('businessNumber query param required');
    }
    return this.documentsService.buildExtractionCatalog(firebaseId, businessNumber.trim());
  }

  @Get('me/review')
  async listMyReviewable(
    @Req() request: AuthenticatedRequest,
    @Query('businessNumber') businessNumber: string,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    if (!businessNumber?.trim()) {
      throw new BadRequestException('businessNumber query param required');
    }
    return this.documentsService.getReviewableForUser(firebaseId, businessNumber.trim());
  }

  @Get('me/archived')
  async listMyArchived(
    @Req() request: AuthenticatedRequest,
    @Query('businessNumber') businessNumber: string,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    if (!businessNumber?.trim()) {
      throw new BadRequestException('businessNumber query param required');
    }
    return this.documentsService.getArchivedForUser(
      firebaseId,
      businessNumber.trim(),
      !!request.isAdminImpersonation
        || (request.user?.role === 'agent'
          && (request.user?.delegationScopes ?? []).includes(DelegationScope.EXPENSES_APPROVE)),
    );
  }

  /** Change the business classification of a non-approved archive document.
   * Deletion remains a separate endpoint because it is a visibility flag. */
  @Patch('me/archived/:documentId/classification')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  async reclassifyMyArchivedDocument(
    @Req() request: AuthenticatedRequest,
    @Param('documentId', ParseIntPipe) documentId: number,
    @Body() body: { classification: ArchiveDocumentClassification; rejectionReason?: string | null },
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    if (!Object.values(ArchiveDocumentClassification).includes(body?.classification)) {
      throw new BadRequestException('classification is invalid');
    }
    if (body.rejectionReason != null && typeof body.rejectionReason !== 'string') {
      throw new BadRequestException('rejectionReason must be a string');
    }
    return this.documentsService.reclassifyArchivedDocument(
      firebaseId,
      documentId,
      body.classification,
      body.rejectionReason,
    );
  }

  /** Soft-delete an archived inbound expense document. The Drive file and
   *  accounting links remain intact. Accountants may do this for a delegated
   *  client as part of EXPENSES_APPROVE. */
  @Delete('me/archived/:documentId')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  async deleteMyArchivedDocument(
    @Req() request: AuthenticatedRequest,
    @Param('documentId', ParseIntPipe) documentId: number,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    return this.documentsService.deleteArchivedDocument(firebaseId, documentId);
  }

  /** Restore a soft-deleted archive document to its previous lifecycle
   * state. Uses the same delegated expense-management authority as delete. */
  @Patch('me/archived/:documentId/restore')
  @RequiredDelegationScope(DelegationScope.EXPENSES_APPROVE)
  async restoreMyArchivedDocument(
    @Req() request: AuthenticatedRequest,
    @Param('documentId', ParseIntPipe) documentId: number,
  ) {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new BadRequestException('Not authenticated');
    return this.documentsService.restoreArchivedDocument(firebaseId, documentId);
  }

}
