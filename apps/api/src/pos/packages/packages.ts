/**
 * Önceden ödenen ürün paketi (docs/sozlesme/urun-paketi.md): "10 kahve" gibi.
 *
 * Paket bir ürün olarak satılır; adisyon ödenince alıcı üyeye hak doğar. Hak
 * kullanılınca kalem paket adıyla indirilir ve `packageGrantId` taşır.
 *
 * Ayrı sayaç yoktur: kalan hak, satılan kalem ile hakkı kullanan kalemlerin
 * durumundan bulunur. İptal, çıkarma, iade ve yeniden açma hakkı kendiliğinden
 * geri verir ya da askıya alır. Üye başına kilit, iki kasanın aynı son hakkı
 * almasını önler.
 */
import { BadRequestException, ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { localClock } from '../../common/clock';
import { tmsg } from '../../i18n/msg';
import { imageUrlOf } from '../catalog-extras';
import { loyaltyRef } from '../loyalty-pay';
import type { StaffCtx } from '../pos-auth.service';
import { entitledMember, memberByRef } from '../promo-rights';

export type GrantState = 'ACTIVE' | 'USED' | 'EXPIRED' | 'SUSPENDED';
export interface GrantUse {
  id: string;
  packageId: string;
  memberId: string | null;
  memberName: string | null;
  memberCode: string | null;
  name: string;
  itemIds: string[];
  categoryIds: string[];
  dailyLimit: number | null;
  /** YYYY-AA-GG; son geçerli gün. */
  expiresOn: string | null;
  note: string | null;
  soldAt: Date;
  ticketId: string;
  ticketNumber: number;
  branchId: string;
  branchName: string;
  /** Satışın geçerli hakkı: kalan paket adedi × hak. Adisyon yeniden açıldıysa 0. */
  total: number;
  used: number;
  /** Bugün aynı paketten (bütün satışlarından) kullanılan. */
  usedToday: number;
  /** Paketin satıldığı şubenin bugünü (YYYY-AA-GG). */
  today: string;
}

/** Hak kullanan kalem: adisyonda duruyor, ikrama çevrilmemiş ve adisyon iptal edilmemiş. */
const USING = Prisma.sql`u.removed_at IS NULL AND NOT u.treat AND ut.status <> 'CANCELLED'`;

/** Hakların durumu. Tek sorgu: panel listesi, kasa ve kullanım aynı hesabı görür. */
export const grantRows = (where: Prisma.Sql) => Prisma.sql`
  SELECT g.id::text AS id, g.package_id::text AS "packageId", g.member_id::text AS "memberId", m.name AS "memberName", m.code AS "memberCode",
         g.name, g.item_ids::text[] AS "itemIds", g.category_ids::text[] AS "categoryIds", g.daily_limit AS "dailyLimit",
         to_char(g.expires_on, 'YYYY-MM-DD') AS "expiresOn", g.note, g.created_at AS "soldAt",
         t.id::text AS "ticketId", t.number AS "ticketNumber", t.branch_id::text AS "branchId", b.name AS "branchName",
         to_char(now() AT TIME ZONE coalesce(b.timezone, biz.timezone), 'YYYY-MM-DD') AS today,
         CASE WHEN t.status = 'PAID' AND l.removed_at IS NULL AND (t.total = 0 OR t.refunded_total < t.total)
              THEN g.quantity * floor(l.quantity - l.refunded_quantity)::int ELSE 0 END AS total,
         (SELECT coalesce(ceil(sum(u.quantity - u.refunded_quantity)), 0)::int
            FROM pos_ticket_lines u JOIN pos_tickets ut ON ut.account_id = u.account_id AND ut.id = u.ticket_id
           WHERE u.package_grant_id = g.id AND ${USING}) AS used,
         (SELECT coalesce(ceil(sum(u.quantity - u.refunded_quantity)), 0)::int
            FROM pos_package_grants d
            JOIN pos_ticket_lines u ON u.package_grant_id = d.id
            JOIN pos_tickets ut ON ut.account_id = u.account_id AND ut.id = u.ticket_id
           WHERE d.package_id = g.package_id AND d.member_id = g.member_id AND ${USING}
             AND (u.package_used_at AT TIME ZONE 'UTC' AT TIME ZONE coalesce(b.timezone, biz.timezone))::date = (now() AT TIME ZONE coalesce(b.timezone, biz.timezone))::date) AS "usedToday"
    FROM pos_package_grants g
    JOIN pos_ticket_lines l ON l.account_id = g.account_id AND l.id = g.line_id
    JOIN pos_tickets t ON t.account_id = l.account_id AND t.id = l.ticket_id
    JOIN branches b ON b.account_id = t.account_id AND b.id = t.branch_id
    JOIN businesses biz ON biz.account_id = g.account_id AND biz.id = g.business_id
    LEFT JOIN loyalty_members m ON m.account_id = g.account_id AND m.id = g.member_id
   WHERE ${where}`;

export const daysLeft = (g: Pick<GrantUse, 'expiresOn' | 'today'>) => (g.expiresOn ? Math.round((Date.parse(g.expiresOn) - Date.parse(g.today)) / 86_400_000) : null);
export const leftOf = (g: Pick<GrantUse, 'total' | 'used'>) => Math.max(0, g.total - g.used);
export const leftToday = (g: Pick<GrantUse, 'total' | 'used' | 'dailyLimit' | 'usedToday'>) => (g.dailyLimit === null ? leftOf(g) : Math.max(0, Math.min(leftOf(g), g.dailyLimit - g.usedToday)));

/**
 * Paketin içindekiler tek tek alınsa tutacağı para. Elle yazılmaz, menü fiyatından bulunur; ürünlerin
 * fiyatı farklıysa, kategori seçilmişse ya da paket daha ucuz değilse `null` (tek bir doğru tutar yoktur).
 */
export function separatePrice(p: { itemIds: string[]; categoryIds: string[]; quantity: number }, packagePrice: number | null | undefined, priceOf: (itemId: string) => number | null | undefined): number | null {
  if (!p.itemIds.length || p.categoryIds.length || packagePrice == null) return null;
  const prices = new Set(p.itemIds.map(priceOf));
  const [one] = prices;
  return prices.size === 1 && one != null && one * p.quantity > packagePrice ? one * p.quantity : null;
}

/** Paketin görseli, satıldığı menü ürününün görselidir; ayrı dosya tutulmaz. */
async function packageImages(tx: Tx, ids: string[]) {
  const packs = await tx.posItemPackage.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, menuItemId: true } });
  const keys = new Map((await tx.posMenuItem.findMany({ where: { id: { in: packs.map((p) => p.menuItemId) } }, select: { id: true, imageKey: true } })).map((i) => [i.id, i.imageKey]));
  return new Map(packs.map((p) => [p.id, imageUrlOf(keys.get(p.menuItemId) ?? null)]));
}

