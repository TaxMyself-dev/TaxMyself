import { Component, DestroyRef, effect, inject, input, output, Signal, signal, untracked, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MessageService } from 'primeng/api';
import { CheckIcon } from 'primeng/icons';
import { Toast, ToastModule } from 'primeng/toast';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { finalize, timer } from 'rxjs';
import { ButtonComponent } from '../button/button.component';
import { ButtonColor, ButtonSize } from '../button/button.enum';
import { TransactionsService } from '../../pages/transactions/transactions.page.service';
import { TransactionCacheService } from '../../services/transaction-cache.service';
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
  imports: [DialogModule, MessageModule, ButtonComponent, ToastModule, CheckIcon],
  // Keep undo actions local to the originating page, including cached Ionic views.
  providers: [MessageService],
  template: `
    <p-dialog [visible]="!!pending() || !!error()" (visibleChange)="!$event && close()"
      [modal]="true" [closable]="!busy()" [closeOnEscape]="!busy()" [draggable]="false"
      [resizable]="false" appendTo="body" [style]="{width: 'min(27rem, calc(100vw - 32px))'}"
      [header]="error() ? (error() === refreshWarning ? 'עדכון רשימת התנועות' : 'לא ניתן לבצע את הפעולה') : 'סיווג מהיר'">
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
    <p-toast position="bottom-right" key="br" (onClose)="forget($event.message.data)">
      <ng-template pTemplate="message" let-message>
        <span class="p-toast-message-icon" aria-hidden="true">
          @if (undoing() === message.data) {
            <i class="pi pi-undo"></i>
          } @else if (active() === message.data.selection) {
            <i class="pi pi-spin pi-spinner"></i>
          } @else { <CheckIcon /> }
        </span>
        <div class="p-toast-message-text">
          <div class="p-toast-summary">{{ undoing() === message.data ? 'מבטל סיווג…' : active() === message.data.selection ? 'מעדכן את התנועות…' : message.summary }}</div>
          <div class="p-toast-detail">{{ undoing() === message.data ? message.data.selection.description : message.detail }}</div>
          @if (message.data.token) {
            <app-p-button buttonText="בטל פעולה" [buttonSize]="size.AUTO" variant="text"
              [isLoading]="undoing() === message.data" [disabled]="busy() || !!undoing()" (onButtonClicked)="undo(message.data)" />
          }
        </div>
      </ng-template>
    </p-toast>
  `,
  styles: [`
    .actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; }
    .p-toast-message-text { min-width:0; overflow-wrap:anywhere; }
  `],
})
export class QuickClassificationComponent {
  @ViewChild(Toast) private toast?: Toast;
  private readonly messages = inject(MessageService);
  private readonly cache = inject(TransactionCacheService);
  private readonly transactions = inject(TransactionsService);
  private readonly auth = inject(AuthService);
  private readonly clients = inject(ClientPanelService);
  private readonly destroyRef = inject(DestroyRef);
  readonly changed = output<void>();
  // The write and the page read have separate lifetimes. Undo remains available
  // while the first read is in flight, even if it takes the entire toast window.
  readonly listLoading = input<Signal<boolean>>();
  readonly busy = signal(false);
  readonly active = signal<Selection | null>(null);
  readonly undoing = signal<Notice | null>(null);
  private refreshFailed = false;
  readonly refreshWarning = 'הפעולה נשמרה, אך רשימת התנועות לא התעדכנה. יש לרענן את הדף.';

  loadingFor(row?: IRowDataTable): boolean {
    const item = this.active();
    return !!item && item.id === String(row?.externalTransactionId);
  }

  onRefreshError() {
    if (this.active()) this.refreshFailed = true;
  }
  readonly pending = signal<Selection | null>(null);
  readonly error = signal('');
  readonly notices = signal<Notice[]>([]);
  readonly color = ButtonColor;
  readonly size = ButtonSize;

