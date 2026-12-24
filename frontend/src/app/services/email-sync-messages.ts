import type { GmailDurableRun } from './integrations.service';
import { EMAIL_LINK_REASONS } from './email-document-links.service';

export function countStates(counts:Record<string,number>|undefined, states:string[]):number {
  return states.reduce((sum,state)=>sum+(counts?.[state]||0),0);
}
export function emailRunNeedsHandling(run?:GmailDurableRun):boolean {
  return !!run && run.scan_state==='DONE' && !run.error_code && ['COMPLETE','PARTIAL'].includes(run.pull_state) && ['COMPLETE','ATTENTION'].includes(run.processing_state) && (run.processing_state==='ATTENTION'||countStates(run.attachments,['BLOCKED'])>0);
}
function mailAccessCode(code: string | null | undefined): string | null | undefined {
  if (code === 'ACCESS') return 'EMAIL_ACCESS_DENIED';
  if (code === 'WAIT_TIMEOUT') return 'EMAIL_WAIT_TIMEOUT';
  if (code === 'AUTH') return 'EMAIL_RECONNECT_REQUIRED';
  return code;
}

export function canReconnectEmail(code: string | null | undefined): boolean {
  const normalized = mailAccessCode(code);
  return normalized === 'EMAIL_ACCESS_DENIED' || normalized === 'EMAIL_RECONNECT_REQUIRED';
}

export function emailSyncErrorMessage(code: string | null | undefined, run?:GmailDurableRun): string {
  const messages: Record<string, string> = {
    EMAIL_RECONNECT_REQUIRED: 'ספק המייל דורש לאמת מחדש את החיבור. יש לחבר מחדש את החשבון.',
    EMAIL_ACCESS_DENIED: 'לא ניתן לגשת לתיבה עם ההרשאות הנוכחיות. יש לבדוק את הרשאות החיבור לפני ניסיון נוסף.',
    EMAIL_CONFIGURATION: 'משיכת המסמכים נעצרה עקב תקלה בהגדרת החיבור. יש לפנות לתמיכה.',
    USER_STOPPED: 'יתרת הטיפול בוטלה. מסמכים שכבר נקלטו נשמרו.',
    EMAIL_WAIT_TIMEOUT: 'הטיפול נעצר לאחר חמש דקות ללא התקדמות. המסמכים שנקלטו נשמרו.',
    EMAIL_RETRY_PENDING: 'אירעה תקלה זמנית במשיכת המסמכים. המערכת תנסה שוב אוטומטית.',
    EMAIL_RETRY_EXHAUSTED: 'משיכת המסמכים לא הושלמה לאחר כמה ניסיונות. מסמכים שכבר נקלטו נשמרו. אפשר להתחיל משיכה נוספת.',
  };
  const message = messages[mailAccessCode(code) || ''] || messages[mailAccessCode(run?.error_code) || ''];
  if (message) return message;
  if ((emailRunNeedsHandling(run) && countStates(run?.attachments,['BLOCKED'])>0) || code==='Documents retained for manual handling; the mail cursor was not advanced.')
    return 'סריקת המיילים הסתיימה. חלק מהקישורים או הקבצים לא נקלטו ודורשים טיפול; המסמכים שנקלטו נשמרו. פירוט הסיבות מופיע בפרטי המשיכה.';
  if (emailRunNeedsHandling(run) && run?.pull_state==='PARTIAL')
    return 'סריקת המיילים הסתיימה. יש פריטים לטיפול; ראו את פירוט הסיבות בפרטי המשיכה וברשימת המסמכים.';
  if (run?.processing_state==='ATTENTION' && run.pull_state==='COMPLETE')
    return 'משיכת המסמכים הסתיימה. חלק מהמסמכים שנשמרו דורשים טיפול בעיבוד; ראו את הפירוט בפרטי המשיכה.';
  return 'משיכת המסמכים לא הושלמה, וסיבת התקלה אינה זמינה כרגע. מסמכים שכבר נקלטו נשמרו. אפשר לנסות שוב; אם התקלה חוזרת, יש לפנות לתמיכה.';
}
export function emailConnectionIssueMessage(code: string | null | undefined): string {
  return code === 'EMAIL_RECONNECT_REQUIRED' || code === 'EMAIL_ACCESS_DENIED' ? emailSyncErrorMessage(code)
    : 'לא ניתן לאמת כרגע את הגישה לתיבת המייל. אפשר לאמת מחדש את החיבור. מסמכים שכבר נקלטו נשמרו.';
}
export function emailRunPullLabel(run:GmailDurableRun):string {
  return run.pull_state==='COMPLETE' ? 'הושלם' : emailRunNeedsHandling(run) ? 'הסריקה הסתיימה; יש פריטים לטיפול' :
    ({COMPLETE:'הושלם',PARTIAL:'המשיכה לא הושלמה',RUNNING:'בתהליך',RETRY:'ממתין לניסיון נוסף'} as Record<string,string>)[run.pull_state]||run.pull_state;
}
export function emailRunIssueLines(run:GmailDurableRun):{label:string;count:number}[] {
  const groups=new Map<string,number>();
  for(const issue of run.issues||[]) {
    let label:string;
    if(issue.state==='RETRY') label=issue.scope==='message'?'קריאת הודעות ממתינה לניסיון אוטומטי נוסף':'קליטת פריטים ממתינה לניסיון אוטומטי נוסף';
    else if(issue.code==='ATTACHMENT_EMPTY') label='קבצים מצורפים שהתקבלו ללא תוכן — יש להעלות קובץ תקין';
    else if(issue.code==='ATTACHMENT_TOO_LARGE') label='קבצים מצורפים שגודלם מעל 10MB — יש להקטין את הקובץ לפני העלאה';
    else if(issue.code==='ATTACHMENT_UNSUPPORTED_TYPE') label='קבצים מצורפים בפורמט שאינו נתמך';
    else if(issue.scope==='link') label=EMAIL_LINK_REASONS[issue.code||'']||'הורדת הקישור לא הושלמה; הסיבה אינה ידועה';
    else label=issue.scope==='message'?'הודעות שלא ניתן היה לקרוא; הסריקה שלהן לא הושלמה':'קבצים מצורפים שלא ניתן היה לקלוט';
    groups.set(label,(groups.get(label)||0)+issue.count);
  }
  if(!run.issues) {
    const blocked=countStates(run.attachments,['BLOCKED'])+countStates(run.messages,['BLOCKED']);
    if(blocked) groups.set('פריטים שלא נקלטו; פירוט הסיבות אינו זמין בריצה הישנה',blocked);
    const retry=countStates(run.attachments,['RETRY'])+countStates(run.messages,['RETRY']);
    if(retry)groups.set('פריטים הממתינים לניסיון אוטומטי נוסף',retry);
  }
  const states:Record<string,string>={
    PASSWORD_REQUIRED:'מסמכים מוגנים בסיסמה — יש להעלות עותק פתוח מרשימת המסמכים',
    AWAITING_APPROVAL:'מסמכים שממתינים לבדיקה ולאישור ברשימת המסמכים',
    BLOCKED_INVALID:'מסמכים שלא ניתן לעבד כקובץ תקין',
    BLOCKED_LIMIT:'מסמכים שחורגים ממגבלות העיבוד',
    WORK_BLOCKED:'מסמכים שעיבודם דורש טיפול — ראו את הסיבה ברשימת המסמכים',
    DELETE_BLOCKED:'מסמכים שמחיקתם חסומה ונדרש טיפול',
    DELETE_UNCONFIRMED:'מסמכים שמחיקתם טרם אומתה',
    DELETE_RETRY:'מחיקות הממתינות לניסיון אוטומטי נוסף',
  };
  for(const [state,label] of Object.entries(states)) if(run.documents?.[state])groups.set(label,run.documents[state]);
  return [...groups].map(([label,count])=>({label,count}));
}

