import { ApprovalStatus, ExpenseReportScope } from '../enum';

// Only whole replies qualify. Leave additional context and conflicting statements
// to the ordinary classification path.
export function clarificationReply(answer?: string | null) {
  const text = answer?.trim().replace(/\s+/g, ' ').replace(/[.!…]+$/, '').trim();
  if (!text) return;
  if (/^(?:אני )?לא (?:יודע(?:ת)?|זוכר(?:ת)?|בטוח(?:ה)?)$/.test(text)) return 'unsure';
  if (/^(?:זה |זו |זאת )?לא (?:רל(?:וו?|ב)נטי(?:ת)?(?: לעסק(?: שלי)?)?|מעניין(?: אותי)?|קשור(?:ה)? לעסק(?: שלי)?)$/.test(text))
    return 'dismiss';
}

export function miscellaneousId(catalog: readonly {
  id: number; name: string; category?: { name: string }; isPrivate: boolean;
  approvalStatus: string; account?: { isActive: boolean; reportScope: string };
}[]) {
  const matches = catalog.filter(c => c.name === 'שונות' && c.category?.name === 'שונות' &&
    !c.isPrivate && c.approvalStatus === ApprovalStatus.APPROVED &&
    c.account?.isActive && c.account.reportScope === ExpenseReportScope.PNL);
  return matches.length === 1 ? matches[0].id : undefined;
}

export const dismissalReason = 'המשתמש ציין שהתשלום אינו קשור לעסק';
