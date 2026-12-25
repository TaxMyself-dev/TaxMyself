import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { map, Observable } from 'rxjs';
import { environment } from 'src/environments/environment';

export type DriveRevocationStatus = 'NOT_CHECKED' | 'PENDING' | 'COMPLETE' | 'RETAINED';
export interface PermissionRevocationResult {
  id: number;
  status: 'REVOKED';
  driveStatus: DriveRevocationStatus;
  retainedAccess: boolean;
  message: string;
}
export interface OwnerPermission {
  id: number;
  agentId: string;
  email: string;
  fullName: string;
  scopes: string[];
  status: 'ACTIVE' | 'REVOKED';
  driveStatus: DriveRevocationStatus;
  retainedAccess: boolean;
  message: string;
}

@Injectable({
  providedIn: 'root',
})
export class MyPermissionsService {
  constructor(private http: HttpClient) {}

  /** Active grants by default; only permission management requests revoked history. */
  getMyPermissions(includeRevoked = false): Observable<OwnerPermission[]> {
    const url = `${environment.apiUrl}delegations/my-permissions`;
    return this.http.get<OwnerPermission[]>(url).pipe(
      map(permissions => (permissions ?? []).filter(permission =>
        includeRevoked || permission.status === 'ACTIVE' || permission.status == null)),
    );
  }

  /** מתן הרשאה לצפייה בלבד למשתמש לפי אימייל. שולח מייל למשתמש. */
  grantViewPermission(email: string): Observable<{ message: string }> {
    const url = `${environment.apiUrl}delegations/grant-view`;
    return this.http.post<{ message: string }>(url, { email: email.trim() });
  }

  /** ביטול הרשאה קיימת (בעל העסק בלבד יכול לבטל הרשאה שהעניק). */
  revokePermission(delegationId: number): Observable<PermissionRevocationResult> {
    const url = `${environment.apiUrl}delegations/${delegationId}/revoke`;
    return this.http.patch<PermissionRevocationResult>(url, {});
  }

  /** Retries only a revoked grant; never cancels a newly reactivated grant. */
  retryDriveRevocation(delegationId: number): Observable<PermissionRevocationResult> {
    return this.http.patch<PermissionRevocationResult>(`${environment.apiUrl}delegations/${delegationId}/retry-drive`, {});
  }
}
