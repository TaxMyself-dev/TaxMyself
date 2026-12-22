import { Component } from "@angular/core";
import { ProgressSpinnerModule } from "primeng/progressspinner";

@Component({
  selector: "app-setup-entry",
  standalone: true,
  imports: [ProgressSpinnerModule],
  template: `
    <div dir="rtl" role="status">
      <img src="assets/logo.svg" alt="KeepinTax" width="48" height="48" />
      <p-progressSpinner ariaLabel="טעינת פרטי העסק" [style]="{width:'30px',height:'30px'}" />
    </div>
  `,
  styles: [`div { position: fixed; inset: 0; background: white; display: grid; place-content: center; justify-items: center; gap: 22px; }`],
})
export class SetupEntryComponent {}
