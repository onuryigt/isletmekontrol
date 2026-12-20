/** Yerel merkez istek gövdeleri (docs/pos-cevrimdisi.md §23.9). Aktarım ucunun gövdesi `ReplayDto`'dur. */
import { IsBoolean, IsOptional, IsUUID, ValidateIf } from 'class-validator';

/** `PUT /pos/branches/:id/hub`: ana kasa seçimi; `null` kapatır, aynı terminal sırrı yeniler. */
export class SetBranchHubDto {
  @ValidateIf((_, v) => v !== null)
  @IsUUID(undefined, { message: 'terminalId terminal kimliği ya da null olmalı.' })
  terminalId!: string | null;
  /** Eski ana kasanın kuyruğunda bildirilmiş bekleyen işlem varken yine de değiştir (cihaz bozuldu ve benzeri). */
  @IsOptional() @IsBoolean() force?: boolean;
}
