import { FilterField } from 'src/app/components/filter-tab/filter-fields-model.component';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { Component, computed, effect, ElementRef, OnInit, signal, inject, ViewChild } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { GenericService } from 'src/app/services/generic.service';
import { EMPTY, of } from 'rxjs';
import { catchError, finalize, map } from 'rxjs/operators';
import { DocCreateService } from 'src/app/pages/doc-create/doc-create.service';
import { IColumnDataTable, IMobileCardConfig, IRowDataTable } from 'src/app/shared/interface';
import { DialogService } from 'primeng/dynamicdialog';
import { AddClientComponent } from 'src/app/components/add-client/add-client.component';
import {
  BusinessProprietorRole,
  ClientsTableColumns,
  ClientsTableHebrewColumns,
  FormTypes,
} from 'src/app/shared/enums';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';

@Component({
  selector: 'app-clients',
  templateUrl: './clients.page.html',
  styleUrls: ['./clients.page.scss', '../../../shared/shared-styling.scss'],
  standalone: false
})
export class ClientsPage implements OnInit {

  // ===========================
  // Inject services
  // ===========================
  private docCreateService = inject(DocCreateService);
  private confirmationService = inject(ConfirmationService);
  private messageService = inject(MessageService);
  private dialogService = inject(DialogService);
  private readonly genericService = inject(GenericService);
  readonly businessOptions = computed(() => this.genericService.businessSelectItems().filter(option => !!option.value));
  readonly isMobile = computed(() => this.genericService.isMobile());
  readonly businessFilters: FilterField[] = [{
    type: 'select', controlName: 'businessNumber', label: 'עסק', required: true, options: this.businessOptions,
  }];
  readonly businessForm = new FormGroup({ businessNumber: new FormControl('', { nonNullable: true, validators: Validators.required }) });

  constructor() {
    effect(() => {
      const options = this.businessOptions();
      const control = this.businessForm.controls.businessNumber;
      if (options.some(option => option.value === control.value)) return;
      // Legacy accounts may lack a role. Use the first numbered business in server order.
      const primary = this.genericService.businesses().find(business =>
        business.proprietorRole === BusinessProprietorRole.PRIMARY && business.businessNumber);
      control.setValue(primary?.businessNumber ?? String(options[0]?.value ?? ''));
      this.fetchClients();
    });
  }

  // ===========================
  // Global state
  // ===========================

  isLoadingDataTable = signal<boolean>(false);
  myClients: any;
  fileActions = signal<IGenericTableAction[]>([]);

  // Original server records by clientRowId. The table rows carry '-' placeholders
  // for display only; the edit dialog must receive the untouched data.
  private rawClientsByRowId = new Map<number, any>();

  buttonColor = ButtonColor;
  buttonSize = ButtonSize;

  // Host element of the "הוסף לקוח" button — used to return focus after the dialog closes
  @ViewChild('addClientBtn', { read: ElementRef }) addClientBtn?: ElementRef<HTMLElement>;

  // ===========================
  // Table config
  // ===========================
  mobileCardConfig: IMobileCardConfig = {
    primaryFields: [ClientsTableColumns.NAME],
    highlightedField: ClientsTableColumns.PHONE,
    dateField: ClientsTableColumns.ID,
    hiddenFields: [],
    highlightedValueFormat: 'plain'
  };

  clientsTableFields: IColumnDataTable<ClientsTableColumns, ClientsTableHebrewColumns>[] = [
    { name: ClientsTableColumns.NAME, value: ClientsTableHebrewColumns.name, type: FormTypes.TEXT },
    { name: ClientsTableColumns.ID, value: ClientsTableHebrewColumns.id, type: FormTypes.TEXT },
    { name: ClientsTableColumns.PHONE, value: ClientsTableHebrewColumns.phone, type: FormTypes.TEXT },
    { name: ClientsTableColumns.EMAIL, value: ClientsTableHebrewColumns.email, type: FormTypes.TEXT },
    { name: ClientsTableColumns.ADDRESS, value: ClientsTableHebrewColumns.address, type: FormTypes.TEXT },
  ];

  // ===========================
  // Init
  // ===========================
  async ngOnInit() {
    this.setFileActions();
  }

