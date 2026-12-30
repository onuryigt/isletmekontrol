/**
 * Ürün paketi raporu: dönemde satılan paket, kullanılan hak ve süresi dolup
 * yanan hak; ayrıca şu an müşterilerde kalan hakkın parası.
 *
 * Bir hakkın parası, paketin fişte ödenen tutarının (indirimler düşülmüş) hak
 * sayısına bölümüdür. Hak durumu kasadaki hesapla aynı sorgudan gelir.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { addDays } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { t, type Lang } from '../../i18n/dictionary';
import { tmsg } from '../../i18n/msg';
import { moneyHead } from '../../sales/currency';
import { buildXlsx, type XlsxCell } from '../../timesheet/xlsx';
import { leftOf, readGrants, stateOf } from './packages';

export const PACKAGE_REPORT_MAX_DAYS = 366;

interface Sums {
  /** Dönemde satılan paket adedi ve alınan para (kuruş). */
  sold: number;
  revenue: number;
  /** Dönemde kullanılan hak ve parası. */
  used: number;
  usedValue: number;
}
interface PackageSums extends Sums {
  /** Şu an müşterilerde duran hak ve parası; dönemden bağımsızdır. */
  left: number;
  leftValue: number;
  /** Son günü dönemin içinde kalıp kullanılmadan biten hak ve parası. */
  expired: number;
  expiredValue: number;
}
const empty = (): PackageSums => ({ sold: 0, revenue: 0, used: 0, usedValue: 0, left: 0, leftValue: 0, expired: 0, expiredValue: 0 });
/** `from` içindeki alanları `to` üstüne ekler. */
const add = <K extends keyof PackageSums>(to: Record<NoInfer<K>, number>, from: Record<K, number>) => {
  for (const k in from) to[k] += from[k];
};

