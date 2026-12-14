import { BreakpointObserver } from '@angular/cdk/layout';
import { inject, Injectable, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';

const mobileSettings = '(max-width: 700px)';

@Injectable({ providedIn: 'root' })
export class SettingsMenuService {
  private readonly breakpoints = inject(BreakpointObserver);
  readonly isMobile = toSignal(
    this.breakpoints.observe(mobileSettings).pipe(map(result => result.matches)),
    { initialValue: this.breakpoints.isMatched(mobileSettings) },
  );
  readonly isOpen = signal(false);
}