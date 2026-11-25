import { DelegationScope } from '../delegation/delegation.entity';
import { REQUIRED_DELEGATION_SCOPE_KEY } from '../decorators/required-delegation-scope.decorator';
import { DocumentDraftsController } from './document-drafts.controller';

describe('DocumentDraftsController verified context', () => {
  const request = {user: {firebaseId: 'effective-owner', actorFirebaseId: 'real-actor'}} as any;
  it.each(['create', 'update', 'remove'])('%s requires DOCUMENTS_WRITE', name => {
    expect(Reflect.getMetadata(REQUIRED_DELEGATION_SCOPE_KEY, DocumentDraftsController.prototype[name]))
      .toBe(DelegationScope.DOCUMENTS_WRITE);
  });
  it.each(['list', 'get'])('%s uses existing DOCUMENTS_READ authority', name => {
    expect(Reflect.getMetadata(REQUIRED_DELEGATION_SCOPE_KEY, DocumentDraftsController.prototype[name]))
      .toBe(DelegationScope.DOCUMENTS_READ);
  });
  it('derives actor/owner from authenticated context rather than body', () => {
    const drafts = {create: jest.fn(), update: jest.fn()};
    const controller = new DocumentDraftsController(drafts as any);
    const dto = {} as any;
    controller.create(request, dto);
    controller.update(request, 5, dto);
    expect(drafts.create).toHaveBeenCalledWith('effective-owner', 'real-actor', dto);
    expect(drafts.update).toHaveBeenCalledWith('effective-owner', 'real-actor', 5, dto);
  });
});
