import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { DriveDocsService } from '../../services/drive-docs.service';
import { DocumentFilePreviewComponent } from './document-file-preview.component';

describe('DocumentFilePreviewComponent', () => {
  let component: DocumentFilePreviewComponent;
  let files: jasmine.SpyObj<DriveDocsService>;
  let response: Subject<Blob>;
  beforeEach(() => {
    response = new Subject<Blob>();
    files = jasmine.createSpyObj('files', ['getExtractedDocumentFile']);
    files.getExtractedDocumentFile.and.returnValue(response);
    TestBed.configureTestingModule({ providers: [{ provide: DriveDocsService, useValue: files }] });
    component = TestBed.runInInjectionContext(() => new DocumentFilePreviewComponent());
    component.documentId = 42;
    component.businessNumber = 'business';
    spyOn(URL, 'createObjectURL').and.returnValue('blob:private-document');
    spyOn(URL, 'revokeObjectURL');
  });
  afterEach(() => component.ngOnDestroy());

  it('loads authenticated PDF bytes and releases the URL on close', () => {
    component.ngOnChanges();
    response.next(new Blob(['pdf'], { type: 'application/pdf' }));
    expect(files.getExtractedDocumentFile).toHaveBeenCalledWith(42, 'business');
    expect(component.pdfUrl).toBeTruthy();
    component.ngOnDestroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private-document');
  });

  it('discards a previous document response after the business changes', () => {
    component.ngOnChanges();
    const previous = response;
    response = new Subject<Blob>();
    files.getExtractedDocumentFile.and.returnValue(response);
    component.businessNumber = 'other-business';
    component.ngOnChanges();
    previous.next(new Blob(['old'], { type: 'application/pdf' }));
    expect(component.pdfUrl).toBeNull();
    response.next(new Blob(['image'], { type: 'image/png' }));
    expect(component.imageUrl).toBe('blob:private-document');
  });

  it('shows a retryable error without falling back to Google Drive', () => {
    component.ngOnChanges();
    response.error({ status: 403 });
    expect(component.error).toBeTruthy();
    expect(component.pdfUrl).toBeNull();
    expect(component.loading).toBeFalse();
  });

  it('never embeds executable content as a trusted resource', () => {
    component.ngOnChanges();
    response.next(new Blob(['<script>'], { type: 'text/html' }));
    expect(component.error).toBeTruthy();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
