import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsUUID, Min, ValidateIf, ValidateNested } from 'class-validator';
import { MenuContentDto } from '../delivery/delivery.dto';

export class SaveDraftDto {
  /** Ekranın okuduğu taslağın sürümü; açık taslak yokken null. */
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) revision!: number | null;
  @IsObject() @ValidateNested() @Type(() => MenuContentDto) content!: MenuContentDto;
}
export class PublishDraftDto {
  @IsInt() @Min(1) revision!: number;
  /** Taslak açıldıktan sonra yayındaki menü değiştiyse yine de üzerine yazar. */
  @IsOptional() @IsBoolean() force?: boolean;
}
export class UndoPublishDto {
  /** Geri alınacak yayın: listedeki en son yayın. */
  @IsUUID() id!: string;
  @IsOptional() @IsBoolean() force?: boolean;
}
export class DraftPreviewDto {
  @IsOptional() @IsIn(['QR', 'APP']) channel?: 'QR' | 'APP';
  @IsOptional() @IsUUID() view?: string;
}
