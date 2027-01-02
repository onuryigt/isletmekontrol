/**
 * Pazaryeri komisyon oranı (isletme-48). Oran şube ve kanal başına başlangıç
 * günüyle saklanır; sipariş, geldiği günün oranını taşır. Oran girilmemişse
 * siparişin oranı `orderRate` ile `null` okunur: raporlar "girilmedi" der,
 * yüzde 0 saymaz.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsInt, IsOptional, Matches, Max, Min, ValidateIf } from 'class-validator';
import { randomUUID } from 'node:crypto';

import { zonedInstant } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { dayIn } from '../../workforce/dates';
import { PLATFORMS } from './delivery.dto';
import type { Connection, Scope } from './drivers';

/** Komisyon alan kanallar. Kendi uygulaması ve telefon siparişinde oran gerçekten 0'dır. */
export const COMMISSION_PLATFORMS = PLATFORMS.filter((p) => p !== 'MOBILE');
/**
 * İşletmenin kendi satış kanalı (kendi sipariş türü, ör. Wolt) aynı tabloda `TYPE:<ad>` ile durur.
 * Oran siparişe yazılmaz; rapor satışın iş günündeki oranı okur.
 */
export const OWN_CHANNEL = 'TYPE:';
/** Eski tek oranlı ayar, geçmişin başlangıç satırı olur. */
const BASE_DAY = '2000-01-01';

/** Siparişin oranı; pazaryerinde işaretsiz 0 "girilmedi" demektir (null). */
export const orderRate = (d: { channel: string; commissionBp: number; commissionZero: boolean }) =>
  d.commissionBp || (d.commissionZero || !COMMISSION_PLATFORMS.includes(d.channel) ? 0 : null);
/** Aynı kural ham sorguda (`d`: pos_deliveries). */
export const ORDER_RATE = Prisma.sql`CASE WHEN d.commission_bp = 0 AND NOT d.commission_zero AND d.channel IN (${Prisma.join(COMMISSION_PLATFORMS)}) THEN NULL ELSE d.commission_bp END`;
const rateData = (rate: number | null) => ({ commissionBp: rate ?? 0, commissionZero: rate === 0 });
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class CommissionDto {
  /** Hazır kanal ya da `TYPE:<kendi sipariş türü>`. */
  @Matches(new RegExp(`^(${COMMISSION_PLATFORMS.join('|')}|${OWN_CHANNEL}[^\\n]{1,30})$`), { message: 'Satış kanalı geçersiz.' }) platform!: string;
  /** Oranın geçerli olduğu ilk gün (şube günü); verilmezse bugün. */
  @IsOptional() @Matches(DAY, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) from?: string;
  /** On binde oran (100 = %1); 0 gerçekten komisyonsuz, null: girilmedi. Alan zorunludur: unutulursa kayıtlı oran silinmez. */
  @ValidateIf((_dto, value) => value !== null) @IsInt() @Min(0) @Max(10000) rateBp!: number | null;
}

type Where = Scope & { timezone: string };
const day = (d: Date) => d.toISOString().slice(0, 10);
const asDate = (d: string) => new Date(`${d}T00:00:00.000Z`);
const startOf = (d: string, timezone: string) => zonedInstant(d, 0, timezone);
const legacy = (c?: Pick<Connection, 'commissionBp'> | null) => (c?.commissionBp ? c.commissionBp : null);

const historyOf = (tx: Tx, s: Scope, platform: string) =>
  tx.posChannelCommission.findMany({ where: { accountId: s.accountId, branchId: s.branchId, platform }, orderBy: { validFrom: 'desc' } });
const rateOn = (rows: { validFrom: Date; rateBp: number | null }[], on: string) => rows.find((r) => day(r.validFrom) <= on)?.rateBp ?? null;

/** Yeni siparişin oran alanları. */
export const orderCommission = async (...args: Parameters<typeof commissionOf>) => rateData(await commissionOf(...args));

/** Siparişin geldiği gündeki oran; girilmediyse null. */
export async function commissionOf(tx: Tx, s: Where, platform: string | null, connection: Connection | null | undefined, at: Date): Promise<number | null> {
  if (!platform || !COMMISSION_PLATFORMS.includes(platform)) return connection?.commissionBp ?? 0;
  const rows = await historyOf(tx, s, platform);
  return rows.length ? rateOn(rows, dayIn(at, s.timezone)) : legacy(connection);
}

