import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import { BillingCatalog } from '../../entities/subscription.entity';

class FixedPlanPriceDto {
  @IsInt() @Min(0) @Max(100000000)
  amountAgorot: number;

  @IsIn(['INCLUSIVE', 'EXCLUSIVE'])
  vatBasis: 'INCLUSIVE' | 'EXCLUSIVE';
}

export class UpdateSubscriptionCatalogDto {
  @IsIn(['PUBLIC', 'REFERRAL'])
  catalog: BillingCatalog;

  @IsOptional() @IsInt() @Min(1)
  planId?: number;

  @IsOptional() @ValidateNested() @Type(() => FixedPlanPriceDto)
  fixedPrice?: FixedPlanPriceDto;
}
