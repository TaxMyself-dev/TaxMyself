import { ChangeDetectionStrategy, Component, input } from '@angular/core';

const paths = {
  home: 'M2 11 12 3l10 8M5 9v12h5v-7h4v7h5V9',
  restaurant: 'M3 3v6a3 3 0 0 0 6 0V3M6 3v18M19 21V3c-4 2-5 6-5 11h5',
  car: 'M3 17v-5l2-2 2-6h10l2 6 2 2v5H3ZM5 10h14M6 14h2m8 0h2M5 17v3m14-3v3',
  bag: 'M5 8h14l2 13H3ZM9 10V6a3 3 0 0 1 6 0v4',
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
export type CategoryIcon = keyof typeof paths;

@Component({
  selector: 'app-setup-category-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[attr.data-icon]': 'name()' },
  styles: [':host { display:inline-block } svg { display:block; width:100%; height:100% }'],
  template: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
         stroke-linecap="round" stroke-linejoin="round" focusable="false">
      <path [attr.d]="paths[name()]" />
    </svg>
  `,
})
export class SetupCategoryIconComponent {
  readonly name = input.required<CategoryIcon>();
  protected readonly paths = paths;
}
