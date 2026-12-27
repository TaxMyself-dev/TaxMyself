import { clarificationReply } from './clarification-reply';
import type { OnboardingDemoKey } from '../demo-data/onboarding/access';
import scenarios = require('../demo-data/onboarding/webinar.json');
import { ApprovalStatus, ExpenseReportScope } from '../enum';
import type { FullTransactionCache } from '../transactions/full-transaction-cache.entity';

type Fixture = typeof scenarios[number]['transactions'][number];
const byId = new Map(scenarios.flatMap(profile => profile.transactions.map(row => [row.id, row] as const)));

// Imported rows retain their original statement text across a fixture rename.
// Only the exact former name of this transaction can match an older import.
const previousMerchantById: Readonly<Record<string, string>> = {
  'AV1-14': 'שכר דירה בבית', 'AV2-14': 'שכר דירה בבית', 'AV3-14': 'שכר דירה בבית',
  'AV1-33': 'שוק הפרחים', 'AV2-33': 'שוק הפרחים', 'AV3-33': 'שוק הפרחים',
  'AV1-07': 'גיבוי ענן', 'AV2-07': 'גיבוי ענן', 'AV3-07': 'גיבוי ענן',
  'AV1-23': 'קפה נחל', 'AV2-23': 'קפה נחל', 'AV3-23': 'קפה נחל',
  'AV1-08': 'סיב ביתי', 'AV2-08': 'סיב ביתי', 'AV3-08': 'סיב ביתי',
  'AV1-09': 'הנהלת חשבונות', 'AV2-09': 'הנהלת חשבונות', 'AV3-09': 'הנהלת חשבונות',
  'AV1-36': 'בית מרקחת', 'AV2-36': 'בית מרקחת', 'AV3-36': 'בית מרקחת',
  'AV1-10': 'חשמל בבית', 'AV2-10': 'חשמל בבית', 'AV3-10': 'חשמל בבית',
  'AV1-31': 'קולנוע אור', 'AV2-31': 'קולנוע אור', 'AV3-31': 'קולנוע אור',
  'AV1-16': 'טלפון אישי', 'AV2-16': 'טלפון אישי', 'AV3-16': 'טלפון אישי',
  'AV1-11': 'חוות רינדור', 'AV2-11': 'חוות רינדור', 'AV3-11': 'חוות רינדור',
  'AV1-17': 'ביטוח בריאות', 'AV2-17': 'ביטוח בריאות', 'AV3-17': 'ביטוח בריאות',
  'AV1-34': 'סופר שכונתי', 'AV2-34': 'סופר שכונתי', 'AV3-34': 'סופר שכונתי',
  'AV1-18': 'מועדון ספורט', 'AV2-18': 'מועדון ספורט', 'AV3-18': 'מועדון ספורט',
  'AV1-29': 'ספרי העיר', 'AV2-29': 'ספרי העיר', 'AV3-29': 'ספרי העיר',
  'AV1-24': 'ירקניית השוק', 'AV2-24': 'ירקניית השוק', 'AV3-24': 'ירקניית השוק',
  'AV1-19': 'מוזיקה', 'AV2-19': 'מוזיקה', 'AV3-19': 'מוזיקה',
  'AV1-37': 'חנות הבית', 'AV2-37': 'חנות הבית', 'AV3-37': 'חנות הבית',
  'AV1-32': 'פלאפל השוק', 'AV2-32': 'פלאפל השוק', 'AV3-32': 'פלאפל השוק',
  'AV1-27': 'פיצה בכיכר', 'AV2-27': 'פיצה בכיכר', 'AV3-27': 'פיצה בכיכר',
  'AV1-13': 'אביזרי וידאו', 'AV2-13': 'אביזרי וידאו',
  'AV1-40': 'גלידת גן', 'AV2-40': 'גלידת גן', 'AV3-40': 'גלידת גן',
  'AV1-35': 'קפה גן', 'AV2-35': 'קפה גן', 'AV3-35': 'קפה גן',
  'AV1-30': 'המרכול', 'AV2-30': 'המרכול', 'AV3-30': 'המרכול',
  'TA1-05': 'משרד משותף בנמל', 'TA2-05': 'משרד משותף בנמל', 'TA3-05': 'משרד משותף בנמל',
  'TA1-55': 'מונית העיר', 'TA2-55': 'מונית העיר', 'TA3-55': 'מונית העיר',
  'TA1-21': 'שכר דירה בבית', 'TA2-21': 'שכר דירה בבית', 'TA3-21': 'שכר דירה בבית',
  'TA1-50': 'חנות העיצוב', 'TA2-50': 'חנות העיצוב', 'TA3-50': 'חנות העיצוב',
  'TA1-40': 'שוק הפרחים', 'TA2-40': 'שוק הפרחים', 'TA3-40': 'שוק הפרחים',
  'TA1-08': 'גיבוי ענן', 'TA2-08': 'גיבוי ענן', 'TA3-08': 'גיבוי ענן',
  'TA1-30': 'קפה נחל', 'TA2-30': 'קפה נחל', 'TA3-30': 'קפה נחל',
  'TA1-58': 'קצביית השוק', 'TA2-58': 'קצביית השוק', 'TA3-58': 'קצביית השוק',
  'TA1-09': 'סיב ביתי', 'TA2-09': 'סיב ביתי', 'TA3-09': 'סיב ביתי',
  'TA1-53': 'מסעדת חוף', 'TA2-53': 'מסעדת חוף', 'TA3-53': 'מסעדת חוף',
  'TA1-10': 'הנהלת חשבונות', 'TA2-10': 'הנהלת חשבונות', 'TA3-10': 'הנהלת חשבונות',
  'TA1-43': 'בית מרקחת', 'TA2-43': 'בית מרקחת', 'TA3-43': 'בית מרקחת',
  'TA1-11': 'חשמל בבית', 'TA2-11': 'חשמל בבית', 'TA3-11': 'חשמל בבית',
  'TA1-38': 'קולנוע אור', 'TA2-38': 'קולנוע אור', 'TA3-38': 'קולנוע אור',
  'TA1-22': 'מים בבית', 'TA2-22': 'מים בבית', 'TA3-22': 'מים בבית',
  'TA1-23': 'טלפון אישי', 'TA2-23': 'טלפון אישי', 'TA3-23': 'טלפון אישי',
  'TA1-51': 'חניון העיר', 'TA2-51': 'חניון העיר', 'TA3-51': 'חניון העיר',
  'TA1-24': 'ביטוח בריאות', 'TA2-24': 'ביטוח בריאות', 'TA3-24': 'ביטוח בריאות',
  'TA1-41': 'סופר שכונתי', 'TA2-41': 'סופר שכונתי', 'TA3-41': 'סופר שכונתי',
  'TA1-25': 'מועדון ספורט', 'TA2-25': 'מועדון ספורט', 'TA3-25': 'מועדון ספורט',
  'TA1-36': 'ספרי העיר', 'TA2-36': 'ספרי העיר', 'TA3-36': 'ספרי העיר',
  'TA1-15': 'מוניות העיר', 'TA2-15': 'מוניות העיר', 'TA3-15': 'מוניות העיר',
  'TA1-31': 'ירקניית השוק', 'TA2-31': 'ירקניית השוק', 'TA3-31': 'ירקניית השוק',
  'TA1-59': 'פירות העונה', 'TA2-59': 'פירות העונה', 'TA3-59': 'פירות העונה',
  'TA1-26': 'מוזיקה', 'TA2-26': 'מוזיקה', 'TA3-26': 'מוזיקה',
  'TA1-54': 'מחסן ספורט', 'TA2-54': 'מחסן ספורט', 'TA3-54': 'מחסן ספורט',
  'TA1-17': 'שליח מהיר', 'TA2-17': 'שליח מהיר', 'TA3-17': 'שליח מהיר',
  'TA1-44': 'חנות הבית', 'TA2-44': 'חנות הבית', 'TA3-44': 'חנות הבית',
  'TA1-39': 'פלאפל השוק', 'TA2-39': 'פלאפל השוק', 'TA3-39': 'פלאפל השוק',
  'TA1-34': 'פיצה בכיכר', 'TA2-34': 'פיצה בכיכר', 'TA3-34': 'פיצה בכיכר',
  'TA1-57': 'מכולת גן', 'TA2-57': 'מכולת גן', 'TA3-57': 'מכולת גן',
  'TA1-19': 'ציוד שרטוט', 'TA2-19': 'ציוד שרטוט',
  'TA1-47': 'גלידת גן', 'TA2-47': 'גלידת גן', 'TA3-47': 'גלידת גן',
  'TA1-42': 'קפה גן', 'TA2-42': 'קפה גן', 'TA3-42': 'קפה גן',
  'TA1-37': 'המרכול', 'TA2-37': 'המרכול', 'TA3-37': 'המרכול',
  'TA1-60': 'קפה שחר', 'TA2-60': 'קפה שחר', 'TA3-60': 'קפה שחר',
};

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
    case 'הראל – ביטוח בריאות': return 'ביטוח בריאות';
    case 'Spotify Premium': return 'שירותי סטרימינג';
    case 'פלאפון תקשורת': return 'פלאפון';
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
      (row.merchant !== cache.merchantName && (!cache.merchantName || previousMerchantById[row.id] !== cache.merchantName)) ||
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
