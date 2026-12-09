import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { DocumentType } from '../../enum';
import { DocumentDraftPayload } from '../document-draft.entity';

/** Partial fields are intentional: draft validation must never require an issuable document. */
export class SaveDocumentDraftDto {
  @IsString() @IsNotEmpty() @MaxLength(50)
  businessNumber: string;
  @IsEnum(DocumentType)
  docType: DocumentType;
  @IsObject()
  payload: DocumentDraftPayload;
  @IsOptional() @IsObject()
  editorState?: Record<string, any>;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  version?: number;
}