  constructor() {
    effect(() => {
      const item = this.active();
      if (!item || this.busy() || this.listLoading()?.()) return;
      untracked(() => {
        this.active.set(null);
        const undo = this.undoing();
        if (undo) {
          this.undoing.set(null);
          this.dismiss(undo);
          if (!this.refreshFailed) this.notify(item, 'הסיווג המהיר בוטל');
        }
        if (this.refreshFailed) this.error.set(this.refreshWarning);
      });
    });
    // Ionic retains both pages. Refresh every attached list for this identity.
    this.transactions.quickClassificationChanges$.pipe(takeUntilDestroyed()).subscribe(identity => {
      if (identity === this.identity()) this.changed.emit();
    });
    this.clients.selectedClientId$.pipe(takeUntilDestroyed()).subscribe(() => {
      this.pending.set(null);
      this.error.set('');
      this.active.set(null);
      this.undoing.set(null);
      this.messages.clear('br');
      this.notices.set([]);
    });
  }

  private refreshLists() {
    const identity = this.identity();
    this.refreshFailed = false;
    // Cache invalidation cancels older reads for all businesses of this client.
    this.cache.invalidate(identity);
    this.transactions.notifyQuickClassificationChanged(identity);
  }

  private identity() {
    return JSON.stringify([this.auth.getCurrentAuthUser()?.uid, this.clients.getSelectedClientId()]);
  }

  open(row: IRowDataTable) {
    if (this.busy() || this.active() || this.pending()) return;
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
    this.active.set(item);
    this.busy.set(true);
    this.transactions.quickClassify(item.id, item.businessNumber, item.category, item.subCategory)
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)))
      .subscribe({
        next: result => {
          if (item.identity !== this.identity()) return;
          this.pending.set(null);
          this.notify(item, 'סיווג מהיר בוצע · ' + item.description, result.undoToken);
          this.refreshLists();
        },
        error: err => {
          if (item.identity !== this.identity()) return;
          this.active.set(null);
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
    // PrimeNG normally restarts its countdown on mouseleave. Keep the actual
    // undo deadline even when the pointer stays over the notification.
    this.messages.add({ key: 'br', severity: 'success', summary: 'הצלחה', detail: text,
      data: notice, sticky: true, life });

    timer(life).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.undoing() !== notice) this.dismiss(notice);
    });
  }

  private dismiss(notice: Notice) {
    const index = this.toast?.messages?.findIndex(message => message.data === notice) ?? -1;
    if (index >= 0) {
      this.toast.onMessageClose({ index, message: this.toast.messages[index] });
    } else this.forget(notice);
  }

  forget(notice: Notice) {
    this.notices.update(items => items.filter(item => item !== notice));
  }

  undo(notice: Notice) {
    if (this.busy() || this.undoing() || !notice.token || !this.notices().includes(notice)) return;
    const item = notice.selection;
    if (Date.now() >= notice.expires || item.identity !== this.identity()) return;
    this.active.set(item);
    this.busy.set(true);
    this.undoing.set(notice);
    this.transactions.undoQuickClassification(notice.token, item.businessNumber)
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          if (item.identity !== this.identity()) return;
          this.refreshLists();
        },
        error: err => {
          this.active.set(null);
          this.undoing.set(null);
          this.dismiss(notice);
          if (item.identity === this.identity()) this.failure(err);
        },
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
    else if (err.error?.type === 'classify_busy') {
      this.error.set('לא ניתן לסווג את התנועה עקב עומס זמני. יש לנסות שוב בעוד כמה שניות.');
    } else if (err.error?.type === 'undo_busy') {
      this.error.set('לא ניתן לבטל את הסיווג עקב עומס זמני. יש לרענן את התנועות ולבדוק את הסיווג.');
    } else if (err.status >= 500 || typeof err.error?.message !== 'string' || !/[א-ת]/.test(err.error.message)) {
      this.error.set('הפעולה נכשלה. יש לרענן את התנועות ולבדוק את הסיווג.');
    } else this.error.set(err.error.message);
  }
}
