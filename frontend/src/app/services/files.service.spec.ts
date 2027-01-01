import { TestBed } from '@angular/core/testing';

import { provideHttpClient } from '@angular/common/http';
import { GenericService } from './generic.service';
import { FilesService } from './files.service';

describe('FilesService', () => {
  let service: FilesService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), { provide: GenericService, useValue: {} }] });
    service = TestBed.inject(FilesService);
  });

  it('names issued files independently of their storage paths and preserves upload names', async () => {
    const blob = new Blob();
    spyOn(service, 'getFirebaseUrlFile').and.resolveTo({file: '', type: '', blob});
    const save = spyOn(service, 'downloadFile');
    await service.downloadFirebaseFile('systemDocs/id/a.pdf', {docType: 'חשבונית מס', recipientName: ' דנה לוי '});
    await service.downloadFirebaseFile('systemDocs/id/b.pdf', {docType: 'קבלה', recipientName: 'א/ב'});
    await service.downloadFirebaseFile('systemDocs/id/c.pdf', {docType: 'קבלה', recipientName: ' '});
    await service.downloadFirebaseFile('usersUploads/123456789012345678901scan.pdf');
    expect(save.calls.allArgs()).toEqual([
      ['חשבונית מס - דנה לוי.pdf', blob], ['קבלה - א_ב.pdf', blob],
      ['קבלה.pdf', blob], ['scan.pdf', blob],
    ]);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});
