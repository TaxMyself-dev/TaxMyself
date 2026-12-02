import { afterNextRender, DestroyRef, Directive, ElementRef, inject, input, signal } from '@angular/core';

/** Keep only nearby card groups mounted while preserving the page's native scroll. */
@Directive({
  selector: '[appVirtualTableCardGroup]',
  exportAs: 'virtualTableCardGroup',
  host: {
    '[style.min-height.px]': 'visible() ? null : (measuredHeight() || virtualCardCount() * 300)',
  },
})
export class VirtualTableCardGroupDirective {
  readonly virtualCardCount = input.required<number>();
  readonly visible = signal(typeof IntersectionObserver === 'undefined' || typeof ResizeObserver === 'undefined');
  readonly measuredHeight = signal(0);

  constructor() {
    const element = inject(ElementRef<HTMLElement>).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (this.visible()) return;
      const resize = new ResizeObserver(entries => {
        if (this.visible() && entries[0].contentRect.height > 0) {
          this.measuredHeight.set(entries[0].contentRect.height);
        }
      });
      const intersection = new IntersectionObserver(([entry]) => {
        if (this.visible() === entry.isIntersecting) return;
        if (!entry.isIntersecting) {
          const height = element.getBoundingClientRect().height;
          if (height > 0) this.measuredHeight.set(height);
        }
        this.visible.set(entry.isIntersecting);
      }, { rootMargin: '600px 0px' });
      resize.observe(element);
      intersection.observe(element);
      destroyRef.onDestroy(() => {
        resize.disconnect();
        intersection.disconnect();
      });
    });
  }
}
