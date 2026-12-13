import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { DocCreateService } from '../../doc-create/doc-create.service';
import { environment } from 'src/environments/environment';
describe('business customer requests',()=>{
 it('lists customers for the chosen business',()=>{
  TestBed.configureTestingModule({imports:[HttpClientTestingModule],providers:[DocCreateService]});
  const service=TestBed.inject(DocCreateService);const http=TestBed.inject(HttpTestingController);
  for(const business of ['one','two']) {
   service.getClients(business).subscribe(rows=>expect(rows.length).toBe(1));
   const request=http.expectOne(`${environment.apiUrl}clients/get-clients/${business}`);
   request.flush([{clientRowId:1,name:'A',businessNumber:business}]);
  }
  http.verify();
 });
});
