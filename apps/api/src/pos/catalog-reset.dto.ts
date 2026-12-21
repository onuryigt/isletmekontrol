import { IsString, IsUUID, Length } from 'class-validator';

/** Katalog temizleme onayı tam olarak bu metindir. */
export const CATALOG_RESET_CONFIRM = 'TEMİZLE';

export class CatalogResetQueryDto {
  @IsUUID() businessId!: string;
}

export class CatalogResetDto {
  @IsUUID() businessId!: string;
  /** Kullanıcının yazdığı onay metni ("TEMİZLE"); sunucu ayrıca karşılaştırır. */
  @IsString() @Length(1, 40) confirm!: string;
}