/** Müşterinin kendi telefonunda gördüğü: yalnız kullanabileceği paketler. */
export async function memberPackages(tx: Tx, memberId: string) {
  const rows = (await readGrants(tx, Prisma.sql`g.member_id = ${memberId}::uuid`)).filter((g) => stateOf(g) === 'ACTIVE');
  if (!rows.length) return [];
  const [items, categories] = [
    await tx.posMenuItem.findMany({ where: { id: { in: [...new Set(rows.flatMap((g) => g.itemIds))] } }, select: { id: true, name: true } }),
    await tx.posMenuCategory.findMany({ where: { id: { in: [...new Set(rows.flatMap((g) => g.categoryIds))] } }, select: { id: true, name: true } }),
  ];
  const names = new Map([...items, ...categories].map((x) => [x.id, x.name]));
  const images = await packageImages(tx, rows.map((g) => g.packageId));
  return rows.map((g) => ({
    id: g.id, name: g.name, imageUrl: images.get(g.packageId) ?? null, items: [...g.categoryIds, ...g.itemIds].flatMap((id) => names.get(id) ?? []),
    total: g.total, left: leftOf(g), leftToday: leftToday(g), dailyLimit: g.dailyLimit, expiresOn: g.expiresOn, daysLeft: daysLeft(g),
  }));
}

