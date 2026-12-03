import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, ValidateNested, IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

class CustomPlanPriceDto {
  @IsInt() @Min(1)
  planId: number;

  @IsInt() @Min(0) @Max(100000000)
  amountIncludingVatAgorot: number;
}

export class UpdateSubscriptionPricingDto {
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => CustomPlanPriceDto)
  customPlanPrices?: CustomPlanPriceDto[] | null;

  @IsIn(['LIVE', 'FROZEN'])
  pricePolicy: 'LIVE' | 'FROZEN';

  @IsOptional() @IsInt() @Min(0) @Max(100000000)
  customMonthlyPriceAgorot?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(100000000)
  customMonthlyPriceIncludingVatAgorot?: number | null;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  customPriceStartDate: string | null;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  customPriceEndDate: string | null;
}
