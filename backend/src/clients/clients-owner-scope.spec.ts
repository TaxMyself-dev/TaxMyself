import { ClientsService } from './clients.service';

describe('business customer scope', () => {
  const scope = { userId: 'owner', businessNumber: 'one' };
  const setup = () => {
    const repo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({ ...scope, clientRowId: 1, name: 'A' }),
      create: jest.fn(x => x),
      insert: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const businesses = { findOneBy: jest.fn().mockResolvedValue({ businessNumber: 'one' }) };
    return { repo, businesses, service: new ClientsService(repo as any, businesses as any) };
  };

  it('verifies business ownership before listing contacts', async () => {
    const { service, repo, businesses } = setup();
    await service.getClients('owner', 'one');
    expect(businesses.findOneBy).toHaveBeenCalledWith({ firebaseId: 'owner', businessNumber: 'one' });
    expect(repo.find).toHaveBeenCalledWith({ where: scope });
    businesses.findOneBy.mockResolvedValue(null);
    await expect(service.getClients('owner', 'foreign')).rejects.toMatchObject({ status: 403 });
    expect(repo.find).toHaveBeenCalledTimes(1);
    await expect(service.getClients('owner', '')).rejects.toMatchObject({ status: 400 });
  });

  it('creates in the chosen business and maps database duplicates to conflicts', async () => {
    const { service, repo } = setup();
    await service.addClient({ name: ' New ' } as any, 'owner', 'one');
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ ...scope, name: 'New' }));
    repo.insert.mockRejectedValue({ driverError: { code: 'ER_DUP_ENTRY' } });
    await expect(service.addClient({ name: 'New' } as any, 'owner', 'one')).rejects.toMatchObject({ status: 409 });
  });

  it('keeps updates and deletes inside the chosen business', async () => {
    const { service, repo } = setup();
    const criteria = { ...scope, clientRowId: 1 };
    await service.updateClient('owner', 'one', 1, { name: 'B', businessNumber: 'two' } as any);
    expect(repo.update).toHaveBeenCalledWith(criteria, { name: 'B' });
    await service.deleteClient('owner', 'one', 1);
    expect(repo.delete).toHaveBeenCalledWith(criteria);
    repo.findOne.mockResolvedValue(null);
    repo.delete.mockResolvedValue({ affected: 0 });
    await expect(service.updateClient('owner', 'one', 2, { name: 'B' })).rejects.toMatchObject({ status: 404 });
    await expect(service.deleteClient('owner', 'one', 2)).rejects.toMatchObject({ status: 404 });
  });
});
