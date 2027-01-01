import { Component, Signal, signal } from '@angular/core';
import { DynamicDialogConfig, DynamicDialogRef } from 'primeng/dynamicdialog';
import { FilesService } from 'src/app/services/files.service';
import { ButtonComponent } from "../button/button.component";
import { ButtonSize } from '../button/button.enum';

interface ShareRow {
  label: string;
  path: string;
  severity: 'success' | 'info';
  downloading: Signal<boolean>;
  download: () => Promise<void>;
  pdf: File | null;
  preparing: boolean;
  error: string;
}

@Component({
  selector: 'app-doc-success-dialog',
  templateUrl: './create-doc-success-dialog.component.html',
  styleUrls: ['./create-doc-success-dialog.component.scss'],
  imports: [ButtonComponent]
})
export class DocSuccessDialogComponent {
  readonly downloadingOriginal = signal(false);
  readonly downloadingCopy = signal(false);
  readonly downloadError = signal('');
  readonly actionSize = ButtonSize.X_SMALL;
  readonly shareRows = signal<ShareRow[]>([]);
  readonly sharing = signal(false);
  docNumber: string;
  originalFile: string;
  copyFile: string;
  docType: string;

  constructor(
    public ref: DynamicDialogRef,
    public config: DynamicDialogConfig,
    private filesService: FilesService
  ) {
    
    this.docNumber = this.config.data?.docNumber;
    this.originalFile = this.config.data?.file;
    this.copyFile = this.config.data?.copyFile;
    this.docType = this.config.data?.docType;
  }

  ngOnInit(): void {
    if (!window.matchMedia('(max-width: 768px), (pointer: coarse)').matches ||
        !navigator.share || !navigator.canShare?.({
          files: [new File(['%PDF-'], 'document.pdf', { type: 'application/pdf' })]
        })) return;

    const rows: ShareRow[] = [
      { label: 'מסמך מקור', path: this.originalFile, severity: 'success',
        downloading: this.downloadingOriginal, download: () => this.downloadOriginal(),
        pdf: null, preparing: false, error: '' },
      { label: 'העתק נאמן למקור', path: this.copyFile, severity: 'info',
        downloading: this.downloadingCopy, download: () => this.downloadCopy(),
        pdf: null, preparing: false, error: '' }
    ];
    this.shareRows.set(rows.filter(row => row.path));
    // Keep the native share call within the tap, even on slow connections.
    for (const row of this.shareRows()) void this.prepare(row);
  }

  async prepare(row: ShareRow): Promise<void> {
    if (row.preparing) return;
    row.preparing = true;
    row.error = '';
    try {
      const { blob } = await this.filesService.getFirebaseUrlFile(row.path);
      if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('Invalid PDF');
      row.pdf = new File([blob], `${row.label}-${this.docNumber}.pdf`, { type: 'application/pdf' });
    } catch {
      row.error = 'הכנת הקובץ לשיתוף נכשלה. אפשר לנסות שוב או להוריד אותו.';
    } finally {
      row.preparing = false;
      this.shareRows.update(rows => [...rows]);
    }
  }

  async share(row: ShareRow): Promise<void> {
    if (!row.pdf || this.sharing()) return;
    this.sharing.set(true);
    row.error = '';
    try {
      const data = { files: [row.pdf] };
      if (!navigator.canShare(data)) throw new Error('Unsupported file');
      await navigator.share(data);
    } catch (error) {
      if (error?.name !== 'AbortError') {
        row.error = 'לא ניתן לשתף את הקובץ. אפשר להוריד אותו ולשתף מהטלפון.';
      }
    } finally {
      this.sharing.set(false);
    }
  }

  async downloadOriginal(): Promise<void> {
    await this.download(this.originalFile, this.downloadingOriginal);
  }

  async downloadCopy(): Promise<void> {
    await this.download(this.copyFile, this.downloadingCopy);
  }

  private async download(file: string, loading: ReturnType<typeof signal<boolean>>): Promise<void> {
    if (!file || loading()) return;
    loading.set(true);
    this.downloadError.set('');
    try {
      await this.filesService.downloadFirebaseFile(file, {
        docType: this.docType,
        recipientName: this.config.data?.recipientName,
      });
    } catch {
      this.downloadError.set('לא ניתן להוריד את הקובץ. אפשר לנסות שוב.');
    } finally {
      loading.set(false);
    }
  }

  close() {
    this.ref.close();
  }
}