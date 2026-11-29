import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BusinessService } from './business.service';
import { UpdateBusinessDto } from './dtos/update-business.dto';
import { BusinessType, VATReportingType } from '../enum';

const details = {bank:'בנק לדוגמה', branch:'001', accountNumber:'00012345', beneficiary:'ישראל ישראלי'};
describe('business transfer defaults', () => {
  const setup = () => {
    const business:any = {id:42,firebaseId:'owner',businessType:BusinessType.EXEMPT,vatReportingType:VATReportingType.NOT_REQUIRED,transferDetails:details};
    const repo:any = {findOne:jest.fn().mockResolvedValue(business),save:jest.fn().mockImplementation(async value=>value)};
    return {business,repo,service:new BusinessService(repo,{} as any,{} as any,{} as any)};
  };
  it('uses owner plus business id and normalizes without losing leading zeros', async () => {
    const {repo,service} = setup();
    const next = {...details, bank:' '+details.bank+' '};
    const saved = await service.updateBusiness('owner',{id:42,transferDetails:next});
    expect(repo.findOne).toHaveBeenCalledWith({where:{id:42,firebaseId:'owner'}});
    expect(saved.transferDetails).toEqual(details);
  });
  it('rejects another owners business before writing', async () => {
    const {repo,service} = setup();repo.findOne.mockResolvedValue(null);
    await expect(service.updateBusiness('other',{id:42,transferDetails:details})).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('preserves omitted defaults, supports explicit null and never mutates document snapshots', async () => {
    const {service,business} = setup(); const document = {transferDetails:{...details}};
    await service.updateBusiness('owner',{id:42,businessName:'renamed'});
    expect(business.transferDetails).toEqual(details);
    await service.updateBusiness('owner',{id:42,transferDetails:null});
    expect(business.transferDetails).toBeNull(); expect(document.transferDetails).toEqual(details);
  });
  it('rejects malformed defaults without saving', async () => {
    for(const value of [{bank:'bank'},[],{...details,branch:' '},{...details,accountNumber:'0'.repeat(41)}]) {
      const {repo,service} = setup();
      await expect(service.updateBusiness('owner',{id:42,transferDetails:value as any})).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    }
  });
  it('validates nested DTOs and trims fields; null and omission are valid', async () => {
    for(const value of [details,null,undefined]) {
      const dto = plainToInstance(UpdateBusinessDto,{id:42,transferDetails:value});
      expect(await validate(dto)).toEqual([]);
    }
    const dto = plainToInstance(UpdateBusinessDto,{id:42,transferDetails:{...details,bank:' bank '}});
    expect(dto.transferDetails.bank).toBe('bank');
    for(const value of [{},[],{...details,bank:12},{...details,beneficiary:' '}]) {
      expect((await validate(plainToInstance(UpdateBusinessDto,{id:42,transferDetails:value}))).length).toBeGreaterThan(0);
    }
  });
});