  // ===========================
  // Fetch clients from server
  // ===========================
  fetchClients(): void {
    const businessNumber = this.businessForm.controls.businessNumber.value;
    this.rawClientsByRowId.clear();
    this.isLoadingDataTable.set(!!businessNumber);
    if (!businessNumber) {
      this.myClients = of([]);
      return;
    }

    this.myClients = this.docCreateService
      .getClients(businessNumber)
      .pipe(
        map((clients: any[]) => {
          console.log("👥 Clients fetched:", clients);
          this.rawClientsByRowId = new Map(
            clients.filter(c => c.clientRowId != null).map(c => [c.clientRowId, c])
          );
          return clients.map(client => ({
            ...client,
            id: client.id || '-',
            phone: client.phone || '-',
            email: client.email || '-',
            address: client.address || '-',
          }));
        }),
        catchError(err => {
          console.error("Error fetching clients:", err);
          // Return empty array as Observable to show empty state
          return of([]);
        }),
        finalize(() => {
          if (businessNumber === this.businessForm.controls.businessNumber.value) this.isLoadingDataTable.set(false);
        })
      );
  }

  private setFileActions(): void {
    this.fileActions.set([
      {
        name: 'edit',
        desktopDisplay: 'icon',
        icon: 'pi pi-pencil',
        title: 'ערוך',
        action: (event: any, row: IRowDataTable) => {
          this.onEditClient(row);
        }
      },
      {
        name: 'delete',
        desktopDisplay: 'icon',
        icon: 'pi pi-trash',
        title: 'מחק',
        action: (event: any, row: IRowDataTable) => {
          this.onDeleteClient(row);
        }
      },
    ]);
  }

  /**
   * Opens the shared AddClientComponent dialog in create mode — the same component
   * and creation flow used by the document-creation page ("add new client" in the
   * recipient dropdown). All form/validation/save/error handling lives there.
   */
  onAddClient(): void {
    const businessNumber = this.businessForm.controls.businessNumber.value;
    if (!businessNumber) return;
    const ref = this.dialogService.open(AddClientComponent, {
      header: 'יצירת לקוח חדש',
      width: '90%',
      style: { maxWidth: '95vw' },
      rtl: true,
      closable: true,
      dismissableMask: true,
      modal: true,
      data: {
        businessNumber,
        clients: []
      }
    });

    ref.onClose.subscribe((createdClient) => {
      // The dialog closes with the saved client on success, and with undefined
      // when cancelled/dismissed — so a cancel leaves the table untouched.
      if (createdClient) {
        this.fetchClients();
      }
      this.focusAddClientButton();
    });
  }

  private focusAddClientButton(): void {
    this.addClientBtn?.nativeElement.querySelector('button')?.focus();
  }

  onEditClient(row: IRowDataTable): void {
    // Pass the original record (not the '-' display row) so missing fields stay empty in the form.
    const client = this.rawClientsByRowId.get((row as any).clientRowId) ?? row;
    const ref = this.dialogService.open(AddClientComponent, {
      header: 'עריכת לקוח',
      width: '90%',
      style: { maxWidth: '95vw' },
      rtl: true,
      closable: true,
      dismissableMask: true,
      modal: true,
      data: {
        client,
        businessNumber: this.businessForm.controls.businessNumber.value,
        clients: [],
        editMode: true
      }
    });
    ref.onClose.subscribe(() => {
      this.fetchClients();
    });
  }

  onDeleteClient(client: IRowDataTable): void {
    const businessNumber = this.businessForm.controls.businessNumber.value;
    const clientRowId = (client as any).clientRowId;
    if (!clientRowId) {
      console.error('Client ID not found');
      return;
    }

    this.confirmationService.confirm({
      message: `האם אתה בטוח שברצונך למחוק את הלקוח "${client.name}"?`,
      header: 'מחיקת לקוח',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'כן, מחק',
      rejectLabel: 'ביטול',
      accept: () => {
        this.docCreateService.deleteClient(clientRowId, businessNumber)
          .pipe(
            catchError(err => {
              console.error('Error deleting client:', err);
              this.messageService.add({
                severity: 'error',
                summary: 'שגיאה',
                detail: 'לא הצלחנו למחוק את הלקוח',
                life: 3000,
                key: 'br'
              });
              return EMPTY;
            })
          )
          .subscribe(() => {
            this.messageService.add({
              severity: 'success',
              summary: 'הצלחה',
              detail: 'הלקוח נמחק בהצלחה',
              life: 3000,
              key: 'br'
            });
            // Refresh clients list
            this.fetchClients();
          });
      },
      reject: () => {
        console.log("User cancelled deletion.");
      }
    });
  }
}

