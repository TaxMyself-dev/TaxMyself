import { CanDeactivateFn } from '@angular/router';
import type { DocCreatePage } from './doc-create.page';

export const documentLeaveGuard: CanDeactivateFn<DocCreatePage> = component =>
  component.confirmDocumentDeparture();
