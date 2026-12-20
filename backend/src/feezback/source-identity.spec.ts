import { FeezbackService } from './feezback.service';
import { sourceIdentities } from './source-identity';

const bank = {resourceId:'bank', consentId:'one', aspspCode:'12', iban:'IL00001234567'};
const card = {resourceId:'card', consentId:'one', aspspCode:'12', maskedPan:'512345******0123',
  product:'מסטרקארד פלטינה', details:'{"cardType":"CREDIT","expirationDate":"private"}'};
const rows = [bank, card].map((item,i) => ({sourceRecordId:i+1, type:item.resourceId,
  resourceId:item.resourceId, consentId:'one', connectionRole:'primary'})) as any[];

describe('source identification', () => {
  it('distinguishes two accounts at one bank, masks identifiers and omits provider data', () => {
    const second = {...bank, resourceId:'second', consentId:'two', iban:'IL00008765432'};
    const result = sourceIdentities([...rows, {...rows[0], sourceRecordId:3,resourceId:'second'}],
      [second,bank],[card]);
    expect(result[1]).toEqual({id:2, code:'12', product:card.product, kind:'CREDIT',
      last4:'0123', accountId:1, accountLast4:'4567', deleted:false});
    expect(result[2].last4).toBe('5432');
    expect(JSON.stringify(result)).not.toMatch(/private|IL000|512345|consentId|resourceId/);
  });
  it('never guesses a parent when two accounts share authorization, or a provider differs', () => {
    for (const accounts of [[bank,{...bank,resourceId:'another'}],[{...bank,aspspCode:'11'}]]) {
      expect(sourceIdentities(rows, accounts, [card])[1].accountId).toBeUndefined();
    }
  });
  it('retains the saved bank and card codes without a provider response', () => {
    const savedRows = rows.map((row, index) => ({ ...row, source: { aspspCode: index ? '12002' : '12' } }));
    expect(sourceIdentities(savedRows, [], [])).toEqual([
      { id: 1, code: '12', deleted: false },
      { id: 2, code: '12002', deleted: false },
    ]);
  });
  it('marks deleted cards separately from active debit cards', () => {
    const debit = {...card,details:'{"cardType":"DEBIT"}',product:'Sensitive 1111222233334444'};
    expect(sourceIdentities(rows, [], [debit])[0]).toMatchObject({kind:'DEBIT',deleted:false,product:undefined});
    expect(sourceIdentities(rows, [], [{...debit,status:'deleted'}])[0].deleted).toBe(true);
  });
  it('keeps card labels when accounts fail and scopes identical resource ids by role', async () => {
    const getUserCards = jest.fn(async (sub:string) => ({cards:[{...card,aspspCode:sub.endsWith('_spouse')?'10033':'12002'}]}));
    const instance = Object.assign(Object.create(FeezbackService.prototype), {
      userRepository:{findOne: async () => ({email:'owner@example.test'})},
      userSyncStateService:{getSourceResults: async () => [...rows,{...rows[1],sourceRecordId:4,connectionRole:'spouse'}]},
      feezbackApiService:{getUserAccounts:jest.fn().mockRejectedValue(new Error('401')),getUserCards},
    });
    const result = await instance.getSourceIdentities('owner');
    expect(result.map(x=>[x.id,x.code])).toEqual([[2,'12002'],[4,'10033']]);
    expect(getUserCards).toHaveBeenCalledWith('owner_sub',{preventUpdate:true,withInvalid:false});
  });
});
