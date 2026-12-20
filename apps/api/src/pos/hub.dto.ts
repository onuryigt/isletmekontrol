/** Yerel merkez istek gövdeleri (docs/pos-cevrimdisi.md §23.9). Aktarım ucunun gövdesi `ReplayDto`'dur. */
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsOptional, IsUUID, ValidateIf } from 'class-validator';

/** Bir istekte sorulabilecek en çok adisyon (aktarım ucunun işlem sınırıyla aynı). */
export const HUB_TICKETS_MAX = 100;

/** `POST /pos/hub/tickets`: sürümü sorulan adisyonlar. */
export class HubTicketsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(HUB_TICKETS_MAX)
  @IsUUID(undefined, { each: true, message: 'ids adisyon kimlikleri olmalı.' })
  ids!: string[];
}

/** `PUT /pos/branches/:id/hub`: ana kasa seçimi; `null` kapatır, aynı terminal sırrı yeniler. */
export class SetBranchHubDto {
  @ValidateIf((_, v) => v !== null)
  @IsUUID(undefined, { message: 'terminalId terminal kimliği ya da null olmalı.' })
  terminalId!: string | null;
  /** Eski ana kasanın kuyruğunda bildirilmiş bekleyen işlem varken yine de değiştir (cihaz bozuldu ve benzeri). */
  @IsOptional() @IsBoolean() force?: boolean;
}
