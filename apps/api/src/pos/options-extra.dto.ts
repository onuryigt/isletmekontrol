/** POS-2 geriye dönük (d1c): seçim grubu detayındaki malzeme (reçete) girdileri. */
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNumber, IsUUID, Max, Min, ValidateNested } from 'class-validator';

import { WastePercent } from '../stock/stock2.dto';

export class OptionRecipeLineDto {
  @IsUUID() productId!: string;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(100_000) quantity!: number;
  @IsUUID() unitId!: string;
  @WastePercent() wastePercent?: number;
}

export class OptionRecipeDto {
  /** Seçeneğin bütün malzemeleri (boş liste malzemeleri kaldırır). */
  @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => OptionRecipeLineDto) lines!: OptionRecipeLineDto[];
}
