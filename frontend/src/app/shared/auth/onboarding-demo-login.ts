import { getAuth, signInWithCustomToken } from 'firebase/auth';

const ownerLoginKey = 'keepintax.onboarding-demo.owner-login';

export function openOnboardingDemoTab(tab: Window, token: string): void {
  // The new tab may start with a copy of the admin tab's sessionStorage.
  // Invalidate the copy before handing over the isolated demo session.
  tab.sessionStorage.clear();
  tab.sessionStorage.setItem(ownerLoginKey, token);
  tab.opener = null;
  tab.location.replace(new URL('.', document.baseURI).href);
}

export async function restoreOnboardingDemoLogin(): Promise<void> {
  let token: string | null;
  try {
    token = sessionStorage.getItem(ownerLoginKey);
    if (!token) return;
    sessionStorage.removeItem(ownerLoginKey);
  } catch {
    return;
  }

  try {
    await signInWithCustomToken(getAuth(), token);
    history.replaceState(null, '', new URL('agent/setup', document.baseURI));
  } catch {
    history.replaceState(null, '', new URL('login', document.baseURI));
  }
}
