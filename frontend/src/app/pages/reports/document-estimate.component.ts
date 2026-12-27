import { Subject, Subscription } from 'rxjs';
import { DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import { Component, Injectable, computed, inject, input, signal } from '@angular/core';
import { environment } from 'src/environments/environment';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { ButtonComponent } from '../../components/button/button.component';

type LineKind = 'income' | 'expense' | 'equipment' | 'excluded';
export interface DocumentEstimate {
  mode: 'estimate';
  from: string;
  to: string;
  pnl: boolean;
  vatRate?: number | null;
  totals: { income: number; output: number; current: number; equipment: number;
    expenses: number; depreciation: number; vat: number; profit: number };
  lines: { kind: LineKind; date: string; name: string; number: string; category: string; section?: string;
    amount: number; vat: number; deductible: number; reason?: string }[];
}

@Injectable({ providedIn: 'root' })
export class DocumentEstimateService {
  private readonly http = inject(HttpClient);

  read(businessNumber: string, kind: 'vat' | 'pnl', start: string, end: string) {
    const iso = (date: string) => date.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$2-$1');
    return this.http.get<DocumentEstimate | { mode: 'official' }>(
      environment.apiUrl + 'reports/me/document-estimate',
      { params: { businessNumber, kind, from: iso(start), to: iso(end) } });
  }
}

// A request is owned by one page and invalidated on filter changes.
export class EstimateRequest {
  readonly data = signal<DocumentEstimate | null>(null);
  readonly failed = signal(false);
  private readonly service = inject(DocumentEstimateService);
  private pending?: Subscription;
  private readonly invalidate = new Subject<void>();
  readonly cancelled = this.invalidate.asObservable();
  private revision = 0;
  private closePrompt?: () => void;

  constructor() { inject(DestroyRef).onDestroy(() => this.reset()); }

  // Confirm dialogs can outlive an HTTP subscription and invoke either callback.
  prompt(close: () => void) {
    const version = this.revision;
    this.closePrompt = close;
    return () => {
      if (version !== this.revision || this.closePrompt !== close) return false;
      this.closePrompt = undefined;
      return true;
    };
  }
  reset() {
    this.revision++;
    this.pending?.unsubscribe();
    this.invalidate.next();
    const close = this.closePrompt;
    this.closePrompt = undefined;
    close?.();
    this.data.set(null);
    this.failed.set(false);
  }
  load(kind: 'vat' | 'pnl', business: string, from: string, to: string, official: () => void, done: () => void) {
    this.reset();
    this.pending = this.service.read(business, kind, from, to).subscribe({
      next: result => {
        if (result.mode === 'official') { official(); return; }
        this.data.set(result);
        done();
      },
      error: () => { this.failed.set(true); done(); },
    });
  }
}

@Component({
  standalone: true,
  selector: 'app-document-estimate',
  imports: [CommonModule, ButtonComponent, InputTextComponent],
  templateUrl: './document-estimate.component.html',
  styleUrls: ['./document-estimate.component.scss'],
})
export class DocumentEstimateComponent {
  readonly data = input.required<DocumentEstimate>();
  readonly business = input.required<string>();
  readonly groups = computed(() => {
    const labels: Record<LineKind, string> = {
      income: 'מסמכי הכנסה', expense: 'הוצאות שוטפות', equipment: 'רכוש קבוע',
      excluded: 'מסמכים שלא נכללו באומדן',
    };
    return (Object.keys(labels) as LineKind[]).map(kind => ({
      kind, label: labels[kind], lines: this.data().lines.filter(l => l.kind === kind),
    }));
  });
  readonly buttonColor = ButtonColor;
  readonly buttonSize = ButtonSize;
  readonly hasIncome = computed(() => this.data().totals.income !== 0 ||
    this.data().lines.some(line => line.kind === 'income'));
  readonly period = computed(() => {
    const { from, to } = this.data();
    const start = new Date(from), end = new Date(to);
    if (start.getUTCDate() !== 1 || new Date(end.getTime() + 86400000).getUTCDate() !== 1 ||
        start.getUTCFullYear() !== end.getUTCFullYear()) {
      return [start, end].map(d => d.toLocaleDateString('he-IL', { timeZone: 'UTC' })).join(' עד ');
    }
    const month = (date: Date) => date.toLocaleDateString('he-IL', { month: 'long', timeZone: 'UTC' });
    const year = start.getUTCFullYear();
    if (!start.getUTCMonth() && end.getUTCMonth() === 11) return String(year);
    return (month(start) === month(end) ? month(start) : month(start) + '–' + month(end)) + ' ' + year;
  });
  readonly flat = signal(false);
  readonly form = new FormGroup({
    net: new FormControl<number | null>(null, [
      Validators.min(0), Validators.max(999999999.99), Validators.pattern(/^\d+(\.\d{1,2})?$/),
    ]),
  });
  private readonly net = toSignal(this.form.controls.net.valueChanges);
  readonly summary = computed(() => {
    const { totals, pnl, vatRate } = this.data();
    const round = (n: number) => Math.round(n * 100) / 100;
    const external = Number(this.net() || 0);
    const missingRate = !pnl && external > 0 && !(vatRate > 0);
    // Round just the addition to agorot. Issued documents retain their actual VAT.
    const addedVat = pnl || missingRate ? 0 :
      Math.round(Math.round(external * 100) * Math.round((vatRate ?? 0) * 10000) / 10000) / 100;
    const total = round(totals.income + external);
    const output = round(totals.output + addedVat);
    const flat = pnl && this.flat() && total >= 0 && total < 120000;
    const expense = flat ? round(total * 0.30) : totals.expenses;
    return { ...totals, flat, expense, external, total, output, missingRate,
      profit: round(total - expense - (flat ? 0 : totals.depreciation)),
      vat: round(output - totals.current - totals.equipment) };
  });
  readonly sections = computed(() => {
    const sections = new Map<string, number>();
    for (const line of this.data().lines.filter(l => l.kind === 'expense')) {
      const name = line.section || line.category;
      sections.set(name, (sections.get(name) ?? 0) + Math.round(line.deductible * 100));
    }
    return Array.from(sections, ([name, cents]) => ({name, amount: cents / 100}));
  });
  ngOnChanges() { this.flat.set(false); this.form.reset(); }
  print() { window.print(); }
}
