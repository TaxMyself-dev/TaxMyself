import { BadRequestException } from '@nestjs/common';
import { DocumentType } from '../enum';
import { DocumentDraftPayload } from '../documents/document-draft.entity';
import { ISRAELI_PHONE_PATTERN } from '../shared/israeli-phone';

const supportedPaymentMethods = [
  'CASH',
  'BANK_TRANSFER',
  'CREDIT_CARD',
  'CHECK',
  'APP',
];
const appAliases = new Map([
  ['bit', 'Bit'],
  ['ביט', 'Bit'],
  ['paybox', 'PayBox'],
  ['pay box', 'PayBox'],
  ['פייבוקס', 'PayBox'],
  ['פיי בוקס', 'PayBox'],
  ['pepperpay', 'PepperPay'],
  ['pepper pay', 'PepperPay'],
  ['פפר פיי', 'PepperPay'],
]);
const round = (n: number) => Number(n.toFixed(2));
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const day = (v: unknown) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
export const supportedDraftTypes = [
  DocumentType.RECEIPT,
  DocumentType.TAX_INVOICE,
  DocumentType.TAX_INVOICE_RECEIPT,
  DocumentType.TRANSACTION_INVOICE,
  DocumentType.CREDIT_INVOICE,
  DocumentType.PRICE_QUOTE,
  DocumentType.WORK_ORDER,
];
export interface AgentDraftInput {
  businessNumber: string;
  docType: DocumentType;
  clientRowId?: number;
  draftId?: number;
  version?: number;
  operationId?: string;
  allowIncomplete?: boolean;
  docData?: Record<string, any>;
  linesData?: Record<string, any>[];
  paymentData?: Record<string, any>[];
}