export async function readGrants(tx: Tx, where: Prisma.Sql): Promise<GrantUse[]> {
  // Süresi önce dolan önce gelir.
  return tx.$queryRaw<GrantUse[]>(Prisma.sql`${grantRows(where)} ORDER BY g.expires_on ASC NULLS LAST, g.created_at, g.id`);
}

const lockMember = (tx: Tx, memberId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`urun-paketi:${memberId}`}, 0))`;

/** Adisyondaki üye; dondurulmuş ya da arşivdeki üye hak kullanamaz. */
export async function packageMember(tx: Tx, t: { businessId: string; customerRef: string | null; customerErasedAt: Date | null }) {
  const ref = loyaltyRef(t);
  return ref ? memberByRef(tx, t.businessId, ref) : null;
}

const refuse = (code: string, message: ReturnType<typeof tmsg>, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });
export const packageLineError = (name: string) => refuse('PACKAGE_LINE', tmsg('{name} paketten düşüldü. Değiştirmek için önce paket hakkını kaldırın.', { name }));

interface TopLine { id: string; menuItemId: string | null; name: string }

/** Kalemlerden hangileri bu paketle alınabilir. Kategori alt kategorilerini de kapsar; paket ürünü, kategorisi kapsamda olsa da paketle alınamaz. */
export async function coveredLines<L extends { menuItemId: string | null }>(tx: Tx, g: Pick<GrantUse, 'itemIds' | 'categoryIds'>, lines: L[]): Promise<L[]> {
  const ids = [...new Set(lines.flatMap((l) => l.menuItemId ?? []))];
  const rows = ids.length && g.categoryIds.length ? await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE c AS (SELECT id FROM pos_menu_categories WHERE id = ANY(${g.categoryIds}::uuid[]) UNION SELECT k.id FROM pos_menu_categories k JOIN c ON k.parent_id = c.id)
    SELECT i.id FROM pos_menu_items i JOIN c ON c.id = i.menu_category_id WHERE i.id = ANY(${ids}::uuid[])` : [];
  const ok = new Set([...g.itemIds, ...rows.map((r) => r.id)]);
  if (ids.some((id) => ok.has(id))) for (const p of await tx.posItemPackage.findMany({ where: { menuItemId: { in: ids } }, select: { menuItemId: true } })) ok.delete(p.menuItemId);
  return lines.filter((l) => l.menuItemId && ok.has(l.menuItemId));
}

/** Kullanımdan hemen önce, üye kilidi altında: hak bu üyenin mi, süresi ve günlük sınırı uygun mu. */
export async function claimGrant(tx: Tx, t: { businessId: string; customerRef: string | null; customerErasedAt: Date | null }, grantId: string, line: TopLine, qty: number): Promise<GrantUse> {
  const member = await packageMember(tx, t);
  if (!member) throw new UnprocessableEntityException({ statusCode: 422, code: 'PACKAGE_MEMBER_REQUIRED', message: tmsg('Paket hakkı için önce müşteriyi adisyona ekleyin.') });
  if (!entitledMember(member)) throw refuse('PACKAGE_MEMBER_BLOCKED', tmsg('Bu üye dondurulmuş ya da arşivde; paket hakkı kullanılamaz.'));
  await lockMember(tx, member.id);
  const [g] = await readGrants(tx, Prisma.sql`g.id = ${grantId}::uuid AND g.business_id = ${t.businessId}::uuid AND g.member_id = ${member.id}::uuid`);
  if (!g) throw refuse('PACKAGE_NOT_FOUND', tmsg('Bu müşterinin böyle bir paketi yok.'));
  if (!(await coveredLines(tx, g, [line])).length) throw refuse('PACKAGE_ITEM', tmsg('{name} "{paket}" paketine dahil değil.', { name: line.name, paket: g.name }));
  if (expired(g)) throw refuse('PACKAGE_EXPIRED', tmsg('"{paket}" paketinin süresi doldu.', { paket: g.name }), { expiresOn: g.expiresOn });
  if (qty > leftOf(g)) throw refuse('PACKAGE_EMPTY', tmsg('"{paket}" paketinde {left} hak kaldı.', { paket: g.name, left: leftOf(g) }), { left: leftOf(g) });
  if (qty > leftToday(g)) throw refuse('PACKAGE_DAILY_LIMIT', tmsg('"{paket}" paketinden bugün en çok {left} hak daha kullanılabilir.', { paket: g.name, left: leftToday(g) }), { left: leftToday(g), dailyLimit: g.dailyLimit });
  return g;
}

