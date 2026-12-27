import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const paths = {
  home: 'M2 11 12 3l10 8M5 9v12h5v-7h4v7h5V9',
  car: 'M3 11L6 5H18L21 11V19H18V17H6V19H3ZM3 11H21M6 14H8M16 14H18',
  desktop: 'M4 4H20V16H4ZM2 19H22M9 16V19M15 16V19',
  bank: 'M2 9L12 3L22 9ZM5 12V18M10 12V18M14 12V18M19 12V18M3 21H21',
  printer: 'M6 8V3H18V8M6 17H3V8H21V17H18M6 14H18V21H6ZM17 11H18',
  ledger: 'M4 3H20V21H4ZM8 7H16M8 11H9M12 11H16M8 15H9M12 15H16',
  office: 'M2 21H22M4 21V3H15V21M15 9H20V21M8 7H11M8 11H11M8 15H11',
  cart: 'M2 3H5L8 16H19L22 7H6M10 20H10.1M18 20H18.1',
  people: 'M12 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6m0 3q6 0 6 6',
  heart: 'M12 21 4 13C-2 6 7 0 12 7c5-7 14-1 8 6Z',
  airplane: 'M10 9V4a2 2 0 0 1 4 0v5l8 5v2l-8-2v4l3 2v2l-5-1-5 1v-2l3-2v-4l-8 2v-2Z',
  briefcase: 'M3 7h18v13H3ZM8 7V4h8v3M3 11q9 5 18 0M12 13v2',
  card: 'M2 5h20v14H2ZM2 10h20M6 15h4',
  'document-text': 'M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6m-6 5h6',
  cube: 'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10',
  flash: 'M14 2 4 14h7l-1 8 10-12h-7Z',
  water: 'M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-13ZM9 15q0 2 2 3',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0',
  'help-circle': 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 5 2q-2 1-2 3m0 3v.1',
  tag: 'M3 3h9l10 10-9 9L3 12ZM8 8h.1',
};
type CategoryIcon = keyof typeof paths;

// Reuse the welcome screen, dashboard and cash-flow chart colours.
// Light swatches carry the category colour behind a dark, readable glyph.
const palette = {
  sky: '#9bb3f8', mint: '#57bc97', pine: '#204f56', gold: '#ffd233',
  lime: '#ebfd71', teal: '#267d78', denim: '#536483', aqua: '#37cbe0',
  slate: '#467478',
};
type Tone = keyof typeof palette;
const lightColors = new Set([palette.sky, palette.mint, palette.gold, palette.lime, palette.aqua]);
const tagColors = Object.values(palette);
const tones: Record<Exclude<CategoryIcon, 'tag'>, Tone> = {
  car: 'sky', desktop: 'mint', bank: 'pine', people: 'teal', home: 'lime',
  printer: 'aqua', ledger: 'denim', office: 'gold', cart: 'mint', heart: 'teal',
  airplane: 'sky', briefcase: 'mint', card: 'pine', 'document-text': 'denim',
  cube: 'aqua', flash: 'gold', water: 'aqua', person: 'teal', 'help-circle': 'gold',
};
const categories = new Map<string, CategoryIcon>(Object.entries({
  'תוכנות ומנויים': 'desktop', 'עמלות ודמי ניהול': 'bank',
  'ספקים ויועצים חיצוניים': 'people', 'ציוד והוצאות משרד': 'printer', 'ציוד': 'printer',
  'הנהלת חשבונות ושירותים מקצועיים': 'ledger', 'שכירות ואחזקת משרד': 'office',
  'דיור והוצאות הבית': 'home', 'אוכל וצריכה שוטפת': 'cart',
  'רכב ותחבורה': 'car', 'קניות': 'cart', 'ילדים ומשפחה': 'people',
  'בריאות וביטוחים': 'heart', 'פנאי וחופשות': 'airplane', 'עסק': 'briefcase',
  'בנק אשראי ותנועות': 'card', 'החזרי מס ודוח שנתי': 'document-text',
  'רכוש קבוע (פחת)': 'cube', 'חשמל': 'flash', 'מים': 'water', 'חשמל ומים': 'flash',
  'פרטית': 'person', 'עסקית': 'briefcase', 'נדרשת הבהרה': 'help-circle',
  'הוצאות פרטיות': 'person', 'לדוח השנתי בלבד': 'document-text', 'נבדוק בהמשך': 'help-circle',
} as const));

