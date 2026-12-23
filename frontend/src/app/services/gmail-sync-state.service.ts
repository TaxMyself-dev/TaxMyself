import { emailSyncErrorMessage, emailRunNeedsHandling } from './email-sync-messages';
import { Injectable, computed, inject, signal } from '@angular/core';
import { MessageService } from 'primeng/api';
import { Subscription, interval, exhaustMap, catchError, EMPTY, timeout } from 'rxjs';
import {
  GmailAccountSyncStatus,
  GmailSyncStatus,
  GmailDurableRun,
  IntegrationsService,
} from './integrations.service';

/** בזמן ייבוא רץ — בדיקת מצב מול השרת כל 5 שניות. */
const POLL_INTERVAL_MS = 5000;

/**
 * מצב סנכרון Gmail ברמת האפליקציה (root): מחזיק את רשימת החשבונות המחוברים,
 * מנהל את ה-polling בזמן שאיזשהו חשבון מייבא, ומציג התראות סיום דרך ה-toast
 * הגלובלי (key 'br' ב-app.component).
 *
 * חי מחוץ לקומפוננטה בכוונה: משתמש שמתחיל ייבוא ועוזב את מסך ההגדרות ימשיך
 * לקבל את התראת הסיום/כישלון בכל מקום באפליקציה. אינדיקציית "רץ" נשארת רק
 * בתוך סקשן ה-Gmail בהגדרות — אין באנר גלובלי.
 */
@Injectable({ providedIn: 'root' })
export class GmailSyncStateService {
  private readonly integrationsService = inject(IntegrationsService);
  private readonly messageService = inject(MessageService);

  readonly status = signal<GmailSyncStatus | null>(null);
  readonly loading = signal(false);
  readonly unavailable = signal(false);
  private observations = new Map<number, { signature: string; since: number }>();
  readonly delayed = signal<ReadonlySet<number>>(new Set());

  // Only describe what this client observed. A long step is not proof of a dead worker.
  private observe(status: GmailSyncStatus): void {
    const next = new Map<number, { signature: string; since: number }>();
    const delayed = new Set<number>();
    const now = Date.now();
    for (const account of status.accounts) {
      const active = (status.runs ?? []).filter(r => r.integrationId === account.id &&
        (r.pull_state === 'RUNNING' || r.processing_state === 'RUNNING' || r.pull_state === 'RETRY'));
      if (!active.length && account.lastSyncStatus !== 'RUNNING') continue;
      const signature = JSON.stringify([account.accountEmail, account.lastSyncStatus, active.map(r =>
        [r.id, r.scan_state, r.pull_state, r.processing_state, r.messages, r.attachments, r.documents])]);
      const previous = this.observations.get(account.id);
      const since = previous?.signature === signature ? previous.since : now;
      next.set(account.id, { signature, since });
      if (now - since >= 5 * 60_000) delayed.add(account.id);
    }
    this.observations = next;
    this.delayed.set(delayed);
  }

  /** מזהי אינטגרציה שהייבוא הראשוני שלהם מתחיל כרגע (spinner per-account). */
  readonly starting = signal<ReadonlySet<number>>(new Set());

  readonly accounts = computed<GmailAccountSyncStatus[]>(
    () => this.status()?.accounts ?? [],
  );
  /** האם חשבון כלשהו מייבא כרגע (מפעיל polling ואינדיקציית "רץ"). */
  readonly isAnyRunning = computed(() =>
    this.accounts().some((a) => a.lastSyncStatus === 'RUNNING') || (this.status()?.runs??[]).some(run=>['RUNNING','RETRY'].includes(run.pull_state)||run.processing_state==='RUNNING'),
  );

  private pollSubscription: Subscription | null = null;
  /** מצב הסנכרון הקודם לכל חשבון — לזיהוי מעבר RUNNING→סופי (התראה). */
  private previousStatuses = new Map<number, GmailAccountSyncStatus['lastSyncStatus']>();

  isStarting(integrationId: number): boolean {
    return this.starting().has(integrationId);
  }

  /**
   * טעינת מצב עדכני מהשרת. מפעיל/מכבה polling לפי הסטטוסים שחזרו.
   * loading מוצג רק בטעינה הראשונה (כשעדיין אין סטטוס בזיכרון).
   */
  refresh(): void {
    if (this.status() === null) this.loading.set(true);
    this.integrationsService.getGmailSyncStatus().pipe(timeout(30000)).subscribe({
      next: (status) => {
        this.applyStatus(status);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.unavailable.set(true);
      },
    });
  }

