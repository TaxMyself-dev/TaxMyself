// Run after npm run build, in a fresh Node process so no provider is preloaded.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DISABLE_SYNCHRONIZE = 'true';
process.env.DB_DATABASE = 'keepintax-dev';
require('../../dist/app.module');
const { BillingService } = require('../../dist/billing/services/billing.service');
const { PricingService } = require('../../dist/billing/services/pricing.service');
const { OpenBankingEnrollmentService } = require('../../dist/billing/services/open-banking-enrollment.service');
const { TrialActivation } = require('../../dist/billing/services/trial-activation');
const { BANK_HISTORY, TrialHistoryService } = require('../../dist/trial-history.service');
const { FeezbackModule } = require('../../dist/feezback/feezback.module');
const { IntegrationsModule } = require('../../dist/integrations/integrations.module');
const { FeezbackService } = require('../../dist/feezback/feezback.service');
const { GmailSyncService } = require('../../dist/integrations/services/gmail-sync.service');
const { Test } = require('@nestjs/testing');

test('loading AppModule preserves both billing dependencies', () => {
  const types = Reflect.getMetadata('design:paramtypes', BillingService);
  assert.ok(types.includes(PricingService));
  assert.ok(types.includes(OpenBankingEnrollmentService));
});

test('activation starts bank history only and stops on shutdown', async () => {
  const sources = [[FeezbackModule, BANK_HISTORY, FeezbackService]];
  const calls = [];
  const providers = sources.flatMap(([module, token, service]) => {
    const alias = Reflect.getMetadata('providers', module).find(p => p.provide === token);
    assert.equal(alias.useExisting, service);
    assert.ok(Reflect.getMetadata('exports', module).includes(token));
    return [alias, { provide: service, useValue: {
      async completeTrialHistory(owner) { calls.push([token, owner]); },
    } }];
  });
  const app = await Test.createTestingModule({ providers: [TrialActivation, TrialHistoryService, ...providers] }).compile();
  await app.init();
  const activation = app.get(TrialActivation);
  activation.next('owner');
  await app.close();
  activation.next('after-close');
  assert.deepEqual(calls, [[BANK_HISTORY, 'owner']]);
});


test('verified mailbox connections share the existing Gmail sync singleton', async () => {
  const { EmailConnectionsService } = require('../../dist/integrations/services/email-connections.service');
  const { ComposioClientService } = require('../../dist/integrations/services/composio-client.service');
  const { OauthStateService } = require('../../dist/integrations/services/oauth-state.service');
  const { UserIntegrationsService } = require('../../dist/integrations/services/user-integrations.service');
  const { GmailDriveImportService } = require('../../dist/integrations/services/gmail-drive-import.service');
  const app = await Test.createTestingModule({providers:[
    GmailSyncService, EmailConnectionsService,
    ...[ComposioClientService,OauthStateService,UserIntegrationsService,GmailDriveImportService,BillingService]
      .map(provide=>({provide,useValue:{}})),
  ]}).compile();
  assert.equal(app.get(EmailConnectionsService).sync, app.get(GmailSyncService));
  await app.close();
});

test('email inactivity controls retain both queue dependencies after AppModule loads', async () => {
  const { EmailRunLifecycleService } = require('../../dist/email-intake/email-run-lifecycle.service');
  const { EmailIntakeStore } = require('../../dist/email-intake/email-intake.store');
  const { DocumentAiStore } = require('../../dist/document-ai/document-ai.store');
  const types = Reflect.getMetadata('design:paramtypes', EmailRunLifecycleService);
  assert.equal(types[0], EmailIntakeStore);
  assert.equal(types[1], DocumentAiStore);
  const store = {};
  const app = await Test.createTestingModule({providers:[EmailRunLifecycleService,
    {provide:EmailIntakeStore,useValue:store},{provide:DocumentAiStore,useValue:{}}]}).compile();
  assert.equal(app.get(EmailRunLifecycleService).store, store);
  await app.close();
});
