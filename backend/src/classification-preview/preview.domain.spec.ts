import { PurposeInput, validatePurpose } from './preview.domain';
const input: PurposeInput = {
  amount: -118,
  currency: 'ILS',
  sources: [
    { id: 'profile:activity', text: 'עריכה לשונית של ספרים ומאמרים' },
    { id: 'transaction', text: 'מנוי תוכנת עריכה' },
    { id: 'account', text: 'חשבון משולב' },
    { id: 'answer', text: 'הרכישה הייתה גם לעסק וגם לבית' },
  ],
};
const good = () => ({
  purpose: 'business',
  reason: 'תוכנת עריכה משמשת לפעילות העריכה שנמסרה',
  question: null,
  missingInformation: [],
  evidence: [
    { sourceId: 'profile:activity', quote: 'עריכה לשונית' },
    { sourceId: 'transaction', quote: 'מנוי תוכנת עריכה' },
  ],
});
describe('read-only purpose evidence contract', () => {
  it('accepts a grounded business connection without accounting decisions', () =>
    expect(validatePurpose(good(), input).purpose).toBe('business'));
  it('accepts a contextual private inference without invented personal-purpose evidence', () => {
    const contextual = {
      amount: -180,
      currency: 'ILS',
      sources: [
        { id: 'profile:activity', text: 'עריכה לשונית' },
        { id: 'transaction', text: 'קאנטרי גבעתיים' },
        { id: 'account', text: 'אופי פעילות שהמשתמש בחר: business' },
      ],
    };
    expect(
      validatePurpose(
        {
          purpose: 'private',
          reason:
            'הערכה פרטית: החיוב לקאנטרי אינו תואם את פעילות העריכה, למרות החשבון העסקי.',
          question: null,
          missingInformation: [],
          evidence: [
            { sourceId: 'profile:activity', quote: 'עריכה לשונית' },
            { sourceId: 'transaction', quote: 'קאנטרי גבעתיים' },
          ],
        },
        contextual,
      ).purpose,
    ).toBe('private');
  });
  it('rejects invented evidence, unknown source and category fields', () => {
    expect(() =>
      validatePurpose(
        {
          ...good(),
          evidence: [{ sourceId: 'transaction', quote: 'קנייה לעסק בלבד' }],
        },
        input,
      ),
    ).toThrow('UNGROUNDED');
    expect(() =>
      validatePurpose(
        { ...good(), evidence: [{ sourceId: 'other-user', quote: 'עריכה' }] },
        input,
      ),
    ).toThrow('UNGROUNDED');
    expect(() =>
      validatePurpose({ ...good(), subCategoryId: 10 }, input),
    ).toThrow('INVALID');
  });
  it('requires a profile link and purchase evidence for a business proposal', () => {
    expect(() =>
      validatePurpose(
        {
          ...good(),
          evidence: [{ sourceId: 'transaction', quote: 'מנוי תוכנת עריכה' }],
        },
        input,
      ),
    ).toThrow('BUSINESS_CONTEXT');
    expect(() =>
      validatePurpose(
        {
          ...good(),
          evidence: [{ sourceId: 'profile:activity', quote: 'עריכה לשונית' }],
        },
        input,
      ),
    ).toThrow('BUSINESS_CONTEXT');
  });
  it('does not treat a mixed account alone as a mixed purchase', () =>
    expect(() =>
      validatePurpose(
        {
          ...good(),
          purpose: 'mixed',
          evidence: [{ sourceId: 'account', quote: 'חשבון משולב' }],
        },
        input,
      ),
    ).toThrow('MIXED_PURCHASE'));
  it('requires transaction-specific evidence for private proposals too', () => {
    expect(() =>
      validatePurpose(
        {
          ...good(),
          purpose: 'private',
          evidence: [{ sourceId: 'profile:activity', quote: 'עריכה לשונית' }],
        },
        input,
      ),
    ).toThrow('PRIVATE_PURCHASE');
  });
  it('requires a question and meaningful gap for clarification and forbids uncertainty with a label', () => {
    expect(
      validatePurpose(
        {
          purpose: 'clarify',
          reason: 'לא ידוע מה נרכש',
          question: 'מה רכשת ולמי זה משמש?',
          missingInformation: ['ייעוד הרכישה'],
          evidence: [],
        },
        input,
      ).purpose,
    ).toBe('clarify');
    expect(() =>
      validatePurpose(
        { ...good(), missingInformation: ['ייעוד הרכישה'] },
        input,
      ),
    ).toThrow('INCONSISTENT');
    expect(() =>
      validatePurpose({ ...good(), purpose: 'clarify' }, input),
    ).toThrow('INCONSISTENT');
  });
});
