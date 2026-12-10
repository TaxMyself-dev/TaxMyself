import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { DocCreateService } from '../../doc-create/doc-create.service';
import { environment } from 'src/environments/environment';
describe('owner-wide customer requests',()=>{
 it('uses the same owner endpoint with no business, or either legacy business selection',()=>{
  TestBed.configureTestingModule({imports:[HttpClientTestingModule],providers:[DocCreateService]});
  const service=TestBed.inject(DocCreateService);const http=TestBed.inject(HttpTestingController);
  for(const business of [undefined,'one','two']) {
   service.getClients(business).subscribe(rows=>expect(rows.length).toBe(2));
   const request=http.expectOne(`${environment.apiUrl}clients/get-clients`);
   expect(request.request.params.keys()).toEqual([]);
   request.flush([{clientRowId:1,name:'A',businessNumber:'one'},{clientRowId:2,name:'B',businessNumber:'two'}]);
  }
  http.verify();
 });
});
