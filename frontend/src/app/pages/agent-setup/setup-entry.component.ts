import { Component } from "@angular/core";
import { ScreenLoaderComponent } from 'src/app/components/screen-loader/screen-loader.component';

@Component({
  selector: "app-setup-entry",
  standalone: true,
  imports: [ScreenLoaderComponent],
  template: '<app-screen-loader class="fullscreen" label="טעינת פרטי העסק" />',
})
export class SetupEntryComponent {}
