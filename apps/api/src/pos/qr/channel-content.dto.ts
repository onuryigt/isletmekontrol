import { Type } from 'class-transformer';
import { IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

/** Ürünün bir menüde görünen adı, görseli ve sırası. Boş alan ürünün kendisininkidir. */
export class ChannelContentDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string | null;
  /** Kanaldaki adın çevirileri: { "en": "..." }. Yalnız `name` ile birlikte geçer. */
  @IsOptional() @IsObject() names?: Record<string, string> | null;
  /** `POST /pos/delivery/:branchId/image` ile yüklenen görselin adresi. */
  @IsOptional() @Matches(/^(\/pos\/images\/[\w./-]+)?$/) @MaxLength(200) imageUrl?: string | null;
  /** Ürünün bu menüdeki sırası; boşsa bütün menülerin ortak sırası geçer. */
  @IsOptional() @IsInt() @Min(0) @Max(10000) rank?: number | null;
}
const Content = () => (target: object, key: string) => {
  IsOptional()(target, key); IsObject()(target, key); ValidateNested()(target, key); Type(() => ChannelContentDto)(target, key);
};
/** QR: masadaki menü. APP: üye uygulaması. KIOSK: kiosk. */
export class ItemChannelsDto {
  @Content() QR?: ChannelContentDto | null;
  @Content() APP?: ChannelContentDto | null;
  @Content() KIOSK?: ChannelContentDto | null;
}
