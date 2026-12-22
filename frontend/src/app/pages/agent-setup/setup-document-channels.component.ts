import { Component, inject, input, OnDestroy } from "@angular/core";
import { ButtonModule } from "primeng/button";
import { DialogService, DynamicDialogRef } from "primeng/dynamicdialog";
import { QuickUploadDriveDialogComponent } from "../../components/quick-upload-drive-dialog/quick-upload-drive-dialog.component";

@Component({
  selector: "app-setup-document-channels",
  standalone: true,
  imports: [ButtonModule],
  providers: [DialogService],
  templateUrl: "./setup-document-channels.component.html",
  styleUrl: "./setup-document-channels.component.scss",
})
export class SetupDocumentChannelsComponent implements OnDestroy {
  readonly businessNumber = input.required<string>();
  readonly businessName = input<string>();
  private readonly dialogs = inject(DialogService);
  private uploadDialog?: DynamicDialogRef;

  openDrive(): void {
    if (!this.businessNumber()) return;
    this.uploadDialog = this.dialogs.open(QuickUploadDriveDialogComponent, {
      header: "העלאה מהירה ל־Drive",
      width: "480px",
      style: { maxWidth: "95vw" },
      rtl: true,
      closable: true,
      dismissableMask: true,
      modal: true,
      focusOnShow: false,
      data: { businessNumber: this.businessNumber(), businessName: this.businessName() },
    }) ?? this.uploadDialog;
  }

  ngOnDestroy(): void {
    this.uploadDialog?.destroy();
  }
}
