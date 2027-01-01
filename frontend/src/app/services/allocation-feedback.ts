import type { AllocationSummary } from './shaam.service';

const labels = new Map(Object.entries({
  invoice_date: 'תאריך החשבונית', invoice_issuance_date: 'תאריך ההפקה',
  invoice_type: 'סוג החשבונית', invoice_reference_number: 'מספר החשבונית',
  customer_vat_number: 'מספר העוסק של הלקוח', vat_number: 'מספר העוסק של המנפיק',
  payment_amount: 'סכום לפני מע״מ', payment_amount_including_vat: 'סכום כולל מע״מ',
  vat_amount: 'סכום המע״מ', discount: 'הנחה', amount_before_discount: 'סכום לפני הנחה',
}));

function safeDetails(item?: AllocationSummary) {
  const field = labels.get(item?.field ?? '');
  const code = ['434', 'INVALID_TOKEN', 'INVALID_SCOPE'].find(value => value === item?.code);
  const metadata = [];
  let support = '';
  if (field) metadata.push('שדה ' + field);
  if (code) metadata.push('קוד ' + code);
  const time = Date.parse(item?.submittedAt ?? '');
  if (Number.isFinite(time)) metadata.push(new Date(time).toLocaleString('he-IL', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem',
  }));
  if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(item?.requestId ?? '')) {
    support = '\nמזהה לתמיכה\n\u2066' + item!.requestId + '\u2069';
  }
  return {field, code, metadata, support};
}

export function draftFeedback(item: AllocationSummary) {
  const {field, code, metadata, support} = safeDetails(item);
  const reason = (): string => {
    switch (item.state) {
      case 'VALIDATION_FAILED':
      case 'REJECTED':
      case 'DEFINITIVE_FAILURE':
        if (code === 'INVALID_TOKEN') return 'החיבור לשע״מ אינו תקף. התחברו מחדש בהגדרות.';
        if (code === 'INVALID_SCOPE') return 'אין הרשאה לבקשת הקצאה. בדקו את ההרשאות בשע״מ.';
        if (code === '434') return 'שע״מ דחה את הבקשה כי תאריך החשבונית ישן מדי.';
        if (item.state === 'DEFINITIVE_FAILURE') return 'הבקשה נכשלה. בדקו את החיבור לשע״מ.';
        if (field) return 'שע״מ דחה את הבקשה. בדקו את ' + field + '.';
        return item.providerValidation || item.state === 'REJECTED'
          ? 'שע״מ דחה את הבקשה. אין פירוט נוסף.'
          : 'בדיקת הנתונים נכשלה. אין פירוט נוסף.';
      case 'APPROVED': return 'ההקצאה התקבלה. השלימו את ההפקה ללא בקשה נוספת.';
      case 'PROCESSING': return 'הבקשה בטיפול. המתינו ואל תשלחו שוב.';
      case 'UNKNOWN_OUTCOME': return 'התוצאה אינה ידועה. אין לשלוח שוב עד לבירור מול רשות המסים.';
      case 'NEVER_SENT':
      case 'MANUAL': return '';
      default: return 'אין פירוט זמין. פנו לתמיכה.';
    }
  };
  return {reason: reason(), support: (metadata.join(' · ') + support).trim()};
}

export function allocationFeedback(item?: AllocationSummary): string {
  const {field, code, metadata, support} = safeDetails(item);
  const missing = !field && !code ? ' לא נשמר פירוט נוסף לניסיון הזה.' : '';
  function reason(): string {
    if (item?.localAmountMismatch) return 'הבקשה נעצרה במערכת לפני השליחה. הסכום הכולל אינו תואם לסכום לפני מע״מ בתוספת המע״מ. יש לפנות לתמיכה.';
    if (item?.canCorrectRecipient) return 'הבקשה נדחתה.' + missing + ' יש לאמת את מספר הלקוח לפני תיקון ושליחה חוזרת.';
    switch (item?.state) {
      case 'NEVER_SENT':
      case 'LOCAL_VALIDATION':
        if (item.state === 'NEVER_SENT' && !field) return 'אין ניסיון הקצאה מתועד. אפשר לבחור דרך להמשך ההפקה.';
        return 'הנתונים לא עברו בדיקה במערכת. הבקשה לא נשלחה לשע״מ. יש לבדוק את השדה ולפנות לתמיכה.';
      case 'VALIDATION_FAILED':
        return code === '434'
          ? 'שע״מ דחה את הבקשה כי תאריך החשבונית ישן מדי. יש לבדוק את התאריך ולפנות לתמיכה.'
          : (item.providerValidation || field || code ? 'שע״מ דחה את נתוני הבקשה.' : 'בדיקת הנתונים נכשלה.') + missing + ' יש לבדוק את פרטי המסמך ולפנות לתמיכה.';
      case 'REJECTED': return 'שע״מ דחה את הבקשה.' + missing + ' יש לפנות לתמיכה לפני המשך ההפקה.';
      case 'DEFINITIVE_FAILURE': return 'הבקשה לשע״מ נכשלה.' + missing + ' יש לבדוק את החיבור לשע״מ בהגדרות לפני ניסיון נוסף.';
      case 'UNKNOWN_OUTCOME': return 'תוצאת הבקשה אינה ידועה. אין לבקש מספר נוסף עד לבירור מנהל מול רשות המסים.';
      case 'PROCESSING': return 'הבקשה בטיפול. יש להמתין ולא לשלוח שוב.';
      case 'ALLOCATED_LOCAL_FINALIZATION_PENDING': return 'מספר ההקצאה נשמר. יש להשלים את ההפקה במערכת ללא בקשת מספר נוסף.';
      case 'SAFE_TO_RETRY': return 'הבירור הסתיים ואפשר להגיש בקשה נוספת.';
      case 'APPROVED':
      case 'APPROVED_MANUAL': return 'מספר ההקצאה נשמר.';
      case 'FINALIZED': return 'ההפקה הושלמה. יש לרענן את הרשימה.';
      default: return 'אין פירוט זמין. יש לבדוק את מצב ההקצאה במסמכים שהפקתי לפני פעולה נוספת.';
    }
  }
  return [reason(), metadata.join(' · ')].filter(Boolean).join('\n') + support;
}

export function allocationError(error: any): string {
  if (error?.error?.allocation) return allocationFeedback(error.error.allocation);
  if (error?.status === 428) return 'נדרשת התחברות מחדש לשע״מ.';
  const code = error?.error?.code;
  return allocationFeedback({
    state: code === 'ALLOCATION_OUTCOME_UNKNOWN' ? 'UNKNOWN_OUTCOME'
      : code === 'ALLOCATION_REQUEST_IN_PROGRESS' ? 'PROCESSING' : '',
    requestId: null,
  });
}