/** Gün, paketin satıldığı şubenin saatiyledir. */
export const expired = (g: Pick<GrantUse, 'expiresOn' | 'today'>) => !!g.expiresOn && g.expiresOn < g.today;
export const stateOf = (g: GrantUse): GrantState => (g.total === 0 ? 'SUSPENDED' : leftOf(g) === 0 ? 'USED' : expired(g) ? 'EXPIRED' : 'ACTIVE');

/** Geri getirilen kalem kullanılmış bir hakkı ikinci kez almasın. */
export async function assertGrantsFit(tx: Tx, grantIds: (string | null)[]) {
  const ids = [...new Set(grantIds.flatMap((x) => x ?? []))].sort();
  if (!ids.length) return;
  for (const { memberId } of await tx.posPackageGrant.findMany({ where: { id: { in: ids } }, select: { memberId: true }, orderBy: { memberId: 'asc' } })) if (memberId) await lockMember(tx, memberId);
  for (const g of await readGrants(tx, Prisma.sql`g.id = ANY(${ids}::uuid[])`)) {
    if (g.total > 0 && g.used > g.total) throw refuse('PACKAGE_EMPTY', tmsg('"{paket}" paketinde {left} hak kaldı.', { paket: g.name, left: 0 }), { left: 0 });
  }
}

/** Yarım paket olmaz: para alınıp hakkın bir kısmı eksik kalırdı. */
export async function assertWholePackage(tx: Tx, menuItemId: string | null, quantity: number) {
  if (!menuItemId || Number.isInteger(quantity)) return;
  const p = await tx.posItemPackage.findFirst({ where: { menuItemId, archivedAt: null }, select: { id: true } });
  if (p) throw new BadRequestException({ statusCode: 400, code: 'POS_QUANTITY_INVALID', message: tmsg('Paket yalnız tam adetle satılır.') });
}

/**
 * İadede üye kilidi satış kilidinden önce alınır: hak kullanımı da bu sırayla
 * ilerler. Ters sırada iade ile kullanım birbirini beklerdi.
 */
export async function lockPackageOwners(tx: Tx, lineIds: string[]) {
  const rows = await tx.posPackageGrant.findMany({ where: { lineId: { in: lineIds }, memberId: { not: null } }, select: { memberId: true } });
  for (const id of [...new Set(rows.map((r) => r.memberId!))].sort()) await lockMember(tx, id);
}

/** Hakkı doğmuş ya da paketten alınmış kalemin ürünü değişmesin: paket başka ürüne dönse de hakkı sürerdi. */
export async function assertNotPackageLine(tx: Tx, line: { id: string; name: string; packageGrantId: string | null }) {
  if (line.packageGrantId) throw packageLineError(line.name);
  const sold = await tx.posPackageGrant.findFirst({ where: { lineId: line.id }, select: { id: true } });
  if (sold) throw refuse('PACKAGE_SOLD_LINE', tmsg('{name} paketinin hakları müşteriye yazıldı; ürünü değiştirilemez. Kullanılmadıysa iade edip yeniden satın.', { name: line.name }));
}

/** Hakkı kullanılmış paketin parası geri verilmesin: `take`, kalem → geri alınan ya da ayrılan paket adedi. */
export async function assertPackagesUnused(tx: Tx, take: Map<string, number>) {
  if (!take.size) return;
  const sold = await tx.posPackageGrant.findMany({ where: { lineId: { in: [...take.keys()] } }, select: { id: true, lineId: true, quantity: true, memberId: true, name: true }, orderBy: { memberId: 'asc' } });
  for (const s of sold) {
    if (s.memberId) await lockMember(tx, s.memberId);
    // Adisyon yeniden açılmışken de sayılsın diye toplam, kalemin kendisinden bulunur.
    const [g] = await readGrants(tx, Prisma.sql`g.id = ${s.id}::uuid`);
    const line = await tx.posTicketLine.findUniqueOrThrow({ where: { id: s.lineId }, select: { quantity: true, refundedQuantity: true } });
    const kept = Math.floor(Number(line.quantity) - Number(line.refundedQuantity) - take.get(s.lineId)!) * s.quantity;
    if (g && g.used > Math.max(0, kept)) {
      throw refuse('PACKAGE_RIGHTS_USED', tmsg('"{paket}" paketinden {used} hak kullanılmış; paket iade ya da iptal edilemez. Kalan hakların parasını fişsiz iadeyle verip paketi panelden sonlandırın.', { paket: s.name, used: g.used }), { used: g.used });
    }
  }
}

