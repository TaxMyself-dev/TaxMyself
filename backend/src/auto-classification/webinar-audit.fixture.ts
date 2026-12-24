// Rehearsal expectations for the isolated MySQL tests. Keep independent of
// the decision function so a new merchant cannot inherit an unchecked result.
import { emptySetup, validateSetup } from '../agent-onboarding/setup.domain';
import type { OnboardingDemoKey } from '../demo-data/onboarding/access';

export function rehearsal(key: OnboardingDemoKey) {
  const tamar = key === 'exempt';
  return validateSetup({
    ...emptySetup(),
    activity: tamar ? 'עיצוב גרפי, מיתוג ועימוד ספרים' : 'פיתוח תוכנה, תחזוקת מערכות ושירותי ענן',
    workplace: 'office', paidPremises: 'yes', vehicle: 'yes', vehicleUse: 'mixed',
    materials: 'yes', materialDetails: tamar ? 'נייר להגהות ולוחות לתצוגה' : 'אביזרי מחשב וציוד לעמדת הפיתוח',
    employees: 'no', subcontractors: 'yes', businessTravelAbroad: 'no', imports: 'no', deductedExpenses: 'no',
    businessStory: tamar ? 'אני שוכרת סטודיו ונעזרת בבית דפוס להפקת ספרים.' :
      'אני שוכר משרד, משלם לספק בדיקות תוכנה ומשתמש בשרתי ענן. מיכל שכירה.',
  });
}

export const rehearsalSources: Record<string, string> = {
  '99410001': 'business', '9411': 'business', '9412': 'mixed',
  '99420001': 'business', '9421': 'business', '99420002': 'home', '9422': 'home', '9423': 'mixed',
};

export const businessPurchases: Record<string, string[]> = {
  'שכירות משרד': ['סטודיו נייר','חדר עבודה בנמל'],
  תוכנות: ['Adobe','Canva','גיבוי ענן','GitHub','JetBrains','ניטור שרתים','שרת ניסוי','ענן פסגה'],
  אינטרנט: ['סיב לעסק'], 'הנהלת חשבונות': ['הנהלת חשבונות'],
  חשמל: ['חשמל במשרד','חשמל בסטודיו'], ספקים: ['דפוס אור','בדיקות תוכנה'],
  'הוצאות משרד': ['קרביץ','פוטו הדר','מחשבי פסגה','KSP'],
  דלק: ['פז'], שליחויות: ['שליח מהיר'], 'תחבורה ציבורית': ['מוניות העיר'],
};
export const familyPurchases: Record<string, string[]> = {
  שכירות: ['שכר דירה בבית'], חשמל: ['חשמל בבית'], פלאפון: ['טלפון אישי'],
  'ביטוח בריאות': ['ביטוח בריאות'], 'שירותי סטרימינג': ['מוזיקה'],
  'תחבורה ציבורית': ['רב קו','רכבת ישראל','מונית העיר'], חניה: ['חניון העיר'],
  'ספרות וקריאה': ['ספרי העיר'], חוגים: ['חוג שחייה'],
  כללי: ['שוק הפרחים','חנות הבית','צעצועי עץ'],
  ספורט: ['מועדון ספורט','מחסן ספורט'], בילויים: ['קולנוע אור'],
  מסעדות: ['קפה נחל','קפה גן','קפה שחר','פלאפל השוק','פיצה בכיכר','מסעדת חוף','גלידת גן'],
  פארם: ['סופר פארם','בית מרקחת'],
  סופרמרקט: ['שופרסל','לחם וחמאה','מכולת צור','מאפיית השדרה','מעדני העמק','סופר שכונתי',
    'ירקניית השוק','המרכול','קצביית השוק','פירות העונה','מכולת גן','מעדניית הנמל'],
};
