import { Component, input, output } from "@angular/core";
import { DialogModule } from "primeng/dialog";
import { ButtonComponent } from "../../components/button/button.component";
import { ButtonColor, ButtonSize } from "../../components/button/button.enum";

@Component({
  selector: "app-setup-bank-consent",
  standalone: true,
  imports: [DialogModule, ButtonComponent],
  templateUrl: "./setup-bank-consent.component.html",
  styleUrl: "./setup-bank-consent.component.scss",
})
export class SetupBankConsentComponent {
  readonly visible = input(false);
  readonly checked = input(false);
  readonly loading = input(false);
  readonly error = input('');
  readonly checkedChange = output<boolean>();
  readonly accepted = output<void>();
  readonly closed = output<void>();
  readonly C = ButtonColor;
  readonly S = ButtonSize;
}
