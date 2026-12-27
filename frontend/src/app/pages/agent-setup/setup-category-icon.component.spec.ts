import { categoryAppearance, chartColors } from './setup-category-icon.component';

describe('Onboarding category icons', () => {
  it('uses the same eight distinct category colours for cards and groups', () => {
    const examples = [
      ['רכב ותחבורה', 'דלק', 'car'],
      ['תוכנות ומנויים', 'Adobe', 'desktop'],
      ['עמלות ודמי ניהול', 'דמי כרטיס', 'bank'],
      ['ספקים ויועצים חיצוניים', 'אנשי סאונד', 'people'],
      ['דיור והוצאות הבית', 'ארנונה', 'home'],
      ['ציוד והוצאות משרד', 'כבלים', 'printer'],
      ['הנהלת חשבונות ושירותים מקצועיים', 'רואה חשבון', 'ledger'],
      ['שכירות ואחזקת משרד', 'חלל עבודה', 'office'],
    ];
    const colors = new Set<string>();
    for (const [name, detail, icon] of examples) {
      const group = categoryAppearance(name);
      expect(group.icon).withContext(name).toBe(icon);
      expect(categoryAppearance(name, 32, detail)).toEqual(group);
      colors.add(group.color);
    }
    expect(colors.size).toBe(examples.length);
  });

  it('reserves catalog colours when tax categories share the bank colour', () => {
    const groups = ['דיור והוצאות הבית', 'מקדמות מס הכנסה', 'גביית מע״מ',
      'החזרי מס ודוח שנתי', 'רכב ותחבורה', 'בנק, אשראי ותנועות'].map(name => ({name, categoryId: 8}));
    const colors = chartColors(groups);
    expect(new Set(colors.values()).size).toBe(6);
    expect(colors.get(groups[5].name)).toBe(categoryAppearance(groups[5].name).color);
    expect(chartColors([...groups].reverse())).toEqual(colors);
  });

  it('keeps custom groups distinct beyond the palette even under one parent', () => {
    const groups = Array.from({length: 25}, (_, i) => ({name: 'מותאם ' + i, categoryId: 8}));
    expect(new Set(chartColors(groups).values()).size).toBe(groups.length);
  });

  it('matches custom names, legacy business subcategories and utilities', () => {
    expect(categoryAppearance('הוצאות דלק').icon).toBe('car');
    expect(categoryAppearance('שירותי ענן').icon).toBe('desktop');
    expect(categoryAppearance('  AutoCAD – שנתי ').icon).toBe('desktop');
    expect(categoryAppearance('עסק', 1, 'הנהלת חשבונות').icon).toBe('ledger');
    expect(categoryAppearance('דיור והוצאות הבית', 2, 'חשמל').icon).toBe('flash');
    expect(categoryAppearance('דיור והוצאות הבית', 2, 'מים').icon).toBe('water');
  });

  it('keeps tag colour stable by parent ID and falls back to the normalized name', () => {
    const tag = categoryAppearance('הרכבה', 318);
    expect(tag.icon).toBe('tag');
    expect(categoryAppearance('אירועים', 318, 'דלק')).toEqual(tag);
    expect(categoryAppearance('הרכבה', 319).color).not.toBe(tag.color);
    expect(categoryAppearance('הפקה-שנתית')).toEqual(categoryAppearance(' הפקה  שנתית '));
  });
});