/** Editor's canonical fields; calculated fields and official identities never come from the model. */
export function normalizeAgentDraft(
  input: AgentDraftInput,
  client: any,
  exempt: boolean,
) {
  if (!supportedDraftTypes.includes(input.docType))
    throw new BadRequestException('Unsupported document type');
  const missing: string[] = [];
  const errors: string[] = [];
  if (
    (input.linesData?.length ?? 0) > 500 ||
    (input.paymentData?.length ?? 0) > 500
  )
    throw new BadRequestException('Too many rows');
  const raw = input.docData ?? {};
  const doc: Record<string, any> = {};
  for (const key of [
    'docDate',
    'currency',
    'docDescription',
    'docSubtitle',
    'recipientName',
    'recipientId',
    'recipientPhone',
    'recipientEmail',
    'recipientAddress',
    'parentDocType',
    'parentDocNumber',
    'transferDetails',
    'withholdingTaxAmount',
  ]) {
    if (raw[key] !== undefined) doc[key] = raw[key];
  }
  if (client)
    Object.assign(doc, {
      clientRowId: client.clientRowId,
      recipientName: client.name,
      recipientId: client.id ?? '',
      recipientPhone: client.phone ?? '',
      recipientEmail: client.email ?? '',
      recipientAddress: client.address ?? '',
    });
  // Explicit document-only overrides never edit the customer record.
  if (client)
    for (const key of ['recipientEmail', 'recipientPhone', 'recipientAddress'])
      if (raw[key] !== undefined) doc[key] = raw[key];
  if (!text(doc.recipientName)) missing.push('recipientName');
  if (!doc.docDate) missing.push('docDate');
  else if (!day(doc.docDate)) errors.push('docDate');
  if (!text(doc.currency)) missing.push('currency');
  else if (!['ILS', 'USD', 'EUR'].includes(doc.currency))
    errors.push('currency');
  if (
    doc.withholdingTaxAmount !== undefined &&
    (!Number.isFinite(doc.withholdingTaxAmount) || doc.withholdingTaxAmount < 0)
  )
    errors.push('withholdingTaxAmount');
  if (doc.recipientId && !/^\d{9}$/.test(doc.recipientId))
    errors.push('recipientId');
  if (doc.recipientPhone && !ISRAELI_PHONE_PATTERN.test(doc.recipientPhone))
    errors.push('recipientPhone');
  if (
    doc.recipientEmail &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(doc.recipientEmail)
  )
    errors.push('recipientEmail');
  if (typeof raw.sendEmailToRecipient !== 'boolean')
    missing.push('sendEmailToRecipient');
  else doc.sendEmailToRecipient = raw.sendEmailToRecipient;
  if (doc.sendEmailToRecipient && !text(doc.recipientEmail))
    missing.push('recipientEmail');
  if (
    doc.transferDetails &&
    ![DocumentType.TAX_INVOICE, DocumentType.TRANSACTION_INVOICE].includes(
      input.docType,
    )
  )
    errors.push('transferDetailsNotSupported');
  if (doc.transferDetails) {
    const values = ['bank', 'branch', 'accountNumber', 'beneficiary'].map((k) =>
      text(doc.transferDetails[k]),
    );
    if (values.some(Boolean) && !values.every(Boolean))
      missing.push('transferDetails');
  }
  const withoutVat = exempt || input.docType === DocumentType.RECEIPT;
  const vat = withoutVat ? 0 : raw.docVatRate;
  if (!withoutVat && (!Number.isFinite(vat) || vat < 0 || vat > 100))
    missing.push('docVatRate');
  if (Number.isFinite(vat)) doc.docVatRate = vat;
  const calculationRate = Number.isFinite(vat) ? vat : 0;
  if (
    exempt &&
    [
      DocumentType.TAX_INVOICE,
      DocumentType.TAX_INVOICE_RECEIPT,
      DocumentType.CREDIT_INVOICE,
    ].includes(input.docType)
  )
    errors.push('docTypeNotAvailableForExemptBusiness');
  const lines = (input.linesData ?? []).map((row, i) => {
    const path = `linesData[${i}]`;
    const line: Record<string, any> = {
      docType: input.docType,
      description: text(row.description),
      unitType: row.unitType,
      unitQuantity: row.unitQuantity,
      sum: row.sum,
      discount: row.discount ?? 0,
      vatOpts: withoutVat ? 'WITHOUT' : row.vatOpts,
      vatRate: doc.docVatRate,
      lineNumber: String(i + 1),
    };
    if (!line.description) missing.push(`${path}.description`);
    if (
      line.unitType &&
      !['UNIT', 'WORK_HOUR', 'LITER', 'KILOGRAM'].includes(line.unitType)
    )
      errors.push(`${path}.unitType`);
    if (!Number.isFinite(line.unitQuantity) || line.unitQuantity <= 0)
      missing.push(`${path}.unitQuantity`);
    if (!Number.isFinite(line.sum) || line.sum < 0) missing.push(`${path}.sum`);
    if (!['INCLUDE', 'EXCLUDE', 'WITHOUT'].includes(line.vatOpts))
      missing.push(`${path}.vatOpts`);
    const gross =
      (Number.isFinite(line.sum) ? line.sum : 0) *
      (Number.isFinite(line.unitQuantity) ? line.unitQuantity : 0);
    if (
      !Number.isFinite(line.discount) ||
      line.discount < 0 ||
      line.discount > gross
    )
      errors.push(`${path}.discount`);
    const factor = line.vatOpts === 'INCLUDE' ? 1 + calculationRate / 100 : 1;
    line.sumBefVatPerUnit = round(
      (Number.isFinite(line.sum) ? line.sum : 0) / factor,
    );
    line.disBefVatPerLine = round(line.discount / factor);
    line.sumAftDisBefVatPerLine = round((gross - line.discount) / factor);
    line.vatPerLine =
      line.vatOpts === 'WITHOUT'
        ? 0
        : round(
            line.vatOpts === 'INCLUDE'
              ? gross - line.discount - line.sumAftDisBefVatPerLine
              : (line.sumAftDisBefVatPerLine * calculationRate) / 100,
          );
    line.sumAftDisWithVat = round(
      line.sumAftDisBefVatPerLine + line.vatPerLine,
    );
    return line;
  });
  if (!lines.length) missing.push('linesData');
  const payments = (input.paymentData ?? []).map((row, i) => {
    const payment: Record<string, any> = { paymentLineNumber: String(i + 1) };
    for (const key of [
      'paymentMethod',
      'paymentSum',
      'paymentDate',
      'bankNumber',
      'bankName',
      'branchNumber',
      'accountNumber',
      'checkNumber',
      'cardCompany',
      'card4Number',
      'creditTransType',
      'creditPayNumber',
      'appName',
    ])
      if (row[key] !== undefined) payment[key] = row[key];
    // Wire-format normalization; this does not prescribe a conversation flow.
    const methodText = text(payment.paymentMethod);
    const suppliedApp = text(payment.appName);
    const methodApp = appAliases.get(methodText.toLowerCase());
    const namedApp = appAliases.get(suppliedApp.toLowerCase());
    if (methodApp && suppliedApp && (namedApp ?? suppliedApp) !== methodApp)
      errors.push(`paymentData[${i}].appName`);
    const canonicalMethod = methodText.toUpperCase();
    if (methodApp || (!methodText && namedApp)) {
      payment.paymentMethod = 'APP';
      payment.appName = namedApp ?? (suppliedApp || methodApp);
    } else if (supportedPaymentMethods.includes(canonicalMethod)) {
      payment.paymentMethod = canonicalMethod;
    }
    if (payment.paymentMethod === 'APP' && namedApp) payment.appName = namedApp;
    if (!supportedPaymentMethods.includes(payment.paymentMethod))
      missing.push(`paymentData[${i}].paymentMethod`);
    if (!Number.isFinite(payment.paymentSum) || payment.paymentSum <= 0)
      missing.push(`paymentData[${i}].paymentSum`);
    if (!day(payment.paymentDate))
      missing.push(`paymentData[${i}].paymentDate`);
    if (payment.card4Number && !/^\d{4}$/.test(payment.card4Number))
      errors.push(`paymentData[${i}].card4Number`);
    for (const key of ['branchNumber', 'accountNumber', 'checkNumber'])
      if (payment[key] && !/^\d+$/.test(payment[key]))
        errors.push(`paymentData[${i}].${key}`);
    return payment;
  });
  const total = round(
    lines.reduce(
      (n, l) =>
        n +
        l.sumBefVatPerUnit *
          (Number.isFinite(l.unitQuantity) ? l.unitQuantity : 0) -
        l.disBefVatPerLine +
        l.vatPerLine,
      0,
    ),
  );
  if (
    [DocumentType.RECEIPT, DocumentType.TAX_INVOICE_RECEIPT].includes(
      input.docType,
    )
  ) {
    if (!payments.length) missing.push('paymentData');
    else if (
      Math.abs(
        payments.reduce((n, p) => n + (Number(p.paymentSum) || 0), 0) - total,
      ) > 0.009
    )
      errors.push('paymentTotalMismatch');
  }
  doc.totalAmount = total;
  return {
    payload: {
      docData: doc,
      linesData: lines,
      paymentData: payments,
    } as DocumentDraftPayload,
    missing,
    errors,
    readyForReview: !missing.length && !errors.length,
    ...(missing.some((field) =>
      /paymentData\[\d+\]\.paymentMethod$/.test(field),
    )
      ? {
          paymentMethodGuidance: {
            acceptedCategories: supportedPaymentMethods,
            appExample: { paymentMethod: 'APP', appName: 'Bit' },
            explanation:
              'Bit/ביט, PayBox and PepperPay are apps in the APP category, not paymentMethod values.',
          },
        }
      : {}),
  };
}
