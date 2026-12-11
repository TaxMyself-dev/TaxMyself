import { TestBed } from '@angular/core/testing';
import { EMPTY, of } from 'rxjs';
import { MessageService, ConfirmationService } from 'primeng/api';
import { ArchiveExpenseApprovalDialogComponent } from './archive-expense-approval-dialog.component';
import { ReportReviewService } from '../../services/report-review.service';
import { AuthService } from '../../services/auth.service';
import { GenericService } from '../../services/generic.service';

describe('archive approval preview dates', () => {
  for (const [date, expected] of [
    ['2025-12-01', 2025], ['2024-01-01T23:00:00.000Z', 2024],
    ['01/12/2023', 2023], ['01-12-2022', 2022],
    [null, null], ['-', null], ['', null], ['invalid', null], ['0000-01-01', null],
  ] as const) {
    it('loads a finite preview range for ' + date, () => {
      const preview = jasmine.createSpy().and.returnValue(EMPTY);
      TestBed.configureTestingModule({providers: [
        {provide: ReportReviewService, useValue: {getCatalog: () => of([]), getPreview: preview}},
        {provide: AuthService, useValue: {getRealUserDataFromLocalStorage: () => null}},
        {provide: GenericService, useValue: {}},
        {provide: MessageService, useValue: {}}, {provide: ConfirmationService, useValue: {}},
      ]});
      const dialog = TestBed.runInInjectionContext(() => new ArchiveExpenseApprovalDialogComponent());
      dialog.visible = true; dialog.businessNumber = 'business'; dialog.documentId = 17; dialog.documentDate = date;
      dialog.ngOnChanges({visible: {} as any});
      const year = expected ?? new Date().getFullYear();
      expect(preview).toHaveBeenCalledOnceWith('business', year + '-01-01', year + '-12-31', 17);
    });
  }
});
