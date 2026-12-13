import { Injectable, OnInit } from '@angular/core';
import { Observable } from 'rxjs';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from 'src/environments/environment';
import { IRowDataTable } from 'src/app/shared/interface';


@Injectable({
  providedIn: 'root'
})
export class DocumentsService implements OnInit{

    token: string;

    constructor(private http: HttpClient) { 
    };

    ngOnInit(): void {
        this.setUserId();
    }


    setUserId(): void {
        this.token = localStorage.getItem('token');
    }


    getDocuments(
        businessNumber: string,
        startDate?: string,
        endDate?: string,
        docType?: string
        ): Observable<IRowDataTable[]> {

        console.log("getDocuments - start");
        
        const url = `${environment.apiUrl}documents/get-docs`;

        let params = new HttpParams().set('issuerBusinessNumber', businessNumber);

        if (startDate) params = params.set('startDate', startDate);
        if (endDate) params = params.set('endDate', endDate);
        if (docType) params = params.set('docType', docType);

        return this.http.get<IRowDataTable[]>(url, { params });
    }

    getDocLines(
        issuerBusinessNumber: string,
        docNumber: string
        ): Observable<any[]> {
        const url = `${environment.apiUrl}documents/get-doc-lines`;
        const params = new HttpParams()
            .set('issuerBusinessNumber', issuerBusinessNumber)
            .set('docNumber', docNumber);
        return this.http.get<any[]>(url, { params });
    }

    getDocDetails(issuerBusinessNumber: string, docNumber: string, docType: string): Observable<{ docData: any; linesData: any[]; paymentData: any[] }> {
        const params = new HttpParams().set('issuerBusinessNumber', issuerBusinessNumber)
            .set('docNumber', docNumber).set('docType', docType);
        return this.http.get<{ docData: any; linesData: any[]; paymentData: any[] }>(`${environment.apiUrl}documents/get-doc-details`, { params });
    }

    updateDocStatus(
        issuerBusinessNumber: string,
        docNumber: string,
        docType: string,
        status: string
    ): Observable<any> {
        const url = `${environment.apiUrl}documents/update-status`;
        return this.http.patch(url, {
            issuerBusinessNumber,
            docNumber,
            docType,
            status
        });
    }

    finalizeAllocation(
        issuerBusinessNumber: string,
        docNumber: string,
        docType: string,
        allocationNum?: string | null,
    ): Observable<any> {
        const url = `${environment.apiUrl}documents/finalize-allocation`;
        return this.http.post(url, {
            issuerBusinessNumber,
            docNumber,
            docType,
            allocationNum: allocationNum ?? null,
        });
    }


}