export async function packageReport(tx: Tx, businessId: string, from: string, to: string) {
  if (from > to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw new BadRequestException(tmsg('Tarih aralığı geçersiz.'));
  if (addDays(from, PACKAGE_REPORT_MAX_DAYS - 1) < to) throw new BadRequestException(tmsg('Rapor aralığı en fazla {gun} gün olabilir.', { gun: PACKAGE_REPORT_MAX_DAYS }));
  const mine = Prisma.sql`g.business_id = ${businessId}::uuid`;
  const [grants, paid, uses, packs, business] = [
    await readGrants(tx, mine),
    await tx.$queryRaw<{ id: string; day: string | null; count: number; unit: number }[]>(Prisma.sql`
      SELECT g.id::text AS id, to_char(t.business_date, 'YYYY-MM-DD') AS day, floor(l.quantity - l.refunded_quantity)::int AS count,
             coalesce((SELECT sum(i.total) / nullif(sum(i.quantity), 0) FROM sale_items i
                        WHERE i.sale_id = t.sale_id AND i.product_key = l.product_key AND NOT i.treat AND NOT i.in_bundle), 0)::float8 AS unit
        FROM pos_package_grants g
        JOIN pos_ticket_lines l ON l.account_id = g.account_id AND l.id = g.line_id
        JOIN pos_tickets t ON t.account_id = l.account_id AND t.id = l.ticket_id
       WHERE ${mine}`),
    await tx.$queryRaw<{ id: string; branchId: string; branchName: string; count: number }[]>(Prisma.sql`
      SELECT g.id::text AS id, b.id::text AS "branchId", b.name AS "branchName", ceil(sum(u.quantity - u.refunded_quantity))::int AS count
        FROM pos_package_grants g
        JOIN pos_ticket_lines u ON u.package_grant_id = g.id
        JOIN pos_tickets ut ON ut.account_id = u.account_id AND ut.id = u.ticket_id
        JOIN branches b ON b.account_id = ut.account_id AND b.id = ut.branch_id
        JOIN businesses biz ON biz.account_id = g.account_id AND biz.id = g.business_id
       WHERE ${mine} AND u.removed_at IS NULL AND NOT u.treat AND ut.status <> 'CANCELLED'
         AND coalesce(ut.business_date, (u.package_used_at AT TIME ZONE 'UTC' AT TIME ZONE coalesce(b.timezone, biz.timezone))::date) BETWEEN ${from}::date AND ${to}::date
       GROUP BY 1, 2, 3`),
    await tx.posItemPackage.findMany({ where: { businessId }, select: { id: true, menuItemId: true } }),
    await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } }),
  ];
  const names = new Map((await tx.posMenuItem.findMany({ where: { id: { in: packs.map((p) => p.menuItemId) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  const packageName = new Map(packs.map((p) => [p.id, names.get(p.menuItemId)]));
  const money = new Map(paid.map((p) => [p.id, p]));
  const usesOf = new Map<string, typeof uses>();
  for (const u of uses) usesOf.set(u.id, [...(usesOf.get(u.id) ?? []), u]);

  const byPackage = new Map<string, PackageSums & { id: string; name: string }>();
  const byBranch = new Map<string, Sums & { id: string; name: string }>();
  const total = empty();
  const holders: { member: string | null; name: string; left: number; total: number; value: number; expiresOn: string | null; soldOn: string | null; ticketNumber: number; branch: string }[] = [];
  const branchRow = (id: string, name: string) => byBranch.get(id) ?? byBranch.set(id, { id, name, sold: 0, revenue: 0, used: 0, usedValue: 0 }).get(id)!;

  for (const g of grants) {
    const m = money.get(g.id)!;
    // İptal ya da iade edilen, yeniden açılan fişin hakkı yoktur; kullanılmış hakkı varsa yine sayılır.
    const rights = m.count > 0 && g.total > 0 ? g.total / m.count : 0;
    const each = rights ? m.unit / rights : 0;
    const row = empty();
    if (g.total > 0 && m.day && m.day >= from && m.day <= to) {
      const sale = { sold: m.count, revenue: Math.round(m.unit * m.count) };
      add(row, sale);
      add(branchRow(g.branchId, g.branchName), sale);
    }
    for (const u of usesOf.get(g.id) ?? []) {
      const use = { used: u.count, usedValue: Math.round(each * u.count) };
      add(row, use);
      add(branchRow(u.branchId, u.branchName), use);
    }
    const state = stateOf(g);
    const left = leftOf(g);
    if (state === 'ACTIVE') {
      const value = Math.round(each * left);
      add(row, { left, leftValue: value });
      holders.push({ member: g.memberName, name: g.name, left, total: g.total, value, expiresOn: g.expiresOn, soldOn: m.day, ticketNumber: g.ticketNumber, branch: g.branchName });
    }
    if (state === 'EXPIRED' && g.expiresOn! >= from && g.expiresOn! <= to) add(row, { expired: left, expiredValue: Math.round(each * left) });
    if (!Object.values(row).some(Boolean)) continue;
    const p = byPackage.get(g.packageId) ?? byPackage.set(g.packageId, { id: g.packageId, name: packageName.get(g.packageId) ?? g.name, ...empty() }).get(g.packageId)!;
    add(p, row);
    add(total, row);
  }
  const top = (a: Sums & { name: string }, b: Sums & { name: string }) => b.revenue - a.revenue || b.usedValue - a.usedValue || a.name.localeCompare(b.name, 'tr');
  return { from, to, currency: business.currency, total, packages: [...byPackage.values()].sort(top), branches: [...byBranch.values()].sort(top), holders };
}
export type PackageReport = Awaited<ReturnType<typeof packageReport>>;

/** Ekrandaki iki tablo ve hakkı duran müşterilerin listesi, üç sayfa. */
export function packageReportXlsx(r: PackageReport, lang: Lang): Buffer {
  const lira = (n: number) => n / 100;
  const head = (keys: string[]) => keys.map((k) => moneyHead(t(lang, k), r.currency));
  const sheet = (name: string, rows: XlsxCell[][]) => ({ name: t(lang, name), rows, widths: rows[0].map((h, i) => (i ? Math.max(12, String(h).length + 3) : 32)) });
  const sums = (x: Sums): XlsxCell[] => [x.sold, lira(x.revenue), x.used, lira(x.usedValue)];
  const all = (x: PackageSums): XlsxCell[] => [...sums(x), x.left, lira(x.leftValue), x.expired, lira(x.expiredValue)];
  const SUMS = ['Satılan paket', 'Alınan para (TL)', 'Kullanılan hak', 'Kullanılan hakkın parası (TL)'];
  return buildXlsx([
    sheet('Paketler', [head(['Ürün paketi', ...SUMS, 'Kalan hak', 'Kalan hakkın parası (TL)', 'Yanan hak', 'Yanan hakkın parası (TL)']), ...r.packages.map((p) => [p.name, ...all(p)]), [t(lang, 'Toplam'), ...all(r.total)]]),
    sheet('Şubeler', [head(['Şube', ...SUMS]), ...r.branches.map((b) => [b.name, ...sums(b)]), [t(lang, 'Toplam'), ...sums(r.total)]]),
    sheet('Kalan haklar', [
      head(['Müşteri', 'Ürün paketi', 'Kalan hak', 'Toplam hak', 'Kalan hakkın parası (TL)', 'Son gün', 'Satış günü', 'Adisyon no', 'Şube']),
      ...r.holders.map((h) => [h.member ?? '', h.name, h.left, h.total, lira(h.value), h.expiresOn ?? '', h.soldOn ?? '', h.ticketNumber, h.branch]),
    ]),
  ]);
}
