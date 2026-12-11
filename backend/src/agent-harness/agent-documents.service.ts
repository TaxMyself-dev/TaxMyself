import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BillingService } from '../billing/services/billing.service';
import { BusinessType, DocumentType, ModuleName } from '../enum';
import {
  Delegation,
  DelegationScope,
  DelegationStatus,
} from '../delegation/delegation.entity';
import { ClientsService } from '../clients/clients.service';
import { Clients } from '../clients/clients.entity';
import { CreateClientDto } from '../clients/create-client.dto';
import { DocumentDraftsService } from '../documents/document-drafts.service';
import { DocumentDraft } from '../documents/document-draft.entity';
import { AgentDomainService } from './agent-domain.service';
import type { AgentHarnessUser } from './agent-harness.service';
import { AgentDocumentOperation } from './agent-document-operation.entity';
import { AgentDraftInput, normalizeAgentDraft } from './agent-document-input';

@Injectable()
export class AgentDocumentsService {
  constructor(
    private readonly domain: AgentDomainService,
    private readonly data: DataSource,
    private readonly billing: BillingService,
    private readonly drafts: DocumentDraftsService,
    private readonly clients: ClientsService,
  ) {}
  forUser(user: AgentHarnessUser) {
    return {
      createClient: (input: any) => this.createClient(user, input),
      updateClient: (input: any) => this.updateClient(user, input),
      prepareDocumentDraft: (input: AgentDraftInput) =>
        this.prepare(user, input),
      saveDocumentDraft: (input: AgentDraftInput) => this.save(user, input),
      readDocumentDraft: (input: { businessNumber: string; draftId: number }) =>
        this.read(user, input),
    };
  }
  private async authorize(user: AgentHarnessUser, write: boolean) {
    await this.domain.assertAiAccess(user);
    await this.domain.assertAccessStillHolds(user);
    if (
      write &&
      user.actorFirebaseId !== user.firebaseId &&
      !user.isAdminImpersonation
    ) {
      const d = await this.data
        .getRepository(Delegation)
        .findOne({
          where: {
            agentId: user.actorFirebaseId,
            userId: user.firebaseId,
            status: DelegationStatus.ACTIVE,
          },
        });
      if (!d?.scopes?.includes(DelegationScope.DOCUMENTS_WRITE))
        throw new ForbiddenException('DOCUMENTS_WRITE required');
    }
    if (
      !(await this.billing.hasModuleAccess(
        user.firebaseId,
        ModuleName.INVOICES,
        user.isDelegatedAccess,
        user.isAdminImpersonation,
      ))
    )
      throw new ForbiddenException('INVOICES required');
  }
  private async once(
    user: AgentHarnessUser,
    operation: string,
    key: string,
    input: unknown,
    apply: (m: EntityManager) => Promise<any>,
  ) {
    if (!key || key.length > 200)
      throw new BadRequestException('Operation key required');
    const id = createHash('sha256')
      .update(
        JSON.stringify([user.actorFirebaseId, user.firebaseId, operation, key]),
      )
      .digest('hex');
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(input))
      .digest('hex');
    // The unique insert serializes concurrent replays. Mutation and receipt share one transaction.
    try {
      return await this.data.transaction(async (m) => {
        await m.insert(AgentDocumentOperation, { id, result: { fingerprint } });
        const result = await apply(m);
        await m.update(
          AgentDocumentOperation,
          { id },
          { result: { fingerprint, value: result } },
        );
        return result;
      });
    } catch (error) {
      if (error?.code !== 'ER_DUP_ENTRY') throw error;
      const prior = await this.data
        .getRepository(AgentDocumentOperation)
        .findOne({ where: { id } });
      if (!prior || prior.result.fingerprint !== fingerprint)
        throw new ConflictException('Operation changed; use a new request');
      await this.authorize(user, true);
      return prior.result.value;
    }
  }
  async createClient(user: AgentHarnessUser, input: any) {
    await this.authorize(user, true);
    const { business } = await this.domain.resolveBusiness(user, input.businessNumber);
    const scope = { userId: user.firebaseId, businessNumber: business.businessNumber };
    const fields: any = {};
    for (const k of ['name', 'id', 'phone', 'email', 'address'])
      if (input[k] != null)
        fields[k] =
          typeof input[k] === 'string' && k !== 'phone'
            ? input[k].trim()
            : input[k];
    const dto = plainToInstance(CreateClientDto, fields);
    if (
      !fields.name ||
      fields.name.length > 255 ||
      (fields.id && !/^\d{9}$/.test(fields.id)) ||
      Object.values(fields).some(
        (v) => typeof v !== 'string' || v.length > 255,
      ) ||
      (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) ||
      (await validate(dto)).length
    )
      throw new BadRequestException('Invalid customer details');
    return this.once(user, 'client', input.operationId, { ...fields, businessNumber: scope.businessNumber }, async (m) => {
      const repo = m.getRepository(Clients);
      if (
        await repo.findOne({
          where: { ...scope, name: fields.name },
        })
      )
        throw new ConflictException(
          'Customer name already exists in this business',
        );
      await this.authorize(user, true);
      await this.clients.addClient(dto, user.firebaseId, scope.businessNumber, m);
      const client = await repo.findOne({
        where: { ...scope, name: fields.name },
      });
      return { status: 'created', clientRowId: client.clientRowId, ...fields };
    });
  }
  async updateClient(user: AgentHarnessUser, input: any) {
    await this.authorize(user, true);
    const { business } = await this.domain.resolveBusiness(user, input.businessNumber);
    const scope = { userId: user.firebaseId, businessNumber: business.businessNumber };
    const allowed = ['name', 'id', 'phone', 'email', 'address'];
    const changes = input.changes;
    const expected = input.expected;
    if (!Number.isSafeInteger(input.clientRowId) || input.clientRowId < 1 ||
        !changes || typeof changes !== 'object' || Array.isArray(changes) ||
        !expected || typeof expected !== 'object' || Array.isArray(expected) ||
        !Object.keys(changes).length ||
        Object.keys(changes).some(k => !allowed.includes(k)) ||
        Object.keys(expected).some(k => !allowed.includes(k)))
      throw new BadRequestException('Invalid customer patch');
    const fields: any = {};
    for (const k of Object.keys(changes)) {
      if (typeof changes[k] !== 'string' || changes[k].length > 255 || typeof expected[k] !== 'string')
        throw new BadRequestException('Invalid customer patch');
      fields[k] = changes[k].trim();
    }
    const dto = plainToInstance(CreateClientDto, { name: 'validation', ...fields });
    if (('name' in fields && !fields.name) ||
        (fields.id && !/^\d{9}$/.test(fields.id)) ||
        (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) ||
        (await validate(dto)).length)
      throw new BadRequestException('Invalid customer details');
    return this.once(user, 'client-update', input.operationId,
      {businessNumber: scope.businessNumber, clientRowId: input.clientRowId, changes: fields, expected}, async m => {
        const repo = m.getRepository(Clients);
        const client = await repo.findOne({where: {...scope, clientRowId: input.clientRowId}, lock: {mode: 'pessimistic_write'}});
        if (!client) throw new ForbiddenException('Customer not owned');
        for (const k of Object.keys(fields))
          if ((client[k] ?? '') !== expected[k]) throw new ConflictException('Customer changed; reread and request approval again');
        if (fields.name && fields.name !== client.name && await repo.findOne({where: {...scope, name: fields.name}}))
          throw new ConflictException('Customer name already exists');
        await this.authorize(user, true);
        Object.assign(client, fields);
        const saved = await repo.save(client);
        return {status: 'updated', clientRowId: saved.clientRowId, name: saved.name, id: saved.id, phone: saved.phone, email: saved.email, address: saved.address};
      });
  }
  async prepare(user: AgentHarnessUser, input: AgentDraftInput) {
    await this.authorize(user, false);
    const { business } = await this.domain.resolveBusiness(
      user,
      input.businessNumber,
    );
    const client = input.clientRowId
      ? await this.data
          .getRepository(Clients)
          .findOne({
            where: { userId: user.firebaseId, businessNumber: business.businessNumber, clientRowId: input.clientRowId },
          })
      : null;
    if (input.clientRowId && !client)
      throw new ForbiddenException('Customer not owned');
    const draftInput = { ...input, docData: { ...input.docData } };
    if (
      [DocumentType.TAX_INVOICE, DocumentType.TRANSACTION_INVOICE].includes(
        input.docType,
      ) &&
      draftInput.docData.transferDetails === undefined &&
      business.transferDetails
    )
      draftInput.docData.transferDetails = business.transferDetails;
    const result = normalizeAgentDraft(
      draftInput,
      client,
      [BusinessType.EXEMPT, BusinessType.EXEMPT_PARTNERSHIP].includes(
        business.businessType,
      ),
    );
    await this.domain.assertAccessStillHolds(user);
    return {
      ...result,
      businessNumber: business.businessNumber,
      docType: input.docType,
      issued: false,
    };
  }
  async read(
    user: AgentHarnessUser,
    input: { businessNumber: string; draftId: number },
  ) {
    await this.authorize(user, false);
    const draft = await this.drafts.get(
      user.firebaseId,
      input.businessNumber,
      input.draftId,
    );
    await this.domain.assertAccessStillHolds(user);
    return {
      draftId: draft.id,
      version: draft.version,
      businessNumber: draft.businessNumber,
      docType: draft.docType,
      ...draft.payload,
      issued: false,
    };
  }
  async save(user: AgentHarnessUser, input: AgentDraftInput) {
    await this.authorize(user, true);
    if (
      (input.draftId !== undefined) !== (input.version !== undefined) ||
      (input.draftId !== undefined &&
        (!Number.isSafeInteger(input.draftId) || input.draftId < 1))
    )
      throw new BadRequestException('Draft id/version pair required');
    if (
      input.draftId &&
      (!Number.isInteger(input.version) || input.version < 1)
    )
      throw new BadRequestException('Draft version required');
    const prepared = await this.prepare(user, input);
    if (
      prepared.errors.length ||
      (!input.allowIncomplete && prepared.missing.length)
    )
      return { ...prepared, status: 'needs_details' };
    return this.once(user, 'draft', input.operationId, input, async (m) => {
      await this.authorize(user, true);
      const dto = {
        businessNumber: prepared.businessNumber,
        docType: input.docType,
        payload: prepared.payload,
        version: input.version,
      };
      const draft = input.draftId
        ? await this.drafts.update(
            user.firebaseId,
            user.actorFirebaseId,
            input.draftId,
            dto,
            m,
          )
        : await this.drafts.create(
            user.firebaseId,
            user.actorFirebaseId,
            dto,
            'AGENT',
            m,
          );
      return {
        status: 'saved',
        draftId: draft.id,
        version: draft.version,
        businessNumber: draft.businessNumber,
        docType: draft.docType,
        recipientName: prepared.payload.docData.recipientName,
        total: prepared.payload.docData.totalAmount,
        missing: prepared.missing,
        issued: false,
      };
    });
  }
}
