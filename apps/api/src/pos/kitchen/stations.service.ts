/**
 * POS-6: mutfak istasyonları ve yönlendirme (panel, POS_MANAGE işletme
 * kapsamında). Vardiya istasyonuyla (`Station`) karışmasın diye panelde
 * "Mutfak istasyonu" adıyla görünür.
 *
 *  - İstasyon: işletmenin (isteğe bağlı tek şubenin), hedef hazırlık süresi ve
 *    uyarı eşiği; varsayılan istasyon işletmede tektir (yönlendirmesi
 *    olmayan ürün oraya gider); arşivle/geri al.
 *  - Hazır set (`seed-defaults`, Kardo `stations/seed_defaults`): kafe, restoran,
 *    bar; tekrar çağrılınca eksikleri ekler.
 *  - Öneri: kategori adından istasyon ("İçecek" → Bar).
 *  - Yönlendirme: ürün ve kategori başına istasyon/yazıcı listesi; liste
 *    verilen ürünün/kategorinin bütün kuralları yenisiyle değişir.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { actorName } from '../../stock/stock-common';
import { CreateStationDto, PutRoutesDto, SeedStationsDto, StationQueryDto, UpdateStationDto } from './kitchen.dto';
import { STATION_PRESETS, suggestStation } from './kitchen-routing';
import { tmsg } from '../../i18n/msg';
import { escapeLike } from '../../db/tr-search';
import { readableBranches } from '../readable-branches';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const conflict = (code: string, message: string) => new ConflictException({ statusCode: 409, code, message });

type StationRow = Prisma.PosStationGetPayload<object>;

export function stationView(s: StationRow, counts?: { routes: number; printers: number }) {
  return {
    id: s.id,
    businessId: s.businessId,
    branchId: s.branchId,
    name: s.name,
    kind: s.kind,
    color: s.color,
    targetMinutes: s.targetMinutes,
    warnMinutes: s.warnMinutes,
    isDefault: s.isDefault,
    sortOrder: s.sortOrder,
    archived: !!s.archivedAt,
    updatedByName: s.updatedByName,
    ...(counts ?? {}),
  };
}

const DENIED = 'Bu işletmenin mutfak istasyonlarını yönetme yetkiniz yok.';

@Injectable()
export class PosStationsService {
  constructor(private readonly db: PrismaService) {}

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException(DENIED);
  }

  private async business(tx: Tx, access: Access, businessId: string) {
    this.assert(access, businessId);
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
  }

  private async branchOf(tx: Tx, businessId: string, branchId: string | null | undefined) {
    if (!branchId) return null;
    const b = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, archivedAt: true } });
    if (!b || b.businessId !== businessId || b.archivedAt) throw bad('POS_BRANCH_INVALID', tmsg('Şube bu işletmede değil.'));
    return b.id;
  }

  private async station(tx: Tx, access: Access, id: string) {
    const s = await tx.posStation.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('İstasyon bulunamadı.');
    this.assert(access, s.businessId);
    return s;
  }

  private async uniqueName(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const hit = await tx.posStation.findFirst({ where: { businessId, archivedAt: null, name: { equals: escapeLike(name), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (hit) throw conflict('POS_STATION_NAME_TAKEN', tmsg('"{ad}" adlı bir istasyon zaten var.', { ad: name }));
  }

  private checkMinutes(target: number, warn: number) {
    if (warn > target) throw bad('POS_STATION_MINUTES', tmsg('Uyarı eşiği hedef süreden büyük olamaz.'));
  }

  list(access: Access, q: StationQueryDto) {
    return this.db.run(access, async (tx) => {
      const all = await tx.branch.findMany({ where: { businessId: q.businessId }, select: { id: true, businessId: true } });
      const own = readableBranches(access, PERM, q.businessId, all, q.branchId, DENIED).map((b) => b.id);
      const wide = access.coversBusiness(PERM, q.businessId);
      if (wide) await this.business(tx, access, q.businessId);
      const rows = await tx.posStation.findMany({
        // Şube müdürü ortak istasyonları ve kendi şubelerininkini görür.
        where: { businessId: q.businessId, ...(q.archived ? {} : { archivedAt: null }), ...(q.branchId || !wide ? { OR: [{ branchId: null }, { branchId: q.branchId ?? { in: own } }] } : {}) },
        orderBy: [{ archivedAt: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const ids = rows.map((r) => r.id);
      const [routes, printers] = ids.length
        ? await Promise.all([
            tx.posStationRoute.groupBy({ by: ['stationId'], where: { stationId: { in: ids } }, _count: { _all: true } }),
            tx.posPrinter.groupBy({ by: ['stationId'], where: { stationId: { in: ids }, archivedAt: null }, _count: { _all: true } }),
          ])
        : [[], []];
      const rc = new Map(routes.map((r) => [r.stationId, r._count._all]));
      const pc = new Map(printers.map((r) => [r.stationId, r._count._all]));
      return { stations: rows.map((s) => stationView(s, { routes: rc.get(s.id) ?? 0, printers: pc.get(s.id) ?? 0 })), presets: Object.keys(STATION_PRESETS) };
    });
  }

  create(access: Access, dto: CreateStationDto) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      const branchId = await this.branchOf(tx, dto.businessId, dto.branchId);
      await this.uniqueName(tx, dto.businessId, dto.name);
      const target = dto.targetMinutes ?? 15;
      const warn = dto.warnMinutes ?? Math.min(10, target);
      this.checkMinutes(target, warn);
      const hasDefault = await tx.posStation.count({ where: { businessId: dto.businessId, archivedAt: null, isDefault: true } });
      const isDefault = dto.isDefault ?? !hasDefault;
      if (isDefault) await tx.posStation.updateMany({ where: { businessId: dto.businessId, isDefault: true }, data: { isDefault: false } });
      const max = await tx.posStation.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      const s = await tx.posStation.create({
        data: { accountId: access.accountId, businessId: dto.businessId, branchId, name: dto.name, kind: dto.kind ?? 'KITCHEN', color: dto.color ?? null, targetMinutes: target, warnMinutes: warn, isDefault, sortOrder: dto.sortOrder ?? (max._max.sortOrder ?? -1) + 1, updatedByName: await actorName(tx, access) },
      });
      return stationView(s);
    });
  }

  update(access: Access, id: string, dto: UpdateStationDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.station(tx, access, id);
      const data: Prisma.PosStationUncheckedUpdateInput = { updatedByName: await actorName(tx, access) };
      if (dto.name !== undefined && dto.name !== s.name) {
        await this.uniqueName(tx, s.businessId, dto.name, s.id);
        data.name = dto.name;
      }
      if (dto.branchId !== undefined) data.branchId = await this.branchOf(tx, s.businessId, dto.branchId);
      if (dto.kind !== undefined) data.kind = dto.kind;
      if (dto.color !== undefined) data.color = dto.color;
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      const target = dto.targetMinutes ?? s.targetMinutes;
      const warn = dto.warnMinutes ?? s.warnMinutes;
      this.checkMinutes(target, warn);
      data.targetMinutes = target;
      data.warnMinutes = warn;
      if (dto.archived === true && !s.archivedAt) {
        data.archivedAt = new Date();
        data.isDefault = false;
      } else if (dto.archived === false && s.archivedAt) {
        await this.uniqueName(tx, s.businessId, (dto.name ?? s.name), s.id);
        data.archivedAt = null;
      }
      if (dto.isDefault === true) {
        if (data.archivedAt || (s.archivedAt && dto.archived !== false)) throw bad('POS_STATION_ARCHIVED', tmsg('Arşivdeki istasyon varsayılan olamaz.'));
        await tx.posStation.updateMany({ where: { businessId: s.businessId, isDefault: true, id: { not: s.id } }, data: { isDefault: false } });
        data.isDefault = true;
      } else if (dto.isDefault === false) data.isDefault = false;
      const row = await tx.posStation.update({ where: { id }, data });
      return stationView(row);
    });
  }

  /** Hazır set: eksik istasyonları ekler (aynı ad varsa dokunmaz); varsayılan yoksa setin varsayılanı. */
  seed(access: Access, dto: SeedStationsDto) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      const preset = STATION_PRESETS[dto.preset];
      const existing = await tx.posStation.findMany({ where: { businessId: dto.businessId, archivedAt: null } });
      const by = await actorName(tx, access);
      let hasDefault = existing.some((s) => s.isDefault);
      const max = await tx.posStation.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      let order = (max._max.sortOrder ?? -1) + 1;
      const created: string[] = [];
      for (const p of preset) {
        if (existing.some((s) => s.name.toLocaleLowerCase('tr') === p.name.toLocaleLowerCase('tr'))) continue;
        const isDefault = p.isDefault && !hasDefault;
        if (isDefault) hasDefault = true;
        const s = await tx.posStation.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: p.name, kind: p.kind, isDefault, sortOrder: order++, targetMinutes: p.kind === 'BAR' ? 5 : 15, warnMinutes: p.kind === 'BAR' ? 3 : 10, updatedByName: by } });
        created.push(s.name);
      }
      const rows = await tx.posStation.findMany({ where: { businessId: dto.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      return { created, stations: rows.map((s) => stationView(s)) };
    });
  }

  /** Kategori adından istasyon önerisi (var olan istasyon adıyla eşleşir) ve kategorinin şu anki yönlendirmesi. */
  suggestions(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const [cats, stations, routes] = await Promise.all([
        tx.posMenuCategory.findMany({ where: { businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, parentId: true } }),
        tx.posStation.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true } }),
        tx.posStationRoute.findMany({ where: { businessId, menuCategoryId: { not: null } }, select: { menuCategoryId: true, stationId: true } }),
      ]);
      return {
        categories: cats.map((c) => {
          const name = suggestStation(c.name);
          const match = stations.find((s) => s.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'));
          return { menuCategoryId: c.id, name: c.name, parentId: c.parentId, suggested: name, stationId: match?.id ?? null, current: routes.filter((r) => r.menuCategoryId === c.id && r.stationId).map((r) => r.stationId) };
        }),
      };
    });
  }

  routes(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const rows = await tx.posStationRoute.findMany({ where: { businessId }, orderBy: { createdAt: 'asc' } });
      const group = (key: 'menuItemId' | 'menuCategoryId') => {
        const m = new Map<string, { stationIds: string[]; printerIds: string[] }>();
        for (const r of rows) {
          const id = r[key];
          if (!id) continue;
          const g = m.get(id) ?? { stationIds: [], printerIds: [] };
          if (r.stationId) g.stationIds.push(r.stationId);
          if (r.printerId) g.printerIds.push(r.printerId);
          m.set(id, g);
        }
        return [...m].map(([id, g]) => ({ [key]: id, ...g }));
      };
      return { items: group('menuItemId'), categories: group('menuCategoryId') };
    });
  }

  /** Yönlendirmeleri yazar: listedeki her ürün/kategorinin kuralları yenisiyle değişir (boş liste: kuralı kaldır). */
  putRoutes(access: Access, dto: PutRoutesDto) {
    return this.db.run(access, async (tx) => {
      const businessId = dto.businessId;
      await this.business(tx, access, businessId);
      const entries = [...(dto.items ?? []).map((e) => ({ ...e, kind: 'item' as const, id: e.menuItemId })), ...(dto.categories ?? []).map((e) => ({ ...e, kind: 'category' as const, id: e.menuCategoryId }))];
      if (!entries.length) throw bad('POS_COMMAND_INVALID', tmsg('Yönlendirilecek ürün ya da kategori yok.'));
      const stationIds = [...new Set(entries.flatMap((e) => e.stationIds ?? []))];
      const printerIds = [...new Set(entries.flatMap((e) => e.printerIds ?? []))];
      const itemIds = entries.filter((e) => e.kind === 'item').map((e) => e.id);
      const catIds = entries.filter((e) => e.kind === 'category').map((e) => e.id);
      const [stations, printers, items, cats] = await Promise.all([
        tx.posStation.findMany({ where: { id: { in: stationIds }, businessId, archivedAt: null }, select: { id: true } }),
        tx.posPrinter.findMany({ where: { id: { in: printerIds }, archivedAt: null, branch: { businessId } }, select: { id: true } }),
        tx.posMenuItem.findMany({ where: { id: { in: itemIds }, businessId }, select: { id: true } }),
        tx.posMenuCategory.findMany({ where: { id: { in: catIds }, businessId }, select: { id: true } }),
      ]);
      if (stations.length !== stationIds.length) throw bad('POS_STATION_NOT_FOUND', tmsg('İstasyon bulunamadı (arşivde ya da başka işletmede).'));
      if (printers.length !== printerIds.length) throw bad('POS_PRINTER_NOT_FOUND', tmsg('Yazıcı bulunamadı (arşivde ya da başka işletmede).'));
      if (items.length !== new Set(itemIds).size) throw bad('POS_ITEM_NOT_FOUND', tmsg('Ürün bulunamadı.'));
      if (cats.length !== new Set(catIds).size) throw bad('POS_CATEGORY_NOT_FOUND', tmsg('Kategori bulunamadı.'));
      if (itemIds.length) await tx.posStationRoute.deleteMany({ where: { businessId, menuItemId: { in: itemIds } } });
      if (catIds.length) await tx.posStationRoute.deleteMany({ where: { businessId, menuCategoryId: { in: catIds } } });
      const data: Prisma.PosStationRouteCreateManyInput[] = [];
      for (const e of entries) {
        const target = e.kind === 'item' ? { menuItemId: e.id } : { menuCategoryId: e.id };
        for (const s of new Set(e.stationIds ?? [])) data.push({ accountId: access.accountId, businessId, stationId: s, ...target });
        for (const p of new Set(e.printerIds ?? [])) data.push({ accountId: access.accountId, businessId, printerId: p, ...target });
      }
      if (data.length) await tx.posStationRoute.createMany({ data });
      return { saved: data.length };
    });
  }
}
