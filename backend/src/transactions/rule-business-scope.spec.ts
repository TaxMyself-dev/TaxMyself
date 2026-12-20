import { BadRequestException, ConflictException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Bill } from './bill.entity';
import { ClassifiedTransactions } from './classified-transactions.entity';
import { UpdateClassificationRuleDto } from './dtos/update-classification-rule.dto';
import { TransactionProcessingService } from './transaction-processing.service';
import { TransactionsController } from './transactions.controller';

describe('classification rule mutations', () => {
  function setup(override: string | null = 'A', billOwner = 'owner', locked = false) {
    const rule = { id: 7, userId: 'owner', billId: 2, businessNumber: override, category: 'office', subCategory: 'paper' };
    const bill = { id: 2, userId: billOwner, businessNumber: 'B' };
    const manager = {
      findOne: jest.fn(async (entity, { where }) => {
        const row = entity === ClassifiedTransactions ? rule : bill;
        return where.id === row.id && where.userId === row.userId ? row : null;
      }),
      find: jest.fn().mockResolvedValue(locked ? [{ isLocked: true }] : []),
      delete: jest.fn(), save: jest.fn(async (_, row) => row), update: jest.fn(),
    };
    const expensesService = {
      effectiveTransactionClassification: jest.fn().mockResolvedValue({}),
      resolveTransactionSubCategory: jest.fn(),
    };
    const processingService = Object.assign(Object.create(TransactionProcessingService.prototype), {
      dataSource: { transaction: (run: Function) => run(manager) }, expensesService,
    });
    const controller: TransactionsController = Object.assign(Object.create(TransactionsController.prototype), { processingService });
    const request = (firebaseId: string) => ({ user: { firebaseId } } as any);
    const write = async (action: string, bn: string, uid = 'owner') => action === 'delete'
      ? controller.deleteUserRule(request(uid), '7', bn)
      : controller.updateUserRule(request(uid), '7', bn, { subCategoryId: 3 });
    return { write, manager, expensesService };
  }

  for (const action of ['delete', 'update']) {
    it(action + ' rejects invalid scope, another user and a conflicting bill', async () => {
      const { write, manager } = setup();
      for (const bn of [undefined, '', '  ', ['A', 'B']]) {
        await expect(write(action, bn as any)).rejects.toThrow(BadRequestException);
      }
      expect(manager.findOne).not.toHaveBeenCalled();
      await expect(write(action, 'A', 'other')).rejects.toThrow(NotFoundException);
      await expect(write(action, 'B')).rejects.toThrow(NotFoundException);
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.delete).not.toHaveBeenCalled();
      expect(manager.find).not.toHaveBeenCalled();
    });

    it(action + ' does not inherit a different owner’s bill', async () => {
      const { write } = setup(null, 'other');
      await expect(write(action, 'B')).rejects.toThrow(NotFoundException);
    });

    it(action + ' accepts the override or inherits only the owned bill', async () => {
      for (const override of ['A', null]) {
        const { write, manager, expensesService } = setup(override);
        const bn = override ?? 'B';
        if (!override) await expect(write(action, 'A')).rejects.toThrow(NotFoundException);
        await write(action, bn);
        expect(manager.findOne).toHaveBeenCalledWith(ClassifiedTransactions, {
          where: { id: 7, userId: 'owner' }, lock: { mode: 'pessimistic_write' },
        });
        if (!override) expect(manager.findOne).toHaveBeenCalledWith(Bill, {
          where: { id: 2, userId: 'owner' }, lock: { mode: 'pessimistic_read' },
        });
        if (action === 'delete') {
          expect(manager.delete).toHaveBeenCalledWith(ClassifiedTransactions, { userId: 'owner', id: 7 });
        } else {
          expect(expensesService.resolveTransactionSubCategory).toHaveBeenCalledWith('owner', bn, 'office', 'paper', 3);
          expect(manager.save).toHaveBeenCalledWith(ClassifiedTransactions, expect.objectContaining({ businessNumber: override }));
        }
      }
    });
  }

  it('rejects business reassignment in a PATCH body', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    await expect(pipe.transform({ businessNumber: 'B' }, {
      type: 'body', metatype: UpdateClassificationRuleDto,
    })).rejects.toThrow(BadRequestException);
  });

  it('still blocks deletion for submitted transactions', async () => {
    const { write, manager } = setup('A', 'owner', true);
    await expect(write('delete', 'A')).rejects.toThrow(ConflictException);
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });
});
