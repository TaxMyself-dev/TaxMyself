import { Component, DestroyRef, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { finalize, timer } from 'rxjs';
import { ButtonComponent } from '../button/button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { TransactionsService } from '../../pages/transactions/transactions.page.service';
import { AuthService } from '../../services/auth.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { IRowDataTable } from '../../shared/interface';

interface Selection {
  id: string;
  identity: string;
  description: string;
  businessNumber?: string;
  category?: string;
  subCategory?: string;
}

interface Notice {
  text: string;
  token?: string;
  selection: Selection;
  expires: number;
}

@Component({
  selector: 'app-quick-classification',
  standalone: true,
  imports: [DialogModule, MessageModule, ButtonComponent],
  template: `
    <p-dialog [visible]="!!pending() || !!error()" (visibleChange)="!$event && close()"
      [modal]="true" [closable]="!busy()" [closeOnEscape]="!busy()" [draggable]="false"
      [resizable]="false" appendTo="body" [style]="{width: 'min(27rem, calc(100vw - 32px))'}"
      [header]="error() ? 'לא ניתן לבצע את הפעולה' : 'סיווג מהיר'">
      <div dir="rtl" style="overflow-wrap:anywhere">
        @if (error()) {
          <p role="alert">{{ error() }}</p>
        }
        @if (pending(); as item) {
          <strong>{{ item.description }}</strong>
          @if (item.category) {
            <p-message severity="warn">לתנועה כבר קיים סיווג {{ item.category }} / {{ item.subCategory }}. אישור יחליף אותו.</p-message>
          }
          <p>לסווג את התנועה באופן חד־פעמי לקטגוריה ״שונות״ ולתת־הקטגוריה ״שונות״?</p>
        }
      </div>
      <ng-template pTemplate="footer">
        <div class="actions" dir="rtl">
          <app-p-button [buttonText]="error() ? 'הבנתי' : 'ביטול'" [buttonSize]="size.AUTO"
            [disabled]="busy()" variant="text" (onButtonClicked)="close()" />
          @if (pending() && !error()) {
            <app-p-button [buttonText]="pending().category ? 'החלף סיווג' : 'אישור סיווג'"
              [buttonColor]="color.BLACK" [buttonSize]="size.AUTO" [isLoading]="busy()"
              [disabled]="busy()" (onButtonClicked)="confirm()" />
          }
        </div>
      </ng-template>
    </p-dialog>
    <div class="notices" dir="rtl" aria-live="polite">
      @for (notice of notices(); track notice) {
        <p-message severity="success">
          <div class="actions">
            <span>{{ notice.text }}</span>
            @if (notice.token) {
              <app-p-button buttonText="בטל פעולה" [buttonSize]="size.AUTO" variant="text"
                [disabled]="busy()" (onButtonClicked)="undo(notice)" />
            }
          </div>
        </p-message>
      }
    </div>
  `,
  styles: [`
    .notices { position:fixed; inset-inline:0; margin:auto; bottom:calc(16px + env(safe-area-inset-bottom, 0px));
      width:min(28rem, calc(100vw - 24px)); z-index:1200; display:grid; gap:8px;
      max-height:45dvh; overflow:auto; }
    .actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; }
    .actions span { flex:1; min-width:110px; overflow-wrap:anywhere; }
    .notices p-message { background:var(--p-content-background, white); border-radius:8px; }
  `],
})
export class QuickClassificationComponent {
  private readonly transactions = inject(TransactionsService);
  private readonly auth = inject(AuthService);
  private readonly clients = inject(ClientPanelService);
  private readonly destroyRef = inject(DestroyRef);
  readonly changed = output<void>();
  readonly busy = signal(false);
  readonly pending = signal<Selection | null>(null);
  readonly error = signal('');
  readonly notices = signal<Notice[]>([]);
  readonly color = ButtonColor;
  readonly size = ButtonSize;

  constructor() {
    this.clients.selectedClientId$.pipe(takeUntilDestroyed()).subscribe(() => {
      this.pending.set(null);
      this.error.set('');
      this.notices.set([]);
    });
  }

  private identity() {
    return JSON.stringify([this.auth.getCurrentAuthUser()?.uid, this.clients.getSelectedClientId()]);
  }

  open(row: IRowDataTable) {
    if (this.busy() || this.pending()) return;
    if (row['isLocked'] === true) return this.locked();
    const classified = !!row.category && row.category !== 'טרם סווג';
    this.pending.set({
      id: String(row.externalTransactionId), identity: this.identity(),
      description: [row.name, row.sum, row.businessNumber].filter(Boolean).join(' · '),
      businessNumber: row['__businessNumberRaw'] ? String(row['__businessNumberRaw']) : undefined,
      category: classified ? String(row.category) : undefined,
      subCategory: classified ? String(row.subCategory ?? '') : undefined,
    });
  }

  close() {
    if (this.busy()) return;
    this.error.set('');
    this.pending.set(null);
  }

  confirm() {
    const item = this.pending();
    if (!item || this.busy()) return;
    if (item.identity !== this.identity()) return this.close();
    this.busy.set(true);
    this.transactions.quickClassify(item.id, item.businessNumber, item.category, item.subCategory)
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)))
      .subscribe({
        next: result => {
          if (item.identity !== this.identity()) return;
          this.pending.set(null);
          this.notify(item, 'סיווג מהיר בוצע · ' + item.description, result.undoToken);
          this.changed.emit();
        },
        error: err => {
          if (item.identity !== this.identity()) return;
          if (err.status === 409 && err.error?.type === 'confirm_override') {
            this.pending.set({ ...item, category: err.error.category, subCategory: err.error.subCategory });
          } else this.failure(err);
        },
      });
  }

  private notify(selection: Selection, text: string, token?: string) {
    const life = token ? 10_000 : 3_000;
    const notice = { selection, text, token, expires: Date.now() + life };
    this.notices.update(items => [...items, notice]);
    timer(life).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.dismiss(notice));
  }

  private dismiss(notice: Notice) {
    this.notices.update(items => items.filter(item => item !== notice));
  }

  undo(notice: Notice) {
    if (this.busy() || !notice.token || !this.notices().includes(notice)) return;
    this.dismiss(notice);
    const item = notice.selection;
    if (Date.now() >= notice.expires || item.identity !== this.identity()) return;
    this.busy.set(true);
    this.transactions.undoQuickClassification(notice.token, item.businessNumber)
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          if (item.identity !== this.identity()) return;
          this.notify(item, 'הסיווג המהיר בוטל');
          this.changed.emit();
        },
        error: err => { if (item.identity === this.identity()) this.failure(err); },
      });
  }

  private locked() {
    this.error.set('התנועה נכללת בדוח שכבר הוגש ולכן לא ניתן לשנות את הסיווג שלה.');
  }

  private failure(err: { status: number; error?: { type?: string; message?: string } }) {
    this.pending.set(null);
    if (err.error?.type === 'natural_period_locked') {
      this.error.set('תקופת הדיווח של התנועה נעולה. ניתן לבחור תקופה פתוחה דרך ״סיווג תנועה״.');
    } else if (err.status === 423) this.locked();
    else this.error.set(err.error?.message || 'הפעולה נכשלה. יש לרענן את התנועות ולנסות שוב.');
  }
}
