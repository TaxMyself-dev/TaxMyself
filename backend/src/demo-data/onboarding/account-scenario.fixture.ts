import { OnboardingDemoKey } from './registration.fixture';
/** Explicit synthetic owner choices for the DEV account-context scenario; not model answers. */
export function onboardingAccountScenario(key: OnboardingDemoKey) {
  if (!['exempt', 'licensed'].includes(key))
    throw new Error('UNKNOWN_ONBOARDING_DEMO');
  return key === 'exempt'
    ? {
        accounts: [
          { key: 'business', name: 'העסק של תמר', usage: 'business' },
          { key: 'home', name: 'הבית של תמר', usage: 'home' },
        ],
        sourceAccounts: {
          '99410001': 'business',
          '9411': 'business',
          '9412': 'home',
        } as Record<string, string>,
      }
    : {
        accounts: [
          { key: 'business', name: 'העסק של עמית', usage: 'business' },
          { key: 'home', name: 'הבית של עמית ומיכל', usage: 'home' },
          { key: 'mixed', name: 'עמית — משולב', usage: 'mixed' },
        ],
        sourceAccounts: {
          '99420001': 'business',
          '9421': 'business',
          '99420002': 'home',
          '9422': 'home',
          '9423': 'mixed',
        } as Record<string, string>,
      };
}
