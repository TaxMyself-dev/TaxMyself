import { BusinessType } from 'src/enum';

/** Fictional businesses and fixed 2026 activity; amounts are illustrative. */
export type ReviewScenario = 'ready' | 'unclassified' | 'unclassified-transaction' | 'extraction-error' | 'foreign' | 'duplicate-a' | 'duplicate-b' | 'missing-document' | 'physical-document' | 'private' | 'rejected';
export interface ReviewSample {
  key: string; scenario: ReviewScenario; date: string;
  supplier: string; supplierEnglish: string;
  description: string; descriptionEnglish: string;
  amount: number; currency: 'ILS' | 'USD' | 'EUR';
  bank: boolean; document: boolean; recurring: boolean;
  category: string; subCategory: string;
  documentType?: 'invoice' | 'receipt' | 'tax_invoice_receipt';
  /** Illustrative source-document amounts, independent of the buyer's recognition percentages. */
  vatExemptAmount?: number;
}

export function expenseReviewSamples(hasBanking: boolean, businessType = BusinessType.LICENSED): ReviewSample[] {
  const workshop = businessType === BusinessType.EXEMPT;
  const designer = !hasBanking;
  const samples: ReviewSample[] = [];
  for (let month = 1; month <= 12; month++) {
    const mm = String(month).padStart(2, '0');
    const add = (key: string, day: number, supplier: string, supplierEnglish: string, amount: number,
      subCategory: string, description: string, descriptionEnglish: string, options: Partial<ReviewSample> = {}) => {
      samples.push({ key: `${mm}-${key}`, scenario: 'ready', date: `2026-${mm}-${String(day).padStart(2, '0')}`,
        supplier, supplierEnglish, amount: Number(amount.toFixed(2)), currency: 'ILS', bank: hasBanking,
        document: true, recurring: true, category: 'עסק', subCategory, description, descriptionEnglish, ...options });
    };
    add('rent', 1, workshop ? 'בית היוצרים — חדר סדנאות' : designer ? 'מרכז העסקים השדרה' : 'נכסי הדר — משרד ומחסן',
      workshop ? 'Creators House' : designer ? 'Avenue Business Center' : 'Hadar Properties',
      workshop ? 1250 : designer ? 3540 : 2950, 'שכירות משרד',
      workshop ? `שכירת חדר לסדנאות יצירה — ${mm}/2026` : `שכירות חודשית למשרד${designer ? '' : ' ולמחסן כלי עבודה'} — ${mm}/2026`,
      workshop ? `Workshop room rental, ${mm}/2026` : `Office rental, ${mm}/2026`);
    add('internet', 5, 'בזק', 'Bezeq', designer ? 149 : workshop ? 99 : 129, 'אינטרנט',
      'אינטרנט בחלל העבודה', 'Internet connection at the workplace', { category: 'דיור והוצאות הבית' });
    if (month % 2 === 0) {
      const seasonal = [0, 428.62, 0, 346.18, 0, 518.47, 0, 684.31, 0, 459.26, 0, 507.83][month - 1];
      add('electricity', 12, 'חברת החשמל', 'Israel Electric Corporation', seasonal * (workshop ? 0.55 : designer ? 0.82 : 1),
        'חשמל', `חשמל בחלל העבודה עבור חודשים ${month - 1}–${month}/2026`, 'Two-month workplace electricity bill',
        { category: 'דיור והוצאות הבית', bank: hasBanking && month % 4 !== 0,
          scenario: [2, 8].includes(month) ? 'extraction-error' : 'ready' });
    }
    add('supplies', 8 + month % 3, workshop ? 'ארטא — חומרי יצירה' : designer ? 'דפוס קו וצבע' : 'חשמל ישיר',
      workshop ? 'Arta Art Supplies' : designer ? 'Line and Color Printing' : 'Direct Electric Supplies',
      (workshop ? 178 : designer ? 328 : 825) + (month * 73 % 290) + 0.9, workshop ? 'ספקים' : designer ? 'הוצאות משרד' : 'ספקים',
      workshop ? 'צבעים, מכחולים וחומרי יצירה לסדנאות' : designer ? 'הדפסת דוגמאות צבע וחוברות ללקוחות' : 'כבלים, מפסקים ושקעים לעבודות אצל לקוחות',
      workshop ? 'Paints, brushes and workshop materials' : designer ? 'Client proofs and printed brochures' : 'Cables, switches and sockets for client jobs',
      { scenario: [3, 10].includes(month) ? 'unclassified' : 'ready', bank: hasBanking && ![3, 10].includes(month) });
    add('office-groceries', 14, month % 2 ? 'שופרסל' : 'רמי לוי', month % 2 ? 'Shufersal' : 'Rami Levy',
      82.4 + (month * 17 % 90), 'כיבוד', workshop ? 'קפה, תה וכיבוד למשתתפי הסדנאות' : 'קפה, תה וחלב לפגישות עם לקוחות במשרד',
      'Coffee, tea and refreshments for business meetings', { bank: hasBanking && month % 3 !== 0,
        ...(month === 6 ? { vatExemptAmount: 30 } : {}) });
    const foreignSoftware = designer || workshop || month % 2 === 0;
    const softwareCurrency = designer ? (month > 6 ? 'EUR' : 'USD') : month % 4 === 0 ? 'EUR' : 'USD';
    add('software', 16, designer ? 'Adobe Creative Cloud' : workshop ? 'Canva' : foreignSoftware ? (softwareCurrency === 'EUR' ? 'Dropbox' : 'Microsoft 365') : 'חשבונית ירוקה',
      designer ? 'Adobe Creative Cloud' : workshop ? 'Canva' : foreignSoftware ? (softwareCurrency === 'EUR' ? 'Dropbox' : 'Microsoft 365') : 'Green Invoice',
      designer ? 59.99 : workshop ? 15 : foreignSoftware ? (softwareCurrency === 'EUR' ? 11.99 : 12.5) : 129,
      'תוכנות', designer ? 'מנוי חודשי לתוכנות עיצוב' : workshop ? 'מנוי לעיצוב הזמנות וחומרי סדנה' : foreignSoftware ? 'מנוי תוכנה לניהול קבצים ועבודה משרדית' : 'מנוי להפקת חשבוניות והצעות מחיר',
      designer ? 'Monthly design software subscription' : workshop ? 'Workshop invitation design subscription' : foreignSoftware ? 'Monthly cloud storage and office software subscription' : 'Monthly invoicing and quotation subscription',
      { bank: false, currency: foreignSoftware ? softwareCurrency : 'ILS', scenario: foreignSoftware ? 'foreign' : 'ready',
        documentType: foreignSoftware ? 'receipt' : 'tax_invoice_receipt' });
    add('fuel', 19 + month % 4, month % 2 ? 'פז' : 'סונול', month % 2 ? 'Paz' : 'Sonol',
      (workshop ? 145 : designer ? 210 : 355) + (month * 41 % 160) + 0.37, 'דלק',
      workshop ? 'נסיעות לרכישת חומרים ולהעברת סדנאות' : designer ? 'נסיעות לפגישות לקוחות ולבית הדפוס' : 'נסיעות לביצוע עבודות חשמל אצל לקוחות',
      'Fuel for client visits and business errands', { category: 'רכב ותחבורה',
        document: !hasBanking || month % 3 !== 0, scenario: hasBanking && month % 3 === 0 ? 'missing-document' : 'ready' });
    if (month % 3 === 0) add('accounting', 25, 'ליאת ברק — הנהלת חשבונות', 'Liat Barak Bookkeeping', workshop ? 450 : 1062,
      'הנהלת חשבונות', 'שירותי הנהלת חשבונות לרבעון', 'Quarterly bookkeeping services');
    if (month % 2 === 1) add('advertising', 23, 'סטודיו מדיה מקומית', 'Local Media Studio', workshop ? 236 : designer ? 590 : 472,
      'שיווק ופרסום', workshop ? 'פרסום מחזור סדנאות חדש' : 'קידום העסק וחיפוש לקוחות באזור', 'Local advertising campaign',
      { bank: false, documentType: 'invoice' });
    if (hasBanking && month % 2 === 0) add('stationery', 27, 'קרביץ', 'Kravitz', 58.9 + month * 3, 'הוצאות משרד',
      'נייר, עטים וקלסרים — מסמך נייר שמור', 'Paper, pens and folders; original paper receipt retained',
      { document: false, scenario: 'physical-document' });
    if (hasBanking) {
      if ([1, 6, 11].includes(month)) {
        add('unclassified-shop', 7, workshop ? 'חנות חומרי יצירה מקומית' : 'טמבור מרכז העיר',
          workshop ? 'Local Art Supply Shop' : 'Town Hardware Store', 167.9 + month * 13, '',
          'תשלום חדש בכרטיס — ממתין לסיווג', 'New card payment awaiting classification',
          { category: '', scenario: 'unclassified-transaction', document: false, recurring: false });
        add('unclassified-cafe', 11, 'קפה השדרה', 'Avenue Cafe', 56 + month * 2, '',
          'תשלום בבית קפה — יש לבדוק אם עסקי או פרטי', 'Cafe payment; decide whether business or personal',
          { category: '', scenario: 'unclassified-transaction', document: false, recurring: false });
      }
      add('household-groceries', 28, 'שופרסל — קנייה משפחתית', 'Shufersal Household Shopping', 487.6 + (month * 97 % 330),
        'סופרמרקט', 'קניות לבית ולמשפחה — לא הוצאה של העסק', 'Household grocery shopping, private expenditure',
        { category: 'אוכל וצריכה שוטפת', document: false, scenario: 'private' });
      if ([4, 9].includes(month)) add('rejected-shopping', 26, 'רמי לוי — קנייה פרטית שנדחתה', 'Rami Levy Private Shopping', 314.8 + month,
        'כיבוד', 'קנייה פרטית שסווגה בטעות ככיבוד ונפסלה ידנית', 'Private shopping initially misclassified; explicitly rejected',
        { document: false, recurring: false, scenario: 'rejected' });
    }
    if ([5, 11].includes(month)) for (const suffix of ['a', 'b'] as const) add(`courier-duplicate-${suffix}`, 18,
      'צ׳יטה שליחויות', 'Cheetah Delivery', 118 + month, 'שליחויות',
      workshop ? 'משלוח ערכות יצירה למשתתפים' : designer ? 'משלוח חומר מודפס ללקוח' : 'משלוח חלקי חשמל לאתר עבודה',
      'Business delivery; two uploads to exercise duplicate review', { bank: false, recurring: false, scenario: `duplicate-${suffix}` });
    if (month === 1) add('furniture', 22, 'איקאה', 'IKEA', workshop ? 1190 : 1890, 'ריהוט',
      workshop ? 'מדפים לאחסון חומרי הסדנאות' : 'כיסא עבודה ושולחן למשרד', 'New workplace furniture',
      { category: 'רכוש קבוע (פחת)', recurring: false });
    if (month === 1 && hasBanking && !workshop) add('computer-january', 15, 'KSP — מחשב לעסק', 'KSP', 5900, 'מחשב',
      'מחשב נייד להכנת הצעות מחיר ותוכניות עבודה', 'Business laptop for quotations and electrical work plans',
      { category: 'רכוש קבוע (פחת)', recurring: false });
    if (month === 3) add('computer', 24, 'KSP', 'KSP', designer ? 8490 : workshop ? 3290 : 4590, 'מחשב',
      designer ? 'מחשב לעריכת גרפיקה והפקת קבצי דפוס' : 'מחשב נייד לניהול העסק', 'One-time business computer purchase',
      { category: 'רכוש קבוע (פחת)', recurring: false });
    if (month === 6) add('training', 17, workshop ? 'בית הספר לאמנות מעשית' : designer ? 'מכללת עיצוב דיגיטלי' : 'מרכז הדרכת חשמלאים',
      'Professional Training Center', workshop ? 720 : designer ? 1652 : 1180, 'ייעוץ והשתלמויות',
      workshop ? 'השתלמות בטכניקות הדפס לסדנאות' : designer ? 'קורס טיפוגרפיה ועיצוב דיגיטלי' : 'השתלמות באיתור תקלות ובטיחות חשמל',
      'Professional skills workshop', { recurring: false, bank: false });
    if (month === 10) add('vehicle-service', 13, 'מוסך הגבעה', 'Hill Garage', workshop ? 826 : designer ? 1180 : 2242,
      'טיפולים', 'טיפול תקופתי ברכב המשמש גם לנסיעות עסקיות', 'Periodic vehicle maintenance',
      { category: 'רכב ותחבורה', recurring: false });
  }
  return samples;
}
