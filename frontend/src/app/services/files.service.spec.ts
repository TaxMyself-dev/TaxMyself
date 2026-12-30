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

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});
