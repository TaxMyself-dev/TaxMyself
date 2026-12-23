import { IsBoolean, IsOptional, IsIn, IsInt, Min } from 'class-validator';
export class OwnerPaymentActionDto {
  @IsIn(['CHECK', 'COMPLETE', 'CANCEL'])
  action: 'CHECK' | 'COMPLETE' | 'CANCEL';

  @IsOptional() @IsBoolean()
  confirmNotFoundCancellation?: boolean;

  @IsInt() @Min(0)
  expectedStateVersion: number;
}
