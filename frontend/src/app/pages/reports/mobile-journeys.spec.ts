import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { MessageService, ConfirmationService } from 'primeng/api';
import { of, throwError } from 'rxjs';
import { LedgerReportPage } from '../ledger-report/ledger-report.page';
import { LedgerReportPageModule } from '../ledger-report/ledger-report.module';
import { LedgerReportService } from '../ledger-report/ledger-report.service';
import { DepreciationReportPage } from '../depreciation-report/depreciation-report.page';
import { DepreciationReportPageModule } from '../depreciation-report/depreciation-report.module';
import { DepreciationReportService } from '../depreciation-report/depreciation-report.service';
import { PnLReportJournalPage } from '../pnl-report-journal/pnl-report-journal.page';
import { PnLReportJournalPageModule } from '../pnl-report-journal/pnl-report-journal.module';
import { PnLReportJournalService } from '../pnl-report-journal/pnl-report-journal.service';
import { DocumentEstimateService } from '../reports/document-estimate.component';
import { VatReportJournalPage } from '../vat-report-journal/vat-report-journal.page';
import { VatReportJournalPageModule } from '../vat-report-journal/vat-report-journal.module';
import { VatReportJournalService } from '../vat-report-journal/vat-report-journal.service';
import { AdvanceIncomeTaxReportPage } from '../advance-income-tax-report/advance-income-tax-report.page';
import { AdvanceIncomeTaxReportPageModule } from '../advance-income-tax-report/advance-income-tax-report.module';
import { AdvanceIncomeTaxReportService } from '../advance-income-tax-report/advance-income-tax-report.service';
import { UniformFilePage } from '../uniform-file/uniform-file.page';
import { UnifromFilePageModule } from '../uniform-file/uniform-file.module';

import { AnnualReportPage } from '../annual-report/annual-report.page';
import { AnnualReportPageModule } from '../annual-report/annual-report.module';

import { TransactionsService } from '../transactions/transactions.page.service';
import { GenericService } from '../../services/generic.service';
import { AuthService } from '../../services/auth.service';
import { FilesService } from '../../services/files.service';
import { ExpenseDataService } from '../../services/expense-data.service';
import { DriveDocsService } from '../../services/drive-docs.service';
import { ReportReviewService } from '../../services/report-review.service';
import { AnnualReportService } from '../../services/annual-report.service';
import { ShaamService } from '../../services/shaam.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { BusinessStatus } from '../../shared/enums';

import { ReportReviewPage } from '../report-review/report-review.page';
import { ReportReviewPageModule } from '../report-review/report-review.module';

import { ReportsPage } from './reports.page';
import { ReportsPageModule } from './reports.module';
import { AccessHandlerService } from '../../services/access-handler.service';

const cases = [
  ['reports', ReportsPage, ReportsPageModule],
  ['report-review', ReportReviewPage, ReportReviewPageModule],
  ['ledger-report', LedgerReportPage, LedgerReportPageModule],
  ['depreciation-report', DepreciationReportPage, DepreciationReportPageModule],
  ['pnl-report-journal', PnLReportJournalPage, PnLReportJournalPageModule],
  ['vat-report-journal', VatReportJournalPage, VatReportJournalPageModule],
  ['advance-income-tax-report', AdvanceIncomeTaxReportPage, AdvanceIncomeTaxReportPageModule],
  ['uniform-file', UniformFilePage, UnifromFilePageModule],
  ['annual-report', AnnualReportPage, AnnualReportPageModule],
] as const;

for (const mobile of [true, false]) {
  describe((mobile ? 'mobile' : 'desktop') + ' report journeys', () => registerCases(mobile));
}

