/**
 * POS-3: salon yönetimi (panel, POS_MANAGE şube kapsamında): bölümler, ızgara,
 * renk zamanlayıcısı, kroki/liste anahtarı ve masa yerleşimi.
 *
 * Yerleşim bölüm başına tek seferde kaydedilir (`PUT /pos/areas/:id/layout`):
 * istemci bildiği `layoutVersion`'ı gönderir; iki yönetici aynı anda
 * kaydederse ikincisi 409 POS_LAYOUT_VERSION alır. Listede olmayan masa
 * arşivlenir (açık adisyonu varsa 409 POS_TABLE_HAS_OPEN, rezervasyonu varsa sorulur). Masalar ızgara
 * dışına taşamaz, üst üste binemez; ad şubede tekildir.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { loadBranch } from '../workforce/workplace';
import { PosEventsService } from './events.service';
import { AREA_TABLES_MAX, AreaOrderDto, BulkTablesDto, CreateAreaDto, FIXTURE_KINDS, LayoutFixtureDto, LayoutTableDto, SaveLayoutDto, TableOrderDto, UpdateAreaDto, UpdateTableDto } from './pos3.dto';
import { effectiveSettings, normalizeColorRules, SettingsError, type ColorRule } from './settings';
import { tmsg } from '../i18n/msg';
import { escapeLike } from '../db/tr-search';
import { assertNoReservation } from './reservations/holds';
import { centerFor } from './revenue-centers/revenue-centers.service';

const PERM = 'POS_MANAGE';

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });

/** Döndürülmüş masanın ızgarada kapladığı alan. */
export function footprint(t: { x: number; y: number; w: number; h: number; rotation: number }) {
  const turned = t.rotation === 90 || t.rotation === 270;
  return { x: t.x, y: t.y, w: turned ? t.h : t.w, h: turned ? t.w : t.h };
}

/**
 * Ad karşılaştırma anahtarları: Türkçe küçük harf ve veritabanının tekil
 * dizinindeki `lower()` karşılığı. İkisinden biri eşleşirse ad aynı sayılır
 * (ör. "MASI" ile "masi": Türkçede farklı, dizinde aynı).
 */
export const nameKeys = (name: string) => {
  const n = name.trim();
  return [n.toLocaleLowerCase('tr'), n.toLowerCase()];
};

const overlaps = (a: ReturnType<typeof footprint>, b: ReturnType<typeof footprint>) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Yerleşim denetimi (saf): ızgara sınırı, masa çakışması, ad tekilliği. Hata mesajı ya da null. */
export function layoutProblem(grid: { cols: number; rows: number }, tables: { name: string; x: number; y: number; w: number; h: number; rotation: number }[], fixtures: { x: number; y: number; w: number; h: number; rotation: number }[] = []): string | null {
  const names = new Set<string>();
  const boxes: { name: string; f: ReturnType<typeof footprint> }[] = [];
  for (const t of tables) {
    const keys = nameKeys(t.name);
    if (keys.some((k) => names.has(k))) return `"${t.name}" adı iki masada kullanılmış.`;
    keys.forEach((k) => names.add(k));
    const f = footprint(t);
    if (f.x + f.w > grid.cols || f.y + f.h > grid.rows) return tmsg('"{name}" ızgaranın dışına taşıyor.', { name: t.name });
    const hit = boxes.find((b) => overlaps(b.f, f));
    if (hit) return tmsg('"{name}" ile "{other}" üst üste geliyor.', { name: t.name, other: hit.name });
    boxes.push({ name: t.name, f });
  }
  for (const x of fixtures) {
    const f = footprint(x);
    if (f.x + f.w > grid.cols || f.y + f.h > grid.rows) return tmsg('Bir aksesuar ızgaranın dışına taşıyor.');
  }
  return null;
}

/** Ekranda görünen aksesuar adı (yazı aksesuarında yazının kendisi). */
const FIXTURE_NAME: Record<(typeof FIXTURE_KINDS)[number], string> = {
  UMBRELLA: 'Şemsiye', CASHIER: 'Kasa', DOOR_OPEN: 'Kapı (açık)', POOL: 'Havuz', EXTINGUISHER: 'Yangın söndürücü', DOOR_CLOSED: 'Kapı (kapalı)', PALLET: 'Palet',
  DIVIDER_H: 'Bölücü (yatay)', DIVIDER_V: 'Bölücü (dikey)', WC: 'Tuvalet', BAR: 'Bar', KITCHEN: 'Mutfak', PLANT: 'Bitki', STAIRS: 'Merdiven', WINDOW: 'Pencere', LABEL: 'Yazı',
};
export const fixtureName = (f: { kind: string; label?: string | null }) => f.label?.trim() || FIXTURE_NAME[f.kind as keyof typeof FIXTURE_NAME] || 'Aksesuar';

