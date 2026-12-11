import { ForbiddenException } from '@nestjs/common';

export const BILLING_QA_EMAIL = 'demo+billing-qa@taxmyself.local';

export function isBillingQaCustomer(email?: string | null): boolean {
  return email?.trim().toLowerCase() === BILLING_QA_EMAIL;
}

export function isBillingQaDevelopment(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== 'production' && env.DB_DATABASE === 'keepintax-dev' &&
    env.FIREBASE_PROJECT_ID === 'taxmyself-5d8a0' && env.DISABLE_SYNCHRONIZE === 'true';
}

/** Only fixed, non-secret messages are returned to the admin demo card. */
export function cardcomQaUnavailableReason(env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isBillingQaDevelopment(env)) return 'בדיקות CardCom זמינות רק בבקאנד המקומי עם מסד ו־Firebase של הפיתוח.';
  if (env.CARDCOM_TERMINAL_NUMBER !== '1000') return 'יש להגדיר מסוף בדיקה 1000 ב־backend/.env ולהפעיל מחדש את הבקאנד.';
  if (!env.CARDCOM_API_NAME?.trim() || !env.CARDCOM_API_PASSWORD?.trim()) return 'חסרים פרטי API של מסוף הבדיקה ב־backend/.env.';
  for (const key of ['CARDCOM_SUCCESS_URL', 'CARDCOM_FAILED_URL']) {
    const url = parseUrl(env[key]);
    if (!url || !['http:', 'https:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/my-account') {
      return 'יש להגדיר כתובות חזרה מקומיות ל־/my-account ב־backend/.env.';
    }
  }
  const webhook = parseUrl(env.CARDCOM_WEBHOOK_BASE_URL);
  if (!webhook || webhook.protocol !== 'https:' || webhook.username || webhook.password ||
    !/^[a-z0-9-]+\.(?:ngrok-free\.app|ngrok\.app|ngrok\.io|ngrok-free\.dev)$/i.test(webhook.hostname) ||
    webhook.pathname !== '/' || webhook.search || webhook.hash) {
    return 'יש להגדיר את כתובת מנהרת ה־HTTPS של ה־webhook ב־backend/.env.';
  }
  return null;
}

function parseUrl(value?: string): URL | null {
  try { return new URL(value?.trim() ?? ''); } catch { return null; }
}

export function assertCardcomQaCustomer(email?: string | null, env = process.env): void {
  if (!isBillingQaCustomer(email)) return;
  const reason = cardcomQaUnavailableReason(env);
  if (reason) throw new ForbiddenException(reason);
}
