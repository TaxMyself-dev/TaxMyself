import { DelegationController } from './delegation.controller';

describe('only the real owner may grant access', () => {
  it('retires accountant-created accounts before any identity or storage provisioning', async () => {
    const createClientByAccountant = jest.fn();
    const controller = new DelegationController({ createClientByAccountant } as any, {} as any);
    await expect(controller.createClient({ user: { firebaseId: 'accountant', actorFirebaseId: 'accountant' } } as any, {} as any))
      .rejects.toMatchObject({ status: 410 });
    expect(createClientByAccountant).not.toHaveBeenCalled();
  });
  function subject() {
    const service = {
      grantViewPermissionByEmail: jest.fn().mockResolvedValue({ message: 'ok' }),
      consentToReferral: jest.fn().mockResolvedValue({ message: 'ok', accountantName: 'Accountant' }),
    };
    return { service, controller: new DelegationController(service as any, {} as any) };
  }
  it.each(['agent', 'admin'])('rejects access grants from an impersonating %s', async actor => {
    const { controller, service } = subject();
    const request: any = { user: { firebaseId: 'owner', actorFirebaseId: actor, role: 'agent' } };
    await expect(controller.grantViewByEmail(request, 'recipient@example.com')).rejects.toMatchObject({ status: 403 });
    await expect(controller.referralConsent(request, 'code')).rejects.toMatchObject({ status: 403 });
    expect(service.grantViewPermissionByEmail).not.toHaveBeenCalled();
    expect(service.consentToReferral).not.toHaveBeenCalled();
  });
  it('preserves grants initiated by the authenticated owner', async () => {
    const { controller, service } = subject();
    const request: any = { user: { firebaseId: 'owner', actorFirebaseId: 'owner', role: 'user' } };
    await controller.grantViewByEmail(request, 'recipient@example.com');
    await controller.referralConsent(request, 'code');
    expect(service.grantViewPermissionByEmail).toHaveBeenCalledWith('owner', 'recipient@example.com');
    expect(service.consentToReferral).toHaveBeenCalledWith('owner', 'code');
  });
});