// Match whole words so e.g. "מערכות" and "הרכבה" do not imply water or transport.
const matches: [CategoryIcon, RegExp][] = [
  ['car', / (רכב|תחבורה|דלק|חניה|חנייה|מוניות|מונית|כבישי אגרה) /],
  ['desktop', / (תוכנה|תוכנות|מנויים|שירותי ענן|אחסון בענן|ענן|adobe|autocad|artlist|cloud|software) /],
  ['bank', / (עמלה|עמלות|דמי ניהול|דמי כרטיס|סליקה|בנק) /],
  ['people', / (ספקים|ספקי משנה|יועצים חיצוניים|פרילנסרים|מהנדסים|מודדים|אנשי סאונד) /],
  ['ledger', / (הנהלת חשבונות|ראיית חשבון|רואה חשבון|רואי חשבון|ייעוץ משפטי|שירותים מקצועיים) /],
  ['office', / (שכירות משרד|שכירות ואחזקת משרד|אחזקת משרד|תחזוקת משרד|חלל עבודה|ניקיון ותחזוקה) /],
  ['printer', / (ציוד משרדי|ציוד מחשוב|הוצאות משרד|כבלים|נייר|הדפסות|משלוחים|שליחויות) /],
  ['home', / (דיור|הוצאות הבית|ארנונה|אינטרנט) /],
  ['flash', / חשמל /], ['water', / מים /],
];
function normalize(value: string) {
  return (value ?? '').normalize('NFKC').toLowerCase().replace(/[^א-תa-z0-9]+/g, ' ').trim();
}
function match(name: string) {
  return categories.get(name) ?? matches.find(([, rule]) => rule.test(' ' + name + ' '))?.[0];
}
function tagColor(key: string) {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return tagColors[hash % tagColors.length];
}
export function categoryAppearance(category = '', categoryId?: number, subCategory = '') {
  const name = normalize(category);
  const sub = normalize(subCategory);
  // Older catalogs put unrelated business expenses under one parent.
  const utility = sub === 'חשמל' || sub === 'מים';
  const detail = (utility && name === 'דיור והוצאות הבית') || name === 'עסק' || name === 'עסקית' || !name ? match(sub) : undefined;
  const icon = detail ?? match(name) ?? 'tag';
  if (name === 'הוצאות עסקיות אחרות' || name === 'הוצאות מוכרות')
    return { icon, color: palette.slate };
  const color = icon === 'tag' ? tagColor(String(categoryId ?? (name || category))) : palette[tones[icon]];
  return { icon, color };
}

// Reserve preferred colours before assigning alternatives. A custom tag must
// not take a catalog colour just because its transaction arrived first.
export function chartColors(groups: readonly {name: string; categoryId?: number}[]) {
  const choices = groups.map(({name, categoryId}) => ({
    name, ...categoryAppearance(name, categoryId),
  })).sort((a, b) => Number(a.icon === 'tag') - Number(b.icon === 'tag') ||
    a.name.localeCompare(b.name, 'he'));
  const colors = new Map<string, string>();
  const used = new Set<string>();
  const collisions: string[] = [];
  for (const {name, color} of choices) {
    if (used.has(color)) collisions.push(name);
    else {
      colors.set(name, color);
      used.add(color);
    }
  }
  const available = [palette.mint, palette.gold, palette.sky, palette.aqua, palette.lime,
    palette.pine, palette.denim, palette.teal, palette.slate].filter(color => !used.has(color));
  // Spread extra custom categories around the hue circle after the brand palette.
  collisions.forEach((name, index) => {
    const hue = ((index - available.length) * 137.508 + 12) % 360;
    colors.set(name, available[index] ?? `hsl(${hue.toFixed(2)} 56% 39%)`);
  });
  return colors;
}

@Component({
  selector: 'app-setup-category-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true', '[attr.data-icon]': 'appearance().icon',
    '[style.color]': 'color()',
    '[class.light-swatch]': 'lightSwatch()',
  },
  styles: [`
    :host { display: inline-block; border-radius: 6px; background: color-mix(in srgb, currentColor 12%, white); }
    :host(.light-swatch) { background: currentColor; }
    :host(.light-swatch) svg { color: #173f45; }
    svg { display: block; width: 100%; height: 100%; }
  `],
  template: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
         stroke-linecap="round" stroke-linejoin="round" focusable="false">
      <path [attr.d]="paths[appearance().icon]" />
    </svg>
  `,
})
export class SetupCategoryIconComponent {
  readonly category = input<string>();
  readonly categoryId = input<number>();
  readonly subCategory = input<string>();
  protected readonly appearance = computed(() =>
    categoryAppearance(this.category(), this.categoryId(), this.subCategory()));
  readonly chartColor = input<string>();
  protected readonly color = computed(() => this.chartColor() ?? this.appearance().color);
  protected readonly lightSwatch = computed(() => lightColors.has(this.color()));
  protected readonly paths = paths;
}