  /** משיכה אוטומטית בטווח החודשים האחרון; משיכה מוקדמת יותר נבחרת ידנית. */
  startRecentImport(integrationId: number): void {
    if (this.isStarting(integrationId)) return;
    this.setStarting(integrationId,true);
    this.integrationsService.startRecentMailboxImport(integrationId).subscribe({
      next:()=>{this.setStarting(integrationId,false);this.startPolling();},
      error:()=>{this.setStarting(integrationId,false);this.messageService.add({
        severity:'error',summary:'לא הצלחנו להתחיל את המשיכה',detail:'אפשר לנסות שוב. החיבור לתיבה נשמר.'});},
    });
  }

  startInitialImport(integrationId: number, fromDate: string, toDate: string): void {
    if (this.isStarting(integrationId)) return;
    this.setStarting(integrationId, true);
    this.integrationsService.startInitialGmailImport(integrationId, fromDate, toDate).subscribe({
      next: () => {
        this.setStarting(integrationId, false);
        this.messageService.add({
          severity: 'info',
          summary: 'הייבוא התחיל',
          detail: 'ייבוא ההודעות מהמייל רץ ברקע — נעדכן כשיסתיים',
          life: 5000,
          key: 'br',
        });
        this.refresh(); // יחזור RUNNING ויפעיל את ה-polling
      },
      error: (err) => {
        this.setStarting(integrationId, false);
        const detail =
          err?.status === 409
            ? 'ייבוא כבר בוצע או רץ כרגע עבור חשבון זה'
            : 'לא ניתן להתחיל את הייבוא. נסה שוב.';
        this.messageService.add({ severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'br' });
        this.refresh();
      },
    });
  }

  private setStarting(integrationId: number, value: boolean): void {
    const next = new Set(this.starting());
    if (value) next.add(integrationId);
    else next.delete(integrationId);
    this.starting.set(next);
  }

  /** מעדכן סטטוס, מזהה מעברי RUNNING→סופי לכל חשבון ומנהל את ה-polling. */
  private applyStatus(status: GmailSyncStatus): void {
    this.unavailable.set(false);
    this.observe(status);
    for (const account of status.accounts) {
      const previous = this.previousStatuses.get(account.id);
      const runs = status.runs?.filter(run => run.integrationId === account.id) ?? [];
      const wasActive = this.status()?.runs?.some(run => run.integrationId === account.id && (run.processing_state === 'RUNNING' || ['RUNNING', 'RETRY'].includes(run.pull_state)));
      const processing = runs.some(run => run.processing_state === 'RUNNING' || ['RUNNING', 'RETRY'].includes(run.pull_state));
      const needsAttention = runs[0]?.processing_state === 'ATTENTION' || runs[0]?.pull_state === 'PARTIAL';
      if ((previous === 'RUNNING' || wasActive) && account.lastSyncStatus === 'SUCCESS' && !processing && !needsAttention) {
        this.notifyFinished('success', account);
      } else if ((previous === 'RUNNING'||wasActive) && !processing && (account.lastSyncStatus === 'ERROR'||needsAttention)) {
        this.notifyFinished('error', account, runs[0]);
      }
    }

    this.status.set(status);
    this.previousStatuses = new Map(
      status.accounts.map((a) => [a.id, a.lastSyncStatus]),
    );

    if (status.accounts.some((a) => a.lastSyncStatus === 'RUNNING') || (status.runs??[]).some(run=>['RUNNING','RETRY'].includes(run.pull_state)||run.processing_state==='RUNNING')) {
      this.startPolling();
    } else {
      this.stopPolling();
    }
  }

  /** התראה גלובלית — מגיעה למשתמש גם אם עזב את מסך ההגדרות. */
  private notifyFinished(kind: 'success' | 'error', account: GmailAccountSyncStatus, run?:GmailDurableRun): void {
    const email = account.accountEmail ?? '';
    if (kind === 'success') {
      this.messageService.add({
        severity: 'success',
        summary: 'המשיכה מהמייל הושלמה',
        detail: `המשיכה ועיבוד המסמכים הסתיימו${email ? ` (${email})` : ''}`,
        life: 5000,
        key: 'br',
      });
    } else {
      this.messageService.add({
        severity: emailRunNeedsHandling(run) ? 'warn' : 'error',
        summary: emailRunNeedsHandling(run) ? 'הסריקה הסתיימה עם פריטים לטיפול' : 'משיכת המיילים לא הושלמה',
        detail:
          (email ? email + ' — ' : '') + emailSyncErrorMessage(account.lastSyncError,run),
        life: 6000,
        key: 'br',
      });
    }
  }

  private startPolling(): void {
    if (this.pollSubscription) return;
    this.pollSubscription = interval(POLL_INTERVAL_MS).pipe(
      exhaustMap(() => this.integrationsService.getGmailSyncStatus().pipe(
        timeout(30000),
        catchError(() => { this.unavailable.set(true); return EMPTY; }),
      )),
    ).subscribe(status => this.applyStatus(status));
  }

  private stopPolling(): void {
    this.pollSubscription?.unsubscribe();
    this.pollSubscription = null;
  }
}
