import { AgentDomainService } from '../agent-harness/agent-domain.service';
import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';
import { AutoClassificationController } from './auto-classification.controller';
import { AutoClassificationService } from './auto-classification.service';
import { FeezbackService } from '../feezback/feezback.service';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { Delegation } from '../delegation/delegation.entity';
import { User } from '../users/user.entity';
import { assertSelf } from './auto-classification.policy';
describe('automatic classification HTTP authorization', () => {
  let app: any, write: jest.Mock;
  beforeAll(async () => {
    write = jest.fn();
    const service: any = {
      continuation: (user, business, details, range) => ({ owner: user.firebaseId, business, details, range }),
      changeContinuation: (user, business, action, _body, range) => ({ owner: user.firebaseId, business, action, range }),
      status: async (user: any) => {
        assertSelf(user);
        return { classificationStarted: false };
      },
      start: async (user: any) => {
        assertSelf(user);
        write();
        return { queued: true };
      },
    };
    const module = await Test.createTestingModule({
      controllers: [AutoClassificationController],
      providers: [
        FirebaseAuthGuard,
        {
          provide: AgentDomainService,
          useValue: {
            assertOnboardingAccess: async (user: any) => assertSelf(user),
            assertAiAccess: async (user: any) => {
              if (user.actorFirebaseId === 'regular')
                throw new ForbiddenException('AI module access required');
            },
          },
        },
        { provide: AutoClassificationService, useValue: service },
        { provide: FeezbackService, useValue: {} },
        {
          provide: getRepositoryToken(Delegation),
          useValue: {
            findOne: async () => ({
              status: 'ACTIVE',
              scopes: ['DOCUMENTS_READ', 'EXPENSES_APPROVE'],
            }),
          },
        },
        {
          provide: getRepositoryToken(User),
          useValue: { findOne: async () => ({ role: [] }) },
        },
      ],
    }).compile();
    const guard = module.get(FirebaseAuthGuard);
    jest
      .spyOn(guard as any, 'validateToken')
      .mockImplementation(async (token: string) => ({
        uid:
          token === 'admin'
            ? 'admin'
            : token === 'regular'
            ? 'regular'
            : 'owner',
      }));
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(() => write.mockClear());
  it('keeps the retired consent and notification endpoints unavailable', async () => {
    for (const path of ['consent', 'dismiss', 'notifications/id/read', 'notifications/id/reply'])
      await request(app.getHttpServer())
        .post('/api/agent-automation/' + path)
        .set('Authorization', 'Bearer owner')
        .send({enabled: true})
        .expect(404);
    await request(app.getHttpServer()).get('/api/agent-automation/notifications')
      .set('Authorization', 'Bearer owner').expect(404);
    expect(write).not.toHaveBeenCalled();
  });
  it('rejects an anonymous start', async () => {
    await request(app.getHttpServer()).post('/api/agent-automation/start').expect(401);
    expect(write).not.toHaveBeenCalled();
  });
  it('forwards the same date range for Home reads and writes', async () => {
    const query = { business: 'biz', range: '2026-11-01/2026-12-31' };
    const url = '/api/agent-automation/continuation';
    await request(app.getHttpServer()).get(url).query({ ...query, details: '1' })
      .set('Authorization', 'Bearer owner').expect(200, { owner: 'owner', ...query, details: true });
    await request(app.getHttpServer()).post(url + '/retry').query(query)
      .set('Authorization', 'Bearer owner').send({}).expect(404);
    for (const action of ['draft', 'submit'])
      await request(app.getHttpServer()).post(url + '/' + action).query(query)
        .set('Authorization', 'Bearer owner').send({}).expect(201, { owner: 'owner', ...query, action });
  });
  it('denies a delegate access to continuation even with expense approval scope', async () => {
    await request(app.getHttpServer())
      .get('/api/agent-automation/continuation?business=biz')
      .set('Authorization', 'Bearer owner')
      .set('x-client-user-id', 'client')
      .expect(403);
    expect(write).not.toHaveBeenCalled();
  });
  it('denies represented-client start', async () => {
    await request(app.getHttpServer())
      .post('/api/agent-automation/start')
      .set('Authorization', 'Bearer owner')
      .set('x-client-user-id', 'client')
      .send({})
      .expect(403);
    expect(write).not.toHaveBeenCalled();
  });
  it('denies users without AI all automation surfaces even with a valid token', async () => {
    for (const path of [
      '/api/agent-automation',
      '/api/agent-automation/continuation?business=biz',
      '/api/agent-automation/notifications/id',
    ])
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', 'Bearer regular')
        .expect(403);
    await request(app.getHttpServer())
      .post('/api/agent-automation/start')
      .set('Authorization', 'Bearer regular')
      .send({})
      .expect(403);
    expect(write).not.toHaveBeenCalled();
  });
});
