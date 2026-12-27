import { matchesWebinarMerchant } from '../demo-data/onboarding/webinar-merchants';
import { clarificationReply } from './clarification-reply';
import type { OnboardingDemoKey } from '../demo-data/onboarding/access';
import scenarios = require('../demo-data/onboarding/webinar.json');
import { ApprovalStatus, ExpenseReportScope } from '../enum';
import type { FullTransactionCache } from '../transactions/full-transaction-cache.entity';

type Fixture = typeof scenarios[number]['transactions'][number];
const byId = new Map(scenarios.flatMap(profile => profile.transactions.map(row => [row.id, row] as const)));

// Resolve names against the same current, authorized catalog as ordinary classifications.
// Never reuse a decision for another purchase by the same merchant.
const names: Record<string, string> = {
  עמלות: 'עמלות ודמי כרטיס', שכירות: 'שכירות משרד', מנויים: 'תוכנות', תקשורת: 'אינטרנט', שירותים: 'הנהלת חשבונות',
  חשמל: 'חשמל', הפקה: 'ספקים', ציוד: 'הוצאות משרד', תשתיות: 'תוכנות',
  'קבלני משנה': 'ספקים', נסיעות: 'תחבורה ציבורית', משלוח: 'שליחויות',
  דיור: 'שכירות', חשבונות: 'מים', בריאות: 'פארם', ספורט: 'ספורט', פנאי: 'בילויים',
  מזון: 'סופרמרקט', תחבורה: 'תחבורה ציבורית', מסעדות: 'מסעדות', בית: 'כללי', ילדים: 'חוגים',
  'ספרות וקריאה': 'ספרות וקריאה', קניות: 'כללי',
};
function subCategory(row: Fixture) {
  switch (row.merchant) {
    case 'מגדל – ביטוח בריאות':
    case 'הראל – ביטוח בריאות': return 'ביטוח בריאות';
    case 'Apple Music':
    case 'Spotify Premium': return 'שירותי סטרימינג';
    case 'סלקום ישראל בע״מ':
    case 'פלאפון תקשורת בע״מ': return 'פלאפון';
    case 'פז': return 'דלק';
    case 'חניון שער הנמל': return 'חניה';
    default: return names[row.category];
  }
}
interface CatalogItem {
  id: number; name: string; category?: { name: string }; isPrivate: boolean; approvalStatus: string;
  account?: { isActive: boolean; reportScope: string };
}

export function webinarDecision(
  key: OnboardingDemoKey,
  cache: Pick<FullTransactionCache, 'id' | 'externalTransactionId' | 'merchantName' | 'amount' | 'paymentIdentifier' | 'currency'>,
  catalog: readonly CatalogItem[],
  answer?: string,
): {
  transactionId: number;
  needsClarification?: boolean;
  status?: number;
  result?: { decision: {
    purpose: string;
    reason: string;
    question?: string;
    classification?: { status: 'selected'; subCategoryId: number };
  } };
} {
  const row = byId.get(cache.externalTransactionId);
  const transactionId = cache.id;
  const unresolved = { transactionId, needsClarification: true };
  if (!row || !row.id.startsWith(key === 'exempt' ? 'AV' : 'TA') ||
      row.amount >= 0 || Number(cache.amount) !== row.amount ||
      !matchesWebinarMerchant(row.id, row.merchant, cache.merchantName) ||
      row.source !== cache.paymentIdentifier || cache.currency !== 'ILS' || row.classification === 'ידני')
    return unresolved;
  let purpose = row.kind === 'פרטי' ? 'private' : 'business';
  let name = subCategory(row);
  if (row.classification === 'שאלת הבהרה') {
    if (!answer?.trim()) {
      const question = row.question ?? 'הרכישה אצל ' + row.merchant + ' הייתה לצורכי העסק או לשימוש פרטי? מה נרכש?';
      return { transactionId, status: 200, result: { decision: {
        purpose: 'clarify', question, reason: 'יש לברר את מטרת התשלום באמצעי התשלום המעורב',
      } } };
    }
    if (clarificationReply(answer) === 'dismiss') {
      // An explicit dismissal is private even though שונות is a mapped expense.
      purpose = 'private';
      name = 'שונות';
    } else {
      const home = /פרטי|לבית|משפח|אישי|לילד/.test(answer);
      const work = /עסק|למשרד|לעבודה|עריכה|אדריכלות|שרטוט|תוכניות|תכניות|סטודיו|לקוח|תחנת עגינה/.test(answer);
      if (home === work || /(^|\s)(לא|אולי|ספק|איני|גם|מעורב|חלק|אין)(\s|$)/.test(answer)) return unresolved;
      purpose = home ? 'private' : 'business';
      if (home && row.kind !== 'פרטי') name = 'כללי';
      if (work && row.kind === 'פרטי') name = 'הוצאות משרד';
    }
  }
  const matches = catalog.filter(c => c.name === name &&
    (row.category !== 'עמלות' || c.category?.name === 'בנק, אשראי ותנועות') && (
    c.isPrivate ? purpose === 'private' :
      c.approvalStatus === ApprovalStatus.APPROVED && c.account?.isActive && c.account.reportScope === ExpenseReportScope.PNL
  ));
  if (matches.length !== 1) return unresolved;
  return { transactionId, status: 200, result: { decision: {
    purpose, reason: answer ? 'לפי תשובת המשתמש' : 'לפי נתוני ההדגמה של הרכישה',
    classification: { status: 'selected', subCategoryId: matches[0].id },
  } } };
}