/**
 * Aksesuar–masa çakışması (C·P3-04): aksesuar bir masanın üstüne binemez
 * (satış ekranında masa kartı aksesuarın altında kalıp dokunulamaz olur).
 * Hata mesajı ya da null; tasarımcı aynı kuralla canlı uyarı gösterir.
 */
export function fixtureClash(tables: { name: string; x: number; y: number; w: number; h: number; rotation: number }[], fixtures: { kind: string; label?: string | null; x: number; y: number; w: number; h: number; rotation: number }[]): string | null {
  for (const x of fixtures) {
    const f = footprint(x);
    const hit = tables.find((t) => overlaps(footprint(t), f));
    if (hit) return tmsg('"{fixture}" aksesuarı "{name}" masasının üstüne biniyor.', { fixture: fixtureName(x), name: hit.name });
  }
  return null;
}

/** Izgarada w×h boş hücre bulur (soldan sağa, yukarıdan aşağı). */
export function freeSpot(grid: { cols: number; rows: number }, taken: ReturnType<typeof footprint>[], w = 1, h = 1) {
  for (let y = 0; y + h <= grid.rows; y++) {
    for (let x = 0; x + w <= grid.cols; x++) {
      const f = { x, y, w, h };
      if (!taken.some((t) => overlaps(t, f))) return f;
    }
  }
  return null;
}

type AreaRow = Prisma.PosAreaGetPayload<{ include: { tables: true } }>;

export function readFixtures(raw: unknown): LayoutFixtureDto[] {
  return Array.isArray(raw) ? (raw as LayoutFixtureDto[]) : [];
}

export function readRules(raw: unknown): ColorRule[] | null {
  if (!Array.isArray(raw)) return null;
  try {
    return normalizeColorRules(raw);
  } catch {
    return null;
  }
}

