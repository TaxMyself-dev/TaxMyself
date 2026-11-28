import {
    IsString,
    IsNumber,
    IsBoolean,
    IsEnum,
    IsOptional,
    IsDateString,
    Min,
    Max
} from 'class-validator'
import { ExpenseReportScope } from 'src/enum';

export class UpdateExpenseDto {

    @IsString()
    token: string;

    @IsOptional()
    @IsString()
    supplier: string;

    @IsOptional()
    @IsNumber()
    supplierId: number;
    
    /** D1/Phase 4.1: direct sub_category pointer — wins over the name pair. */
    @IsOptional()
    @IsNumber()
    subCategoryId?: number;

    @IsOptional()
    @IsString()
    category: string;

    @IsOptional()
    @IsString()
    subCategory: string;

    @IsOptional()
    @IsNumber()
    sum: number;

    // Amounts supplied in originalCurrency (ILS when absent), normalized on save.
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    documentVatAmount?: number | null;

    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    vatTaxableBase?: number | null;

    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    vatExemptAmount?: number | null;

    /** `ILS` explicitly clears any previous original-currency metadata. */
    @IsOptional()
    @IsString()
    originalCurrency?: string;

    @IsOptional()
    @IsNumber()
    originalSum?: number;
    
    @IsOptional()
    @IsNumber()
    taxPercent: number;
    
    @IsOptional()
    @IsNumber()
    vatPercent: number;
    
    @IsOptional()
    @IsString()
    date: string

    @IsOptional()
    @IsDateString()
    activationDate?: string;

    @IsOptional()
    @IsNumber()
    @Min(0)
    @Max(100)
    reductionPercent?: number;
    
    @IsOptional()
    @IsString()
    note: string;
    
    @IsOptional()
    @IsString()
    file: string;
    
    @IsOptional()
    @IsBoolean()
    isEquipment: boolean;

    /** Per-expense report scope (edited from the bookkeeping Edit dialog). */
    @IsOptional()
    @IsEnum(ExpenseReportScope)
    reportScope?: ExpenseReportScope;

    /** Optional per-expense P&L-category override (rare). null clears it. */
    @IsOptional()
    @IsString()
    pnlCategory?: string | null;

    @IsNumber()
    taxSumRec: number;

    @IsNumber()
    vatSumRec: number;
    
}
