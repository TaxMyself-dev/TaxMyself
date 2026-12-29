import { parseCardInstallment } from './card-installment';

describe('Card installment provider contract', () => {
  it.each([
    'תשלום 2 מתוך 4', 'עסקה בתשלומים. תשלום 2 מ- 4', 'תשלום 2 מ-4',
    'תשלום 02/04', 'תשלום מספר 2 מתוך 4', 'תשלום מס׳ 2 מ־4',
    '  תשלום  2  מ–\u200f 4 ', 'עסקה בתשלומים: תשלום 2 מ - 4.',
    '{"dealDescription":"עסקה בתשלומים. תשלום 2 מ- 4","extra":"ignored"}',
    Object.freeze({ dealDescription: 'תשלום 2 מתוך 4' }),
  ])('recognises %p', details => {
    expect(parseCardInstallment(details)).toEqual({ installmentNumber: 2, installmentCount: 4 });
  });

  it.each([
    'תשלום 0 מתוך 3', 'תשלום 1 מתוך 1', 'תשלום 5 מ-4', '02/04', 'תשלום 02/04/26',
    'תשלום 2 מתוך 10 בוטל', 'ביטול עסקה בתשלומים. תשלום 2 מ- 4', 'הוראת קבע',
    'תשלום 1 מתוך 99999999999999999', 'תשלום -1 מתוך 2', 'תשלום 1.5 מ-4',
    '{"merchantName":"תשלום 2 מתוך 4"}', '{"dealDescription":"תשלום 2 מתוך 4"',
    null, undefined, 42, ['תשלום 2 מתוך 4'], { dealDescription: false },
  ])('does not infer an installment from %p', details => {
    expect(parseCardInstallment(details)).toBeNull();
  });
});
