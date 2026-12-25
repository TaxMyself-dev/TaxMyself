import { HttpStatus, RequestMethod } from '@nestjs/common';
import { HEADERS_METADATA, HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DelegationController } from './delegation.controller';

describe('retired email invitation routes', () => {
  function subject() {
    // Any dependency access would risk sending mail or changing an existing grant.
    const dependencyAccess = jest.fn(() => { throw new Error('Retired routes must have no side effects'); });
    const dependencies = new Proxy({}, { get: dependencyAccess });
    return { controller: new DelegationController(dependencies as any, dependencies as any), dependencyAccess };
  }

  it('keeps POST invite as a 410 response without looking up users or sending email', async () => {
    const { controller, dependencyAccess } = subject();
    expect(Reflect.getMetadata(PATH_METADATA, controller.sendInvitation)).toBe('invite');
    expect(Reflect.getMetadata(METHOD_METADATA, controller.sendInvitation)).toBe(RequestMethod.POST);
    await expect(controller.sendInvitation()).rejects.toMatchObject({
      status: HttpStatus.GONE,
      message: expect.stringContaining('קישור ההפניה'),
    });
    expect(dependencyAccess).not.toHaveBeenCalled();
  });

  it('keeps old approval links readable without granting or reactivating access, including repeat visits', async () => {
    const { controller, dependencyAccess } = subject();
    expect(Reflect.getMetadata(PATH_METADATA, controller.ApproveDelegation)).toBe('approve-delegation');
    expect(Reflect.getMetadata(METHOD_METADATA, controller.ApproveDelegation)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, controller.ApproveDelegation)).toBe(HttpStatus.GONE);
    expect(Reflect.getMetadata(HEADERS_METADATA, controller.ApproveDelegation)).toEqual(expect.arrayContaining([
      { name: 'Content-Type', value: 'text/plain; charset=utf-8' },
      { name: 'Cache-Control', value: 'no-store' },
    ]));
    const firstVisit = await controller.ApproveDelegation();
    expect(firstVisit).toContain('פתיחתו כעת אינה מעניקה הרשאה');
    expect(firstVisit).toContain('קישור הפניה חדש');
    await expect(controller.ApproveDelegation()).resolves.toBe(firstVisit);
    expect(dependencyAccess).not.toHaveBeenCalled();
  });
});
