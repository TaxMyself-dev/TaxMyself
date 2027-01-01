import { isValidIsraeliId } from 'src/app/shared/israeli-id';
import { allocationFeedback, allocationError } from 'src/app/services/allocation-feedback';
import { draftLineReady, draftPaymentReady } from './document-draft-readiness';
import { ConnectedPosition } from '@angular/cdk/overlay';
import { MenuButtonItem } from '../../components/menu-button/menu-button.model';
import { DocumentWorkspaceStore, DocumentWorkspaceState } from './document-workspace-state';
import { TransferDetails, transferFields, allOrNoTransferDetails, sameTransferDetails, sameTransferField, transferBankOptions } from '../../shared/transfer-details';
import { writePdfPreviewStatus } from '../../services/pdf-preview-tab';
import { Component, computed, inject, OnDestroy, OnInit, DoCheck, HostListener, signal } from '@angular/core';
import { AbstractControl, FormBuilder, FormControl, FormGroup, ValidationErrors, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { ConfirmationService, ConfirmEventType, MenuItem, MessageService } from 'primeng/api';
import { DialogService, DynamicDialogRef } from 'primeng/dynamicdialog';
import { catchError, defer, EMPTY, finalize, firstValueFrom, from, map, mergeMap, of, Subscription, tap } from 'rxjs';
import { AddClientComponent } from 'src/app/components/add-client/add-client.component';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';
import { DocSuccessDialogComponent } from 'src/app/components/create-doc-success-dialog/create-doc-success-dialog.component';
import { AuthService } from 'src/app/services/auth.service';
import { DocumentsService } from 'src/app/services/documents.service';
import { FilesService } from 'src/app/services/files.service';
import { GenericService } from 'src/app/services/generic.service';
import {
  ShaamService, AllocationDraft, incompleteNotice, receiptNotice,
  SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED,
} from 'src/app/services/shaam.service';
import { BusinessStatus, BusinessType, fieldLineDocName, fieldLineDocValue, FieldsCreateDocName, FieldsCreateDocValue, FormTypes, getAllocationNumberThreshold, inputsSize, isExemptBusinessType, paymentMethodOptions, vatOptions, VatType } from 'src/app/shared/enums';
import { Business, ICreateDocField, IDocIndexes, ISettingDoc, ITotals, IUserData } from 'src/app/shared/interface';
import { bankOptionsList, DocCreateFields, DocTypeDefaultStart, DocTypeDisplayName, DocumentSummary, DocumentTotals, DocumentTotalsLabels, DocumentType, PartialLineItem } from './doc-cerate.enum';
import { DocCreateBuilderService } from './doc-create-builder.service';
import { IClient, IDocCreateFieldData, SectionKeysEnum } from './doc-create.interface';
import { DocCreateService } from './doc-create.service';


interface DocPayload {
  docData: {issuerBusinessNumber: string; [field: string]: any};
  linesData: any[];
  paymentData: any[];
}

// Check the automatic request before reserving an invoice number or consuming a draft.
// The server still builds the actual request from the persisted document.
function allocationPreflightIssue(data: {
  issuerBusinessNumber: string; recipientId: string; docDate: string;
  totalVatApplicable: number; totalWithoutVat: number; totalDiscount: number; totalVat: number;
}): string | null {
  const validNumber = (value: string) => /^\d{9}$/.test(String(value ?? '').trim()) && Number(value) >= 10;
  if (!isValidIsraeliId(String(data.recipientId)) || !validNumber(data.recipientId)) {
    return 'בפרטי הלקוח יש להזין מספר תעודת זהות או ח.פ. תקין בן 9 ספרות.';
  }
  if (!isValidIsraeliId(String(data.issuerBusinessNumber)) || !validNumber(data.issuerBusinessNumber)) {
    return 'יש לבדוק את מספר העוסק של העסק המפיק בהגדרות העסק.';
  }
  const date = Date.parse(data.docDate);
  if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== data.docDate) {
    return 'יש לבחור תאריך חשבונית תקין בפרטים הכלליים.';
  }
  const beforeDiscount = data.totalVatApplicable + data.totalWithoutVat;
  const net = beforeDiscount - data.totalDiscount;
  const amounts = [beforeDiscount, data.totalDiscount, net, data.totalVat, net + data.totalVat];
  const maxAmountInAgorot = 9_999_999_999;
  if (amounts.some(value => !Number.isFinite(value) || Math.round(value * 100) < 0
    || Math.round(value * 100) > maxAmountInAgorot)) {
    return 'יש לבדוק את סכומי הפריטים, ההנחה והמע״מ. הסכומים בבקשת ההקצאה צריכים להיות בטווח 0 עד 99,999,999.99.';
  }
  return null;
}

interface PaymentFieldConfig {
  key: string;   // FormControlName
  label: string; // Header label
  type: FormTypes;
  options?: any[];
}

interface OppositeDocPayload {
  docType: DocumentType;
  sourceDoc: any;
  businessNumber: string;
  businessName: string;
  isNegativeReceipt?: boolean; // Flag to indicate if this is a negative receipt
  shouldCloseParentDoc?: boolean; // Flag to indicate if parent document should be closed after creation
}

interface DocumentEntryIntent {
  oppositeDocPayload?: OppositeDocPayload;
  resumeShaamDraft?: boolean;
}

export function requiresAllocationNumberFor(
  docType: DocumentType,
  sumBeforeVat: number,
  docDate?: Date | string | null,
): boolean {
  const isTaxInvoice = docType === DocumentType.TAX_INVOICE
    || docType === DocumentType.TAX_INVOICE_RECEIPT;

  return isTaxInvoice && sumBeforeVat > getAllocationNumberThreshold(docDate);
}

export function canRequestAllocationVoluntarilyFor(
  docType: DocumentType,
  sumBeforeVat: number,
  docDate: Date | string | null | undefined,
  hasAllocationNumber: boolean,
): boolean {
  const isTaxInvoice = docType === DocumentType.TAX_INVOICE
    || docType === DocumentType.TAX_INVOICE_RECEIPT;

  return isTaxInvoice
    && !hasAllocationNumber
    && !requiresAllocationNumberFor(docType, sumBeforeVat, docDate);
}

export function normalizeRestoredPayments(paymentData: any[]): any[] {
  return paymentData.map((payment, index) => {
    const paymentSum = Number(payment.paymentAmount ?? payment.paymentSum ?? 0);

    return {
      paymentMethod: payment.paymentMethod,
      paymentSum,
      paymentLineNumber: index + 1,
      paymentDate: payment.paymentDate ? new Date(payment.paymentDate) : new Date(),
      hebrewBankName: payment.hebrewBankName || null,
      bankNumber: payment.bankNumber || null,
      branchNumber: payment.branchNumber || null,
      accountNumber: payment.accountNumber || null,
      checkNumber: payment.checkNumber || null,
      cardCompany: payment.cardCompany || null,
      creditCardName: payment.creditCardName || null,
      creditTransType: payment.creditTransType || null,
      card4Number: payment.card4Number || null,
      creditPayNumber: payment.creditPayNumber || null,
      appName: payment.appName || null,
    };
  });
}


@Component({
  selector: 'app-doc-create',
  templateUrl: './doc-create.page.html',
  styleUrls: ['./doc-create.page.scss', '../../shared/shared-styling.scss'],
  standalone: false
})
export class DocCreatePage implements OnInit, OnDestroy, DoCheck {

  private workspaceStore = inject(DocumentWorkspaceStore);
  private workspaceKey = '';
  private workspaceReady = false;
  private workspaceEmpty = false;
  private workspaceIdentity = '';
  private entryIntent: DocumentEntryIntent;
  allocationDraftOpen = false;
  savedDraftId: number | undefined;
  savedDraftVersion: number | undefined;
  savingDraft = signal(false);
  draftsVisible = false;
  draftsLoading = signal(false);
  draftRows: any[] = [];
  draftBusinessNumber = '';
  readonly draftFilterForm = new FormGroup({
    businessNumber: new FormControl('', { nonNullable: true }),
  });
  draftError = '';
  draftConflict = false;
  readonly savedDraftBusinessNumbers = signal<string[]>([]);
  readonly hasSavedDrafts = computed(() => this.savedDraftBusinessNumbers().length > 0);
  private savedDraftPresenceContext = '';
  private savedDraftPresenceVersion = 0;
  private savedDraftPresenceDestroyed = false;
  private savedDraftPresenceRequest?: Subscription;
  private gs = inject(GenericService);
  private documentsService = inject(DocumentsService);
  confirmationService = inject(ConfirmationService);
  private shaamService = inject(ShaamService);
  private messageService = inject(MessageService);


  // Business-related properties
  // businesses = this.gs.businesses;
  businessOptions = this.gs.businessSelectItems;
  BusinessStatus = BusinessStatus;
  businessStatus: BusinessStatus = BusinessStatus.SINGLE_BUSINESS;

  readonly transferDetailsValid = signal(true);
  readonly supportsTransferDetails = computed(() =>
    this.fileSelected() === DocumentType.TRANSACTION_INVOICE || this.fileSelected() === DocumentType.TAX_INVOICE);
  readonly transferDetailsFields = transferFields;
  transferBankOptions() { return transferBankOptions(this.transferDetailsForm.controls.bank.value); }
  readonly transferDecisionVisible = signal(false);
  readonly savingTransferDefaults = signal(false);
  readonly transferDecisionError = signal('');
  transferDecision: { businessId: number; businessNumber: string; docType: DocumentType; previous: TransferDetails | null; next: TransferDetails | null } | null = null;

  private selectedBusinessDefaults(): Business | undefined {
    return this.gs.businesses?.()?.find(b => b.businessNumber === this.selectedBusinessNumber);
  }

  private fillBusinessTransferDetails(): void {
    this.restoreTransferDetails(this.selectedBusinessDefaults()?.transferDetails);
  }

  transferFieldChanged(key: keyof TransferDetails): boolean {
    return !sameTransferField(key, this.transferDecision?.previous?.[key], this.transferDecision?.next?.[key]);
  }

  closeTransferDecision(): void {
    if (this.savingTransferDefaults()) return;
    this.transferDecisionVisible.set(false);
    this.transferDecision = null;
    this.transferDecisionError.set('');
  }

  async chooseTransferDetails(saveForBusiness: boolean): Promise<void> {
    const decision = this.transferDecision;
    if (!decision || this.savingTransferDefaults()) return;
    const contextUnchanged = () => this.selectedBusinessNumber === decision.businessNumber
      && this.fileSelected() === decision.docType
      && this.selectedBusinessDefaults()?.id === decision.businessId
      && sameTransferDetails(this.collectTransferDetails() as unknown as TransferDetails, decision.next);
    if (!contextUnchanged()) { this.closeTransferDecision(); return; }
    if (saveForBusiness) {
      this.savingTransferDefaults.set(true);
      this.transferDecisionError.set('');
      try {
        await this.gs.updateBusiness({ id: decision.businessId, transferDetails: decision.next });
      } catch {
        this.transferDecisionError.set('לא ניתן לשמור את פרטי החשבון. אפשר לנסות שוב או להפיק למסמך זה בלבד.');
        return;
      } finally {
        this.savingTransferDefaults.set(false);
      }
    }
    if (!contextUnchanged()) { this.closeTransferDecision(); return; }
    this.closeTransferDecision();
    this.confirmCreateDoc(true);
  }
  readonly transferDetailsForm = new FormGroup({
    bank: new FormControl('', [Validators.maxLength(100)]),
    branch: new FormControl('', [Validators.maxLength(20)]),
    accountNumber: new FormControl('', [Validators.maxLength(40)]),
    beneficiary: new FormControl('', [Validators.maxLength(100)]),
  }, { validators: allOrNoTransferDetails });

  resetTransferDetails(): void {
    this.transferDetailsForm.reset();
  }

  restoreTransferDetails(details: any): void {
    this.resetTransferDetails();
    if (this.supportsTransferDetails() && details) {
      this.transferDetailsForm.patchValue(details);
    }
  }

  private collectTransferDetails(): TransferDetails | null {
    if (!this.supportsTransferDetails()) return null;
    const details = Object.fromEntries(Object.entries(this.transferDetailsForm.getRawValue())
      .map(([key, value]) => [key, (value ?? '').trim()])) as unknown as TransferDetails;
    if (this.transferDetailsForm.invalid) throw new Error('Incomplete transfer details');
    return Object.values(details).some(value => !!value) ? details : null;
  }

  paymentsDetailsForm: FormGroup;
  myForm: FormGroup;
  userDetailsFields: ICreateDocField<FieldsCreateDocName, FieldsCreateDocValue>[] = [];
  paymentDetailsFields: ICreateDocField<FieldsCreateDocName | fieldLineDocName, FieldsCreateDocValue | fieldLineDocValue>[] = [];
  generalDetailsFields: ICreateDocField<FieldsCreateDocName, FieldsCreateDocValue>[] = [];
  serialNumberFile: ISettingDoc;
  DocumentType = DocumentType;
  DocCreateFields = DocCreateFields;
  isFileSelected = signal(false); // For HTML template
  generalFormIsValidSignal = signal(false);
  isMobile = computed(() => this.genericService.isMobile());
  userFormIsValidSignal = signal(false);
  // fileSelected: DocumentType; // For get type of file
  fileSelected = signal<DocumentType>(DocumentType.RECEIPT); // For get type of file
  HebrewNameFileSelected: string;
  isInitial: boolean = false;
  docIndexes: IDocIndexes = { docIndex: 0, generalIndex: 0, isInitial: false };
  createPDFIsLoading = signal(false);
  createPreviewPDFIsLoading = signal(false);
  pdfPreviewVisible = signal(false); // In-app PDF preview (mobile / PWA)
  pdfPreviewBlob = signal<Blob | null>(null);
  showCreateDocErrorDialog = signal(false); // Error dialog when document creation fails
  documentRequestBusy = computed(() => this.createPDFIsLoading() || this.createPreviewPDFIsLoading() || this.allocationNumberLoading() || this.savingDraft() || this.savingTransferDefaults() || this.savingInitialIndex());
  allocationNumberLoading = signal(false); // Loading state for allocation number request
  allocationFlowLoading = signal(false);
  allocationConnectionCheckLoading = signal(false);
  clients = signal<IClient[]>([]);
  filteredClients = signal<IClient[]>([]);
  selectedClientData: IClient = null; // Store selected client data for expanded fields
  addPDFIsLoading: boolean = false;
  sendEmailToRecipient = signal(false); // Checkbox state for sending email to recipient
  userData: IUserData
  amountBeforeVat: number = 0;
  overallTotals: ITotals;
  vatRate = 0.18; // 18% VAT
  isGeneralExpanded: boolean = false;
  isUserExpanded = signal<boolean>(false);
  isPaymentExpanded: boolean = false;
  morePaymentDetails: boolean = false;
  isWithholdingTaxExpanded = signal<boolean>(false);
  withholdingTaxForm: FormGroup;
  withholdingTaxAmount = signal<number>(0);
  generalArray: IDocCreateFieldData[] = [];
  userArray: IDocCreateFieldData[] = [];
  paymentsArray: IDocCreateFieldData[] = [];
  paymentSectionName: SectionKeysEnum;

  showBusinessSelector = false;
  selectedBusinessNumber!: string;
  selectedBusinessName!: string;
  selectedBusinessAddress!: string;
  // selectedBusinessType!: string;
  selectedBusinessType = signal<BusinessType>(BusinessType.EXEMPT);
  selectedBusinessPhone!: string;
  selectedBusinessEmail!: string;

  // Parent document info (for opposite doc flow)
  parentDocType: DocumentType | null = null;
  parentDocNumber: string | null = null;
  docSubtitle: string | null = null;
  allocationNum: string | null = null;
  shouldCloseParentDoc: boolean = false; // Flag to indicate if parent document should be closed after creation
  parentBusinessNumber: string | null = null; // Business number of parent document

  // Allocation number related properties
  allocationNumber = signal<string | null>(null);
  requestAllocationVoluntarily = signal(false);
  showAllocationDecisionDialog = signal<boolean>(false);
  // selectedBankBeneficiary: string;
  // selectedBankName: string;
  // selectedBankBranch: string;
  // selectedBankAccount: string;
  // selectedBankIban: string;

  inputsSize = inputsSize;
  buttonSize = ButtonSize;
  buttonColor = ButtonColor;
  readonly formTypes = FormTypes;
  readonly FieldsCreateDocValue = FieldsCreateDocValue;
  paymentMethodOptions = paymentMethodOptions;

  showGeneralMoreFields = false;
  showUserMoreFields = false;
  value1 = 50;
  selectedUnit: string = '%';
  value: number = 0;
  totalNonVATAmount: number = 0;
  amountSubjectToVAT: number = 0;
  totalVatAmount: number = 0;
  totalAmount = signal(0);
  totalDiscount: number = 0;
  totalPayments = signal(0);
  isDocWithPayments = signal<boolean>(false);
  lineItemsDraft = signal<PartialLineItem[]>([]);
  initiallinesDocFormValues: FormGroup;
  showInitialIndexDialog = false;
  readonly savingInitialIndex = signal(false);
  numberingError = '';
  readonly maximumInitialIndex = 2_147_483_646;
  private docIndexesRequest?: Subscription;
  private initialIndexSaveRequest?: Subscription;
  editingLineIndex = signal<number | null>(null); // Track which line is being edited

  activePaymentMethod: MenuItem = this.paymentMethodOptions.find(m => m.id === 'BANK_TRANSFER') ?? this.paymentMethodOptions[0];

  paymentInputForm: FormGroup;  // Holds the active entry row
  editingPaymentIndex = signal<number | null>(null); // Desktop: saved payment being edited
  paymentsDraft = signal([]);    // Stores all added payments
  initialIndexForm: FormGroup;
  private dialogRef: DynamicDialogRef | undefined;

  readonly vatOptions = vatOptions;
  readonly vatOptionsToPrimeng = this.gs.mapLabelToName(vatOptions);
  documentTotals = signal<DocumentTotals>({
    sumBefDisBefVat: 0,
    disSum: 0,
    sumAftDisBefVat: 0,
    vatSum: 0,
    sumAftDisWithVat: 0,
    // sumWithoutVat: 0,
  });

  documentSummary = signal<DocumentSummary>({
    totalVatApplicable: 0,
    totalWithoutVat: 0,
    totalDiscount: 0,
    // totalAftDisBefVat: 0,
    totalVat: 0,
    // totalIncludingVat: 0,
  });
  log = console.log
  // Computed signals for filtered arrays based on document type
  isReceiptDocument = computed(() => this.fileSelected() === DocumentType.RECEIPT);
  isExemptBusiness = computed(() => isExemptBusinessType(this.selectedBusinessType()));
  showWithholdingTaxSection = computed(() => this.fileSelected() === DocumentType.RECEIPT || this.fileSelected() === DocumentType.TAX_INVOICE_RECEIPT);

  filteredLineDetailsColumns = computed(() =>
    this.docCreateBuilderService.getLineDetailsColumns(this.isReceiptDocument() || this.isExemptBusiness())
  );

  filteredLineItemsDisplayColumns = computed(() =>
    this.docCreateBuilderService.getLineItemsDisplayColumns(this.isReceiptDocument() || this.isExemptBusiness())
  );

