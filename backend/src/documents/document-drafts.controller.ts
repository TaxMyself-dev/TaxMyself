import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { SubscriptionGuard } from '../guards/subscription.guard';
import { RequireModule } from '../decorators/require-module.decorator';
import { RequiredDelegationScope } from '../decorators/required-delegation-scope.decorator';
import { DelegationScope } from '../delegation/delegation.entity';
import { ModuleName } from '../enum';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { DocumentDraftsService } from './document-drafts.service';
import { SaveDocumentDraftDto } from './dtos/document-draft.dto';

@Controller('documents/drafts')
@RequireModule(ModuleName.INVOICES)
@UseGuards(FirebaseAuthGuard, SubscriptionGuard)
@UsePipes(new ValidationPipe({transform: true, whitelist: true, forbidNonWhitelisted: true}))
export class DocumentDraftsController {
  constructor(private readonly drafts: DocumentDraftsService) {}

  @Post()
  @RequiredDelegationScope(DelegationScope.DOCUMENTS_WRITE)
  create(@Req() request: AuthenticatedRequest, @Body() dto: SaveDocumentDraftDto) {
    return this.drafts.create(request.user?.firebaseId, request.user?.actorFirebaseId || request.user?.firebaseId, dto);
  }
  @Get()
  @RequiredDelegationScope(DelegationScope.DOCUMENTS_READ)
  list(@Req() request: AuthenticatedRequest, @Query('businessNumber') business: string) {
    return this.drafts.list(request.user?.firebaseId, business);
  }
  @Get(':id')
  @RequiredDelegationScope(DelegationScope.DOCUMENTS_READ)
  get(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number, @Query('businessNumber') business: string) {
    return this.drafts.get(request.user?.firebaseId, business, id);
  }
  @Patch(':id')
  @RequiredDelegationScope(DelegationScope.DOCUMENTS_WRITE)
  update(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number, @Body() dto: SaveDocumentDraftDto) {
    return this.drafts.update(request.user?.firebaseId, request.user?.actorFirebaseId || request.user?.firebaseId, id, dto);
  }
  @Delete(':id')
  @RequiredDelegationScope(DelegationScope.DOCUMENTS_WRITE)
  remove(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number,
    @Query('businessNumber') business: string, @Query('version', ParseIntPipe) version: number) {
    return this.drafts.remove(request.user?.firebaseId, business, id, version);
  }
}
