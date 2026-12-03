import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, ValidateNested, IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

class CustomPlanPriceDto {
  @IsInt() @Min(1)
  planId: number;

  @IsInt() @Min(0) @Max(100000000)
  amountAgorot: number;

  @IsIn(['INCLUSIVE', 'EXCLUSIVE'])
  vatBasis: 'INCLUSIVE' | 'EXCLUSIVE';

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate: string | null;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate: string | null;
}

export class UpdateSubscriptionPricingDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => CustomPlanPriceDto)
  customPlanPrices: CustomPlanPriceDto[];

  @IsIn(['LIVE', 'FROZEN'])
  pricePolicy: 'LIVE' | 'FROZEN';
}
