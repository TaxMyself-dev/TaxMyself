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
  'שכירות משרד': ['רציף 18 – חללי עבודה'],
  תוכנות: ['Adobe Premiere Pro','After Effects','Artlist','CloudNest Backup','AutoCAD','SketchUp','Adobe Acrobat','RenderNest Cloud'],
  אינטרנט: ['בזק – Bfiber'], 'הנהלת חשבונות': ['איילת רונן – הנהלת חשבונות'],
  חשמל: ['חברת החשמל לישראל'], 'עמלות ודמי כרטיס': ['עמלת ניהול חשבון'], ספקים: ['גל סאונד – עריכת קול','אופק מדידות','לב הנדסה','יועצי נגישות כרמל'],
  'הוצאות משרד': ['קרביץ','פריים פלוס – ציוד צילום','קו ומידה – ציוד שרטוט','KSP'],
  דלק: ['פז'], שליחויות: ['ברק אקספרס שליחויות'], 'תחבורה ציבורית': ['מוניות מפרץ חיפה'],
};
export const familyPurchases: Record<string, string[]> = {
  שכירות: ['העברה לדניאל לביא – שכ״ד'], מים: ['מי כרמל – חשבון מים'], פלאפון: ['פלאפון תקשורת'],
  'ביטוח בריאות': ['הראל – ביטוח בריאות'], 'שירותי סטרימינג': ['Spotify Premium'],
  'תחבורה ציבורית': ['רב קו','רכבת ישראל','מוניות חורב'], חניה: ['חניון שער הנמל'],
  'ספרות וקריאה': ['דפדפת ספרים – חורב'],
  כללי: ['פרחי נורית – מוריה','ביתילי – חוצות המפרץ','לוטם הום דיזיין'],
  ספורט: ['פיט פלוס – כרמל','ספרינט ספורט – גרנד קניון','בריכת הכרמל'], בילויים: ['סינמה אורות – לב המפרץ'],
  מסעדות: ['קפה טחנת הקמח','קפה ברוש – מרכז הכרמל','שחר רוסטרס – חיפה','פלאפל האחים עזרא','פיצה רומא – זיו','טברנה סאלינה – בת גלים','ג׳לטו לוצ׳יה – מוריה'],
  פארם: ['סופר פארם','בית מרקחת נוף ים'],
  סופרמרקט: ['שופרסל','לחם וחמאה','מכולת צור','מאפיית השדרה','מעדני העמק','סופר נווה דוד',
    'הירקן של אבי – תלפיות','מרקט 24 – אחוזה','אטליז האחים חדד','בוסתן הכרמל – פירות וירקות','המכולת של ניסים – נווה שאנן','מעדניית הנמל'],
};