  filteredSummaryItems = computed(() =>
    this.docCreateBuilderService.getSummaryItems(this.isReceiptDocument() || this.isExemptBusiness())
  );

  visibleDocumentTotals = computed(() => {
    const totals = this.documentTotals();
    return DocumentTotalsLabels
      .map((item) => ({
        field: item.field,
        label: item.label,
        value: totals[item.field] ?? 0,
      }))
      .filter((item) => item.value !== 0);
  });


  chargesPaymentsDifference = computed(() => {
    return this.totalAmount() - this.totalPayments();
  })

  // Check if allocation number is required. Threshold depends on the doc's
  // date — the VAT reform steps it down over time (see getAllocationNumberThreshold).
  requiresAllocationNumber = computed(() => {
    const docType = this.fileSelected();
    const sumBeforeVat = this.documentTotals().sumAftDisBefVat;
    const docDate = this.generalDetailsForm?.get(FieldsCreateDocValue.DOC_DATE)?.value;
    return requiresAllocationNumberFor(docType, sumBeforeVat, docDate);
  });

  canRequestAllocationVoluntarily = computed(() => {
    const docType = this.fileSelected();
    const sumBeforeVat = this.documentTotals().sumAftDisBefVat;
    const docDate = this.generalDetailsForm?.get(FieldsCreateDocValue.DOC_DATE)?.value;
    return canRequestAllocationVoluntarilyFor(
      docType,
      sumBeforeVat,
      docDate,
      Boolean(this.allocationNumber()),
    );
  });

  shouldRequestAllocation = computed(() =>
    this.requiresAllocationNumber() || this.requestAllocationVoluntarily()
  );

  createDocIsValid = computed(() => {
    const negativeReceipt = this.isReceiptDocument() && this.totalAmount() < 0;
    return (
      (!this.supportsTransferDetails() || this.transferDetailsValid()) &&
      this.generalFormIsValidSignal() &&
      this.userFormIsValidSignal() &&
      this.lineItemsDraft().length > 0 && this.lineItemsDraft().every(line => draftLineReady(line, negativeReceipt)) &&
      (!this.isDocWithPayments() || this.paymentsDraft().length > 0 && this.paymentsDraft().every(payment => draftPaymentReady(payment, negativeReceipt))) &&
      (!this.isDocWithPayments() || this.chargesPaymentsDifference() === 0) &&
      !(this.sendEmailToRecipient() && !this.canSendEmail())
    );
  });

  // Check if recipient email is valid for sending (updated via valueChanges subscription below)
  canSendEmail = signal(false);

