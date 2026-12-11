import { ClientsService } from './clients.service';
describe('owner-wide customers', () => {
  it('ignores the legacy business filter but always limits by verified owner', async () => {
    const repo: any = {
      find: jest.fn().mockResolvedValue([
        { name: 'A', businessNumber: 'one' },
        { name: 'B', businessNumber: 'two' },
      ]),
    };
    const service = new ClientsService(repo);
    expect(await service.getClients('owner', 'one')).toHaveLength(2);
    expect(repo.find).toHaveBeenCalledWith({ where: { userId: 'owner' } });
  });
  it('new customers no longer require a business and keep owner/name duplicate rules', async () => {
    const repo: any = {
      create: jest.fn((x) => x),
      findOne: jest.fn().mockResolvedValue(null),
      insert: jest
        .fn()
        .mockResolvedValue({ identifiers: [{ clientRowId: 1 }] }),
    };
    await new ClientsService(repo).addClient({ name: ' New ' } as any, 'owner');
    expect(repo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'New',
        businessNumber: '',
        userId: 'owner',
      }),
    );
    repo.findOne.mockResolvedValue({
      name: 'New',
      businessNumber: 'different',
    });
    await expect(
      new ClientsService(repo).addClient({ name: 'New' } as any, 'owner'),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('updates contact fields without accepting owner or business reassignment', async () => {
    const client: any = {
      clientRowId: 1,
      userId: 'owner',
      businessNumber: 'legacy',
      name: 'A',
    };
    const repo: any = {
      findOne: jest.fn().mockResolvedValue(client),
      save: jest.fn((x) => x),
    };
    await new ClientsService(repo).updateClient('owner', 1, {
      name: 'B',
      userId: 'other',
      businessNumber: 'other',
    } as any);
    expect(client).toMatchObject({
      userId: 'owner',
      businessNumber: 'legacy',
      name: 'B',
    });
  });
});
