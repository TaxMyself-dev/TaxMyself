import { NgModule } from '@angular/core';
import { Routes, RouterModule } from '@angular/router';

import { DocCreatePage } from './doc-create.page';
import { documentLeaveGuard } from './document-leave.guard';

const routes: Routes = [
  {
    path: '',
    component: DocCreatePage,
    canDeactivate: [documentLeaveGuard]
  }
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
})
export class DocCreatePageRoutingModule {}
