jest.mock('firebase-admin', () => ({ auth: jest.fn() }));
import 'reflect-metadata';
import * as admin from 'firebase-admin';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { SignupAuthGuard } from './signup-auth.guard';
import { UsersController } from './users.controller';

describe('registration authentication', () => {
  const verifyIdToken = jest.fn();
  beforeEach(() => {
    verifyIdToken.mockReset();
    (admin.auth as unknown as jest.Mock).mockReturnValue({ verifyIdToken });
  });
  function subject(headers: Record<string, string> = {}) {
    const request: any = { headers };
    const context: any = { switchToHttp: () => ({ getRequest: () => request }) };
    return { request, run: () => new SignupAuthGuard().canActivate(context) };
  }
  it('is attached to the registration endpoint', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, UsersController.prototype.createUser)).toEqual([SignupAuthGuard]);
  });
  it.each([{}, { authorization: 'invalid' }, { authorization: 'Bearer ' }])('rejects missing or malformed authentication %j', async headers => {
    await expect(subject(headers).run()).rejects.toMatchObject({ status: 401 });
    expect(verifyIdToken).not.toHaveBeenCalled();
  });
  it('rejects invalid, disabled or revoked Firebase sessions', async () => {
    verifyIdToken.mockRejectedValue(new Error('disabled or revoked'));
    await expect(subject({ authorization: 'Bearer test-token' }).run()).rejects.toMatchObject({ status: 401 });
    expect(verifyIdToken).toHaveBeenCalledWith('test-token', true);
  });
  it('rejects impersonation before registering any identity', async () => {
    await expect(subject({ authorization: 'Bearer test-token', 'x-client-user-id': 'client' }).run()).rejects.toMatchObject({ status: 403 });
    expect(verifyIdToken).not.toHaveBeenCalled();
  });
  it('accepts bootstrap identity before email verification or MFA enrollment', async () => {
    verifyIdToken.mockResolvedValue({ uid: 'owner', email: 'owner@example.com', email_verified: false });
    const { request, run } = subject({ authorization: 'Bearer test-token' });
    await expect(run()).resolves.toBe(true);
    expect(request.signupIdentity).toEqual({ uid: 'owner', email: 'owner@example.com' });
  });
  it('requires an email identity for registration', async () => {
    verifyIdToken.mockResolvedValue({ uid: 'owner' });
    await expect(subject({ authorization: 'Bearer test-token' }).run()).rejects.toMatchObject({ status: 401 });
  });
});
