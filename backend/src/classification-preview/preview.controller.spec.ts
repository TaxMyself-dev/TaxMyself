import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ClassificationPreviewController } from './preview.controller';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AgentAiGuard } from '../agent-harness/agent-ai.guard';
describe('classification preview controller boundary', () => {
  it('requires Firebase and AI authorization on every preview endpoint', () =>
    expect(
      Reflect.getMetadata(GUARDS_METADATA, ClassificationPreviewController),
    ).toEqual([FirebaseAuthGuard, AgentAiGuard]));
  it('uses verified request actor for map generation too', async () => {
    const service: any = {
      buildMap: jest.fn(async () => ({ readOnly: true })),
    };
    const body = {
      businessNumber: '999410012',
      profileSnapshotId: 'a'.repeat(64),
    };
    await new ClassificationPreviewController(service).map(
      { user: { firebaseId: 'owner' } } as any,
      body,
    );
    expect(service.buildMap).toHaveBeenCalledWith(
      expect.objectContaining({
        firebaseId: 'owner',
        actorFirebaseId: 'owner',
      }),
      body,
    );
  });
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

it('forwards batch actor only from the authenticated request context', async () => {
  const service: any = { batch: jest.fn(async () => ({ readOnly: true })) },
    body = { businessNumber: '999410012', requests: [] };
  await new ClassificationPreviewController(service).batch(
    { user: { firebaseId: 'owner', actorFirebaseId: 'actor' } } as any,
    body,
  );
  expect(service.batch).toHaveBeenCalledWith(
    expect.objectContaining({ firebaseId: 'owner', actorFirebaseId: 'actor' }),
    body,
  );
});

it('passes verified actor to the bulk endpoint', async () => {
  const service: any = { bulk: jest.fn(async () => ({ readOnly: true })) },
    body = { businessNumber: '999410012', requests: [] };
  await new ClassificationPreviewController(service).bulk(
    { user: { firebaseId: 'owner', actorFirebaseId: 'actor' } } as any,
    body,
  );
  expect(service.bulk).toHaveBeenCalledWith(
    expect.objectContaining({ firebaseId: 'owner', actorFirebaseId: 'actor' }),
    body,
  );
});
