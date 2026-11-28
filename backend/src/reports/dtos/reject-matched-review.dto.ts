import { IsInt, IsNotEmpty, IsString, Min } from 'class-validator';
import { RejectReviewDocumentDto } from './reject-review-document.dto';

export class RejectMatchedReviewDto extends RejectReviewDocumentDto {
  @IsString()
  @IsNotEmpty()
  businessNumber: string;

  @IsInt()
  @Min(1)
  documentId: number;

  @IsInt()
  @Min(1)
  transactionId: number;
}
