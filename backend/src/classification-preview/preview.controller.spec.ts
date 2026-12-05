import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ClassificationPreviewController } from './preview.controller';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AgentAiGuard } from '../agent-harness/agent-ai.guard';
describe('classification preview controller boundary', () => {
  it('requires Firebase and AI authorization on every preview endpoint', () =>
    expect(
      Reflect.getMetadata(GUARDS_METADATA, ClassificationPreviewController),
    ).toEqual([FirebaseAuthGuard, AgentAiGuard]));
  it('takes actor/scope only from verified request context, not the body', async () => {
    const service: any = { decide: jest.fn(async () => ({ readOnly: true })) };
    const controller = new ClassificationPreviewController(service);
    const body = { businessNumber: '999410012', actorFirebaseId: 'forged' };
    await controller.decide(
      {
        user: { firebaseId: 'owner', actorFirebaseId: 'real-actor' },
        isAdminImpersonation: true,
      } as any,
      body,
    );
    expect(service.decide).toHaveBeenCalledWith(
      expect.objectContaining({
        firebaseId: 'owner',
        actorFirebaseId: 'real-actor',
        isAdminImpersonation: true,
      }),
      body,
    );
  });
});
