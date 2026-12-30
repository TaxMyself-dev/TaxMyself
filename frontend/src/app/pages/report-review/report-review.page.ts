import { vatBreakdownError } from '../../services/expense-vat-breakdown';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import {
  Component,
  computed,
  ElementRef,
  inject,
  OnInit,
  signal,
  TemplateRef,
  ViewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { EMPTY, catchError, finalize, forkJoin, of } from 'rxjs';

import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { GenericService } from 'src/app/services/generic.service';
import { AuthService } from 'src/app/services/auth.service';
import { ExpenseDataService } from 'src/app/services/expense-data.service';
import { isExemptBusinessType, VATReportingType } from 'src/app/shared/enums';
import { IColumnDataTable, IGetSupplier, IMobileCardConfig, IRowDataTable } from 'src/app/shared/interface';
import {
  CatalogRow,
  ReportPreviewResponse,
  ReportReviewService,
  ReviewMappingStatus,
  ReviewOverrides,
  ReviewRow,
  UploadDocToTxResponse,
} from 'src/app/services/report-review.service';
import { ExpenseEditFieldValues } from 'src/app/components/report-review-edit-dialog/report-review-edit-dialog.component';
import { SupplierDraft } from 'src/app/components/supplier-management-dialog/supplier-management-dialog.component';
import { reportFilterQueryFromParamMap } from 'src/app/shared/report-filter-navigation';
import { reviewRecognizedTotals } from './report-review-recognized-totals';
import {
  canUseProfessionalReviewView,
  resolveReviewViewMode,
  ReviewViewMode,
} from './report-review-view-mode';

/** A card (booking account) entry for the professional-view classification
 *  dropdown and the mapping-completion picker — derived by grouping the
 *  merged catalog's mapped rows by accountId. Picking a card resolves to
 *  `subCategoryId` (its representative sub_category) since an expense is
 *  always classified through a sub_category (D1 thin-pointer model). */
interface CardOption {
  accountId: number;
  accountCode: string;
  accountName: string;
  sectionName: string;
  vatPercent: number;
  taxPercent: number;
  reductionPercent: number;
  isEquipment: boolean;
  /** Representative catalog row: same-named sub_category when one exists,
   *  otherwise the card's first sub_category alphabetically. */
  subCategoryId: number;
  categoryName: string;
  subCategoryName: string;
}

/**
 * Flat row shape consumed by GenericTableComponent. Built from the
 * discriminated-union ReviewRow returned by the preview endpoint; carries
 * BOTH source-side identities (documentId / slimTransactionId — one or
 * both populated) plus the editable classification fields. Edits made
 * in-cell ride along in the approve call's `overrides`.
 */
interface EditableReviewRow {
  /** A manually linked row still displays the bank amount; accounting/edit uses the document. */
  documentAmounts?: Pick<EditableReviewRow, 'amount' | 'currency' | 'ilsAmount' | 'fxRateToIls' | 'documentVatAmount' | 'vatTaxableBase' | 'vatExemptAmount'>;
  documentVatAmount?: number | null;
  vatTaxableBase?: number | null;
  vatExemptAmount?: number | null;
  /** Stable key for trackBy; not a DB id (multi-invoice files share
   *  documentId, so we compose). */
  rowKey: string;
  type: 'matched' | 'doc_only' | 'tx_only';

  /** Which side's display fields (supplier/date/amount/sumLabel/currency/
   *  ilsAmount + the "סוג" column via sourceTypeLabel) this row shows in
   *  its own cells — 'doc' by default. Manually-linked matched rows
   *  (confirmLink / the upload-new-doc flow) set this to 'tx' so the row
   *  keeps looking like the tx_only row it was before linking, with the
   *  document surfacing only in the nested detail child.
   *
   *  Independent of D9 classification (category/subCategory/subCategoryId/
   *  vatPercent/taxPercent/isEquipment), which is tx-wins for EVERY matched
   *  row now (natural matches included — see classifyReviewRow on the
   *  backend), via `buildMatchedRow`'s classificationBase — not this flag.
   *  reductionPercent is a third, separate case: always derived purely from
   *  the catalog by whichever subCategoryId won (never a doc-vs-tx choice —
   *  ExtractedDocument has no reductionPercent column to compete with).
   *  Concretely: a natural matched row shows doc-primary supplier/date/
   *  amount (displaySource:'doc') but tx-primary category/vatPercent — the
   *  two axes can and do diverge; that's intentional, not a bug. */
  displaySource: 'doc' | 'tx';

  /** Bulk-approve marker — defaults to true on load; the user can uncheck
   *  to exclude this row from the footer "אשר נבחרות" action. */
  selected: boolean;

  // Source ids — one or both populated, never neither.
  documentId: number | null;
  slimTransactionId: number | null;

  // Doc-side display (matched + doc_only). Empty strings for tx_only rows
  // so the GenericTableComponent renders an empty cell instead of "null".
  driveFileId: string;
  driveFileName: string;
  invoiceNumber: string;
  /** Israeli tax allocation number (מספר הקצאה). Empty when the doc
   *  doesn't carry one (most receipts + invoices below the threshold). */
  allocationNumber: string;
  /** Hebrew display label for the document type ("חשבונית", "טופס 106",
   *  etc.). Empty for tx_only. Derived once in toEditableRow so the
   *  template doesn't have to re-map every change-detection cycle. */
  documentTypeLabel: string;
  routingNote?: string | null;
  /** Raw documentType enum value from the backend ("invoice", "receipt",
   *  "invoice_receipt_pair", ...). Used by the template to decide whether
   *  to show the "פצל" (unpair) action — only invoice_receipt_pair rows
   *  expose it. Null for tx_only and for legacy rows without an OCR'd type. */
  documentType: string | null;
  /** D8 routing kind: EXPENSE_INVOICE | ANNUAL_DOCUMENT | UNIDENTIFIED.
   *  ANNUAL rows get the "מסמך שנתי — ממתין לתיוק" badge + "תייק" action
   *  (never approve); UNIDENTIFIED rows get the triage actions. Null for
   *  tx_only rows and legacy docs — treated as EXPENSE_INVOICE.
   *  A row can only ever be ANNUAL here pre-filing (fileDocumentAsAnnual
   *  flips status to NOT_AN_EXPENSE, which drops it from the
   *  PENDING_REVIEW query this table is sourced from) — the badge must not
   *  claim the doc is already saved before תייק is actually clicked. */
  documentKind: string | null;
  extractionStatus?: 'complete' | 'issue';
  hasPhysicalDocument: boolean;
  physicalDocumentSaving?: boolean;
  sourceAmountMissing?: boolean;
  transactionIlsConversionMissing?: boolean;

  // Display fields used by the read-only columns.
  supplier: string;
  supplierId: string;
  date: string;      // YYYY-MM-DD
  amount: number;    // raw positive number, used by internal logic (link picker etc.)

  // Currency display fields — wired to the SUM_WITH_FX cellRenderer:
  //   • sumLabel: formatted display string (e.g. "20 ש״ח" or "$50.00")
  //   • currency: ISO code; the renderer's foreign-currency branch only
  //     fires when currency !== 'ILS'
  //   • ilsAmount: pre-converted absolute ILS value for non-ILS rows;
  //     shown in parens under the foreign amount. null for ILS rows.
  sumLabel: string;
  currency: string;
  ilsAmount: number | null;
  fxRateToIls: number | null;

  // Editable classification — initially populated from the preview's
  // server-side classification block (canonical merged-catalog names), with
  // the raw doc/slim names as the UNCLASSIFIED fallback. User can change
  // inline before approve; every change re-resolves against the local
  // catalog (D9 live-resolution preview).
  category: string;
  subCategory: string;
  /** Effective merged-catalog sub_category id — sent in overrides so the
   *  backend resolves by id, not by name pair. Null when UNCLASSIFIED. */
  subCategoryId: number | null;
  vatPercent: number;
  taxPercent: number;
  isEquipment: boolean;

  // ---- D9 resolution preview (recomputed on every classification change,
  //      frozen server-side into snapshots at approval) ----
  mappingStatus: ReviewMappingStatus;
  /** D7 description — the professional view's single classification column. */
  description: string;
  /** Effective sub_category is accountant-owned / accountant-approved —
   *  drives the "מופה ע״י רו״ח" badge + override icon. */
  mappedByAccountant: boolean;
  sectionName: string;
  accountId: number | null;
  accountCode: string;
  accountName: string;
  /** Card display label for the professional account column: "name (code)". */
  accountLabel: string;
  reductionPercent: number;

  // Editable period label ("M/YYYY" or "M1-M2/YYYY"). overridden=true when
  // the user picks a non-derived value — only then do we send it as an
  // override (otherwise backend recomputes from date + business cadence).
  reportPeriod: string;
  reportPeriodOverridden: boolean;

  // Status-column labels (read-only display). Computed once in
  // toEditableRow so the cellTemplate doesn't have to re-derive them.
  /** "ספק מוכר" | "ספק חדש" — null for tx_only rows (no supplier concept). */
  supplierStatusLabel: string | null;

  // Per-row UI state
  saveStatus: null | 'pending' | 'failed';
  saveError: string | null;
  /** Set when the backend rejected this row with DUPLICATE_WARNING — a soft
   *  duplicate (same supplier/sum/date, different/missing doc number). The
   *  row stays visible with an inline "save anyway / skip" prompt instead of
   *  a plain failure. Cleared once resolved. */
  duplicateWarning?: boolean;
  /** Set to true when the user clicks "save anyway" on a duplicateWarning
   *  row; threaded into overrides.acknowledgeDuplicate so the retried
   *  approve bypasses the soft block. */
  acknowledgeDuplicate?: boolean;

  /** True for the synthesized nested-detail row shown under an expanded
   *  matched row (see `displayRows`/`buildDetailRow`) — display-only, never
   *  a real approval unit. Not part of `rows()`, only of the render-time
   *  `displayRows` projection fed to the table. */
  isDetailRow?: boolean;
}

@Component({
  selector: 'app-report-review',
  templateUrl: './report-review.page.html',
  styleUrls: ['./report-review.page.scss', './report-review-dialogs.scss'],
  standalone: false,
})
export class ReportReviewPage implements OnInit {
  // ---- Route-derived state ----------------------------------------------
  businessNumber = signal<string>('');
  startDate = signal<string>('');
  endDate = signal<string>('');
  /** Archive entry point: render exactly one pending document and skip the
   * backend inbox/matching sweep. Null keeps the normal report pre-flight. */
  focusDocumentId = signal<number | null>(null);
  /** Route to navigate back to once the review is done — 'vat-report' or
   *  'pnl-report', carried in as a query param by the page that sent the
   *  user here. Defaults to 'vat-report' if missing. */
  private returnRoute = signal<string>('vat-report');

  // ---- Deps ------------------------------------------------------------
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private reviewService = inject(ReportReviewService);
  private authService = inject(AuthService);
  private expenseDataService = inject(ExpenseDataService);
  private messageService = inject(MessageService);
  private genericService = inject(GenericService);

  @ViewChild('uploadInput') uploadInputRef?: ElementRef<HTMLInputElement>;
  /** Row a tx_only "upload" hover action was triggered on — read by
   *  onHiddenUploadChange once the (shared, page-level) file input fires. */
  private pendingUploadRow: EditableReviewRow | null = null;

  readonly ButtonColor = ButtonColor;
  readonly ButtonSize = ButtonSize;

  // ---- State -----------------------------------------------------------
  isLoading = signal<boolean>(false);
  isActioning = signal<boolean>(false);
  mode = signal<'documents_only' | 'with_banking' | null>(null);
  canManageExpenses = signal<boolean>(false);
  private vatRatesByYear = signal<Readonly<Record<number, number>>>({});
  rows = signal<EditableReviewRow[]>([]);
  /** Counts from the preview, kept in sync as rows leave. */
  counts = signal<{ matched: number; docOnly: number; txOnly: number }>({
    matched: 0, docOnly: 0, txOnly: 0,
  });

  /** rowKeys of matched rows whose nested document-detail panel is open
   *  (the small chevron next to the checkbox). Purely a render concern —
   *  never touches `rows()` itself, see `displayRows`. */
  expandedRowKeys = signal<Set<string>>(new Set());

  isRowExpanded(row: EditableReviewRow): boolean {
    return this.expandedRowKeys().has(row.rowKey);
  }

  toggleRowExpanded(row: EditableReviewRow): void {
    this.expandedRowKeys.update(set => {
      const next = new Set(set);
      if (next.has(row.rowKey)) next.delete(row.rowKey);
      else next.add(row.rowKey);
      return next;
    });
  }

  /** What actually feeds `[dataTable]` — `rows()` with a synthesized
   *  detail row spliced in right after every expanded matched row. Kept
   *  separate from `rows()` so selection/counts/canApprove/approve-queue
   *  logic never has to know about or filter out detail rows. */
  readonly mobileCardConfig: IMobileCardConfig = {
    primaryFields: ['supplier'],
    highlightedField: 'sumLabel',
    dateField: 'date',
    headerFields: ['selected', 'rowActions'],
    summaryFields: ['category', 'documentStatus', 'accountLabel', 'documentTypeLabel'],
    useCellTemplates: true,
  };

  displayRows = computed<EditableReviewRow[]>(() => {
    const expanded = this.expandedRowKeys();
    const out: EditableReviewRow[] = [];
    for (const row of this.rows()) {
      out.push(row);
      if (row.type === 'matched' && expanded.has(row.rowKey)) {
        out.push(this.buildDetailRow(row));
      }
    }
    return out;
  });

  /** Nested-detail row for an expanded matched row — carries the parent's
   *  doc identity/display fields (driveFileName/documentTypeLabel/
   *  driveFileId) verbatim; every other column is irrelevant here (blanked
   *  via CSS on the row, not the data — see tr.row-detail in the .scss)
   *  since only the supplier-column cellTemplate actually renders content
   *  for a detail row, as a compact file-name + doc-type summary. */
  private buildDetailRow(parent: EditableReviewRow): EditableReviewRow {
    return {
      ...parent,
      rowKey: `detail:${parent.rowKey}`,
      isDetailRow: true,
      selected: false,
    };
  }

  /** Shared builder for a synthesized 'matched' row from a doc-side/tx-side
   *  pair — used by both confirmLink (linking to an existing doc_only row)
   *  and the upload-new-doc flow. `classificationBase` supplies every field
   *  not explicitly overridden: both callers now pass the tx_only row —
   *  D9 classification is tx-wins for every matched row (see
   *  classifyReviewRow on the backend), and the tx side already carries its
   *  own tx-sourced classification from when it was a tx_only row in the
   *  same preview, so there's nothing to recompute here either way. */
  private buildMatchedRow(
    classificationBase: EditableReviewRow,
    overrides: Partial<EditableReviewRow>,
  ): EditableReviewRow {
    return { ...classificationBase, ...overrides, type: 'matched' };
  }

  /** Merged expense catalog WITH card law + section per row
   *  (GET bookkeeping/expense-catalog?includePrivate=true) — single data
   *  source for the cascading pickers, the professional card dropdown and
   *  the client-side live-resolution preview. Loaded once per dialog open. */
  catalog = signal<CatalogRow[]>([]);

  /**
   * D9 view mode. Persisted per user in localStorage; first-ever default is
   * professional for accountants/admins (the ACTOR's role — while
   * impersonating a normal client, the accountant still lands on
   * professional), regular for everyone else. Demo view-as is the explicit
   * exception and is always regular. Only eligible professional actors may
   * switch modes.
   */
  viewMode = signal<ReviewViewMode>('regular');

  /** True when the ACTOR is an accountant/admin and the represented identity
   *  is not a demo user. Controls professional-mode access and selector
   *  visibility. */
  canUseProfessionalView = false;

  /** Inline link picker state: which tx is in link-mode + the doc selected. */
  linkingTxId = signal<number | null>(null);
  selectedDocForLink = signal<number | null>(null);
  /** The tx_only row currently in link-mode, for the link-picker dialog body. */
  linkingRow = computed<EditableReviewRow | null>(() =>
    this.rows().find(r => r.slimTransactionId === this.linkingTxId()) ?? null,
  );

  /** Inline D8 triage picker state: which UNIDENTIFIED row is mid-decision
   *  ("קבע כחשבונית הוצאה" / "קבע כמסמך שנתי"). rowKey, matching the
   *  edit-lock/link-picker pattern above. */
  triagingRowKey = signal<string | null>(null);
  /** The row currently mid-triage, for the triage-picker dialog body. */
  triagingRow = computed<EditableReviewRow | null>(() =>
    this.rows().find(r => r.rowKey === this.triagingRowKey()) ?? null,
  );

  /** One confirmation for the entire review row; document rows allow a reason. */
  rejectingRow = signal<EditableReviewRow | null>(null);
  rejectionReason = signal<string>('');

  /** Document awaiting the user's non-expense classification choice. */
  classifyingRow = signal<EditableReviewRow | null>(null);

  /** SupplierIds the user has touched (picked a category/sub-category on at
   *  least one row sharing that supplier). All rows with a matching
   *  supplierId render with the warning background — lets the user see at
   *  a glance which suppliers are mid-classification across the table.
   *  Empty supplierIds aren't added (tx_only rows have no supplierId, so
   *  one tx_only edit shouldn't paint every other tx_only row). */
  private highlightedSupplierIds = signal<Set<string>>(new Set<string>());

  /** Drive file currently shown in the side preview panel, or null when
   *  the panel is closed. Setting this opens an authenticated preview on the
   *  RTL-right of the dialog body and compresses the table to share
   *  space. Cleared by closePreview() or onClose(). */
  previewDriveFileId = signal<string | null>(null);
  previewDocumentId = signal<number | null>(null);
  previewDriveFileName = signal<string>('');

  // Custom-period entry dialog state. Replaces the browser's native
  // `window.prompt` so it matches the rest of the app's modal styling.
  // Only ever opened from inside the edit dialog now — the confirmed
  // value is written onto `editDraft`, not a row directly (null = dialog
  // closed). `customPeriodValue` is the text the user is typing right
  // now; bound via [ngModel].
  customPeriodVisible = signal<boolean>(false);
  customPeriodValue = signal<string>('');


  // ---- Derived ---------------------------------------------------------
  hasAnyRows = computed<boolean>(() => this.rows().length > 0);

  /** Business's VAT cadence — drives the period dropdown's option set
   *  (12 monthly options vs 6 bi-monthly options per year). */
  private reviewBusiness = computed(() =>
    this.genericService.businesses().find(b => b.businessNumber === this.businessNumber()));
  readonly isExemptBusiness = computed(() => isExemptBusinessType(this.reviewBusiness()?.businessType));
  private vatReportingType = computed<VATReportingType>(() =>
    this.reviewBusiness()?.vatReportingType ?? VATReportingType.MONTHLY_REPORT);

  /** Unique sorted category names from the catalog. */
  categoryOptions = computed<string[]>(() => {
    const seen = new Set<string>();
    for (const c of this.catalog()) { if (c.category) seen.add(c.category); }
    return Array.from(seen).sort((a, b) => a.localeCompare(b, 'he'));
  });

  /** Sub-categories grouped by parent — O(1) lookup per render. */
  private subCategoriesByCategory = computed<Map<string, CatalogRow[]>>(() => {
    const out = new Map<string, CatalogRow[]>();
    for (const c of this.catalog()) {
      const key = c.category ?? '';
      const list = out.get(key) ?? [];
      list.push(c);
      out.set(key, list);
    }
    for (const list of out.values()) {
      list.sort((a, b) => a.subCategory.localeCompare(b.subCategory, 'he'));
    }
    return out;
  });

  /**
   * D9 professional view: classification is by CARD. Group the catalog's
   * mapped rows by accountId — one option per card, labelled
   * "name (code)", grouped by section for the <optgroup> render. The
   * representative sub_category (same-named > alphabetical) is what the
   * expense actually gets classified to (D1 thin-pointer model). Cards
   * with no sub_category (technical cards) never appear here — they are
   * not classifiable, only postable via manual journal entries.
   */
  cardOptions = computed<CardOption[]>(() => {
    const byAccount = new Map<number, CatalogRow[]>();
    for (const c of this.catalog()) {
      if (c.accountId == null || c.isPrivate) continue;
      const list = byAccount.get(c.accountId) ?? [];
      list.push(c);
      byAccount.set(c.accountId, list);
    }
    const options: CardOption[] = [];
    for (const rows of byAccount.values()) {
      rows.sort((a, b) => a.subCategory.localeCompare(b.subCategory, 'he'));
      const rep = rows.find(r => r.subCategory === r.accountName) ?? rows[0];
      options.push({
        accountId: rep.accountId!,
        accountCode: rep.accountCode ?? '',
        accountName: rep.accountName ?? '',
        sectionName: rep.sectionName ?? '',
        vatPercent: Number(rep.vatPercent ?? 0),
        taxPercent: Number(rep.taxPercent ?? 0),
        reductionPercent: Number(rep.reductionPercent ?? 0),
        isEquipment: !!rep.isEquipment,
        subCategoryId: rep.subCategoryId,
        categoryName: rep.category ?? '',
        subCategoryName: rep.subCategory,
      });
    }
    options.sort((a, b) =>
      a.sectionName.localeCompare(b.sectionName, 'he') ||
      a.accountName.localeCompare(b.accountName, 'he'),
    );
    return options;
  });

  /** Card options grouped by section — feeds <optgroup> in the professional
   *  account dropdown and the completion/simple pickers. */
  cardOptionsBySection = computed<{ section: string; cards: CardOption[] }[]>(() => {
    const groups = new Map<string, CardOption[]>();
    for (const opt of this.cardOptions()) {
      const list = groups.get(opt.sectionName) ?? [];
      list.push(opt);
      groups.set(opt.sectionName, list);
    }
    return Array.from(groups.entries()).map(([section, cards]) => ({ section, cards }));
  });

  /** Doc_only rows — feeds the link picker dropdown on tx_only rows. */
  docOnlyRows = computed<EditableReviewRow[]>(() =>
    this.rows().filter(r => r.type === 'doc_only'),
  );

  constructor() {
    // D9 view mode: the ACTOR's role decides access/default, except demo
    // view-as which behaves like a regular client. The preference remains
    // keyed per real user so it cannot leak into that user's own session on a
    // shared browser; resolveReviewViewMode still forces demo to regular.
    const realUser = this.authService.getRealUserDataFromLocalStorage();
    this.canUseProfessionalView = canUseProfessionalReviewView(
      realUser?.role,
      this.authService.isViewingDemoUser(),
    );
    const stored = realUser?.firebaseId
      ? (localStorage.getItem(ReportReviewPage.VIEW_MODE_KEY_PREFIX + realUser.firebaseId) as ReviewViewMode | null)
      : null;
    const requestedMode = stored === 'regular' || stored === 'professional'
      ? stored
      : this.canUseProfessionalView ? 'professional' : 'regular';
    this.viewMode.set(resolveReviewViewMode(requestedMode, this.canUseProfessionalView));
  }

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    this.businessNumber.set(params.get('businessNumber') ?? '');
    this.startDate.set(params.get('startDate') ?? '');
    this.endDate.set(params.get('endDate') ?? '');
    this.returnRoute.set(params.get('returnTo') ?? 'vat-report');
    const focusDocumentId = Number(params.get('focusDocumentId'));
    this.focusDocumentId.set(
      Number.isInteger(focusDocumentId) && focusDocumentId > 0 ? focusDocumentId : null,
    );
    this.loadPreview();
  }

  private static readonly VIEW_MODE_KEY_PREFIX = 'reviewViewMode:';

  /** The regular/professional toggle for accountants/admins. Other actors are
   *  forced to regular even if this method is invoked directly. */
  setViewMode(mode: ReviewViewMode): void {
    const effectiveMode = resolveReviewViewMode(mode, this.canUseProfessionalView);
    this.viewMode.set(effectiveMode);
    const realUser = this.authService.getRealUserDataFromLocalStorage();
    if (realUser?.firebaseId) {
      localStorage.setItem(ReportReviewPage.VIEW_MODE_KEY_PREFIX + realUser.firebaseId, effectiveMode);
    }
  }

  // ---- Lifecycle -------------------------------------------------------

  /** Review done (nothing left to review, or the user skipped/finished) —
   *  navigate back to whichever report page sent us here. */
  onClose(): void {
    this.router.navigate([this.returnRoute()], {
      queryParams: {
        businessNumber: this.businessNumber(),
        startDate: this.startDate(),
        endDate: this.endDate(),
        reviewed: 1,
        ...reportFilterQueryFromParamMap(this.route.snapshot.queryParamMap),
      },
    });
  }

  /** Open the Drive preview side panel for a doc-side row. tx_only rows
   *  have no driveFileId so the eye icon isn't rendered for them. */
  openPreview(row: EditableReviewRow): void {
    if (!row.driveFileId) return;
    this.previewDriveFileId.set(row.driveFileId);
    this.previewDocumentId.set(row.documentId);
    this.previewDriveFileName.set(row.driveFileName ?? '');
  }

  closePreview(): void {
    this.previewDriveFileId.set(null);
    this.previewDocumentId.set(null);
    this.previewDriveFileName.set('');
  }

  /** Two-line message shown in the global loader while the preview builds
   *  (inbox OCR + bank matching). Rendered as two lines via the loader's
   *  `white-space: pre-line` styling. */
  private static readonly LOADING_MESSAGE =
    'אוספים את כל ההוצאות שלך.\nמעבדים נתונים ואוטוטו הדוח מוכן';

  private loadPreview(): void {
    const bn = this.businessNumber()?.trim();
    if (!bn) {
      this.onClose();
      return;
    }

    this.isLoading.set(true);
    this.rows.set([]);

    // Loading state shows the app's global loader (with a tailored message)
    // instead of an in-dialog spinner — the dialog itself stays hidden until
    // there are rows to review (see [visible] gate in the template).
    this.genericService.updateLoaderMessage(ReportReviewPage.LOADING_MESSAGE);
    this.genericService.getLoader().subscribe();

    // Fetch catalog in parallel — independent of preview, doesn't block.
    this.reviewService.getCatalog(bn)
      .pipe(catchError(() => EMPTY))
      .subscribe(catalog => this.catalog.set(catalog));

    this.reviewService
      .getPreview(bn, this.startDate(), this.endDate(), this.focusDocumentId() ?? undefined)
      .pipe(
        catchError(err => {
          const detail = err?.error?.message ?? err?.message ?? 'טעינת הסקירה נכשלה';
          this.messageService.add({ severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'br' });
          this.onClose();
          return EMPTY;
        }),
        finalize(() => {
          this.isLoading.set(false);
          this.genericService.dismissLoader();
        }),
      )
      .subscribe(preview => {
        this.mode.set(preview.mode);
        this.canManageExpenses.set(preview.canManageExpenses === true);
        this.vatRatesByYear.set(preview.vatRatesByYear ?? {});
        this.counts.set(preview.counts);

        // Non-blocking notice: the inbox scan auto-rejected byte-identical
        // re-uploads (same file dropped twice). They never become review
        // rows, so tell the user it happened. Uses the app-level 'br' toast
        // so it survives even when the dialog closes (no rows to review).
        if (preview.duplicatesSkipped > 0) {
          this.messageService.add({
            severity: 'info',
            summary: 'קבצים כפולים',
            detail: `דולגו ${preview.duplicatesSkipped} קבצים כפולים שכבר קיימים במערכת`,
            life: 6000,
            key: 'br',
          });
        }

        if (preview.deletedDocumentsRestored > 0) {
          this.messageService.add({
            severity: 'success',
            summary: 'מסמך שוחזר מהארכיון',
            detail: `שוחזרו ${preview.deletedDocumentsRestored} מסמכים שנמחקו והועלו מחדש`,
            life: 6000,
            key: 'br',
          });
        }

        const editable = preview.rows.map(r => this.toEditableRow(r));
        // Sort alphabetically by supplier name so rows from the same vendor
        // group together — easier to spot duplicates, easier to bulk-edit
        // category/sub-category across siblings. Hebrew collation handles
        // mixed Hebrew/Latin names correctly (e.g. "Anthropic" sorts under
        // 'A' while "בזק" sorts in Hebrew alpha order). Empty supplier
        // names (rare; tx_only with a merchant that OCR'd blank) sort first.
        editable.sort((a, b) =>
          (a.supplier || '').localeCompare(b.supplier || '', 'he'),
        );
        this.rows.set(editable);
        if (editable.length === 0) {
          if (this.focusDocumentId() != null) {
            this.messageService.add({
              severity: 'info', summary: 'המסמך כבר טופל',
              detail: 'המסמך אינו ממתין עוד לאישור.', life: 4000, key: 'br',
            });
          }
          this.onClose();
        }
      });
  }

  // ---- ReviewRow → EditableReviewRow mapping ---------------------------

  private toEditableRow(r: ReviewRow): EditableReviewRow {
    const docSide   = r.type === 'tx_only' ? null : r.document;
    const txSide    = r.type === 'doc_only' ? null : r.transaction;
    const supplier  = docSide?.supplier ?? txSide?.merchantName ?? '';
    const date      = docSide?.date ?? txSide?.date ?? '';
    const amount    = Number(docSide?.amount ?? txSide?.amount ?? 0);

    // Currency display setup. Two foreign-currency paths feed into the
    // SUM_WITH_FX renderer:
    //   • doc_only / matched: the document's own currency (from Claude OCR).
    //   • tx_only / matched:  the bank transaction's original currency
    //                         (only present for non-ILS card/bank entries).
    // For matched rows the doc-side wins when present, because the
    // approve path also uses the doc-side amount.
    const docCurrency = docSide?.currency ?? null;
    const docIsNonIls = !!(docCurrency && docCurrency !== 'ILS');
    const txIsNonIls = !!(txSide?.originalCurrency && txSide.originalCurrency !== 'ILS');

    let sumLabel: string;
    let currency: string;
    let ilsAmount: number | null;
    if (docIsNonIls) {
      // OCR'd foreign-currency doc — `amount` is in `docCurrency`. Since
      // the OCR pipeline now stamps `docSide.ilsAmount` at insert time
      // (BOI rate via FxRateService), we can render the "(₪Y)" parenthesis
      // under the foreign amount directly. Falls back to null when the
      // backend couldn't resolve a rate (legacy rows pre-this-migration,
      // or unsupported currency) — SUM_WITH_FX then renders only the
      // foreign top line.
      sumLabel = `${this.currencySymbol(docCurrency!)}${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
      currency = docCurrency!;
      ilsAmount = docSide?.ilsAmount ?? null;
    } else if (txIsNonIls && !docSide) {
      // Bank tx in non-ILS — tx.amount is already the pre-converted ILS
      // value; tx.originalAmount is the foreign amount.
      sumLabel = `${this.currencySymbol(txSide!.originalCurrency!)}${(txSide!.originalAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
      currency = txSide!.originalCurrency!;
      ilsAmount = amount;
    } else {
      // Plain ILS — just append the suffix.
      sumLabel = `₪${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      currency = 'ILS';
      ilsAmount = null;
    }
    // D9: the server's classification block carries the canonical names +
    // the resolved card law (exactly what approval would post — tx wins
    // over doc for matched rows, see classifyReviewRow). Raw tx/doc strings
    // remain the display fallback for UNCLASSIFIED rows (tx first, matching
    // the server's own precedence); their percents remain the fallback law
    // so legacy behavior survives until the row is (re)classified against
    // the catalog. Only matched rows have both sides populated — doc_only
    // never has a txSide, tx_only never has a docSide, so this order is a
    // no-op for either of those.
    const c = r.classification;
    const category    = c.categoryName    ?? txSide?.category    ?? docSide?.category    ?? '';
    const subCategory = c.subCategoryName ?? txSide?.subCategory ?? docSide?.subCategory ?? '';
    const vatPercent  = Number(c.vatPercent  ?? txSide?.vatPercent  ?? docSide?.vatPercent  ?? 0);
    const taxPercent  = Number(c.taxPercent  ?? txSide?.taxPercent  ?? docSide?.taxPercent  ?? 0);
    const isEquipment = !!(c.isEquipment ?? txSide?.isEquipment ?? docSide?.isEquipment ?? false);
    const supplierKnown = docSide != null
      ? docSide.matchedSupplierKnown
      : !!txSide?.matchedSupplierKnown;

    return {
      rowKey: `${r.type}:${docSide?.documentId ?? 'x'}:${txSide?.slimTransactionId ?? 'x'}`,
      type: r.type,
      // Every row built from the preview (natural matches included) is
      // doc-primary by default — only the manual-link flows (confirmLink /
      // upload-new-doc) flip this to 'tx' on the synthesized row.
      displaySource: 'doc',
      // Default-checked per spec (V = ✓) — but ONLY approvable rows (D9:
      // missing-mapping / unclassified / annual / unidentified rows cannot
      // be approved, so they never enter the bulk queue pre-checked).
      selected:
        (c.status === 'READY' || c.status === 'PRIVATE') &&
        (r.type !== 'tx_only' || txSide?.hasPhysicalDocument === true) &&
        docSide?.extractionStatus !== 'issue' &&
        docSide?.documentKind !== 'ANNUAL_DOCUMENT' &&
        docSide?.documentKind !== 'UNIDENTIFIED' &&
        supplierKnown,
      documentId: docSide?.documentId ?? null,
      slimTransactionId: txSide?.slimTransactionId ?? null,
      driveFileId: docSide?.driveFileId ?? '',
      driveFileName: docSide?.driveFileName ?? '',
      invoiceNumber: docSide?.invoiceNumber ?? '',
      allocationNumber: docSide?.allocationNumber ?? '',
      documentVatAmount: docSide?.documentVatAmount ?? null,
      vatTaxableBase: docSide?.vatTaxableBase ?? null,
      vatExemptAmount: docSide?.vatExemptAmount ?? null,
      documentTypeLabel: this.documentTypeLabel(docSide?.documentType ?? null),
      routingNote: docSide?.routingNote ?? null,
      documentType: docSide?.documentType ?? null,
      documentKind: docSide?.documentKind ?? null,
      extractionStatus: docSide?.extractionStatus,
      hasPhysicalDocument: txSide?.hasPhysicalDocument === true,
      sourceAmountMissing: docSide?.amount == null && txSide?.amount == null,
      transactionIlsConversionMissing: !docIsNonIls && txIsNonIls &&
        docSide?.amount == null && txSide?.ilsConversionRecorded !== true,
      supplier,
      supplierId: docSide?.supplierId ?? '',
      date,
      amount,
      sumLabel,
      currency,
      ilsAmount,
      fxRateToIls: docSide?.fxRateToIls ?? null,
      category,
      subCategory,
      subCategoryId: c.subCategoryId,
      vatPercent,
      taxPercent,
      isEquipment,
      mappingStatus: c.status,
      description: c.description,
      mappedByAccountant: c.mappedByAccountant,
      sectionName: c.sectionName ?? '',
      accountId: c.accountId,
      accountCode: c.accountCode ?? '',
      accountName: c.accountName ?? '',
      accountLabel: c.accountName ? `${c.accountName} (${c.accountCode})` : '',
      reductionPercent: Number(c.reductionPercent ?? 0),
      reportPeriod: this.derivePeriod(date),
      reportPeriodOverridden: false,
      // Doc-side matches by supplierId (tax ID); tx_only rows have no
      // supplierId (bank feed only gives a raw merchant name) so they fall
      // back to a name-based match computed backend-side (see
      // getReportPreview's knownSupplierByName in report-review.service.ts).
      supplierStatusLabel:
        docSide != null
          ? (docSide.matchedSupplierKnown ? 'ספק מוכר' : 'ספק חדש')
          : txSide != null
            ? (txSide.matchedSupplierKnown ? 'ספק מוכר' : 'ספק חדש')
            : null,
      saveStatus: null,
      saveError: null,
    };
  }

  // ---- Edit dialog (report-review-edit-dialog) --------------------------

  /** Row the edit dialog is open for; null = dialog closed. */
  editDialogRow = signal<EditableReviewRow | null>(null);
  editDialogVisible = signal<boolean>(false);
  editDialogTitleLabel = computed<string>(() => {
    const row = this.editDialogRow();
    if (!row) return '';
    return `${row.supplier || row.description} — ${row.sumLabel}`;
  });
  /** The dialog's local draft — seeded from the row on open, mutated only
   *  here (never touches the row directly) so Cancel can discard it with
   *  zero side effects. Save is the only path that writes it onto the row. */
  editDraft = signal<ExpenseEditFieldValues | null>(null);

  /** Sub-categories for the draft's current category — recomputed as the
   *  user picks a category inside the (still-open) dialog. */
  editDraftSubCategoryOptions = computed<string[]>(() => {
    const draft = this.editDraft();
    if (!draft) return [];
    return this.subCategoriesForCategory(draft.category).map(c => c.subCategory);
  });

  /** Period dropdown options for the draft — same 6-month-forward window
   *  as the old inline picker, now keyed off the draft's date instead of
   *  the row directly so it updates live as the user edits the date. */
  editDraftPeriodOptions = computed<{ value: string; label: string; isCustom?: boolean }[]>(() => {
    const draft = this.editDraft();
    if (!draft) return [];
    return this.periodOptionsForRow(draft).map(opt => ({
      value: opt,
      label: this.periodOptionLabel(opt),
      isCustom: opt === ReportReviewPage.CUSTOM_PERIOD_SENTINEL,
    }));
  });

  /** "ערוך הוצאה" — open the popup with a fresh draft seeded from the row. */
  openEditDialog(row: EditableReviewRow): void {
    this.editDialogRow.set(row);
    const amounts = row.documentAmounts ?? row;
    this.editDraft.set({
      documentVatAmount: amounts.documentVatAmount,
      vatTaxableBase: amounts.vatTaxableBase,
      vatExemptAmount: amounts.vatExemptAmount,
      category: row.category,
      subCategory: row.subCategory,
      subCategoryId: row.subCategoryId,
      accountId: row.accountId,
      vatPercent: row.vatPercent,
      taxPercent: row.taxPercent,
      reductionPercent: row.reductionPercent,
      isEquipment: row.isEquipment,
      date: row.date,
      amount: amounts.amount,
      currency: amounts.currency,
      ilsAmount: amounts.ilsAmount,
      fxRateToIls: amounts.fxRateToIls,
      supplierId: row.supplierId,
      supplier: row.supplier,
      reportPeriod: row.reportPeriod,
      reportPeriodOverridden: row.reportPeriodOverridden,
      allocationNumber: row.allocationNumber,
      documentType: row.documentType,
    });
    this.editDialogVisible.set(true);
  }

  private closeEditDialog(): void {
    if (this.editFxPreviewTimer) clearTimeout(this.editFxPreviewTimer);
    this.editFxPreviewTimer = null;
    this.editFxPreviewSequence++;
    this.editDialogVisible.set(false);
    this.editDialogRow.set(null);
    this.editDraft.set(null);
    this.editDialogSaving.set(false);
  }

  /** X / Escape / "ביטול" — discard the draft. Nothing was persisted
   *  server-side before this point (see onEditDialogSave), so there's
   *  nothing to roll back. */
  onEditDialogCancel(): void {
    if (this.editDialogSaving()) return;
    this.closeEditDialog();
  }

  /** True while the blocking save below is in flight — disables the
   *  dialog's footer buttons and shows a spinner on "שמור". */
  editDialogSaving = signal<boolean>(false);
  private editFxPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  private editFxPreviewSequence = 0;

  /**
   * "שמור" — blocking: apply the draft to the row locally (so the table
   * reflects it immediately), then persist it to the row's source DB
   * record(s) via update-doc/update-tx. Only closes the dialog on success;
   * on failure the dialog stays open with a toast, matching every other row
   * action's error handling (runAction). Edits are single-row only now —
   * no more cascade-on-save (that moved to the supplier-management dialog).
   *
   * matched rows write classification (category/subCategory/subCategoryId/
   * vatPercent/taxPercent/isEquipment) to BOTH sides — updateDocFields (as
   * before) AND updateTxFields (new) — even though slim is now the
   * authoritative source (tx-wins, see classifyReviewRow). Deliberately
   * NOT a clean split: if the doc's own classification went stale the
   * moment it got linked, "פצל" (unpair) would resurrect a doc_only row
   * showing an old, pre-edit classification — the same document reading
   * differently in different tables would confuse the user more than one
   * extra write costs. doc_only/tx_only keep their single-endpoint save
   * unchanged (only matched has two sides to keep in sync).
   */
  onEditDialogSave(): void {
    const row = this.editDialogRow();
    const draft = this.editDraft();
    if (!row || !draft || this.editDialogSaving() || (row.documentId && vatBreakdownError(draft.amount, draft))) return;

    const entry = draft.subCategoryId != null
      ? this.catalog().find(c => c.subCategoryId === draft.subCategoryId)
      : undefined;
    if (entry) this.applyCatalogRow(row, entry);
    else this.clearClassification(row, draft.category);

    row.documentAmounts = undefined;
    row.documentVatAmount = draft.documentVatAmount;
    row.vatTaxableBase = draft.vatTaxableBase;
    row.vatExemptAmount = draft.vatExemptAmount;
    row.vatPercent = draft.vatPercent;
    row.taxPercent = draft.taxPercent;
    row.reductionPercent = draft.reductionPercent;
    row.isEquipment = draft.isEquipment;
    row.date = draft.date;
    row.currency = draft.currency;
    row.ilsAmount = draft.ilsAmount;
    row.fxRateToIls = draft.fxRateToIls;
    this.onAmountChange(row, draft.amount);
    row.supplierId = draft.supplierId;
    row.supplier = draft.supplier;
    row.reportPeriod = draft.reportPeriod;
    row.reportPeriodOverridden = draft.reportPeriodOverridden;
    if (row.type !== 'tx_only') {
      row.allocationNumber = draft.allocationNumber ?? '';
      row.documentType = draft.documentType ?? null;
      row.documentTypeLabel = this.documentTypeLabel(draft.documentType ?? null);
    }
    this.bumpRows();

    this.editDialogSaving.set(true);
    const obs$ = row.type === 'tx_only'
      ? this.reviewService.updateTxFields(this.businessNumber(), row.slimTransactionId!, {
          category: row.category,
          subCategory: row.subCategory,
          subCategoryId: row.subCategoryId ?? undefined,
          vatPercent: row.vatPercent,
          taxPercent: row.taxPercent,
          reductionPercent: row.reductionPercent,
          isEquipment: row.isEquipment,
          reportPeriod: row.reportPeriodOverridden ? row.reportPeriod : undefined,
        })
      : this.reviewService.updateDocFields(this.businessNumber(), row.documentId!, {
          category: row.category,
          subCategory: row.subCategory,
          subCategoryId: row.subCategoryId ?? undefined,
          vatPercent: row.vatPercent,
          taxPercent: row.taxPercent,
          isEquipment: row.isEquipment,
          date: row.date,
          amount: row.amount,
          documentVatAmount: row.documentVatAmount,
          vatTaxableBase: row.vatTaxableBase,
          vatExemptAmount: row.vatExemptAmount,
          currency: row.currency,
          supplierId: row.supplierId,
          supplier: row.supplier,
          invoiceNumber: row.invoiceNumber,
          allocationNumber: row.allocationNumber,
          documentType: row.documentType ?? undefined,
          reportPeriod: row.reportPeriodOverridden ? row.reportPeriod : undefined,
        });

    // matched rows also mirror classification onto the slim — see this
    // method's doc comment for why doc keeps getting the full payload
    // above instead of a clean split.
    const classificationObs$ = row.type === 'matched'
      ? this.reviewService.updateTxFields(this.businessNumber(), row.slimTransactionId!, {
          category: row.category,
          subCategory: row.subCategory,
          subCategoryId: row.subCategoryId ?? undefined,
          vatPercent: row.vatPercent,
          taxPercent: row.taxPercent,
          reductionPercent: row.reductionPercent,
          isEquipment: row.isEquipment,
        })
      : null;

    const obsList = classificationObs$ ? [obs$, classificationObs$] : [obs$];
    forkJoin(obsList)
      .pipe(
        catchError(err => {
          const detail = err?.error?.message ?? err?.message ?? 'שמירת העריכה נכשלה';
          this.messageService.add({ severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'br' });
          return EMPTY;
        }),
        finalize(() => this.editDialogSaving.set(false)),
      )
      .subscribe((results) => {
        if (row.type !== 'tx_only') {
          const result = results[0] as unknown as {
            amount: number | null;
            currency: string;
            ilsAmount: number | null;
            fxRateToIls: number | null;
            extractionStatus?: EditableReviewRow['extractionStatus'];
          };
          row.currency = result.currency;
          row.ilsAmount = result.ilsAmount;
          row.fxRateToIls = result.fxRateToIls;
          row.transactionIlsConversionMissing = false;
          row.extractionStatus = result.extractionStatus ?? row.extractionStatus;
          if (result.amount != null) row.sourceAmountMissing = false;
          this.onAmountChange(row, Number(result.amount ?? row.amount));
          this.bumpRows();
        }
        this.closeEditDialog();
      });
  }

  /** Classification pickers inside the dialog — same resolution rules as
   *  the old onCategoryChange/onSubCategoryChange/onCardChange, just
   *  targeting the local draft instead of the row directly. Edits are
   *  single-row only (see onEditDialogSave) — no cascade here. */
  onEditDraftCategoryChange(picked: string): void {
    this.editDraft.update(d => d && ({
      ...d,
      category: picked,
      subCategory: '',
      subCategoryId: null,
      accountId: null,
      vatPercent: 0,
      taxPercent: 0,
      reductionPercent: 0,
      isEquipment: false,
    }));
  }

  onEditDraftSubCategoryChange(picked: string): void {
    this.editDraft.update(d => {
      if (!d) return d;
      if (!picked) {
        return { ...d, subCategory: '', subCategoryId: null, accountId: null, vatPercent: 0, taxPercent: 0, reductionPercent: 0, isEquipment: false };
      }
      const entry = this.catalog().find(c => c.subCategory === picked && c.category === d.category)
        ?? this.catalog().find(c => c.subCategory === picked);
      if (entry) {
        return {
          ...d,
          category: entry.category ?? d.category,
          subCategory: entry.subCategory,
          subCategoryId: entry.subCategoryId,
          accountId: entry.accountId,
          vatPercent: Number(entry.vatPercent ?? 0),
          taxPercent: Number(entry.taxPercent ?? 0),
          reductionPercent: Number(entry.reductionPercent ?? 0),
          isEquipment: !!entry.isEquipment,
        };
      }
      return { ...d, subCategory: picked, subCategoryId: null };
    });
  }

  onEditDraftCardChange(accountId: number | null): void {
    this.editDraft.update(d => {
      if (!d) return d;
      if (accountId == null) {
        return { ...d, category: '', subCategory: '', subCategoryId: null, accountId: null, vatPercent: 0, taxPercent: 0, reductionPercent: 0, isEquipment: false };
      }
      const card = this.cardOptions().find(o => o.accountId === accountId);
      if (!card) return d;
      const entry =
        this.catalog().find(c => c.accountId === accountId && c.subCategoryId === d.subCategoryId)
        ?? this.catalog().find(c => c.subCategoryId === card.subCategoryId)!;
      return {
        ...d,
        category: entry.category ?? '',
        subCategory: entry.subCategory,
        subCategoryId: entry.subCategoryId,
        accountId: entry.accountId,
        vatPercent: Number(entry.vatPercent ?? 0),
        taxPercent: Number(entry.taxPercent ?? 0),
        reductionPercent: Number(entry.reductionPercent ?? 0),
        isEquipment: !!entry.isEquipment,
      };
    });
  }

  /** Non-sentinel period pick — sentinel ("אחר") is intercepted by the
   *  dialog itself, which fires customPeriodRequested instead. */
  onEditDraftPeriodChange(picked: string): void {
    this.editDraft.update(d => {
      if (!d) return d;
      const derived = this.derivePeriod(d.date);
      return { ...d, reportPeriod: picked, reportPeriodOverridden: picked !== derived };
    });
  }

  /** Generic patch for every draft field with no cascade/resolution
   *  side-effect (see ExpenseEditFieldValues.fieldsChange on the dialog). */
  onEditDraftFieldsPatch(patch: Partial<ExpenseEditFieldValues>): void {
    this.editDraft.update(d => {
      if (!d) return d;
      const next = { ...d, ...patch };
      // Keep the auto-derived period in sync with a new date unless the
      // user separately picked an explicit period override (same rule as
      // the old inline onDateChange).
      if (patch.date !== undefined && !next.reportPeriodOverridden) {
        next.reportPeriod = this.derivePeriod(patch.date);
      }
      if (patch.currency !== undefined || patch.date !== undefined) {
        next.ilsAmount = null;
        next.fxRateToIls = null;
      }
      return next;
    });
    if (patch.amount !== undefined || patch.currency !== undefined || patch.date !== undefined) {
      this.scheduleEditFxPreview();
    }
  }

  private scheduleEditFxPreview(): void {
    if (this.editFxPreviewTimer) clearTimeout(this.editFxPreviewTimer);
    const sequence = ++this.editFxPreviewSequence;
    const draft = this.editDraft();
    if (!draft) return;
    const amount = Number(draft.amount);
    const currency = (draft.currency || 'ILS').toUpperCase();
    if (!Number.isFinite(amount) || !draft.date) {
      this.editDraft.update(value => value && ({ ...value, ilsAmount: null }));
      return;
    }
    if (currency === 'ILS') {
      this.editDraft.update(value => value && ({ ...value, currency, ilsAmount: null, fxRateToIls: null }));
      return;
    }
    if (draft.fxRateToIls != null) {
      this.editDraft.update(value => value && ({
        ...value,
        ilsAmount: Number((amount * draft.fxRateToIls!).toFixed(2)),
      }));
    }
    this.editFxPreviewTimer = setTimeout(() => {
      this.reviewService.previewFx(amount, currency, draft.date)
        .pipe(catchError(() => EMPTY))
        .subscribe(quote => {
          if (sequence !== this.editFxPreviewSequence) return;
          this.editDraft.update(value => value && ({
            ...value,
            currency: quote.currency,
            ilsAmount: quote.ilsAmount,
            fxRateToIls: quote.fxRateToIls,
          }));
        });
    }, 300);
  }

  /** tx_only "upload new doc" — routes through one shared, page-level
   *  hidden file input (see #uploadInput in the template) since the
   *  trigger now lives in the hover panel, not inside the row itself. */
  triggerUpload(row: EditableReviewRow): void {
    if (!this.canManageExpenses() || this.isActioning() || this.mode() !== 'with_banking') return;
    this.pendingUploadRow = row;
    this.uploadInputRef?.nativeElement.click();
  }

  onHiddenUploadChange(input: HTMLInputElement): void {
    const row = this.pendingUploadRow;
    this.pendingUploadRow = null;
    if (!row) {
      input.value = '';
      return;
    }
    this.onUploadDocForTx(row, input);
  }

  // ---- Supplier management dialog (bookmark icon) -----------------------

  /** Row the supplier dialog is open for; null = dialog closed. */
  private supplierDialogRow: EditableReviewRow | null = null;
  /** Supplier.id being edited — null in create mode. */
  private supplierDialogId: number | null = null;
  supplierDialogVisible = signal<boolean>(false);
  supplierDialogMode = signal<'create' | 'edit'>('create');
  supplierDialogSaving = signal<boolean>(false);
  /** The dialog's local draft — same seed/mutate-only-here/discard-on-
   *  cancel contract as editDraft above. */
  supplierDraft = signal<SupplierDraft | null>(null);
  supplierDialogTitleLabel = computed<string>(() => {
    const d = this.supplierDraft();
    if (!d) return '';
    return this.supplierDialogMode() === 'edit' ? `עריכת ספק — ${d.supplier}` : 'ספק חדש';
  });
  /** Sub-categories for the draft's current category — same cascade source
   *  (this page's catalog signal) as editDraftSubCategoryOptions. */
  supplierDraftSubCategoryOptions = computed<string[]>(() => {
    const d = this.supplierDraft();
    if (!d) return [];
    return this.subCategoriesForCategory(d.category).map(c => c.subCategory);
  });

  /** Non-null while runSupplierCascade is updating sibling rows after a
   *  successful supplier save. Drives the dialog's progress text + button
   *  disable via [progressLabel]. */
  supplierCascadeProgress = signal<{ done: number; total: number } | null>(null);
  supplierCascadeProgressLabel = computed<string | null>(() => {
    const p = this.supplierCascadeProgress();
    return p ? `מעדכן ${p.done}/${p.total} שורות...` : null;
  });

  /** Lazily-loaded, cached full supplier list — the review row only
   *  carries the supplier's tax-ID string (see ReviewDocSummary.supplierId
   *  in report-review.service.ts), not the Supplier table's numeric PK, so
   *  resolving "which Supplier record is this row's ספק מוכר" means
   *  matching by supplierID against this list. Cleared after a successful
   *  save so the next open refetches. */
  private suppliersCache: IGetSupplier[] | null = null;

  private ensureSuppliersLoaded() {
    if (this.suppliersCache) return of(this.suppliersCache);
    return this.expenseDataService.getAllSuppliers().pipe(
      catchError(() => of([] as IGetSupplier[])),
    );
  }

  /** Mirrors backend/src/shared/supplier-identity.util.ts. */
  private normalizeSupplierName(name: string | null | undefined): string {
    return (name ?? '')
      .normalize('NFKC')
      .trim()
      .toLowerCase()
      .replace(/[\p{P}\p{S}]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  }

  private normalizeSupplierTaxId(value: string | null | undefined): string {
    return (value ?? '')
      .normalize('NFKC')
      .toUpperCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  }

  /** Bookmark click — "ספק מוכר" loads the persisted Supplier record for
   *  editing; "ספק חדש" opens a blank(ish) form seeded from the row.
   *  doc/matched rows match by supplierId (tax ID); tx_only rows have no
   *  supplierId (bank feed only gives a raw merchant name) so they match
   *  by normalized name instead — same rule the backend just used to
   *  decide this row's "ספק מוכר" status in the first place. */
  openSupplierDialog(row: EditableReviewRow): void {
    this.supplierDialogRow = row;
    this.supplierDialogSaving.set(false);

    if (row.supplierStatusLabel === 'ספק מוכר') {
      this.supplierDialogMode.set('edit');
      this.supplierDialogId = null;
      this.supplierDraft.set(null);
      this.ensureSuppliersLoaded().subscribe(list => {
        this.suppliersCache = list;
        const taxIdKey = this.normalizeSupplierTaxId(row.supplierId);
        const matches = taxIdKey
          ? list.filter(s => this.normalizeSupplierTaxId(s.supplierID) === taxIdKey)
          : list.filter(s => this.normalizeSupplierName(s.supplier) === this.normalizeSupplierName(row.supplier));
        const match = matches.length === 1 ? matches[0] : undefined;
        if (match) {
          this.supplierDialogId = match.id;
          this.supplierDraft.set(this.toSupplierDraft(match));
        } else {
          // Defensive fallback — shouldn't happen for a row the preview
          // marked "ספק מוכר", but don't leave the dialog stuck empty.
          this.supplierDialogMode.set('create');
          this.supplierDraft.set(this.emptySupplierDraft(row));
        }
      });
    } else {
      this.supplierDialogMode.set('create');
      this.supplierDialogId = null;
      this.supplierDraft.set(this.emptySupplierDraft(row));
    }
    this.supplierDialogVisible.set(true);
  }

  private emptySupplierDraft(row: EditableReviewRow): SupplierDraft {
    return {
      supplier: row.supplier ?? '',
      supplierID: row.supplierId ?? '',
      category: row.category ?? '',
      subCategory: row.subCategory ?? '',
      subCategoryId: row.subCategoryId,
      vatPercent: row.vatPercent ?? 0,
      taxPercent: row.taxPercent ?? 0,
      reductionPercent: row.reductionPercent ?? 0,
      isEquipment: row.isEquipment ?? false,
    };
  }

  private toSupplierDraft(s: IGetSupplier): SupplierDraft {
    return {
      supplier: s.supplier ?? '',
      supplierID: s.supplierID ?? '',
      category: s.category ?? '',
      subCategory: s.subCategory ?? '',
      subCategoryId: s.subCategoryId ?? null,
      vatPercent: Number(s.vatPercent ?? 0),
      taxPercent: Number(s.taxPercent ?? 0),
      reductionPercent: Number(s.reductionPercent ?? 0),
      isEquipment: !!s.isEquipment,
    };
  }

  private closeSupplierDialog(): void {
    this.supplierDialogVisible.set(false);
    this.supplierDialogRow = null;
    this.supplierDialogId = null;
    this.supplierDraft.set(null);
    this.supplierCascadeProgress.set(null);
  }

  /** Blocked while the post-save cascade is running — closing mid-cascade
   *  would abandon the progress UI, though the queued update-doc/update-tx
   *  calls already fired would still land (see runSupplierCascadeStep). */
  onSupplierDialogCancel(): void {
    if (this.supplierCascadeProgress()) return;
    this.closeSupplierDialog();
  }

  /** Category picker inside the dialog — same resolution rule as
   *  onEditDraftCategoryChange (clears the dependent fields; no cascade,
   *  this dialog edits one Supplier record, not a set of rows). */
  onSupplierDraftCategoryChange(picked: string): void {
    this.supplierDraft.update(d => d && ({
      ...d,
      category: picked,
      subCategory: '',
      subCategoryId: null,
      vatPercent: 0,
      taxPercent: 0,
      reductionPercent: 0,
    }));
  }

  onSupplierDraftSubCategoryChange(picked: string): void {
    this.supplierDraft.update(d => {
      if (!d) return d;
      if (!picked) {
        return { ...d, subCategory: '', subCategoryId: null, vatPercent: 0, taxPercent: 0, reductionPercent: 0 };
      }
      const entry = this.catalog().find(c => c.subCategory === picked && c.category === d.category)
        ?? this.catalog().find(c => c.subCategory === picked);
      if (entry) {
        return {
          ...d,
          category: entry.category ?? d.category,
          subCategory: entry.subCategory,
          subCategoryId: entry.subCategoryId,
          vatPercent: Number(entry.vatPercent ?? 0),
          taxPercent: Number(entry.taxPercent ?? 0),
          reductionPercent: Number(entry.reductionPercent ?? 0),
        };
      }
      return { ...d, subCategory: picked, subCategoryId: null };
    });
  }

  /** Generic patch for every field with no cascade/resolution side-effect
   *  — except isEquipment, which zeroes whichever of taxPercent/
   *  reductionPercent just became inapplicable (same rule
   *  AddSupplierComponent's isEquipment valueChanges handler applies). */
  onSupplierDraftFieldsPatch(patch: Partial<SupplierDraft>): void {
    this.supplierDraft.update(d => {
      if (!d) return d;
      const next = { ...d, ...patch };
      if (patch.isEquipment !== undefined) {
        if (patch.isEquipment) next.taxPercent = 0;
        else next.reductionPercent = 0;
      }
      return next;
    });
  }

  /** "שמור" — POST/PATCH the Supplier record, reflect the saved identity
   *  back onto the triggering row (supplier name/id + "ספק מוכר" status),
   *  then cascade the saved classification (category/subCategory/
   *  subCategoryId/vatPercent/taxPercent/isEquipment) onto every OTHER
   *  current row matching this supplier (see findSupplierSiblingRows) —
   *  writing each one to its DB source row via update-doc/update-tx, not
   *  just in-memory. Closes only once the cascade (if any) finishes. */
  onSupplierDialogSave(): void {
    const draft = this.supplierDraft();
    const row = this.supplierDialogRow;
    if (!draft || !row || this.supplierDialogSaving()) return;

    const name = draft.supplier?.trim();
    if (!name) {
      this.messageService.add({
        severity: 'warn', summary: 'שדה חסר', detail: 'יש להזין שם ספק', life: 4000, key: 'br',
      });
      return;
    }

    this.supplierDialogSaving.set(true);
    const payload = {
      supplier: name,
      supplierID: draft.supplierID?.trim() || null,
      category: draft.category || null,
      subCategory: draft.subCategory || null,
      subCategoryId: draft.subCategoryId,
      vatPercent: draft.vatPercent,
      taxPercent: draft.isEquipment ? 0 : draft.taxPercent,
      reductionPercent: draft.isEquipment ? draft.reductionPercent : 0,
      isEquipment: draft.isEquipment,
      // Explicit — the global "active business" the auth interceptor's
      // header would otherwise fall back to may not match the business
      // this review page is actually working with (see add-supplier's
      // controller: an explicit body businessNumber now wins over that
      // header). editSupplier/update-supplier already required this;
      // addSupplier previously silently dropped it, causing a 500 on
      // create when the header-derived business was unset.
      businessNumber: this.businessNumber(),
    };

    const mode = this.supplierDialogMode();
    const obs$ = mode === 'edit' && this.supplierDialogId != null
      ? this.expenseDataService.editSupplier(payload, this.supplierDialogId)
      : this.expenseDataService.addSupplier(payload);

    obs$
      .pipe(
        catchError(err => {
          const detail = err?.status === 409
            ? 'כבר קיים ספק עם מספר/שם זה'
            : (err?.error?.message ?? 'שמירת הספק נכשלה');
          this.messageService.add({ severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'br' });
          return EMPTY;
        }),
        finalize(() => this.supplierDialogSaving.set(false)),
      )
      .subscribe(() => {
        this.messageService.add({
          severity: 'success', summary: 'הצלחה', detail: 'פרטי הספק נשמרו', life: 3000, key: 'br',
        });
        this.suppliersCache = null;

        const entry = draft.subCategoryId != null
          ? this.catalog().find(c => c.subCategoryId === draft.subCategoryId)
          : undefined;
        // The triggering row always goes first — unconditionally, NOT
        // gated behind findSupplierSiblingRows matching it. A doc/matched
        // row with no supplierID would otherwise fail its own self-match
        // (the matching rule requires a non-empty identity) and never get
        // updated at all, even though it's the exact row the user just
        // edited. Siblings are everything else the identity search finds.
        const siblings = this.findSupplierSiblingRows(payload.supplierID ?? '', payload.supplier)
          .filter(r => r !== row);
        this.runSupplierCascade([row, ...siblings], entry, draft, payload.supplier, payload.supplierID ?? '');
      });
  }

  /** Every OTHER current row matching the just-saved supplier's identity —
   *  doc/matched rows by supplierId (trimmed, exact), tx_only rows by
   *  normalized name (they never carry a supplierId). Empty identity on
   *  either side never matches (guards against every empty-supplierId
   *  cash-vendor row falsely matching each other). Doesn't special-case
   *  the triggering row — the caller adds it separately, unconditionally
   *  (see onSupplierDialogSave). */
  private findSupplierSiblingRows(supplierId: string, supplierName: string): EditableReviewRow[] {
    const sid = this.normalizeSupplierTaxId(supplierId);
    const sname = this.normalizeSupplierName(supplierName);
    return this.rows().filter(r => {
      const rowSid = this.normalizeSupplierTaxId(r.supplierId);
      if (sid && rowSid) return rowSid === sid;
      return !!sname && !rowSid && this.normalizeSupplierName(r.supplier) === sname;
    });
  }

  /**
   * Applies a supplier-management-dialog draft's classification onto a
   * review row — the ONE function used both for the row that triggered
   * the dialog and for every cascade sibling in runSupplierCascadeStep
   * (no separate implementations). Deliberately NOT applyCatalogRow/
   * clearClassification (used by the expense edit dialog, where percents
   * always come from the picked catalog entry) — the supplier form lets
   * the user override vatPercent/taxPercent/isEquipment to a value fixed
   * for THIS supplier, independent of whatever the picked sub_category's
   * own catalog law says. So: category/subCategory/subCategoryId/
   * section/account fields still come from `entry` (or clear to
   * UNCLASSIFIED when no category was picked in the supplier form —
   * nothing in that dialog blocks saving without one); vatPercent/
   * taxPercent/isEquipment ALWAYS come straight from `draft`, entry or
   * not.
   */
  private applySupplierClassification(
    row: EditableReviewRow,
    entry: CatalogRow | undefined,
    draft: SupplierDraft,
  ): void {
    if (entry) {
      row.category = entry.category ?? '';
      row.subCategory = entry.subCategory;
      row.subCategoryId = entry.subCategoryId;
      row.sectionName = entry.sectionName ?? '';
      row.accountId = entry.accountId;
      row.accountCode = entry.accountCode ?? '';
      row.accountName = entry.accountName ?? '';
      row.accountLabel = entry.accountName ? `${entry.accountName} (${entry.accountCode})` : '';
      row.mappingStatus = entry.isPrivate
        ? 'PRIVATE'
        : entry.accountId != null && entry.approvalStatus === 'APPROVED'
          ? 'READY'
          : 'MISSING_MAPPING';
      row.mappedByAccountant = entry.ownerType === 'ACCOUNTANT';
      row.reductionPercent = Number(entry.reductionPercent ?? 0);
    } else {
      row.category = draft.category;
      row.subCategory = '';
      row.subCategoryId = null;
      row.sectionName = '';
      row.accountId = null;
      row.accountCode = '';
      row.accountName = '';
      row.accountLabel = '';
      row.mappingStatus = 'UNCLASSIFIED';
      row.mappedByAccountant = false;
      row.reductionPercent = 0;
    }
    // Always from the draft, regardless of whether entry was found — the
    // whole point of the supplier form's percent fields is a per-supplier
    // override independent of the picked sub_category's own catalog law.
    row.vatPercent = draft.vatPercent;
    row.taxPercent = draft.taxPercent;
    row.isEquipment = draft.isEquipment;
    row.description = row.subCategoryId != null
      ? `${row.category}/${row.subCategory}`
      : (this.documentTypeLabel(row.documentType) || 'מסמך לא מזוהה');
  }

  /** Sequential (not parallel — same DB back-pressure reasoning as
   *  runBulkQueue) update of every matching row (trigger row first, then
   *  siblings), each persisted via update-doc/update-tx. A single row's
   *  failure doesn't stop the rest — it's flagged with saveStatus/
   *  saveError (same as runAction) and the cascade moves on. Closes the
   *  dialog only once every row has been attempted. */
  private runSupplierCascade(
    rows: EditableReviewRow[],
    entry: CatalogRow | undefined,
    draft: SupplierDraft,
    supplierName: string,
    supplierId: string,
  ): void {
    this.markSupplierTouched(rows[0]);
    this.supplierCascadeProgress.set({ done: 0, total: rows.length });
    this.runSupplierCascadeStep(rows, 0, entry, draft, supplierName, supplierId, { succeeded: 0, failed: 0 });
  }

  private runSupplierCascadeStep(
    rows: EditableReviewRow[],
    idx: number,
    entry: CatalogRow | undefined,
    draft: SupplierDraft,
    supplierName: string,
    supplierId: string,
    stats: { succeeded: number; failed: number },
  ): void {
    if (idx >= rows.length) {
      this.supplierCascadeProgress.set(null);
      this.bumpRows();
      if (stats.failed > 0) {
        this.messageService.add({
          severity: 'warn', summary: 'עדכון חלקי',
          detail: `עודכנו ${stats.succeeded} שורות, ${stats.failed} נכשלו — ראה פירוט בטבלה`,
          life: 6000, key: 'br',
        });
      }
      this.closeSupplierDialog();
      return;
    }

    const row = rows[idx];
    row.supplier = supplierName;
    row.supplierId = supplierId;
    row.supplierStatusLabel = 'ספק מוכר';
    this.applySupplierClassification(row, entry, draft);
    row.saveStatus = 'pending';
    this.supplierCascadeProgress.set({ done: idx, total: rows.length });
    this.bumpRows();

    const fields = {
      category: row.category,
      subCategory: row.subCategory,
      subCategoryId: row.subCategoryId ?? undefined,
      vatPercent: row.vatPercent,
      taxPercent: row.taxPercent,
      isEquipment: row.isEquipment,
    };
    const obs$ = row.type === 'tx_only'
      ? this.reviewService.updateTxFields(this.businessNumber(), row.slimTransactionId!, fields)
      : this.reviewService.updateDocFields(this.businessNumber(), row.documentId!, fields);

    obs$
      .pipe(
        catchError(err => {
          row.saveStatus = 'failed';
          row.saveError = err?.error?.message ?? err?.message ?? 'עדכון השורה נכשל';
          stats.failed++;
          return of(null);
        }),
      )
      .subscribe(result => {
        if (result !== null) {
          row.saveStatus = null;
          row.saveError = null;
          stats.succeeded++;
        }
        this.runSupplierCascadeStep(rows, idx + 1, entry, draft, supplierName, supplierId, stats);
      });
  }

  /** Hover-reveal row actions (matches the rest of the app's row-actions
   *  pattern — GenericTableComponent's floating strip, sliding in from the
   *  left on row hover) — replaces the old always-visible inline icon
   *  column entirely. Annual-document rows still get preview/archive/
   *  delete (fixed 2026-08-09 — hiding every action left the user unable
   *  to reject a misclassified row or even see the file it points at);
   *  only "edit" (there's no classification to edit) and the D8 file/
   *  re-kind triage actions (dropped from this page entirely, not just
   *  hidden for annual rows) stay off annual rows. */
  readonly reviewRowActions: IGenericTableAction[] = [
    {
      name: 'physical-document', icon: 'pi pi-file', title: 'סמן שיש ברשותך מסמך פיזי',
      isLoading: () => this.isActioning(),
      showWhen: row => this.viewMode() === 'professional' && this.mode() === 'with_banking' &&
        this.canManageExpenses() && row['type'] === 'tx_only' && !row['hasPhysicalDocument'],
      action: (_event, row) => this.setPhysicalDocument(row as unknown as EditableReviewRow, true),
    },
    {
      name: 'clear-physical-document', icon: 'pi pi-times', title: 'בטל סימון מסמך פיזי',
      isLoading: () => this.isActioning(),
      showWhen: row => this.viewMode() === 'professional' && this.mode() === 'with_banking' &&
        this.canManageExpenses() && row['type'] === 'tx_only' && !!row['hasPhysicalDocument'],
      action: (_event, row) => this.setPhysicalDocument(row as unknown as EditableReviewRow, false),
    },
    {
      name: 'edit',
      icon: 'pi pi-pencil',
      title: 'ערוך הוצאה',
      isLoading: () => this.isActioning(),
      showWhen: (row) => {
        const r = row as unknown as EditableReviewRow;
        return this.canManageExpenses() && !r.isDetailRow && !this.isAnnualRow(r) && !this.isUnidentifiedRow(r);
      },
      action: (_event, row) => this.openEditDialog(row as unknown as EditableReviewRow),
    },
    {
      name: 'preview',
      icon: 'pi pi-eye',
      title: 'צפה במסמך',
      showWhen: (row) => {
        const r = row as unknown as EditableReviewRow;
        return !r.isDetailRow && !!r.driveFileId;
      },
      action: (_event, row) => this.openPreview(row as unknown as EditableReviewRow),
    },
    {
      name: 'triage',
      icon: 'pi pi-question-circle',
      title: 'מיין — קבע מה המסמך הזה',
      isLoading: () => this.isActioning(),
      showWhen: (row) => {
        const r = row as unknown as EditableReviewRow;
        return this.canManageExpenses() && !r.isDetailRow && this.isUnidentifiedRow(r) && !this.isTriaging(r);
      },
      action: (_event, row) => this.startTriage(row as unknown as EditableReviewRow),
    },
    {
      name: 'unpair',
      icon: 'pi pi-link',
      title: 'פצל — הפרד בחזרה לחשבונית וקבלה נפרדות',
      isLoading: () => this.isActioning(),
      showWhen: (row) => {
        const r = row as unknown as EditableReviewRow;
        return this.canManageExpenses() && !r.isDetailRow && r.type !== 'tx_only' && r.documentType === 'invoice_receipt_pair';
      },
      action: (_event, row) => this.unpairRow(row as unknown as EditableReviewRow),
    },
    {
      // Replaces the old separate 'upload' action — "קשר מסמך" now opens
      // one dialog offering both "pick an existing doc_only row" and "or
      // upload a new document" (see the link-dialog p-dialog in the .html).
      name: 'link',
      icon: 'pi pi-link',
      title: 'קשר מסמך',
      showWhen: (row) => {
        const r = row as unknown as EditableReviewRow;
        return this.mode() === 'with_banking' && this.canManageExpenses() && !r.isDetailRow && r.type === 'tx_only';
      },
      action: (_event, row) => this.startLink(row as unknown as EditableReviewRow),
    },
    {
      name: 'classify-document',
      icon: 'pi pi-tag',
      title: 'סיווג',
      isLoading: () => this.isActioning(),
      showWhen: (row) => {
        const r = row as unknown as EditableReviewRow;
        return this.canManageExpenses() && !r.isDetailRow;
      },
      action: (_event, row) => this.startClassification(row as unknown as EditableReviewRow),
    },
    {
      name: 'reject',
      icon: 'pi pi-trash',
      title: 'דחה',
      isLoading: () => this.isActioning(),
      showWhen: (row) => {
        const r = row as unknown as EditableReviewRow;
        return this.canManageExpenses() && !r.isDetailRow;
      },
      action: (_event, row) => this.startReject(row as unknown as EditableReviewRow),
    },
  ];

  /** Symbol for a currency code — used in the foreign-currency sumLabel.
   *  Only the codes the rest of the app handles get short symbols; the
   *  raw code falls through (e.g. "CHF") so the user still sees what
   *  the transaction was in. */
  private currencySymbol(code: string): string {
    switch (code.toUpperCase()) {
      case 'USD': return '$';
      case 'EUR': return '€';
      case 'GBP': return '£';
      case 'ILS': return '₪';
      default:    return `${code} `;
    }
  }

  /** Hebrew label for Claude's document_type enum. Matches what the old
   *  PullDriveDocsDialog displayed in its docType column. Unknown values
   *  pass through (defensive — backend should only emit the 5 known
   *  values, but we don't want to render "(empty)" if it slips). */
  private documentTypeLabel(raw: string | null): string {
    if (!raw) return '';
    const map: Record<string, string> = {
      invoice: 'חשבונית',
      receipt: 'קבלה',
      tax_invoice_receipt: 'חשבונית מס קבלה',
      credit_invoice: 'חשבונית זיכוי',
      invoice_receipt_pair: 'חשבונית + קבלה',
      form_106: 'טופס 106',
      tax_form: 'טופס מס',
      contract: 'חוזה',
      unknown: 'לא ידוע',
    };
    return map[raw] ?? raw;
  }

  /** "סוג" column value — what produced this row: a bank/card transaction
   *  ("תנועה") or a document, in which case its OCR'd document type
   *  (falling back to "מסמך לא מזוהה" for docs the OCR pipeline didn't
   *  recognize). Replaces the old separate "מקור" source-icon column —
   *  folded the two into one now that the icon column is gone. */
  sourceTypeLabel(row: EditableReviewRow): string {
    // A manually-linked matched row (displaySource==='tx') keeps reading as
    // "תנועה" — matches the rest of its display fields (supplier/date/
    // amount, see confirmLink/mergeUploadedDocIntoRow) until the user
    // expands it to see the linked document.
    return (row.type === 'tx_only' || row.displaySource === 'tx')
      ? 'תנועה'
      : (row.documentTypeLabel || 'מסמך לא מזוהה');
  }

  // ---- Cascading dropdown handlers ------------------------------------

  subCategoriesForCategory(cat: string): CatalogRow[] {
    if (!cat) return [];
    return this.subCategoriesByCategory().get(cat) ?? [];
  }

  /**
   * D9 live-resolution preview: write one catalog row's full resolution
   * onto a review row — names + id + card law + section/account display
   * fields + mapping status + the D7 description. This is the single
   * client-side mirror of the backend's classifyReviewRow, applied on
   * every classification change so the professional columns always show
   * what approval would post.
   */
  private applyCatalogRow(row: EditableReviewRow, entry: CatalogRow): void {
    row.category = entry.category ?? '';
    row.subCategory = entry.subCategory;
    row.subCategoryId = entry.subCategoryId;
    row.vatPercent = Number(entry.vatPercent ?? 0);
    row.taxPercent = Number(entry.taxPercent ?? 0);
    row.reductionPercent = Number(entry.reductionPercent ?? 0);
    row.isEquipment = !!entry.isEquipment;
    row.sectionName = entry.sectionName ?? '';
    row.accountId = entry.accountId;
    row.accountCode = entry.accountCode ?? '';
    row.accountName = entry.accountName ?? '';
    row.accountLabel = entry.accountName ? `${entry.accountName} (${entry.accountCode})` : '';
    row.mappingStatus = entry.isPrivate
      ? 'PRIVATE'
      : entry.accountId != null && entry.approvalStatus === 'APPROVED'
        ? 'READY'
        : 'MISSING_MAPPING';
    row.mappedByAccountant = entry.ownerType === 'ACCOUNTANT';
    // D7 branch 1 — a classified row's description is always the pair.
    row.description = `${row.category}/${row.subCategory}`;
  }

  /** Clear a row's classification back to UNCLASSIFIED (keeps the picked
   *  category when `keepCategory`). */
  private clearClassification(row: EditableReviewRow, keepCategory: string): void {
    row.category = keepCategory;
    row.subCategory = '';
    row.subCategoryId = null;
    row.vatPercent = 0;
    row.taxPercent = 0;
    row.reductionPercent = 0;
    row.isEquipment = false;
    row.sectionName = '';
    row.accountId = null;
    row.accountCode = '';
    row.accountName = '';
    row.accountLabel = '';
    row.mappingStatus = 'UNCLASSIFIED';
    row.mappedByAccountant = false;
    row.description = this.documentTypeLabel(row.documentType) || 'מסמך לא מזוהה';
  }

  /** Applies to every row type, per explicit product decision — see
   *  ReviewOverrides.amount for the matched/tx_only reconciliation caveat.
   *  Kept as the one shared helper the edit dialog's Save path reuses to
   *  recompute the display sumLabel — every other per-field inline
   *  handler that used to live here (category/subCategory/card/vat/tax/
   *  date/invoiceNumber/allocationNumber/supplierId/supplier/documentType/
   *  period) moved into the edit dialog's draft handlers above, since
   *  editing only ever happens through the popup now. */
  private onAmountChange(row: EditableReviewRow, value: number): void {
    row.amount = value;
    const amt = Number(value) || 0;
    row.sumLabel = row.currency !== 'ILS'
      ? `${this.currencySymbol(row.currency)}${amt.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
      : `₪${amt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (row.currency !== 'ILS' && row.fxRateToIls != null) {
      row.ilsAmount = Number((amt * row.fxRateToIls).toFixed(2));
    } else if (row.currency === 'ILS') {
      row.ilsAmount = null;
    }
  }

  /** Options for the document-type dropdown (edit dialog) — every raw
   *  enum value the OCR pipeline can produce, labelled via the same
   *  mapping documentTypeLabel() uses for read-only display. */
  readonly documentTypeOptions: { value: string; label: string }[] = [
    'invoice', 'receipt', 'tax_invoice_receipt', 'credit_invoice',
    'invoice_receipt_pair', 'form_106', 'tax_form', 'contract', 'unknown',
  ].map(value => ({ value, label: this.documentTypeLabel(value) }));

  /** Apply `mutate` to every row that represents the same supplier as
   *  `source` (other than `source` itself).
   *
   *  Primary match: trimmed supplierId — the strongest identity signal.
   *  Fallback: when both source AND sibling have an empty supplierId,
   *  match by trimmed supplier name. Covers receipt-only vendors (דואר
   *  ישראל, supermarkets, anything without an Israeli tax ID printed on
   *  the document) — without this, every קבלה row stayed un-cascadable.
   *  The "both empty" guard prevents leaking edits between two rows
   *  with the same name but different tax IDs (those ARE different
   *  legal entities — e.g. two stores sharing a chain brand). */
  /** Derive the identity key used for the blue-highlight grouping.
   *  Matches the cascade rule: supplierId when present, otherwise the
   *  trimmed supplier name. Tagged so an empty-id row named "123" can't
   *  collide with a real supplierId "123". Returns null for tx-only rows
   *  with no merchant info at all (nothing to group by). */
  private supplierGroupKey(row: EditableReviewRow): string | null {
    const sid = row.supplierId?.trim();
    if (sid) return `id:${sid}`;
    const sname = row.supplier?.trim();
    if (sname) return `name:${sname}`;
    return null;
  }

  /** Add the row's supplier identity to the highlighted set so every row
   *  sharing the same supplier picks up the warning-background tint. */
  private markSupplierTouched(row: EditableReviewRow): void {
    const key = this.supplierGroupKey(row);
    if (!key) return;
    this.highlightedSupplierIds.update(set => {
      if (set.has(key)) return set;
      const next = new Set(set);
      next.add(key);
      return next;
    });
  }

  /** True when at least one row sharing this row's supplier identity has
   *  been touched. Drives the per-row .row-highlighted class. */
  isSupplierHighlighted(row: EditableReviewRow): boolean {
    const key = this.supplierGroupKey(row);
    if (!key) return false;
    return this.highlightedSupplierIds().has(key);
  }

  // ---- D9 status badge + approvability ---------------------------------

  /** True when the row is a D8 annual document — never an expense. */
  isAnnualRow(row: EditableReviewRow): boolean {
    return row.documentKind === 'ANNUAL_DOCUMENT';
  }

  /** True when the row is a D8 unidentified document — pending triage. */
  isUnidentifiedRow(row: EditableReviewRow): boolean {
    return row.documentKind === 'UNIDENTIFIED';
  }

  /** D9: rows with missing mapping cannot be approved; D8 annual/
   *  unidentified rows are not expenses. Only READY and PRIVATE rows pass. */
  canApprove(row: EditableReviewRow): boolean {
    if (!this.canManageExpenses()) return false;
    if (this.reviewIssue(row)) return false;
    if (row.physicalDocumentSaving || row.extractionStatus === 'issue') return false;
    if (row.type === 'tx_only' && !row.hasPhysicalDocument) return false;
    if (this.isAnnualRow(row) || this.isUnidentifiedRow(row)) return false;
    return row.mappingStatus === 'READY' || row.mappingStatus === 'PRIVATE';
  }

  hasClassification(row: EditableReviewRow): boolean {
    return row.mappingStatus === 'READY' || row.mappingStatus === 'PRIVATE';
  }

  /** Status explains readiness of the whole row, not just successful OCR. */
  reviewIssue(row: EditableReviewRow): string | null {
    if (this.isAnnualRow(row)) return 'מסמך שנתי — אינו הוצאה';
    if (this.isUnidentifiedRow(row)) return 'סוג המסמך לא זוהה';
    if (row.sourceAmountMissing) return 'חסר סכום';
    const vatError = row.documentId ? vatBreakdownError((row.documentAmounts ?? row).amount, row.documentAmounts ?? row) : null;
    if (vatError) return vatError;
    if (row.extractionStatus === 'issue') {
      if (!row.supplier?.trim()) return 'שם הספק לא זוהה במסמך';
      if (!row.date) return 'תאריך המסמך לא זוהה';
      return 'חילוץ נתוני המסמך אינו תקין — יש לפתוח את המסמך ולבדוק את הפרטים';
    }
    if (row.mappingStatus === 'MISSING_MAPPING') return 'חסר מיפוי חשבונאי';
    if (!this.hasClassification(row)) return 'חסר סיווג';
    if (row.type === 'tx_only' && !row.hasPhysicalDocument) return 'חסר מסמך';
    return null;
  }

  reviewStatusMessage(row: EditableReviewRow): string | null {
    // Server-reported failures/conflicts take precedence without blocking explicit retries.
    return row.saveError || (row.duplicateWarning ? 'ייתכן שזו הוצאה כפולה' : null) || this.reviewIssue(row);
  }

  onPhysicalDocumentChange(row: EditableReviewRow, event: Event): void {
    const input = event.target as HTMLInputElement;
    const checked = input.checked;
    // Keep the persisted value until the server acknowledges; errors need no optimistic rollback.
    input.checked = row.hasPhysicalDocument;
    this.setPhysicalDocument(row, checked);
  }

  setPhysicalDocument(row: EditableReviewRow, checked: boolean): void {
    if (!this.canManageExpenses() || this.isActioning() || row.physicalDocumentSaving ||
        row.type !== 'tx_only' || !row.slimTransactionId || this.mode() !== 'with_banking') return;
    const businessNumber = this.businessNumber();
    row.physicalDocumentSaving = true;
    row.selected = false;
    this.isActioning.set(true);
    this.bumpRows();
    this.reviewService.setPhysicalDocument(businessNumber, row.slimTransactionId, checked).pipe(
      finalize(() => {
        row.physicalDocumentSaving = false;
        this.isActioning.set(false);
        if (this.businessNumber() === businessNumber) this.bumpRows();
      }),
    ).subscribe({
      next: result => {
        if (this.businessNumber() !== businessNumber) return;
        // Also update a fresh row object if a preview finished during the request.
        this.rows.update(rows => rows.map(current => current.rowKey === row.rowKey ? {
          ...current, hasPhysicalDocument: result.hasPhysicalDocument,
          physicalDocumentSaving: false, selected: false,
        } : current));
      },
      error: () => {
        if (this.businessNumber() !== businessNumber) return;
        this.messageService.add({ key: 'br', severity: 'error', summary: 'הסימון לא נשמר',
          detail: 'לא הצלחנו לעדכן את המסמך הפיזי. יש לרענן ולנסות שוב.' });
      },
    });
  }

  /** The approve observable for a row per its type — shared by the bulk
   *  queue. Null when ids are missing. */
  private approveObsForRow(row: EditableReviewRow): import('rxjs').Observable<{ expenseId: number }> | null {
    return row.type === 'matched' && row.documentId && row.slimTransactionId
      ? this.reviewService.approveMatched(
          this.businessNumber(), row.documentId, row.slimTransactionId, this.overridesFromRow(row),
        )
      : row.type === 'doc_only' && row.documentId
        ? this.reviewService.approveDocCash(
            this.businessNumber(), row.documentId, this.overridesFromRow(row),
          )
      : row.type === 'tx_only' && row.slimTransactionId
        ? this.reviewService.approveTxNoDoc(
            this.businessNumber(), row.slimTransactionId, this.overridesFromRow(row),
          )
        : null;
  }

  // ---- Period dropdown -------------------------------------------------

  /** Special sentinel value for the "אחר" (other) option. Picking it
   *  pops a prompt where the user types a custom period label, instead
   *  of selecting from the predefined list. */
  private static readonly CUSTOM_PERIOD_SENTINEL = '__custom__';

  /**
   * Period options scoped to the row's date — 6 months forward from
   * the doc's date:
   *   - DUAL_MONTH_REPORT (bi-monthly): the bi-monthly period the date
   *     falls in, plus the next two bi-monthly periods. Year suffix
   *     auto-rolls when crossing December (e.g. row dated 23/12/2025
   *     → "11-12/2025", "1-2/2026", "3-4/2026").
   *   - MONTHLY_REPORT: 6 individual months starting from the date's
   *     month, same year wraparound rule.
   * Plus an "אחר" sentinel at the bottom so the user can type a custom
   * period for periods that don't fit the 6-month forward window
   * (back-fill into an earlier closed period, for example).
   * If row.reportPeriod was set previously to something outside the
   * generated list (manual edit on a prior open of this dialog), we
   * also include it at the top so the dropdown can re-display it.
   */
  periodOptionsForRow(row: { date: string; reportPeriod: string }): string[] {
    const opts: string[] = [];
    const date = this.parseRowDate(row.date);
    const isDual = this.vatReportingType() === VATReportingType.DUAL_MONTH_REPORT;

    if (date) {
      let month = date.getUTCMonth() + 1;
      let year = date.getUTCFullYear();
      if (isDual) {
        // Align to bi-monthly bucket start (1, 3, 5, 7, 9, 11).
        let start = month % 2 === 1 ? month : month - 1;
        for (let i = 0; i < 3; i++) {
          opts.push(`${start}-${start + 1}/${year}`);
          start += 2;
          if (start > 12) { start = 1; year++; }
        }
      } else {
        for (let i = 0; i < 6; i++) {
          opts.push(`${month}/${year}`);
          month++;
          if (month > 12) { month = 1; year++; }
        }
      }
    } else {
      // No date — fall back to the current calendar year's first period
      // so the dropdown still has something to pick. Edge case (tx_only
      // rows with a missing cache.transactionDate).
      const year = new Date().getFullYear();
      opts.push(isDual ? `1-2/${year}` : `1/${year}`);
    }

    // Preserve any prior custom period that isn't in the generated set
    // so the select still has a valid selected value to render.
    if (row.reportPeriod && !opts.includes(row.reportPeriod)) {
      opts.unshift(row.reportPeriod);
    }
    opts.push(ReportReviewPage.CUSTOM_PERIOD_SENTINEL);
    return opts;
  }

  /** Display label for an option — "אחר" for the sentinel, the option
   *  string verbatim for everything else. Template binds via this so
   *  the underlying value stays a sentinel until the user picks it. */
  periodOptionLabel(opt: string): string {
    return opt === ReportReviewPage.CUSTOM_PERIOD_SENTINEL ? 'אחר' : opt;
  }

  /** Open the "אחר" dialog for the edit dialog's current draft, prefilled
   *  with its current period. Only ever reached from inside the edit
   *  dialog now (see (customPeriodRequested) wiring) — all other editing
   *  moved into the popup, so there's no longer a bare-row caller. */
  openCustomPeriod(): void {
    const draft = this.editDraft();
    if (!draft) return;
    this.customPeriodValue.set(draft.reportPeriod ?? '');
    this.customPeriodVisible.set(true);
  }

  /** User pressed cancel / clicked X / pressed Escape on the custom-period
   *  dialog. Discard input; the draft's period is untouched. */
  cancelCustomPeriod(): void {
    this.customPeriodVisible.set(false);
    this.customPeriodValue.set('');
  }

  /** User confirmed — write the typed period onto the edit dialog's
   *  draft (not the row — same draft/cancel semantics as every other
   *  field in the popup) and mark it overridden. Empty/whitespace-only
   *  input is treated as cancel. */
  confirmCustomPeriod(): void {
    const value = this.customPeriodValue().trim();
    if (!value) {
      this.cancelCustomPeriod();
      return;
    }
    this.editDraft.update(d => d && ({ ...d, reportPeriod: value, reportPeriodOverridden: true }));
    this.customPeriodVisible.set(false);
    this.customPeriodValue.set('');
  }

  /** YYYY-MM-DD → Date in UTC. Returns null on bad/missing input. */
  private parseRowDate(date: string): Date | null {
    if (!date) return null;
    const [yStr, mStr, dStr] = date.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    if (!y || !m || !d) return null;
    return new Date(Date.UTC(y, m - 1, d));
  }

  private yearOfRow(row: EditableReviewRow): number {
    const fromDate = Number((row.date || '').split('-')[0]);
    if (fromDate) return fromDate;
    const fromPeriod = Number((row.reportPeriod || '').split('/').pop());
    return fromPeriod || new Date().getFullYear();
  }

  private derivePeriod(date: string): string {
    if (!date) return '';
    const [yStr, mStr] = date.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    if (!year || !month || month < 1 || month > 12) return '';
    if (this.vatReportingType() === VATReportingType.DUAL_MONTH_REPORT) {
      const start = month % 2 === 1 ? month : month - 1;
      return `${start}-${start + 1}/${year}`;
    }
    return `${month}/${year}`;
  }

  // ---- Row actions -----------------------------------------------------

  approveMatched(row: EditableReviewRow): void {
    if (!row.documentId || !row.slimTransactionId) return;
    this.runAction(row, this.reviewService.approveMatched(
      this.businessNumber(), row.documentId, row.slimTransactionId, this.overridesFromRow(row),
    ), 'אישור השורה נכשל');
  }

  approveDocCash(row: EditableReviewRow): void {
    if (!row.documentId) return;
    this.runAction(row, this.reviewService.approveDocCash(
      this.businessNumber(), row.documentId, this.overridesFromRow(row),
    ), 'אישור המסמך נכשל');
  }

  approveTxNoDoc(row: EditableReviewRow): void {
    if (!row.slimTransactionId) return;
    this.runAction(row, this.reviewService.approveTxNoDoc(
      this.businessNumber(), row.slimTransactionId, this.overridesFromRow(row),
    ), 'אישור התנועה ללא מסמך נכשל');
  }

  startClassification(row: EditableReviewRow): void {
    if ((!row.documentId && !row.slimTransactionId) || this.isActioning() || !this.canManageExpenses()) return;
    this.classifyingRow.set(row);
  }

  cancelClassification(): void {
    if (this.isActioning()) return;
    this.classifyingRow.set(null);
  }

  classifyForAnnualReport(): void {
    const row = this.classifyingRow();
    if (!row || this.isActioning() || !this.canManageExpenses()) return;
    this.classifyingRow.set(null);
    const request = row.type === 'tx_only'
      ? this.reviewService.routeTx(this.businessNumber(), row.slimTransactionId!, 'annual')
      : this.reviewService.fileDoc(row.documentId!);
    this.runAction(row, request, 'השיוך לדוח השנתי נכשל');
  }

  classifyForLater(): void {
    const row = this.classifyingRow();
    if (!row || this.isActioning() || !this.canManageExpenses()) return;
    this.classifyingRow.set(null);
    const request = row.type === 'tx_only'
      ? this.reviewService.routeTx(this.businessNumber(), row.slimTransactionId!, 'deferred')
      : this.reviewService.archiveDoc(row.documentId!);
    this.runAction(row, request, 'העברה לטיפול בהמשך נכשלה');
  }

  startReject(row: EditableReviewRow): void {
    if (this.isActioning() || this.isLoading() || !this.canManageExpenses()) return;
    if (row.type !== 'tx_only' && !row.documentId) return;
    if (row.type !== 'doc_only' && !row.slimTransactionId) return;
    this.rejectionReason.set('');
    this.rejectingRow.set(row);
  }

  cancelReject(): void {
    if (this.isActioning()) return;
    this.rejectingRow.set(null);
    this.rejectionReason.set('');
  }

  confirmReject(): void {
    const row = this.rejectingRow();
    if (!row || this.isActioning() || !this.canManageExpenses()) return;
    if (row.type !== 'tx_only' && !row.documentId) return;
    if (row.type !== 'doc_only' && !row.slimTransactionId) return;
    const reason = this.rejectionReason().trim() || null;
    const request = row.type === 'matched'
      ? this.reviewService.rejectMatched(this.businessNumber(), row.documentId!, row.slimTransactionId!, reason)
      : row.type === 'tx_only'
        ? this.reviewService.rejectTx(this.businessNumber(), row.slimTransactionId!)
        : this.reviewService.deleteDoc(row.documentId!, reason);
    this.runAction(
      row,
      request,
      'דחיית ההוצאה נכשלה',
      () => {
        this.rejectingRow.set(null);
        this.rejectionReason.set('');
        this.rows.update(rs => rs.filter(r => r !== row));
        this.adjustCount(row.type, -1);
      },
    );
  }

  /** "פצל" on an invoice_receipt_pair row — splits the pair back into
   *  two separate rows. After success, the receipt reverts to plain
   *  RECEIPT and the invoice re-appears as a doc_only row on the next
   *  preview. We drop the current row from the local set (relies on a
   *  fresh preview to bring the split halves back in correctly). */
  unpairRow(row: EditableReviewRow): void {
    if (!row.documentId) return;
    this.runAction(
      row,
      this.reviewService.unpair(row.documentId),
      'פיצול הזוג נכשל',
    );
  }

  /**
   * "העלה מסמך" on a tx_only row — the hidden file input fires this on
   * change. We POST the file to the backend which uploads to Drive, runs
   * Claude, persists the extracted_document row, and auto-links it to
   * this slim transaction. On success we drop the row (preview re-fetch
   * is left to the next dialog open — same pattern as approve actions).
   *
   * Synchronous OCR on the backend can take 5-10s; the row picks up the
   * standard `saveStatus='pending'` overlay during the wait. Reset the
   * file input afterward so picking the SAME file twice still triggers
   * the change event (otherwise the browser dedups it).
   */
  onUploadDocForTx(row: EditableReviewRow, input: HTMLInputElement): void {
    const file = input.files?.[0];
    if (!file) return;
    if (!row.slimTransactionId) {
      input.value = '';
      return;
    }
    const targetBusiness=this.businessNumber();
    this.runAction(
      row,
      this.reviewService.uploadDocToTx(targetBusiness, row.slimTransactionId, file),
      'העלאת המסמך וקישורו לתנועה נכשלה',
      (doc) => {if(this.businessNumber()===targetBusiness)this.mergeUploadedDocIntoRow(row, doc as UploadDocToTxResponse);},
    );
    // Clear so a re-pick of the same filename still fires `change`.
    input.value = '';
  }

  /** Success path for onUploadDocForTx — same "synthesize a matched row
   *  in-place" idea as confirmLink, mirrored via buildMatchedRow. The
   *  tx_only row is the classificationBase — matches confirmLink now too
   *  (D9 classification is tx-wins for every matched row), and here it's
   *  doubly right since the doc was just OCR'd and never went through the
   *  preview's classifyReviewRow pass at all. Also closes the link dialog:
   *  `linkingRow()` matches by slimTransactionId, which the merged row
   *  keeps, so without this the dialog would stay open showing a
   *  now-matched row as if it were still tx_only. */
  private mergeUploadedDocIntoRow(txRow: EditableReviewRow, doc: UploadDocToTxResponse): void {
    // classificationBase is already txRow here — the display fields
    // (supplier/date/amount/sumLabel/currency/ilsAmount) are already
    // tx-primary without needing an explicit override — displaySource is
    // set for consistency/readability with confirmLink.
    const merged = this.buildMatchedRow(txRow, {
      rowKey: `matched:${doc.documentId}:${txRow.slimTransactionId}`,
      displaySource: 'tx',
      documentId: doc.documentId,
      documentAmounts: {
            amount: Number(doc.amount ?? 0), currency: doc.currency ?? 'ILS',
            ilsAmount: doc.ilsAmount ?? null, fxRateToIls: doc.fxRateToIls ?? null,
            documentVatAmount: doc.documentVatAmount ?? null,
            vatTaxableBase: doc.vatTaxableBase ?? null, vatExemptAmount: doc.vatExemptAmount ?? null,
          },
      driveFileId: doc.driveFileId,
      driveFileName: doc.driveFileName,
      invoiceNumber: doc.invoiceNumber ?? '',
      allocationNumber: doc.allocationNumber ?? '',
      documentType: doc.documentType,
      extractionStatus: doc.extractionStatus,
      documentTypeLabel: this.documentTypeLabel(doc.documentType),
    });
    // Replace in place at txRow's own index — see confirmLink for why
    // filter+concat (pushing to the end) was wrong.
    this.rows.update(rs => rs.map(r => r === txRow ? merged : r));
    this.adjustCount('matched', 1);
    this.adjustCount('tx_only', -1);
    this.cancelLink();
  }

  /** Common per-row action wrapper — marks row pending, fires the call,
   *  and on success either drops the row (default) or hands the response
   *  to `onSuccess` for a custom merge (e.g. onUploadDocForTx synthesizing
   *  a matched row instead of just removing the tx_only row). Surfaces
   *  errors on failure either way. */
  private runAction(
    row: EditableReviewRow,
    obs$: import('rxjs').Observable<unknown>,
    errPrefix: string,
    onSuccess?: (result: unknown) => void,
  ): void {
    if (this.isActioning() || row.saveStatus === 'pending') return;
    row.saveStatus = 'pending';
    this.isActioning.set(true);
    this.bumpRows();
    obs$
      .pipe(
        catchError(err => {
          // Soft duplicates surface inline (no error toast); everything
          // else is a real failure and gets the toast.
          const soft = this.applySaveFailure(row, err, errPrefix);
          if (!soft) {
            this.messageService.add({
              severity: 'error', summary: 'שגיאה', detail: row.saveError ?? errPrefix, life: 5000, key: 'br',
            });
          }
          return EMPTY;
        }),
        finalize(() => this.isActioning.set(false)),
      )
      .subscribe((result) => {
        if (onSuccess) {
          onSuccess(result);
        } else {
          this.rows.update(rs => rs.filter(r => r !== row));
          this.adjustCount(row.type, -1);
        }
        this.maybeAutoClose();
      });
  }

  /**
   * Shared save/approve failure handler. The backend's two-tier duplicate
   * guard returns `code: 'DUPLICATE_WARNING'` for a soft duplicate (same
   * supplier/sum/date, but a different or missing document number) — that
   * row stays visible with an inline "save anyway / skip" prompt rather
   * than a plain failure. Any other error (including the hard
   * `DUPLICATE_EXACT` block) is a normal failure. Returns true when the
   * row was put into the soft-duplicate state.
   */
  private applySaveFailure(
    row: EditableReviewRow,
    err: any,
    fallback: string,
  ): boolean {
    row.saveStatus = 'failed';
    row.saveError = err?.error?.message ?? err?.message ?? fallback;
    row.duplicateWarning = err?.error?.code === 'DUPLICATE_WARNING';
    this.bumpRows();
    return row.duplicateWarning;
  }

  /** "שמור בכל זאת" on a soft-duplicate row — acknowledge the warning and
   *  retry the approve. overridesFromRow now carries acknowledgeDuplicate,
   *  so the backend skips the soft block (the hard block still applies). */
  confirmSaveAnyway(row: EditableReviewRow): void {
    if (this.isActioning() || row.saveStatus === 'pending') return;
    row.acknowledgeDuplicate = true;
    row.duplicateWarning = false;
    row.saveError = null;
    row.saveStatus = null;
    this.bumpRows();
    if (row.type === 'matched') this.approveMatched(row);
    else if (row.type === 'doc_only') this.approveDocCash(row);
    else if (row.type === 'tx_only') this.approveTxNoDoc(row);
  }

  /** "דלג" on a soft-duplicate row — clear the warning and leave the row
   *  in the table un-approved. The user chose not to save this one. */
  dismissDuplicate(row: EditableReviewRow): void {
    row.duplicateWarning = false;
    row.acknowledgeDuplicate = false;
    row.saveError = null;
    row.saveStatus = null;
    this.bumpRows();
  }

  // ---- Link flow -------------------------------------------------------

  startLink(row: EditableReviewRow): void {
    if (!row.slimTransactionId) return;
    this.linkingTxId.set(row.slimTransactionId);
    this.selectedDocForLink.set(null);
  }

  cancelLink(): void {
    this.linkingTxId.set(null);
    this.selectedDocForLink.set(null);
  }

  confirmLink(row: EditableReviewRow): void {
    const docId = this.selectedDocForLink();
    if (!docId || !row.slimTransactionId) {
      this.messageService.add({
        severity: 'warn', summary: 'לא נבחר מסמך',
        detail: 'יש לבחור מסמך מהרשימה', life: 4000, key: 'br',
      });
      return;
    }
    if (this.isActioning()) return;
    this.isActioning.set(true);

    this.reviewService.linkDocToTx(this.businessNumber(), docId, row.slimTransactionId)
      .pipe(
        catchError(err => {
          const detail = err?.error?.message ?? err?.message ?? 'קישור המסמך לתנועה נכשל';
          this.messageService.add({ severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'br' });
          return EMPTY;
        }),
        finalize(() => this.isActioning.set(false)),
      )
      .subscribe(() => {
        // Optimistic: replace the doc_only + tx_only rows with a synthesized
        // matched row in-place. Avoids a full preview re-fetch (which would
        // re-run inbox OCR).
        const txRow = row;
        const docRow = this.rows().find(r => r.type === 'doc_only' && r.documentId === docId);
        if (!docRow) return;
        // classificationBase is now txRow — D9 classification (category/
        // subCategory/vatPercent/taxPercent/mappingStatus/description/
        // accountLabel/...) is tx-wins for every matched row, manual link
        // included (see classifyReviewRow on the backend). txRow already
        // carries its own tx-sourced classification from when it was a
        // tx_only row in this same preview, so this is just "keep what's
        // already there" — nothing to recompute client-side. Only the
        // document's identity/evidence fields (never tx-derived) are
        // overridden here; supplier/date/amount/sumLabel/currency/ilsAmount
        // are already txRow's own (displaySource: 'tx' — separate axis,
        // governs display only, not classification).
        const merged = this.buildMatchedRow(txRow, {
          rowKey: `matched:${docRow.documentId}:${txRow.slimTransactionId}`,
          slimTransactionId: txRow.slimTransactionId,
          displaySource: 'tx',
          documentId: docRow.documentId,
          documentAmounts: {
            amount: Number(docRow.amount ?? 0), currency: docRow.currency ?? 'ILS',
            ilsAmount: docRow.ilsAmount ?? null, fxRateToIls: docRow.fxRateToIls ?? null,
            documentVatAmount: docRow.documentVatAmount ?? null,
            vatTaxableBase: docRow.vatTaxableBase ?? null, vatExemptAmount: docRow.vatExemptAmount ?? null,
          },
          driveFileId: docRow.driveFileId,
          driveFileName: docRow.driveFileName,
          invoiceNumber: docRow.invoiceNumber,
          allocationNumber: docRow.allocationNumber,
          documentType: docRow.documentType,
          extractionStatus: docRow.extractionStatus,
          documentTypeLabel: docRow.documentTypeLabel,
        });
        // Replace in place at txRow's own index (not filter+concat, which
        // pushed the merged row to the end of the table — jarring after
        // linking, since the row visually "jumps" away from where the
        // user was just looking). docRow simply drops out of the list.
        this.rows.update(rs => rs
          .filter(r => r !== docRow)
          .map(r => r === txRow ? merged : r),
        );
        this.counts.update(c => ({
          matched: c.matched + 1,
          docOnly: c.docOnly - 1,
          txOnly: c.txOnly - 1,
        }));
        this.linkingTxId.set(null);
        this.selectedDocForLink.set(null);
      });
  }

  // ---- D8 triage flow (UNIDENTIFIED rows) -------------------------------

  /** Used to expose triagingRowKey state into the template. */
  isTriaging(row: EditableReviewRow): boolean {
    return this.triagingRowKey() === row.rowKey;
  }

  startTriage(row: EditableReviewRow): void {
    this.triagingRowKey.set(row.rowKey);
  }

  cancelTriage(): void {
    this.triagingRowKey.set(null);
  }

  /** "קבע כחשבונית הוצאה" / "קבע כמסמך שנתי" — the human decides what an
   *  UNIDENTIFIED document actually is (D8). Patches documentKind in place
   *  rather than re-running loadPreview(), which would re-trigger inbox OCR
   *  for every pending document — same reasoning as confirmLink above. Once
   *  documentKind flips off UNIDENTIFIED, isUnidentifiedRow(row) goes false
   *  and the row picks up its normal edit/classify/approve actions (an
   *  EXPENSE_INVOICE row) or renders as an inert annual-document badge row
   *  (ANNUAL_DOCUMENT — filed separately from the annual-report page). */
  confirmTriage(row: EditableReviewRow, documentKind: 'EXPENSE_INVOICE' | 'ANNUAL_DOCUMENT'): void {
    if (!row.documentId || this.isActioning()) return;
    this.isActioning.set(true);

    this.reviewService.setDocKind(row.documentId, documentKind)
      .pipe(
        catchError(err => {
          const detail = err?.error?.message ?? err?.message ?? 'סיווג המסמך נכשל';
          this.messageService.add({ severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'br' });
          return EMPTY;
        }),
        finalize(() => this.isActioning.set(false)),
      )
      .subscribe(() => {
        row.documentKind = documentKind;
        this.triagingRowKey.set(null);
        this.bumpRows();
      });
  }

  // ---- Helpers ---------------------------------------------------------

  private overridesFromRow(row: EditableReviewRow): ReviewOverrides {
    const amounts = row.documentAmounts ?? row;
    return {
      // D1/Phase 6.1: the id wins over the name pair in the backend's
      // resolution — sent whenever the row's classification is a concrete
      // catalog row (always, except UNCLASSIFIED free-text leftovers).
      subCategoryId: row.subCategoryId ?? undefined,
      category: row.category,
      subCategory: row.subCategory,
      vatPercent: row.vatPercent,
      taxPercent: row.taxPercent,
      isEquipment: row.isEquipment,
      // Only send a period override when the user actually picked one —
      // otherwise the backend recomputes from date + business cadence.
      reportPeriod: row.reportPeriodOverridden ? row.reportPeriod : undefined,
      acknowledgeDuplicate: row.acknowledgeDuplicate,
      invoiceNumber: row.invoiceNumber || undefined,
      allocationNumber: row.allocationNumber || undefined,
      supplierId: row.supplierId || undefined,
      supplier: row.supplier || undefined,
      documentType: row.documentType || undefined,
      date: row.date || undefined,
      amount: amounts.amount,
      currency: amounts.currency,
      ...(row.documentId ? {
        documentVatAmount: amounts.documentVatAmount,
        vatTaxableBase: amounts.vatTaxableBase,
        vatExemptAmount: amounts.vatExemptAmount,
      } : {}),
    };
  }

  /** Trigger signal update without mutating shape — needed when in-row
   *  edits should refresh derived computeds + the generic-table view. */
  private bumpRows(): void {
    this.rows.update(rs => [...rs]);
  }

  private adjustCount(type: EditableReviewRow['type'], delta: number): void {
    this.counts.update(c => ({
      matched: type === 'matched' ? c.matched + delta : c.matched,
      docOnly: type === 'doc_only' ? c.docOnly + delta : c.docOnly,
      txOnly: type === 'tx_only' ? c.txOnly + delta : c.txOnly,
    }));
  }

  private maybeAutoClose(): void {
    if (this.isLoading() || this.hasAnyRows()) return;
    this.onClose();
  }

  subtitleText(): string {
    const m = this.mode();
    if (!m) return '';
    const c = this.counts();
    if (m === 'documents_only') {
      return `סקירה של ${c.docOnly} מסמכים`;
    }
    return `סקירה של ${this.rows().length} פריטים — ${c.matched} מקושרים, ${c.docOnly} מסמכים בלבד, ${c.txOnly} תנועות בלבד`;
  }

  // ---- Per-row row-class for generic-table tinting --------------------

  /** Row tinting is no longer driven by row type (matched/doc/tx are
   *  distinguished by the status-column icon now, not by background).
   *  The only color the row picks up is a warning-yellow when the user
   *  has touched a category/sub-category on any row sharing this row's
   *  supplierId — useful for tracking "which suppliers am I working on"
   *  across a long table. Failure/pending overlays still apply. */
  rowClassFn = (row: IRowDataTable): string => {
    const r = row as unknown as EditableReviewRow;
    const classes: string[] = [];
    if (r.isDetailRow) classes.push('row-detail');
    if (this.isSupplierHighlighted(r)) classes.push('row-highlighted');
    if (r.saveStatus === 'failed') classes.push('row-error');
    if (r.saveStatus === 'pending') classes.push('row-pending');
    return classes.join(' ');
  };

  // ---- Columns builder -------------------------------------------------

  /** Cache so generic-table doesn't see a new array reference on every
   *  CD cycle. Same pattern PullDriveDocsDialog uses. Keyed by view mode —
   *  the D9 toggle swaps the whole column set. */
  private columnsCache: {
    mode: ReviewViewMode;
    exempt: boolean;
    tpls: TemplateRef<any>[];
    cols: IColumnDataTable<string, string>[];
  } | null = null;

  recognizedTotals(row: EditableReviewRow) {
    const classified = this.hasClassification(row);
    const amounts = row.documentAmounts ?? row;
    const grossIls = !classified || row.sourceAmountMissing ? null : amounts.currency === 'ILS' ? amounts.amount
      : row.transactionIlsConversionMissing ? null : amounts.ilsAmount;
    return reviewRecognizedTotals(
      grossIls, row.vatPercent, row.taxPercent,
      this.vatRatesByYear()[Number(row.date.slice(0, 4))],
      isExemptBusinessType(this.reviewBusiness()?.businessType),
      amounts.documentVatAmount == null ? null : amounts.currency === 'ILS' ? amounts.documentVatAmount
        : amounts.ilsAmount == null || !amounts.amount ? null
          : Math.round(amounts.documentVatAmount * amounts.ilsAmount / amounts.amount * 100) / 100,
    );
  }

  reviewMenuActions(row: IRowDataTable): IGenericTableAction[] {
    return this.reviewRowActions.filter(action => !action.showWhen || action.showWhen(row));
  }

  runReviewMenuAction(action: IGenericTableAction, row: IRowDataTable): void {
    if (action.isLoading?.() || (action.showWhen && !action.showWhen(row))) return;
    action.action(null, row);
  }

  /**
   * D9 column sets — one screen, two view modes.
   *
   * Regular (client language): checkbox · supplier · doc-type/source
   *   ("סוג" — folds in what used to be a separate source icon: "תנועה"
   *   for tx_only, the OCR'd document type otherwise) · date · sum ·
   *   classification · recognized percentages · period · document status.
   *   Approval errors and duplicate warnings are displayed in the supplier cell.
   *
   * Professional (accountant language): checkbox · supplier · doc-type ·
   *   doc-number · date · DESCRIPTION (single D7 column replacing the
   *   category/sub pair) · sum · SECTION · ACCOUNT (card picker — grouped by
   *   section; picking a card IS the classification) · vat% · tax% ·
   *   depreciation% · period. Percents are read-only here — they are the
   *   card's law (D1).
   */
  buildColumns(
    selectCellTpl: TemplateRef<any>,
    classificationCellTpl: TemplateRef<any>,
    recognizedPercentCellTpl: TemplateRef<any>,
    rowActionsCellTpl: TemplateRef<any>,
    documentStatusCellTpl: TemplateRef<any>,
    cardCellTpl: TemplateRef<any>,
    periodCellTpl: TemplateRef<any>,
    supplierCellTpl: TemplateRef<any>,
    vatPercentCellTpl: TemplateRef<any>,
    taxPercentCellTpl: TemplateRef<any>,
    dateCellTpl: TemplateRef<any>,
    amountCellTpl: TemplateRef<any>,
    invoiceNumberCellTpl: TemplateRef<any>,
    docTypeCellTpl: TemplateRef<any>,
  ): IColumnDataTable<string, string>[] {
    const mode = this.viewMode();
    const exempt = this.isExemptBusiness();
    const tpls = [
      selectCellTpl, classificationCellTpl, recognizedPercentCellTpl, rowActionsCellTpl, documentStatusCellTpl, cardCellTpl, periodCellTpl,
      supplierCellTpl,
      vatPercentCellTpl, taxPercentCellTpl, dateCellTpl, amountCellTpl,
      invoiceNumberCellTpl, docTypeCellTpl,
    ];
    if (
      this.columnsCache &&
      this.columnsCache.mode === mode &&
      this.columnsCache.exempt === exempt &&
      tpls.every((t, i) => this.columnsCache!.tpls[i] === t)
    ) {
      return this.columnsCache.cols;
    }

    // Widths bumped from the original (input-box-sized) values — locked
    // cells now render at .data-text's `large` font-size (see the .scss),
    // which needs more room per column than the old 0.78rem inputs did.
    const shared = {
      select:   { name: 'selected', value: '', cellTemplate: selectCellTpl, width: '50px' },
      supplier: { name: 'supplier', value: 'ספק', cellTemplate: supplierCellTpl, width: '250px' },
      docType:  { name: 'documentTypeLabel', value: 'סוג', cellTemplate: docTypeCellTpl, width: '160px' },
      invoice:  { name: 'invoiceNumber', value: 'מס׳ חשבונית', cellTemplate: invoiceNumberCellTpl, width: '220px' },
      date:     { name: 'date', value: 'תאריך', cellTemplate: dateCellTpl, width: '145px' },
      sum:      { name: 'sumLabel', value: 'סכום', cellTemplate: amountCellTpl, width: '130px' },
      period:   { name: 'reportPeriod', value: 'תקופה', cellTemplate: periodCellTpl, width: '125px' },
      vatPercent: { name: 'vatPercent', value: '% מע״מ', cellTemplate: vatPercentCellTpl, width: '100px' },
      taxPercent: { name: 'taxPercent', value: '% מס',   cellTemplate: taxPercentCellTpl, width: '100px' },
    };

    const cols: IColumnDataTable<string, string>[] =
      mode === 'regular'
        ? [
            { ...shared.select, width: '84px' },
            // Exempt view keeps its left-hand controls at fixed widths. Only
            // descriptive columns share the remaining space on wide screens.
            { ...shared.supplier, width: exempt ? 'calc((100% - 460px) * .46)' : '260px' },
            { ...shared.date, width: exempt ? 'calc((100% - 460px) * .18)' : '120px' },
            { ...shared.sum, width: exempt ? 'calc((100% - 460px) * .16)' : '116px' },
            { name: 'category', value: 'סיווג', cellTemplate: classificationCellTpl, width: exempt ? 'calc((100% - 460px) * .20)' : '126px' },
            { name: 'vatPercent', value: exempt ? 'מוכר למס' : 'סה״כ מוכר', cellTemplate: recognizedPercentCellTpl, width: exempt ? '136px' : '172px' },
            ...(!exempt ? [{ ...shared.period, width: '108px' }] : []),
            { name: 'documentStatus', value: 'סטטוס', cellTemplate: documentStatusCellTpl, width: '180px' },
            { name: 'rowActions', value: '', cellTemplate: rowActionsCellTpl, width: '60px' },
          ]
        : [
            shared.select,
            shared.supplier,
            shared.docType,
            shared.invoice,
            shared.date,
            // D7 — the single classification column of the professional view.
            // Widened (190px → 260px) — at 190px the clipped text sat right
            // up against the sum column with no visual breathing room.
            { name: 'description', value: 'תיאור', width: '260px' },
            shared.sum,
            // sectionName (חתך) dropped from the table — it's not an
            // independent field, just a display label derived from
            // whichever card is picked (see accountLabel below); showing
            // it as its own column implied it was separately editable.
            { name: 'accountLabel', value: 'כרטיס', cellTemplate: cardCellTpl, width: '220px' },
            ...(!exempt ? [shared.vatPercent] : []),
            shared.taxPercent,
            // Read-only — derived from the chosen card/sub_category's
            // accounting law (D1); the backend has no override slot for it.
            { name: 'reductionPercent', value: '% פחת', width: '80px' },
            ...(!exempt ? [shared.period] : []),
          ];

    this.columnsCache = { mode, exempt, tpls, cols };
    return cols;
  }

  /** Checkbox template handler — the select column is a cellTemplate now
   *  (not FormTypes.CHECKBOX) so non-approvable rows can render a DISABLED
   *  box per D9. */
  onRowSelectedChange(row: EditableReviewRow, checked: boolean): void {
    row.selected = checked;
    this.bumpRows();
  }

  /** Count of rows the user wants in the bulk approve. Drives the footer
   *  button's label + disabled state. */
  selectedCount = computed<number>(() =>
    this.rows().filter(r => r.selected).length,
  );

  /** "Select all" toggle for the footer. Updates every APPROVABLE row's
   *  selected flag in one signal write — non-approvable rows (missing
   *  mapping, annual, unidentified, unclassified) stay unchecked (D9). */
  toggleAll(checked: boolean): void {
    this.rows.update(rs => rs.map(r =>
      this.canApprove(r) ? { ...r, selected: checked } : { ...r, selected: false },
    ));
  }

  /** Rows eligible for the bulk queue — drives "בחר הכל" checked state. */
  approvableCount = computed<number>(() =>
    this.rows().filter(r => this.canApprove(r)).length,
  );

  /**
   * Bulk-approve all checked rows. Each row's approve flavor depends on
   * its type:
   *   matched  → approveMatched  (commits doc + tx as one Expense)
   *   doc_only → approveDocCash  (cash-receipt path)
   *   tx_only  → approveTxNoDoc  ("no doc needed")
   *
   * Run sequentially via a recursive runner — parallel would be faster
   * but each approve does a DB transaction and an Expense insert, so
   * back-pressure helps avoid lock contention on the slim_transactions
   * / extracted_document tables. Each success drops its row from the
   * table; failures stay visible with `saveStatus='failed'` and the
   * backend's error message in the row's `saveError` field.
   */
  bulkApproveSelected(): void {
    const queue = this.rows().filter(r =>
      r.selected && r.saveStatus !== 'pending' && this.canApprove(r),
    );
    if (queue.length === 0) {
      this.messageService.add({
        severity: 'warn',
        summary: 'לא נבחר',
        detail: 'יש לסמן לפחות שורה אחת לאישור',
        life: 4000,
        key: 'br',
      });
      return;
    }
    if (this.isActioning()) return;

    this.runBulkQueue(queue, 0, { succeeded: 0, failed: 0 });
  }

  private runBulkQueue(
    queue: EditableReviewRow[],
    idx: number,
    stats: { succeeded: number; failed: number },
  ): void {
    if (idx >= queue.length) {
      this.isActioning.set(false);
      this.reportBulkApproveResult(stats);
      this.maybeAutoClose();
      return;
    }
    const row = queue[idx];
    this.isActioning.set(true);
    const obs$ = this.approveObsForRow(row);

    if (!obs$) {
      // Missing ids — should never happen for a well-formed row, but skip
      // gracefully rather than abort the whole queue.
      this.runBulkQueue(queue, idx + 1, stats);
      return;
    }

    row.saveStatus = 'pending';
    this.bumpRows();
    obs$
      .pipe(
        catchError(err => {
          // Soft duplicates leave the row in place with an inline prompt;
          // hard failures keep the row flagged. Either way the queue moves
          // on to the next selected row.
          this.applySaveFailure(row, err, 'אישור השורה נכשל');
          stats.failed++;
          return EMPTY;
        }),
      )
      .subscribe({
        next: () => {
          this.rows.update(rs => rs.filter(r => r !== row));
          this.adjustCount(row.type, -1);
          stats.succeeded++;
        },
        complete: () => this.runBulkQueue(queue, idx + 1, stats),
      });
  }

  /**
   * QA feedback (2026-07-14): a partial batch approve that leaves rows
   * behind (e.g. one the user didn't check) looked "stuck" — rows just
   * silently vanished, then the dialog sat there with a disabled button
   * and no confirmation anything happened. maybeAutoClose only closes when
   * the table is completely empty (correct — rows can remain because real
   * triage work is still needed, not just because of this batch), so this
   * fills the gap with an explicit summary instead of auto-closing over
   * genuine remaining work.
   */
  private reportBulkApproveResult(stats: { succeeded: number; failed: number }): void {
    if (!this.hasAnyRows()) return; // dialog is about to auto-close — no need to toast
    if (stats.succeeded === 0 && stats.failed === 0) return;

    const remaining = this.rows().length;
    const parts: string[] = [];
    if (stats.succeeded > 0) parts.push(`אושרו ${stats.succeeded} הוצאות`);
    if (stats.failed > 0) parts.push(`${stats.failed} נכשלו — ראה פירוט בטבלה`);
    parts.push(`נותרו ${remaining} שורות לטיפול`);

    this.messageService.add({
      severity: stats.failed > 0 ? 'warn' : 'success',
      summary: 'האישור הסתיים',
      detail: parts.join(', '),
      life: 6000,
      key: 'br',
    });
  }

  /** Used to expose row.linkingTxId state into the template. */
  isLinking(row: EditableReviewRow): boolean {
    return this.linkingTxId() === row.slimTransactionId;
  }
}
