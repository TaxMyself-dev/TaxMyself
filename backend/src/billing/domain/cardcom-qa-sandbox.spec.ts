import { assertCardcomQaCustomer, cardcomQaUnavailableReason, BILLING_QA_EMAIL } from './cardcom-qa-sandbox';

describe('CardCom QA on the normal backend', () => {
  const valid: NodeJS.ProcessEnv = {
    DB_DATABASE: 'keepintax-dev',
    FIREBASE_PROJECT_ID: 'taxmyself-5d8a0',
    NODE_ENV: 'development',
    CARDCOM_TERMINAL_NUMBER: '1000',
    CARDCOM_API_NAME: 'test-name',
    CARDCOM_API_PASSWORD: 'test-password',
    DISABLE_SYNCHRONIZE: 'true',
    CARDCOM_SUCCESS_URL: 'http://localhost:4200/my-account',
    CARDCOM_FAILED_URL: 'http://localhost:4200/my-account',
    CARDCOM_WEBHOOK_BASE_URL: 'https://billing-qa.ngrok-free.app',
  };

  it('allows QA on the normal development configuration without global flags', () => {
    expect(cardcomQaUnavailableReason(valid)).toBeNull();
    expect(() => assertCardcomQaCustomer(BILLING_QA_EMAIL, valid)).not.toThrow();
    expect(() => assertCardcomQaCustomer('customer@example.test', valid)).not.toThrow();
  });

  it.each([
    { NODE_ENV: 'production' }, { DB_DATABASE: 'keepintax-prod' }, { CARDCOM_TERMINAL_NUMBER: '1234' },
    { FIREBASE_PROJECT_ID: 'taxmyself-prod' }, { DISABLE_SYNCHRONIZE: 'false' },
    { CARDCOM_API_PASSWORD: '' }, { CARDCOM_FAILED_URL: 'https://prod.example/my-account' },
    { CARDCOM_WEBHOOK_BASE_URL: 'https://prod.example' }, { CARDCOM_WEBHOOK_BASE_URL: 'invalid' },
  ])('explains why the demo is unavailable and leaves ordinary checkout alone for %j', change => {
    const env = { ...valid, ...change };
    const reason = cardcomQaUnavailableReason(env);
    expect(reason).toEqual(expect.any(String));
    expect(() => assertCardcomQaCustomer(BILLING_QA_EMAIL, env)).toThrow(reason!);
    expect(() => assertCardcomQaCustomer('customer@example.test', env)).not.toThrow();
  });
});
