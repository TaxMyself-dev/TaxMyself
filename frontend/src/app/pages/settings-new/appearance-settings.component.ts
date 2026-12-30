import { Component, inject } from '@angular/core';
import { ThemeService } from '../../services/theme.service';
import { SettingsNewSelectComponent } from './settings-new-select.component';

@Component({
  selector: 'app-appearance-settings',
  standalone: true,
  imports: [SettingsNewSelectComponent],
  template: `<app-settings-new-select placeholder="מצב תצוגה" [items]="options"
    [value]="theme.preference()" (valueChange)="theme.select($event)" />`,
  styles: [':host { display: block; max-width: 24rem; }'],
})
export class AppearanceSettingsComponent {
  readonly theme = inject(ThemeService);
  readonly options = [
    { name: 'לפי הגדרות המכשיר', value: 'system' },
    { name: 'בהיר', value: 'light' },
    { name: 'כהה', value: 'dark' },
  ];
}
