import { signal } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { SettingsFormBase } from './settings-form-base';

describe('owner permission revocation presentation', () => {
  function subject() {
    const page: any = Object.create(SettingsFormBase.prototype);
    const permission = { id: 42, agentId: 'accountant', email: 'accountant@example.test', fullName: 'Accountant', scopes: [],
      status: 'ACTIVE', driveStatus: 'NOT_CHECKED', retainedAccess: false, message: 'הרשאה פעילה' };
    const pending = { id: 42, status: 'REVOKED', driveStatus: 'PENDING', retainedAccess: false, message: 'Drive pending' };
    page.myPermissions = signal([permission]);
    page.permissionsLoading = signal(false);
    page.permissionsError = signal('');
    page.revokingPermissionId = signal(null);
    page.permissionsRequestId = 0;
    page.authService = { getCurrentAuthUser: jasmine.createSpy().and.returnValue({ uid: 'owner' }),
      refreshOwnerProfile: jasmine.createSpy().and.returnValue(of({ firebaseId: 'owner' })) };
    page.myPermissionsService = {
      revokePermission: jasmine.createSpy().and.returnValue(of(pending)),
      retryDriveRevocation: jasmine.createSpy().and.returnValue(of({ ...pending, driveStatus: 'COMPLETE' })),
      getMyPermissions: jasmine.createSpy().and.returnValue(of([{ ...permission, ...pending }])),
    };
    page.messageService = { add: jasmine.createSpy() };
    return { page, permission, pending };
  }

  it('keeps partial revocation visible, warns, and refreshes owner capabilities', () => {
    const { page } = subject();
    page.doRevokePermission(42);
    expect(page.myPermissions()[0]).toEqual(jasmine.objectContaining({ status: 'REVOKED', driveStatus: 'PENDING' }));
    expect(page.messageService.add).toHaveBeenCalledWith(jasmine.objectContaining({ severity: 'warn', sticky: true }));
    expect(page.authService.refreshOwnerProfile).toHaveBeenCalledTimes(1);
    expect(page.revokingPermissionId()).toBeNull();
  });

  it('uses the retry-only endpoint instead of issuing a new revocation', () => {
    const { page, permission, pending } = subject();
    page.retryDriveRevocation({ ...permission, ...pending });
    expect(page.myPermissionsService.retryDriveRevocation).toHaveBeenCalledOnceWith(42);
    expect(page.myPermissionsService.revokePermission).not.toHaveBeenCalled();
    expect(page.myPermissions()[0].driveStatus).toBe('COMPLETE');
  });

  it('reads persisted revoked rows again on page reload without automatically removing Drive shares', () => {
    const { page } = subject();
    page.fetchMyPermissions();
    expect(page.myPermissionsService.getMyPermissions).toHaveBeenCalledOnceWith(true);
    expect(page.myPermissions()[0]).toEqual(jasmine.objectContaining({ status: 'REVOKED', driveStatus: 'PENDING' }));
    expect(page.myPermissionsService.retryDriveRevocation).not.toHaveBeenCalled();
    expect(page.myPermissionsService.revokePermission).not.toHaveBeenCalled();
  });

  it('shows a failed list lookup as unavailable rather than an empty successful result', () => {
    const { page } = subject();
    page.myPermissionsService.getMyPermissions.and.returnValue(throwError(() => new Error('Offline')));
    page.fetchMyPermissions();
    expect(page.permissionsError()).toContain('לא ניתן');
    expect(page.myPermissions().length).toBe(1);
  });

  it('does not let an earlier list response overwrite the revoke result', () => {
    const { page, permission } = subject();
    const earlier = new Subject();
    page.myPermissionsService.getMyPermissions.and.returnValue(earlier);
    page.fetchMyPermissions();
    page.doRevokePermission(42);
    earlier.next([permission]);
    earlier.complete();
    expect(page.myPermissions()[0].status).toBe('REVOKED');
  });

  it('rechecks state after an ambiguous network error instead of claiming cancellation succeeded or failed', () => {
    const { page } = subject();
    page.myPermissionsService.revokePermission.and.returnValue(throwError(() => new Error('Disconnected')));
    page.doRevokePermission(42);
    expect(page.myPermissionsService.getMyPermissions).toHaveBeenCalledTimes(1);
    expect(page.myPermissions()[0].status).toBe('REVOKED');
    expect(page.messageService.add).not.toHaveBeenCalledWith(jasmine.objectContaining({ severity: 'success' }));
  });

  it('ignores a late response after the authenticated owner changes', () => {
    const { page, pending } = subject();
    const response = new Subject();
    page.myPermissionsService.revokePermission.and.returnValue(response);
    page.doRevokePermission(42);
    page.authService.getCurrentAuthUser.and.returnValue({ uid: 'different-owner' });
    response.next(pending);
    response.complete();
    expect(page.authService.refreshOwnerProfile).not.toHaveBeenCalled();
    expect(page.messageService.add).not.toHaveBeenCalled();
  });
});
