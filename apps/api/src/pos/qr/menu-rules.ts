import { BadRequestException } from '@nestjs/common';
import { inWindow, parseHm } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import type { CartLineDto, MenuDto } from '../delivery/delivery.dto';
import { contentOf } from './channel-content';
import type { MenuChannel } from './visibility';
import { localClock } from '../promotions';

/** Görünme aralığı: saat (SS:DD, şube saatiyle) ve isteğe bağlı günler (1 Pazartesi … 7 Pazar). */
export type TimeWindow = { from?: string | null; to?: string | null; days?: number[] | null };
const DAY = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

export function hasWindow(w?: TimeWindow | null): w is TimeWindow {
  return !!w && ((!!w.from && !!w.to && w.from !== w.to) || !!w.days?.length);
}

/** Gece yarısını aşan aralıkta (22:00–02:00) gün, aralığın başladığı gündür. */
export function windowOpen(w: TimeWindow | null | undefined, now: Date, timezone: string) {
  if (!hasWindow(w)) return true;
  const { weekday, minutes } = localClock(now, timezone);
  const start = w.from ? parseHm(w.from) : null, end = w.to ? parseHm(w.to) : null;
  const timed = start != null && end != null && start !== end;
  if (timed && !inWindow(minutes, start, end)) return false;
  if (!w.days?.length) return true;
  const day = timed && start > end && minutes < end ? (weekday + 5) % 7 + 1 : weekday;
  return w.days.includes(day);
}

export function windowText(w: TimeWindow) {
  const hours = w.from && w.to && w.from !== w.to ? w.from + '–' + w.to : '';
  const days = w.days?.length && w.days.length < 7 ? [...w.days].sort().map(d => DAY[d - 1]).join(', ') : '';
  return [days, hours].filter(Boolean).join(' · ');
}

/** KVKK: yalnız ad alınır. Rakam kabul edilmez ki alana telefon yazılmasın. */
export function guestNameOf(qr: Pick<MenuDto, 'requireName'>, raw?: string | null) {
  const name = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!name) {
    if (qr.requireName) throw new BadRequestException('Sipariş için adınızı yazın.');
    return null;
  }
  if (name.length > 40 || !/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(name)) {
    throw new BadRequestException('Adınızı yalnız harflerle yazın (en çok 40 karakter).');
  }
  return name;
}

/** Ad, mutfakta ve adisyonda görünsün diye her satırın notunun başına yazılır. */
export function withGuestName(lines: CartLineDto[], name: string | null) {
  if (!name) return lines;
  const prefix = 'Ad: ' + name;
  return lines.map(line => {
    const own = line.note?.trim();
    const note = own ? prefix + ' · ' + own : prefix;
    if (note.length > 140) throw new BadRequestException('Not ve ad birlikte en çok 140 karakter olabilir. Notu kısaltın.');
    return { ...line, note };
  });
}

export type MenuView = {
  id: string; name: string; categoryIds: string[]; itemIds: string[]; areaIds: string[]; tableIds: string[];
  startTime: string | null; endTime: string | null; days: number[];
};
export const viewWindow = (v: MenuView): TimeWindow => ({ from: v.startTime, to: v.endTime, days: v.days });

/**
 * Masaya ya da bölümüne bağlı ve şu an geçerli görünüm. Masaya özel görünüm
 * bölüme bağlı olandan önce gelir. Geçerli görünüm yoksa bütün menü gösterilir.
 */
export async function tableView(tx: Tx, s: { accountId: string; branchId: string }, table: { id: string; areaId: string } | null, now: Date, timezone: string) {
  if (!table) return null;
  const views: MenuView[] = await tx.posQrMenuView.findMany({
    where: { accountId: s.accountId, branchId: s.branchId, active: true, archivedAt: null, OR: [{ tableIds: { has: table.id } }, { areaIds: { has: table.areaId } }] },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  const ranked = [...views.filter(v => v.tableIds.includes(table.id)), ...views.filter(v => !v.tableIds.includes(table.id))];
  return ranked.find(v => windowOpen(viewWindow(v), now, timezone)) ?? null;
}

export async function categoryParents(tx: Tx, businessId: string) {
  const rows = await tx.posMenuCategory.findMany({ where: { businessId }, select: { id: true, parentId: true } });
  return new Map(rows.map(r => [r.id, r.parentId]));
}

/**
 * Boş süzgeç bütün katalogdur. Seçili kategorinin bütün alt ağacı dahildir
 * (derin ağaçta torun kategori de; yalnız doğrudan üst değil).
 */
export function viewAllows(view: Pick<MenuView, 'categoryIds' | 'itemIds'> | null, item: { id: string; menuCategoryId: string | null }, parents: Map<string, string | null>) {
  if (!view || (!view.categoryIds.length && !view.itemIds.length)) return true;
  if (view.itemIds.includes(item.id)) return true;
  const seen = new Set<string>();
  for (let c = item.menuCategoryId; c && !seen.has(c); c = parents.get(c) ?? null) {
    if (view.categoryIds.includes(c)) return true;
    seen.add(c);
  }
  return false;
}

/** Sunucudaki son denetim: saat dışındaki ve görünüm dışındaki ürün siparişe girmez. */
export async function checkOrderRules(tx: Tx, ctx: { businessId: string; timezone: string }, qr: MenuDto, lines: CartLineDto[], view: MenuView | null, channel: MenuChannel = 'QR', now = new Date()) {
  const ids = [...new Set(lines.map(l => l.menuItemId))];
  const rows = await tx.posMenuItem.findMany({ where: { businessId: ctx.businessId, id: { in: ids } }, select: { id: true, name: true, menuCategoryId: true } });
  const parents = view ? await categoryParents(tx, ctx.businessId) : new Map<string, string | null>();
  for (const row of rows) {
    if (!viewAllows(view, row, parents)) throw new BadRequestException('Ürün bu menüde yok. Menüyü yenileyin.');
    const meta = qr.products.find(p => p.itemId === row.id);
    if (hasWindow(meta) && !windowOpen(meta, now, ctx.timezone)) {
      throw new BadRequestException(tmsg('"{urun}" yalnız şu saatlerde sipariş edilebilir: {saatler}.', { urun: contentOf(meta, channel).name ?? row.name, saatler: windowText(meta) }));
    }
  }
}
