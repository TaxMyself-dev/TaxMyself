// Rehearsal expectations for the isolated MySQL tests. Keep independent of
// the decision function so a new merchant cannot inherit an unchecked result.
import { emptySetup, validateSetup } from '../agent-onboarding/setup.domain';
import type { OnboardingDemoKey } from '../demo-data/onboarding/access';

export function rehearsal(key: OnboardingDemoKey) {
  const tamar = key === 'licensed';
  return validateSetup({
    ...emptySetup(),
    activity: tamar ? 'אדריכלות ותכנון מבנים' : 'עריכת וידאו והפקת סרטונים',
    workplace: tamar ? 'both' : 'home', paidPremises: tamar ? 'yes' : 'no', vehicle: 'yes', vehicleUse: 'mixed',
    materials: 'yes', materialDetails: tamar ? 'נייר לתוכניות, ציוד שרטוט ולוחות' : 'כבלים ואביזרים לעמדת העריכה',
    employees: 'no', subcontractors: 'yes', businessTravelAbroad: 'no', imports: 'no', deductedExpenses: 'no',
    businessStory: tamar ? 'אני שוכרת משרד לחלק מהשבוע ועובדת גם בבית. נעזרת במהנדסים, מודדים ויועצים.' :
      'אני עובד מהבית בלבד וגם שכיר בחצי משרה. המשכורת והתקבולים נכנסים לאותו חשבון. אני נעזר בעורך סאונד חיצוני מדי חודש.',
  });
}

export const rehearsalSources: Record<string, string> = {
  '99410001': 'mixed', '9412': 'mixed',
  '99420001': 'business', '9421': 'business', '99420002': 'mixed', '9423': 'mixed',
};

export const businessPurchases: Record<string, string[]> = {
  'שכירות משרד': ['משרד משותף בנמל'],
  תוכנות: ['Adobe Premiere Pro','After Effects','Artlist','גיבוי ענן','AutoCAD','SketchUp','Adobe Acrobat','חוות רינדור'],
  אינטרנט: ['סיב ביתי'], 'הנהלת חשבונות': ['הנהלת חשבונות'],
  חשמל: ['חשמל בבית'], 'עמלות ודמי כרטיס': ['עמלת ניהול חשבון'], ספקים: ['גל סאונד – עריכת קול','אופק מדידות','לב הנדסה','יועצי נגישות כרמל'],
  'הוצאות משרד': ['קרביץ','אביזרי וידאו','ציוד שרטוט','KSP'],
  דלק: ['פז'], שליחויות: ['שליח מהיר'], 'תחבורה ציבורית': ['מוניות העיר'],
};
export const familyPurchases: Record<string, string[]> = {
  שכירות: ['שכר דירה בבית'], מים: ['מים בבית'], פלאפון: ['טלפון אישי'],
  'ביטוח בריאות': ['ביטוח בריאות'], 'שירותי סטרימינג': ['מוזיקה'],
  'תחבורה ציבורית': ['רב קו','רכבת ישראל','מונית העיר'], חניה: ['חניון העיר'],
  'ספרות וקריאה': ['ספרי העיר'],
  כללי: ['שוק הפרחים','חנות הבית','חנות העיצוב'],
  ספורט: ['מועדון ספורט','מחסן ספורט','בריכת הכרמל'], בילויים: ['קולנוע אור'],
  מסעדות: ['קפה נחל','קפה גן','קפה שחר','פלאפל השוק','פיצה בכיכר','מסעדת חוף','גלידת גן'],
  פארם: ['סופר פארם','בית מרקחת'],
  סופרמרקט: ['שופרסל','לחם וחמאה','מכולת צור','מאפיית השדרה','מעדני העמק','סופר שכונתי',
    'ירקניית השוק','המרכול','קצביית השוק','פירות העונה','מכולת גן','מעדניית הנמל'],
};
