import { HttpClient } from '@angular/common/http';
import { Component, computed, Directive, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, startWith, switchMap, timeout } from 'rxjs';
import { environment } from 'src/environments/environment';

interface Identity {
  id: number;
  deleted: boolean;
  code?: string;
  product?: string;
  kind?: 'DEBIT' | 'CREDIT';
  last4?: string;
  accountId?: number;
  accountLast4?: string;
}

const providers: Record<string, string> = {
  '12': 'בנק הפועלים', '10': 'בנק לאומי', '10P': 'פפר', '11': 'בנק דיסקונט',
  '20': 'מזרחי טפחות', '17': 'מרכנתיל', '31': 'הבנק הבינלאומי', '14': 'אוצר החייל',
  '13': 'בנק אגוד', '04': 'בנק יהב', '54': 'בנק ירושלים', '46': 'בנק מסד',
  '10023': 'כאל', '10033': 'מקס', '12002': 'ישראכרט', '12011': 'אמריקן אקספרס',
};

function providerCode(identity: Identity | undefined, name: string): string | undefined {
  if (identity?.code && providers[identity.code]) return identity.code;
  const normalized = name.trim().toLocaleLowerCase('he');
  const english = normalized.match(/^(max|pepper)(?:$|\s)/)?.[1];
  if (english) return english === 'max' ? '10033' : '10P';
  return Object.entries(providers).find(([, label]) => {
    const provider = label.toLocaleLowerCase('he');
    return normalized === provider || normalized.startsWith(provider + ' ');
  })?.[0];
}

export function paymentProviderLabel(code?: string | null): string | undefined {
  return code && Object.hasOwn(providers, code) ? providers[code] : undefined;
}

// Keep provider data scoped to this list. Cancel pending requests when the source IDs change.
@Directive({selector: '[paymentList]', standalone: true, exportAs: 'paymentList'})
export class PaymentListDirective<T extends {id: number | string; sourceRecordId?: number; active?: boolean; hasConsent?: boolean; aspspCode?: string | null}> {
  private readonly http = inject(HttpClient);
  readonly paymentList = input.required<T[]>();
  private id(row: T): number { return row.sourceRecordId ?? Number(row.id); }
  private readonly key = computed(() => JSON.stringify(this.paymentList().map(row => this.id(row))));
  private load(key: string) {
    return this.http.get<Identity[]>(environment.apiUrl + 'feezback/source-identities').pipe(
      timeout(12000),
      map(items => ({key, items: new Map(items.map(item => [item.id, item]))})),
    );
  }
  private readonly response = toSignal(toObservable(this.key).pipe(switchMap(key =>
    key === '[]' ? of(null) : this.load(key).pipe(
      startWith(null), catchError(() => of({key, items: new Map<number, Identity>()})),
    )
  )));
  readonly loaded = computed(() => this.response()?.key === this.key());
  identity(row: T): Identity | undefined {
    return this.loaded() ? this.response()?.items.get(this.id(row)) : undefined;
  }
  identified(row: T): boolean {
    const identity = this.identity(row);
    return !!providers[row.aspspCode ?? ''] || !!providerCode(identity, 'name' in row && typeof row.name === 'string' ? row.name : '');
  }
  readonly notice = computed(() => {
    const connected = this.paymentList().filter(row => row.active || row.hasConsent);
    if (!connected.some(row => !providers[row.aspspCode ?? ''])) return '';
    if (!this.loaded()) return 'טוען את שמות הבנקים וחברות האשראי…';
    const missing = connected.some(row => {
      const item = this.identity(row);
      return !item?.deleted && !this.identified(row);
    });
    return missing ? 'חלק מפרטי הזיהוי לא התקבלו. חיבור שמור עדיין יוצג לפי סוג אמצעי התשלום.' : '';
  });
  readonly visible = computed(() => {
    const rows = this.paymentList().filter(row => !this.identity(row)?.deleted);
    const ids = new Set(rows.map(row => this.id(row)));
    const children = new Map<number, T[]>();
    const roots = rows.filter(row => {
      const parent = this.identity(row)?.accountId;
      if (!parent || !ids.has(parent)) return true;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(row);
      return false;
    });
    return roots.flatMap(row => [row, ...(children.get(this.id(row)) ?? [])]);
  });
}

