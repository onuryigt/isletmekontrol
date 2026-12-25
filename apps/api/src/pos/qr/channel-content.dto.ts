import { Type } from 'class-transformer';
import { IsObject, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

/** Ürünün bir menüde görünen adı ve görseli. Boş alan ürünün kendisininkidir. */
export class ChannelContentDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string | null;
  /** Kanaldaki adın çevirileri: { "en": "..." }. Yalnız `name` ile birlikte geçer. */
  @IsOptional() @IsObject() names?: Record<string, string> | null;
  /** `POST /pos/delivery/:branchId/image` ile yüklenen görselin adresi. */
  @IsOptional() @Matches(/^(\/pos\/images\/[\w./-]+)?$/) @MaxLength(200) imageUrl?: string | null;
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
