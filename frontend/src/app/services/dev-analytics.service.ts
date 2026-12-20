import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { NavigationEnd, PRIMARY_OUTLET, Router } from '@angular/router';
import { environment } from '../../environments/environment';

const screens = new Set([
  'login', 'register', 'my-account', 'transactions', 'book-keeping',
  'doc-create', 'add-expense', 'my-storage', 'flow-analysis', 'flow-report',
  'reports', 'vat-report', 'annual-report', 'advance-income-tax-report',
  'uniform-file', 'pnl-report', 'ledger-report', 'report-review',
  'depreciation-report', 'client-panel', 'admin-panel', 'settings',
  'billing', 'ai', 'agent/chat', 'agent/setup', 'agent/onboarding',
  'agent/automation', 'agent/classification-preview',
  'book-keeping/incomes', 'book-keeping/expenses', 'book-keeping/clients',
  'book-keeping/suppliers', 'book-keeping/archived-documents', 'book-keeping/tasks',
  'billing/plans', 'billing/payment-status', 'billing/open-banking',
]);

const events = [
  'registration_started', 'registration_personal', 'registration_spouse',
  'registration_children', 'registration_business', 'registration_submitted',
  'registration_failed', 'sign_up', 'onboarding_started',
  'open_banking_connected', 'email_connected', 'document_started',
  'document_recipient_ready', 'document_lines_ready', 'document_ready',
  'document_preview_requested', 'document_issue_requested',
  'document_submitted', 'document_allocation_requested', 'document_issued',
] as const;

export type AnalyticsEvent = typeof events[number];

@Injectable({ providedIn: 'root' })
export class DevAnalyticsService {
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly measurementId = 'analyticsMeasurementId' in environment
    && typeof environment.analyticsMeasurementId === 'string'
    ? environment.analyticsMeasurementId
    : undefined;
  private target?: Window & { dataLayer?: unknown[] };
  private screen = 'app';

  start(): void {
    if (this.target || !this.measurementId || !this.document.defaultView) return;
    this.target = this.document.defaultView;
    this.target.dataLayer ??= [];
    this.tag('set', {
      ...this.pageContext(),
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    this.tag('js', new Date());
    this.tag('config', this.measurementId);
    const script = this.document.createElement('script');
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + this.measurementId;
    this.document.head.appendChild(script);

    this.router.events.subscribe(event => {
      if (event instanceof NavigationEnd) this.navigationCompleted(event.urlAfterRedirects);
    });
  }

  record(event: AnalyticsEvent): void {
    if (events.includes(event)) this.send(event);
  }

  private navigationCompleted(url: string): void {
    const segments = this.router.parseUrl(url).root.children[PRIMARY_OUTLET]?.segments ?? [];
    const root = segments[0]?.path;
    const section = root + '/' + segments[1]?.path;
    const screen = screens.has(section) ? section : root && screens.has(root) ? root : 'app';
    const enteringOnboarding = screen === 'agent/onboarding';
    if (screen === this.screen) return;
    this.screen = screen;
    this.tag('set', this.pageContext());
    if (screen !== 'app') this.send('page_view');
    if (enteringOnboarding) this.record('onboarding_started');
  }

  private pageContext() {
    return {
      page_location: this.document.location.origin + '/analytics/' + this.screen,
      page_referrer: this.document.location.origin + '/analytics/',
      page_title: this.screen,
    };
  }

  private send(event: string): void {
    if (!this.target) return;
    this.tag('event', event, { ...this.pageContext(), send_to: this.measurementId });
  }

  private tag(..._args: unknown[]): void {
    // The Google tag consumes its documented arguments-object queue.
    this.target?.dataLayer?.push(arguments);
  }
}
