import { NotFoundException } from '@nestjs/common';
import { BusinessService } from './business.service';
import { Business } from './business.entity';
import { User } from '../users/user.entity';
import { BusinessStatus } from '../enum';

describe('BusinessService derived owner status', () => {
  function setup(remaining: number) {
    const events: string[] = [];
    const owner = { firebaseId: 'owner', isCompany: false, spouseId: null };
    const users = {
      findOne: jest.fn().mockImplementation(async () => { events.push('lock'); return owner; }),
      update: jest.fn().mockImplementation(async () => { events.push('status'); return { affected: 1 }; }),
    };
    const businesses = {
      save: jest.fn().mockImplementation(async value => { events.push('save'); return { ...value, id: 19 }; }),
      findOne: jest.fn().mockResolvedValue({ id: 19, firebaseId: 'owner' }),
      remove: jest.fn().mockImplementation(async () => { events.push('remove'); }),
      count: jest.fn().mockResolvedValue(remaining),
    };
    const manager = { getRepository: jest.fn(entity => entity === User ? users : businesses) };
    const transaction = jest.fn(async work => { const result = await work(manager); events.push('commit'); return result; });
    const root = { create: jest.fn(value => value), manager: { transaction } };
    const service = new BusinessService(root as any, {} as any, {
      findByFirebaseId: jest.fn().mockResolvedValue(owner),
    } as any, {} as any);
    const drive = jest.spyOn(service as any, 'provisionDriveForNewBusiness').mockImplementation(async () => { events.push('drive'); });
    return { service, users, businesses, manager, transaction, drive, events };
  }

  it.each([
    [1, BusinessStatus.SINGLE_BUSINESS],
    [2, BusinessStatus.MULTI_BUSINESS],
    [3, BusinessStatus.MULTI_BUSINESS],
  ])('create recomputes status from %i saved owner businesses', async (count, status) => {
    const h = setup(count);
    await expect(h.service.createBusiness('owner', { businessName: 'New business' })).resolves.toMatchObject({ id: 19, firebaseId: 'owner' });
    expect(h.users.findOne).toHaveBeenCalledWith({ where: { firebaseId: 'owner' }, lock: { mode: 'pessimistic_write' } });
    expect(h.businesses.count).toHaveBeenCalledWith({ where: { firebaseId: 'owner' } });
    expect(h.users.update).toHaveBeenCalledWith({ firebaseId: 'owner' }, { businessStatus: status });
    expect(h.events).toEqual(['lock', 'save', 'status', 'commit', 'drive']);
    expect(h.manager.getRepository).toHaveBeenCalledWith(Business);
  });

  it.each([
    [0, BusinessStatus.NO_BUSINESS],
    [1, BusinessStatus.SINGLE_BUSINESS],
    [2, BusinessStatus.MULTI_BUSINESS],
  ])('delete recomputes status from %i remaining owner businesses', async (count, status) => {
    const h = setup(count);
    await h.service.deleteBusiness('owner', 19);
    expect(h.businesses.findOne).toHaveBeenCalledWith({ where: { id: 19, firebaseId: 'owner' } });
    expect(h.businesses.count).toHaveBeenCalledWith({ where: { firebaseId: 'owner' } });
    expect(h.users.update).toHaveBeenCalledWith({ firebaseId: 'owner' }, { businessStatus: status });
    expect(h.events).toEqual(['lock', 'remove', 'status', 'commit']);
    expect(h.drive).not.toHaveBeenCalled();
  });

  it('rejects a missing/foreign business without touching status', async () => {
    const h = setup(1); h.businesses.findOne.mockResolvedValue(null);
    await expect(h.service.deleteBusiness('owner', 88)).rejects.toBeInstanceOf(NotFoundException);
    expect(h.businesses.findOne).toHaveBeenCalledWith({ where: { id: 88, firebaseId: 'owner' } });
    expect(h.businesses.remove).not.toHaveBeenCalled();
    expect(h.users.update).not.toHaveBeenCalled();
    expect(h.events).not.toContain('commit');
  });

  it('does not create a business when its owner was removed', async () => {
    const h = setup(1); h.users.findOne.mockResolvedValue(null);
    await expect(h.service.createBusiness('owner')).rejects.toBeInstanceOf(NotFoundException);
    expect(h.businesses.save).not.toHaveBeenCalled();
    expect(h.users.update).not.toHaveBeenCalled();
    expect(h.drive).not.toHaveBeenCalled();
  });

  it.each(['save', 'remove'] as const)('does not update status after failed %s', async operation => {
    const h = setup(1); h.businesses[operation].mockRejectedValue(new Error('write failed'));
    const result = operation === 'save' ? h.service.createBusiness('owner') : h.service.deleteBusiness('owner', 19);
    await expect(result).rejects.toThrow('write failed');
    expect(h.users.update).not.toHaveBeenCalled();
    expect(h.events).not.toContain('commit');
    expect(h.drive).not.toHaveBeenCalled();
  });

  it.each(['create', 'delete'])('rejects the %s transaction when its status write fails', async operation => {
    const h = setup(1); h.users.update.mockRejectedValue(new Error('status failed'));
    const result = operation === 'create' ? h.service.createBusiness('owner') : h.service.deleteBusiness('owner', 19);
    await expect(result).rejects.toThrow('status failed');
    expect(h.transaction).toHaveBeenCalledTimes(1);
    expect(h.events).not.toContain('commit');
    expect(h.drive).not.toHaveBeenCalled();
  });
});
