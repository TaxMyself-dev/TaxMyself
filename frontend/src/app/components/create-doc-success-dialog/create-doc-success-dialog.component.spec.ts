import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { By } from '@angular/platform-browser';
import { DynamicDialogConfig, DynamicDialogRef } from 'primeng/dynamicdialog';
import { FilesService } from '../../services/files.service';
import { ButtonComponent } from '../button/button.component';
import { DocSuccessDialogComponent } from './create-doc-success-dialog.component';

describe('document download loading', () => {
  let fixture: ComponentFixture<DocSuccessDialogComponent>;
  let component: DocSuccessDialogComponent;
  let files: jasmine.SpyObj<FilesService>;
  beforeEach(async () => {
    files=jasmine.createSpyObj('FilesService',['downloadFirebaseFile', 'getFirebaseUrlFile']);
    await TestBed.configureTestingModule({imports:[DocSuccessDialogComponent],providers:[
      provideRouter([]),provideNoopAnimations(),
      {provide:FilesService,useValue:files},
      {provide:DynamicDialogRef,useValue:{close:jasmine.createSpy()}},
      {provide:DynamicDialogConfig,useValue:{data:{file:'original.pdf',copyFile:'copy.pdf',docNumber:'40002',docType:'חשבון עסקה',recipientName:'דנה לוי'}}},
    ]}).compileComponents();
    fixture=TestBed.createComponent(DocSuccessDialogComponent);component=fixture.componentInstance;
  });
  describe('mobile PDF sharing', () => {
    const share = jasmine.createSpy('share');
    const canShare = jasmine.createSpy('canShare');
    const original = Object.getOwnPropertyDescriptors(navigator);
    const buttons = () => Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('.file-actions button'));

    beforeEach(() => {
      spyOn(component, 'prepare').and.callThrough();
      spyOn(component, 'share').and.callThrough();
      spyOn(window, 'matchMedia').and.returnValue({ matches: true } as MediaQueryList);
      share.calls.reset();
      share.and.resolveTo();
      canShare.and.returnValue(true);
      Object.defineProperties(navigator, {
        share: { configurable: true, value: share },
        canShare: { configurable: true, value: canShare }
      });
      files.getFirebaseUrlFile.and.callFake(async file => ({
        file, type: 'application/pdf', blob: new Blob(['%PDF-' + file])
      }));
    });

    afterEach(() => {
      for (const key of ['share', 'canShare']) {
        if (original[key]) Object.defineProperty(navigator, key, original[key]);
        else Reflect.deleteProperty(navigator, key);
      }
    });

    async function render() {
      fixture.detectChanges();
      // Blob.text() may finish after Angular reports stability.
      for (const action of [component.prepare, component.share]) {
        await Promise.all((action as jasmine.Spy).calls.all().map(call => call.returnValue));
      }
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('pairs each download with its own PDF and shares directly on tap', async () => {
      await render();
      expect(buttons().length).toBe(4);
      files.downloadFirebaseFile.and.resolveTo();
      for (const [index, path] of ['original.pdf', 'copy.pdf'].entries()) {
        buttons()[2 * index].click();
        expect(files.downloadFirebaseFile).toHaveBeenCalledWith(path, {docType:'חשבון עסקה', recipientName:'דנה לוי'});
        buttons()[2 * index + 1].click();
        expect(share.calls.count()).toBe(index + 1);
        const pdf: File = share.calls.mostRecent().args[0].files[0];
        expect(pdf.type).toBe('application/pdf');
        expect(pdf.name).toBe((index ? 'העתק נאמן למקור' : 'מסמך מקור') + '-40002.pdf');
        expect(await pdf.text()).toBe('%PDF-' + path);
      }
    });

    it('keeps downloads alone when file sharing is unsupported', async () => {
      canShare.and.returnValue(false);
      await render();
      expect(files.getFirebaseUrlFile).not.toHaveBeenCalled();
      expect(buttons().length).toBe(0);
      expect(fixture.nativeElement.textContent).toContain('הורד מסמך מקור');
    });

    it('ignores cancellation and allows retry after a share error', async () => {
      component.copyFile = null;
      await render();
      expect(buttons().length).toBe(2);
      share.and.rejectWith(new DOMException('cancel', 'AbortError'));
      buttons()[1].click();
      await render();
      expect(fixture.nativeElement.querySelector('[role=alert]')).toBeNull();
      share.and.rejectWith(new Error('failed'));
      buttons()[1].click();
      await render();
      expect(fixture.nativeElement.textContent).toContain('לא ניתן לשתף');
      expect(buttons()[1].disabled).toBeFalse();
    });

    it('rejects invalid content and retries preparation without opening the sheet', async () => {
      component.copyFile = null;
      files.getFirebaseUrlFile.and.resolveTo({file: 'error', type: 'text/html', blob: new Blob(['error'])});
      await render();
      expect(buttons()[0].disabled).toBeFalse();
      expect(buttons()[1].textContent).toContain('נסה שוב');
      files.getFirebaseUrlFile.and.resolveTo({file: 'ok', type: 'application/pdf', blob: new Blob(['%PDF-1'])});
      buttons()[1].click();
      await render();
      expect(buttons()[1].textContent).toContain('שתף');
      expect(share).not.toHaveBeenCalled();
    });
  });

  it('shows the actual spinner until the original download resolves and blocks duplicates', async () => {
    let finish!:()=>void;files.downloadFirebaseFile.and.returnValue(new Promise<void>(resolve=>finish=resolve));
    const pending=component.downloadOriginal();await component.downloadOriginal();fixture.detectChanges();
    const buttons=fixture.debugElement.queryAll(By.directive(ButtonComponent));
    expect(buttons[0].componentInstance.isLoading()).toBeTrue();
    expect(buttons[0].componentInstance.disabled()).toBeTrue();
    expect(fixture.nativeElement.querySelector('.p-button-loading-icon')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[role=status]').textContent).toContain('מוריד');
    expect(files.downloadFirebaseFile).toHaveBeenCalledOnceWith('original.pdf', {docType:'חשבון עסקה', recipientName:'דנה לוי'});
    finish();await pending;fixture.detectChanges();
    expect(component.downloadingOriginal()).toBeFalse();
    expect(fixture.nativeElement.querySelector('.p-button-loading-icon')).toBeNull();
    expect(fixture.nativeElement.querySelector('[role=status]')).toBeNull();
  });
  it('clears copy loading on failure, presents an error and permits retry', async () => {
    files.downloadFirebaseFile.and.rejectWith(new Error('offline'));
    await component.downloadCopy();fixture.detectChanges();
    expect(component.downloadingCopy()).toBeFalse();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('לא ניתן להוריד');
    files.downloadFirebaseFile.and.resolveTo();await component.downloadCopy();fixture.detectChanges();
    expect(component.downloadError()).toBe('');
    expect(files.downloadFirebaseFile).toHaveBeenCalledTimes(2);
    expect(files.downloadFirebaseFile).toHaveBeenCalledWith('copy.pdf', {docType:'חשבון עסקה', recipientName:'דנה לוי'});
  });
  it('keeps original and copy loading independent', async () => {
    let originalDone!:()=>void;let copyDone!:()=>void;
    files.downloadFirebaseFile.and.callFake(file=>new Promise<void>(resolve=>{if(file==='original.pdf')originalDone=resolve;else copyDone=resolve;}));
    const original=component.downloadOriginal();const copy=component.downloadCopy();
    expect(component.downloadingOriginal()).toBeTrue();expect(component.downloadingCopy()).toBeTrue();
    originalDone();await original;expect(component.downloadingOriginal()).toBeFalse();expect(component.downloadingCopy()).toBeTrue();
    copyDone();await copy;expect(component.downloadingCopy()).toBeFalse();
  });
  it('does not enter loading or call the service for missing files', async () => {
    component.originalFile=null;component.copyFile=null;
    await component.downloadOriginal();await component.downloadCopy();
    expect(files.downloadFirebaseFile).not.toHaveBeenCalled();
    expect(component.downloadingOriginal()).toBeFalse();expect(component.downloadingCopy()).toBeFalse();
  });
});
