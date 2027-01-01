import { BadRequestException } from '@nestjs/common';
import type { DocDataDto } from '../../documents/dtos/doc-data.dto';
import { DocumentType, VAT_RATES, VatOptions } from '../../enum';
import { isValidIsraeliId } from '../../shared/israeli-id';

export const ACCOUNTING_SOFTWARE_NUMBER = 258001;

function reject(field: string, message: string): never {
  throw new BadRequestException({ code: 'ALLOCATION_PREFLIGHT', field, message });
}

function israelDay(now: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem' }).format(now);
}

// Tax Authority FAQ: one calendar year back and 30 days forward, both inclusive.
export function checkInvoiceDate(value: unknown, now = new Date()): string {
  const day = value instanceof Date && Number.isFinite(value.getTime())
    ? value.toISOString().slice(0, 10) : value;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
    reject('invoice_date', 'יש לבחור תאריך חשבונית תקין.');
  }
  const today = israelDay(now);
  const lower = new Date(today);
  lower.setUTCFullYear(lower.getUTCFullYear() - 1);
  if (today.endsWith('02-29')) lower.setUTCDate(0);
  const upper = new Date(today);
  upper.setUTCDate(upper.getUTCDate() + 30);
  if (day < lower.toISOString().slice(0, 10) || day > upper.toISOString().slice(0, 10)) {
    reject('invoice_date', 'ניתן לבקש הקצאה לתאריך עד שנה אחורה ועד 30 יום קדימה.');
  }
  return day;
}

// The API allows 12 integer digits. Our persisted DECIMAL(10,2) is narrower.
function cents(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 99_999_999.99 ||
      Number(value.toFixed(2)) !== value) {
    reject(field, 'יש לבדוק את הסכומים. ניתן להזין עד 99,999,999.99 בשתי ספרות אחרי הנקודה.');
  }
  return Math.round(value * 100);
}

// Check the original input before conversion to Date or rounding to DECIMAL.
export function checkAllocationInput(doc: Pick<DocDataDto, 'docDate' | 'totalVatApplicable' | 'totalWithoutVat' | 'totalDiscount' | 'totalVat'>,
  asOf?: Date): void {
  checkInvoiceDate(doc.docDate, asOf);
  cents(doc.totalVatApplicable ?? NaN, 'amount_before_discount');
  cents(doc.totalWithoutVat ?? NaN, 'amount_before_discount');
  cents(doc.totalDiscount ?? NaN, 'discount');
  cents(doc.totalVat ?? NaN, 'vat_amount');
}

type Pending = {
  docType: DocumentType; docDate: Date | string; issuerBusinessNumber: string; recipientId: string;
  sumBefDisBefVat: number; disSum: number; sumAftDisBefVAT: number; vatSum: number;
  sumAftDisWithVAT: number; docVatRate?: number; allocationNum?: string; sumWithoutVat?: number;
};
type Line = {
  unitQuantity: number; sumBefVatPerUnit: number; disBefVatPerLine: number;
  sumAftDisBefVatPerLine: number; vatPerLine: number; sumAftDisWithVat: number;
  vatOpts: string | VatOptions; vatRate: number;
};

