import 'reflect-metadata';
import { validateSync } from 'class-validator';
import { UsersService } from './users.service';
import { ISRAELI_ID_ERROR, isValidIsraeliId } from '../shared/israeli-id';
import { UpdateBillingPayerProfileDto } from '../billing/dtos/billing-payer-profile.dto';
import { CreateClientByAccountantDto } from '../delegation/dtos/create-client-by-accountant.dto';

describe('Israeli identity numbers', () => {
  it.each(['012345674', '123456782', '000000018'])('accepts %s', id => {
    expect(isValidIsraeliId(id)).toBe(true);
  });

  it.each(['12345674', '012345675', '0123456740', ' 012345674', '01234567a', '000000000', 123456782, null, ''])(
    'rejects %p without normalization', id => expect(isValidIsraeliId(id)).toBe(false),
  );

  it('checks both merged signup fields before writing', async () => {
    for (const dto of [
      { personal: {} },
      { personal: { id: '12345674' } },
      { personal: { id: '012345674' }, spouse: { spouseId: '012345675' } },
    ]) {
      await expect(UsersService.prototype.signup.call({}, dto)).rejects.toThrow(ISRAELI_ID_ERROR);
    }
  });

  it('does not let spouse input override the owner identity number', async () => {
    const context = { dataSource: { transaction: jest.fn().mockRejectedValue(new Error('transaction reached')) } };
    await expect(UsersService.prototype.signup.call(context, {
      personal: { id: '012345674' }, spouse: { id: '012345675' },
    })).rejects.toThrow('transaction reached');
  });

  it('allows companies without personal ID and optional blank spouse ID', async () => {
    const context = { dataSource: { transaction: jest.fn().mockRejectedValue(new Error('transaction reached')) } };
    for (const personal of [{ isCompany: true }, { id: '012345674' }]) {
      await expect(UsersService.prototype.signup.call(context, { personal, spouse: { spouseId: '' } }))
        .rejects.toThrow('transaction reached');
    }
  });

  it('rejects invalid profile updates before accessing the repository', async () => {
    for (const patch of [{ id: '12345674' }, { spouseId: '012345675' }]) {
      await expect(UsersService.prototype.updateUser.call({}, 'uid', patch)).rejects.toThrow(ISRAELI_ID_ERROR);
    }
  });

  it('checks client and payer IDs independently of business numbers', () => {
    for (const [dto, key, required] of [
      [new CreateClientByAccountantDto(), 'id', false],
      [new UpdateBillingPayerProfileDto(), 'identityNumber', true],
    ] as const) {
      const invalid = () => validateSync(dto).some(error => error.property === key);
      expect(invalid()).toBe(required);
      Object.assign(dto, { [key]: '012345675' });
      expect(invalid()).toBe(true);
      Object.assign(dto, { [key]: '012345674' });
      expect(invalid()).toBe(false);
    }
  });
});