@Injectable()
export class PosFloorAdminService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private async branch(tx: Tx, access: Access, branchId: string) {
    const b = await loadBranch(tx, branchId, { active: true });
    if (!access.coversBranch(PERM, b)) throw new ForbiddenException('Bu şubenin salonunu yönetme yetkiniz yok.');
    return b;
  }

  private async area(tx: Tx, access: Access, id: string): Promise<AreaRow & { businessId: string }> {
    const a = await tx.posArea.findUnique({ where: { id }, include: { tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } } });
    if (!a) throw new NotFoundException('Bölüm bulunamadı.');
    const b = await this.branch(tx, access, a.branchId);
    return { ...a, businessId: b.businessId };
  }

  /** Açılış ve taşıma işlemleriyle aynı sırada kilitle. Sayımdan sonra adisyon açılamasın. */
  private async lockForArchive(tx: Tx, tables: { id: string }[]) {
    for (const id of tables.map(t => t.id).sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-table:${id}`}, 0))`;
    }
  }

  private async openCounts(tx: Tx, tableIds: string[]) {
    if (!tableIds.length) return new Map<string, number>();
    const rows = await tx.posTicket.groupBy({ by: ['tableId'], where: { tableId: { in: tableIds }, status: 'OPEN' }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.tableId!, r._count._all]));
  }

  private areaView(a: AreaRow, open: Map<string, number>, archivedTables?: { id: string; name: string; seats: number; archivedAt: Date | null }[]) {
    return {
      id: a.id,
      name: a.name,
      sortOrder: a.sortOrder,
      gridCols: a.gridCols,
      gridRows: a.gridRows,
      showPlan: a.showPlan,
      colorRules: readRules(a.colorRules),
      colorBase: readColorBase(a.colorBase),
      revenueCenterId: a.revenueCenterId,
      fixtures: readFixtures(a.fixtures),
      layoutVersion: a.layoutVersion,
      archived: !!a.archivedAt,
      updatedByName: a.updatedByName,
      updatedAt: a.updatedAt,
      tables: a.tables
        .filter((t) => !t.archivedAt)
        .map((t) => ({ id: t.id, name: t.name, shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation, seats: t.seats, openTickets: open.get(t.id) ?? 0, dirty: !!t.dirtyAt })),
      ...(archivedTables ? { archivedTables: archivedTables.map((t) => ({ id: t.id, name: t.name, seats: t.seats, archivedAt: t.archivedAt })) } : {}),
    };
  }

  /** Şubenin salonu: bölümler (sıralı), masalar ve işletmenin varsayılan renk kuralları. */
  plan(access: Access, branchId: string, archived = false, archivedTables = false) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, branchId);
      const [areas, settings, gone] = await Promise.all([
        tx.posArea.findMany({
          where: { branchId, ...(archived ? {} : { archivedAt: null }) },
          include: { tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        }),
        tx.posSettings.findUnique({ where: { businessId: b.businessId } }),
        archivedTables
          ? tx.posTable.findMany({ where: { branchId, archivedAt: { not: null } }, orderBy: [{ archivedAt: 'desc' }], select: { id: true, areaId: true, name: true, seats: true, archivedAt: true } })
          : Promise.resolve(null),
      ]);
      const open = await this.openCounts(tx, areas.flatMap((a) => a.tables.map((t) => t.id)));
      const eff = effectiveSettings({ business: settings?.settings }).values;
      return {
        branch: { id: b.id, name: b.name, businessId: b.businessId },
        defaultColorRules: eff.colorRules,
        defaultColorBase: eff.colorBase,
        areas: areas.map((a) => this.areaView(a, open, gone ? gone.filter((t) => t.areaId === a.id) : undefined)),
      };
    });
  }

  async createArea(access: Access, dto: CreateAreaDto) {
    const res = await this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, dto.branchId);
      await this.assertAreaName(tx, b.id, dto.name);
      // Yeni bölüm listenin başına gelir.
      const first = await tx.posArea.aggregate({ where: { branchId: b.id, archivedAt: null }, _min: { sortOrder: true } });
      const a = await tx.posArea.create({
        data: { accountId: access.accountId, branchId: b.id, name: dto.name, gridCols: dto.gridCols ?? 10, gridRows: dto.gridRows ?? 5, sortOrder: (first._min.sortOrder ?? 1) - 1, updatedByName: await actorName(tx, access) },
        include: { tables: true },
      });
      await audit(tx, access, { action: 'pos.area_created', entityType: 'PosArea', entityId: a.id, meta: { branchId: b.id, name: a.name } });
      return this.areaView(a, new Map());
    });
    this.events.publish(dto.branchId, { type: 'floor' });
    return res;
  }

  private async assertAreaName(tx: Tx, branchId: string, name: string, exceptId?: string) {
    const dup = await tx.posArea.findFirst({ where: { branchId, archivedAt: null, name: { equals: escapeLike(name.trim()), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (dup) throw bad('POS_AREA_NAME_TAKEN', tmsg('Bu şubede aynı adlı bir bölüm var.'));
  }

  async updateArea(access: Access, id: string, dto: UpdateAreaDto) {
    const res = await this.db.run(access, async (tx) => {
      if (dto.archived) await tx.$queryRaw`SELECT id FROM pos_areas WHERE account_id = ${access.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const a = await this.area(tx, access, id);
      const data: Prisma.PosAreaUncheckedUpdateInput = {};
      if (dto.revenueCenterId !== undefined) data.revenueCenterId = await centerFor(tx, a.branchId, dto.revenueCenterId);
      if (dto.name !== undefined && dto.name !== a.name) {
        await this.assertAreaName(tx, a.branchId, dto.name, a.id);
        data.name = dto.name;
      }
      const cols = dto.gridCols ?? a.gridCols;
      const rows = dto.gridRows ?? a.gridRows;
      if (cols !== a.gridCols || rows !== a.gridRows) {
        const problem = layoutProblem({ cols, rows }, a.tables, readFixtures(a.fixtures));
        if (problem) throw bad('POS_LAYOUT_OUT_OF_GRID', tmsg('Izgara küçültülemiyor: {problem} Önce masaları taşıyın.', { problem }));
        Object.assign(data, { gridCols: cols, gridRows: rows, layoutVersion: { increment: 1 } });
      }
      if (dto.showPlan !== undefined) data.showPlan = dto.showPlan;
      if (dto.colorBase !== undefined) data.colorBase = dto.colorBase;
      if (dto.colorRules !== undefined) {
        try {
          data.colorRules = dto.colorRules === null ? Prisma.DbNull : (normalizeColorRules(dto.colorRules) as unknown as Prisma.InputJsonValue);
        } catch (e) {
          if (e instanceof SettingsError) throw bad('POS_SETTINGS_INVALID', e.message);
          throw e;
        }
      }
      if (dto.archived !== undefined && dto.archived !== !!a.archivedAt) {
        if (dto.archived) {
          await this.lockForArchive(tx, a.tables);
          const open = await tx.posTicket.count({ where: { status: 'OPEN', table: { areaId: a.id } } });
          if (open) throw conflict('POS_AREA_HAS_OPEN', tmsg('Bu bölümde {open} açık adisyon var; kapanmadan arşivlenemez.', { open }));
          if (!dto.acceptReservations) await assertNoReservation(tx, a, a.tables);
          data.archivedAt = new Date();
        } else {
          await this.assertAreaName(tx, a.branchId, typeof data.name === 'string' ? data.name : a.name, a.id);
          data.archivedAt = null;
        }
      }
      data.updatedByName = await actorName(tx, access);
      const row = await tx.posArea.update({ where: { id }, data, include: { tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } } });
      await audit(tx, access, { action: 'pos.area_updated', entityType: 'PosArea', entityId: id, meta: { changes: Object.keys(dto).filter((k) => k !== 'acceptReservations') } });
      return { view: this.areaView(row, await this.openCounts(tx, row.tables.map((t) => t.id))), branchId: a.branchId };
    });
    this.events.publish(res.branchId, { type: 'floor' });
    if (dto.revenueCenterId !== undefined) {
      this.events.publish(res.branchId, { type: 'menu' });
      // Merkezin kendi hazırlık yeri yazdırma paketindedir.
      this.events.publish(res.branchId, { type: 'settings' });
    }
    return res.view;
  }

  async reorderAreas(access: Access, dto: AreaOrderDto) {
    await this.db.run(access, async (tx) => {
      await this.branch(tx, access, dto.branchId);
      const own = await tx.posArea.findMany({ where: { id: { in: dto.ids }, branchId: dto.branchId }, select: { id: true } });
      if (own.length !== new Set(dto.ids).size) throw bad('POS_COMMAND_INVALID', tmsg('Sıralamada bu şubeye ait olmayan bölüm var.'));
      for (const [i, id] of dto.ids.entries()) await tx.posArea.update({ where: { id }, data: { sortOrder: i } });
    });
    this.events.publish(dto.branchId, { type: 'floor' });
    return { ok: true };
  }

  async saveLayout(access: Access, id: string, dto: SaveLayoutDto) {
    const res = await this.db.run(access, async (tx) => {
      // Masanın geldiği bölüm de aşağıda yazılır; bölümler hep kimlik sırasıyla kilitlenir ki toplu masa ekleme ile karşılıklı beklenmesin.
      const tableIds = dto.tables.flatMap((t) => t.id ?? []);
      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM pos_areas WHERE account_id = ${access.accountId}::uuid
          AND (id = ${id}::uuid OR id IN (SELECT t.area_id FROM pos_tables t WHERE t.account_id = ${access.accountId}::uuid AND t.id = ANY(${tableIds}::uuid[])))
        ORDER BY id FOR UPDATE`);
      const a = await this.area(tx, access, id);
      if (a.archivedAt) throw bad('POS_AREA_ARCHIVED', tmsg('Bölüm arşivde; önce geri alın.'));
      if (dto.layoutVersion !== a.layoutVersion) {
        throw conflict('POS_LAYOUT_VERSION', tmsg('Bu bölümün yerleşimi başka biri tarafından değiştirildi. Güncel hali yükleyip yeniden deneyin.'), { layoutVersion: a.layoutVersion });
      }
      const problem = layoutProblem({ cols: a.gridCols, rows: a.gridRows }, dto.tables, dto.fixtures);
      if (problem) throw bad('POS_LAYOUT_INVALID', problem);
      if (new Set(dto.fixtures.map((f) => f.id)).size !== dto.fixtures.length) throw bad('POS_LAYOUT_INVALID', tmsg('Aksesuar kimliği tekrar ediyor.'));
      const clashText = fixtureClash(dto.tables, dto.fixtures);
      if (clashText) throw bad('POS_LAYOUT_FIXTURE_OVERLAP', clashText);

      // Verilen kimlikler bu şubenin masaları olmalı (başka bölümden taşıma serbest).
      const givenIds = dto.tables.map((t) => t.id).filter((x): x is string => !!x);
      const known = givenIds.length ? await tx.posTable.findMany({ where: { id: { in: givenIds } }, select: { id: true, branchId: true, archivedAt: true, areaId: true, seats: true } }) : [];
      if (known.length !== new Set(givenIds).size || known.some((k) => k.branchId !== a.branchId || k.archivedAt)) throw bad('POS_LAYOUT_INVALID', tmsg('Yerleşimde bu şubeye ait olmayan ya da arşivlenmiş masa var.'));

      // Şubede ad tekilliği (bu bölüm dışındaki masalarla).
      const others = await tx.posTable.findMany({ where: { branchId: a.branchId, archivedAt: null, areaId: { not: a.id }, id: { notIn: givenIds } }, select: { name: true } });
      const otherNames = new Set(others.flatMap((o) => nameKeys(o.name)));
      const clash = dto.tables.find((t) => nameKeys(t.name).some((k) => otherNames.has(k)));
      if (clash) throw bad('POS_TABLE_NAME_TAKEN', tmsg('"{name}" adı şubenin başka bir bölümünde kullanılıyor.', { name: clash.name }));

      // Listede olmayanlar arşivlenir (açık adisyon yoksa).
      const removed = a.tables.filter((t) => !givenIds.includes(t.id));
      await this.lockForArchive(tx, removed);
      const busy = await this.openCounts(tx, removed.map((t) => t.id));
      const blocked = removed.find((t) => busy.get(t.id));
      if (blocked) throw conflict('POS_TABLE_HAS_OPEN', tmsg('"{name}" masasında açık adisyon var; kaldırılamaz.', { name: blocked.name }));
      if (!dto.acceptReservations) await assertNoReservation(tx, a, removed);
      const now = new Date();
      if (removed.length) await tx.posTable.updateMany({ where: { id: { in: removed.map((t) => t.id) } }, data: { archivedAt: now } });
      // Ad değişimlerinde geçici çakışma olmasın: önce adlar geçici yapılır.
      if (givenIds.length) {
        for (const t of known) await tx.posTable.update({ where: { id: t.id }, data: { name: `~${t.id}` } });
      }
      // Sıra (D3-1): bu bölümün masaları sırasını korur (masa listesinden elle verilir);
      // yeni ya da başka bölümden gelen masa sona eklenir.
      const kept = new Map(a.tables.map((t) => [t.id, t.sortOrder]));
      let next = Math.max(-1, ...a.tables.filter((t) => givenIds.includes(t.id)).map((t) => t.sortOrder)) + 1;
      for (const t of dto.tables) {
        const sortOrder = t.id && kept.has(t.id) ? kept.get(t.id)! : next++;
        const data = { name: t.name.trim(), shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation, seats: t.seats, sortOrder, areaId: a.id };
        if (t.id) await tx.posTable.update({ where: { id: t.id }, data });
        else await tx.posTable.create({ data: { ...data, accountId: access.accountId, branchId: a.branchId } });
      }
      const row = await tx.posArea.update({
        where: { id },
        data: { fixtures: dto.fixtures as unknown as Prisma.InputJsonValue, layoutVersion: { increment: 1 }, updatedByName: await actorName(tx, access) },
        include: { tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
      });
      const movedFrom = [...new Set(known.filter((k) => k.areaId !== a.id).map((k) => k.areaId))];
      // Masa başka bölümden geldiyse o bölümün yerleşimi de değişti: eski yerleşimle kayıt masayı geri taşımasın.
      if (movedFrom.length) await tx.posArea.updateMany({ where: { id: { in: movedFrom } }, data: { layoutVersion: { increment: 1 } } });
      const moved = known.filter((k) => k.areaId !== a.id).length;
      const seats = known.filter((k) => dto.tables.some((t) => t.id === k.id && t.seats !== k.seats)).length;
      await audit(tx, access, { action: 'pos.layout_saved', entityType: 'PosArea', entityId: id, meta: { tables: dto.tables.length, fixtures: dto.fixtures.length, removed: removed.length, moved, ...(seats ? { seats } : {}) } });
      return { view: this.areaView(row, await this.openCounts(tx, row.tables.map((t) => t.id))), branchId: a.branchId };
    });
    this.events.publish(res.branchId, { type: 'floor' });
    return res.view;
  }

  /**
   * D3-1: bölümdeki masaların sırası. Liste bölümün bütün etkin masalarını
   * içermeli (eksik ya da fazla: 400); satış ekranında liste ve "Yerleşim
   * sırası" bu sırayla gelir.
   */
  async reorderTables(access: Access, id: string, dto: TableOrderDto) {
    const res = await this.db.run(access, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_areas WHERE account_id = ${access.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
      const a = await this.area(tx, access, id);
      if (a.archivedAt) throw bad('POS_AREA_ARCHIVED', tmsg('Bölüm arşivde; önce geri alın.'));
      const own = new Set(a.tables.map((t) => t.id));
      if (new Set(dto.ids).size !== dto.ids.length || dto.ids.length !== own.size || dto.ids.some((x) => !own.has(x))) {
        throw bad('POS_COMMAND_INVALID', tmsg('Sıralama bu bölümün bütün masalarını bir kez içermeli. Sayfayı yenileyip yeniden deneyin.'));
      }
      for (const [i, tid] of dto.ids.entries()) await tx.posTable.update({ where: { id: tid }, data: { sortOrder: i } });
      await tx.posArea.update({ where: { id }, data: { updatedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'pos.tables_reordered', entityType: 'PosArea', entityId: id, meta: { count: dto.ids.length } });
      return { branchId: a.branchId };
    });
    this.events.publish(res.branchId, { type: 'floor' });
    return { ok: true };
  }

  /**
   * D3-1: masayı arşivle ya da arşivden geri al. Geri alınan masa bölümünde
   * eski hücresine (boşsa) ya da ilk boş hücreye döner; şubede aynı adlı
   * etkin masa varsa 409 POS_TABLE_NAME_TAKEN. Arşivleme krokiden kaldırmakla
   * aynıdır (açık adisyon varken 409 POS_TABLE_HAS_OPEN).
   */
  async updateTable(access: Access, tableId: string, dto: UpdateTableDto) {
    const res = await this.db.run(access, async (tx) => {
      const t0 = await tx.posTable.findUnique({ where: { id: tableId }, select: { areaId: true } });
      if (!t0) throw new NotFoundException('Masa bulunamadı.');
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_areas WHERE account_id = ${access.accountId}::uuid AND id = ${t0.areaId}::uuid FOR UPDATE`);
      const a = await this.area(tx, access, t0.areaId);
      const t = await tx.posTable.findUniqueOrThrow({ where: { id: tableId } });
      if (t.areaId !== a.id) throw conflict('POS_LAYOUT_VERSION', tmsg('Masa başka bölüme taşındı. Sayfayı yenileyin.'));
      if (dto.archived === !!t.archivedAt) return { view: null, branchId: a.branchId, changed: false };
      if (dto.archived) {
        await this.lockForArchive(tx, [t]);
        const busy = await tx.posTicket.count({ where: { tableId, status: 'OPEN' } });
        if (busy) throw conflict('POS_TABLE_HAS_OPEN', tmsg('"{name}" masasında açık adisyon var; kaldırılamaz.', { name: t.name }));
        if (!dto.acceptReservations) await assertNoReservation(tx, a, [t]);
        await tx.posTable.update({ where: { id: tableId }, data: { archivedAt: new Date() } });
      } else {
        if (a.archivedAt) throw bad('POS_AREA_ARCHIVED', tmsg('Masanın bölümü arşivde; önce bölümü geri alın.'));
        const names = await tx.posTable.findMany({ where: { branchId: a.branchId, archivedAt: null }, select: { name: true } });
        const keys = new Set(names.flatMap((n) => nameKeys(n.name)));
        if (nameKeys(t.name).some((k) => keys.has(k))) {
          throw conflict('POS_TABLE_NAME_TAKEN', tmsg('Şubede "{name}" adlı etkin bir masa var. Önce o masanın adını değiştirin.', { name: t.name }));
        }
        const grid = { cols: a.gridCols, rows: a.gridRows };
        const taken = [...a.tables.map(footprint), ...readFixtures(a.fixtures).map(footprint)];
        const own = footprint(t);
        const fits = own.x + own.w <= grid.cols && own.y + own.h <= grid.rows && !taken.some((b) => overlaps(b, own));
        const spot = fits ? own : freeSpot(grid, taken, own.w, own.h) ?? freeSpot(grid, taken);
        if (!spot) throw bad('POS_LAYOUT_FULL', tmsg('Izgarada boş yer yok; ızgarayı büyütün ya da masaları sıkıştırın.'));
        const resized = spot.w !== own.w || spot.h !== own.h;
        const sortOrder = Math.max(-1, ...a.tables.map((x) => x.sortOrder)) + 1;
        await tx.posTable.update({ where: { id: tableId }, data: { archivedAt: null, dirtyAt: null, x: spot.x, y: spot.y, sortOrder, ...(resized ? { w: 1, h: 1, rotation: 0 } : {}) } });
      }
      const row = await tx.posArea.update({ where: { id: a.id }, data: { layoutVersion: { increment: 1 }, updatedByName: await actorName(tx, access) }, include: { tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } } });
      await audit(tx, access, { action: dto.archived ? 'pos.table_archived' : 'pos.table_restored', entityType: 'PosTable', entityId: tableId, meta: { name: t.name, areaId: a.id } });
      return { view: this.areaView(row, await this.openCounts(tx, row.tables.map((x) => x.id))), branchId: a.branchId, changed: true };
    });
    if (res.changed) this.events.publish(res.branchId, { type: 'floor', tableId });
    return res.view ?? { ok: true };
  }

  /** Toplu masa: adlar şubede kaldığı numaradan devam eder, ızgarada ilk boş hücrelere yerleşir. */
  async bulkTables(access: Access, id: string, dto: BulkTablesDto) {
    const res = await this.db.run(access, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_areas WHERE account_id = ${access.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
      const a = await this.area(tx, access, id);
      if (a.archivedAt) throw bad('POS_AREA_ARCHIVED', tmsg('Bölüm arşivde; önce geri alın.'));
      const prefix = dto.prefix?.trim() || 'Masa';
      const all = await tx.posTable.findMany({ where: { branchId: a.branchId, archivedAt: null }, select: { name: true } });
      const names = new Set(all.flatMap((t) => nameKeys(t.name)));
      const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(\\d+)$`, 'i');
      let n = Math.max(0, ...all.map((t) => Number(re.exec(t.name)?.[1] ?? 0)));
      // Aksesuarların altına masa düşmesin (aksesuar–masa çakışması kaydı bozardı).
      const taken = [...a.tables.map(footprint), ...readFixtures(a.fixtures).map(footprint)];
      const base = Math.max(-1, ...a.tables.map((t) => t.sortOrder)) + 1;
      const created: string[] = [];
      for (let i = 0; i < dto.count; i++) {
        const spot = a.tables.length + created.length < AREA_TABLES_MAX ? freeSpot({ cols: a.gridCols, rows: a.gridRows }, taken) : null;
        if (!spot) {
          if (!created.length) throw bad('POS_LAYOUT_FULL', tmsg('Izgarada boş yer yok; ızgarayı büyütün ya da masaları sıkıştırın.'));
          break;
        }
        let name: string;
        do name = `${prefix} ${++n}`;
        while (nameKeys(name).some((k) => names.has(k)));
        nameKeys(name).forEach((k) => names.add(k));
        taken.push(spot);
        await tx.posTable.create({ data: { accountId: access.accountId, branchId: a.branchId, areaId: a.id, name, x: spot.x, y: spot.y, w: 1, h: 1, seats: dto.seats ?? 4, sortOrder: base + i } });
        created.push(name);
      }
      const row = await tx.posArea.update({ where: { id }, data: { layoutVersion: { increment: 1 }, updatedByName: await actorName(tx, access) }, include: { tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } } });
      await audit(tx, access, { action: 'pos.tables_bulk', entityType: 'PosArea', entityId: id, meta: { count: created.length } });
      return { view: { ...this.areaView(row, await this.openCounts(tx, row.tables.map((t) => t.id))), created, requested: dto.count }, branchId: a.branchId };
    });
    this.events.publish(res.branchId, { type: 'floor' });
    return res.view;
  }
}

export type LayoutTable = LayoutTableDto;

export function readColorBase(raw: string | null | undefined): 'OPENED' | 'LAST_ORDER' | null {
  return raw === 'OPENED' || raw === 'LAST_ORDER' ? raw : null;
}
