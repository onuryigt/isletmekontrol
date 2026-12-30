/**
 * Seçili ürünlerin alanlarını tek işlemde değiştirir. Kapsam kilitlidir:
 * şube verilmezse işletmenin ortak alanları, şube verilirse yalnız o şubenin
 * satış durumu ve KDV oranı değişir. Ön izleme ile kayıt aynı planı kurar; sayılar bu
 * yüzden aynıdır. Bir ürün bile kurala uymazsa hiçbiri değişmez.
 */
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { AuditEntry, auditMany } from '../audit/audit';
import { idList } from '../db/id-list';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { actorName } from '../stock/stock-common';
import { assertExpected, openBranch, openBusiness, selectedIds } from './bulk-selection';
import { BulkEditDto, BulkEditFieldsDto } from './catalog-bulk-edit.dto';
import { byItem } from './catalog-rows';
import { assertGroupLimit } from './item-groups';
import { applyBranchPrices, assertBranchTax } from './catalog.service';
import { PosEventsService } from './events.service';
import { trackMenu } from './menu-changes';
import { lockItems, pricedItems } from './price-writer';

const PERM = 'POS_MANAGE';
const LONG = { timeoutMs: 60_000 };
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

type Field = keyof BulkEditFieldsDto;
/** Ürünün doğrudan sütunları. */
const BRANCH_FIELDS: Field[] = ['available', 'branchTaxRateBp'];
const COLUMNS = ['active', 'favorite', 'courseNo', 'description'] as const;
type Column = (typeof COLUMNS)[number];
type Change = Record<string, { before: unknown; after: unknown }>;
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export interface BulkEditResult {
  scope: 'BUSINESS' | 'BRANCH';
  branchId: string | null;
  /** Seçime giren ürün; `changed` + `unchanged`. */
  selected: number;
  changed: number;
  unchanged: number;
  /** Alan başına değişecek ürün. */
  fields: Record<string, number>;
}

