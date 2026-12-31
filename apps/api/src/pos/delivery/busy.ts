/** Mutfak yoğunken kasadan açılan geçici durum; süresi dolunca kendiliğinden biter (docs/sozlesme/yogun-durumu.md). */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { audit, type AuditActor } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { PREP_MINUTES } from './delivery.dto';
import { type BranchScope, saveSettings, type Settings, settings } from './settings';

export const BUSY_DURATIONS = [30, 60, 120];
export const BUSY_EXTRAS = [10, 15, 20, 30];
/** `extra`: hazırlama süresine eklenen dakika. `stop`: müşteri kendi sipariş veremez (QR menü, uygulama, kiosk). */
export type Busy = { /** Ne zaman açıldı; eski kayıtta yoktur. */ since?: string; until: string; extra: number; stop: boolean };
export class BusyDto {
  /** Kaç dakika sürecek; 0 bitirir. */
  @IsIn([0, ...BUSY_DURATIONS]) minutes!: number;
  @IsOptional() @IsIn([0, ...BUSY_EXTRAS]) extra?: number;
  @IsOptional() @IsBoolean() stop?: boolean;
}

export function busyNow(cfg: Settings, now = new Date()): Busy | null {
  const b = cfg.busy;
  return b && +new Date(b.until) > +now ? b : null;
}
/** O anda mutfağa giden ürünün süresine eklenen dakika. Yoğunluk sonradan başlasa ya da bitse de misafire verilen süre değişmez. */
export function busyAt(cfg: Pick<Settings, 'busy'>, at: Date): number {
  const b = cfg.busy;
  return b && +at < +new Date(b.until) && (!b.since || +at >= +new Date(b.since)) ? b.extra : 0;
}
/** Kişinin seçmediği hazırlama süresine yoğunluk payını ekler. Platform ve kurye yalnız tanıdığı süreyi alır: bir üst süreye çıkar, en uzununu aşmaz. */
export function busyMinutes(busy: Busy | null, base: number, limit: 'PLATFORM' | 'MAXIJETT' | null): number {
  const minutes = base + (busy?.extra ?? 0);
  if (minutes === base || !limit) return minutes;
  return limit === 'MAXIJETT' ? Math.min(60, minutes) : PREP_MINUTES.find((m) => m >= minutes) ?? Math.max(...PREP_MINUTES);
}
export function checkNotStopped(busy: Busy | null) {
  if (busy?.stop) throw new ForbiddenException('Mutfak şu an çok yoğun, yeni sipariş alınmıyor. Kısa süre sonra yeniden deneyin.');
}
export async function setBusy(tx: Tx, s: BranchScope, actor: AuditActor, dto: BusyDto, now = new Date()) {
  const extra = dto.extra ?? 0, stop = dto.stop ?? false;
  if (dto.minutes && !extra && !stop) throw new BadRequestException('Eklenecek süreyi seçin ya da müşteri siparişini durdurun.');
  const cfg = await settings(tx, s, true);
  const live = busyNow(cfg, now);
  if (!dto.minutes && !live) return;
  if (dto.minutes) cfg.busy = { since: live?.since ?? now.toISOString(), until: new Date(+now + dto.minutes * 60_000).toISOString(), extra, stop };
  // Silinmez: yoğunken verilen siparişlerin süresi bu kayda bakar.
  else cfg.busy = { ...live!, until: now.toISOString() };
  await saveSettings(tx, s, cfg);
  await audit(tx, actor, { action: 'pos.busy_changed', entityType: 'Branch', entityId: s.branchId, meta: dto.minutes ? { minutes: dto.minutes, extra, stop } : { minutes: 0 } });
}
