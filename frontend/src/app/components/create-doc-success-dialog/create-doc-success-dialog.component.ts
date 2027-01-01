import { Component, signal } from '@angular/core';
import { DynamicDialogConfig, DynamicDialogRef } from 'primeng/dynamicdialog';
import { FilesService } from 'src/app/services/files.service';
import { ButtonComponent } from "../button/button.component";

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