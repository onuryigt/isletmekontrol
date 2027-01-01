/**
 * Şube kopyalama: var olan şubenin masa planı, kendi istasyonları, şube
 * fiyatları, istenirse ayarları (`branch-copy-settings`) ve seçilen ekibi yeni
 * şubeye tek işlemde taşınır. Kaynak şubeye
 * yazılmaz; ortada hata olursa hiçbir satır kalmaz.
 *
 * İşletme geneli kayıtlar (terminal profilleri, şubesiz istasyonlar, menü)
 * yeni şubede zaten geçerlidir, çoğaltılmaz. Yazıcı ve cihaz tanımları istenirse
 * taşınır; ağ adresi, eşleşme ve anahtar kaynakta kalır.
 *
 * Yeni şubede onay ya da kasa yönetimi yetkisi kazanan kişinin, kendisinin
 * seçmediği PIN'i kişi düzenlemedeki gibi kaldırılır (`pos/pin-authority`).
 */
import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access, type BranchRef } from '../access/access';
import { seesMember } from '../access/member-visibility';
import { afterBranchAdded } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { assertBranchCapacity, BILLING_PRICING, branchLimitOf, countActiveBranches } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { PrismaService, type Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { beginMemberChange, type MemberChange } from '../pos/member-change';
import { dropGivenPins } from '../pos/pin-authority';
import { runPinTx } from '../pos/pin-queue';
import { swapMap, swapsOf } from '../pos/revenue-centers/center-stations';
import { applyDuePrices } from '../pos/price-schedule';
import { actorName } from '../stock/stock-common';
import { shorten } from '../common/shorten';
import { copyDelivery, copyDevices, copyHours, copyReceipts, settingCounts } from './branch-copy-settings';
import { type CopyBranchDto, type CopyPart, DEFAULT_COPY_PARTS } from './dto';

/** Kişinin yeni şubeye bağlanmama nedeni ve ekranda gösterilecek açıklaması. */
const SKIP_REASONS = {
  NOT_FOUND: tmsg('Kişi bulunamadı ya da görme yetkiniz yok.'),
  INACTIVE: tmsg('Kişi etkin değil.'),
  OWNER: tmsg('Hesap sahibi zaten bütün şubeleri görür.'),
  SELF: tmsg('Kendi şubenizi değiştiremezsiniz.'),
  NOT_IN_SOURCE: tmsg('Kişi kopyalanan şubede çalışmıyor.'),
  ALREADY_COVERED: tmsg('Kişi işletmenin bütün şubelerine bağlı; yeni şubeyi kendiliğinden görür.'),
  NOT_MANAGEABLE: tmsg('Bu kişiyi yönetme yetkiniz yok.'),
  ROLE_EXCEEDS: tmsg('Kişinin yetkisi yeni şubede sizin yetkinizi aşıyor.'),
} as const;
type SkipReason = keyof typeof SKIP_REASONS;

const PERM = 'POS_MANAGE';
const STATION_NAME_MAX = 40;
const memberInclude = {
  user: { select: { fullName: true, email: true } },
  role: { include: { permissions: { select: { permission: true, scope: true } } } },
  units: { include: { branch: { select: { businessId: true } } } },
} satisfies Prisma.MembershipInclude;
type Member = Prisma.MembershipGetPayload<{ include: typeof memberInclude }>;
type Grant = { permission: string; scope: Member['role']['permissions'][number]['scope'] };
type Source = Prisma.BranchGetPayload<object>;

/** Bölüm ve istasyon listelerinin sırası; sıra numarası eşitse eklenme anı belirler. */
const LISTED = [{ sortOrder: 'asc' }, { createdAt: 'asc' }] satisfies { sortOrder?: 'asc'; createdAt?: 'asc' }[];
/** Tek komutta yazılan satırlara birer milisaniye arayla an verir ki eşit sırada kaynağın düzeni korunsun. */
const createdInOrder = () => {
  const start = Date.now();
  return (i: number) => new Date(start + i);
};

const key = (name: string) => name.trim().toLocaleLowerCase('tr');

@Injectable()
export class BranchCopyService {
  constructor(
    private readonly db: PrismaService,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
  ) {}

  /** Kopyalama formu: neler taşınır, kim seçilebilir, şube sınırında yer var mı. */
  async preview(access: Access, sourceId: string) {
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const source = await this.source(tx, access, sourceId);
      const branch = this.target(source);
      const canCopy = this.allowedParts(access, source);
      const where = { branchId: source.id };
      const areas = await tx.posArea.findMany({ where: { ...where, archivedAt: null }, select: { id: true } });
      const [tables, stations, prices, channelPrices, scheduledPrices, shared, active, limit, optionPrices, priceLists] = await Promise.all([
        tx.posTable.count({ where: { ...where, archivedAt: null, areaId: { in: areas.map((a) => a.id) } } }),
        tx.posStation.count({ where: { ...where, archivedAt: null } }),
        tx.posMenuItemPrice.count({ where }),
        tx.posChannelPrice.count({ where }),
        this.scheduledPrices(tx, source.id),
        this.shared(tx, source.businessId),
        countActiveBranches(tx),
        branchLimitOf(tx, access.accountId, this.pricing),
        tx.posOptionPrice.count({ where }),
        tx.posPriceListLink.count({ where: { ...where, OR: [{ areaId: null }, { areaId: { in: areas.map((a) => a.id) } }] } }),
      ]);
      const team = access.has('MEMBER_MANAGE')
        ? (await tx.membership.findMany({
            where: { units: { some: { OR: [{ branchId: source.id }, { businessId: source.businessId }] } } }, include: memberInclude, orderBy: { user: { fullName: 'asc' } },
          })).filter((m) => seesMember(access, m))
        : [];
      const grants = await this.extraGrants(tx, team.map((m) => m.id));
      const settings = await settingCounts(tx, source);
      return {
        source: { id: source.id, name: source.name, businessId: source.businessId },
        copies: { areas: areas.length, tables, stations, prices, channelPrices, ...(optionPrices ? { optionPrices } : {}), ...(priceLists ? { priceLists } : {}), ...settings },
        shared,
        /** İleri tarihli şube fiyatları taşınmaz: fiyat versiyonu yalnız kendi şubesinde geri alınabilir. */
        scheduledPrices,
        canCopy,
        capacity: { active, limit, full: limit !== null && active >= limit },
        members: team.map((m) => {
          const reason = this.skipReason(access, source, branch, m, grants.get(m.id) ?? []);
          return { membershipId: m.id, name: m.user.fullName, roleName: m.role.name, canCopy: !reason, reason, message: reason && t(lang, SKIP_REASONS[reason]) };
        }),
      };
    });
  }

  async copy(access: Access, sourceId: string, dto: CopyBranchDto) {
    const lang = await requestLanguage();
    const parts = new Set<CopyPart>(dto.parts ?? DEFAULT_COPY_PARTS);
    const memberIds = [...new Set((dto.memberIds ?? []).map((id) => id.toLowerCase()))].sort();
    const work = async (tx: Tx) => {
      // Kilit sırası: PIN → paket → kişiler → hesap. Kaynak şube beklemeden sonra okunur.
      const change = memberIds.length ? await beginMemberChange(tx, access.accountId, { ids: memberIds }) : null;
      const source = await this.source(tx, access, sourceId);
      if (source.archivedAt) throw new ConflictException({ statusCode: 409, code: 'BRANCH_ARCHIVED', message: tmsg('Arşivdeki şube kopyalanamaz. Önce şubeyi geri alın.') });
      const allowed = this.allowedParts(access, source);
      if ([...parts].some((p) => !allowed[p])) {
        throw new ForbiddenException({ statusCode: 403, code: 'BRANCH_COPY_FORBIDDEN', message: parts.has('HOURS') && !allowed.HOURS ? tmsg('Çalışma saatlerini taşımak için iki şubeyi de düzenleme yetkisi gerekir.') : tmsg('Masa planı, istasyon ve fiyatları taşımak için iki şubede de satış ekranı yönetme yetkisi gerekir.') });
      }
      // Kilit sırası: önce kişiler, sonra hesap (şube sınırı). Kişi düzenleyen istek kişiyi kilitleyip
      // işlem kaydı yazarken hesabı bekler; ters sıra iki isteği birbirine kilitlerdi.
      const members = await this.lockedMembers(tx, access, memberIds);
      // Zamanı gelmiş fiyat ancak menü okununca uygulanır; uygulanmadan kopyalansa yeni şube eski fiyatla açılırdı.
      if (parts.has('PRICES')) await applyDuePrices(tx, access.accountId, source.businessId);
      await assertBranchCapacity(tx, access.accountId, this.pricing);
      const siblings = await tx.branch.findMany({ where: { businessId: source.businessId, archivedAt: null }, select: { name: true } });
      // Yanıtı kaybolan ya da iki kez basılan istek ikinci şube açmasın.
      if (siblings.some((b) => key(b.name) === key(dto.name))) {
        throw new ConflictException({ statusCode: 409, code: 'BRANCH_NAME_TAKEN', message: tmsg('Bu işletmede "{ad}" adlı bir şube var. Başka bir ad yazın.', { ad: dto.name }) });
      }

      const { id, businessId } = this.target(source);
      const branch = await tx.branch.create({
        data: {
          id, accountId: access.accountId, businessId, name: dto.name, address: dto.address || null, city: dto.city, district: dto.district,
          latitude: dto.latitude, longitude: dto.longitude, geofenceRadiusM: dto.geofenceRadiusM,
          timezone: dto.timezone ?? source.timezone, dayCutoffHour: source.dayCutoffHour,
        },
      });
      const by = await actorName(tx, access);
      const floor = parts.has('FLOOR') ? await this.copyFloor(tx, source, branch, by) : { areas: 0, tables: 0, areaIds: new Map<string, string>(), centerIds: new Map<string, string>() };
      const kitchen = parts.has('STATIONS') ? await this.copyStations(tx, source, branch, by) : { stations: [], routes: 0, ids: new Map<string, string>() };
      await this.copyCenterStations(tx, floor.centerIds, kitchen.ids);
      const { areaIds, centerIds, ...floorCounts } = floor;
      const prices = parts.has('PRICES') ? await this.copyPrices(tx, source, branch, by, areaIds) : { prices: 0, channelPrices: 0 };
      const settings = {
        ...(parts.has('HOURS') ? await copyHours(tx, access, source, branch) : {}),
        ...(parts.has('RECEIPTS') ? await copyReceipts(tx, source, branch, by, kitchen.ids) : {}),
        ...(parts.has('DELIVERY') ? await copyDelivery(tx, source, branch) : {}),
        ...(parts.has('DEVICES') ? await copyDevices(tx, access, source, branch, by, { areas: areaIds, centers: centerIds, stations: kitchen.ids }) : {}),
      };
      const team = await this.copyTeam(tx, access, source, branch, members, memberIds, change);
      const copied = { ...floorCounts, stations: kitchen.stations.length, routes: kitchen.routes, ...prices, ...settings };
      await audit(tx, access, {
        action: 'branch.copied', entityType: 'Branch', entityId: branch.id,
        meta: { name: branch.name, sourceId: source.id, source: source.name, ...copied, members: team.added.length, skipped: team.skipped.length },
      });
      await afterBranchAdded(tx, access);
      return {
        branch, copied,
        shared: await this.shared(tx, source.businessId),
        scheduledPrices: parts.has('PRICES') ? await this.scheduledPrices(tx, source.id) : 0,
        stations: kitchen.stations,
        members: { added: team.added, skipped: team.skipped.map((s) => ({ ...s, message: t(lang, SKIP_REASONS[s.reason]) })) },
      };
    };
    // Kişi taşıyan kopyalama hesabın PIN sırasına girer; büyük planın süresi ikisinde de aynıdır.
    const opts = { timeoutMs: 20_000 };
    return memberIds.length ? runPinTx(this.db, access, work, opts) : this.db.run(access, work, opts);
  }

  /** Yeni şube kaynağın işletmesinde açılır; kimliği baştan belli ki yetki ona göre sınansın. */
  private target(source: Source): BranchRef {
    return { id: randomUUID(), businessId: source.businessId };
  }

  private async source(tx: Tx, access: Access, id: string) {
    const b = await tx.branch.findUnique({ where: { id } });
    if (!b || !access.coversBranch('BRANCH_VIEW', b)) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBusiness('BRANCH_CREATE', b.businessId)) throw new ForbiddenException('Bu işletmeye şube ekleme yetkiniz yok.');
    return b;
  }

  /** İstasyon yönlendirmesi ve fiş tasarımı işletme genelinde yönetilir, bu yüzden işletme yetkisi ister (istasyon ekranıyla aynı). */
  private allowedParts(access: Access, source: Source): Record<CopyPart, boolean> {
    const both = access.coversBranch(PERM, source) && access.coversBranch(PERM, this.target(source));
    const business = both && access.coversBusiness(PERM, source.businessId);
    const hours = access.coversBranch('BRANCH_UPDATE', source) && access.coversBranch('BRANCH_UPDATE', this.target(source));
    return { FLOOR: both, PRICES: both, STATIONS: business, HOURS: hours, RECEIPTS: business, DELIVERY: both, DEVICES: business };
  }

  private async shared(tx: Tx, businessId: string) {
    const [stations, profiles] = await Promise.all([
      tx.posStation.count({ where: { businessId, branchId: null, archivedAt: null } }),
      tx.posTerminalProfile.count({ where: { businessId, archivedAt: null } }),
    ]);
    return { stations, profiles };
  }

  private scheduledPrices(tx: Tx, branchId: string) {
    return tx.posMenuPriceSchedule.count({ where: { branchId, appliedAt: null, cancelledAt: null, effectiveFrom: { gt: new Date() } } });
  }

  private async copyFloor(tx: Tx, source: Source, branch: Source, by: string | null) {
    // Bölüm kilitliyken yerleşim kaydedilemez: yarısı eski yarısı yeni plan taşınmaz.
    await tx.$queryRaw`SELECT id FROM pos_areas WHERE account_id = ${source.accountId}::uuid AND branch_id = ${source.id}::uuid ORDER BY id FOR SHARE`;
    const nth = createdInOrder();
    const areas = await tx.posArea.findMany({ where: { branchId: source.id, archivedAt: null }, orderBy: LISTED, include: { tables: { where: { archivedAt: null } } } });
    const to = { accountId: source.accountId, branchId: branch.id };
    const ids = new Map(areas.map((a) => [a.id, randomUUID()]));
    const centers = await tx.posRevenueCenter.findMany({ where: { branchId: source.id, archivedAt: null }, orderBy: LISTED });
    const centerIds = new Map(centers.map((c) => [c.id, randomUUID()]));
    await tx.posRevenueCenter.createMany({ data: centers.map((c, i) => ({ ...to, id: centerIds.get(c.id)!, name: c.name, sortOrder: c.sortOrder, groupName: c.groupName, hiddenCategoryIds: c.hiddenCategoryIds, closedCurrencies: c.closedCurrencies, taxRates: c.taxRates as Prisma.InputJsonValue, ticketRules: c.ticketRules as Prisma.InputJsonValue, createdAt: nth(i) })) });
    const json = (v: Prisma.JsonValue) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
    await tx.posArea.createMany({
      data: areas.map((a, i) => ({
        ...to, createdAt: nth(i), id: ids.get(a.id)!, name: a.name, sortOrder: a.sortOrder, gridCols: a.gridCols, gridRows: a.gridRows, showPlan: a.showPlan,
        colorRules: json(a.colorRules), colorBase: a.colorBase, fixtures: json(a.fixtures), updatedByName: by,
        revenueCenterId: a.revenueCenterId && centerIds.get(a.revenueCenterId),
      })),
    });
    const tables = areas.flatMap((a) => a.tables);
    await tx.posTable.createMany({
      data: tables.map((x) => ({
        ...to, areaId: ids.get(x.areaId)!, name: x.name, shape: x.shape, x: x.x, y: x.y, w: x.w, h: x.h, rotation: x.rotation, seats: x.seats, sortOrder: x.sortOrder,
      })),
    });
    return { areas: areas.length, tables: tables.length, areaIds: ids, centerIds };
  }

  /**
   * Yalnız kaynağa özel istasyonlar ve onlara giden ürün/kategori
   * yönlendirmeleri. İstasyon adı işletmede tektir; kopyaya şubenin adı eklenir.
   */
  private async copyStations(tx: Tx, source: Source, branch: Source, by: string | null) {
    const stations = await tx.posStation.findMany({ where: { branchId: source.id, archivedAt: null }, orderBy: LISTED });
    if (!stations.length) return { stations: [], routes: 0, ids: new Map<string, string>() };
    const nth = createdInOrder();
    const taken = new Set((await tx.posStation.findMany({ where: { businessId: source.businessId, archivedAt: null }, select: { name: true } })).map((s) => key(s.name)));
    const plan = stations.map((s) => {
      const name = stationName(s.name, source.name, branch.name, taken);
      taken.add(key(name));
      return { s, id: randomUUID(), name };
    });
    await tx.posStation.createMany({
      data: plan.map(({ s, id, name }, i) => ({
        id, createdAt: nth(i), accountId: s.accountId, businessId: s.businessId, branchId: branch.id, name, kind: s.kind, color: s.color,
        targetMinutes: s.targetMinutes, warnMinutes: s.warnMinutes, isDefault: s.isDefault, sortOrder: s.sortOrder, updatedByName: by,
      })),
    });
    const newId = new Map(plan.map((p) => [p.s.id, p.id]));
    const routes = await tx.posStationRoute.findMany({ where: { stationId: { in: [...newId.keys()] } } });
    await tx.posStationRoute.createMany({
      data: routes.map((r) => ({ accountId: r.accountId, businessId: r.businessId, stationId: newId.get(r.stationId!)!, menuItemId: r.menuItemId, menuCategoryId: r.menuCategoryId })),
    });
    return { stations: plan.map((p) => ({ from: p.s.name, id: p.id, name: p.name })), routes: routes.length, ids: newId };
  }

  /** Merkezin kendi hazırlık yerleri: ortak istasyon aynı kalır, şubeye özel olan kopyasına döner; kopyalanmamışsa düşer. */
  private async copyCenterStations(tx: Tx, centerIds: Map<string, string>, stationIds: Map<string, string>) {
    const centers = await tx.posRevenueCenter.findMany({ where: { id: { in: [...centerIds.keys()] } }, select: { id: true, stationSwaps: true } });
    const rows = centers.map((c) => ({ id: centerIds.get(c.id)!, swaps: swapsOf(c.stationSwaps) })).filter((c) => c.swaps.length);
    if (!rows.length) return;
    const shared = new Set((await tx.posStation.findMany({ where: { id: { in: rows.flatMap((c) => c.swaps.flatMap((x) => [x.from, x.to])) }, branchId: null, archivedAt: null }, select: { id: true } })).map((x) => x.id));
    const here = (id: string) => stationIds.get(id) ?? (shared.has(id) ? id : undefined);
    for (const c of rows) {
      const swaps = c.swaps.flatMap((x) => {
        const from = here(x.from);
        const to = here(x.to);
        return from && to ? [{ from, to }] : [];
      });
      if (swaps.length) await tx.posRevenueCenter.update({ where: { id: c.id }, data: { stationSwaps: swapMap(swaps) } });
    }
  }

  /** Şubenin ürün fiyatı, KDV oranı, satışa kapalılığı, personel puanı, kanal ve seçenek fiyatları, ürün sırası, fiyat listesi bağları; binlerce satır tek komutta. */
  private async copyPrices(tx: Tx, source: Source, branch: Source, by: string | null, areaIds: Map<string, string>) {
    const now = new Date();
    const prices = await tx.$executeRaw`
      INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, staff_points, tax_rate_bp, updated_by_name, created_at, updated_at)
      SELECT gen_random_uuid(), p.account_id, p.item_id, ${branch.id}::uuid, p.price, p.available, p.staff_points, p.tax_rate_bp, ${by}, ${now}::timestamp, ${now}::timestamp
      FROM pos_menu_item_prices p WHERE p.account_id = ${source.accountId}::uuid AND p.branch_id = ${source.id}::uuid`;
    const channelPrices = await tx.$executeRaw`
      INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price, created_at)
      SELECT gen_random_uuid(), c.account_id, ${branch.id}::uuid, c.channel, c.target, c.price, ${now}::timestamp
      FROM pos_channel_prices c WHERE c.account_id = ${source.accountId}::uuid AND c.branch_id = ${source.id}::uuid`;
    const optionPrices = await tx.$executeRaw`
      INSERT INTO pos_option_prices (id, account_id, option_id, branch_id, price_delta, updated_by_name, created_at, updated_at)
      SELECT gen_random_uuid(), p.account_id, p.option_id, ${branch.id}::uuid, p.price_delta, ${by}, ${now}::timestamp, ${now}::timestamp
      FROM pos_option_prices p WHERE p.account_id = ${source.accountId}::uuid AND p.branch_id = ${source.id}::uuid`;
    // Kaynak şubede sorulmayan seçim grubu yenisinde de sorulmaz.
    await tx.$executeRaw`
      UPDATE pos_menu_item_option_groups SET hidden_branch_ids = array_append(hidden_branch_ids, ${branch.id}::uuid)
      WHERE account_id = ${source.accountId}::uuid AND ${source.id}::uuid = ANY(hidden_branch_ids) AND NOT ${branch.id}::uuid = ANY(hidden_branch_ids)`;
    const itemOrders = await tx.$executeRaw`
      INSERT INTO pos_branch_item_orders (id, account_id, branch_id, category_id, item_ids, updated_at)
      SELECT gen_random_uuid(), o.account_id, ${branch.id}::uuid, o.category_id, o.item_ids, ${now}::timestamp
      FROM pos_branch_item_orders o WHERE o.account_id = ${source.accountId}::uuid AND o.branch_id = ${source.id}::uuid`;
    const favorites = await tx.$executeRaw`
      INSERT INTO pos_branch_favorites (account_id, branch_id, item_id, favorite, updated_at)
      SELECT f.account_id, ${branch.id}::uuid, f.item_id, f.favorite, ${now}::timestamp
      FROM pos_branch_favorites f WHERE f.account_id = ${source.accountId}::uuid AND f.branch_id = ${source.id}::uuid`;
    // Bölümün listesi ancak bölüm de taşındıysa bağlanır.
    const linked = (await tx.posPriceListLink.findMany({ where: { branchId: source.id } })).filter((l) => !l.areaId || areaIds.has(l.areaId));
    if (linked.length) await tx.posPriceListLink.createMany({ data: linked.map((l) => ({ accountId: l.accountId, listId: l.listId, branchId: branch.id, areaId: l.areaId && areaIds.get(l.areaId)! })) });
    return { prices, channelPrices, ...(optionPrices ? { optionPrices } : {}), ...(itemOrders ? { itemOrders } : {}), ...(favorites ? { favorites } : {}), ...(linked.length ? { priceLists: linked.length } : {}) };
  }

  /** Kişiler kilitlenir, sonra okunur: rolü ya da birimi aynı anda değişen kişi eski yetkisiyle taşınmaz. NO KEY: kişinin süren satışı beklemez. */
  private async lockedMembers(tx: Tx, access: Access, ids: string[]): Promise<Member[]> {
    if (!ids.length) return [];
    await tx.$queryRaw`SELECT id FROM memberships WHERE account_id = ${access.accountId}::uuid AND id = ANY(${ids}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
    return tx.membership.findMany({ where: { id: { in: ids } }, include: memberInclude, orderBy: { user: { fullName: 'asc' } } });
  }

  /** Kişiye özel verilmiş, süresi dolmamış izinler. Geçici kaldırılan izin role geri döneceği için düşülmez. */
  private async extraGrants(tx: Tx, membershipIds: string[]) {
    const rows = membershipIds.length
      ? await tx.memberPermissionOverride.findMany({
          where: { membershipId: { in: membershipIds }, effect: 'GRANT', scope: { not: null }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          select: { membershipId: true, permission: true, scope: true },
        })
      : [];
    const out = new Map<string, Grant[]>();
    for (const r of rows) out.set(r.membershipId, [...(out.get(r.membershipId) ?? []), { permission: r.permission, scope: r.scope! }]);
    return out;
  }

  private skipReason(access: Access, source: BranchRef, target: BranchRef, m: Member, extra: Grant[]): SkipReason | null {
    if (!seesMember(access, m)) return 'NOT_FOUND';
    if (m.role.isOwner) return 'OWNER';
    if (m.id === access.membershipId) return 'SELF';
    if (m.status !== 'ACTIVE') return 'INACTIVE';
    if (m.units.some((u) => u.businessId === source.businessId)) return 'ALREADY_COVERED';
    if (!m.units.some((u) => u.branchId === source.id)) return 'NOT_IN_SOURCE';
    // Kişi düzenlemeyle aynı kural: kişinin bütün birimlerini ve yeni şubeyi yönetebilmeli.
    if (!m.units.every((u) => access.coversUnit('MEMBER_MANAGE', u, u.branch?.businessId)) || !access.coversBranch('MEMBER_MANAGE', target)) return 'NOT_MANAGEABLE';
    if (!access.canGrantAt([...m.role.permissions, ...extra], target)) return 'ROLE_EXCEEDS';
    return null;
  }

  private async copyTeam(tx: Tx, access: Access, source: Source, branch: Source, members: Member[], ids: string[], change: MemberChange | null) {
    const grants = await this.extraGrants(tx, members.map((m) => m.id));
    const added: { membershipId: string; name: string; roleName: string; pinRemoved?: true }[] = [];
    const skipped: { membershipId: string; name: string | null; reason: SkipReason }[] = [];
    for (const m of members) {
      const reason = this.skipReason(access, source, branch, m, grants.get(m.id) ?? []);
      if (reason) {
        skipped.push({ membershipId: m.id, name: reason === 'NOT_FOUND' ? null : m.user.fullName, reason });
        continue;
      }
      added.push({ membershipId: m.id, name: m.user.fullName, roleName: m.role.name });
    }
    const known = new Set(members.map((m) => m.id));
    for (const id of ids) if (!known.has(id)) skipped.push({ membershipId: id, name: null, reason: 'NOT_FOUND' });
    await tx.membershipUnit.createMany({ data: added.map((a) => ({ accountId: access.accountId, membershipId: a.membershipId, branchId: branch.id })) });
    // Yalnız eklenenler: atlanan kişinin PIN'ine dokunulmaz. Şube eklemek satış yetkisi yitirtmez, kurye vardiyası sorulmaz.
    const removed = new Set(change ? await dropGivenPins(tx, access.accountId, change.authority, { ids: added.map((a) => a.membershipId) }) : []);
    const emails = new Map(members.map((m) => [m.id, m.user.email]));
    for (const a of added) {
      if (removed.has(a.membershipId)) a.pinRemoved = true;
      await audit(tx, access, {
        action: 'member.updated', entityType: 'Membership', entityId: a.membershipId,
        meta: { email: emails.get(a.membershipId), unitsChanged: true, branch: branch.name, ...(a.pinRemoved ? { pinRemoved: true } : {}) },
      });
    }
    return { added, skipped };
  }
}

const clip = (text: string, max: number) => shorten(text, max).trim();
const short = (branch: string) => clip(branch, 18);

/** "Bar" → "Bar (Moda)"; kopyanın kopyasında eski şubenin eki düşer, ad sığmazsa kısalır, doluysa numara alır. */
export function stationName(name: string, source: string, branch: string, taken: ReadonlySet<string>): string {
  const old = ` (${short(source)})`;
  const base = name.endsWith(old) && name.length > old.length ? name.slice(0, -old.length) : name;
  for (let n = 1; ; n++) {
    const suffix = ` (${short(branch)}${n > 1 ? ` ${n}` : ''})`;
    const next = clip(base, STATION_NAME_MAX - suffix.length) + suffix;
    if (!taken.has(key(next))) return next;
  }
}