export function checkPendingInvoice(doc: Pending, lines: Line[], now = new Date()): void {
  if (![DocumentType.TAX_INVOICE, DocumentType.TAX_INVOICE_RECEIPT, DocumentType.CREDIT_INVOICE].includes(doc.docType)
      || doc.allocationNum) reject('invoice_type', 'יש לבדוק את סוג המסמך ואת מצב ההקצאה.');
  if (!isValidIsraeliId(doc.issuerBusinessNumber) || Number(doc.issuerBusinessNumber) < 10)
    reject('vat_number', 'יש לתקן את מספר העוסק בהגדרות העסק ולבדוק את ספרת הביקורת.');
  if (!isValidIsraeliId(doc.recipientId) || Number(doc.recipientId) < 10)
    reject('customer_vat_number', 'יש לתקן את מספר הלקוח ולבדוק את ספרת הביקורת.');
  const date = checkInvoiceDate(doc.docDate, now);
  const before = cents(doc.sumBefDisBefVat, 'amount_before_discount');
  const discount = cents(doc.disSum, 'discount');
  const net = cents(doc.sumAftDisBefVAT, 'payment_amount');
  const tax = cents(doc.vatSum, 'vat_amount');
  const gross = cents(doc.sumAftDisWithVAT, 'payment_amount_including_vat');
  if (discount > before || before - discount !== net || net + tax !== gross)
    reject('payment_amount', 'סכומי ההנחה, המע״מ והסכום לתשלום אינם תואמים.');
  if (!Array.isArray(lines) || !lines.length) reject('items', 'יש להוסיף פריט לחשבונית.');

  let subtotal = 0, untaxed = 0, discounts = 0, taxes = 0;
  const rate = VAT_RATES[Number(date.slice(0, 4))];
  for (const [i, line] of lines.entries()) {
    const mode = typeof line.vatOpts === 'number' ? VatOptions[line.vatOpts] : line.vatOpts;
    const exempt = mode === 'WITHOUT';
    const unit = line.sumBefVatPerUnit;
    const qty = line.unitQuantity;
    if (!['INCLUDE', 'EXCLUDE', 'WITHOUT'].includes(mode) || !Number.isFinite(qty) ||
        qty <= 0 || qty > 999_999.9999 || Number(qty.toFixed(4)) !== qty ||
        !Number.isFinite(unit) || unit < 0 || unit > 999_999.9999 ||
        !Number.isFinite(line.vatRate) || line.vatRate < 0 || line.vatRate > 100)
      reject('items', 'יש לבדוק את הכמות, המחיר וסוג המע״מ בשורה ' + (i + 1));
    const off = cents(line.disBefVatPerLine, 'discount');
    const lineNet = cents(line.sumAftDisBefVatPerLine, 'payment_amount');
    const vat = cents(line.vatPerLine, 'vat_amount');
    const total = cents(line.sumAftDisWithVat, 'payment_amount_including_vat');
    const base = unit * qty * 100;
    // Inclusive unit prices and discounts are rounded separately by the editor.
    const tolerance = mode === 'INCLUDE' ? Math.ceil(qty / 2) + 1 : 1;
    if (off > Math.round(base) || Math.abs(Math.round(base) - off - lineNet) > tolerance ||
        Math.abs(lineNet + vat - total) > 1)
      reject('items', 'המחיר, ההנחה והסכום אינם תואמים בשורה ' + (i + 1));
    if (exempt ? vat !== 0 : line.vatRate <= 0 ||
        (doc.docVatRate != null && doc.docVatRate !== line.vatRate) ||
        (rate != null && line.vatRate !== Math.round(rate * 100)) ||
        Math.abs(Math.round(lineNet * line.vatRate / 100) - vat) > 1)
      reject('vat_amount', 'יש לבדוק את שיעור המע״מ ואת סכום המע״מ בשורה ' + (i + 1));
    if (exempt) untaxed += base;
    else subtotal += base;
    discounts += off;
    taxes += vat;
  }
  if (Math.abs(Math.round(subtotal) + Math.round(untaxed) - before) > 1 ||
      (doc.sumWithoutVat != null && Math.abs(cents(doc.sumWithoutVat, 'payment_amount') - Math.round(untaxed)) > 1) ||
      discounts !== discount || taxes !== tax)
    reject('items', 'סכומי הפריטים, ההנחות או המע״מ אינם תואמים לסיכום החשבונית.');
}

export function checkAllocationNumbers(issuer: string, general: number, reference: unknown): void {
  const number = String(reference);
  if (!Number.isSafeInteger(general) || general < 1 || general > 9_999_999 ||
      ('KT-' + issuer + '-' + general).length > 50 || !/^\d{1,20}$/.test(number) ||
      Number(number) < 1 || Number(number) >= 2_147_483_647 ||
      !Number.isInteger(ACCOUNTING_SOFTWARE_NUMBER) || ACCOUNTING_SOFTWARE_NUMBER < 1 ||
      ACCOUNTING_SOFTWARE_NUMBER > 999_999_999)
    reject('invoice_reference_number', 'יש לבדוק את הגדרות המספור של המסמך לפני ההפקה.');
}
