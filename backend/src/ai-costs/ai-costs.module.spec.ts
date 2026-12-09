// Keep the authentication guards real; isolate only unrelated account infrastructure.
jest.mock('../users/users.service', () => ({
  UsersService: class UsersService {},
}));
jest.mock('../users/users.module', () => {
  const { Module } = require('@nestjs/common');
  const { UsersService } = require('../users/users.service');
  class UsersModule {}
  Module({
    providers: [
      {
        provide: UsersService,
        useValue: { isAdmin: jest.fn().mockResolvedValue(false) },
      },
    ],
    exports: [UsersService],
  })(UsersModule);
  return { UsersModule };
});
import { Global, Module, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import { AiCostsModule } from './ai-costs.module';
import { UsersService } from '../users/users.service';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AdminGuard } from '../guards/admin.guard';

const db = {
  entityMetadatas: [],
  options: { type: 'mysql' },
  getRepository: jest.fn(() => ({})),
  query: jest.fn(),
};
@Global()
@Module({
  providers: [{ provide: DataSource, useValue: db }],
  exports: [DataSource],
})
class OfflineDatabaseModule {}
describe('AI cost module dependency wiring with real guards', () => {
  let module: TestingModule;
  afterEach(async () => {
    await module?.close();
    jest.clearAllMocks();
  });
  it('resolves real guards and rejects anonymous HTTP requests without touching a database', async () => {
    module = await Test.createTestingModule({
      imports: [OfflineDatabaseModule, AiCostsModule],
    }).compile();
    expect(module.get(FirebaseAuthGuard)).toBeInstanceOf(FirebaseAuthGuard);
    const app = module.createNestApplication();
    await app.init();
    try {
      await request(app.getHttpServer()).get('/admin/ai-costs').expect(401);
      expect(db.query).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it('retains the real-actor admin boundary', async () => {
    module = await Test.createTestingModule({
      imports: [OfflineDatabaseModule, AiCostsModule],
    }).compile();
    const guard = module.get(AdminGuard);
    const users = module.get(UsersService) as unknown as { isAdmin: jest.Mock };
    const context: any = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { actorFirebaseId: 'actor', firebaseId: 'client' },
        }),
      }),
    };
    users.isAdmin.mockResolvedValueOnce(false);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(users.isAdmin).toHaveBeenCalledWith('actor');
    users.isAdmin.mockResolvedValueOnce(true);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