function registerCases(mobile: boolean) {
  // Karma renders the app in a same-origin iframe. Resize it to exercise real media queries.
  const frame = window.frameElement as HTMLElement;
  const oldStyle = frame?.style.cssText;
  const hydrated = document.documentElement.classList.contains('hydrated');
  beforeAll(() => document.documentElement.classList.add('hydrated'));
  afterAll(() => {
    if (frame) frame.style.cssText = oldStyle;
    if (!hydrated) document.documentElement.classList.remove('hydrated');
  });

  for (const [name, component, module] of cases) {
    for (const count of [1, 2]) {
      it(name + ' businesses=' + count, async () => {
        const businesses = Array.from({ length: count }, (_, i) => ({
          businessNumber: 'demo' + i,
          businessName: i ? 'עסק שני עם שם ארוך במיוחד לבדיקת תצוגה' : 'עסק לדוגמה',
          businessType: 'LICENSED',
          vatReportingType: i ? 'DUAL_MONTH_REPORT' : 'MONTHLY_REPORT',
        }));
        const bn = businesses[count - 1].businessNumber;
        const user = {
          firebaseId: 'test' + count,
          businessNumber: bn,
          businessStatus: count === 1 ? BusinessStatus.SINGLE_BUSINESS : BusinessStatus.MULTI_BUSINESS,
        };
        const gs = {
          businesses: signal(businesses),
          vatReportEligibleBusinesses: signal(name === 'reports' && count === 1 ? [] : businesses),
          vatReportBusinessSelectItems: signal(
            businesses.map((b) => ({ name: b.businessName, value: b.businessNumber })),
          ),
          businessSelectItems: signal(
            businesses.map((b) => ({ name: b.businessName, value: b.businessNumber })),
          ),
          isMobile: signal(mobile),
          loadBusinessesFromServer: async () => businesses,
          getDefaultPeriodConfig: GenericService.prototype.getDefaultPeriodConfig,
          getDefaultMonthValue: () => '1',
          getEffectiveBusinessNumber: (_: unknown, value: string) => value || bn,
          getPeriodDatesFromForm: () => ({ startDate: '2026-01-01', endDate: '2026-12-31' }),
          getLoader: () => of(null),
          dismissLoader: () => {},
          addComma: String,
          convertStringToNumber: Number,
        };
        let rows: any[] = [];
        let pending = false;
        const report = () => ({
          businessName: 'עסק',
          businessNumber: bn,
          businessOwnerName: 'בדיקה',
          income: 5500,
          netProfitBeforeTax: 500,
          expenses: rows,
          vatableTurnover: 500,
          vatRate: 18,
        });
        const annual = {
          id: 1,
          clientFirebaseId: count === 1 ? user.firebaseId : 'demo-client',
          taxYear: 2026,
          status: 'WAITING_FOR_DOCS',
          files: [],
          answers: {},
          requiredCategories: [],
        };
        const api = {
          getUserDataFromLocalStorage: () => user,
          getActiveBusinessNumber: () => bn,
          getRealUserDataFromLocalStorage: () => ({ role: count === 2 ? 'ACCOUNTANT' : 'CLIENT' }),
          isViewingDemoUser: () => false,
          approveDocCash: jasmine.createSpy().and.returnValue(of({ expenseId: 1 })),
          uploadFile: (_id: number, _bn: string, file: File, category: string) =>
            of({ id: 1, category, fileName: file.name, filePath: 'demo' }),
          getFirebaseUrlFile: async () => ({ blob: new Blob() }),
          downloadFile: jasmine.createSpy(),
          previewFile: () => of(null),
          deleteFileFromFirebase: () => of(null),
          removeFile: () => of(null),
          setActiveBusinessNumber: () => {},
          generateVatReportPDF: () => of(new Blob()),
          generatePnLReportPDF: () => of(new Blob()),
          generateDepreciationReportPdf: () => of(new Blob()),
          downloadFirebaseFile: jasmine.createSpy(),
          deleteFileCompletely: () => of(true),
          getLedgerAccounts: () => of([]),
          getLedgerEntryAccounts: () => of([]),
          getExpenseCatalog: () => of([]),
          getVatReportingPeriods: () => of([]),
          getLedgerReportData: () =>
            of({
              accounts: rows.length
                ? [
                    {
                      accountName: 'חשבון',
                      accountCode: '100',
                      openingBalance: 0,
                      closingBalance: 50,
                      totalDebit: 50,
                      totalCredit: 0,
                      lines: rows,
                    },
                  ]
                : [],
            }),
          getJournalEntryDetail: () => of({ entryNumber: 1, lines: rows, totalDebit: 50, totalCredit: 50 }),
          getDepreciationReport: () =>
            of({ year: 2026, rows, totalDepreciation: 100, canManageExpenses: count === 2 }),
          getAdvanceIncomeTaxReportData: () =>
            of({ businessType: count === 1 ? 'EXEMPT' : 'LICENSED', totalToPay: 500 }),
          getVatReportData: () => of(report()),
          getPnLReportData: () => of(report()),
          previewCheck: () =>
            of({
              inboxDocumentsPending: 0,
              documentsProcessing: false,
              hasPendingDocs: pending,
              hasUnconfirmedExpenses: pending,
              canManageExpenses: true,
            }),
          getReportSubmissionStatus: () => of({ isSubmitted: false }),
          markReportAsSubmitted: jasmine.createSpy().and.returnValue(of({ count: 2 })),
          getConnectionStatus: () => of({ connected: count === 2 }),
          createUniformFile: () =>
            of({ document_summary: rows, list_summary: rows, filePath: 'demo', file: '' }),
          initiateOAuthFlow: jasmine.createSpy(),
          createUniformFileSubmission: jasmine.createSpy().and.returnValue(of({ state: 'PENDING', id: 1 })),
          pollUniformFileSubmission: jasmine.createSpy().and.returnValue(of({ state: 'SUCCESS' })),
          createManualJournalEntries: jasmine.createSpy().and.returnValue(of({ ok: true })),
          getOrCreate: () => of(annual),
          saveAnswers: (_: number, answers: unknown) => of({ ...annual, answers }),
          finish: () =>
            of({
              ...annual,
              files: [
                {
                  id: 1,
                  fileName: 'long-annual-file-name-123456789012345678901234567890.pdf',
                  category: 'FORM_106',
                },
              ],
              status: 'READY_TO_PREPARE',
            }),
          setReported: (_: number, reported: boolean) =>
            of({ ...annual, status: reported ? 'REPORTED' : 'READY_TO_PREPARE' }),
        };
        TestBed.configureTestingModule({
          imports: [module, NoopAnimationsModule],
          providers: [
            provideRouter([]),
            { provide: DocumentEstimateService, useValue: { read: () => of({ mode: 'official' }) } },
            provideHttpClient(),
            provideHttpClientTesting(),
            providePrimeNG({ theme: { preset: Aura } }),
            MessageService,
            ConfirmationService,
            { provide: GenericService, useValue: gs },
            { provide: AccessHandlerService, useValue: { handleRouteAccess: () => ({ allowed: true }) } },
            ...[
              LedgerReportService,
              DepreciationReportService,
              AdvanceIncomeTaxReportService,
              VatReportJournalService,
              PnLReportJournalService,
              AuthService,
              FilesService,
              ExpenseDataService,
              DriveDocsService,
              ReportReviewService,
              TransactionsService,
              ShaamService,
              AnnualReportService,
              ClientPanelService,
            ].map((provide) => ({ provide, useValue: api })),
          ],
        });
        const router = TestBed.inject(Router);
        const navigate = spyOn(router, 'navigateByUrl').and.resolveTo(true);
        if (name === 'report-review') spyOn(ReportReviewPage.prototype, 'ngOnInit').and.stub();
        const f = TestBed.createComponent<any>(component as any);
        const p = f.componentInstance;
        const root: HTMLElement = f.nativeElement;
        // The isolated fixture replaces the routed area and must not follow the Karma reporter.
        root.style.cssText = 'position:fixed;inset:0;direction:rtl;height:100%;min-height:0;width:100%';
        const refresh = async () => {
          f.detectChanges();
          await f.whenStable();
          f.detectChanges();
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        };
        const resize = async (requestedWidth: number) => {
          const width = mobile ? requestedWidth : 1366;
          frame.style.cssText =
            'width:' + width + 'px!important;height:' + (mobile ? 640 : 768) + 'px!important;display:block!important';
          await refresh();
          expect(innerWidth).toBe(width);
        };
        const buttons = () => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetHeight);
        const click = async (text: string, scope: Element = document.body) => {
          const b = buttons().find(
            (b) => scope.contains(b) && (b.textContent?.trim() === text || b.title === text || b.getAttribute('aria-label') === text),
          );
          if (!b || b.disabled)
            throw Error(
              'Missing or disabled ' +
                text +
                ' ' +
                buttons()
                  .map((b) => b.title || b.textContent?.trim())
                  .join('|'),
            );
          b.click();
          await refresh();
        };
        const check = (phase: string) => {
          expect(root.getBoundingClientRect().top).toBe(0);
          const overflow = root.scrollWidth - root.clientWidth;
          const dialogs = Array.from(
            document.querySelectorAll<HTMLElement>('[role=dialog],[role=alertdialog]'),
          ).filter((e) => e.offsetHeight);
          console.log(
            mobile ? 'MOBILE' : 'DESKTOP',
            name,
            count,
            innerWidth,
            phase,
            overflow,
            root.clientHeight,
            root.scrollHeight,
            dialogs.map((d) => d.offsetWidth),
          );
          expect(overflow)
            .withContext(name + ' ' + phase + ' horizontal overflow')
            .toBeLessThanOrEqual(1);
          for (const d of dialogs) expect(d.offsetWidth).withContext(phase).toBeLessThanOrEqual(innerWidth);
          root.scrollTop = root.scrollHeight;
          expect(root.scrollHeight - root.clientHeight - root.scrollTop).toBeLessThanOrEqual(1);
          root.scrollTop = 0;
        };
        await resize(360);
        check('initial');
        const menu = async (action: string) => {
          if (!mobile && name === 'vat-report-journal') {
            const row = root.querySelector<HTMLElement>('tr.table-row')!;
            row.scrollIntoView({ block: 'center' });
            row.dispatchEvent(new MouseEvent('mouseenter'));
            await refresh();
            await click(action, root.querySelector<HTMLElement>('.floating-buttons')!);
            return;
          }
          const trigger = root.querySelector<HTMLElement>('.actions-trigger')!;
          trigger.scrollIntoView({ block: 'center' });
          await refresh();
          trigger.click();
          await refresh();
          const dropdown = root.querySelector<HTMLElement>('.actions-dropdown')!;
          const rect = dropdown.getBoundingClientRect();
          expect(rect.left).toBeGreaterThanOrEqual(-1);
          expect(rect.right).toBeLessThanOrEqual(innerWidth + 1);
          await click(action, dropdown);
        };
        if (name === 'reports') {
          await resize(320);
          const cards = Array.from(root.querySelectorAll<HTMLElement>('.main-container'));
          expect(cards.length).toBe(count === 1 ? 5 : 6);
          for (const [i, card] of cards.entries()) {
            card.scrollIntoView({ block: 'center', behavior: 'instant' });
            await refresh();
            console.log(
              'CARD',
              i,
              root.getBoundingClientRect().top,
              card.getBoundingClientRect().top,
              card.getBoundingClientRect().bottom,
            );
            expect(card.getBoundingClientRect().top).toBeGreaterThanOrEqual(-1);
            expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight + 1);
            card.click();
            await refresh();
            expect(String(navigate.calls.mostRecent().args[0])).toBe(p.itemsNavigate()[i].link);
          }
          TestBed.inject(HttpTestingController).verify();
          return;
        }
        if (name === 'report-review') {
          p.businessNumber.set(bn);
          p.mode.set('with_banking');
          p.canManageExpenses.set(true);
          p.rows.set(
            Array.from({ length: 20 }, (_, i) => ({
              rowKey: 'doc:' + i,
              type: 'doc_only',
              documentId: i + 1,
              supplier: 'עסק בדיקה',
              amount: 354,
              sourceAmountMissing: false,
              taxPercent: 100,
              vatPercent: 0,
              category: 'עסק',
              subCategory: 'הוצאות משרד',
              mappingStatus: 'READY',
              extractionStatus: 'complete',
              date: '2026-01-19',
              documentType: 'tax_invoice_receipt',
              currency: 'ILS',
              selected: false,
            })),
          );
          await refresh();
          check('cards');
          if (count === 2) {
            await click('תצוגה רגילה');
            await click('תצוגה מקצועית');
            check('professional');
            await click('תצוגה רגילה');
          } else expect(root.querySelector('.view-toggle')).toBeNull();
          if (mobile) root.querySelector<HTMLElement>('.mrc__expand-btn')!.click();
          await resize(320);
          check('expanded');
          const footer = root.querySelector<HTMLElement>('.footer-actions')!;
          footer.scrollIntoView({ block: 'end', behavior: 'instant' });
          await refresh();
          expect(footer.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight + 1);
          expect(footer.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
          for (const label of ['ערוך הוצאה', 'סיווג', 'דחה']) {
            await menu(label);
            check(label);
            await click('ביטול');
          }
          p.canManageExpenses.set(false);
          await refresh();
          expect(p.approvableCount()).toBe(0);
          p.canManageExpenses.set(true);
          await refresh();
          const all = root.querySelector<HTMLInputElement>('#selectAllCheckbox')!;
          all.click();
          await refresh();
          expect(p.selectedCount()).toBe(20);
          all.click();
          await refresh();
          expect(p.selectedCount()).toBe(0);
          root.querySelector<HTMLInputElement>('input[aria-label="בחר שורה לאישור"]')!.click();
          await refresh();
          await click('אישור הוצאות נבחרות');
          expect(api.approveDocCash).toHaveBeenCalledTimes(1);
          await click('דלג');
        } else if (name !== 'annual-report') {
          if (name === 'uniform-file') spyOn(p, 'downloadBase64Zip');
          if (name === 'vat-report-journal') {
            const control = p.form.get('businessNumber');
            expect(!!control).toBe(count === 2);
            if (count === 2) {
              expect(control.value).toBe(businesses[0].businessNumber);
              control.setValue(bn);
              await refresh();
              expect(control.value).toBe(bn);
            }
          }
          const apply = async () => {
            p.form.patchValue({
              businessNumber: bn,
              startDate: new Date(2026, 0, 1),
              endDate: new Date(2026, 11, 31),
            });
            await refresh();
            await click('הצג');
            expect(p.businessNumber()).toBe(bn);
          };
          await apply();
          check('empty');
          if (name === 'ledger-report') expect(p.ledgerReport.accounts.length).toBe(0);
          if (name === 'depreciation-report') expect(p.report().rows.length).toBe(0);
          if (name === 'vat-report-journal') expect(p.rows.length).toBe(0);
          if (name === 'pnl-report-journal') expect(p.pnlReport.expenses.length).toBe(0);
          rows = Array.from({ length: 24 }, (_, i) => ({
            id: i + 1,
            journalEntryId: i + 1,
            entryNumber: i + 1,
            expenseId: i + 1,
            amount: 50,
            total: 50,
            file: i === 0 ? 'test.pdf' : '',
            sectionName: 'סעיף הוצאה לדוגמה ' + i,
            totalVatPayable: 18,
            supplierName: 'ספק לדוגמה',
            date: '2026-01-15',
            debit: 50,
            credit: 0,
            amountForTax: 50,
            periodBalance: 50,
            vatAmount: 0,
            currency: 'ILS',
            description: 'תיאור שורה לדוגמה',
            docDescription: 'מסמך',
            listDescription: 'רשומה',
            totalDocs: 2,
            totalSum: 50,
            listTotal: 3,
          }));
          await apply();
          check('filled');
          await resize(320);
          check('small');
          await resize(390);
          check('large');
          const invoke = async (label: string, method: string) => {
            const handler = spyOn(p, method);
            await click(label);
            expect(handler).toHaveBeenCalled();
          };
          if (name === 'ledger-report') {
            expect(root.querySelectorAll('.clickable-row').length).toBe(24);
            await invoke('יצא ל-PDF', 'exportToPdf');
            const workbook = spyOn(p, 'downloadWorkbook');
            await click('יצא ל-Excel');
            expect(workbook).toHaveBeenCalled();
            root.querySelector<HTMLElement>('.clickable-row')!.click();
            await refresh();
            check('entry detail');
            await resize(320);
            check('small detail');
            await click('סגור');
            await click('הזן פקודת יומן');
            check('plus');
            await click('+ הוסף פקודה');
            await click('הסר פקודה');
            await click('ביטול');
            for (const entryKind of ['income', 'income_exempt', 'expense']) {
              await click('הזן פקודת יומן');
              p.entryCards[0].patchValue({
                entryKind,
                amount: 50,
                accountCode: '5000',
                vatReportingPeriod: '1/2026',
              });
              await refresh();
              check(entryKind);
              await click('אישור');
              expect(p.showJournalEntryModal).toBeFalse();
            }
            expect(api.createManualJournalEntries).toHaveBeenCalledTimes(3);
            api.createManualJournalEntries.and.returnValue(throwError(() => new Error('test failure')));
            await click('הזן פקודת יומן');
            p.entryCards[0].patchValue({ entryKind: 'income_exempt', amount: 12 });
            await refresh();
            await click('אישור');
            expect(p.showJournalEntryModal).toBeTrue();
            expect(p.isSavingJournalEntry()).toBeFalse();
            await click('ביטול');
          }
          if (name === 'depreciation-report') {
            expect(root.querySelectorAll('.depreciation-table tbody tr').length).toBe(25);
            await invoke('ייצוא לאקסל', 'exportToExcel');
            await click('שמור כ-PDF');
            expect(api.downloadFile).toHaveBeenCalled();
            if (count === 2) await invoke('עריכת נכס', 'editAsset');
            else expect(root.querySelector('.edit-asset-button')).toBeNull();
          }
          if (name === 'advance-income-tax-report') {
            expect(root.querySelectorAll('.output-report').length).toBe(count === 1 ? 5 : 8);
          }
          if (name === 'uniform-file') {
            expect(p.uniformFileListSummary.length).toBe(24);
            expect(p.downloadBase64Zip).toHaveBeenCalledTimes(2);
            const toggles = root.querySelectorAll<HTMLElement>('button[aria-label="כווץ טבלה"]');
            expect(toggles.length).toBe(mobile ? 2 : 0);
            if (!mobile) expect(root.querySelectorAll('app-generic-table table').length).toBe(2);
            for (const toggle of Array.from(toggles)) {
              toggle.click();
              await refresh();
              expect(toggle.getAttribute('aria-expanded')).toBe('false');
              toggle.click();
              await refresh();
              expect(toggle.getAttribute('aria-expanded')).toBe('true');
            }
            if (count === 1) {
              await click('חיבור Daily Token');
              expect(api.initiateOAuthFlow).toHaveBeenCalled();
              p.clearOauthSelection();
            } else {
              await click('שליחת INI ו-BKM');
              await click('בדיקת סטטוס');
              expect(api.pollUniformFileSubmission).toHaveBeenCalled();
            }
          }
          if (name === 'pnl-report-journal' || name === 'vat-report-journal') {
            if (name === 'pnl-report-journal') {
              expect(p.pnlReport.expenses.length).toBe(24);
              await click('ייצא כ-PDF');
              expect(api.downloadFile).toHaveBeenCalled();
              root.querySelector<HTMLInputElement>('#osekZairCheckbox')!.click();
              await refresh();
              expect(p.osekZair()).toBeTrue();
            } else {
              expect(p.rows.length).toBe(24);
              await menu('צפה בקובץ');
              await menu('הורד קובץ');
              expect(api.downloadFirebaseFile).toHaveBeenCalled();
              await menu('מחק קובץ');
              check('delete attachment');
              await click('לא');
              await click('שמור כ-PDF');
              expect(api.downloadFile).toHaveBeenCalled();
              const pay = spyOn(window, 'open');
              await click('לתשלום באתר מעמ');
              expect(pay).toHaveBeenCalled();
            }
            await resize(320);
            await click('סמן כדווח');
            check('mark');
            await click('ביטול');
            expect(api.markReportAsSubmitted).not.toHaveBeenCalled();
            await click('סמן כדווח');
            await click('סמן כדווח', document.querySelector('.p-dialog-footer')!);
            expect(api.markReportAsSubmitted).toHaveBeenCalled();
            pending = true;
            await apply();
            check('pending');
            await click('לא כרגע');
            await apply();
            await click('כן');
            expect(String(navigate.calls.mostRecent().args[0])).toContain('/report-review');
          }
        } else {
          const answer = async (value: string) => {
            for (const b of buttons().filter(
              (b) => b.classList.contains('answer-btn') && b.textContent?.trim() === value,
            ))
              b.click();
            await refresh();
          };
          await answer('כן');
          check('children');
          await answer('לא');
          for (const input of Array.from(root.querySelectorAll<HTMLInputElement>('.numeric-answer'))) {
            input.value = '2';
            input.dispatchEvent(new Event('input'));
          }
          await refresh();
          await click('המשך לשלב המסמכים');
          await resize(320);
          check('docs');
          await click('חזור לשאלון');
          await click('המשך לשלב המסמכים');
          p.report.set({ ...p.report(), requiredCategories: [{ category: 'FORM_106', minCount: 1 }] });
          await refresh();
          const upload = async () => {
            const dt = new DataTransfer();
            dt.items.add(
              new File(['demo'], 'long-report-file-name-012345678901234567890123456789.pdf', {
                type: 'application/pdf',
              }),
            );
            const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
            input.files = dt.files;
            input.dispatchEvent(new Event('change'));
            await refresh();
          };
          await upload();
          check('long filename');
          await click('תצוגה מקדימה');
          await click('הורד');
          expect(api.downloadFile).toHaveBeenCalled();
          await click('הסר');
          check('remove file');
          await click('ביטול');
          await click('הסר');
          await click('הסר', document.querySelector('.p-dialog-footer')!);
          expect(p.report().files.length).toBe(0);
          await upload();
          await click('סיום ושליחה להכנה');
          check('annual ready');
          if (count === 2) {
            await click('סמן כדווח');
            await click('בטל סימון דווח');
          }
        }
        await click('חזרה לדוחות');
        expect(String(navigate.calls.mostRecent().args[0])).toBe('/reports');
        TestBed.inject(HttpTestingController).verify();
      });
    }
  }
}
