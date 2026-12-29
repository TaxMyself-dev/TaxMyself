import { ChangeDetectionStrategy, Component, computed, input, OnChanges, OnDestroy, output, signal } from '@angular/core';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';

export type OnboardingStackState = 'running' | 'paused' | 'failed' | 'complete';

export interface OnboardingStackDocument {
  key: string;
  name: string;
  amount: number | null;
  currency: string;
  state: 'processing' | 'matched' | 'unmatched' | 'attention';
  stage?: 'queued' | 'analyzing' | 'saving' | 'matching';
}

interface Celebration {
  document: OnboardingStackDocument;
  count: number;
}

@Component({
  standalone: true,
  selector: 'app-onboarding-ai-stack',
  imports: [ButtonComponent],
  templateUrl: './onboarding-ai-stack.component.html',
  styleUrls: ['./onboarding-ai-stack.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OnboardingAiStackComponent implements OnChanges, OnDestroy {
  readonly runKey = input.required<string>();
  readonly documents = input<readonly OnboardingStackDocument[] | null>(null);
  readonly state = input<OnboardingStackState>('running');
  readonly scanning = input(false);
  readonly saving = input(false);
  readonly minimized = input(false);
  readonly canRetry = input(false);
  readonly message = input<string | null>(null);
  readonly matches = output<void>();
  readonly review = output<void>();
  readonly retry = output<void>();
  readonly minimize = output<void>();
  readonly dismiss = output<void>();
  readonly expand = output<void>();
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly finished = computed(() => this.state() === 'complete' && !this.saving());
  readonly running = computed(() => this.state() === 'running');
  readonly celebration = signal<Celebration | null>(null);

  readonly stats = computed(() => {
    const docs = Array.from(new Map((this.documents() ?? []).map(d => [d.key, d])).values());
    const matched = docs.filter(d => d.state === 'matched');
    const pending = docs.filter(d => d.state === 'processing');
    const matching = pending.filter(d => d.stage === 'matching');
    const analyzing = pending.filter(d => d.stage === 'analyzing');
    const saving = pending.filter(d => d.stage === 'saving');
    return {
      total: docs.length, matched, pending, analyzing, matching, saving,
      queued: pending.length - matching.length - analyzing.length - saving.length,
      review: docs.length - pending.length - matched.length,
    };
  });

  readonly sample = computed(() => {
    const stats = this.stats();
    return stats.matching[0] ?? stats.analyzing[0] ?? stats.saving[0] ?? stats.pending[0];
  });

  readonly headline = computed(() => {
    if (this.state() === 'failed') return 'לא הצלחנו להשלים את הסריקה';
    if (this.state() === 'paused') return 'הסריקה נעצרה';
    if (this.finished()) return 'הסריקה הסתיימה בהצלחה';
    if (!this.running()) return 'שומרים את סיווגי התנועות';
    const hit = this.celebration();
    if (hit) return hit.count > 1 ? 'עוד ' + hit.count + ' התאמות חדשות!' : 'המסמך הותאם לתנועה!';
    switch (this.sample()?.stage) {
      case 'matching': return 'מחפש תנועה מתאימה';
      case 'analyzing': return 'מנתח מסמכים בעזרת AI';
      case 'saving': return 'שומר את תוצאות הניתוח';
      case 'queued': return 'מצאתי מסמכים במייל';
      default: return this.scanning() ? 'סורק את המייל שלך' : 'בודק את מצב הסריקה';
    }
  });

  readonly detail = computed(() => {
    if (this.state() === 'failed' || this.state() === 'paused')
      return this.message() || 'אפשר להמשיך לעבוד בדף הבית. התוצאות שכבר נשמרו זמינות כאן.';
    if (this.finished()) {
      const n = this.stats().total;
      return n === 0 ? 'לא נמצאו מסמכים במייל בתקופת ההיכרות' :
        n === 1 ? 'מצאתי מסמך אחד בתקופת ההיכרות' : 'מצאתי ' + n + ' מסמכים בתקופת ההיכרות';
    }
    if (!this.running()) return 'המסמכים נסרקו. סיכום ההוצאות יופיע בסיום השמירה.';
    const hit = this.celebration();
    if (hit) return hit.count > 1 ? 'המסמכים כבר מצורפים לתנועות שלך' : 'צירפתי את המסמך לתנועה בדף הבית';
    switch (this.sample()?.stage) {
      case 'matching': return 'בודק את הסכום והתאריך מול התנועות שלך';
      case 'analyzing': return 'קורא את שם הספק, התאריך והסכום';
      case 'saving': return 'מעדכן את פרטי המסמך';
      case 'queued': return 'המסמכים ממתינים לניתוח';
      default: return this.scanning() ? 'מחפש חשבוניות וקבלות מתקופת ההיכרות' : 'התוצאות יתעדכנו כאן';
    }
  });

  // The first authoritative snapshot is a baseline, including on a different device.
  // Subsequent polling may deliver many matches at once. Keep at most one next burst.
  private scope: string | undefined;
  private initialized = false;
  private readonly seen = new Set<string>();
  private readonly pendingKeys = new Set<string>();
  private timeout?: ReturnType<typeof setTimeout>;
  private lastSupplier = '';

  ngOnChanges(): void {
    if (this.scope !== this.runKey()) {
      this.stop();
      this.scope = this.runKey();
      this.seen.clear();
      this.lastSupplier = '';
      this.initialized = false;
    }
    if (!this.running() || this.minimized() || !this.documents()) this.stop();
    if (!this.documents()) return;

    for (const d of this.stats().matched) {
      if (this.seen.has(d.key)) continue;
      this.seen.add(d.key);
      if (this.initialized && this.running() && !this.minimized()) this.pendingKeys.add(d.key);
    }
    this.initialized = true;
    if (!this.celebration()) this.showNext();
  }

  private showNext(): void {
    const fresh = this.stats().matched.filter(d => this.pendingKeys.has(d.key));
    this.pendingKeys.clear();
    if (!fresh.length) {
      this.celebration.set(null);
      return;
    }
    const document = fresh.find(d => d.name !== this.lastSupplier) ?? fresh[0];
    this.lastSupplier = document.name;
    this.celebration.set({ document, count: fresh.length });
    this.timeout = setTimeout(() => this.showNext(), 2750);
  }

  private stop(): void {
    clearTimeout(this.timeout);
    this.pendingKeys.clear();
    this.celebration.set(null);
  }

  ngOnDestroy(): void { this.stop(); }

  amount(d: OnboardingStackDocument): string {
    if (d.amount == null || !Number.isFinite(d.amount)) return '';
    const currency = d.currency?.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return String(d.amount);
    return d.amount.toLocaleString('he-IL', { style: 'currency', currency, minimumFractionDigits: 0 });
  }

  // A short, deterministic fan on either side of the ticket. Animation never
  // advances the counters; the browser takes care of reduced motion and cleanup.
  readonly confetti = Array.from({ length: 114 }, (_, i) => ({
    x: (i % 2 ? 1 : -1) * (80 - (i * 53 % 245)),
    y: -(46 + i * 29 % 133),
    delay: i * 19 % 78,
    color: ['#14ae84', '#f8b636', '#9bcf29', '#a67bec', '#f68064', '#44bac9', '#2a937c', '#ffcf36'][i % 8],
  }));
}