const activePackages = (tx: Tx, businessId: string, lines: TopLine[]) => {
  const ids = [...new Set(lines.flatMap((l) => l.menuItemId ?? []))];
  return ids.length ? tx.posItemPackage.findMany({ where: { businessId, menuItemId: { in: ids }, archivedAt: null } }) : Promise.resolve([]);
};

/** Adisyonda satılan paket var ama hakkın yazılacağı üye yok. */
export async function needsPackageMember(tx: Tx, t: { businessId: string; customerRef: string | null; customerErasedAt: Date | null }, lines: TopLine[]) {
  return !!(await activePackages(tx, t.businessId, lines)).length && !(await packageMember(tx, t));
}

/** Kasada paket satılırken müşteri adisyonda olmalı; yoksa hak kimseye yazılamaz. */
export async function assertPackageBuyer(tx: Tx, t: { businessId: string; customerRef: string | null; customerErasedAt: Date | null }, lines: TopLine[]) {
  if (!(await needsPackageMember(tx, t, lines))) return;
  throw new UnprocessableEntityException({ statusCode: 422, code: 'PACKAGE_MEMBER_REQUIRED', message: tmsg('Paket satışı için önce üye müşteriyi adisyona ekleyin; haklar ona yazılır.') });
}

/**
 * Ödenen adisyondaki paketlerin hakkını yazar. Yeniden açılıp kapanan adisyonda
 * hak bir kez doğar; o arada müşterisi değişmişse kullanılmamış hak yeni
 * müşteriye geçer. Kesintide ya da müşterinin telefonundan ödenen adisyonda üye
 * olmayabilir: hak sahipsiz yazılır, panelden atanır.
 */
export async function grantPackages(tx: Tx, ctx: Pick<StaffCtx, 'accountId' | 'businessId' | 'timezone'>, t: { businessId: string; customerRef: string | null; customerErasedAt: Date | null }, lines: TopLine[], now: Date) {
  const packs = new Map((await activePackages(tx, ctx.businessId, lines)).map((p) => [p.menuItemId, p]));
  if (!packs.size) return;
  const member = await packageMember(tx, t);
  const old = new Map((await tx.posPackageGrant.findMany({ where: { lineId: { in: lines.map((l) => l.id) } } })).map((g) => [g.lineId, g]));
  for (const line of lines) {
    const p = line.menuItemId ? packs.get(line.menuItemId) : undefined;
    if (!p) continue;
    const g = old.get(line.id);
    if (g) {
      if (!member || g.memberId === member.id) continue;
      const [use] = await readGrants(tx, Prisma.sql`g.id = ${g.id}::uuid`);
      if (!use?.used) await tx.posPackageGrant.update({ where: { id: g.id }, data: { memberId: member.id } });
      continue;
    }
    await tx.posPackageGrant.create({
      data: {
        accountId: ctx.accountId, businessId: ctx.businessId, packageId: p.id, lineId: line.id, memberId: member?.id ?? null, name: line.name,
        itemIds: p.itemIds, categoryIds: p.categoryIds, quantity: p.quantity, dailyLimit: p.dailyLimit, expiresOn: p.validDays ? lastDay(now, ctx.timezone, p.validDays) : null,
      },
    });
  }
}

/** Satış günü birinci gündür: 30 gün geçerli paket 30. günün sonunda biter. */
export function lastDay(now: Date, timezone: string, days: number): Date {
  const d = new Date(`${localClock(now, timezone).day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days - 1);
  return d;
}