@Injectable()
export class PosCatalogBulkEditService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  async run(access: Access, dto: BulkEditDto, preview: boolean): Promise<BulkEditResult> {
    const { result, branches } = await this.db.run(access, (tx): Promise<{ result: BulkEditResult; branches: string[] }> => (dto.branchId ? this.branch(tx, access, dto, dto.branchId, preview) : this.business(tx, access, dto, preview)), LONG);
    // Kasa menüsü ancak kayıt kesinleşince yenilenir.
    if (branches.length) this.events.publish(branches, { type: 'menu' });
    return result;
  }

  private fields(set: BulkEditFieldsDto, branch: boolean): Field[] {
    const fields = (Object.keys(set) as Field[]).filter((f) => set[f] !== undefined);
    if (!fields.length) throw bad('POS_BULK_EMPTY', tmsg('Değiştirilecek alanı seçin.'));
    if (fields.some((f) => BRANCH_FIELDS.includes(f) !== branch)) {
      throw bad('POS_BULK_SCOPE', branch ? tmsg('Tek şubede yalnız satış durumu ve KDV oranı değişir; diğer alanlar işletme genelinde değişir.') : tmsg('Şubedeki satış durumu ve KDV oranı için şubeyi seçin.'));
    }
    return fields;
  }

  // ---- Tek şube ----

  private async branch(tx: Tx, access: Access, dto: BulkEditDto, branchId: string, preview: boolean) {
    await openBusiness(tx, dto.businessId);
    const branch = await openBranch(tx, access, dto.businessId, branchId);
    const fields = this.fields(dto.set, true);
    const { available, branchTaxRateBp: rate } = dto.set;
    if (rate != null) await assertBranchTax(tx, dto.businessId, rate);
    const scope = { accountId: access.accountId, businessId: dto.businessId };
    const ids = await selectedIds(tx, access.accountId, dto);
    const items = [...(await pricedItems(tx, scope, ids)).values()];
    const plan = items.map((item) => {
      const own = item.prices.find((p) => p.branchId === branchId);
      return { item, branchId, dto: {
        ...(available !== undefined && (own?.available ?? true) !== available ? { available } : {}),
        // Menü ürününün oranı bileşenlerinden gelir.
        ...(rate !== undefined && item.kind !== 'SET' && (own?.taxRateBp ?? null) !== rate ? { taxRateBp: rate } : {}),
      } };
    });
    const list = plan.filter((p) => Object.keys(p.dto).length);
    const n = (f: Field) => list.filter((p) => (f === 'available' ? 'available' : 'taxRateBp') in p.dto).length;
    const result = { scope: 'BRANCH' as const, branchId, selected: items.length, changed: list.length, unchanged: items.length - list.length, fields: Object.fromEntries(fields.map((f) => [f, n(f)])) };
    if (preview) return { result, branches: [] };
    assertExpected(dto.expected, list.length);
    if (list.length) await applyBranchPrices(tx, access, dto.businessId, list, await actorName(tx, access));
    return { result, branches: list.length ? [branch.id] : [] };
  }

  // ---- İşletme geneli ----

  private async business(tx: Tx, access: Access, dto: BulkEditDto, preview: boolean) {
    if (!access.coversBusiness(PERM, dto.businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
    await openBusiness(tx, dto.businessId);
    const fields = this.fields(dto.set, false);
    const set: BulkEditFieldsDto = { ...dto.set, ...(dto.set.description !== undefined ? { description: dto.set.description || null } : {}) };
    const ids = await selectedIds(tx, access.accountId, dto);
    if (!preview) await lockItems(tx, access.accountId, ids);
    const items = await tx.posMenuItem.findMany({ where: { businessId: dto.businessId, id: { in: ids } }, select: { id: true, name: true, kind: true, active: true, favorite: true, courseNo: true, description: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    const changes = new Map<string, Change>(items.map((i) => [i.id, {}]));
    const columns = COLUMNS.filter((c) => set[c] !== undefined);
    for (const i of items) for (const c of columns) if (i[c] !== set[c]) changes.get(i.id)![c] = { before: i[c], after: set[c] };
    const stations = set.stationIds ? await this.stations(tx, dto.businessId, ids, [...new Set(set.stationIds)], changes) : null;
    const groups = set.addGroupIds?.length || set.removeGroupIds?.length ? await this.groups(tx, dto.businessId, items, [...new Set(set.addGroupIds)], [...new Set(set.removeGroupIds)], changes) : null;

    const changed = items.filter((i) => Object.keys(changes.get(i.id)!).length);
    const n = (f: string) => changed.filter((i) => f in changes.get(i.id)!).length;
    const result = { scope: 'BUSINESS' as const, branchId: null, selected: items.length, changed: changed.length, unchanged: items.length - changed.length, fields: Object.fromEntries(fields.map((f) => [f, n(f)])) };
    if (preview) return { result, branches: [] };
    assertExpected(dto.expected, changed.length);
    if (!changed.length) return { result, branches: [] };

    await this.writeColumns(tx, access, dto.businessId, changed.map((i) => i.id), columns, set);
    await stations?.write(access.accountId);
    await groups?.write(access.accountId);
    await auditMany(tx, access, changed.map((i): AuditEntry => ({ action: 'pos.item_updated', entityType: 'PosMenuItem', entityId: i.id, meta: { name: i.name, bulk: 'edit', changes: changes.get(i.id) } })));
    const branches = await tx.branch.findMany({ where: { businessId: dto.businessId, archivedAt: null }, select: { id: true } });
    return { result, branches: branches.map((b) => b.id) };
  }

  private async writeColumns(tx: Tx, access: Access, businessId: string, ids: string[], columns: Column[], set: BulkEditFieldsDto) {
    const sql: Record<Column, () => Prisma.Sql> = {
      active: () => Prisma.sql`active = ${set.active}`,
      favorite: () => Prisma.sql`favorite = ${set.favorite}`,
      courseNo: () => Prisma.sql`course_no = ${set.courseNo ?? null}::int`,
      description: () => Prisma.sql`description = ${set.description ?? null}::text`,
    };
    const name = await actorName(tx, access);
    const sets = [...columns.map((c) => sql[c]()), Prisma.sql`updated_by_name = ${name}`, Prisma.sql`updated_at = ${new Date()}::timestamp`];
    const write = () => tx.$executeRaw(Prisma.sql`UPDATE pos_menu_items i SET ${Prisma.join(sets)} FROM ${idList(ids)} WHERE i.id = w.id AND i.account_id = ${access.accountId}::uuid AND i.business_id = ${businessId}::uuid`);
    if (columns.includes('active')) await trackMenu(tx, { accountId: access.accountId, businessId }, { id: access.membershipId, name }, ids, write);
    else await write();
  }

  /** Ürünün kendi istasyon yönlendirmesi (yazıcıya doğrudan yönlendirme kalır). */
  private async stations(tx: Tx, businessId: string, ids: string[], stationIds: string[], changes: Map<string, Change>) {
    const known = await tx.posStation.count({ where: { id: { in: stationIds }, businessId, archivedAt: null } });
    if (known !== stationIds.length) throw bad('POS_STATION_NOT_FOUND', tmsg('İstasyon bulunamadı (arşivde ya da başka işletmede).'));
    const rows = await tx.posStationRoute.findMany({ where: { businessId, menuItemId: { in: ids }, stationId: { not: null } }, select: { menuItemId: true, stationId: true } });
    const of = byItem(rows.map((r) => ({ itemId: r.menuItemId!, stationId: r.stationId! })));
    const target = ids.filter((id) => {
      const before = [...new Set(of(id).map((r) => r.stationId))];
      if (sameSet(before, stationIds)) return false;
      changes.get(id)!.stationIds = { before, after: stationIds };
      return true;
    });
    return {
      write: async (accountId: string) => {
        if (!target.length) return;
        await tx.posStationRoute.deleteMany({ where: { businessId, menuItemId: { in: target }, stationId: { not: null } } });
        if (stationIds.length) await insertRows(target.flatMap((menuItemId) => stationIds.map((stationId) => ({ accountId, businessId, menuItemId, stationId }))), (data) => tx.posStationRoute.createMany({ data }));
      },
    };
  }

  /** Seçim grubu ekleme (ürünün sırasının sonuna) ve çıkarma. */
  private async groups(tx: Tx, businessId: string, items: { id: string; name: string; kind: string }[], add: string[], remove: string[], changes: Map<string, Change>) {
    if (add.some((g) => remove.includes(g))) throw bad('POS_OPTIONS_INVALID', tmsg('Aynı seçim grubu hem eklenip hem çıkarılamaz.'));
    const groups = await tx.posOptionGroup.findMany({ where: { id: { in: [...add, ...remove] }, businessId }, select: { id: true, archivedAt: true, options: { select: { id: true } } } });
    if (groups.length !== add.length + remove.length || groups.some((g) => g.archivedAt && add.includes(g.id))) throw bad('POS_OPTIONS_INVALID', tmsg('Seçim grubu bulunamadı.'));
    const set = add.length ? items.find((i) => i.kind === 'SET') : undefined;
    if (set) throw bad('POS_OPTIONS_INVALID', tmsg('{name} menü ürünü: seçim grubu bileşenlerine bağlanır.', { name: set.name }));
    const links = byItem(await tx.posMenuItemOptionGroup.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, orderBy: { sortOrder: 'asc' }, select: { itemId: true, groupId: true, sortOrder: true, showWhenOptionIds: true } }));
    const gone = new Set(groups.filter((g) => remove.includes(g.id)).flatMap((g) => g.options.map((o) => o.id)));
    const created: { itemId: string; groupId: string; sortOrder: number }[] = [];
    const dropped: string[] = [];
    for (const i of items) {
      const own = links(i.id);
      const before = own.map((l) => l.groupId);
      const kept = own.filter((l) => !remove.includes(l.groupId));
      const extra = add.filter((g) => !before.includes(g));
      if (kept.length === own.length && !extra.length) continue;
      const broken = kept.length < own.length && kept.some((l) => l.showWhenOptionIds.some((o) => gone.has(o)));
      if (broken) throw bad('POS_GROUP_CONDITION', tmsg('{name}: başka bir grubun koşulu bu gruba bağlı; önce ürünün koşulunu kaldırın.', { name: i.name }));
      assertGroupLimit(i.name, own.length, kept.length + extra.length);
      const last = Math.max(-1, ...own.map((l) => l.sortOrder));
      extra.forEach((groupId, n) => created.push({ itemId: i.id, groupId, sortOrder: last + 1 + n }));
      if (kept.length < own.length) dropped.push(i.id);
      const change = { before, after: [...kept.map((l) => l.groupId), ...extra] };
      if (extra.length) changes.get(i.id)!.addGroupIds = change;
      if (kept.length < own.length) changes.get(i.id)!.removeGroupIds = change;
    }
    return {
      write: async (accountId: string) => {
        if (dropped.length) await tx.posMenuItemOptionGroup.deleteMany({ where: { groupId: { in: remove }, itemId: { in: dropped } } });
        await insertRows(created.map((c) => ({ ...c, accountId })), (data) => tx.posMenuItemOptionGroup.createMany({ data }));
      },
    };
  }
}

/** Ürün × istasyon/grup çarpımı tek sorgunun değişken sınırını aşabilir. */
export async function insertRows<T>(rows: T[], write: (part: T[]) => Promise<unknown>, size = 5_000) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}
