import { IsIn, IsInt, IsNotEmpty, IsString, Min } from 'class-validator';

export class RouteReviewTransactionDto {
  @IsString()
  @IsNotEmpty()
  businessNumber: string;

  @IsInt()
  @Min(1)
  transactionId: number;

  @IsIn(['deferred', 'annual'])
  disposition: 'deferred' | 'annual';
}
