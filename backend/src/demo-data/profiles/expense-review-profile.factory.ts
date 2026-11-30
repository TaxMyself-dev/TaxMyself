import { BusinessType, EmploymentType, FamilyStatus, Gender, SourceType } from 'src/enum';
import { DemoProfile } from '../demo-profile.types';
import { expenseReviewSamples } from '../expense-review-scenarios';

export function expenseReviewProfile(banking: boolean): DemoProfile {
  const primary = banking ? '312345678' : '900000027';
  const spouse = '900000019';
  const businesses = [
    { businessNumber: primary, businessName: banking ? 'יוסי כהן — שירותי חשמל' : 'דני לוי — סטודיו לעיצוב גרפי', businessType: BusinessType.LICENSED, advanceTaxPercent: 8 },
    ...(banking ? [{ businessNumber: spouse, businessName: 'יעל כהן — סדנאות יצירה', businessType: BusinessType.EXEMPT, advanceTaxPercent: 5 }] : []),
  ];
  return {
    id: banking ? 'single-ob-ocr-test' : 'expense-review-documents',
    label: banking ? 'יוסי ויעל כהן — זוג עם בנקאות פתוחה — מורשה + פטור' : 'דני לוי — מעצב גרפי יחיד — מורשה ללא בנקאות',
    description: banking
      ? 'יוסי חשמלאי עצמאי עם משרד ומחסן, ויעל מעבירה סדנאות יצירה בחדר שכור. פעילות חודשית לאורך 2026, תנועות לסיווג, חשבוניות עם פירוט מע״מ וקבלות תוכנה בדולר ובאירו, לצד מסמכים חסרים וטעויות חילוץ לבדיקה.'
      : 'דני מעצב גרפי עצמאי עם משרד שכור. מסמכי הוצאות לאורך 2026: שכירות, חשמל, Adobe, הדפסות, פגישות לקוחות ורכישת מחשב. כולל מסמכים לסיווג, שגיאות חילוץ וכפילויות לבדיקה.',
    email: banking ? 'demo+ocr-test@taxmyself.local' : 'demo+expense-review-documents@taxmyself.local',
    password: 'test1234',
    hasOpenBanking: banking,
    syntheticOpenBanking: banking,
    expenseReviewScenario: true,
    user: { fName: banking ? 'יוסי' : 'דני', lName: banking ? 'כהן' : 'לוי', id: primary, phone: '0501234567', gender: Gender.MALE, dateOfBirth: '1985-03-15', city: 'תל אביב', employmentStatus: EmploymentType.SELF_EMPLOYED, familyStatus: banking ? FamilyStatus.MARRIED : FamilyStatus.SINGLE },
    ...(banking ? { spouse: { fName: 'יעל', lName: 'כהן', id: spouse, phone: '0501234568', email: '', gender: Gender.FEMALE, dateOfBirth: '1987-05-10', employmentStatus: EmploymentType.SELF_EMPLOYED } } : {}),
    businesses,
    bills: banking ? businesses.map((b, i) => ({ key: `review-${i}`, billName: i ? 'יעל — חשבון הסדנאות' : 'יוסי — חשבון שירותי החשמל', businessNumberRef: b.businessNumber,
      sources: [{ sourceName: `4033881${i + 1}`, sourceType: SourceType.BANK_ACCOUNT, connectionRole: i ? 'spouse' as const : 'primary' as const }] })) : [],
    transactions: banking ? businesses.flatMap((b, i) => expenseReviewSamples(true, b.businessType).filter(s => s.bank).map(s => ({
      billKey: `review-${i}`, businessNumberRef: b.businessNumber, merchantName: s.supplier,
      transactionDate: s.date, amount: -Number(s.amount.toFixed(2)), currency: 'ILS' as const,
    }))) : [],
    seedDriveFiles: { sourceDir: 'generated-expense-review' },
  };
}
