import { ChangeDetectionStrategy, Component, Directive, computed, inject, input, output } from '@angular/core';
import { BreakpointObserver } from '@angular/cdk/layout';
import { toSignal } from '@angular/core/rxjs-interop';
import { IMobileCardConfig, IRowDataTable } from '../../shared/interface';
import { IGenericTableAction } from '../generic-table/table-actions';
import { MobileRowCardComponent } from '../mobile-row-card/mobile-row-card.component';

/** Use the application breakpoint even for dialogs appended outside the admin page. */
@Directive({ selector: '[adminViewport]', standalone: true, exportAs: 'adminViewport' })
export class AdminViewportDirective {
  private readonly viewport = toSignal(inject(BreakpointObserver).observe('(max-width: 768px)'), {requireSync:true});
  readonly mobile = computed(() => this.viewport().matches);
}

type Command = Pick<IGenericTableAction, 'name' | 'title' | 'icon'>;

/** Adapt labelled values from custom tables to the same card and menu as GenericTable. */
@Component({
  selector: 'app-admin-row-card',
  standalone: true,
  imports: [MobileRowCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-mobile-row-card [row]="row()" [columns]="columns()" [config]="config"
      [actions]="actions()" (actionClicked)="$event.action.action()">
      <ng-content />
    </app-mobile-row-card>
  `,
  styles: [`
    :host { display: block; min-width: 0; margin-block: 10px; }
    :host ::ng-deep .mrc__label { white-space: normal; overflow-wrap: anywhere; }
    :host ::ng-deep .mrc__highlighted { max-width: 48%; overflow-wrap: anywhere; }
    :host ::ng-deep .mrc__fields { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); }
  `],
})
export class AdminRowCardComponent {
  readonly heading = input.required<string>();
  readonly highlight = input<string | number>('');
  readonly fields = input.required<IRowDataTable>();
  readonly commands = input<Command[]>([]);
  readonly command = output<string>();
  readonly config: IMobileCardConfig = {
    primaryFields: ['_heading'], highlightedField: '_highlight', highlightedValueFormat: 'plain', dateField: '',
  };
  readonly row = computed(() => ({ ...this.fields(), _heading: this.heading(), _highlight: this.highlight() }));
  readonly columns = computed(() => Object.keys(this.row()).map(name => ({ name, value: name })));
  readonly actions = computed(() => this.commands().map(cmd => ({
    ...cmd, action: () => this.command.emit(cmd.name),
  })));
}
