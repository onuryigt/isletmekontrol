/** Misafire gösterilen "bugün satılan" sayacı. Sayı gerçek satıştan gelir; elle yazılamaz. */
import { isDeepStrictEqual } from 'node:util';
import { BadRequestException } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { limitDay } from '../daily-limits.service';
import { saveSettings, settings, type BranchScope } from '../delivery/settings';
import { ancestors } from '../menu-tree';
import type { SalesCounter, SalesCounterDto } from './sales-counter.dto';
import type { MenuChannel, VisibilityCategory } from './visibility';

const DEFAULT_MINIMUM = 10;

async function view(tx: Tx, s: BranchScope, c: SalesCounter = {}) {
  const live = c.categoryIds?.length ? await liveCategories(tx, s, c.categoryIds) : null;
  return { surfaces: c.surfaces ?? [], categoryIds: (c.categoryIds ?? []).filter((id) => live?.has(id)), minimum: c.minimum ?? DEFAULT_MINIMUM };
}

async function liveCategories(tx: Tx, s: BranchScope, ids: string[]) {
  const rows = await tx.posMenuCategory.findMany({ where: { accountId: s.accountId, businessId: s.businessId, archivedAt: null, id: { in: ids } }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

export async function readCounter(tx: Tx, s: BranchScope) { return view(tx, s, (await settings(tx, s)).salesCounter); }

export async function writeCounter(tx: Tx, s: BranchScope, access: Access, dto: SalesCounterDto) {
  const cfg = await settings(tx, s, true);
  const before = await view(tx, s, cfg.salesCounter);
  if (dto.categoryIds?.length) {
    const live = await liveCategories(tx, s, dto.categoryIds);
    if (dto.categoryIds.some((id) => !live.has(id))) throw new BadRequestException({ statusCode: 400, code: 'POS_COUNTER_CATEGORY', message: 'Seçilen kategori bu işletmede bulunamadı. Listeyi yenileyin.' });
  }
  const next: Record<string, unknown> = { ...cfg.salesCounter };
  for (const [key, value] of Object.entries(dto)) {
    if (value === null || (Array.isArray(value) && !value.length)) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  cfg.salesCounter = next as SalesCounter;
  const after = await view(tx, s, cfg.salesCounter);
  if (!isDeepStrictEqual(before, after)) {
    await saveSettings(tx, s, cfg);
    await audit(tx, access, { action: 'pos.sales_counter_settings', entityType: 'Branch', entityId: s.branchId, meta: { surfaces: after.surfaces, minimum: after.minimum, categories: after.categoryIds.length } });
  }
  return after;
}

/** Ürün → bugün satılan adet. Sayaç bu menüde kapalıysa veritabanına gidilmez. */
export async function soldToday(
  tx: Tx, s: { accountId: string; branchId: string; timezone: string }, counter: SalesCounter | undefined, surface: MenuChannel,
  itemIds: string[], categoryOf: (itemId: string) => string | null, cats: readonly VisibilityCategory[],
): Promise<Map<string, number>> {
  if (!counter?.surfaces?.includes(surface)) return new Map();
  const wanted = counter.categoryIds?.length ? new Set(counter.categoryIds) : null;
  const inScope = (id: string) => {
    if (!wanted) return true;
    const own = categoryOf(id);
    return !!own && (wanted.has(own) || ancestors(cats, own).some((c) => wanted.has(c.id)));
  };
  const ids = itemIds.filter(inScope);
  if (!ids.length) return new Map();
  const branch = await tx.branch.findFirstOrThrow({
    where: { id: s.branchId, accountId: s.accountId },
    select: { dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } } },
  });
  const { gte, lt } = limitDay(s.timezone, new Date(), branch.dayCutoffHour, branch.salesTarget);
  const rows = await tx.posTicketLine.groupBy({
    by: ['menuItemId'],
    where: {
      accountId: s.accountId, menuItemId: { in: ids }, parentLineId: null, removedAt: null, createdAt: { gte, lt },
      ticket: { accountId: s.accountId, branchId: s.branchId, status: { in: ['OPEN', 'PAID'] } },
    },
    _sum: { quantity: true },
  });
  const minimum = counter.minimum ?? DEFAULT_MINIMUM;
  return new Map(rows.map((r) => [r.menuItemId!, Math.floor(Number(r._sum.quantity))] as const).filter(([, n]) => n >= minimum));
}