  // Simple email validation
  private isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }



  constructor(private authService: AuthService, private fileService: FilesService, private genericService: GenericService, private router: Router, public docCreateService: DocCreateService, private formBuilder: FormBuilder, private docCreateBuilderService: DocCreateBuilderService, private dialogService: DialogService) {
    // Navigation info belongs to this click only; unlike history state it is
    // never replayed by a refresh or Back/Forward navigation.
    this.entryIntent = { ...(this.router.getCurrentNavigation()?.extras.info as DocumentEntryIntent ?? {}) };

    this.transferDetailsForm.statusChanges.subscribe(() => this.transferDetailsValid.set(this.transferDetailsForm.valid));

    this.initialIndexForm = this.formBuilder.group({
      initialIndex: new FormControl(
        '', [Validators.required, Validators.pattern(/^\d+$/), Validators.min(1), Validators.max(this.maximumInitialIndex)]
      ),
    });

    this.createPaymentInputForm(this.activePaymentMethod.id as string);

  }


  private pdfPreloadSubscription?: Subscription;
  private pdfPreloadBusiness?: string;

  private preloadSelectedPdf(): void {
    if (!this.selectedBusinessNumber || this.pdfPreloadBusiness === this.selectedBusinessNumber) return;
    this.pdfPreloadSubscription?.unsubscribe();
    this.pdfPreloadBusiness = this.selectedBusinessNumber;
    // Advisory only: never joins the create/preview lock or displays an error toast.
    this.pdfPreloadSubscription = this.docCreateService.preloadPdf(this.selectedBusinessNumber)
      .subscribe({ error: () => {} });
  }

  async ngOnInit() {

    this.userData = this.authService.getUserDataFromLocalStorage();

    this.createForms();

    const allBusinesses = this.gs.businesses();  // Business[]
    console.log("full businesses: ", allBusinesses);

    this.workspaceIdentity = this.currentWorkspaceIdentity();
    this.workspaceKey = this.workspaceIdentity;
    this.refreshSavedDraftAvailability();
    this.markDocumentClean();
    const prefilled = this.prefillFromOppositeDoc(allBusinesses);

    if (!prefilled) {
      const selected = allBusinesses[0];
      if (!selected) return;
      this.generalDetailsForm.patchValue({
        businessNumber: selected.businessNumber
      });
      console.log("ngoninit selected is ", selected);
      this.setSelectedBusiness(selected);
      if (allBusinesses.length === 1) {
        this.showBusinessSelector = false;
      } else {
        this.showBusinessSelector = true;
      }
    }

    // Re-create payment form now that docDate is set in generalDetailsForm
    const initDocDate = this.generalDetailsForm.get(FieldsCreateDocValue.DOC_DATE)?.value ?? new Date();
    this.createPaymentInputForm(this.activePaymentMethod.id as string, initDocDate);

    this.generalDetailsForm.statusChanges.subscribe(() => {
      this.generalFormIsValidSignal.set(this.generalDetailsForm.valid);
    });

    this.userDetailsForm.statusChanges.subscribe(() => {
      // A client selection or a restored draft can populate an invalid ID without typing.
      const recipient = this.userDetailsForm.get(FieldsCreateDocValue.RECIPIENT_ID);
      if (recipient?.pristine && recipient.hasError('israeliId')) recipient.markAsTouched();
      this.userFormIsValidSignal.set(this.userDetailsForm.valid);
    });

    this.userDetailsForm.get(FieldsCreateDocValue.RECIPIENT_EMAIL)?.valueChanges.subscribe((email: string) => {
      this.canSendEmail.set(!!email && email.trim() !== '' && this.isValidEmail(email));
    });
    // Previous workspace snapshots are not permission to load document content.
    // Only an explicit draft/source selection or SHAAM continuation may do so.
    this.workspaceReady = true;
    if (!prefilled) this.markDocumentClean();
    const requestedQuery = this.router.parseUrl?.(this.router.url)?.queryParams ?? {};
    const requestedId = Number(requestedQuery['draftId']);
    const requestedBusiness = requestedQuery['businessNumber'];
    if (Number.isSafeInteger(requestedId) && requestedId > 0 && requestedBusiness
      && allBusinesses.some(b => b.businessNumber === requestedBusiness)) {
      this.draftBusinessNumber = requestedBusiness;
      this.openDocumentDraft({id: requestedId}, true);
    } else if (!prefilled && this.entryIntent.resumeShaamDraft === true) {
      this.entryIntent.resumeShaamDraft = false;
      this.restoreDraftFromDatabase();
    }
  }


  ngOnDestroy() {
    window.removeEventListener('beforeunload', this.warnBeforeDocumentUnload);
    this.savedDraftPresenceDestroyed = true;
    this.savedDraftPresenceVersion++;
    this.savedDraftPresenceRequest?.unsubscribe();
    this.persistWorkspace();
    this.workspaceReady = false;
    this.pdfPreloadSubscription?.unsubscribe();
    this.docIndexesRequest?.unsubscribe();
    this.initialIndexSaveRequest?.unsubscribe();
    if (this.dialogRef) {
      this.dialogRef.close();
    }
  }


  private currentWorkspaceIdentity(): string {
    return this.workspaceStore.key(this.authService.getCurrentAuthUser()?.uid ?? '',
      this.authService.getUserDataFromLocalStorage()?.firebaseId ?? '');
  }

  private get shaamReturnWorkspaceKey(): string {
    return this.workspaceKey ? `${this.workspaceKey}:shaam-return` : '';
  }

  ngDoCheck(): void {
    if (!this.savedDraftPresenceDestroyed && this.savedDraftScope().key !== this.savedDraftPresenceContext) {
      this.refreshSavedDraftAvailability();
    }
    this.persistWorkspace();
    this.updateDocumentUnloadWarning();
  }

  private cleanDocumentFingerprint?: string;
  private shaamDepartureFingerprint?: string;
  private leaveDecision?: Promise<boolean>;
  private unloadWarningAttached = false;

  // Exclude presentation state and asynchronously loaded numbering defaults.
  // Keep unfinished form inputs as well as committed rows in the comparison.
  private documentFingerprint(state = this.captureWorkspace()): string {
    const {initial, ...forms} = state.forms;
    forms.general = {...forms.general, currency: forms.general?.currency ?? 'ILS'};
    // Expanding a section introduces empty controls (and the default currency),
    // without changing the document. Canonicalize those differences.
    const contentForms = Object.fromEntries(Object.entries(forms).map(([name, values]) => [name,
      Object.fromEntries(Object.entries(values)
        .filter(([, value]) => value !== '' && value !== null && value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)))]));
    const ui = state.ui;
    return JSON.stringify({forms: contentForms, lines: state.lines, payments: state.payments,
      parentDocType: ui.parentDocType, parentDocNumber: ui.parentDocNumber,
      parentBusinessNumber: ui.parentBusinessNumber, shouldCloseParentDoc: ui.shouldCloseParentDoc,
      docSubtitle: ui.docSubtitle, sendEmailToRecipient: ui.sendEmailToRecipient,
      activePaymentMethod: ui.activePaymentMethod,
      selectedUnit: ui.selectedUnit, value: ui.value});
  }

  private markDocumentClean(): void {
    this.cleanDocumentFingerprint = this.documentFingerprint();
    this.shaamDepartureFingerprint = undefined;
    this.updateDocumentUnloadWarning();
  }

  hasUnsavedDocumentChanges(): boolean {
    return this.workspaceReady && this.cleanDocumentFingerprint !== undefined
      && this.documentFingerprint() !== this.cleanDocumentFingerprint;
  }

  private readonly warnBeforeDocumentUnload = (event: BeforeUnloadEvent): void => {
    if (!this.hasUnsavedDocumentChanges()
      || this.documentFingerprint() === this.shaamDepartureFingerprint) return;
    event.preventDefault();
    event.returnValue = '';
  };

  private updateDocumentUnloadWarning(): void {
    const needed = this.hasUnsavedDocumentChanges();
    if (needed === this.unloadWarningAttached) return;
    this.unloadWarningAttached = needed;
    if (needed) window.addEventListener('beforeunload', this.warnBeforeDocumentUnload);
    else window.removeEventListener('beforeunload', this.warnBeforeDocumentUnload);
  }

  confirmDocumentDeparture(): boolean | Promise<boolean> {
    if (this.leaveDecision) return this.leaveDecision;
    if (this.documentRequestBusy()) return false;
    if (!this.hasUnsavedDocumentChanges()) return true;
    const decision = new Promise<boolean>(resolve => {
      this.confirmationService.confirm({
        header: 'שמירת המסמך לפני יציאה',
        message: 'זיהינו שהתחלת למלא את המסמך. האם לשמור אותו כטיוטה לפני היציאה?',
        acceptLabel: 'שמור כטיוטה', rejectLabel: 'אין צורך',
        closeOnEscape: true, dismissableMask: false, defaultFocus: 'accept',
        accept: () => { void this.saveDocumentDraft().then(resolve, () => resolve(false)); },
        reject: (type: ConfirmEventType) => resolve(type === ConfirmEventType.REJECT),
      });
    });
    this.leaveDecision = decision.finally(() => { this.leaveDecision = undefined; });
    return this.leaveDecision;
  }

  @HostListener('window:pagehide')
  persistWorkspace(): void {
    if (!this.workspaceReady || this.workspaceIdentity !== this.currentWorkspaceIdentity()) return;
    const state = this.captureWorkspace();
    // A deliberately cleared page stays cleared until the user starts entering data again.
    if (this.workspaceEmpty && !state.businessNumber && !state.docType
      && !state.forms.user?.recipientName && !state.lines.length && !state.payments.length) return;
    this.workspaceEmpty = false;
    this.workspaceStore.write(this.workspaceKey, state);
  }

  captureWorkspace(): DocumentWorkspaceState {
    const forms: Record<string, Record<string, any>> = {};
    for (const [name, form] of Object.entries({general: this.generalDetailsForm, user: this.userDetailsForm,
      line: this.lineDetailsForm, payment: this.paymentInputForm, transfer: this.transferDetailsForm,
      withholding: this.withholdingTaxForm, initial: this.initialIndexForm})) {
      forms[name] = form?.getRawValue() ?? {};
    }
    return {schemaVersion: 1, businessNumber: forms.general.businessNumber || null,
      docType: forms.general.docType || null, draftId: this.savedDraftId, draftVersion: this.savedDraftVersion,
      forms, lines: this.lineItemsDraft(), payments: this.paymentsDraft(), ui: {
        isFileSelected: this.isFileSelected(), activePaymentMethod: this.activePaymentMethod.id,
        editingLineIndex: this.editingLineIndex(), editingPaymentIndex: this.editingPaymentIndex(),
        isGeneralExpanded: this.isGeneralExpanded, isUserExpanded: this.isUserExpanded(),
        isPaymentExpanded: this.isPaymentExpanded, morePaymentDetails: this.morePaymentDetails,
        showGeneralMoreFields: this.showGeneralMoreFields, showUserMoreFields: this.showUserMoreFields,
        isWithholdingTaxExpanded: this.isWithholdingTaxExpanded(), sendEmailToRecipient: this.sendEmailToRecipient(),
        selectedClientData: this.selectedClientData, parentDocType: this.parentDocType,
        parentDocNumber: this.parentDocNumber, docSubtitle: this.docSubtitle,
        shouldCloseParentDoc: this.shouldCloseParentDoc, parentBusinessNumber: this.parentBusinessNumber,
        selectedUnit: this.selectedUnit, value: this.value,
      }};
  }

  private restoreWorkspace(state: DocumentWorkspaceState): boolean {
    const business = this.gs.businesses().find(b => b.businessNumber === state.businessNumber);
    if (state.businessNumber && !business) {
      this.workspaceStore.clear(this.workspaceKey);
      return false;
    }
    if (business) this.setSelectedBusiness(business);
    this.showBusinessSelector = this.gs.businesses().length !== 1 || !state.businessNumber;
    const docType = state.docType as DocumentType;
    if (docType && (!Object.values(DocumentType).includes(docType)
      || (business && this.isExemptBusiness() && ![DocumentType.RECEIPT, DocumentType.TRANSACTION_INVOICE,
        DocumentType.PRICE_QUOTE, DocumentType.WORK_ORDER].includes(docType)))) return false;
    this.generalDetailsForm.patchValue(state.forms.general ?? {});
    if (docType) this.onSelectedDoc(docType);
    const patch = (form: FormGroup, values: any) => {
      if (!form || !values) return;
      const restored = {...values};
      for (const key of ['docDate', 'paymentDate']) {
        if (restored[key]) restored[key] = new Date(restored[key]);
      }
      form.patchValue(restored);
    };
    if (state.ui?.isGeneralExpanded && !this.isGeneralExpanded) this.expandGeneralDetails();
    if (state.ui?.isUserExpanded && !this.isUserExpanded()) this.expandUserDetails();
    patch(this.generalDetailsForm, state.forms.general);
    patch(this.userDetailsForm, state.forms.user);
    patch(this.lineDetailsForm, state.forms.line);
    this.activePaymentMethod = this.paymentMethodOptions.find(m => m.id === state.ui?.activePaymentMethod)
      ?? this.paymentMethodOptions[0];
    this.createPaymentInputForm(this.activePaymentMethod.id as string);
    patch(this.paymentInputForm, state.forms.payment);
    this.resetTransferDetails();
    patch(this.transferDetailsForm, state.forms.transfer);
    patch(this.withholdingTaxForm, state.forms.withholding);
    patch(this.initialIndexForm, state.forms.initial);
    this.lineItemsDraft.set(state.lines ?? []);
    this.restorePayments(state.payments ?? []);
    this.updateDocumentTotalsFromLines();
    this.calcTotals();
    const ui = state.ui ?? {};
    for (const name of ['isGeneralExpanded', 'isPaymentExpanded', 'morePaymentDetails',
      'showGeneralMoreFields', 'showUserMoreFields', 'selectedClientData', 'parentDocType',
      'parentDocNumber', 'docSubtitle', 'shouldCloseParentDoc', 'parentBusinessNumber', 'selectedUnit', 'value']) {
      if (ui[name] !== undefined) (this as any)[name] = ui[name];
    }
    this.editingLineIndex.set(ui.editingLineIndex ?? null);
    this.editingPaymentIndex.set(ui.editingPaymentIndex ?? null);
    this.isUserExpanded.set(!!ui.isUserExpanded);
    this.isWithholdingTaxExpanded.set(!!ui.isWithholdingTaxExpanded);
    this.sendEmailToRecipient.set(!!ui.sendEmailToRecipient);
    this.withholdingTaxAmount.set(Number(state.forms.withholding?.withholdingTaxAmount ?? 0));
    this.savedDraftId = state.draftId;
    this.savedDraftVersion = state.draftVersion;
    this.workspaceEmpty = false;
    this.generalFormIsValidSignal.set(this.generalDetailsForm.valid);
    this.userFormIsValidSignal.set(this.userDetailsForm.valid);
    return true;
  }

  private clearWorkspaceState(): void {
    this.workspaceStore?.clear(this.workspaceKey);
    this.workspaceEmpty = true;
    this.allocationDraftOpen = false;
    this.savedDraftId = undefined;
    this.savedDraftVersion = undefined;
    this.draftConflict = false;
    sessionStorage.removeItem('draft_businessNumber');
    sessionStorage.removeItem('draft_docType');
    sessionStorage.removeItem('allocation_draft_id');
  }

  saveDocumentDraft(): Promise<boolean> {
    if (this.documentRequestBusy()) return Promise.resolve(false);
    const state = this.captureWorkspace();
    if (!state.businessNumber || !state.docType) {
      this.messageService.add({key: 'br', severity: 'warn', summary: 'יש לבחור עסק וסוג מסמך'});
      return Promise.resolve(false);
    }
    const docData = {...state.forms.general, ...state.forms.user,
      issuerBusinessNumber: state.businessNumber, docType: state.docType,
      sendEmailToRecipient: this.sendEmailToRecipient(),
      transferDetails: state.forms.transfer, withholdingTaxAmount: this.withholdingTaxAmount(),
      parentDocType: this.parentDocType, parentDocNumber: this.parentDocNumber, docSubtitle: this.docSubtitle, totalAmount: this.totalAmount()};
    const body = {businessNumber: state.businessNumber, docType: state.docType,
      payload: {docData, linesData: state.lines, paymentData: state.payments},
      editorState: state, version: this.savedDraftVersion};
    const identity = this.workspaceIdentity;
    if (this.allocationDraftOpen && !this.createDocIsValid()) {
      this.messageService.add({key: 'br', severity: 'warn', summary: 'יש להשלים את פרטי המסמך לפני שמירת התיקון'});
      return Promise.resolve(false);
    }
    this.savingDraft.set(true);
    const request = this.allocationDraftOpen ? defer(() => {
      const data = this.buildDocPayload();
      return this.docCreateService.createDoc({...data, draftId: this.savedDraftId, draftVersion: this.savedDraftVersion,
        docData: {...data.docData, allocationNum: null, docStatus: 'PENDING_ALLOCATION'}});
    }) : this.savedDraftId ? this.docCreateService.updateDocumentDraft(this.savedDraftId, body)
      : this.docCreateService.createDocumentDraft(body);
    return new Promise<boolean>(resolve => {
      request.pipe(finalize(() => this.savingDraft.set(false))).subscribe({
        next: () => {
          if (identity !== this.currentWorkspaceIdentity()) { resolve(false); return; }
          this.refreshSavedDraftAvailability();
          if (!this.workspaceReady) {
            const current = this.workspaceStore?.read(this.workspaceKey);
            if (current && JSON.stringify(current) === JSON.stringify(state)) this.workspaceStore.clear(this.workspaceKey);
            resolve(false);
            return;
          }
          this.resetDocFormsAndDrafts();
          this.messageService.add({key: 'br', severity: 'success', summary: 'הטיוטה נשמרה'});
          resolve(true);
        },
        error: error => {
          this.draftConflict = error.status === 409;
          this.messageService.add({key: 'br', severity: 'error', summary: 'הטיוטה לא נשמרה',
            detail: error.status === 409 ? 'הטיוטה השתנתה במקום אחר. העבודה הנוכחית נשמרה בדפדפן; ניתן לשמור כטיוטה נפרדת.'
              : 'התוכן נשאר במסך. אפשר לנסות שוב.'});
          resolve(false);
        },
      });
    });
  }

  saveAsSeparateDraft(): void {
    if (this.documentRequestBusy()) return;
    this.allocationDraftOpen = false;
    this.savedDraftId = undefined;
    this.savedDraftVersion = undefined;
    this.draftConflict = false;
    this.saveDocumentDraft();
  }

  readonly mobileDraftMenuPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -8 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -8 },
  ];

  get mobileDraftMenuItems(): MenuButtonItem[] {
    const busy = this.documentRequestBusy();
    const items: MenuButtonItem[] = [
      { type: 'action', id: 'save-draft', label: 'שמור כטיוטה', icon: 'pi pi-save',
        disabled: busy || !this.generalDetailsForm?.get('docType')?.value || !this.generalDetailsForm?.get('businessNumber')?.value,
        action: () => this.saveDocumentDraft() },
    ];
    if (this.draftConflict) {
      items.push({ type: 'action', id: 'save-separate-draft', label: 'שמור כטיוטה נפרדת', icon: 'pi pi-copy',
        disabled: busy, action: () => this.saveAsSeparateDraft() });
    }
    items.push(
      { type: 'action', id: 'saved-drafts', label: 'טיוטות שמורות', icon: 'pi pi-folder',
        disabled: busy, action: () => this.openDrafts() },
    );
    return items;
  }

  private savedDraftScope() {
    const identity = this.currentWorkspaceIdentity();
    const businessNumbers = [...new Set(this.gs.businesses().map(business => business.businessNumber).filter(Boolean))].sort();
    return { identity, businessNumbers, key: JSON.stringify([identity, businessNumbers]) };
  }

  /** Check every available business, independently of the editor's selected business. */
  refreshSavedDraftAvailability(): void {
    if (this.savedDraftPresenceDestroyed) return;
    const scope = this.savedDraftScope();
    const version = ++this.savedDraftPresenceVersion;
    this.savedDraftPresenceRequest?.unsubscribe();
    if (scope.key !== this.savedDraftPresenceContext) this.savedDraftBusinessNumbers.set([]);
    this.savedDraftPresenceContext = scope.key;
    if (!scope.identity || !scope.businessNumbers.length) {
      this.savedDraftBusinessNumbers.set([]);
      return;
    }
    // Reuse authorized business-scoped routes; bound concurrent requests for multi-business users.
    this.savedDraftPresenceRequest = from(scope.businessNumbers).pipe(
      mergeMap(business => defer(() => this.docCreateService.listDocumentDrafts(business)).pipe(
        map(rows => ({ business, hasDrafts: rows.length > 0 })),
        catchError(() => of({ business, hasDrafts: null as boolean | null })),
      ), 4),
    ).subscribe(result => {
      if (this.savedDraftPresenceDestroyed || version !== this.savedDraftPresenceVersion
        || scope.key !== this.savedDraftScope().key || result.hasDrafts === null) return;
      this.updateSavedDraftAvailability(result.business, result.hasDrafts);
    });
  }

  private updateSavedDraftAvailability(business: string, hasDrafts: boolean): void {
    const scope = this.savedDraftScope();
    if (scope.key !== this.savedDraftPresenceContext || !scope.businessNumbers.includes(business)) return;
    this.savedDraftBusinessNumbers.update(numbers => hasDrafts
      ? [...new Set([...numbers, business])]
      : numbers.filter(number => number !== business));
  }

  openDrafts(): void {
    if (this.documentRequestBusy()) return;
    this.draftsVisible = true;
    const businesses = this.gs.businesses();
    const saved = this.savedDraftBusinessNumbers();
    const selected = businesses.find(business => business.businessNumber === this.selectedBusinessNumber)?.businessNumber;
    this.draftBusinessNumber = (selected && saved.includes(selected) ? selected : undefined)
      || businesses.find(business => saved.includes(business.businessNumber))?.businessNumber
      || selected || businesses[0]?.businessNumber || '';
    this.draftFilterForm.controls.businessNumber.setValue(this.draftBusinessNumber);
    this.refreshDrafts();
  }

  onDraftBusinessChanged(): void {
    this.draftBusinessNumber = this.draftFilterForm.controls.businessNumber.value;
    this.refreshDrafts();
  }

  refreshDrafts(): void {
    this.draftRows = [];
    this.draftError = '';
    if (!this.draftBusinessNumber) return;
    const business = this.draftBusinessNumber;
    const identity = this.workspaceIdentity;
    this.draftsLoading.set(true);
    this.docCreateService.listDocumentDrafts(business).pipe(finalize(() => this.draftsLoading.set(false)))
      .subscribe({next: rows => {
          if (identity === this.currentWorkspaceIdentity() && business === this.draftBusinessNumber) {
            this.draftRows = rows;
            this.updateSavedDraftAvailability(business, rows.length > 0);
          }
        },
        error: () => this.draftError = 'לא הצלחנו לטעון את הטיוטות. נסה שוב.'});
  }

  openDocumentDraft(row: any, requireConfirmation = false): void {
    if (this.documentRequestBusy()) return;
    const open = () => {
      const identity = this.workspaceIdentity;
      this.draftsLoading.set(true);
      this.docCreateService.getDocumentDraft(row.id, this.draftBusinessNumber)
        .pipe(finalize(() => this.draftsLoading.set(false))).subscribe({next: draft => {
          if (identity !== this.currentWorkspaceIdentity()) return;
          const payload = draft.payload;
          const editor = draft.editorState;
          const validEditor = editor?.schemaVersion === 1 && editor.forms && editor.ui
            && Array.isArray(editor.lines) && Array.isArray(editor.payments);
          const state: DocumentWorkspaceState = validEditor ? editor : {schemaVersion: 1,
            forms: {general: {}, user: {}, line: {}, payment: {}, transfer: {}, withholding: {}, initial: {}},
            lines: [], payments: [], ui: {}};
          state.businessNumber = draft.businessNumber;
          state.docType = draft.docType;
          state.draftId = draft.id;
          state.draftVersion = draft.version;
          // Canonical server content wins over editor metadata (including future agent-created drafts).
          state.forms.general = {...state.forms.general, ...payload.docData,
            businessNumber: draft.businessNumber, docType: draft.docType};
          state.forms.user = {...state.forms.user, ...payload.docData};
          state.forms.transfer = payload.docData.transferDetails ?? {};
          state.forms.withholding = {withholdingTaxAmount: payload.docData.withholdingTaxAmount ?? 0};
          state.lines = payload.linesData ?? [];
          state.payments = payload.paymentData ?? [];
          state.ui = {...state.ui,
            isGeneralExpanded: state.ui.isGeneralExpanded || payload.docData.currency !== undefined,
            isUserExpanded: state.ui.isUserExpanded || !!payload.docData.recipientAddress,
            isWithholdingTaxExpanded: state.ui.isWithholdingTaxExpanded || Number(payload.docData.withholdingTaxAmount ?? 0) > 0,
            sendEmailToRecipient: payload.docData.sendEmailToRecipient ?? state.ui.sendEmailToRecipient ?? false, parentDocType: payload.docData.parentDocType,
            parentDocNumber: payload.docData.parentDocNumber, docSubtitle: payload.docData.docSubtitle};
          this.resetDocFormsAndDrafts();
          if (this.restoreWorkspace(state)) {
            this.allocationDraftOpen = draft.status === 'ALLOC_WAIT';
            if (this.allocationDraftOpen) this.requestAllocationVoluntarily.set(true);
            this.markDocumentClean();
            this.draftsVisible = false;
            this.persistWorkspace();
          }
        }, error: () => this.draftError = 'לא הצלחנו לפתוח את הטיוטה. התוכן במסך נשמר.'});
    };
    const replacesWork = !!this.generalDetailsForm.get('docType')?.value || this.lineItemsDraft().length > 0;
    if (requireConfirmation || replacesWork) {
      this.confirmationService.confirm({header: 'פתיחת טיוטה',
        message: replacesWork
          ? 'פתיחת הטיוטה תחליף את העבודה במסך. לשמירת העבודה הנוכחית יש לבטל וללחוץ על שמור כטיוטה.'
          : 'לפתוח את הטיוטה שאליה מפנה הקישור?',
        acceptLabel: replacesWork ? 'החלף' : 'פתח טיוטה', rejectLabel: 'ביטול', accept: open});
    } else open();
  }

  deleteDocumentDraft(row: any): void {
    this.confirmationService.confirm({header: 'מחיקת טיוטה', message: 'למחוק את הטיוטה השמורה?',
      acceptLabel: 'מחק', rejectLabel: 'ביטול', accept: () => {
        this.docCreateService.removeDocumentDraft(row.id, this.draftBusinessNumber, row.version).subscribe({
          next: () => {if (this.savedDraftId === row.id) {this.savedDraftId = undefined; this.savedDraftVersion = undefined;} this.refreshSavedDraftAvailability(); this.refreshDrafts();},
          error: () => this.draftError = 'המחיקה נכשלה. ייתכן שהטיוטה עודכנה; רענן את הרשימה.',
        });
      }});
  }

  private clientListRequest = 0;

  loadClients(): void {
    const request = ++this.clientListRequest;
    const businessNumber = this.selectedBusinessNumber;
    this.clients.set([]);
    this.filteredClients.set([]);
    if (!businessNumber) return;
    this.docCreateService.getClients(businessNumber)
      .pipe(
        catchError((err) => {
          console.error('Error loading clients:', err);
          return of([]);
        })
      )
      .subscribe((clients) => {
        console.log("🚀 ~ DocCreatePage ~ loadClients ~ clients:", clients)
        if (request === this.clientListRequest && businessNumber === this.selectedBusinessNumber) {
          this.clients.set(clients);
        }
      });
  }


  filterClients(event: any): void {
    const query = event.query?.toLowerCase() || '';

    if (!query) {
      this.filteredClients.set([...this.clients()]);
    } else {
      const filtered = this.clients().filter(client => client.name?.toLowerCase().includes(query));
      this.filteredClients.set(filtered);
    }
  }


  onClientSelect(event: any): void {
    // User selected an existing client
    this.fillClientDetails(event);
  }


  onAddNewClient(name: string): void {
    const businessNumber = this.selectedBusinessNumber;
    if (!businessNumber) return;
    // Set the name in the form
    this.userDetailsForm.patchValue({
      [FieldsCreateDocValue.RECIPIENT_NAME]: name
    });

    this.dialogRef = this.dialogService.open(AddClientComponent, {
      header: 'יצירת לקוח חדש',
      width: '90%',
      rtl: true,
      closable: true,
      dismissableMask: true,
      modal: true,
      data: {
        businessNumber,
        clients: this.clients()
      }
    });

    this.dialogRef.onClose.subscribe((res) => {
      if (businessNumber !== this.selectedBusinessNumber) return;
      if (res) {
        this.fillClientDetails(res);
      }
      this.loadClients();
    })
    // Optionally: Open a dialog or modal to add full client details
    // For now, just allow the user to continue filling the form
    console.log('Adding new client:', name);
  }


  get generalDetailsForm(): FormGroup {
    return this.myForm.get('GeneralDetails') as FormGroup;
  }


  get userDetailsForm(): FormGroup {
    return this.myForm.get('UserDetails') as FormGroup;
  }


  get lineDetailsForm(): FormGroup {
    return this.myForm.get('LineDetails') as FormGroup;
  }


  get lineDetailsColumns(): any[] {
    return this.filteredLineDetailsColumns();
  }


  onBusinessSelection(selectedBusinessNumber: string): void {

    const selected = this.genericService.businesses().find(
      b => b.businessNumber === selectedBusinessNumber
    );

    if (!selected) {
      console.error(`❌ Business number ${selectedBusinessNumber} not found`);
      return;
    }

    console.log("selected is ", selected);


    this.setSelectedBusiness(selected);
  }


  get documentHeaderBusiness(): Business | undefined {
    const businesses = this.gs.businesses();
    const selected = this.selectedBusinessNumber
      ? businesses.find(business => business.businessNumber === this.selectedBusinessNumber)
      : undefined;
    return selected
      ?? businesses.find(business => !!this.userData?.businessNumber && business.businessNumber === this.userData.businessNumber)
      ?? businesses.find(business => business.proprietorRole === 'PRIMARY')
      ?? businesses[0];
  }

  setSelectedBusiness(business: Business): void {
    const changed = this.selectedBusinessNumber !== business.businessNumber;
    if (changed) {
      this.resetTransferDetails();
      this.resetDocNumbering();
    }
    this.selectedBusinessNumber = business.businessNumber;
    if (changed) this.loadClients();
    this.selectedBusinessName = business.businessName;
    this.selectedBusinessAddress = business.businessAddress;
    this.selectedBusinessType.set(business.businessType);
    this.selectedBusinessPhone = business.businessPhone;
    this.selectedBusinessEmail = business.businessEmail;
    this.preloadSelectedPdf();
    this.applyDocTypeFilterForBusiness();
    this.fillBusinessTransferDetails();
    // this.selectedBankBeneficiary = business.bankBeneficiary;
    // this.selectedBankName = business.bankName;
    // this.selectedBankBranch = business.bankBranch;
    // this.selectedBankAccount = business.bankAccount;
    // this.selectedBankIban = business.bankIban;
  }

  /**
   * Restrict the DOC_TYPE dropdown options based on the selected business type:
   * EXEMPT businesses (עוסק פטור) may only issue RECEIPT (קבלה) or
   * TRANSACTION_INVOICE (חשבון עסקה). All other business types see the full list.
   * If the currently-selected doc type is no longer allowed, the form value is cleared.
   */
  private applyDocTypeFilterForBusiness(): void {
    if (!this.generalArray?.length) return;

    const docTypeField = this.generalArray.find(
      (f) => f.value === FieldsCreateDocValue.DOC_TYPE,
    );
    if (!docTypeField) return;

    const allowedTypes: DocumentType[] =
      this.isExemptBusiness()
        ? [DocumentType.RECEIPT, DocumentType.TRANSACTION_INVOICE, DocumentType.PRICE_QUOTE, DocumentType.WORK_ORDER]
        : (Object.values(DocumentType) as DocumentType[]);

    docTypeField.enumValues = Object.entries(DocTypeDisplayName)
      .filter(([value]) => allowedTypes.includes(value as DocumentType))
      .map(([value, name]) => ({ value, name }));

    const currentDocType = this.generalDetailsForm?.get(FieldsCreateDocValue.DOC_TYPE)?.value;
    if (currentDocType && !allowedTypes.includes(currentDocType as DocumentType)) {
      this.generalDetailsForm.get(FieldsCreateDocValue.DOC_TYPE)?.setValue('');
    }
  }


  onSelectedDoc(event: any): void {

    this.requestAllocationVoluntarily.set(false);
    this.isDocWithPayments.set(event === DocumentType.RECEIPT || event === DocumentType.TAX_INVOICE_RECEIPT);
    if (this.fileSelected() !== event) this.resetTransferDetails();
    this.fileSelected.set(event);
    this.fillBusinessTransferDetails();
    this.HebrewNameFileSelected = this.getHebrewNameDoc(this.fileSelected());
    this.handleDocIndexes(this.fileSelected());

    // For receipts, automatically set VAT to 'WITHOUT' and remove VAT control from form
    const defaultValues: any = {
      [FieldsCreateDocValue.UNIT_AMOUNT]: 1,
      // [FieldsCreateDocValue.DISCOUNT]: 0 
    };

    if (this.isExemptBusiness() || this.fileSelected() === DocumentType.RECEIPT) {
      if (this.lineDetailsForm?.get(FieldsCreateDocValue.VAT_OPTIONS)) {
        this.lineDetailsForm.removeControl(FieldsCreateDocValue.VAT_OPTIONS);
      }
      defaultValues[FieldsCreateDocValue.VAT_OPTIONS] = 'WITHOUT';
    } else {
      // For other document types, ensure VAT_OPTIONS control exists
      if (!this.lineDetailsForm?.get(FieldsCreateDocValue.VAT_OPTIONS)) {
        this.lineDetailsForm?.addControl(
          FieldsCreateDocValue.VAT_OPTIONS,
          new FormControl('', [Validators.required])
        );
      }
      defaultValues[FieldsCreateDocValue.VAT_OPTIONS] = '';
    }

    this.lineDetailsForm?.reset(defaultValues);
    this.paymentInputForm?.reset();
    this.paymentInputForm?.get('paymentDate')?.setValue(this.generalDetailsForm?.get('docDate')?.value);
    this.editingPaymentIndex.set(null);
    this.paymentsDraft.set([]);
    this.lineItemsDraft.set([]);

    // Reset withholding tax amount when document type changes
    this.withholdingTaxAmount.set(0);
    if (this.withholdingTaxForm) {
      this.withholdingTaxForm.get('withholdingTaxAmount')?.setValue(0);
    }
  }


  onSelectionChange(field: string, event: any): void {
    switch (field) {
      case 'docType':
        if (!event) {
          this.resetDocNumbering();
          return;
        }
        this.onSelectedDoc(event);
        break;
      case 'businessNumber':
        this.resetTransferDetails();
        this.requestAllocationVoluntarily.set(false);
        this.generalDetailsForm.get('docType')?.setValue(""); //To enable switching between businesses and selecting the same document
        this.isFileSelected.set(false);
        this.userDetailsForm.reset();
        this.onBusinessSelection(event);
        break;
      default:
        break;
    }
  }


  confirmCreateDoc(transferReviewed = false): void {
    if (this.documentRequestBusy() || this.transferDecisionVisible()) return;
    if (!transferReviewed && this.supportsTransferDetails()) {
      if (this.transferDetailsForm.invalid) { this.transferDetailsForm.markAllAsTouched(); return; }
      const business = this.selectedBusinessDefaults();
      const next = this.collectTransferDetails();
      const previous = business?.transferDetails ?? null;
      // Clearing an existing account is also a deliberate change, never an implicit deletion.
      if (business?.id != null && !sameTransferDetails(previous, next)) {
        this.transferDecision = { businessId: business.id, businessNumber: business.businessNumber,
          docType: this.fileSelected(), previous, next };
        this.transferDecisionError.set('');
        this.transferDecisionVisible.set(true);
        return;
      }
    }

    const requiresAlloc = this.requiresAllocationNumber();
    const shouldRequestAlloc = this.shouldRequestAllocation();
    const hasAllocNumber = this.allocationNumber();

    if (shouldRequestAlloc) {
      // Above-threshold docs legally require the recipient's tax ID — both for
      // requesting an allocation # from the Tax Authority and for the invoice
      // itself. Block the create flow here and tell the user what to add.
      const recipientId = this.userDetailsForm.get(FieldsCreateDocValue.RECIPIENT_ID)?.value;
      if (!recipientId || !String(recipientId).trim()) {
        if (!requiresAlloc) {
          this.confirmationService.confirm({
            message: 'כדי לבקש מספר הקצאה מרשות המסים יש למלא את מספר העוסק של הלקוח.',
            header: 'נדרש מספר עוסק של הלקוח',
            icon: 'pi pi-exclamation-triangle',
            acceptLabel: 'אישור',
            acceptVisible: true,
            rejectVisible: false,
            acceptButtonStyleClass: 'p-button-contrast',
          });
          return;
        }

        this.confirmationService.confirm({
          message: 'מסמך זה מחייב מספר הקצאה ולכן חובה למלא את מספר ת.ז / ח.פ של הלקוח.',
          header: 'נדרש מספר עוסק של הלקוח',
          icon: 'pi pi-exclamation-triangle',
          acceptLabel: 'אישור',
          acceptVisible: true,
          rejectVisible: false,
          // Match the project's design system (BLACK button).
          acceptButtonStyleClass: 'p-button-contrast',
        });
        return;
      }

      if (!hasAllocNumber) {
        // Let the user choose the automatic SHAAM flow, defer the document, or
        // explicitly issue without an allocation number.
        if (requiresAlloc || this.allocationDraftOpen) {
          this.showAllocationNumberDialog();
        } else {
          this.showVoluntaryAllocationConfirmation();
        }
        return;
      }
    }

    // No allocation required, or one was already supplied — proceed normally.
    this.showDocumentCreationConfirmation();
  }

  private showVoluntaryAllocationConfirmation(): void {
    this.confirmationService.confirm({
      message: 'הבקשה היא וולונטרית, משום שסכום המסמך אינו מחייב מספר הקצאה.<br>האם לבקש מספר הקצאה מרשות המסים לפני הפקת המסמך?',
      header: 'בקשת מספר הקצאה וולונטרית',
      icon: 'pi pi-info-circle',
      acceptLabel: 'בקש מספר הקצאה',
      rejectLabel: 'ביטול',
      acceptVisible: true,
      rejectVisible: true,
      acceptButtonStyleClass: 'p-button-contrast',
      rejectButtonStyleClass: 'p-button-contrast',
      accept: () => this.openShaamDialog(),
    });
  }

  // Show confirmation dialog before creating document
  private showDocumentCreationConfirmation(): void {
    this.confirmationService.confirm({
      message: 'האם אתה בטוח שברצונך להפיק את המסמך?<br>המסמך שיופק הוא מסמך רשמי המחייב על-פי חוק, ולא ניתן לעריכה לאחר ההפקה.',
      header: 'אישור הפקת מסמך',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'הפק',
      rejectLabel: 'ביטול',
      acceptVisible: true,
      rejectVisible: true,
      // Match the project's design system (BLACK buttons) instead of PrimeNG's
      // default green/danger.
      acceptButtonStyleClass: 'p-button-contrast',
      rejectButtonStyleClass: 'p-button-contrast',
      accept: () => {
        this.proceedWithDocumentCreation();
      },
    });
  }

  createDoc(): void {
    if (this.documentRequestBusy()) return;
    // Always call confirmCreateDoc() for validation
    this.confirmCreateDoc();
  }

  // Actual document creation logic (called after all validations pass)
  private proceedWithDocumentCreation(): void {
    if (this.documentRequestBusy()) return;
    this.createPDFIsLoading.set(true);

    let recipientName: string;
    defer(() => {
      const payload = this.buildDocPayload();

      // Ensure docStatus is not DRAFT when creating actual document
      // Remove any DRAFT status that might have been set from draft restoration
      const docData = (payload as any).docData;
      recipientName = docData?.recipientName;
      if (docData && docData.docStatus === 'DRAFT') {
        console.log('⚠️ Removing DRAFT status from payload before document creation');
        delete docData.docStatus;
      }

      console.log('Document creation payload:', {
        docType: docData?.docType,
        docNumber: docData?.docNumber,
        docStatus: docData?.docStatus,
        linesCount: (payload as any).linesData?.length,
        paymentsCount: (payload as any).paymentData?.length
      });

      if (this.savedDraftId) {
        (payload as any).draftId = this.savedDraftId;
        (payload as any).draftVersion = this.savedDraftVersion;
      }
      return this.docCreateService.createDoc(payload);
    }).pipe(
      // Backend now handles: DB transaction + PDF generation + Firebase upload + save paths
      tap((response) => {
        console.log('✅ Document created successfully:', response);
        console.log('Response structure:', {
          success: response.success,
          docNumber: response.docNumber,
          docType: response.docType,
          file: response.file,
          copyFile: response.copyFile,
          generalDocIndex: response.generalDocIndex
        });

        // Validate response has required fields
        if (!response || !response.docNumber) {
          console.error('❌ Invalid response from backend:', response);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: 'המסמך נוצר אך התקבלה תשובה לא תקינה מהשרת',
            life: 5000,
            key: 'br'
          });
          return;
        }

        // If this is a closing document, update the parent document status to CLOSE
        if (this.shouldCloseParentDoc && this.parentDocType && this.parentDocNumber && this.parentBusinessNumber) {
          console.log('Updating parent document status to CLOSE:', {
            businessNumber: this.parentBusinessNumber,
            docNumber: this.parentDocNumber,
            docType: this.parentDocType
          });

          this.documentsService.updateDocStatus(
            this.parentBusinessNumber,
            this.parentDocNumber,
            this.parentDocType,
            'CLOSE'
          ).pipe(
            catchError(err => {
              console.error('Failed to update parent document status:', err);
              // Don't block the success flow if status update fails
              return EMPTY;
            })
          ).subscribe(() => {
            console.log('✅ Parent document status updated to CLOSE');
          });
        }

        // Delete draft from database before showing success dialog
        if (this.selectedBusinessNumber && this.fileSelected()) {
          console.log('Deleting draft after successful document creation...');
          this.docCreateService.deleteDraft(this.selectedBusinessNumber, this.fileSelected()).subscribe({
            next: () => {
              console.log('✅ Draft deleted successfully');
            },
            error: (error) => {
              console.error('Error deleting draft:', error);
              // Don't block success flow if draft deletion fails
            }
          });
        }

        // Show success dialog
        console.log('Opening success dialog with data:', {
          docNumber: response.docNumber,
          file: response.file,
          copyFile: response.copyFile,
          docType: response.docType
        });

        try {
          this.dialogRef = this.dialogService.open(DocSuccessDialogComponent, {
            header: '',
            width: '400px',
            rtl: true,
            data: {
              docNumber: response.docNumber,
              file: response.file,
              copyFile: response.copyFile,
              recipientName,
              docType: this.getHebrewNameDoc(response.docType)
            }
          });
          console.log('✅ Success dialog opened');
        } catch (error) {
          console.error('❌ Error opening success dialog:', error);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: 'שגיאה בפתיחת דיאלוג הצלחה',
            life: 5000,
            key: 'br'
          });
        }

        this.resetDocFormsAndDrafts();
        this.refreshSavedDraftAvailability();
      }),

      // Handle errors – דיאלוג שגיאה למשתמש
      catchError((err) => {
        console.error('❌ Error creating document:', err);
        console.error('Error details:', {
          message: err.message,
          error: err.error,
          status: err.status,
          statusText: err.statusText
        });

        this.showCreateDocErrorDialog.set(true);

        this.messageService.add({
          severity: 'error',
          summary: 'שגיאה',
          detail: 'שגיאה בהפקת המסמך. אנא נסה שנית.',
          life: 5000,
          key: 'br'
        });

        return EMPTY;
      }),

      // Turn off loader no matter what
      finalize(() => {
        this.createPDFIsLoading.set(false);
      })
    ).subscribe();
  }

  closeCreateDocErrorDialog(): void {
    this.showCreateDocErrorDialog.set(false);
  }

  private resetDocFormsAndDrafts(): void {
    if (this.isGeneralExpanded) this.expandGeneralDetails();
    if (this.isUserExpanded()) this.expandUserDetails();
    this.isPaymentExpanded = false;
    this.morePaymentDetails = false;
    this.showGeneralMoreFields = false;
    this.showUserMoreFields = false;
    this.selectedUnit = '%';
    this.value = 0;
    this.clearWorkspaceState();
    this.resetTransferDetails();
    this.generalDetailsForm.reset({
      [DocCreateFields.DOC_VAT_RATE]: 18,
      [FieldsCreateDocValue.DOC_DATE]: new Date(),
      businessNumber: null,
    });

    this.selectedBusinessNumber = '';
    this.loadClients();
    this.selectedBusinessName = '';
    this.selectedBusinessAddress = '';
    this.selectedBusinessPhone = '';
    this.selectedBusinessEmail = '';
    this.showBusinessSelector = true;
    this.selectedClientData = null;
    this.clients.set([]);
    this.filteredClients.set([]);
    this.editingLineIndex.set(null);
    this.sendEmailToRecipient.set(false);
    this.resetDocNumbering();
    this.fileSelected.set(DocumentType.RECEIPT);
    this.userDetailsForm.reset();

    this.lineDetailsForm.reset({
      [FieldsCreateDocValue.UNIT_AMOUNT]: 1,
      // [FieldsCreateDocValue.DISCOUNT]: 0
    });

    this.initialIndexForm.reset();

    // Reset payment method to default and re-create form with today's date
    this.activePaymentMethod = this.paymentMethodOptions.find(m => m.id === 'BANK_TRANSFER') ?? this.paymentMethodOptions[0];
    const resetDocDate = this.generalDetailsForm?.get('docDate')?.value ?? new Date();
    this.createPaymentInputForm(this.activePaymentMethod.id as string, resetDocDate);

    this.lineItemsDraft.set([]);
    this.editingPaymentIndex.set(null);
    this.paymentsDraft.set([]);
    this.totalPayments.set(0);
    this.totalAmount.set(0);

    this.isFileSelected.set(false);
    // this.HebrewNameFileSelected = null;

    // Reset parent document info
    this.parentDocType = null;
    this.parentDocNumber = null;
    this.docSubtitle = null;
    this.allocationNum = null;
    this.shouldCloseParentDoc = false;
    this.parentBusinessNumber = null;

    // Reset allocation number
    this.allocationNumber.set(null);
    this.requestAllocationVoluntarily.set(false);

    // Reset withholding tax
    this.withholdingTaxAmount.set(0);
    if (this.withholdingTaxForm) {
      this.withholdingTaxForm.get('withholdingTaxAmount')?.setValue(0);
    }
    this.isWithholdingTaxExpanded.set(false);
    this.updateDocumentTotalsFromLines();
    this.calcTotals();
    const availableBusinesses = this.gs.businesses();
    if (availableBusinesses.length === 1) {
      const business = availableBusinesses[0];
      this.generalDetailsForm.patchValue({ businessNumber: business.businessNumber });
      this.setSelectedBusiness(business);
      this.showBusinessSelector = false;
    }
    if (this.workspaceReady && this.workspaceIdentity === this.currentWorkspaceIdentity()) {
      this.workspaceStore.write(this.workspaceKey, this.captureWorkspace());
    }
    this.markDocumentClean();
  }


  previewDoc(): void {
    if (this.documentRequestBusy()) return;
    this.createPreviewPDFIsLoading.set(true);
    const originalAllocationNumber = this.allocationNumber();
    let previewWindow: Window | null = null;
    defer(() => {
      previewWindow = this.usesInAppPdfPreview() ? null : window.open('', '_blank');
      writePdfPreviewStatus(previewWindow);
      if (this.requiresAllocationNumber() && !this.allocationNumber()) {
        this.allocationNumber.set('23425576908765532');
      }
      return this.docCreateService.previewDoc(this.buildDocPayload());
    }).pipe(
      tap((res) => {
        if (this.usesInAppPdfPreview() || !previewWindow) {
          this.pdfPreviewBlob.set(res);
          this.pdfPreviewVisible.set(true);
        } else if (!previewWindow.closed) {
          this.fileService.previewFile3(res, previewWindow);
        }
      }),
      catchError(() => {
        writePdfPreviewStatus(previewWindow, true);
        this.messageService.add({severity: 'error', summary: 'שגיאה',
          detail: 'לא ניתן להציג את התצוגה המקדימה. אפשר לנסות שוב.', life: 5000, key: 'br'});
        return EMPTY;
      }),
      finalize(() => {
        this.allocationNumber.set(originalAllocationNumber);
        this.createPreviewPDFIsLoading.set(false);
      }),
    ).subscribe();
  }


  /** Desktop browsers keep the popup preview; mobile and installed PWAs get the in-app viewer. */
  private usesInAppPdfPreview(): boolean {
    return this.genericService.isMobile() || this.genericService.isStandalonePwa();
  }


  closePdfPreview(): void {
    this.pdfPreviewVisible.set(false);
    this.pdfPreviewBlob.set(null);
  }


  /** Formats a Date to YYYY-MM-DD using local timezone (avoids UTC-shift bug in prod). */
  private toLocalDateString(d: Date | string | null | undefined): string | null {
    if (!d) return null;
    const date = d instanceof Date ? d : new Date(d);
    if (isNaN(date.getTime())) return null;
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  }

  buildDocPayload(): DocPayload {
    if (!this.createDocIsValid()) {
      throw new Error('Cannot collect document data: forms are invalid or incomplete.');
    }

    let docPayload: DocPayload;

    const businessType = this.selectedBusinessType();
    const docType = this.generalDetailsForm.get(FieldsCreateDocValue.DOC_TYPE)?.value;
    const docNumber = this.docIndexes.docIndex;
    const generalDocIndex = this.docIndexes.generalIndex;
    const issuerBusinessNumber = this.selectedBusinessNumber;
    const docDescription = this.generalDetailsForm.get(FieldsCreateDocValue.DOC_DESCRIPTION)?.value;
    const docDate = this.toLocalDateString(this.generalDetailsForm.get(FieldsCreateDocValue.DOC_DATE)?.value ?? null);
    // Use allocationNumber from signal if available, otherwise fall back to allocationNum
    const allocationNum = this.allocationNumber() ?? this.allocationNum ?? null;
    const docSubtitle = this.docSubtitle ?? null;
    const parentDocType = this.parentDocType ?? null;
    const parentDocNumber = this.parentDocNumber ?? null;
    const docVatRate = this.generalDetailsForm.get(FieldsCreateDocValue.DOC_VAT_RATE)?.value;
    const currency = this.generalDetailsForm.get(FieldsCreateDocValue.CURRENCY)?.value;
    const recipientName = this.userDetailsForm.get(FieldsCreateDocValue.RECIPIENT_NAME)?.value;
    const recipientId = this.userDetailsForm.get(FieldsCreateDocValue.RECIPIENT_ID)?.value;
    const recipientPhone = this.userDetailsForm.get(FieldsCreateDocValue.RECIPIENT_PHONE)?.value;
    const recipientEmail = this.userDetailsForm.get(FieldsCreateDocValue.RECIPIENT_EMAIL)?.value;
    const recipientAddress = this.userDetailsForm.get(FieldsCreateDocValue.RECIPIENT_ADDRESS)?.value;

    // Build docData object, only including parent fields if they exist
    const docData: any = {
      businessType,
      docType,
      docNumber,
      generalDocIndex,
      issuerBusinessNumber,
      docDescription,
      transferDetails: this.collectTransferDetails(),
      docDate,
      allocationNum,
      docSubtitle,
      parentDocType,
      parentDocNumber,
      docVatRate,
      currency,
      recipientName,
      recipientId,
      recipientPhone,
      recipientEmail,
      recipientAddress,
      totalVatApplicable: Number(this.documentSummary().totalVatApplicable.toFixed(2)),
      totalWithoutVat: Number(this.documentSummary().totalWithoutVat.toFixed(2)),
      totalDiscount: Number(this.documentSummary().totalDiscount.toFixed(2)),
      totalVat: Number(this.documentSummary().totalVat.toFixed(2)),
      sendEmailToRecipient: this.sendEmailToRecipient() && this.canSendEmail(),
      withholdingTaxAmount: this.withholdingTaxAmount() ?? 0,
    };

    docPayload = {
      docData,
      linesData: this.lineItemsDraft(),
      paymentData: this.paymentsDraft().map(p => ({ ...p, paymentDate: this.toLocalDateString(p.paymentDate) })),
    };

    return docPayload;

  }


  addLineDetails(): void {
    const formData = this.lineDetailsForm.value;
    const editingIndex = this.editingLineIndex();

    if (editingIndex !== null) {
      // Update existing line
      console.log("Updating line at index:", editingIndex);
      this.updateLine(editingIndex, formData);
      // For updates, we need to recalculate totals
      this.updateDocumentTotalsFromLines();
      this.calcTotals();
    } else {
      // Add new line
      console.log("Adding new line with form value:", formData);
      this.addNewLine(formData);
    }

    this.lineDetailsForm.reset({
      [FieldsCreateDocValue.UNIT_AMOUNT]: 1,
    });
    this.editingLineIndex.set(null); // Reset editing state
    const docDate = this.generalDetailsForm.get(FieldsCreateDocValue.DOC_DATE)?.value ?? null;
    this.createPaymentInputForm(this.activePaymentMethod.id as string, docDate);
    this.setSumInPaymentForm();
  }

  /**
   * Ensures a value is a valid number, returning defaultValue if not
   */
  private ensureNumber(value: any, defaultValue: number = 0): number {
    if (value == null || value === '') return defaultValue;
    const num = Number(value);
    return isNaN(num) ? defaultValue : num;
  }

  private addNewLine(formData: any): void {
    const lineIndex = this.lineItemsDraft().length;
    const transType = "3";

    // For receipts or EXEMPT businesses, vatOptions won't exist in the form, so set it to 'WITHOUT'
    const isExempt = this.isExemptBusiness();
    const isReceipt = this.fileSelected() === DocumentType.RECEIPT;
    const isTaxInvoiceReceipt = this.fileSelected() === DocumentType.TAX_INVOICE_RECEIPT;

    // Handle vatOptions - it might be a number (index) or string (value)
    let vatOpts: VatType = 'WITHOUT';
    // For TAX_INVOICE_RECEIPT, we also need to handle VAT options (not just RECEIPT)
    if (!isExempt && !isReceipt) {
      const vatOptionsValue = formData.vatOptions;
      console.log("🚀 ~ addNewLine ~ vatOptionsValue:", vatOptionsValue, "type:", typeof vatOptionsValue);

      if (vatOptionsValue !== undefined && vatOptionsValue !== null) {
        if (typeof vatOptionsValue === 'number') {
          // If it's a number, it's probably an index - convert to value
          const vatOptionsArray = this.vatOptions;
          if (vatOptionsArray && vatOptionsArray[vatOptionsValue]) {
            vatOpts = vatOptionsArray[vatOptionsValue].value;
          } else {
            vatOpts = 'WITHOUT';
          }
        } else if (typeof vatOptionsValue === 'string') {
          vatOpts = vatOptionsValue as VatType;
        } else {
          vatOpts = 'WITHOUT';
        }
      }
    } else if (isTaxInvoiceReceipt && !isExempt) {
      // For TAX_INVOICE_RECEIPT, handle VAT options like regular tax invoices
      const vatOptionsValue = formData.vatOptions;

      if (vatOptionsValue !== undefined && vatOptionsValue !== null) {
        if (typeof vatOptionsValue === 'number') {
          const vatOptionsArray = this.vatOptions;
          if (vatOptionsArray && vatOptionsArray[vatOptionsValue]) {
            vatOpts = vatOptionsArray[vatOptionsValue].value;
          } else {
            vatOpts = 'WITHOUT';
          }
        } else if (typeof vatOptionsValue === 'string') {
          vatOpts = vatOptionsValue as VatType;
        } else {
          vatOpts = 'WITHOUT';
        }
      }
    }

    console.log("🚀 ~ addNewLine ~ final vatOpts:", vatOpts);

    const newLine: PartialLineItem = {
      // issuerBusinessNumber: this.selectedBusinessNumber,
      // generalDocIndex: String(this.docIndexes.generalIndex),
      lineNumber: lineIndex + 1,
      description: formData.description,
      unitQuantity: formData.unitAmount,
      sum: formData.sum,
      discount: this.ensureNumber(formData.discount, 0),
      vatOpts: vatOpts,
      vatRate: this.generalDetailsForm.get(FieldsCreateDocValue.DOC_VAT_RATE)?.value,
      docType: this.generalDetailsForm.get(FieldsCreateDocValue.DOC_TYPE)?.value,
      transType: transType,
    };

    this.lineItemsDraft.update(items => [...items, newLine]);
    console.log("🚀 ~ DocCreatePage ~ addNewLine ~ this.lineItemsDraft", this.lineItemsDraft());

    this.calculateVatFieldsForLine(lineIndex);
  }

  private updateLine(index: number, formData: any): void {
    const transType = "3";
    const isExempt = this.isExemptBusiness();
    const isReceipt = this.fileSelected() === DocumentType.RECEIPT;
    const isTaxInvoiceReceipt = this.fileSelected() === DocumentType.TAX_INVOICE_RECEIPT;

    // Handle vatOptions - it might be a number (index) or string (value)
    let vatOpts: VatType = 'WITHOUT';
    if (!isExempt && !isReceipt) {
      const vatOptionsValue = formData.vatOptions;
      if (vatOptionsValue !== undefined && vatOptionsValue !== null) {
        if (typeof vatOptionsValue === 'number') {
          // If it's a number, it's probably an index - convert to value
          const vatOptionsArray = this.vatOptions;
          if (vatOptionsArray && vatOptionsArray[vatOptionsValue]) {
            vatOpts = vatOptionsArray[vatOptionsValue].value;
          } else {
            vatOpts = 'WITHOUT';
          }
        } else if (typeof vatOptionsValue === 'string') {
          vatOpts = vatOptionsValue as VatType;
        } else {
          vatOpts = 'WITHOUT';
        }
      }
    } else if (isTaxInvoiceReceipt && !isExempt) {
      // For TAX_INVOICE_RECEIPT, handle VAT options like regular tax invoices
      const vatOptionsValue = formData.vatOptions;
      if (vatOptionsValue !== undefined && vatOptionsValue !== null) {
        if (typeof vatOptionsValue === 'number') {
          const vatOptionsArray = this.vatOptions;
          if (vatOptionsArray && vatOptionsArray[vatOptionsValue]) {
            vatOpts = vatOptionsArray[vatOptionsValue].value;
          } else {
            vatOpts = 'WITHOUT';
          }
        } else if (typeof vatOptionsValue === 'string') {
          vatOpts = vatOptionsValue as VatType;
        } else {
          vatOpts = 'WITHOUT';
        }
      }
    }

    const updatedLine: PartialLineItem = {
      ...this.lineItemsDraft()[index], // Keep existing properties like calculated VAT fields
      description: formData.description,
      unitQuantity: formData.unitAmount,
      sum: formData.sum,
      discount: this.ensureNumber(formData.discount, 0),
      vatOpts: vatOpts,
      vatRate: this.generalDetailsForm.get(FieldsCreateDocValue.DOC_VAT_RATE)?.value,
    };

    this.lineItemsDraft.update(items =>
      items.map((item, i) => i === index ? updatedLine : item)
    );

    this.calculateVatFieldsForLine(index);
    console.log("🚀 ~ DocCreatePage ~ updateLine ~ updated line", this.lineItemsDraft()[index]);
  }


  calculateVatFieldsForLine(lineIndex: number): void {
    console.log("🚀 ~ DocCreatePage ~ calculateVatFieldsForLine ~ lineIndex", lineIndex);

    const lines = this.lineItemsDraft();
    if (lineIndex >= lines.length) {
      console.error("⚠️ calculateVatFieldsForLine: lineIndex out of bounds", lineIndex, "lines.length:", lines.length);
      return;
    }

    const line = lines[lineIndex]; //Get the line by reference
    console.log("🚀 ~ calculateVatFieldsForLine ~ line before calculation:", line);
    const quantity = Number(line.unitQuantity ?? 1);
    const unitSum = Number(line.sum ?? 0);
    const discount = Number(line.discount ?? 0);

    // Convert vatOpts to string if it's a number (index)
    let vatOption: VatType = 'WITHOUT';
    if (typeof line.vatOpts === 'number') {
      // If it's a number, it's probably an index - convert to value
      const vatOptionsArray = this.vatOptions;
      if (vatOptionsArray && vatOptionsArray[line.vatOpts]) {
        vatOption = vatOptionsArray[line.vatOpts].value;
      } else {
        vatOption = 'WITHOUT';
      }
    } else if (typeof line.vatOpts === 'string') {
      vatOption = line.vatOpts as VatType;
    }

    console.log("🚀 ~ calculateVatFieldsForLine ~ vatOpts:", line.vatOpts, "converted to vatOption:", vatOption);

    const vatRate = Number(line.vatRate ?? 0);

    const lineGross = unitSum * quantity;
    let sumBefVatPerUnit = 0;
    let disBefVatPerLine = 0;
    let sumAftDisBefVatPerLine = 0;
    let vatPerLine = 0;
    let sumAftDisWithVat = 0;

    switch (vatOption) {
      case 'INCLUDE': {
        sumBefVatPerUnit = unitSum / (1 + vatRate / 100);
        disBefVatPerLine = discount / (1 + vatRate / 100);
        sumAftDisBefVatPerLine = (lineGross - discount) / (1 + vatRate / 100);
        vatPerLine = (lineGross - discount) - sumAftDisBefVatPerLine;
        sumAftDisWithVat = lineGross - discount;
        break;
      }

      case 'EXCLUDE': {
        sumBefVatPerUnit = unitSum;
        disBefVatPerLine = discount;
        sumAftDisBefVatPerLine = lineGross - discount;
        vatPerLine = sumAftDisBefVatPerLine * (vatRate / 100);
        sumAftDisWithVat = sumAftDisBefVatPerLine + vatPerLine;
        break;
      }

      case 'WITHOUT': {
        sumBefVatPerUnit = unitSum;
        disBefVatPerLine = discount;
        sumAftDisBefVatPerLine = lineGross - discount;
        vatPerLine = 0;
        sumAftDisWithVat = sumAftDisBefVatPerLine;
        break;
      }

      default:
        throw new Error(`Unhandled VAT option: ${vatOption}`);
    }

    // Update the line with calculated fields
    const updatedLine = {
      ...line,
      vatOpts: vatOption, // Update vatOpts to the converted string value
      sumBefVatPerUnit: Number(sumBefVatPerUnit.toFixed(2)),
      disBefVatPerLine: Number(disBefVatPerLine.toFixed(2)),
      sumAftDisBefVatPerLine: Number(sumAftDisBefVatPerLine.toFixed(2)),
      vatPerLine: Number(vatPerLine.toFixed(2)),
      sumAftDisWithVat: Number(sumAftDisWithVat.toFixed(2)),
    };

    // Update the signal with the new line
    this.lineItemsDraft.update(items =>
      items.map((item, i) => i === lineIndex ? updatedLine : item)
    );
    console.log("🚀 ~ DocCreatePage ~ calculateVatFieldsForLine ~ line after calaulate", updatedLine);

    // Update totals after calculating VAT fields
    this.updateDocumentTotalsFromLines();
    this.calcTotals();
  }


  updateDocumentTotalsFromLines(): void {

    // Build a fresh summary object — mutating the existing signal value in
    // place doesn't trigger reactivity (computeds like `requiresAllocationNumber`
    // depend on identity, not deep changes).
    const summary: DocumentSummary = {
      totalVatApplicable: 0,
      totalWithoutVat: 0,
      totalDiscount: 0,
      totalVat: 0,
    };

    for (const line of this.lineItemsDraft()) {
      const lineSum = Number((line.sumBefVatPerUnit ?? 0) * (line.unitQuantity ?? 1));
      if (line.vatOpts === 'WITHOUT') {
        summary.totalWithoutVat += lineSum;
      } else {
        summary.totalVatApplicable += lineSum;
        summary.totalVat += Number(line.vatPerLine ?? 0);
      }
      // All document summary amounts are before VAT. For VAT-inclusive input,
      // `line.discount` is the gross amount entered by the user while
      // `disBefVatPerLine` is its calculated net equivalent.
      summary.totalDiscount += Number(line.disBefVatPerLine ?? line.discount ?? 0);
    }

    this.documentSummary.set(summary);
    console.log("🚀 ~ updateDocumentTotalsFromLines ~ this.documentSummary():", summary);

    // Same here: assemble a new totals object and `.set()` it so computeds
    // (including requiresAllocationNumber) actually re-evaluate.
    const totals: DocumentTotals = this.isExemptBusiness()
      ? {
          sumBefDisBefVat: summary.totalWithoutVat,
          disSum: summary.totalDiscount,
          sumAftDisBefVat: summary.totalWithoutVat - summary.totalDiscount,
          vatSum: 0,
          sumAftDisWithVat: summary.totalWithoutVat - summary.totalDiscount,
        }
      : (() => {
          const sumBefDisBefVat = summary.totalVatApplicable + summary.totalWithoutVat;
          const sumAftDisBefVat = sumBefDisBefVat - summary.totalDiscount;
          return {
            sumBefDisBefVat,
            disSum: summary.totalDiscount,
            sumAftDisBefVat,
            vatSum: summary.totalVat,
            sumAftDisWithVat: sumAftDisBefVat + summary.totalVat,
          };
        })();

    this.documentTotals.set(totals);
  }


  calcTotals(): void {

    this.amountSubjectToVAT = 0;
    this.totalNonVATAmount = 0;
    this.totalDiscount = 0;
    this.totalVatAmount = 0;
    this.totalAmount.set(0);
    for (const line of this.lineItemsDraft()) {
      if (!line.sumBefVatPerUnit && line.sumBefVatPerUnit !== 0) {
        console.warn("⚠️ calcTotals: Line missing calculated fields, skipping:", line);
        continue;
      }

      if (line.vatOpts === 'WITHOUT') {
        this.totalNonVATAmount += Number((line.sumBefVatPerUnit ?? 0) * (line.unitQuantity ?? 1));
      }
      else {
        this.amountSubjectToVAT += Number((line.sumBefVatPerUnit ?? 0) * (line.unitQuantity ?? 1));
      }
      this.totalDiscount += Number(line.disBefVatPerLine ?? 0);
      this.totalVatAmount += Number(line.vatPerLine ?? 0);
    }
    // this.totalVatAmount = this.amountSubjectToVAT * (this.vatRate / 100);

    this.totalAmount.set(this.amountSubjectToVAT + this.totalVatAmount + this.totalNonVATAmount - this.totalDiscount);
  }


  createPaymentInputForm(paymentMethod: string, docDate: Date | null = null): void {

    const sum = this.documentTotals().sumAftDisWithVat;

    // Build the section form using the builder and extract the inner section group as the working form
    const built = this.docCreateBuilderService.buildDocCreateForm([paymentMethod as SectionKeysEnum]);
    const sectionForm = built.get(paymentMethod) as FormGroup;
    this.paymentInputForm = sectionForm ?? built; // fallback just in case

    // Expose fields for rendering
    this.paymentsArray = this.docCreateBuilderService.getBaseFieldsBySection(paymentMethod as SectionKeysEnum);

    // Apply default values based on current doc context
    if (this.paymentInputForm.get('paymentDate')) {
      // Normalize to Date object — dataType="date" requires a Date, not a string
      const dateValue = docDate instanceof Date ? docDate : (docDate ? new Date(docDate) : new Date());
      this.paymentInputForm.get('paymentDate')?.setValue(isNaN(dateValue.getTime()) ? new Date() : dateValue);
    }
    if (this.paymentInputForm.get('sum')) {
      this.paymentInputForm.get('sum')?.setValue(sum);
    }
  }

  setSumInPaymentForm(): void {
    if (this.chargesPaymentsDifference() > 0 || (this.isReceiptDocument() && this.totalAmount() < 0 && this.chargesPaymentsDifference() < 0)) {
      this.paymentInputForm?.get('paymentSum')?.setValue(this.chargesPaymentsDifference());
    }
  }


  onPaymentMethodChange(paymentMethod: MenuItem): void {
    this.editingPaymentIndex.set(null);
    this.activePaymentMethod = paymentMethod;
    const docDate = this.generalDetailsForm.get(FieldsCreateDocValue.DOC_DATE)?.value ?? null;
    this.createPaymentInputForm(this.activePaymentMethod.id as string, docDate);
    this.setSumInPaymentForm();
  }

  onPaymentMethodIdChange(value: string | number): void {
    const paymentMethod = this.paymentMethodOptions.find(method => method.id === String(value));
    if (paymentMethod) {
      this.onPaymentMethodChange(paymentMethod);
    }
  }

  /** Mobile-only: receives a method id string and delegates to onPaymentMethodChange */
  onMobilePaymentMethodChange(methodId: string): void {
    const method = this.paymentMethodOptions.find(m => m.id === methodId);
    if (method) this.onPaymentMethodChange(method as MenuItem);
  }

  onMobileUpdatePayment(event: { index: number; formValue: any; method: string }): void {
    const { index, formValue, method } = event;
    this.replacePayment(index, formValue, method);
    this.setSumInPaymentForm();
  }

  /** Builds a normalized payment entry from raw form values. */
  private buildPaymentEntry(formValue: any, method: string, lineNumber: number) {
    const selectedBank = bankOptionsList.find(bank => bank.value === (formValue.bankNumber ?? formValue.bankName));
    return {
      ...formValue,
      paymentSum: formValue.paymentSum
        ? Number(formValue.paymentSum.toString().replace(/^0+(?!\.)/, ''))
        : null,
      paymentLineNumber: lineNumber,
      paymentMethod: method,
      hebrewBankName: selectedBank ? selectedBank.name : '',
      bankNumber: selectedBank?.value ?? '',
    };
  }

  /** Replaces the payment at `index` (shared by desktop and mobile edit) and recalculates the total. */
  private replacePayment(index: number, formValue: any, method: string): void {
    const updatedPayment = this.buildPaymentEntry(formValue, method, index + 1);
    this.paymentsDraft.update(items => items.map((p, i) => i === index ? updatedPayment : p));
    this.recalcTotalPayments();
  }

  private recalcTotalPayments(): void {
    this.totalPayments.set(this.paymentsDraft().reduce((total, payment) => total + Number(payment.paymentSum), 0));
  }

  private restorePayments(paymentData: any[]): void {
    this.editingPaymentIndex.set(null);
    this.paymentsDraft.set(normalizeRestoredPayments(paymentData));
    this.recalcTotalPayments();
  }

  /** Keeps paymentLineNumber sequential and unique after any removal. */
  private renumberPayments(): void {
    this.paymentsDraft.update(items => items.map((p, i) => ({ ...p, paymentLineNumber: i + 1 })));
  }

  getPaymentFields(section: string) {
    return this.docCreateBuilderService.getBaseFieldsBySection(section as SectionKeysEnum);
  }


  addPayment(): void {
    const editingIndex = this.editingPaymentIndex();
    if (editingIndex !== null) {
      this.replacePayment(editingIndex, this.paymentInputForm.value, this.activePaymentMethod.id as string);
      this.resetPaymentFormToAddMode();
      return;
    }

    const paymentEntry = this.buildPaymentEntry(
      this.paymentInputForm.value,
      this.activePaymentMethod.id as string,
      this.paymentsDraft().length + 1,
    );
    this.paymentsDraft.update(items => [...items, paymentEntry]);
    this.recalcTotalPayments();
    this.resetPaymentFormToAddMode();
  }

  /** Desktop: load a saved payment into the payment form for editing. */
  editPayment(index: number): void {
    const payment = this.paymentsDraft()[index];
    if (!payment) return;
    const method = this.paymentMethodOptions.find(m => m.id === payment.paymentMethod) ?? this.activePaymentMethod;
    this.activePaymentMethod = method;
    const docDate = this.generalDetailsForm.get(FieldsCreateDocValue.DOC_DATE)?.value ?? null;
    this.createPaymentInputForm(method.id as string, docDate);
    this.paymentInputForm.patchValue({
      ...payment,
      paymentDate: payment.paymentDate ? new Date(payment.paymentDate) : this.paymentInputForm.get('paymentDate')?.value,
    });
    this.editingPaymentIndex.set(index);

    setTimeout(() => {
      document.querySelector('.line-item-row')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  }

  cancelPaymentEdit(): void {
    this.resetPaymentFormToAddMode();
  }

  /** Clears edit state and rebuilds an empty payment form for the active method. */
  private resetPaymentFormToAddMode(): void {
    this.editingPaymentIndex.set(null);
    const docDate = this.generalDetailsForm.get(FieldsCreateDocValue.DOC_DATE)?.value ?? null;
    this.createPaymentInputForm(this.activePaymentMethod.id as string, docDate);
    this.setSumInPaymentForm();
  }


  editLine(index: number): void {
    const line = this.lineItemsDraft()[index];
    console.log("Editing line at index:", index, line);

    // Populate the form with the line data
    this.lineDetailsForm.patchValue({
      [FieldsCreateDocValue.LINE_DESCRIPTION]: line.description,
      [FieldsCreateDocValue.UNIT_AMOUNT]: line.unitQuantity,
      [FieldsCreateDocValue.SUM]: line.sum,
      [FieldsCreateDocValue.DISCOUNT]: line.discount || 0,
      ...(this.fileSelected() !== DocumentType.RECEIPT && {
        [FieldsCreateDocValue.VAT_OPTIONS]: line.vatOpts
      })
    });

    // Set the editing index
    this.editingLineIndex.set(index);

    // Optional: scroll to the form for better UX
    setTimeout(() => {
      const formElement = document.querySelector('.line-details-form');
      if (formElement) {
        formElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 100);
  }

  cancelEdit(): void {
    this.editingLineIndex.set(null);
    this.lineDetailsForm.reset({
      [FieldsCreateDocValue.UNIT_AMOUNT]: 1,
    });
  }

  deleteLine(index: number): void {
    // If we're deleting the line being edited, reset editing state
    if (this.editingLineIndex() === index) {
      this.cancelEdit();
    } else if (this.editingLineIndex() !== null && this.editingLineIndex()! > index) {
      // Adjust the editing index if we're deleting a line before it
      this.editingLineIndex.set(this.editingLineIndex()! - 1);
    }

    this.lineItemsDraft.update(items => items.filter((_, i) => i !== index));
    this.updateDocumentTotalsFromLines();
    this.calcTotals();
    this.setSumInPaymentForm();
  }

  /** Mobile-only: delete with a confirmation dialog before removing the line. */
  deleteLineWithConfirm(index: number): void {
    this.confirmationService.confirm({
      message: 'האם אתה בטוח שברצונך למחוק את הפריט?',
      header: 'מחיקת פריט',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'מחק',
      rejectLabel: 'ביטול',
      acceptButtonStyleClass: 'p-button-danger',
      accept: () => this.deleteLine(index),
    });
  }

  deletePayment(index: number): void {
    const editingIndex = this.editingPaymentIndex();
    const deletingEdited = editingIndex === index;
    if (deletingEdited) {
      this.editingPaymentIndex.set(null);
    } else if (editingIndex !== null && editingIndex > index) {
      this.editingPaymentIndex.set(editingIndex - 1);
    }
    this.paymentsDraft.update(items => items.filter((_, i) => i !== index));
    this.renumberPayments();
    this.recalcTotalPayments();
    // Keep the in-progress edit form intact when another row is deleted
    if (editingIndex !== null && !deletingEdited) {
      this.setSumInPaymentForm();
      return;
    }
    const docDate = this.generalDetailsForm?.get(FieldsCreateDocValue.DOC_DATE)?.value ?? new Date();
    this.createPaymentInputForm(this.activePaymentMethod.id as string, docDate);
    this.setSumInPaymentForm();
  }


  /**
   * Prefill the form when navigating from an opposite-doc action (e.g., from incomes list)
   */
  private prefillFromOppositeDoc(allBusinesses: Business[]): boolean {

    const payload = this.entryIntent.oppositeDocPayload;
    delete this.entryIntent.oppositeDocPayload;

    if (!payload) {
      return false;
    }

    const targetDocType = payload.docType ?? DocumentType.CREDIT_INVOICE;

    // Set business context
    const selectedBusiness = allBusinesses.find(b => b.businessNumber === payload.businessNumber)
      ?? allBusinesses[0];

    if (selectedBusiness) {
      this.setSelectedBusiness(selectedBusiness);
      this.generalDetailsForm.patchValue({ businessNumber: selectedBusiness.businessNumber });
      this.showBusinessSelector = false;
    }

    // Reset docIndexes to ensure we don't use stale values from parent document
    // The handleDocIndexes call inside onSelectedDoc will fetch fresh indexes from backend
    this.docIndexes = { docIndex: 0, generalIndex: 0, isInitial: false };

    // Set doc type and trigger existing doc-type setup
    this.generalDetailsForm.patchValue({ docType: targetDocType });
    this.onSelectedDoc(targetDocType);

    // Dates
    const docDate = payload.sourceDoc?.docDate ? new Date(payload.sourceDoc.docDate) : new Date();
    this.generalDetailsForm.get(FieldsCreateDocValue.DOC_DATE)?.setValue(docDate);

    // Set parent document info and subtitle
    // sourceDoc.docType should be the enum, but fallback to docTypeName (Hebrew) if needed
    console.log("🔥 prefillFromOppositeDoc - payload.sourceDoc:", payload.sourceDoc);
    console.log("🔥 prefillFromOppositeDoc - payload.sourceDoc.docType:", payload.sourceDoc?.docType);
    console.log("🔥 prefillFromOppositeDoc - payload.sourceDoc.docTypeName:", payload.sourceDoc?.docTypeName);
    console.log("🔥 prefillFromOppositeDoc - payload.sourceDoc.docNumber:", payload.sourceDoc?.docNumber);

    let sourceDocType: DocumentType | null = null;

    // First, try to use the docType from sourceDoc (should be enum)
    if (payload.sourceDoc?.docType) {
      const docTypeValue = payload.sourceDoc.docType;
      console.log("🔥 prefillFromOppositeDoc - checking docType:", docTypeValue);
      console.log("🔥 prefillFromOppositeDoc - DocumentType values:", Object.values(DocumentType));

      if (Object.values(DocumentType).includes(docTypeValue as DocumentType)) {
        sourceDocType = docTypeValue as DocumentType;
        console.log("🔥 prefillFromOppositeDoc - found valid enum:", sourceDocType);
      } else {
        console.log("🔥 prefillFromOppositeDoc - docType is not a valid enum, trying Hebrew name");
      }
    }

    if (!sourceDocType && payload.sourceDoc?.docTypeName) {
      // If not found, try to find enum from Hebrew name
      console.log("🔥 prefillFromOppositeDoc - searching for enum from Hebrew name:", payload.sourceDoc.docTypeName);
      const found = Object.entries(DocTypeDisplayName).find(
        ([_, name]) => name === payload.sourceDoc.docTypeName
      );
      if (found) {
        sourceDocType = found[0] as DocumentType;
        console.log("🔥 prefillFromOppositeDoc - found enum from Hebrew name:", sourceDocType);
      } else {
        console.log("🔥 prefillFromOppositeDoc - could not find enum from Hebrew name");
      }
    }

    // Extract docNumber - try multiple possible field names
    const sourceDocNumber = payload.sourceDoc?.docNumber ??
      payload.sourceDoc?.doc_number ??
      (payload.sourceDoc as any)?.docNumber ??
      '';
    console.log("🔥 prefillFromOppositeDoc - sourceDocNumber:", sourceDocNumber);
    console.log("🔥 prefillFromOppositeDoc - payload.sourceDoc keys:", Object.keys(payload.sourceDoc || {}));

    const sourceDocHebrewName = sourceDocType ?
      this.getHebrewNameDoc(sourceDocType) :
      (payload.sourceDoc?.docTypeName || '');
    const targetDocHebrewName = this.getHebrewNameDoc(targetDocType);

    console.log("🔥 prefillFromOppositeDoc - sourceDocHebrewName:", sourceDocHebrewName);
    console.log("🔥 prefillFromOppositeDoc - targetDocHebrewName:", targetDocHebrewName);

    // Check if this is a negative receipt (created from "הפק קבלה במינוס" button)
    const isNegativeReceipt = payload.isNegativeReceipt === true;

    // Store shouldCloseParentDoc flag and parent business number
    this.shouldCloseParentDoc = payload.shouldCloseParentDoc ?? false;
    this.parentBusinessNumber = payload.businessNumber ?? null;

    // Store parent document fields in class variables (will be saved in buildDocPayload)
    // Set subtitle if we have source doc info (even if enum is not found, use Hebrew name)
    if (sourceDocNumber && sourceDocHebrewName) {
      // Only set parentDocType and parentDocNumber if we have a valid enum value
      if (sourceDocType) {
        this.parentDocType = sourceDocType;
        this.parentDocNumber = String(sourceDocNumber);
      } else {
        // If no enum found, set to null (but still create subtitle)
        this.parentDocType = null;
        this.parentDocNumber = null;
      }

      // Set subtitle: "קבלה עבור חשבון עסקה מספר 12345"
      // Special case: "קבלת זיכוי עבור קבלה מספר ..." for negative receipt (קבלה במינוס)
      if (isNegativeReceipt && sourceDocType === DocumentType.RECEIPT) {
        this.docSubtitle = `קבלת זיכוי עבור קבלה מספר ${sourceDocNumber}`;
      } else {
        // Format: [target doc name] עבור [source doc name] מספר [source doc number]
        this.docSubtitle = `${targetDocHebrewName} עבור ${sourceDocHebrewName} מספר ${sourceDocNumber}`;
      }
      console.log("🔥 prefillFromOppositeDoc - SET parentDocType:", this.parentDocType);
      console.log("🔥 prefillFromOppositeDoc - SET parentDocNumber:", this.parentDocNumber);
      console.log("🔥 prefillFromOppositeDoc - SET docSubtitle:", this.docSubtitle);
    } else {
      // Reset if invalid
      this.parentDocType = null;
      this.parentDocNumber = null;
      this.docSubtitle = null;
      this.shouldCloseParentDoc = false;
      this.parentBusinessNumber = null;
      console.log("🔥 prefillFromOppositeDoc - RESET (invalid values)");
      console.log("🔥 prefillFromOppositeDoc - sourceDocNumber:", sourceDocNumber, "sourceDocHebrewName:", sourceDocHebrewName);
    }

    // Client info (best-effort)
    this.userDetailsForm.patchValue({
      [FieldsCreateDocValue.RECIPIENT_NAME]: payload.sourceDoc?.recipientName ?? payload.sourceDoc?.clientName ?? '',
      [FieldsCreateDocValue.RECIPIENT_ID]: payload.sourceDoc?.recipientId ?? '',
      [FieldsCreateDocValue.RECIPIENT_EMAIL]: payload.sourceDoc?.recipientEmail ?? '',
      [FieldsCreateDocValue.RECIPIENT_PHONE]: payload.sourceDoc?.recipientPhone ?? '',
    });

    // Prefill lines: use all available source lines if provided; otherwise use a single aggregate line
    const sourceLines = this.extractSourceLines(payload.sourceDoc);

    if (Array.isArray(sourceLines) && sourceLines.length > 0) {
      // Clear any existing draft and add all lines
      this.lineItemsDraft.set([]);
      sourceLines.forEach((ln: any, idx: number) => {
        const mapped = this.mapSourceLineToForm(ln, idx, targetDocType, isNegativeReceipt);
        this.addPrefilledLine(mapped);
        // Reset the form after each line is added to clear the draft
        this.lineDetailsForm.reset({
          [FieldsCreateDocValue.UNIT_AMOUNT]: 1,
        });
      });
    } else {
      // Fallback to a single aggregate line (gross sum)
      const rawSum = payload.sourceDoc?.sumAftDisWithVAT ?? payload.sourceDoc?.sum ?? 0;
      let numericSum = Number(String(rawSum).replace(/,/g, '')) || 0;

      // If this is a negative receipt, make the sum negative
      if (isNegativeReceipt) {
        numericSum = -Math.abs(numericSum);
      }

      const linePatch: any = {
        [FieldsCreateDocValue.LINE_DESCRIPTION]: `זיכוי עבור מסמך ${payload.sourceDoc?.docNumber ?? ''}`.trim(),
        [FieldsCreateDocValue.UNIT_AMOUNT]: 1,
        [FieldsCreateDocValue.SUM]: numericSum,
      };

      if (this.lineDetailsForm.get(FieldsCreateDocValue.VAT_OPTIONS)) {
        // The source sum is gross (includes VAT), so mark it as INCLUDE
        linePatch[FieldsCreateDocValue.VAT_OPTIONS] = 'INCLUDE';
      }

      this.lineDetailsForm.patchValue(linePatch);
      this.addPrefilledLine(linePatch);
    }

    if (isNegativeReceipt && targetDocType === DocumentType.RECEIPT) {
      this.generalDetailsForm.get(FieldsCreateDocValue.CURRENCY)?.setValue(payload.sourceDoc?.currency ?? 'ILS');
      const payments = normalizeRestoredPayments(payload.sourceDoc?.paymentData ?? [])
        .map(payment => ({ ...payment, paymentSum: -Math.abs(payment.paymentSum) }));
      this.restorePayments(payments);
      this.paymentInputForm?.get('paymentSum')?.reset();
      this.setSumInPaymentForm();
    }

    // Ensure validation signals reflect current values
    this.generalDetailsForm.updateValueAndValidity();
    this.userDetailsForm.updateValueAndValidity();
    this.generalFormIsValidSignal.set(this.generalDetailsForm.valid);
    this.userFormIsValidSignal.set(this.userDetailsForm.valid);

    return true;
  }

  /**
   * Adds a prefilled line to the draft and recalculates totals.
   */
  private addPrefilledLine(formData: any): void {
    this.addNewLine(formData);
    // updateDocumentTotalsFromLines and calcTotals are already called in addNewLine
    this.setSumInPaymentForm();
  }

  /**
   * Extract source lines from various possible payload shapes.
   */
  private extractSourceLines(sourceDoc: any): any[] | null {
    if (!sourceDoc) return null;
    const directKeys = [
      'linesData',
      'lines',
      'lineItems',
      'docLines',
      'items',
      'details',
      'line_items',
      'lineItemsData',
    ];
    for (const key of directKeys) {
      const arr = (sourceDoc as any)?.[key];
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }

    // Fallback: find first array of objects with description/sum-ish fields
    const candidate = Object.values(sourceDoc).find(
      (v: any) =>
        Array.isArray(v) &&
        v.some(
          (x: any) =>
            x && typeof x === 'object' &&
            ('description' in x ||
              'lineDescription' in x ||
              'sum' in x ||
              'sumAftDisWithVAT' in x ||
              'sumAftDisWithVat' in x)
        )
    );
    return Array.isArray(candidate) && candidate.length > 0 ? candidate as any[] : null;
  }

  /**
   * Map a source document line (from opposite-doc payload) to line form values.
   */
  private mapSourceLineToForm(line: any, idx: number, targetDocType?: DocumentType, isNegativeReceipt: boolean = false): any {
    const description = line?.description ?? line?.lineDescription ?? '';
    const qty = Number(line?.unitQuantity ?? line?.unitAmount ?? line?.quantity ?? 1);

    // Determine the target document type to know if we need VAT
    const docType = targetDocType ?? this.fileSelected();
    const isReceipt = docType === DocumentType.RECEIPT;
    const isTaxInvoiceReceipt = docType === DocumentType.TAX_INVOICE_RECEIPT;
    // Only RECEIPT should use total with VAT - TAX_INVOICE_RECEIPT should use price before VAT
    const shouldUseTotalWithVat = isReceipt;

    // For receipts: we need the total WITH VAT (sumAftDisWithVat) divided by quantity
    // For tax invoices and tax invoice receipts: we need the price before VAT (sumBefVatPerUnit or calculated)
    let unitPrice = 0;
    let selectedVatOption: VatType = 'EXCLUDE';
    let defaultVatOption: VatType = 'EXCLUDE';

    if (shouldUseTotalWithVat) {
      // Receipts are always WITHOUT VAT in the form, but we need to use the total WITH VAT from source
      // because the receipt should show the same total amount as the original invoice
      // So we take sumAftDisWithVat (total with VAT) and divide by quantity
      const totalWithVat = line?.sumAftDisWithVat ?? line?.sumAftDisWithVAT ??
        (line?.sumAftDisBefVatPerLine != null && line?.vatPerLine != null ?
          Number(line.sumAftDisBefVatPerLine) + Number(line.vatPerLine) : null) ??
        line?.sum ?? 0;
      const numericTotal = Number(String(totalWithVat).replace(/,/g, '')) || 0;
      unitPrice = qty > 0 ? numericTotal / qty : numericTotal;
    } else {
      // For tax invoices and tax invoice receipts: always extract the price BEFORE VAT from source
      // We'll calculate the final price based on the selected VAT option later

      // First, determine the source line's VAT option to know how to extract the price
      const sourceVatOpts = line?.vatOpts ?? line?.vatOptions;
      console.log("🚀 ~ mapSourceLineToForm ~ sourceVatOpts:", sourceVatOpts, "type:", typeof sourceVatOpts, "line:", line);
      let priceBeforeVat = 0;
      const vatRate = Number(line?.vatRate ?? this.generalDetailsForm.get(FieldsCreateDocValue.DOC_VAT_RATE)?.value ?? 18);

      // Determine the default VAT option from source line
      // Default to EXCLUDE (price before VAT) - this is the most common case
      defaultVatOption = 'EXCLUDE';

      // Convert sourceVatOpts to string if it's a number (index)
      // Backend enum: INCLUDE=1, EXCLUDE=2, WITHOUT=3
      // Frontend array: [0]=INCLUDE, [1]=EXCLUDE, [2]=WITHOUT
      let sourceVatOptsString: VatType | null = null;
      if (typeof sourceVatOpts === 'number') {
        // Backend uses 1-based enum (1=INCLUDE, 2=EXCLUDE, 3=WITHOUT)
        // Frontend uses 0-based array ([0]=INCLUDE, [1]=EXCLUDE, [2]=WITHOUT)
        // So we need to convert: backend 1 -> frontend 0, backend 2 -> frontend 1, backend 3 -> frontend 2
        const frontendIndex = sourceVatOpts - 1;
        const vatOptionsArray = this.vatOptions;
        if (vatOptionsArray && vatOptionsArray[frontendIndex]) {
          sourceVatOptsString = vatOptionsArray[frontendIndex].value;
          console.log("🚀 ~ mapSourceLineToForm ~ Converted backend enum", sourceVatOpts, "to frontend index", frontendIndex, "value:", sourceVatOptsString);
        } else {
          console.warn("🚀 ~ mapSourceLineToForm ~ Invalid vatOpts number:", sourceVatOpts, "frontendIndex:", frontendIndex);
        }
      } else if (typeof sourceVatOpts === 'string') {
        sourceVatOptsString = sourceVatOpts as VatType;
      }

      // First priority: use sourceVatOpts if available
      if (sourceVatOptsString && (sourceVatOptsString === 'INCLUDE' || sourceVatOptsString === 'EXCLUDE' || sourceVatOptsString === 'WITHOUT')) {
        defaultVatOption = sourceVatOptsString;
        console.log("🚀 ~ mapSourceLineToForm ~ Using sourceVatOptsString:", sourceVatOptsString);
      } else {
        // Fallback: check if vatPerLine is 0 - that indicates WITHOUT VAT
        const vatPerLine = Number(line?.vatPerLine ?? 0);
        const sumAftDisWithVat = Number(line?.sumAftDisWithVat ?? line?.sumAftDisWithVAT ?? 0);
        const sumAftDisBefVatPerLine = Number(line?.sumAftDisBefVatPerLine ?? 0);

        if (vatPerLine === 0 && sumAftDisWithVat === sumAftDisBefVatPerLine && sumAftDisBefVatPerLine > 0) {
          // If vatPerLine is 0 and sumAftDisWithVat equals sumAftDisBefVatPerLine, it's WITHOUT VAT
          defaultVatOption = 'WITHOUT';
          console.log("🚀 ~ mapSourceLineToForm ~ Detected WITHOUT VAT from vatPerLine === 0 (fallback)");
        }
      }

      // Extract price based on source VAT option (use defaultVatOption which is already converted)
      // First, always extract the base price before VAT from the source line
      if (line?.sumBefVatPerUnit != null) {
        // Best case: we have the unit price before VAT directly
        priceBeforeVat = Number(line.sumBefVatPerUnit);
      } else if (line?.sumAftDisBefVatPerLine != null && qty > 0) {
        // Second best: total before VAT after discount, divide by quantity
        priceBeforeVat = Number(line.sumAftDisBefVatPerLine) / qty;
      } else {
        // Fallback: try to calculate from total with VAT
        const sumAftDisWithVat = Number(line?.sumAftDisWithVat ?? line?.sumAftDisWithVAT ?? 0);
        const vatPerLine = Number(line?.vatPerLine ?? 0);

        if (sumAftDisWithVat > 0 && vatPerLine > 0) {
          // If we have total with VAT and VAT amount, calculate price before VAT
          priceBeforeVat = (sumAftDisWithVat - vatPerLine) / qty;
        } else if (sumAftDisWithVat > 0 && vatRate > 0 && defaultVatOption === 'INCLUDE') {
          // If we have total with VAT and VAT rate, and it's INCLUDE, calculate price before VAT
          priceBeforeVat = sumAftDisWithVat / (1 + vatRate / 100) / qty;
        } else if (defaultVatOption === 'WITHOUT') {
          // For WITHOUT: sumAftDisWithVat is the price without VAT (no VAT was added)
          priceBeforeVat = qty > 0 ? sumAftDisWithVat / qty : sumAftDisWithVat;
        } else {
          // Last resort: use generic sum
          const rawSum = Number(line?.sum ?? line?.total ?? 0);
          priceBeforeVat = qty > 0 ? rawSum / qty : rawSum;
        }
      }

      // Calculate unitPrice based on the selected VAT option
      // If INCLUDE: user enters total with VAT, so we need to use the total with VAT from source
      // If EXCLUDE: user enters price before VAT, so we use priceBeforeVat
      // If WITHOUT: user enters price without VAT, so we use priceBeforeVat
      if (defaultVatOption === 'INCLUDE') {
        // For INCLUDE, the user enters the total with VAT
        // So we need to use sumAftDisWithVat from source
        const sumAftDisWithVat = Number(line?.sumAftDisWithVat ?? line?.sumAftDisWithVAT ?? 0);
        if (sumAftDisWithVat > 0) {
          unitPrice = qty > 0 ? sumAftDisWithVat / qty : sumAftDisWithVat;
        } else {
          // Fallback: calculate from priceBeforeVat
          unitPrice = priceBeforeVat * (1 + vatRate / 100);
        }
      } else {
        // For EXCLUDE or WITHOUT, use price before VAT
        unitPrice = priceBeforeVat;
      }

      // Store selectedVatOption for later use in formData
      selectedVatOption = defaultVatOption;
    }

    // Determine VAT options for the form (for receipts, set here)
    if (isReceipt) {
      selectedVatOption = 'WITHOUT';
    }

    // If this is a negative receipt, make the unit price negative
    let finalUnitPrice = unitPrice;
    if (isNegativeReceipt) {
      finalUnitPrice = -Math.abs(unitPrice);
    }

    const formData: any = {
      [FieldsCreateDocValue.LINE_DESCRIPTION]: description || `שורה ${idx + 1}`,
      [FieldsCreateDocValue.UNIT_AMOUNT]: qty,
      [FieldsCreateDocValue.SUM]: finalUnitPrice,
    };

    if (this.lineDetailsForm.get(FieldsCreateDocValue.VAT_OPTIONS)) {
      // Use the selectedVatOption variable that was set above
      formData[FieldsCreateDocValue.VAT_OPTIONS] = selectedVatOption;
    }

    return formData;
  }

  getVatLabel(type: VatType | undefined | null): string {
    if (!type) {
      return '';
    }
    switch (type) {
      case 'INCLUDE': return 'כולל מע״מ';
      case 'EXCLUDE': return 'לא כולל מע״מ';
      case 'WITHOUT': return 'ללא מע״מ';
      default: return '';
    }
  }



  // selectUnit(unit: string) {
  //   this.selectedUnit = unit;
  // }


  createForms(): void {
    this.myForm = this.docCreateBuilderService.buildDocCreateForm(['GeneralDetails', 'UserDetails', 'LineDetails']);
    console.log("🚀 ~ DocCreatePage ~ createForms ~ this.myForm:", this.myForm)
    this.generalArray = this.docCreateBuilderService.getBaseFieldsBySection('GeneralDetails');
    this.userArray = this.docCreateBuilderService.getBaseFieldsBySection('UserDetails');
    this.paymentsArray = this.docCreateBuilderService.getBaseFieldsBySection(this.paymentSectionName);
    // this.paymentsArray[0] = this.docCreateBuilderService.getBaseFieldsBySection(this.paymentSectionName);
    this.initializeWithholdingTaxForm();
  }


  get documentHeadingNumber(): number | null {
    if (this.isInitial && this.docIndexes.canEditInitialIndex !== false) {
      return DocTypeDefaultStart[this.fileSelected()];
    }
    return this.docIndexes.docIndex || null;
  }

  openInitialIndexEditor(): void {
    if (!this.docIndexes.canEditInitialIndex || this.documentRequestBusy()) return;
    this.numberingError = '';
    this.initialIndexForm.reset({ initialIndex: this.documentHeadingNumber });
    this.showInitialIndexDialog = true;
  }

  onClickInitialIndex(): void {
    if (this.initialIndexForm.invalid || this.documentRequestBusy() ||
        !(this.docIndexes.canEditInitialIndex ?? this.isInitial)) return;
    const docType = this.fileSelected();
    const business = this.selectedBusinessNumber;
    const initialIndex = Number(this.initialIndexForm.get('initialIndex')?.value);
    this.numberingError = '';
    this.savingInitialIndex.set(true);
    const save = this.docIndexes.canEditInitialIndex
      ? this.docCreateService.updateInitialDocNumber(docType, initialIndex, business)
      : this.docCreateService.setInitialDocDetails(docType, initialIndex, business).pipe(map(setting => setting.currentIndex));
    this.initialIndexSaveRequest = save.pipe(finalize(() => this.savingInitialIndex.set(false))).subscribe({
      next: docIndex => {
        if (!this.isCurrentDocNumberingContext(docType, business)) return;
        this.docIndexes = { ...this.docIndexes, docIndex, isInitial: false };
        this.isInitial = false;
        this.showInitialIndexDialog = false;
        this.isFileSelected.set(true);
      },
      error: err => {
        if (!this.isCurrentDocNumberingContext(docType, business)) return;
        if (err.status === 409) {
          this.messageService.add({ key: 'br', severity: 'warn', summary: 'המספור כבר שימש להפקה ואינו ניתן לעדכון.' });
          this.handleDocIndexes(docType);
        } else {
          this.numberingError = 'לא ניתן לעדכן את המספור. אפשר לנסות שוב.';
        }
      },
    });
  }

  getHebrewNameDoc(typeDoc: DocumentType): string {
    return DocTypeDisplayName[typeDoc];
  }



  private resetDocNumbering(): void {
    this.docIndexesRequest?.unsubscribe();
    this.initialIndexSaveRequest?.unsubscribe();
    this.isInitial = false;
    this.showInitialIndexDialog = false;
    this.numberingError = '';
    this.docIndexes = { docIndex: 0, generalIndex: 0, isInitial: false };
    this.isFileSelected.set(false);
  }

  private isCurrentDocNumberingContext(docType: DocumentType, business: string): boolean {
    return this.selectedBusinessNumber === business && this.generalDetailsForm.get('docType')?.value === docType;
  }

  handleDocIndexes(docType: DocumentType): void {
    this.resetDocNumbering();
    const indexBusinessNumber = this.selectedBusinessNumber;
    if (!indexBusinessNumber) return;
    this.docIndexesRequest = this.docCreateService.getDocIndexes(docType, indexBusinessNumber).subscribe({
      next: res => {
        if (!this.isCurrentDocNumberingContext(docType, indexBusinessNumber)) return;
        this.docIndexes = res;
        this.isInitial = res.isInitial;
        this.isFileSelected.set(!res.isInitial);
        if (res.isInitial && res.canEditInitialIndex !== false) {
          this.initialIndexForm.reset({ initialIndex: DocTypeDefaultStart[docType] });
          this.showInitialIndexDialog = true;
        }
      },
      error: () => {
        if (this.isCurrentDocNumberingContext(docType, indexBusinessNumber)) {
          this.messageService.add({ key: 'br', severity: 'error', summary: 'לא ניתן לטעון את מספור המסמך.' });
        }
      },
    });
  }

  fillClientDetails(client: any) {
    console.log("🚀 ~ DocCreatePage ~ fillClientDetails ~ client:", client)

    // Handle both shapes: the autocomplete's select event (client.value) and the
    // add-client dialog's close result (a direct client object)
    const clientData = client.value || client;

    // Save client data for later use when expanding fields
    this.selectedClientData = clientData;

    // Fill only the base fields that currently exist in the form
    this.userDetailsForm.patchValue({
      [FieldsCreateDocValue.RECIPIENT_NAME]: clientData.name || '',
      [FieldsCreateDocValue.RECIPIENT_EMAIL]: clientData.email || '',
      [FieldsCreateDocValue.RECIPIENT_PHONE]: clientData.phone || '',
      [FieldsCreateDocValue.RECIPIENT_ID]: clientData.id || '',
    });

    // If user details are already expanded, fill the expanded fields too
    if (this.isUserExpanded()) {
      this.fillExpandedClientFields(clientData);
    }
  }


  calculateSumAfterVat(sum: number): number { // Calculate the original cost 
    const vatRate = 0.18; // Example VAT rate
    return sum / (1 + vatRate);
  }


  calculateVatAmountAfterVat(sum: number): number {
    const vatRate = 0.18; // Example VAT rate
    return sum - this.calculateSumAfterVat(sum);
  }


  calculateSumIncludingVat(sum: number): number {
    return sum;
  }


  calculateVatAmountBeforVat(sum: number): number {
    const vatRate = 0.18;
    return sum * vatRate;
  }


  expandGeneralDetails(): void {
    this.isGeneralExpanded = !this.isGeneralExpanded;
    if (this.isGeneralExpanded) {
      this.docCreateBuilderService.addFormControlsByExpandedSection(this.generalDetailsForm, 'GeneralDetails');
      this.generalArray = this.docCreateBuilderService.getAllFieldsBySection('GeneralDetails');
      console.log("this.generalDetailsForm: ", this.generalDetailsForm);

    }
    else {
      this.generalArray = this.docCreateBuilderService.getBaseFieldsBySection('GeneralDetails');
      this.docCreateBuilderService.removeFormControlsByExpandedSection(this.generalDetailsForm, 'GeneralDetails');
    }
    console.log("🚀 ~ DocCreatePage ~ expandGeneralDetails ~ this.generalDetailsForm:", this.generalDetailsForm)
    console.log("🚀 ~ DocCreatePage ~ expandGeneralDetails ~ this.generalArray:", this.generalArray)

  }


  expandUserDetails(): void {
    console.log("🚀 ~ DocCreatePage ~ expandUserDetails ~ this.showUserMoreFields:", this.showUserMoreFields)
    console.log("🚀 ~ DocCreatePage ~ expandUserDetails ~ this.showUserMoreFields:", this.showUserMoreFields)
    console.log(this.userDetailsForm);
    console.log(this.userArray);

    this.isUserExpanded.set(!this.isUserExpanded());
    if (this.isUserExpanded()) {
      this.docCreateBuilderService.addFormControlsByExpandedSection(this.userDetailsForm, 'UserDetails');
      this.userArray = this.docCreateBuilderService.getAllFieldsBySection('UserDetails');
      console.log("this.userArray: ", this.userArray);

      // If there's a selected client, fill the expanded fields
      if (this.selectedClientData) {
        this.fillExpandedClientFields(this.selectedClientData);
      }
    }
    else {
      this.docCreateBuilderService.removeFormControlsByExpandedSection(this.userDetailsForm, 'UserDetails');
      this.userArray = this.docCreateBuilderService.getBaseFieldsBySection('UserDetails');
      console.log("this.userArray: ", this.userArray);
      console.log("this.userDetailsForm: ", this.userDetailsForm);

    }
  }

  private fillExpandedClientFields(clientData: IClient): void {
    const expandField = {
      [FieldsCreateDocValue.RECIPIENT_ADDRESS]: clientData.address,
    }
    if (this.isUserExpanded()) {
      this.userDetailsForm.patchValue(expandField);
    }
  }

  expandWithholdingTax(): void {
    this.isWithholdingTaxExpanded.set(!this.isWithholdingTaxExpanded());
  }

  initializeWithholdingTaxForm(): void {
    this.withholdingTaxForm = this.formBuilder.group({
      withholdingTaxAmount: new FormControl(0, [Validators.min(0)])
    });

    // Subscribe to form value changes to update the signal
    this.withholdingTaxForm.get('withholdingTaxAmount')?.valueChanges.subscribe(value => {
      const numValue = value !== null && value !== undefined && value !== '' ? Number(value) : 0;
      this.withholdingTaxAmount.set(numValue);
      console.log('🔄 withholdingTaxAmount updated:', numValue, 'from form value:', value);
    });

    // Also set initial value from form
    const initialValue = this.withholdingTaxForm.get('withholdingTaxAmount')?.value;
    if (initialValue !== null && initialValue !== undefined && initialValue !== '') {
      this.withholdingTaxAmount.set(Number(initialValue));
    }
  }

  // Allocation-number dialog: defer, get a number now, or issue without one.
  // Opens a signal-controlled <p-dialog> in the template since PrimeNG's
  // ConfirmDialog only supports 2 buttons.
  showAllocationNumberDialog(): void {
    this.showAllocationDecisionDialog.set(true);
  }

  /** Save an unissued allocation draft for later. */
  onDeferAllocationDecision(): void {
    this.showAllocationDecisionDialog.set(false);
    this.createPendingAllocationDoc({ requestAllocation: false });
  }

  /** Button 2: request the allocation through the hardened server-side SHAAM flow. */
  onGetAllocationFromTaxAuthority(): void {
    this.showAllocationDecisionDialog.set(false);
    this.openShaamDialog();
  }

  /** Reserve the reference for the explicit portal flow without posting the invoice. */
  onCreateWithManualAllocation(): void {
    this.showAllocationDecisionDialog.set(false);
    this.createPendingAllocationDoc({
      requestAllocation: false,
      openManualAllocation: true,
    });
  }

  /**
   * Create without allocation number — confirm, then issue the doc
   * normally (full PDF, journal entry, etc.) without an allocation #.
   */
  onCreateWithoutAllocation(): void {
    this.showAllocationDecisionDialog.set(false);
    setTimeout(() => {
      this.confirmationService.confirm({
        message:
          'האם אתה בטוח שברצונך להפיק את המסמך ללא מספר הקצאה?<br>' +
          'הלקוח שלך לא יוכל לקזז את המע״מ על מסמך זה.',
        header: 'אישור הפקה ללא מספר הקצאה',
        icon: 'pi pi-exclamation-triangle',
        acceptLabel: 'כן, הפק ללא מספר הקצאה',
        rejectLabel: 'ביטול',
        acceptVisible: true,
        rejectVisible: true,
        // Match the project's design system (BLACK buttons).
        acceptButtonStyleClass: 'p-button-contrast',
        rejectButtonStyleClass: 'p-button-contrast',
        accept: () => {
          this.allocationNumber.set(null);
          this.proceedWithDocumentCreation();
        },
      });
    }, 150);
  }

  /** Invoices return a versioned draft. Legacy credit notes still return a document. */
  private createPendingAllocationDoc(opts: {
    requestAllocation: boolean;
    openManualAllocation?: boolean;
  }): void {
    if (this.documentRequestBusy()) return;
    this.createPDFIsLoading.set(true);

    let payload: any;
    defer(() => {
      payload = this.buildDocPayload();
      const issue = allocationPreflightIssue(payload.docData);
      if (issue) {
        if (opts.requestAllocation) this.allocationFlowLoading.set(false);
        this.messageService.add({
          severity: 'warn', summary: 'יש לתקן את הפרטים לפני בקשת ההקצאה',
          detail: issue + ' לאחר התיקון אפשר לבקש הקצאה שוב מהטופס.',
          life: 12000, key: 'br',
        });
        return EMPTY;
      }
      payload.docData.docStatus = 'PENDING_ALLOCATION';
      if (opts.openManualAllocation) payload.docData.manualReservation = true;
      payload.docData.allocationNum = null;
      if (this.savedDraftId) {
        (payload as any).draftId = this.savedDraftId;
        (payload as any).draftVersion = this.savedDraftVersion;
      }
      return this.docCreateService.createDoc(payload);
    }).pipe(
      finalize(() => this.createPDFIsLoading.set(false)),
      catchError((error) => {
        const issue = error?.error?.code === 'ALLOCATION_PREFLIGHT' && typeof error.error.message === 'string'
          ? error.error.message : null;
        if (opts.requestAllocation) {
          this.allocationFlowLoading.set(false);
        }
        this.messageService.add({
          severity: 'error',
          summary: issue ? 'המסמך לא הופק ולא הוקצה מספר חשבונית' : 'שגיאה',
          detail: issue || 'שמירת המסמך נכשלה. נסה שנית.',
          life: issue ? 12000 : 5000,
          key: 'br',
        });
        return EMPTY;
      }),
    ).subscribe((response) => {
      if (response?.draftId) {
        const draft = response as AllocationDraft;
        this.clearWorkspaceState();
        this.resetDocFormsAndDrafts();
        this.refreshSavedDraftAvailability();
        if (opts.requestAllocation) {
          this.requestAllocationForPersistedDocument(draft.businessNumber, '', draft.docType as DocumentType, payload.docData.recipientName, draft);
          return;
        }
        this.messageService.add({severity: 'warn', summary: incompleteNotice,
          detail: draft.docType === DocumentType.TAX_INVOICE_RECEIPT ? receiptNotice : 'הטיוטה זמינה במסמכים שהפקתי.',
          life: 12000, key: 'br'});
        this.router.navigate(['/book-keeping/incomes'], {queryParams: {businessNumber: draft.businessNumber}, state: draft.manual
          ? {autoOpenAllocationFor: {...draft.manual, allocationDraft: draft}} : {}});
        return;
      }
      if (!response?.docNumber) {
        if (opts.requestAllocation) {
          this.allocationFlowLoading.set(false);
        }
        return;
      }

      this.refreshSavedDraftAvailability();
      const issuedBusiness = this.selectedBusinessNumber;
      const issuedType = this.fileSelected();
      this.clearWorkspaceState();
      this.resetDocFormsAndDrafts();
      // Best-effort: delete any legacy OAuth draft (new drafts are consumed by ID in the transaction).
      if (issuedBusiness && issuedType) {
        this.docCreateService.deleteDraft(issuedBusiness, issuedType)
          .subscribe({ error: () => {/* non-fatal */} });
      }

      this.messageService.add({
        severity: 'info',
        summary: 'המסמך נשמר',
        detail: 'המסמך נשמר וממתין למספר הקצאה.',
        life: 5000,
        key: 'br',
      });

      if (opts.requestAllocation) {
        this.requestAllocationForPersistedDocument(
          String(payload.docData.issuerBusinessNumber),
          String(response.docNumber),
          payload.docData.docType,
          payload.docData.recipientName,
        );
        return;
      }

      const pendingAllocationRow = {
        ...payload.docData,
        docNumber: String(response.docNumber),
        issuerBusinessNumber: String(payload.docData.issuerBusinessNumber),
      };
      this.resetDocFormsAndDrafts();
      if (opts.openManualAllocation) {
        this.router.navigate(
          ['/book-keeping/incomes'],
          { state: { autoOpenAllocationFor: pendingAllocationRow } },
        );
        return;
      }
      this.router.navigate(['/book-keeping/incomes']);
    });
  }

  // Open SHAAM dialog and send automatic request
  openShaamDialog(): void {
    // Check if businessNumber is available
    if (!this.selectedBusinessNumber) {
      this.messageService.add({
        severity: 'error',
        summary: 'שגיאה',
        detail: 'מספר עסק לא זוהה. אנא נסה שוב',
        life: 3000,
        key: 'br'
      });
      return;
    }

    this.allocationFlowLoading.set(true);
    this.allocationConnectionCheckLoading.set(true);

    // Check for valid SHAAM connection
    firstValueFrom(
      this.shaamService.getConnectionStatus(this.selectedBusinessNumber)
    ).then((connection) => {
      this.allocationConnectionCheckLoading.set(false);
      if (!connection?.connected) {
        this.allocationFlowLoading.set(false);
        // No valid connection exists, show confirmation dialog
        this.showShaamConnectionRequiredDialog();
        return;
      }
      this.createPendingAllocationDoc({ requestAllocation: true });
    }).catch((error) => {
      this.allocationConnectionCheckLoading.set(false);
      this.allocationFlowLoading.set(false);
      this.showShaamConnectionError(error);
    });
  }

  private showShaamConnectionError(error: any): void {
    const isSandboxBusinessBlocked =
      error?.error?.code === SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED;
    this.messageService.add({
      severity: 'error',
      summary: isSandboxBusinessBlocked
        ? 'עסק זה אינו מורשה לבדיקת שע״מ'
        : 'לא ניתן לבדוק את החיבור לשע״מ',
      detail: isSandboxBusinessBlocked
        ? 'בסביבת הבדיקות ניתן לבקש מספר הקצאה רק דרך עסק הדמו הייעודי של שע״מ.'
        : 'החיבור הקיים לא הצליח להתרענן. לא נפתחה בקשת הרשאה חדשה; נסה שוב מאוחר יותר או פנה לתמיכת שע״מ.',
      life: 8000,
      key: 'br',
    });
  }

  private requestAllocationForPersistedDocument(
    businessNumber: string,
    docNumber: string,
    docType: DocumentType,
    recipientName: string,
    draft?: AllocationDraft,
  ): void {
    this.allocationNumberLoading.set(true);
    const returnToList = () => draft
      ? this.router.navigate(['/book-keeping/incomes'], {queryParams: {businessNumber}})
      : this.router.navigate(['/book-keeping/incomes']);
    const submission = draft ? this.shaamService.handleDraft(draft, 'request')
      : this.shaamService.requestInvoiceAllocation(businessNumber, docNumber, docType);
    submission
      .pipe(
        finalize(() => {
          this.allocationNumberLoading.set(false);
          this.allocationFlowLoading.set(false);
        }),
        catchError((error) => {
          this.messageService.add({
            severity: 'error',
            summary: draft ? 'יש לבדוק את מצב ההפקה במסמכים שהפקתי' : 'המסמך נשמר אך ההקצאה לא הושלמה',
            detail: error?.error?.code === 'ALLOCATION_SERIES_HELD' ? error.error.message : allocationError(error),
            life: 15000,
            key: 'br'
          });
          this.resetDocFormsAndDrafts();
          returnToList();
          return EMPTY;
        })
      )
      .subscribe((response: any) => {
        if (response?.success && response?.docNumber) {
          this.showAllocationDocumentSuccess(response, recipientName);
          return;
        }
        this.messageService.add({
          severity: 'warn',
          summary: draft ? incompleteNotice : 'החשבונית לא אושרה',
          detail: allocationFeedback(response?.allocation),
          life: 6000,
          key: 'br'
        });
        this.resetDocFormsAndDrafts();
        returnToList();
      });
  }

  private showAllocationDocumentSuccess(response: any, recipientName: string): void {
    this.messageService.add({
      severity: 'success',
      summary: 'המסמך הופק בהצלחה',
      detail: response.allocationNum
        ? `מספר הקצאה נשמר: ${response.allocationNum}`
        : 'המסמך הופק בהצלחה.',
      life: 5000,
      key: 'br',
    });
    this.dialogRef = this.dialogService.open(DocSuccessDialogComponent, {
      header: '',
      width: '400px',
      rtl: true,
      data: {
        docNumber: response.docNumber,
        file: response.file,
        copyFile: response.copyFile,
        recipientName,
        docType: this.getHebrewNameDoc(response.docType),
      },
    });
    this.resetDocFormsAndDrafts();
  }

  // Show dialog when SHAAM connection is required
  showShaamConnectionRequiredDialog(): void {
    // Wait a bit to ensure any previous dialog is fully closed
    setTimeout(() => {
      this.confirmationService.confirm({
        message: 'על מנת להמשיך בתהליך יש לבצע התחברות לאיזור האישי ברשות המיסים ולתת הרשאה למערכת לבצע עבורך את הפעולה',
        header: 'התחברות נדרשת',
        icon: 'pi pi-info-circle',
        acceptLabel: 'מעבר לאתר רשות המיסים',
        rejectLabel: 'שמירה להשלמה מאוחר יותר',
        acceptVisible: true,
        rejectVisible: true,
        accept: () => {
          if (this.documentRequestBusy()) return;
          const draftPayload = this.buildDocPayload();
          const returnWorkspace = this.captureWorkspace();
          const identity = this.workspaceIdentity;
          const businessNumberToSave = draftPayload.docData.issuerBusinessNumber || this.selectedBusinessNumber;
          const docTypeToSave = this.fileSelected();
          const invoice = docTypeToSave === DocumentType.TAX_INVOICE || docTypeToSave === DocumentType.TAX_INVOICE_RECEIPT;
          const save = invoice ? this.docCreateService.createDoc({
            ...draftPayload, draftId: this.savedDraftId, draftVersion: this.savedDraftVersion,
            docData: {...draftPayload.docData, docStatus: 'PENDING_ALLOCATION', allocationNum: null},
          }) : this.docCreateService.saveDraft(draftPayload);
          this.createPDFIsLoading.set(true);
          save.pipe(finalize(() => this.createPDFIsLoading.set(false))).subscribe({
            next: (response) => {
              if (!this.workspaceReady || identity !== this.currentWorkspaceIdentity()) return;
              if (invoice) {
                if (!response?.draftId || !response.version) {
                  this.messageService.add({key: 'br', severity: 'warn', summary: 'יש לבדוק את מצב ההפקה במסמכים שהפקתי'});
                  return;
                }
                returnWorkspace.draftId = this.savedDraftId = response.draftId;
                returnWorkspace.draftVersion = this.savedDraftVersion = response.version;
                this.allocationDraftOpen = true;
                sessionStorage.setItem('allocation_draft_id', String(response.draftId));
              } else sessionStorage.removeItem('allocation_draft_id');
              // Freeze the exact editor that is leaving for OAuth. Normal
              // autosaves/other document entries must not replace this snapshot.
              const storedReturn = this.workspaceStore.write(this.shaamReturnWorkspaceKey, returnWorkspace);
              this.shaamDepartureFingerprint = storedReturn ? this.documentFingerprint(returnWorkspace) : undefined;
              sessionStorage.setItem('draft_businessNumber', businessNumberToSave);
              sessionStorage.setItem('draft_docType', docTypeToSave);
              // Redirect to SHAAM OAuth flow
              this.shaamService.initiateOAuthFlow(
                businessNumberToSave,
                (error) => {
                  this.shaamDepartureFingerprint = undefined;
                  this.showShaamConnectionError(error);
                },
              );
            },
            error: () => {
              this.messageService.add({key: 'br', severity: 'error', summary: 'לא ניתן לשמור לפני המעבר לרשות המסים',
                detail: 'המסמך נשאר במסך. נסה שוב.'});
            }
          });
        },
        reject: () => {
          this.createPendingAllocationDoc({requestAllocation: false});
        }
      });
    }, 150);
  }

  // Restore draft from database after returning from SHAAM
  private restoreDraftFromDatabase(): void {
    this.requestAllocationVoluntarily.set(false);
    console.log('=== FRONTEND: Restoring draft from database ===');

    // Try to get businessNumber from sessionStorage first (saved before SHAAM redirect)
    const savedBusinessNumber = sessionStorage.getItem('draft_businessNumber');
    const savedDocType = sessionStorage.getItem('draft_docType') as DocumentType | null;
    const stagedId = Number(sessionStorage.getItem('allocation_draft_id'));
    sessionStorage.removeItem('allocation_draft_id');
    const availableBusinesses = this.gs.businesses();
    const savedBusinessIsAvailable = !!savedBusinessNumber
      && availableBusinesses.some(business => business.businessNumber === savedBusinessNumber);

    // Continuation authorizes this exact business/type, not a search for any
    // older draft. Stale or missing context must leave the new editor blank.
    if (!savedBusinessIsAvailable || !savedDocType || !Object.values(DocumentType).includes(savedDocType)) {
      sessionStorage.removeItem('draft_businessNumber');
      sessionStorage.removeItem('draft_docType');
      return;
    }

    const returnWorkspace = this.workspaceStore.read(this.shaamReturnWorkspaceKey);
    if (returnWorkspace?.businessNumber === savedBusinessNumber && returnWorkspace.docType === savedDocType
      && (!stagedId || returnWorkspace.draftId === stagedId)
      && this.restoreWorkspace(returnWorkspace)) {
      if (stagedId) {
        this.allocationDraftOpen = true;
        this.requestAllocationVoluntarily.set(true);
      }
      this.workspaceStore.clear(this.shaamReturnWorkspaceKey);
      sessionStorage.removeItem('draft_businessNumber');
      sessionStorage.removeItem('draft_docType');
      return;
    }

    if (stagedId) {
      this.workspaceStore.clear(this.shaamReturnWorkspaceKey);
      sessionStorage.removeItem('draft_businessNumber');
      sessionStorage.removeItem('draft_docType');
      this.draftBusinessNumber = savedBusinessNumber;
      this.openDocumentDraft({id: stagedId});
      return;
    }

    const businessNumberToUse = savedBusinessNumber;
    if (businessNumberToUse !== this.selectedBusinessNumber) {
      const businessToSelect = availableBusinesses.find(b => b.businessNumber === businessNumberToUse);
      if (businessToSelect) {
        this.setSelectedBusiness(businessToSelect);
        this.generalDetailsForm.patchValue({
          businessNumber: businessNumberToUse
        });
      }
    }

    this.docCreateService.loadDraft(businessNumberToUse, savedDocType).subscribe({
        next: (response) => {
          console.log('Backend response:', response);
          if (response.exists && response.draft) {
            console.log('✅ FRONTEND: Draft found! Restoring data...');
            const { docData, linesData, paymentData } = response.draft;
            console.log('DocData:', docData);
            console.log('Lines Count:', linesData?.length || 0);
            console.log('Payments Count:', paymentData?.length || 0);

            // Set fileSelected from draft if not already set, and initialize form
            if (docData?.docType) {
              const docType = docData.docType;
              if (!this.fileSelected() || this.fileSelected() !== docType) {
                console.log('Setting fileSelected to:', docType);
                this.onSelectedDoc(docType); // This initializes the form properly
              }
            }

            // Restore document data to forms
            if (docData) {
              console.log('Restoring form values from docData:', docData);

              // Restore general details using correct field names from enum
              const generalFormValues: any = {
                [FieldsCreateDocValue.DOC_TYPE]: docData.docType,
                [FieldsCreateDocValue.DOC_DESCRIPTION]: docData.docDescription || null,
                [FieldsCreateDocValue.DOC_DATE]: docData.docDate ? new Date(docData.docDate) : new Date(),
                [FieldsCreateDocValue.DOC_VAT_RATE]: docData.docVatRate || 18,
                [FieldsCreateDocValue.CURRENCY]: docData.currency || 'ILS',
              };

              // Add docSubtitle if field exists in form
              if (this.generalDetailsForm.get('docSubtitle')) {
                generalFormValues['docSubtitle'] = docData.docSubtitle || null;
              }

              // Add allocationNum if field exists in form
              if (this.generalDetailsForm.get('allocationNum')) {
                generalFormValues['allocationNum'] = docData.allocationNum || null;
              }

              console.log('Patching generalDetailsForm with:', generalFormValues);
              this.generalDetailsForm.patchValue(generalFormValues);
              this.restoreTransferDetails(docData.transferDetails);

              // Restore user details using correct field names from enum
              const recipientAddress = docData.recipientStreet
                ? `${docData.recipientStreet}${docData.recipientHomeNumber ? ' ' + docData.recipientHomeNumber : ''}${docData.recipientCity ? ', ' + docData.recipientCity : ''}`
                : null;

              const userFormValues: any = {
                [FieldsCreateDocValue.RECIPIENT_NAME]: docData.recipientName || null,
                [FieldsCreateDocValue.RECIPIENT_ID]: docData.recipientId || null,
                [FieldsCreateDocValue.RECIPIENT_PHONE]: docData.recipientPhone || null,
                [FieldsCreateDocValue.RECIPIENT_EMAIL]: docData.recipientEmail || null,
                [FieldsCreateDocValue.RECIPIENT_ADDRESS]: recipientAddress || null,
              };

              console.log('Patching userDetailsForm with:', userFormValues);
              this.userDetailsForm.patchValue(userFormValues);

              // Restore parent document info
              this.parentDocType = docData.parentDocType || null;
              this.parentDocNumber = docData.parentDocNumber || null;
              this.docSubtitle = docData.docSubtitle || null;
              this.allocationNum = docData.allocationNum || null;
              if (docData.allocationNum) {
                this.allocationNumber.set(docData.allocationNum);
              }

              // Restore withholding tax amount
              if (docData.withholdingTaxAmount !== undefined && docData.withholdingTaxAmount !== null) {
                const withholdingAmount = Number(docData.withholdingTaxAmount) || 0;
                this.withholdingTaxAmount.set(withholdingAmount);
                if (this.withholdingTaxForm) {
                  this.withholdingTaxForm.get('withholdingTaxAmount')?.setValue(withholdingAmount);
                }
              }

              console.log('✅ General and user forms patched');
            }

            // Restore lines
            if (linesData && linesData.length > 0) {
              console.log('Restoring lines:', linesData);
              const restoredLines = linesData.map((line, index) => {
                // Calculate discount from disBefVatPerLine if needed
                // The discount field in the UI is the total discount, which equals disBefVatPerLine for most cases
                const vatRate = Number(line.vatRate) || 0;
                const vatOptionByStoredValue: Record<string, VatType> = {
                  '1': 'INCLUDE',
                  '2': 'EXCLUDE',
                  '3': 'WITHOUT',
                  INCLUDE: 'INCLUDE',
                  EXCLUDE: 'EXCLUDE',
                  WITHOUT: 'WITHOUT',
                };
                const vatOpts = vatOptionByStoredValue[String(line.vatOpts)] ?? 'WITHOUT';
                const discountBeforeVat = Number(line.disBefVatPerLine) || 0;
                const discount = vatOpts === 'INCLUDE'
                  ? discountBeforeVat * (1 + vatRate / 100)
                  : discountBeforeVat;

                // Calculate sum (unit price) from sumBefVatPerUnit
                // We need to reverse the calculation based on vatOpts
                let sum = 0;
                const sumBeforeVatPerUnit = Number(line.sumBefVatPerUnit) || 0;

                if (vatOpts === 'INCLUDE') {
                  // If VAT is included, sumBefVatPerUnit = sum / (1 + vatRate/100)
                  // So sum = sumBefVatPerUnit * (1 + vatRate/100)
                  sum = sumBeforeVatPerUnit * (1 + vatRate / 100);
                } else {
                  // For EXCLUDE or WITHOUT, sum = sumBefVatPerUnit
                  sum = sumBeforeVatPerUnit;
                }

                const netAfterDiscount = Number(line.sumAftDisBefVatPerLine) || 0;
                const vatPerLine = Number(line.vatPerLine) || 0;

                return {
                  description: line.description,
                  unitQuantity: Number(line.unitQuantity) || 1,
                  sum: Number(sum.toFixed(2)),
                  discount: Number(discount.toFixed(2)),
                  sumBefVatPerUnit: sumBeforeVatPerUnit,
                  disBefVatPerLine: discountBeforeVat,
                  sumAftDisBefVatPerLine: netAfterDiscount,
                  vatPerLine,
                  sumAftDisWithVat: netAfterDiscount + vatPerLine,
                  vatOpts,
                  vatRate,
                  unitType: line.unitType,
                  internalNumber: line.internalNumber || null,
                  manufacturerName: line.manufacturerName || null,
                  productSerialNumber: line.productSerialNumber || null,
                  lineNumber: index + 1,
                  docType: docData?.docType || this.fileSelected(),
                  transType: '3',
                };
              });
              console.log('Setting lineItemsDraft with', restoredLines.length, 'lines');
              console.log('Restored lines with calculated fields:', restoredLines);
              this.lineItemsDraft.set(restoredLines);

              // Update totals after restoring lines
              console.log('Updating document totals from restored lines...');
              this.updateDocumentTotalsFromLines();
              this.calcTotals();
              console.log('✅ Lines restored and totals updated');
            }

            // Restore payments
            if (paymentData && paymentData.length > 0) {
              console.log('Restoring payments:', paymentData);
              console.log('Setting paymentsDraft with', paymentData.length, 'payments');
              this.restorePayments(paymentData);
              console.log('✅ Payments restored');
            }

            // Clear sessionStorage after successful restore
            this.workspaceStore.clear(this.shaamReturnWorkspaceKey);
            sessionStorage.removeItem('draft_businessNumber');
            sessionStorage.removeItem('draft_docType');

            // Show success message
            console.log('✅ FRONTEND: Draft restored successfully!');
            this.messageService.add({
              severity: 'info',
              summary: 'נתונים שוחזרו',
              detail: 'הנתונים שמילאת לפני ההתחברות לרשות המיסים שוחזרו',
              life: 3000,
              key: 'br'
            });
          } else {
            this.messageService.add({key: 'br', severity: 'info', summary: 'הטיוטה להמשך ההפקה לא נמצאה'});
          }
        },
        error: () => {
          this.messageService.add({key: 'br', severity: 'error', summary: 'לא ניתן לטעון את הטיוטה להמשך ההפקה'});
        }
    });
  }

}
