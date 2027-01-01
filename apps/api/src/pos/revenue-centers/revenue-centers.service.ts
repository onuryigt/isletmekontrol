/** Gelir merkezleri (docs/sozlesme/gelir-merkezi.md): şube içindeki bar, bahçe gibi ayrı satış yerleri. */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PosRevenueCenter } from '@prisma/client';

import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { coveredBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { branchStaff } from '../discount-staff';
import { PosEventsService } from '../events.service';
import { knownTaxRates } from '../custom-item';
import { CENTER_RULE_KEYS, CENTER_RULES, rulesOf } from './center-rules';
import { swapMap, swapsOf } from './center-stations';
import { taxMap, taxesOf } from './center-taxes';
import type { CenterRulesDto, CenterTaxDto, CreateRevenueCenterDto, StationSwapDto, UpdateRevenueCenterDto } from './revenue-centers.dto';

const MAX_CENTERS = 30;
const ORDER = [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }];
const fold = (name: string) => name.trim().toLocaleLowerCase('tr');
// Ekleme, kaldırma ve bağlama aynı kilitle sıralanır: kaldırılan merkeze bölüm ya da cihaz bağlanmaz.
const lock = (tx: Tx, branchId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-gelir-merkezi:' + branchId},0))`;
const centersOf = (tx: Tx, branchId: string) => tx.posRevenueCenter.findMany({ where: { branchId, archivedAt: null }, orderBy: ORDER });
/** Şubede kullanılan hazırlık yerleri: işletmenin ortak istasyonları ve şubeye özel olanlar. */
const stationsOf = (tx: Tx, businessId: string, branchId: string) =>
  tx.posStation.findMany({ where: { businessId, archivedAt: null, OR: [{ branchId: null }, { branchId }] }, orderBy: ORDER, select: { id: true, name: true } });

/** Bölüme ya da cihaza bağlanacak merkez; bu şubenin kullanımdaki merkezi olmalıdır. */
export async function centerFor(tx: Tx, branchId: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  await lock(tx, branchId);
  if (!(await centersOf(tx, branchId)).some((c) => c.id === id)) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_REVENUE_CENTER_INVALID', message: tmsg('Gelir merkezi bu şubede bulunamadı.') });
  }
  return id;
}

