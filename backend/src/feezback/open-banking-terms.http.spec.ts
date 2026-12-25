import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { DataSource } from 'typeorm';
import { FeezbackController } from './feezback.controller';
import { FeezbackService } from './feezback.service';
import { OpenBankingTermsService, OPEN_BANKING_TERMS_VERSION } from './open-banking-terms.service';
import { FeezbackWebhookRouterService } from './router/feezback-webhook-router.service';
import { FeezbackUserActivityInterceptor } from './core/feezback-user-activity.interceptor';
import { UsersService } from '../users/users.service';
import { UserSyncStateService } from '../transactions/user-sync-state.service';
import { OpenBankingEnrollmentService } from '../billing/services/open-banking-enrollment.service';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { SubscriptionGuard } from '../guards/subscription.guard';

describe('Open banking versioned consent HTTP boundary (isolated)', () => {
  let app: INestApplication;
  const query = jest.fn();
  const link = jest.fn();
  const stamp = jest.fn();
  const termsAcceptance = { accepted: true, version: OPEN_BANKING_TERMS_VERSION };
  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const module = await Test.createTestingModule({
      controllers: [FeezbackController],
      providers: [
        OpenBankingTermsService, FeezbackUserActivityInterceptor,
        { provide: DataSource, useValue: { query } },
        { provide: FeezbackService, useValue: { getUserSyncState: async () => null, markConsentInitiated: stamp, createConsentLink: link } },
        { provide: UsersService, useValue: {} },
        { provide: UserSyncStateService, useValue: {} },
        { provide: FeezbackWebhookRouterService, useValue: {} },
        { provide: OpenBankingEnrollmentService, useValue: { assertCanConnect: async () => undefined } },
      ],
    }).overrideGuard(FirebaseAuthGuard).useValue({ canActivate: context => {
      const req = context.switchToHttp().getRequest();
      req.user = { firebaseId: 'fixture-owner', actorFirebaseId: req.headers['test-delegate'] ? 'fixture-delegate' : 'fixture-owner' };
      return true;
    } }).overrideGuard(SubscriptionGuard).useValue({ canActivate: () => true }).compile();
    app = module.createNestApplication(); await app.init();
  });
  beforeEach(() => {
    query.mockReset().mockResolvedValue({ affectedRows: 1 });
    link.mockReset().mockResolvedValue({ link: 'https://example.test/fixture' });
    stamp.mockReset().mockResolvedValue(undefined);
  });
  afterAll(async () => { await app?.close(); jest.restoreAllMocks(); });
  it.each([{}, { termsAcceptance: { accepted: false, version: OPEN_BANKING_TERMS_VERSION } },
    { termsAcceptance: { accepted: true, version: 'obsolete' } }])('rejects invalid consent before persistence/provider work', async body => {
    await request(app.getHttpServer()).post('/feezback/consent-link').send(body).expect(400);
    expect(query).not.toHaveBeenCalled(); expect(link).not.toHaveBeenCalled(); expect(stamp).not.toHaveBeenCalled();
  });
  it('uses the verified identity and records acceptance before creating a link', async () => {
    await request(app.getHttpServer()).post('/feezback/consent-link')
      .send({ termsAcceptance, spouse: true, firebaseId: 'forged-owner', acceptedAt: 'forged-time' }).expect(201);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('UTC_TIMESTAMP(3)'),
      ['fixture-owner', OPEN_BANKING_TERMS_VERSION, 'spouse']);
    expect(query.mock.invocationCallOrder[0]).toBeLessThan(link.mock.invocationCallOrder[0]);
    expect(link).toHaveBeenCalledWith('fixture-owner', true);
  });
  it('fails closed when the additive table is unavailable', async () => {
    query.mockRejectedValue(new Error('private SQL details'));
    const response = await request(app.getHttpServer()).post('/feezback/consent-link').send({ termsAcceptance }).expect(503);
    expect(response.text).not.toContain('private SQL');
    expect(stamp).not.toHaveBeenCalled(); expect(link).not.toHaveBeenCalled();
  });
  it('does not record an owner acceptance from a delegated identity', async () => {
    await request(app.getHttpServer()).post('/feezback/consent-link').set('test-delegate', 'true').send({ termsAcceptance }).expect(403);
    expect(query).not.toHaveBeenCalled(); expect(link).not.toHaveBeenCalled();
  });
});
