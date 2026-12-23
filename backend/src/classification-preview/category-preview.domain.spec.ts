import {
  categorySchema,
  validateCategory,
  CategoryOption,
} from './category-preview.domain';
const catalog: CategoryOption[] = [
  {
    subCategoryId: 11,
    categoryId: 2,
    categoryName: 'עסק',
    subCategoryName: 'ציוד משרדי',
    isPrivate: false,
    mappingStatus: 'ready',
    reportScope: 'pnl',
  },
  {
    subCategoryId: 12,
    categoryId: 3,
    categoryName: 'בית',
    subCategoryName: 'קניות',
    isPrivate: true,
    mappingStatus: 'private',
    reportScope: null,
  },
];
const selected = () => ({
  status: 'selected',
  subCategoryId: 11,
  reason: 'ציוד לעבודה',
  question: null,
  missingInformation: [],
});
describe('catalog proposal integrity', () => {
  it('resolves canonical parent/name and mapping metadata only from allowed ID', () => {
    expect(validateCategory(selected(), catalog, 'business')).toEqual({
      ...selected(),
      categoryId: 2,
      categoryName: 'עסק',
      subCategoryName: 'ציוד משרדי',
      mappingStatus: 'ready',
      reportScope: 'pnl',
    });
  });
  it.each([999, 12, null])(
    'rejects invisible/foreign/private ID for business: %s',
    (id) =>
      expect(() =>
        validateCategory(
          { ...selected(), subCategoryId: id },
          catalog,
          'business',
        ),
      ).toThrow(),
  );
  it.each(['private', 'mixed', 'clarify'])(
    'rejects a business category for %s',
    (purpose) =>
      expect(() => validateCategory(selected(), catalog, purpose)).toThrow(),
  );
  it('allows an ordinary mapped category for private automation only', () => {
    expect(validateCategory(selected(), catalog, 'private', true)).toMatchObject({ subCategoryId: 11 });
    for (const option of [
      { ...catalog[0], reportScope: 'technical' },
      { ...catalog[0], reportScope: 'annual' },
      { ...catalog[0], mappingStatus: 'missing_mapping' as const },
    ]) expect(() => validateCategory(selected(), [option], 'private', true)).toThrow('CATEGORY_PURPOSE_MISMATCH');
  });
  it('allows a mapped technical monthly card settlement for private automation', () => {
    const option = { ...catalog[0], subCategoryName: 'חיוב אשראי חודשי', reportScope: 'technical' };
    expect(validateCategory(selected(), [option], 'private', true)).toMatchObject({ subCategoryId: 11 });
    expect(() => validateCategory(selected(), [option], 'private')).toThrow('CATEGORY_PURPOSE_MISMATCH');
  });
  it('accepts private ID for private purpose', () =>
    expect(
      validateCategory({ ...selected(), subCategoryId: 12 }, catalog, 'private')
        .categoryId,
    ).toBe(3));
  it('allows category uncertainty independently of known business purpose', () => {
    const p = {
      status: 'clarify',
      subCategoryId: null,
      reason: 'לא ידוע מה נרכש',
      question: 'מחשב או חלק לתיקון לקוח?',
      missingInformation: ['סוג המוצר'],
    };
    expect(validateCategory(p, catalog, 'business')).toEqual(p);
  });
  it('handles empty catalog without fabricating an ID', () => {
    expect(categorySchema([]).properties.subCategoryId.anyOf).toEqual([
      { type: 'null' },
    ]);
    expect(
      validateCategory(
        {
          status: 'unavailable',
          subCategoryId: null,
          reason: 'אין קטגוריה מתאימה',
          question: null,
          missingInformation: [],
        },
        [],
        'business',
      ).status,
    ).toBe('unavailable');
  });
  it('keeps missing-mapping visible instead of substituting another category', () =>
    expect(
      validateCategory(
        selected(),
        [{ ...catalog[0], mappingStatus: 'missing_mapping' }],
        'business',
      ).mappingStatus,
    ).toBe('missing_mapping'));
  it.each([
    { question: 'למה?' },
    { missingInformation: ['חסר'] },
    { categoryName: 'שם מומצא' },
  ])('rejects inconsistent or forged fields %s', (patch) =>
    expect(() =>
      validateCategory({ ...selected(), ...patch }, catalog, 'business'),
    ).toThrow(),
  );
});
