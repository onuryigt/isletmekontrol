import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';

import { SAMPLE_SECTORS, type SampleSector } from './menu-samples';

export class MenuSamplesQueryDto {
  @IsUUID() businessId!: string;
}

export class MenuSampleItemDto {
  @IsString() @MaxLength(40) key!: string;
  /** Kuruş; verilmezse 0 yazılır ve ürün fiyatı girilene kadar taslak bekler. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) price?: number | null;
}

export class MenuSampleImportDto {
  @IsUUID() businessId!: string;
  @IsIn(SAMPLE_SECTORS) sector!: SampleSector;
  @IsBoolean() dryRun!: boolean;
  /** Onayın kimliği: yanıtı kaybolan istek aynı kimlikle yinelenince ilk eklemenin sonucu döner. */
  @IsOptional() @IsUUID() clientRequestId?: string;
  /** Seçilen ürünler; verilmezse örneğin tamamı. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ArrayUnique((i: MenuSampleItemDto) => i?.key) @ValidateNested({ each: true }) @Type(() => MenuSampleItemDto) items?: MenuSampleItemDto[];
}
