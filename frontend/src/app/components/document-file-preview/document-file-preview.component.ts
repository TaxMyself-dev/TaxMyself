import { CommonModule } from '@angular/common';
import { Component, Input, OnChanges, OnDestroy, inject } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { DriveDocsService } from '../../services/drive-docs.service';

/** Display private files through the authenticated API, never a browser Google session. */
@Component({
  selector: 'app-document-file-preview',
  standalone: true,
  imports: [CommonModule],
  template: `
    <p *ngIf="loading" role="status">טוען מסמך…</p>
    <div *ngIf="error" role="alert">
      <p>{{ error }}</p>
      <button type="button" (click)="load()">נסה שוב</button>
    </div>
    <iframe *ngIf="pdfUrl" [src]="pdfUrl" title="תצוגת מסמך"></iframe>
    <img *ngIf="imageUrl" [src]="imageUrl" alt="מסמך המקור" />
  `,
  styles: [`
    :host { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; overflow: auto; }
    iframe { flex: 1 1 auto; width: 100%; min-height: 55vh; border: 0; background: var(--kit-paper); color-scheme: light; }
    img { display: block; width: 100%; height: auto; object-fit: contain; }
    p, button { margin: 12px; }
  `],
})
export class DocumentFilePreviewComponent implements OnChanges, OnDestroy {
  @Input() documentId: number | null = null;
  @Input() mailImportId: number | null = null;
  @Input() businessNumber = '';
  private readonly files = inject(DriveDocsService);
  private readonly sanitizer = inject(DomSanitizer);
  private request?: Subscription;
  private objectUrl: string | null = null;
  pdfUrl: SafeResourceUrl | null = null;
  imageUrl: string | null = null;
  loading = false;
  error = '';

  ngOnChanges(): void { this.load(); }

  load(): void {
    this.clear();
    this.error = '';
    if ((!this.documentId && !this.mailImportId) || !this.businessNumber) return;
    this.loading = true;
    const source = this.mailImportId
      ? this.files.getImportedEmailFile(this.mailImportId, this.businessNumber)
      : this.files.getExtractedDocumentFile(this.documentId, this.businessNumber);
    this.request = source.subscribe({
      next: blob => {
        this.loading = false;
        if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) {
          this.error = 'סוג הקובץ אינו נתמך בתצוגה מקדימה';
          return;
        }
        this.objectUrl = URL.createObjectURL(blob);
        if (blob.type === 'application/pdf') {
          this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl);
        } else {
          this.imageUrl = this.objectUrl;
        }
      },
      error: () => {
        this.loading = false;
        this.error = 'לא ניתן לטעון את המסמך. נסה שוב.';
      },
    });
  }

  private clear(): void {
    this.request?.unsubscribe();
    this.pdfUrl = null;
    this.imageUrl = null;
    this.loading = false;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }

  ngOnDestroy(): void { this.clear(); }
}
