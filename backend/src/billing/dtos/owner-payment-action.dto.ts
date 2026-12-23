import { IsIn, IsInt, Min } from 'class-validator';
export class OwnerPaymentActionDto {
  @IsIn(['CHECK', 'COMPLETE', 'CANCEL'])
  action: 'CHECK' | 'COMPLETE' | 'CANCEL';

  @IsInt() @Min(0)
  expectedStateVersion: number;
}
