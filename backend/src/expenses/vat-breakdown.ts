import { BadRequestException } from '@nestjs/common';

export interface VatBreakdown {
  documentVatAmount?: number | null;
  vatTaxableBase?: number | null;
  vatExemptAmount?: number | null;
}

export const VAT_BREAKDOWN_KEYS = ['documentVatAmount', 'vatTaxableBase', 'vatExemptAmount'] as const;
export const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/** Values use one currency. Null means unknown, never an inferred zero. */
export function validateVatBreakdown(total: number, values: VatBreakdown): void {
  const known = VAT_BREAKDOWN_KEYS.filter(key => values[key] != null);
  if (!known.length) return;
  if (!Number.isFinite(total)) throw new BadRequestException('יש להשלים סכום כולל תקין');
  for (const key of known) {
    const value = Number(values[key]);
    if (!Number.isFinite(value) || typeof values[key] === 'boolean'
      || Math.abs(value) > Math.abs(total) + 0.01 || value * total < 0) {
      throw new BadRequestException('סכומי המע״מ והפירוט חייבים להיות תקינים ותואמים לסכום הכולל');
    }
  }
  const { documentVatAmount: vat, vatTaxableBase: taxable, vatExemptAmount: exempt } = values;
  if ((taxable != null || exempt != null) && (taxable == null || exempt == null || vat == null)) {
    throw new BadRequestException('יש להשלים יחד סכום חייב, סכום פטור וסכום מע״מ, או להשאיר את הפיצול ריק');
  }
  if (taxable != null && exempt != null && vat != null
    && Math.abs(Math.round(total * 100) - Math.round(Number(taxable) * 100) - Math.round(Number(exempt) * 100) - Math.round(Number(vat) * 100)) > 1) {
    throw new BadRequestException('הסכום החייב, הפטור והמע״מ אינם מסתכמים לסכום הכולל');
  }
}
