import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { FeezbackController } from '../feezback.controller';
import { OpenBankingTermsService } from '../open-banking-terms.service';
import { FeezbackService } from '../feezback.service';
import { FeezbackWebhookRouterService } from '../router/feezback-webhook-router.service';
import { FeezbackUserActivityInterceptor } from '../core/feezback-user-activity.interceptor';
import { UsersService } from '../../users/users.service';
import { UserSyncStateService } from '../../transactions/user-sync-state.service';
import { FirebaseAuthGuard } from '../../guards/firebase-auth.guard';
import { SubscriptionGuard } from '../../guards/subscription.guard';
import { HttpExceptionFilter } from '../../filters/http-exception.filter';
import { FeezbackWebhookController } from './feezback-webhook.controller';
import { FeezbackWebhookService } from './feezback-webhook.service';

describe('Feezback authenticated HTTP ingress (mocked downstream)', () => {
  let app: INestApplication;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;
  const originalSecret = process.env.FEEZBACK_WEBHOOK_SECRET;
  const fixtureSecret = 'local-webhook-fixture';
  const processor = { handleWebhook: jest.fn().mockResolvedValue(undefined) };
  const router = { forward: jest.fn().mockResolvedValue(undefined) };
  const routes = ['/feezback/webhook', '/feezback/webhook-router'];
  const payload = { event: 'UserDataIsAvailable', payload: { user: 'synthetic-owner' } };

  beforeAll(async () => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const module = await Test.createTestingModule({
      controllers: [FeezbackController, FeezbackWebhookController],
      providers: [
        { provide: OpenBankingTermsService, useValue: {} },
        { provide: FeezbackService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: UserSyncStateService, useValue: {} },
        { provide: FeezbackWebhookRouterService, useValue: router },
        { provide: FeezbackWebhookService, useValue: processor },
        FeezbackUserActivityInterceptor,
      ],
    })
      .overrideGuard(FirebaseAuthGuard).useValue({ canActivate: () => true })
      .overrideGuard(SubscriptionGuard).useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FEEZBACK_WEBHOOK_SECRET = fixtureSecret;
  });
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.FEEZBACK_WEBHOOK_SECRET;
    else process.env.FEEZBACK_WEBHOOK_SECRET = originalSecret;
  });
  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  function expectNoWork() {
    expect(processor.handleWebhook).not.toHaveBeenCalled();
    expect(router.forward).not.toHaveBeenCalled();
  }

  describe.each(routes)('%s', route => {
    it.each([undefined, '', '   '])('accepts unsigned delivery when server secret is %s', async configured => {
      if (configured === undefined) delete process.env.FEEZBACK_WEBHOOK_SECRET;
      else process.env.FEEZBACK_WEBHOOK_SECRET = configured;
      const forwarding = route.endsWith('webhook-router');
      const response = await request(app.getHttpServer()).post(route).send(payload).expect(forwarding ? 200 : 201);
      expect(response.body).toEqual(forwarding ? { received: true } : { success: true });
      expect(router.forward).toHaveBeenCalledTimes(forwarding ? 1 : 0);
      expect(processor.handleWebhook).toHaveBeenCalledTimes(forwarding ? 0 : 1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('authentication_unconfigured'));
      expect(JSON.stringify(warn.mock.calls)).not.toContain(payload.payload.user);
      expect(error).not.toHaveBeenCalled();

      // Setting the secret restores enforcement without another code change.
      jest.clearAllMocks();
      process.env.FEEZBACK_WEBHOOK_SECRET = fixtureSecret;
      await request(app.getHttpServer()).post(route).send(payload).expect(401);
      expectNoWork();
    });

    it.each([undefined, 'wrong-fixture', `${fixtureSecret}, ${fixtureSecret}`])
    ('returns 401 before work for missing/wrong/combined credentials (%s)', async provided => {
      const operation = request(app.getHttpServer()).post(route);
      if (provided !== undefined) operation.set('x-feezback-secret', provided);
      const response = await operation.send(payload).expect(401);
      expect(response.body.message).toBe('Unauthorized');
      expectNoWork();
      expect(warn).toHaveBeenCalledWith('[FeezbackWebhook] authentication_failed: request blocked');
    });

    it('does not copy rejected secrets or payload fields to logs or the response', async () => {
      const marker = 'synthetic-sensitive-value';
      const response = await request(app.getHttpServer()).post(route)
        .set('x-feezback-secret', marker)
        .send({ event: marker, timestamp: marker, payload: { account: marker } }).expect(401);
      const output = JSON.stringify([warn.mock.calls, error.mock.calls, response.body]);
      expect(output).not.toContain(marker);
      expect(output).not.toContain(fixtureSecret);
      expectNoWork();
    });

    it('preserves the valid asynchronous processing or forwarding contract', async () => {
      const response = await request(app.getHttpServer()).post(route)
        .set('x-feezback-secret', fixtureSecret).send(payload)
        .expect(route.endsWith('webhook-router') ? 200 : 201);
      if (route.endsWith('webhook-router')) {
        expect(response.body).toEqual({ received: true });
        expect(router.forward).toHaveBeenCalledTimes(1);
        expect(router.forward).toHaveBeenCalledWith(expect.objectContaining({
          body: payload,
          headers: expect.objectContaining({ 'x-feezback-secret': fixtureSecret }),
        }));
        expect(processor.handleWebhook).not.toHaveBeenCalled();
      } else {
        expect(response.body).toEqual({ success: true });
        expect(processor.handleWebhook).toHaveBeenCalledTimes(1);
        expect(processor.handleWebhook).toHaveBeenCalledWith(payload);
        expect(router.forward).not.toHaveBeenCalled();
      }
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    });
  });

  it('keeps the GET verification probe side-effect-free and public', async () => {
    delete process.env.FEEZBACK_WEBHOOK_SECRET;
    const response = await request(app.getHttpServer()).get('/feezback/webhook').expect(200);
    expect(response.body).toEqual({ ok: true });
    expectNoWork();
  });
});
