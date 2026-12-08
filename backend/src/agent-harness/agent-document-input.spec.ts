import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LineDataDto } from '../documents/dtos/line-data.dto';
import { PaymentDataDto } from '../documents/dtos/payment-data.dto';
import {
  normalizeAgentDraft,
  supportedDraftTypes,
} from './agent-document-input';
import { DocumentType } from '../enum';
const input = (docType = DocumentType.TAX_INVOICE): any => ({
  businessNumber: 'b',
  docType,
  docData: {
    recipientName: 'Test',
    docDate: '2026-11-26',
    currency: 'ILS',
    docVatRate: 18,
    sendEmailToRecipient: false,
  },
  linesData: [
    {
      description: 'Service',
      unitQuantity: 1,
      sum: 1180,
      discount: 118,
      vatOpts: 'INCLUDE',
    },
  ],
  paymentData: [],
});
describe('agent draft validation and editor calculations', () => {
  it.each(supportedDraftTypes)(
    'prepares %s without any issuance identities',
    async (type) => {
      const data = input(type);
      data.linesData[0] = {
        description: 'Service',
        unitQuantity: 1,
        sum: 100,
        vatOpts: 'WITHOUT',
      };
      if (
        [DocumentType.RECEIPT, DocumentType.TAX_INVOICE_RECEIPT].includes(type)
      )
        data.paymentData = [
          { paymentMethod: 'CASH', paymentSum: 100, paymentDate: '2026-11-26' },
        ];
      data.docData.docNumber = 123;
      data.docData.file = 'forged';
      const result = normalizeAgentDraft(data, null, false);
      for (const line of result.payload.linesData)
        expect(await validate(plainToInstance(LineDataDto, line))).toEqual([]);
      for (const payment of result.payload.paymentData)
        expect(
          await validate(plainToInstance(PaymentDataDto, payment)),
        ).toEqual([]);
      expect(result.readyForReview).toBe(true);
      expect(result.payload.docData.docNumber).toBeUndefined();
      expect(result.payload.docData.file).toBeUndefined();
    },
  );
  it.each([
    ['INCLUDE', 1062, 100, 162],
    ['EXCLUDE', 1253.16, 118, 191.16],
    ['WITHOUT', 1062, 118, 0],
  ])('calculates %s discount and VAT', (vatOpts, total, discount, vat) => {
    const data = input();
    data.linesData[0].vatOpts = vatOpts;
    const result = normalizeAgentDraft(data, null, false);
    expect(result.payload.docData.totalAmount).toBe(total);
    expect(result.payload.linesData[0].disBefVatPerLine).toBe(discount);
    expect(result.payload.linesData[0].vatPerLine).toBe(vat);
  });
  it('matches editor aggregate rounding for multiple fractional VAT-inclusive units', () => {
    const data = input();
    data.linesData = [
      {
        description: 'Units',
        unitQuantity: 3,
        sum: 1,
        discount: 0,
        vatOpts: 'INCLUDE',
      },
    ];
    expect(
      normalizeAgentDraft(data, null, false).payload.docData.totalAmount,
    ).toBe(3.01);
  });
  it('returns grouped missing fields and retains partial user data', () => {
    const result = normalizeAgentDraft(
      {
        businessNumber: 'b',
        docType: DocumentType.RECEIPT,
        docData: { recipientName: 'Partial' },
        linesData: [],
        paymentData: [],
      },
      null,
      false,
    );
    expect(result.missing).toEqual(
      expect.arrayContaining([
        'docDate',
        'currency',
        'linesData',
        'paymentData',
        'sendEmailToRecipient',
      ]),
    );
    expect(result.payload.docData.recipientName).toBe('Partial');
    expect(result.readyForReview).toBe(false);
  });
  it('fills a customer from another legacy business and permits document-only email override', () => {
    const customer = {
      clientRowId: 7,
      name: 'Saved',
      email: 'saved@example.com',
      businessNumber: 'other',
    };
    const data = input();
    data.docData.recipientEmail = 'document@example.com';
    data.docData.sendEmailToRecipient = true;
    const result = normalizeAgentDraft(data, customer, false);
    expect(result.payload.docData).toMatchObject({
      clientRowId: 7,
      recipientName: 'Saved',
      recipientEmail: 'document@example.com',
      sendEmailToRecipient: true,
    });
    expect(customer.email).toBe('saved@example.com');
  });
  it('asks for email only when mailing and never silently treats an unanswered preference as no', () => {
    const data = input();
    data.docData.sendEmailToRecipient = true;
    expect(normalizeAgentDraft(data, null, false).missing).toContain(
      'recipientEmail',
    );
    delete data.docData.sendEmailToRecipient;
    expect(normalizeAgentDraft(data, null, false).missing).toContain(
      'sendEmailToRecipient',
    );
  });
  it('rejects impossible dates, mismatched received payments and invalid optional contact fields', () => {
    const data = input(DocumentType.RECEIPT);
    data.docData.docDate = '2026-02-30';
    data.docData.recipientPhone = 'bad';
    data.paymentData = [
      { paymentMethod: 'CASH', paymentSum: 1, paymentDate: '2026-11-26' },
    ];
    expect(normalizeAgentDraft(data, null, false).errors).toEqual(
      expect.arrayContaining([
        'docDate',
        'recipientPhone',
        'paymentTotalMismatch',
      ]),
    );
  });
  it('receipt rows have no VAT and exempt business cannot prepare a tax invoice', () => {
    expect(
      normalizeAgentDraft(input(DocumentType.RECEIPT), null, false).payload
        .linesData[0].vatPerLine,
    ).toBe(0);
    expect(normalizeAgentDraft(input(), null, true).errors).toContain(
      'docTypeNotAvailableForExemptBusiness',
    );
  });
});

