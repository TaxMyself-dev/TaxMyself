import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { IonicModule } from '@ionic/angular';

import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { TooltipModule } from 'primeng/tooltip';

import { ReportReviewPageRoutingModule } from './report-review-routing.module';

import { ReportReviewPage } from './report-review.page';
import { ButtonComponent } from '../../components/button/button.component';
import { GenericTableComponent } from '../../components/generic-table/generic-table.component';
import { TableRowActionsMenuComponent } from '../../components/table-row-actions-menu/table-row-actions-menu.component';
import { DateFormatPipe } from '../../pipes/date-format.pipe';
import { ReportReviewEditDialogComponent } from '../../components/report-review-edit-dialog/report-review-edit-dialog.component';
import { SupplierManagementDialogComponent } from '../../components/supplier-management-dialog/supplier-management-dialog.component';
import { DocumentFilePreviewComponent } from '../../components/document-file-preview/document-file-preview.component';

import { ReportsBackButtonComponent } from '../reports/reports-back-button.component';

@NgModule({
  imports: [
    ReportsBackButtonComponent,
    CommonModule,
    FormsModule,
    IonicModule,
    ReportReviewPageRoutingModule,
    CheckboxModule,
    DialogModule,
    TooltipModule,
    ButtonComponent,
    GenericTableComponent,
    TableRowActionsMenuComponent,
    DateFormatPipe,
    ReportReviewEditDialogComponent,
    SupplierManagementDialogComponent,
    DocumentFilePreviewComponent,
  ],
  declarations: [ReportReviewPage]
})
export class ReportReviewPageModule {}