@Injectable()
export class RevenueCentersService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  list(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      // `people` alanı sunucunun kişi bağını desteklediğini de söyler.
      const people = await branchStaff(tx, { branchId, businessId: branch.businessId });
      // `categories` alanı sunucunun merkeze özel menüyü desteklediğini de söyler.
      const categories = await tx.posMenuCategory.findMany({ where: { businessId: branch.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, parentId: true } });
      // `stations` (şubede kullanılan hazırlık yerleri) sunucunun merkeze özel hazırlık yerini desteklediğini de söyler.
      const stations = await stationsOf(tx, branch.businessId, branchId);
      // `currencies` (kasada kabul edilen dövizler) sunucunun merkeze özel dövizi desteklediğini de söyler.
      const currencies = (await tx.posCurrencyRate.findMany({ where: { businessId: branch.businessId, active: true }, orderBy: { code: 'asc' }, select: { code: true } })).map((r) => r.code);
      // `taxRates` (seçilebilecek KDV oranları) sunucunun merkeze özel oranı desteklediğini de söyler.
      const taxRates = await knownTaxRates(tx, branch.businessId);
      // `ticketRuleKeys` (merkezde seçilebilen kurallar) sunucunun merkeze özel kuralı desteklediğini de söyler.
      return { limit: MAX_CENTERS, ticketRuleKeys: CENTER_RULE_KEYS, taxRates, currencies, categories, stations, groups: await this.groups(tx, branch.businessId), people: people.map((p) => ({ id: p.membershipId, name: p.name })), centers: await this.views(tx, branchId) };
    });
  }

  create(access: Access, dto: CreateRevenueCenterDto) {
    return this.change(access, dto.branchId, async (tx, centers) => {
      this.freeName(centers, dto.name);
      if (centers.length >= MAX_CENTERS) throw new ConflictException({ statusCode: 409, code: 'REVENUE_CENTER_LIMIT', message: tmsg('Bir şubede en çok {sayi} gelir merkezi olabilir.', { sayi: MAX_CENTERS }) });
      const row = await tx.posRevenueCenter.create({ data: { accountId: access.accountId, branchId: dto.branchId, name: dto.name, sortOrder: (centers.at(-1)?.sortOrder ?? -1) + 1 } });
      await audit(tx, access, { action: 'pos.revenue_center_created', entityType: 'BRANCH', entityId: dto.branchId, meta: { centerId: row.id, name: row.name } });
      return this.one(tx, dto.branchId, row.id);
    });
  }

  async update(access: Access, id: string, dto: UpdateRevenueCenterDto) {
    const branchId = await this.branchOf(access, id);
    return this.change(access, branchId, async (tx, centers) => {
      const center = this.find(centers, id);
      if (dto.name !== undefined) this.freeName(centers.filter((c) => c.id !== id), dto.name);
      if (dto.memberIds) await this.setMembers(tx, access, center, dto.memberIds);
      if (dto.hiddenCategoryIds) await this.setMenu(tx, access, center, dto.hiddenCategoryIds);
      if (dto.stationSwaps) await this.setStations(tx, access, center, dto.stationSwaps);
      if (dto.taxRates) await this.setTaxes(tx, access, center, dto.taxRates);
      if (dto.ticketRules) await this.setRules(tx, access, center, dto.ticketRules);
      const groupName = dto.groupName === undefined ? undefined : await this.groupFor(tx, center, dto.groupName);
      await tx.posRevenueCenter.update({ where: { id }, data: { name: dto.name, sortOrder: dto.sortOrder, memberIds: dto.memberIds, hiddenCategoryIds: dto.hiddenCategoryIds, closedCurrencies: dto.closedCurrencies, stationSwaps: dto.stationSwaps && swapMap(dto.stationSwaps), taxRates: dto.taxRates && taxMap(dto.taxRates), ticketRules: dto.ticketRules && rulesOf(dto.ticketRules), groupName } });
      if (groupName !== undefined && groupName !== center.groupName)
        await audit(tx, access, { action: 'pos.revenue_center_grouped', entityType: 'BRANCH', entityId: branchId, meta: { centerId: id, name: center.name, groupBefore: center.groupName, groupAfter: groupName } });
      const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
      if (dto.closedCurrencies && !same(dto.closedCurrencies, center.closedCurrencies))
        await audit(tx, access, { action: 'pos.revenue_center_currencies_updated', entityType: 'BRANCH', entityId: branchId, meta: { centerId: id, name: center.name, before: center.closedCurrencies, after: dto.closedCurrencies } });
      if (dto.name !== undefined && dto.name !== center.name)
        await audit(tx, access, { action: 'pos.revenue_center_updated', entityType: 'BRANCH', entityId: branchId, meta: { centerId: id, before: center.name, after: dto.name } });
      return this.one(tx, branchId, id);
    });
  }

  /** İşletmenin merkez grupları; ekran öneri olarak gösterir. */
  private async groups(tx: Tx, businessId: string) {
    const branches = await tx.branch.findMany({ where: { businessId }, select: { id: true } });
    const rows = await tx.posRevenueCenter.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null, groupName: { not: null } }, distinct: ['groupName'], select: { groupName: true } });
    return rows.map((r) => r.groupName!).sort((a, b) => a.localeCompare(b, 'tr'));
  }

  /** Aynı grup farklı harflerle yazılırsa raporda ikiye bölünmesin: kayıtlı yazımı geçer. */
  private async groupFor(tx: Tx, center: PosRevenueCenter, name: string | null) {
    if (!name) return null;
    const { businessId } = await tx.branch.findUniqueOrThrow({ where: { id: center.branchId }, select: { businessId: true } });
    return (await this.groups(tx, businessId)).find((g) => fold(g) === fold(name)) ?? name;
  }

  /** Yeni eklenen kişi bu şubede çalışıyor olmalıdır; sonradan ayrılmış kayıtlı kişi listeyi kilitlemez. */
  private async setMembers(tx: Tx, access: Access, center: PosRevenueCenter, ids: string[]) {
    const added = ids.filter((x) => !center.memberIds.includes(x));
    const removed = center.memberIds.filter((x) => !ids.includes(x));
    if (!added.length && !removed.length) return;
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: center.branchId }, select: { businessId: true } });
    const staff = new Map((await branchStaff(tx, { branchId: center.branchId, businessId: branch.businessId })).map((p) => [p.membershipId, p.name]));
    if (added.some((x) => !staff.has(x))) throw new BadRequestException({ statusCode: 400, code: 'POS_REVENUE_CENTER_MEMBER_INVALID', message: tmsg('Seçilen kişi bu şubede çalışmıyor.') });
    await audit(tx, access, { action: 'pos.revenue_center_members_updated', entityType: 'BRANCH', entityId: center.branchId, meta: { centerId: center.id, name: center.name, addedMembers: added, removedMembers: removed } });
  }

  /** Yeni kapatılan kategori işletmenin menüsünde olmalıdır; sonradan silinmiş kayıtlı kategori listeyi kilitlemez. */
  private async setMenu(tx: Tx, access: Access, center: PosRevenueCenter, ids: string[]) {
    const closed = ids.filter((x) => !center.hiddenCategoryIds.includes(x));
    const opened = center.hiddenCategoryIds.filter((x) => !ids.includes(x));
    if (!closed.length && !opened.length) return;
    const { businessId } = await tx.branch.findUniqueOrThrow({ where: { id: center.branchId }, select: { businessId: true } });
    const names = new Map((await tx.posMenuCategory.findMany({ where: { businessId, id: { in: [...closed, ...opened] } }, select: { id: true, name: true, archivedAt: true } })).map((c) => [c.id, c]));
    if (closed.some((x) => !names.get(x) || names.get(x)!.archivedAt)) throw this.badCategory();
    const list = (rows: string[]) => rows.map((x) => names.get(x)?.name).filter((n): n is string => !!n);
    await audit(tx, access, { action: 'pos.revenue_center_menu_updated', entityType: 'BRANCH', entityId: center.branchId, meta: { centerId: center.id, name: center.name, closed: list(closed), opened: list(opened) } });
  }

  /** Yeni seçilen yerler bu şubede kullanımda olmalıdır; sonradan arşivlenmiş kayıtlı seçim listeyi kilitlemez. */
  private async setStations(tx: Tx, access: Access, center: PosRevenueCenter, rows: StationSwapDto[]) {
    const before = swapsOf(center.stationSwaps);
    const known = (r: StationSwapDto) => before.some((b) => b.from === r.from && b.to === r.to);
    const { businessId } = await tx.branch.findUniqueOrThrow({ where: { id: center.branchId }, select: { businessId: true } });
    const usable = new Set((await stationsOf(tx, businessId, center.branchId)).map((x) => x.id));
    if (new Set(rows.map((r) => r.from)).size !== rows.length || rows.some((r) => r.from === r.to || (!known(r) && (!usable.has(r.from) || !usable.has(r.to)))))
      throw new BadRequestException({ statusCode: 400, code: 'POS_REVENUE_CENTER_STATION_INVALID', message: tmsg('Hazırlık yeri seçimi geçersiz: her yer bir kez, bu şubede kullanılan başka bir yerle değiştirilebilir.') });
    if (rows.length === before.length && rows.every(known)) return;
    const names = new Map((await tx.posStation.findMany({ where: { businessId, id: { in: [...before, ...rows].flatMap((r) => [r.from, r.to]) } }, select: { id: true, name: true } })).map((x) => [x.id, x.name]));
    const list = (xs: StationSwapDto[]) => xs.map((r) => `${names.get(r.from) ?? '?'} → ${names.get(r.to) ?? '?'}`);
    await audit(tx, access, { action: 'pos.revenue_center_stations_updated', entityType: 'BRANCH', entityId: center.branchId, meta: { centerId: center.id, name: center.name, before: list(before), after: list(rows) } });
  }

  /** Yeni yazılan oran işletmede tanımlı, kategori menüde olmalıdır; sonradan silinmiş kayıtlı kategori listeyi kilitlemez. */
  private async setTaxes(tx: Tx, access: Access, center: PosRevenueCenter, rows: CenterTaxDto[]) {
    const before = taxesOf(center.taxRates);
    const added = rows.filter((r) => !before.some((b) => b.categoryId === r.categoryId && b.rateBp === r.rateBp));
    if (new Set(rows.map((r) => r.categoryId)).size !== rows.length) throw this.badCategory();
    if (!added.length && rows.length === before.length) return;
    const { businessId } = await tx.branch.findUniqueOrThrow({ where: { id: center.branchId }, select: { businessId: true } });
    const categories = new Map((await tx.posMenuCategory.findMany({ where: { businessId, id: { in: [...before, ...rows].map((r) => r.categoryId) } }, select: { id: true, name: true, archivedAt: true } })).map((c) => [c.id, c]));
    if (added.some((r) => !categories.get(r.categoryId) || categories.get(r.categoryId)!.archivedAt)) throw this.badCategory();
    const known = added.length ? await knownTaxRates(tx, businessId) : [];
    if (added.some((r) => !known.includes(r.rateBp))) throw new BadRequestException({ statusCode: 400, code: 'POS_TAX_RATE_INVALID', message: tmsg('Bu KDV oranı işletmede tanımlı değil.') });
    const list = (xs: CenterTaxDto[]) => xs.map((r) => `${categories.get(r.categoryId)?.name ?? '?'} %${r.rateBp / 100}`);
    await audit(tx, access, { action: 'pos.revenue_center_taxes_updated', entityType: 'BRANCH', entityId: center.branchId, meta: { centerId: center.id, name: center.name, before: list(before), after: list(rows) } });
  }

  private async setRules(tx: Tx, access: Access, center: PosRevenueCenter, rules: CenterRulesDto) {
    const list = (value: object | null) => { const own = rulesOf(value ?? {}); return CENTER_RULE_KEYS.flatMap((k) => (own[k] === undefined ? [] : [`${CENTER_RULES[k]}: ${own[k] ? 'Açık' : 'Kapalı'}`])); };
    const [before, after] = [list(center.ticketRules as object), list(rules)];
    if (before.join() === after.join()) return;
    await audit(tx, access, { action: 'pos.revenue_center_rules_updated', entityType: 'BRANCH', entityId: center.branchId, meta: { centerId: center.id, name: center.name, before, after } });
  }

  private badCategory() {
    return new BadRequestException({ statusCode: 400, code: 'POS_REVENUE_CENTER_CATEGORY_INVALID', message: tmsg('Seçilen kategori bu işletmenin menüsünde yok.') });
  }

  /** Merkez silinmez: eski satışları adıyla kalır, bölümleri ve cihazları merkezsiz olur. */
  async archive(access: Access, id: string) {
    const branchId = await this.branchOf(access, id);
    return this.change(access, branchId, async (tx, centers) => {
      const center = this.find(centers, id);
      const { areas, terminals } = await this.one(tx, branchId, id);
      await tx.posArea.updateMany({ where: { branchId, revenueCenterId: id }, data: { revenueCenterId: null } });
      await tx.posTerminal.updateMany({ where: { branchId, revenueCenterId: id }, data: { revenueCenterId: null } });
      await tx.posRevenueCenter.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, access, { action: 'pos.revenue_center_archived', entityType: 'BRANCH', entityId: branchId,
        meta: { centerId: id, name: center.name, areas: areas.map((a) => a.name), terminals: terminals.map((t) => t.name) } });
      return { ok: true };
    });
  }

  private async change<T>(access: Access, branchId: string, work: (tx: Tx, centers: PosRevenueCenter[]) => Promise<T>) {
    const result = await this.db.run(access, async (tx) => {
      await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      await lock(tx, branchId);
      return work(tx, await centersOf(tx, branchId));
    });
    this.events.publish(branchId, { type: 'floor' });
    // Kasa merkezin satmadığı kategorileri menü paketinden bilir.
    this.events.publish(branchId, { type: 'menu' });
    // Kesintide basılan mutfak fişinin yeri yazdırma paketindedir.
    this.events.publish(branchId, { type: 'settings' });
    return result;
  }

  private async branchOf(access: Access, id: string) {
    const row = await this.db.run(access, (tx) => tx.posRevenueCenter.findUnique({ where: { id }, select: { branchId: true } }));
    if (!row) throw this.missing();
    return row.branchId;
  }

  private missing() {
    return new NotFoundException({ statusCode: 404, code: 'REVENUE_CENTER_NOT_FOUND', message: tmsg('Gelir merkezi bu şubede bulunamadı.') });
  }

  private find(centers: PosRevenueCenter[], id: string) {
    const center = centers.find((c) => c.id === id);
    if (!center) throw this.missing();
    return center;
  }

  private freeName(others: PosRevenueCenter[], name: string) {
    if (others.some((c) => fold(c.name) === fold(name))) throw new ConflictException({ statusCode: 409, code: 'REVENUE_CENTER_NAME_TAKEN', message: tmsg('Bu şubede aynı adlı bir gelir merkezi var.') });
  }

  private async one(tx: Tx, branchId: string, id: string) {
    return (await this.views(tx, branchId)).find((c) => c.id === id)!;
  }

  private async views(tx: Tx, branchId: string) {
    const select = { id: true, name: true, revenueCenterId: true };
    const centers = await centersOf(tx, branchId);
    const [members, areas, terminals] = await Promise.all([
      tx.membership.findMany({ where: { id: { in: [...new Set(centers.flatMap((c) => c.memberIds))] }, status: 'ACTIVE' }, select: { id: true, user: { select: { fullName: true } } } }),
      tx.posArea.findMany({ where: { branchId, archivedAt: null, revenueCenterId: { not: null } }, orderBy: ORDER, select }),
      tx.posTerminal.findMany({ where: { branchId, revokedAt: null, revenueCenterId: { not: null } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select }),
    ]);
    const linked = (rows: typeof areas, id: string) => rows.filter((r) => r.revenueCenterId === id).map((r) => ({ id: r.id, name: r.name }));
    return centers.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder, groupName: c.groupName, hiddenCategoryIds: c.hiddenCategoryIds, closedCurrencies: c.closedCurrencies, stationSwaps: swapsOf(c.stationSwaps), taxRates: taxesOf(c.taxRates), ticketRules: rulesOf(c.ticketRules), areas: linked(areas, c.id), terminals: linked(terminals, c.id),
      members: members.filter((m) => c.memberIds.includes(m.id)).map((m) => ({ id: m.id, name: m.user.fullName })).sort((a, b) => a.name.localeCompare(b.name, 'tr')) }));
  }
}