export function emailRunProgressMessage(run:GmailDurableRun):string {
  const analysing=run.processing_state==='RUNNING';
  if(run.pull_state==='RUNNING') return analysing
    ? 'משיכת המסמכים מהמייל נמשכת, ובמקביל מתבצע ניתוח של מסמכים שכבר נקלטו.'
    : 'משיכת המסמכים מהמייל מתבצעת כעת.';
  if(run.pull_state==='RETRY') return analysing
    ? 'המשיכה ממתינה לניסיון נוסף. ניתוח המסמכים שכבר נקלטו מתבצע כעת.'
    : 'משיכת המסמכים ממתינה לניסיון נוסף.';
  if(analysing) return emailRunNeedsHandling(run)
    ? 'סריקת המיילים הסתיימה עם פריטים לטיפול. ניתוח המסמכים שנקלטו מתבצע כעת.'
    : run.pull_state==='COMPLETE'
    ? 'משיכת המסמכים הסתיימה. ניתוח המסמכים מתבצע כעת.'
    : 'ניתוח המסמכים שנקלטו מתבצע כעת; המשיכה לא הושלמה.';
  return '';
}
export function emailRunAnalysisLabel(value:string):string {
  return ({RUNNING:'ניתוח ועיבוד מתבצעים',WAITING:'ממתין לניתוח',COMPLETE:'הניתוח והעיבוד הסתיימו',ATTENTION:'יש פריטים לטיפול'} as Record<string,string>)[value]||value;
}

/** One truthful activity label across settings, onboarding and the new Home. */
export function emailRunActivityMessage(run:Pick<GmailDurableRun,'activity'|'pull_state'|'processing_state'>):string {
  switch(run.activity?.phase) {
    case 'ACTIVE':return run.pull_state==='RUNNING'?'משיכת המסמכים מהמייל מתבצעת כעת.':'מתבצע טיפול במסמכים שכבר נקלטו.';
    case 'WAITING':return 'המסמכים ממתינים לטיפול בשלב הבא. לא זוהתה פעולה פעילה כרגע.';
    case 'DELAYED':return 'הטיפול מתעכב: לא נרשמה התקדמות בדקה האחרונה. המסמכים שכבר נקלטו נשמרו. לאחר חמש דקות ללא התקדמות הטיפול ייעצר.';
    case 'STOPPING':return 'עוצרים את המשך הטיפול. ממתינים לסיום בטוח של פעולה שכבר התחילה.';
    case 'STOPPED':return 'הטיפול נעצר לאחר חמש דקות ללא התקדמות. המסמכים שכבר נקלטו נשמרו. אפשר לנסות שוב או לבטל את יתרת הטיפול.';
    case 'CANCELLED':return 'יתרת הטיפול בוטלה. המסמכים שכבר נקלטו נשמרו.';
    case 'COMPLETE':return 'הטיפול הסתיים.';
    default:return emailRunProgressMessage(run as GmailDurableRun);
  }
}
