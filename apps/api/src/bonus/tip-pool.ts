/**
 * Bahşiş havuzu: paylaşımın havuzu tahsil edilen net bahşişten gelir ve
 * dönemin şube günlerini ayırır. Bir günün bahşişi ikinci havuza giremez;
 * kuralı `bonus_share_tip_days` anahtarı korur (iki yönetici aynı anda da
 * kaydetse biri geçer).
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { currencyCode } from '../sales/currency';
import { TipDay, tipDays } from '../pos/tips';

const MANAGE = 'BONUS_MANAGE';
const DAY_MS = 86_400_000;
const dayStr = (d: Date) => d.toISOString().slice(0, 10);
const shown = (day: string) => day.split('-').reverse().join('.');

export interface TipScope {
  accountId: string;
  businessId: string;
  branchId: string | null;
  /** YYYY-AA-GG, iki uç da dahil. */
  from: string;
  to: string;
}

/** Başka havuzun ayırdığı günler; ardışık günler tek satırdır. */
export interface TakenDays {
  branchId: string;
  branchName: string;
  from: string;
  to: string;
  /** Kişinin yetkisi o paylaşımı kapsamıyorsa ikisi de null. */
  shareId: string | null;
  shareName: string | null;
}

export const tipConflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });

/** Kapanmış şubenin geçmiş bahşişi de işletme havuzuna girer. */
const branchIds = async (tx: Tx, s: TipScope) =>
  s.branchId ? [s.branchId] : (await tx.branch.findMany({ where: { businessId: s.businessId }, select: { id: true }, orderBy: { id: 'asc' } })).map((b) => b.id);

export interface Tips {
  total: number;
  cashPayout: number;
  branchIds: string[];
  days: TipDay[];
  /** Tutarı işletmenin para birimiyle yazar. */
  money: (kurus: number) => string;
}

export async function collectTips(tx: Tx, s: TipScope): Promise<Tips> {
  const ids = await branchIds(tx, s);
  const days = await tipDays(tx, { ...s, branchIds: ids });
  const biz = await tx.business.findUnique({ where: { id: s.businessId }, select: { currency: true } });
  const format = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: currencyCode(biz?.currency ?? 'TRY') });
  return { money: (kurus) => format.format(kurus / 100), total: days.reduce((a, d) => a + d.amount, 0), cashPayout: days.reduce((a, d) => a + d.cashPayout, 0), branchIds: ids, days };
}

/** Dönemin son iş günü bütün şubelerde bitti mi: gün geçti ya da kasası kapandı. */
export async function tipsEnded(tx: Tx, s: TipScope, ids: string[], now: Date): Promise<boolean> {
  const [r] = await tx.$queryRaw<{ ended: boolean }[]>`
    SELECT COALESCE(bool_and(${s.to}::date < pos_business_day(${s.accountId}::uuid, b, ${now}::timestamptz) OR pos_day_closed(${s.accountId}::uuid, b, ${s.to}::date)), false) AS ended
    FROM unnest(${ids}::uuid[]) b`;
  return r.ended;
}

export async function takenDays(tx: Tx, access: Access, s: TipScope, ids: string[], exceptShareId: string | null): Promise<TakenDays[]> {
  const rows = await tx.bonusShareTipDay.findMany({
    where: { branchId: { in: ids }, businessDate: { gte: new Date(s.from), lte: new Date(s.to) }, ...(exceptShareId ? { shareId: { not: exceptShareId } } : {}) },
    orderBy: [{ branchId: 'asc' }, { businessDate: 'asc' }],
  });
  if (!rows.length) return [];
  const [shares, branches] = await Promise.all([
    tx.bonusShare.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.shareId))] } }, select: { id: true, name: true, businessId: true, branchId: true } }),
    tx.branch.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.branchId))] } }, select: { id: true, name: true } }),
  ]);
  const nameOf = new Map(branches.map((b) => [b.id, b.name]));
  const visible = new Map(
    shares
      .filter((x) => (x.branchId ? access.coversBranch(MANAGE, { id: x.branchId, businessId: x.businessId }) : access.coversBusiness(MANAGE, x.businessId)))
      .map((x) => [x.id, x.name]),
  );
  const out: (TakenDays & { key: string })[] = [];
  for (const r of rows) {
    const day = dayStr(r.businessDate);
    const last = out[out.length - 1];
    if (last?.key === r.shareId && last.branchId === r.branchId && Date.parse(day) - Date.parse(last.to) === DAY_MS) last.to = day;
    else out.push({ key: r.shareId, branchId: r.branchId, branchName: nameOf.get(r.branchId) ?? '', from: day, to: day, shareId: visible.has(r.shareId) ? r.shareId : null, shareName: visible.get(r.shareId) ?? null });
  }
  return out.map(({ key: _key, ...x }) => x);
}

/** Dönemin bütün günlerini paylaşıma ayırır (bahşişsiz gün de). Biri başka havuzdaysa hiçbiri yazılmaz. */
export async function claimTips(tx: Tx, access: Access, s: TipScope, shareId: string, tips: Tips): Promise<void> {
  await tx.bonusShareTipDay.deleteMany({ where: { shareId } });
  // Satırlar hep aynı sırada yazılır: aynı günleri isteyen iki kayıt kilitlenmez, ikincisi bekler ve boş döner.
  const added = await tx.$executeRaw(Prisma.sql`
    INSERT INTO bonus_share_tip_days (account_id, branch_id, business_date, share_id, amount)
    SELECT ${s.accountId}::uuid, b, d::date, ${shareId}::uuid, COALESCE(v.amount, 0)
    FROM unnest(${tips.branchIds}::uuid[]) b
    CROSS JOIN generate_series(${s.from}::date, ${s.to}::date, interval '1 day') d
    LEFT JOIN jsonb_to_recordset(${JSON.stringify(tips.days)}::jsonb) AS v("branchId" uuid, "businessDate" date, amount integer) ON v."branchId" = b AND v."businessDate" = d::date
    ORDER BY b, d
    ON CONFLICT (account_id, branch_id, business_date) DO NOTHING`);
  const wanted = tips.branchIds.length * ((Date.parse(s.to) - Date.parse(s.from)) / DAY_MS + 1);
  if (added === wanted) return;
  const taken = await takenDays(tx, access, s, tips.branchIds, shareId);
  const [first] = taken;
  const range = first ? (first.from === first.to ? shown(first.from) : `${shown(first.from)} - ${shown(first.to)}`) : '';
  throw tipConflict('TIP_DAYS_TAKEN', tmsg('Bu günlerin bahşişi başka bir havuzda: {sube}, {gunler}.', { sube: first?.branchName ?? '', gunler: range }), { taken });
}