@Component({
  selector: 'app-payment-identity', standalone: true,
  template: `
    @if (logo(); as url) {
      <img [src]="url" alt="" width="32" height="32" />
    } @else {
      <i aria-hidden="true" [class]="card() ? 'pi pi-credit-card' : 'pi pi-building-columns'"></i>
    }
    <span class="copy">
      <strong dir="rtl">{{ provider() || type() }}
        @if (confirmed() || showInactive()) {
          <i class="pi confirmation" [class.pi-check-circle]="confirmed()" [class.pi-times-circle]="!confirmed()"
            [class.inactive]="!confirmed()" [attr.aria-label]="confirmed() ? 'מחובר' : 'לא פעיל'"></i>
        }
        <ng-content select="[payment-business]" />
      </strong>
      <span>{{ details() }} @if (digits()) { <bdi dir="ltr">•••• {{ digits() }}{{ currency() }}</bdi> }</span>
      @if (card() && identity()?.accountLast4) {
        <span>חשבון עו״ש <bdi dir="ltr">•••• {{ identity()?.accountLast4 }}</bdi></span>
      }
    </span>
  `,
  styles: [`
    :host { display:flex; align-items:center; gap:10px; text-align:start; line-height:1.35; font-weight:400; }
    img,i { flex:none; border-radius:9px; object-fit:contain; }
    i { display:grid; place-items:center; width:32px; height:32px; background:var(--night-mint, #eaf4f0); color:var(--night-good, #236051); }
    .copy { display:grid; gap:2px; min-width:0; overflow-wrap:anywhere; color:var(--night-muted, #536a65); font-size:14px; }
    strong { color:var(--night-good, #183e39); font-size:16px; font-weight:600; }
    strong .confirmation { display:inline; width:auto; height:auto; background:none; color:var(--night-action, #3a9e7d); font-size:14px; margin-inline-start:5px; }
    strong .confirmation.inactive { color:var(--night-red, #b52f39); }
    bdi { white-space:nowrap; font-variant-numeric:tabular-nums; }
    @media(max-width:540px) {
      :host { gap:6px; align-items:flex-start; }
      img,i { width:24px; height:24px; }
      .copy { font-size:12px; } strong { font-size:14px; }
    }
  `],
})
export class PaymentIdentityComponent {
  readonly identity = input<Identity>();
  readonly name = input.required<string>();
  readonly card = input.required<boolean>();
  readonly direct = input(false);
  readonly confirmed = input(false);
  readonly showInactive = input(false);
  readonly savedProviderCode = input<string | null>();
  private readonly providerCode = computed(() => {
    const saved = this.savedProviderCode();
    return saved && providers[saved] ? saved : providerCode(this.identity(), this.name());
  });
  readonly provider = computed(() => providers[this.providerCode() ?? '']);
  readonly logo = computed(() => {
    const code = this.providerCode();
    return this.provider() && !['14','31','46'].includes(code) ? 'assets/banks/' + code + '.png' : '';
  });
  readonly digits = computed(() => this.identity()?.last4 || this.name()?.match(/(\d{4})(?!.*\d)/)?.[1]);
  readonly currency = computed(() => this.name()?.match(/(?:-[A-Z]{3}|[$€£¥])$/)?.[0]?.replace('-XXX','') ?? '');
  readonly type = computed(() => !this.card() ? 'חשבון עו״ש' :
    (this.identity()?.kind === 'DEBIT' || this.direct()) ? 'כרטיס דיירקט' : 'כרטיס אשראי');
  readonly details = computed(() => {
    const product = this.identity()?.product;
    if (!this.card()) return this.provider() ? this.type() : '';
    if (product && product !== this.type()) return this.provider() ? this.type() + ' · ' + product : product;
    return this.provider() ? this.type() : '';
  });
}
