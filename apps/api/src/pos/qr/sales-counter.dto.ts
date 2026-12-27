import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import type { MenuChannel } from './visibility';

export const COUNTER_SURFACES = ['QR', 'KIOSK', 'APP'] as const satisfies readonly MenuChannel[];

/** Yalnız gönderilen alan değişir; null alanı kaldırır (varsayılana döner). */
export class SalesCounterDto {
  /** Sayacın göründüğü menüler; boşsa sayaç kapalıdır. */
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(COUNTER_SURFACES, { each: true }) surfaces?: (typeof COUNTER_SURFACES)[number][] | null;
  /** Yalnız bu kategoriler (alt kategorileriyle); boşsa bütün ürünler. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ArrayUnique() @IsUUID('all', { each: true }) categoryIds?: string[] | null;
  /** Bundan az satılan ürünün sayısı gösterilmez. */
  @IsOptional() @IsInt() @Min(1) @Max(10_000) minimum?: number | null;
}
/** Şubenin teslimat ayarında duran kayıt: yalnız doldurulmuş alanlar. */
export type SalesCounter = { [K in keyof SalesCounterDto]?: NonNullable<SalesCounterDto[K]> };
