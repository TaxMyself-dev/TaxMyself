/** Partial server drafts may contain unfinished rows; a row count alone cannot authorize issuance. */
const numberPresent = (value: unknown) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
export function draftLineReady(line: {description?:unknown;unitQuantity?:unknown;sum?:unknown;discount?:unknown;vatOpts?:unknown;vatRate?:unknown}, allowNegative = false): boolean {
  if (typeof line.description !== 'string' || !line.description.trim()) return false;
  if (!numberPresent(line.unitQuantity) || Number(line.unitQuantity)<=0 || !numberPresent(line.sum) || (!allowNegative && Number(line.sum)<0)) return false;
  const discount=Number(line.discount ?? 0);
  if (!Number.isFinite(discount) || discount<0 || discount>Math.abs(Number(line.sum)*Number(line.unitQuantity))) return false;
  return line.vatOpts === 'WITHOUT' || (['INCLUDE','EXCLUDE'].includes(String(line.vatOpts)) && numberPresent(line.vatRate) && Number(line.vatRate)>=0 && Number(line.vatRate)<=100);
}
export function draftPaymentReady(payment: {paymentMethod?:unknown;paymentSum?:unknown;paymentDate?:unknown}, allowNegative = false): boolean {
  return ['CASH','BANK_TRANSFER','CREDIT_CARD','CHECK','APP'].includes(String(payment.paymentMethod))
    && numberPresent(payment.paymentSum) && (allowNegative ? Number(payment.paymentSum)<0 : Number(payment.paymentSum)>0)
    && !!payment.paymentDate && !isNaN(new Date(payment.paymentDate as string).getTime());
}