describe('payment app serialization for chat drafts', () => {
  const receipt = (payment: Record<string, unknown>) => ({
    ...input(DocumentType.RECEIPT),
    linesData: [
      { description: 'Service', unitQuantity: 1, sum: 750, vatOpts: 'WITHOUT' },
    ],
    paymentData: [{ paymentDate: '2026-11-26', paymentSum: 750, ...payment }],
  });
  it.each(['bit', 'Bit', 'ביט'])(
    'accepts the observed %s payment spelling',
    (method) => {
      const result = normalizeAgentDraft(
        receipt({ paymentMethod: method, appName: 'ביט' }),
        null,
        false,
      );
      expect(result.readyForReview).toBe(true);
      expect(result.payload.paymentData[0]).toMatchObject({
        paymentMethod: 'APP',
        appName: 'Bit',
        paymentSum: 750,
      });
    },
  );
  it.each([
    ['APP', 'ביט', 'Bit'],
    ['paybox', undefined, 'PayBox'],
    ['PepperPay', undefined, 'PepperPay'],
    [undefined, 'Bit', 'Bit'],
  ])('normalizes %s with app %s', (method, appName, expected) => {
    const result = normalizeAgentDraft(
      receipt({ paymentMethod: method, appName }),
      null,
      false,
    );
    expect(result.readyForReview).toBe(true);
    expect(result.payload.paymentData[0]).toMatchObject({
      paymentMethod: 'APP',
      appName: expected,
    });
  });
  it.each(['CASH', 'BANK_TRANSFER', 'CREDIT_CARD', 'CHECK', 'APP'])(
    'preserves category %s',
    (paymentMethod) => {
      const result = normalizeAgentDraft(
        receipt({
          paymentMethod,
          ...(paymentMethod === 'APP' ? { appName: 'Bit' } : {}),
        }),
        null,
        false,
      );
      expect(result.readyForReview).toBe(true);
      expect(result.payload.paymentData[0].paymentMethod).toBe(paymentMethod);
    },
  );
  it('blocks contradictory payment apps', () => {
    const result = normalizeAgentDraft(
      receipt({ paymentMethod: 'bit', appName: 'PayBox' }),
      null,
      false,
    );
    expect(result.errors).toContain('paymentData[0].appName');
    expect(result.readyForReview).toBe(false);
  });
  it('blocks unknown categories and explains the wire contract', () => {
    const result = normalizeAgentDraft(
      receipt({ paymentMethod: 'unknown' }),
      null,
      false,
    );
    expect(result.missing).toContain('paymentData[0].paymentMethod');
    expect(result.paymentMethodGuidance?.appExample).toEqual({
      paymentMethod: 'APP',
      appName: 'Bit',
    });
    expect(result.readyForReview).toBe(false);
  });
  it('does not fabricate a payment amount or date', () => {
    const data = receipt({ paymentMethod: 'bit' });
    data.paymentData = [{ paymentMethod: 'bit' }] as any;
    const result = normalizeAgentDraft(data, null, false);
    expect(result.missing).toEqual(
      expect.arrayContaining([
        'paymentData[0].paymentSum',
        'paymentData[0].paymentDate',
      ]),
    );
  });
});