/** Kanalın verilen günde (yoksa bugün) geçerli oranı; işlem kaydındaki eski değer. */
export async function commissionOn(tx: Tx, s: Where, connection: Connection | undefined, dto: Pick<CommissionDto, 'platform' | 'from'>, now = new Date()): Promise<number | null> {
  const rows = await historyOf(tx, s, dto.platform);
  return rows.length ? rateOn(rows, dto.from ?? dayIn(now, s.timezone)) : legacy(connection);
}

/**
 * Oranı verilen günden başlatır. Yazılmış oranlı siparişler değişmez; yalnız o
 * aralıkta oranı girilmemiş siparişler tamamlanır. Dönen: tamamlanan sipariş sayısı.
 */
export async function setCommission(tx: Tx, s: Where, connection: Connection | undefined, by: string, dto: CommissionDto, now = new Date()) {
  const today = dayIn(now, s.timezone);
  const from = dto.from ?? today;
  if (Number.isNaN(asDate(from).getTime()) || day(asDate(from)) !== from || from <= BASE_DAY || from > day(new Date(asDate(today).getTime() + 366 * 86_400_000))) {
    throw new BadRequestException('Başlangıç tarihini kontrol edin; en çok bir yıl sonrası girilebilir.');
  }
  const { accountId, branchId } = s;
  const { platform } = dto;
  const { rateBp } = dto;
  const base = legacy(connection);
  if (base !== null && !(await tx.posChannelCommission.count({ where: { branchId, platform } }))) {
    await tx.posChannelCommission.create({ data: { accountId, branchId, platform, validFrom: asDate(BASE_DAY), rateBp: base, createdByName: 'Önceki ayar' } });
  }
  const key = { branchId, platform, validFrom: asDate(from) };
  await tx.posChannelCommission.upsert({ where: { branchId_platform_validFrom: key }, create: { id: randomUUID(), accountId, ...key, rateBp, createdByName: by }, update: { rateBp, createdByName: by } });
  if (rateBp === null) return 0;
  const next = await tx.posChannelCommission.findFirst({ where: { branchId, platform, validFrom: { gt: asDate(from) } }, orderBy: { validFrom: 'asc' } });
  const { count } = await tx.posDelivery.updateMany({
    where: { branchId, channel: platform, commissionBp: 0, commissionZero: false, createdAt: { gte: startOf(from, s.timezone), ...(next ? { lt: startOf(day(next.validFrom), s.timezone) } : {}) } },
    data: rateData(rateBp),
  });
  return count;
}

/** Panel: kanalların bugünkü oranı ve oran geçmişi. */
export async function commissionView(tx: Tx, s: Where, connections: Record<string, Connection>, now = new Date()) {
  const rows = await tx.posChannelCommission.findMany({ where: { branchId: s.branchId }, orderBy: { validFrom: 'desc' } });
  const today = dayIn(now, s.timezone);
  return new Map(COMMISSION_PLATFORMS.map((platform) => {
    const list = rows.filter((r) => r.platform === platform);
    return [platform, {
      rateBp: list.length ? rateOn(list, today) : legacy(connections[platform]),
      // Başlangıcı bilinmeyen eski ayarın tarihi boş döner.
      history: list.map((r) => ({ from: day(r.validFrom) === BASE_DAY ? null : day(r.validFrom), rateBp: r.rateBp, byName: r.createdByName })),
    }] as const;
  }));
}

/** Panel: işletmenin kendi kanalları. Ayarlardan kalkmış tür, bir şubede oranı girildiyse bütün şubelerde listede kalır: rapor onu her şubede ayırır. */
export async function ownChannelView(tx: Tx, s: Where & { businessId: string }, types: readonly string[], now = new Date()) {
  const all = await tx.posChannelCommission.findMany({ where: { branch: { businessId: s.businessId }, platform: { startsWith: OWN_CHANNEL } }, orderBy: [{ validFrom: 'desc' }, { platform: 'asc' }] });
  const rows = all.filter((r) => r.branchId === s.branchId);
  const today = dayIn(now, s.timezone);
  return [...new Set([...types, ...all.map((r) => r.platform.slice(OWN_CHANNEL.length))])].map((name) => {
    const list = rows.filter((r) => r.platform === OWN_CHANNEL + name);
    return { name, commission: { rateBp: rateOn(list, today), history: list.map((r) => ({ from: day(r.validFrom), rateBp: r.rateBp, byName: r.createdByName })) } };
  });
}
