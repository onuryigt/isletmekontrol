/**
 * Genel merkez ağ yönetimi (kapanış turu, k-ag): bölge ve alanlar, şube
 * formatı, şube profili ve durum geçmişi, bölge kırılımlı ciro, açılış
 * projeleri, ürün lansmanı ve şube hazırlığı, çok şubeye tek seferde görev.
 *
 * Yetki: okumak "Şubeleri gör" (BRANCH_VIEW) kapsamıyla; bölge, format ve
 * lansman tanımı hesap genelinde "Şube bilgilerini düzenle" (BRANCH_UPDATE,
 * hesap kapsamı) ister; şubeye özgü kayıtlar o şubeyi kapsayan
 * BRANCH_UPDATE ile değişir; toplu görev her hedef şubede TASK_MANAGE ister.
 * Tek işletmeli hesapta kapalıdır.
 */
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { requireBranches } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { comparable, one, storedCurrencies } from '../sales/currency';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PosEventsService } from '../pos/events.service';
import { type MenuActor, trackMenu } from '../pos/menu-changes';
import { lockItems } from '../pos/price-writer';
import { removeStockOuts } from '../pos/stock-out-locks';
import { hqOnly, isTaskHq } from '../workforce/task-approval';
import { newChecklist, readItemDefs } from '../workforce/task-model';
import { branchPeople, targetMembers } from '../workforce/task-targets';
import {
  DispatchDto,
  FormatDto,
  LaunchDto,
  OpeningProjectDto,
  OpeningStepDto,
  ProfileDto,
  RangeQueryDto,
  RegionDto,
  StatusDto,
  TargetDto,
  UpdateLaunchDto,
  UpdateOpeningProjectDto,
  UpdateOpeningStepDto,
} from './network.dto';
import {
  addDays,
  allowedNext,
  autoChecks,
  BranchStatus,
  canMove,
  changePct,
  cleanChecklist,
  compliance,
  daysBetween,
  dayDate,
  isoDay,
  isRealDay,
  OPENING_TEMPLATE,
  previousRange,
  projectProgress,
  readiness,
  STATUS_LABEL,
  todayIn,
  targetText,
} from './network.logic';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { notifyLocalized } from '../notices/localized-notify';
import { labelText } from '../i18n/label-text';

/** Satışa açmadan önceki kasa durumu (geri alma için). */
interface LaunchPosBefore {
  itemId: string;
  itemActive: boolean;
  touched: string[];
  prices: { branchId: string; price: number | null; available: boolean; staffPoints: number | null; taxRateBp?: number | null }[];
  stockOuts: { branchId: string; name: string; remaining: number | null; remainingMilli: number; reason: string | null; setByMembershipId: string | null; setByName: string }[];
}

const VIEW = 'BRANCH_VIEW';
const EDIT = 'BRANCH_UPDATE';
/** Toplu görevde ve lansmanda varsayılan olarak dışarıda kalan durumlar. */
const INACTIVE: ReadonlySet<string> = new Set(['PLANNED', 'TEMP_CLOSED', 'CLOSED']);
const MAX_RANGE_DAYS = 370;

type BranchRow = { id: string; name: string; businessId: string; business: { name: string } };
const day = (d: Date | null | undefined) => (d ? isoDay(d) : null);
const dayOrNull = (s: string | null | undefined) => {
  if (s === undefined) return undefined;
  if (s === null) return null;
  if (!isRealDay(s)) throw new BadRequestException('Geçersiz tarih.');
  return dayDate(s);
};

@Injectable()
export class NetworkService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly events: PosEventsService,
  ) {}

  // -------------------------------------------------------------------------
  // Ortak
  // -------------------------------------------------------------------------

  /** Hesap genelinde ağ tanımı (bölge, format, lansman) yapabilir mi. */
  static canManageNetwork(access: Access) {
    return access.scopeOf(EDIT) === 'ACCOUNT';
  }

  private assertNetworkManager(access: Access) {
    if (!NetworkService.canManageNetwork(access)) throw new ForbiddenException('Ağ tanımlarını yalnız hesabın tamamında "Şube bilgilerini düzenle" izni olan kişi değiştirebilir.');
  }

  private async visibleBranches(tx: Tx, access: Access, permission = VIEW): Promise<BranchRow[]> {
    const where = access.branchWhere(permission);
    if (!where) throw new ForbiddenException('Şubeleri görme yetkiniz yok.');
    return tx.branch.findMany({ where: { AND: [where, { archivedAt: null }] }, select: { id: true, name: true, businessId: true, business: { select: { name: true } } }, orderBy: { name: 'asc' } });
  }

  private async branchFor(tx: Tx, access: Access, branchId: string, permission: string, message: string) {
    const b = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, businessId: true, archivedAt: true, business: { select: { name: true } } } });
    if (!b || b.archivedAt || !access.coversBranch(VIEW, b)) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch(permission, b)) throw new ForbiddenException(message);
    return b;
  }

  private async memberName(tx: Tx, access: Access) {
    const u = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
    return u?.fullName ?? null;
  }

  private async assertMember(tx: Tx, membershipId: string | null | undefined) {
    if (!membershipId) return;
    const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { status: true } });
    if (!m || m.status !== 'ACTIVE') throw new BadRequestException('Seçilen kişi bulunamadı.');
  }

  private async regionMap(tx: Tx) {
    const regions = await tx.networkRegion.findMany({ orderBy: [{ name: 'asc' }] });
    return { regions, byId: new Map(regions.map((r) => [r.id, r])) };
  }

  /** Bölge adı ve (alansa) üst bölge adı. */
  private static regionLabel(byId: Map<string, { id: string; name: string; parentId: string | null }>, regionId: string | null) {
    if (!regionId) return { regionId: null, regionName: null, areaId: null, areaName: null };
    const r = byId.get(regionId);
    if (!r) return { regionId: null, regionName: null, areaId: null, areaName: null };
    if (r.parentId) {
      const p = byId.get(r.parentId);
      return { regionId: p?.id ?? null, regionName: p?.name ?? null, areaId: r.id, areaName: r.name };
    }
    return { regionId: r.id, regionName: r.name, areaId: null, areaName: null };
  }

  // -------------------------------------------------------------------------
  // Genel görünüm
  // -------------------------------------------------------------------------

  overview(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const today = todayIn(now);
      const branches = await this.visibleBranches(tx, access);
      const ids = branches.map((b) => b.id);
      const [{ regions, byId }, formats, profiles, docs, projects] = await Promise.all([
        this.regionMap(tx),
        tx.branchFormat.findMany({ orderBy: { name: 'asc' } }),
        tx.branchProfile.findMany({ where: { branchId: { in: ids } } }),
        tx.branchDocument.findMany({ where: { branchId: { in: ids } }, select: { branchId: true, kind: true, expiresOn: true, warnDays: true } }),
        tx.storeOpeningProject.findMany({ where: { branchId: { in: ids }, status: 'ACTIVE' }, include: { steps: { select: { phase: true, dueOn: true, doneAt: true } } } }),
      ]);
      const managers = await this.memberNames(tx, [...profiles.map((p) => p.managerMembershipId), ...regions.map((r) => r.managerMembershipId)]);
      const prof = new Map(profiles.map((p) => [p.branchId, p]));
      const fmt = new Map(formats.map((f) => [f.id, f]));
      const rows = branches.map((b) => {
        const p = prof.get(b.id);
        const status = (p?.status ?? 'ACTIVE') as BranchStatus;
        const own = docs.filter((d) => d.branchId === b.id).map((d) => ({ kind: d.kind, expiresOn: day(d.expiresOn), warnDays: d.warnDays }));
        const project = projects.find((x) => x.branchId === b.id);
        return {
          branchId: b.id,
          branchName: b.name,
          businessId: b.businessId,
          businessName: b.business.name,
          ...NetworkService.regionLabel(byId, p?.regionId ?? null),
          formatId: p?.formatId ?? null,
          formatName: p?.formatId ? (fmt.get(p.formatId)?.name ?? null) : null,
          status,
          statusLabel: labelText(STATUS_LABEL[status]),
          statusSince: day(p?.statusSince),
          nextStatuses: allowedNext(status),
          openedOn: day(p?.openedOn),
          /** Açılıştan bu yana geçen gün (Kardo'da yok: şube yaşı). */
          ageDays: p?.openedOn ? Math.max(0, daysBetween(isoDay(p.openedOn), today)) : null,
          areaM2: p?.areaM2 ?? null,
          seats: p?.seats ?? null,
          phone: p?.phone ?? null,
          managerMembershipId: p?.managerMembershipId ?? null,
          managerName: p?.managerMembershipId ? (managers.get(p.managerMembershipId) ?? null) : null,
          note: p?.note ?? null,
          compliance: compliance(own, today),
          opening: project
            ? { id: project.id, name: project.name, ...projectProgress(project.steps.map((s) => ({ phase: s.phase, dueOn: day(s.dueOn), doneAt: s.doneAt })), day(project.targetOn), today) }
            : null,
          canEdit: access.coversBranch(EDIT, b),
        };
      });
      const regionRows = regions
        .filter((r) => !r.archivedAt)
        .map((r) => ({
          id: r.id,
          name: r.name,
          code: r.code,
          parentId: r.parentId,
          managerMembershipId: r.managerMembershipId,
          managerName: r.managerMembershipId ? (managers.get(r.managerMembershipId) ?? null) : null,
          branchCount: rows.filter((x) => x.regionId === r.id || x.areaId === r.id).length,
        }));
      return {
        today,
        canManageNetwork: NetworkService.canManageNetwork(access),
        regions: regionRows,
        formats: formats.filter((f) => !f.archivedAt).map((f) => ({ id: f.id, name: f.name, description: f.description, branchCount: rows.filter((x) => x.formatId === f.id).length })),
        branches: rows,
        statuses: Object.entries(STATUS_LABEL).map(([key, label]) => ({ key, label: labelText(label), count: rows.filter((x) => x.status === key).length })),
      };
    });
  }

  private async memberNames(tx: Tx, ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    if (!list.length) return new Map<string, string>();
    const rows = await tx.membership.findMany({ where: { id: { in: list } }, select: { id: true, user: { select: { fullName: true } } } });
    return new Map(rows.map((r) => [r.id, r.user.fullName]));
  }

  /**
   * Şube seçicisi için hafif eşleme: şube → bölge ve alan adı. Yetki
   * istemez; yalnız kişinin "şubeleri gör" kapsamındaki şubeler döner.
   * Tek işletmeli hesapta ya da bölge tanımı yoksa boştur.
   */
  branchRegions(access: Access) {
    return this.db.run(access, async (tx) => {
      const where = access.branchWhere(VIEW) ?? { OR: [{ id: { in: access.directUnits().branchIds } }, { businessId: { in: access.directUnits().businessIds } }] };
      const { regions, byId } = await this.regionMap(tx);
      if (!regions.length) return [];
      const branches = await tx.branch.findMany({ where: { AND: [where, { archivedAt: null }] }, select: { id: true } });
      const profiles = await tx.branchProfile.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, regionId: { not: null } }, select: { branchId: true, regionId: true } });
      return profiles
        .map((p) => ({ branchId: p.branchId, ...NetworkService.regionLabel(byId, p.regionId) }))
        .filter((r) => r.regionId);
    });
  }

  // -------------------------------------------------------------------------
  // Bölgeler ve formatlar
  // -------------------------------------------------------------------------

  saveRegion(access: Access, id: string | null, dto: RegionDto) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      this.assertNetworkManager(access);
      await this.assertMember(tx, dto.managerMembershipId);
      if (dto.parentId) {
        const parent = await tx.networkRegion.findUnique({ where: { id: dto.parentId } });
        if (!parent || parent.archivedAt) throw new BadRequestException('Üst bölge bulunamadı.');
        if (parent.parentId) throw new BadRequestException('Alan yalnız bir bölgenin altına eklenebilir (iki kat).');
        if (id && parent.id === id) throw new BadRequestException('Bölge kendi altına eklenemez.');
        if (id && (await tx.networkRegion.count({ where: { parentId: id, archivedAt: null } }))) throw new BadRequestException('Alanları olan bir bölge başka bölgenin altına taşınamaz.');
      }
      const data = { name: dto.name, code: dto.code ?? null, parentId: dto.parentId ?? null, managerMembershipId: dto.managerMembershipId ?? null };
      let row;
      if (id) {
        const before = await tx.networkRegion.findUnique({ where: { id } });
        if (!before || before.archivedAt) throw new NotFoundException('Bölge bulunamadı.');
        row = await tx.networkRegion.update({ where: { id }, data });
      } else {
        row = await tx.networkRegion.create({ data: { accountId: access.accountId, ...data } });
      }
      await audit(tx, access, { action: 'network.region_saved', entityType: 'NetworkRegion', entityId: row.id, meta: { name: row.name, parent: row.parentId } });
      return row;
    });
  }

  archiveRegion(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      this.assertNetworkManager(access);
      const row = await tx.networkRegion.findUnique({ where: { id } });
      if (!row || row.archivedAt) throw new NotFoundException('Bölge bulunamadı.');
      const ids = [id, ...(await tx.networkRegion.findMany({ where: { parentId: id }, select: { id: true } })).map((r) => r.id)];
      const now = new Date();
      await tx.networkRegion.updateMany({ where: { id: { in: ids } }, data: { archivedAt: now } });
      // Şubeler bölgesiz kalır; geçmiş durum kayıtları etkilenmez.
      await tx.branchProfile.updateMany({ where: { regionId: { in: ids } }, data: { regionId: null } });
      await audit(tx, access, { action: 'network.region_archived', entityType: 'NetworkRegion', entityId: id, meta: { name: row.name, areas: ids.length - 1 } });
      return { archived: ids.length };
    });
  }

  saveFormat(access: Access, id: string | null, dto: FormatDto) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      this.assertNetworkManager(access);
      const data = { name: dto.name, description: dto.description ?? null };
      let row;
      if (id) {
        const before = await tx.branchFormat.findUnique({ where: { id } });
        if (!before || before.archivedAt) throw new NotFoundException('Format bulunamadı.');
        row = await tx.branchFormat.update({ where: { id }, data });
      } else {
        row = await tx.branchFormat.create({ data: { accountId: access.accountId, ...data } });
      }
      await audit(tx, access, { action: 'network.format_saved', entityType: 'BranchFormat', entityId: row.id, meta: { name: row.name } });
      return row;
    });
  }

  archiveFormat(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      this.assertNetworkManager(access);
      const row = await tx.branchFormat.findUnique({ where: { id } });
      if (!row || row.archivedAt) throw new NotFoundException('Format bulunamadı.');
      await tx.branchFormat.update({ where: { id }, data: { archivedAt: new Date() } });
      await tx.branchProfile.updateMany({ where: { formatId: id }, data: { formatId: null } });
      await audit(tx, access, { action: 'network.format_archived', entityType: 'BranchFormat', entityId: id, meta: { name: row.name } });
      return { archived: true };
    });
  }

  // -------------------------------------------------------------------------
  // Şube profili ve durum
  // -------------------------------------------------------------------------

  saveProfile(access: Access, branchId: string, dto: ProfileDto) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const branch = await this.branchFor(tx, access, branchId, EDIT, tmsg('Bu şubenin bilgilerini değiştiremezsiniz.'));
      // Bölge yetki verir (bölge sorumlusu bölgenin şubelerini kapsar): şubenin
      // bölgesini yalnız ağ yöneticisi değiştirir.
      if (dto.regionId !== undefined && !NetworkService.canManageNetwork(access)) {
        const cur = await tx.branchProfile.findUnique({ where: { branchId }, select: { regionId: true } });
        if ((cur?.regionId ?? null) !== (dto.regionId ?? null)) throw new ForbiddenException('Şubenin bölgesini yalnız ağ yöneticisi değiştirir.');
      }
      if (dto.regionId) {
        const r = await tx.networkRegion.findUnique({ where: { id: dto.regionId } });
        if (!r || r.archivedAt) throw new BadRequestException('Bölge bulunamadı.');
      }
      if (dto.formatId) {
        const f = await tx.branchFormat.findUnique({ where: { id: dto.formatId } });
        if (!f || f.archivedAt) throw new BadRequestException('Format bulunamadı.');
      }
      await this.assertMember(tx, dto.managerMembershipId);
      const data = {
        regionId: dto.regionId,
        formatId: dto.formatId,
        openedOn: dayOrNull(dto.openedOn),
        areaM2: dto.areaM2,
        seats: dto.seats,
        phone: dto.phone,
        managerMembershipId: dto.managerMembershipId,
        note: dto.note,
        updatedById: access.userId,
      };
      const row = await tx.branchProfile.upsert({
        where: { branchId },
        create: { accountId: access.accountId, branchId, ...data, regionId: data.regionId ?? null, formatId: data.formatId ?? null, openedOn: data.openedOn ?? null },
        update: data,
      });
      await audit(tx, access, { action: 'network.profile_saved', entityType: 'BRANCH', entityId: branchId, meta: { branch: branch.name, region: row.regionId, format: row.formatId } });
      return { branchId, regionId: row.regionId, formatId: row.formatId };
    });
  }

  /** Durum değişikliği: izin verilen geçişler, geçerlilik günü, neden; geçmişe yazılır. */
  changeStatus(access: Access, branchId: string, dto: StatusDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const branch = await this.branchFor(tx, access, branchId, EDIT, tmsg('Bu şubenin durumunu değiştiremezsiniz.'));
      const profile = await tx.branchProfile.findUnique({ where: { branchId } });
      const from = (profile?.status ?? 'ACTIVE') as BranchStatus;
      if (!canMove(from, dto.status)) throw new BadRequestException(tmsg('"{eski}" durumundaki şube "{yeni}" durumuna alınamaz.', { eski: STATUS_LABEL[from], yeni: STATUS_LABEL[dto.status] }));
      if (dto.status === 'CLOSED' && !dto.reason) throw new BadRequestException('Şubeyi kapatırken bir neden yazın.');
      const effective = dto.effectiveOn ?? todayIn(now);
      if (!isRealDay(effective)) throw new BadRequestException('Geçersiz tarih.');
      const update: Prisma.BranchProfileUncheckedUpdateInput = { status: dto.status, statusSince: dayDate(effective), updatedById: access.userId };
      // İlk kez açılan şubenin açılış günü boşsa geçerlilik günü olur.
      if (dto.status === 'ACTIVE' && !profile?.openedOn) update.openedOn = dayDate(effective);
      await tx.branchProfile.upsert({
        where: { branchId },
        create: { accountId: access.accountId, branchId, status: dto.status, statusSince: dayDate(effective), openedOn: dto.status === 'ACTIVE' ? dayDate(effective) : null, updatedById: access.userId },
        update,
      });
      const change = await tx.branchStatusChange.create({
        data: { accountId: access.accountId, branchId, fromStatus: from, toStatus: dto.status, effectiveOn: dayDate(effective), reason: dto.reason || null, changedById: access.userId, changedByName: await this.memberName(tx, access) },
      });
      await audit(tx, access, { action: 'network.status_changed', entityType: 'BRANCH', entityId: branchId, meta: { branch: branch.name, from, to: dto.status, effectiveOn: effective } });
      return { branchId, status: dto.status, statusLabel: labelText(STATUS_LABEL[dto.status]), effectiveOn: effective, changeId: change.id };
    });
  }

  statusHistory(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      await this.branchFor(tx, access, branchId, VIEW, tmsg('Bu şubeyi göremezsiniz.'));
      const rows = await tx.branchStatusChange.findMany({ where: { branchId }, orderBy: [{ effectiveOn: 'desc' }, { createdAt: 'desc' }], take: 200 });
      // Her durumda kalınan gün (Kardo'da yok): sonraki değişikliğe ya da bugüne kadar.
      const today = todayIn();
      return rows.map((r, i) => {
        const next = i > 0 ? isoDay(rows[i - 1].effectiveOn) : today;
        return {
          id: r.id,
          fromStatus: r.fromStatus,
          fromLabel: r.fromStatus ? labelText(STATUS_LABEL[r.fromStatus as BranchStatus]) : null,
          toStatus: r.toStatus,
          toLabel: labelText(STATUS_LABEL[r.toStatus as BranchStatus]),
          effectiveOn: isoDay(r.effectiveOn),
          durationDays: Math.max(0, daysBetween(isoDay(r.effectiveOn), next)),
          reason: r.reason,
          changedByName: r.changedByName,
          createdAt: r.createdAt,
        };
      });
    });
  }

  // -------------------------------------------------------------------------
  // Bölge kırılımlı ciro
  // -------------------------------------------------------------------------

  /**
   * Bölge ve alan kırılımında ciro, fiş, şube başına ortalama ve önceki eşit
   * dönemle değişim. Yalnız kişinin satışlarını görebildiği şubeler sayılır.
   */
  regionSales(access: Access, q: RangeQueryDto) {
    if (!isRealDay(q.from) || !isRealDay(q.to) || q.to < q.from) throw new BadRequestException('Tarih aralığı geçersiz.');
    if (daysBetween(q.from, q.to) > MAX_RANGE_DAYS) throw new BadRequestException(tmsg('En çok {gun} günlük aralık seçilebilir.', { gun: MAX_RANGE_DAYS }));
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const where = access.branchWhere('SALES_VIEW');
      if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
      const branches = await tx.branch.findMany({ where: { AND: [where, { archivedAt: null }] }, select: { id: true, name: true, business: { select: { currency: true } } } });
      const ids = branches.map((b) => b.id);
      const prev = previousRange(q.from, q.to);
      const [found, foundBefore] = await storedCurrencies(tx, ids, [{ fromDay: q.from, toDay: q.to }, { fromDay: prev.from, toDay: prev.to }]);
      const money = one(found, branches.map((b) => b.business.currency));
      // Önceki dönem başka birimdeyse değişim yoktur.
      const same = comparable(money, foundBefore);
      const sum = async (from: string, to: string) =>
        ids.length
          ? tx.$queryRaw<{ branch_id: string; revenue: bigint | number | null; tickets: bigint | number }[]>(Prisma.sql`
              SELECT s.branch_id,
                     SUM(CASE WHEN s.type = 'RETURN' THEN -(s.total - s.non_revenue_total) ELSE (s.total - s.non_revenue_total) END) AS revenue,
                     COUNT(*) FILTER (WHERE s.type = 'SALE') AS tickets
              FROM sales s
              WHERE s.status = 'COMPLETED' AND s.branch_id = ANY(${ids}::uuid[])
                AND s.business_date >= ${from}::date AND s.business_date <= ${to}::date
              GROUP BY s.branch_id`)
          : [];
      const [now, before, profiles, { byId }] = await Promise.all([sum(q.from, q.to), sum(prev.from, prev.to), tx.branchProfile.findMany({ where: { branchId: { in: ids } }, select: { branchId: true, regionId: true } }), this.regionMap(tx)]);
      const cur = new Map(now.map((r) => [r.branch_id, { revenue: Number(r.revenue ?? 0), tickets: Number(r.tickets) }]));
      const old = new Map(before.map((r) => [r.branch_id, Number(r.revenue ?? 0)]));
      const regionOf = new Map(profiles.map((p) => [p.branchId, NetworkService.regionLabel(byId, p.regionId)]));
      type Agg = { key: string; regionName: string; areaName: string | null; branches: number; revenue: number; tickets: number; previous: number };
      const regions = new Map<string, Agg>();
      const areas = new Map<string, Agg>();
      const add = (map: Map<string, Agg>, key: string, regionName: string, areaName: string | null, b: string) => {
        const a = map.get(key) ?? { key, regionName, areaName, branches: 0, revenue: 0, tickets: 0, previous: 0 };
        a.branches++;
        a.revenue += cur.get(b)?.revenue ?? 0;
        a.tickets += cur.get(b)?.tickets ?? 0;
        a.previous += old.get(b) ?? 0;
        map.set(key, a);
      };
      const branchRows = branches.map((b) => {
        const r = regionOf.get(b.id) ?? { regionId: null, regionName: null, areaId: null, areaName: null };
        add(regions, r.regionId ?? 'none', r.regionName ?? 'Bölgesiz', null, b.id);
        if (r.areaId) add(areas, r.areaId, r.regionName ?? '', r.areaName, b.id);
        const revenue = cur.get(b.id)?.revenue ?? 0;
        return { branchId: b.id, branchName: b.name, regionName: r.regionName, areaName: r.areaName, revenue, tickets: cur.get(b.id)?.tickets ?? 0, previous: same ? old.get(b.id) ?? 0 : null, changePct: same ? changePct(revenue, old.get(b.id) ?? 0) : null };
      });
      const total = branchRows.reduce((s, r) => s + r.revenue, 0);
      const shape = (a: Agg) => ({
        ...a,
        averagePerBranch: a.branches ? Math.round(a.revenue / a.branches) : 0,
        averageTicket: a.tickets ? Math.round(a.revenue / a.tickets) : 0,
        sharePct: total ? Math.round((a.revenue / total) * 1000) / 10 : 0,
        previous: same ? a.previous : null,
        changePct: same ? changePct(a.revenue, a.previous) : null,
      });
      return {
        currency: money.currency,
        from: q.from,
        to: q.to,
        previous: prev,
        total,
        regions: [...regions.values()].map(shape).sort((a, b) => b.revenue - a.revenue),
        areas: [...areas.values()].map(shape).sort((a, b) => b.revenue - a.revenue),
        branches: branchRows.sort((a, b) => b.revenue - a.revenue),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Hedef şubeler (lansman ve toplu görev)
  // -------------------------------------------------------------------------

  private async resolveTarget(tx: Tx, access: Access, t: TargetDto, permission: string) {
    const branchIds = new Set(t.branchIds ?? []);
    const labels: string[] = [];
    if (t.regionIds?.length) {
      const regions = await tx.networkRegion.findMany({ where: { OR: [{ id: { in: t.regionIds } }, { parentId: { in: t.regionIds } }], archivedAt: null } });
      if (!regions.some((r) => t.regionIds!.includes(r.id))) throw new BadRequestException('Bölge bulunamadı.');
      const profiles = await tx.branchProfile.findMany({ where: { regionId: { in: regions.map((r) => r.id) } }, select: { branchId: true } });
      profiles.forEach((p) => branchIds.add(p.branchId));
      labels.push(...regions.filter((r) => t.regionIds!.includes(r.id)).map((r) => `Bölge: ${r.name}`));
    }
    if (t.formatIds?.length) {
      const formats = await tx.branchFormat.findMany({ where: { id: { in: t.formatIds }, archivedAt: null } });
      if (!formats.length) throw new BadRequestException('Format bulunamadı.');
      const profiles = await tx.branchProfile.findMany({ where: { formatId: { in: formats.map((f) => f.id) } }, select: { branchId: true } });
      profiles.forEach((p) => branchIds.add(p.branchId));
      labels.push(...formats.map((f) => `Format: ${f.name}`));
    }
    if (t.branchIds?.length) labels.push(`${t.branchIds.length} şube`);
    if (!branchIds.size) throw new BadRequestException('Hedefte şube yok. Şube, bölge ya da format seçin.');
    const branches = await tx.branch.findMany({ where: { id: { in: [...branchIds] }, archivedAt: null }, select: { id: true, name: true, businessId: true }, orderBy: { name: 'asc' } });
    if (t.branchIds?.some((id) => !branches.some((b) => b.id === id))) throw new BadRequestException('Seçilen şubelerden biri bulunamadı.');
    const denied = branches.filter((b) => !access.coversBranch(permission, b));
    if (denied.length) throw new ForbiddenException(tmsg('Bu şubelerde yetkiniz yok: {subeler}', { subeler: denied.map((b) => b.name).join(', ') }));
    const profiles = await tx.branchProfile.findMany({ where: { branchId: { in: branches.map((b) => b.id) } }, select: { branchId: true, status: true } });
    const status = new Map(profiles.map((p) => [p.branchId, p.status]));
    const skipped = t.includeInactive ? [] : branches.filter((b) => INACTIVE.has(status.get(b.id) ?? 'ACTIVE'));
    const chosen = branches.filter((b) => !skipped.includes(b));
    if (!chosen.length) throw new BadRequestException('Hedefteki şubelerin hiçbiri açık değil.');
    return { branches: chosen, skipped: skipped.map((b) => ({ branchId: b.id, branchName: b.name, status: status.get(b.id) })), label: labels.join(' · ').slice(0, 300) };
  }

  /** Hedefin ön izlemesi: hangi şubeler girer, hangileri kapalı diye dışarıda kalır. */
  previewTarget(access: Access, t: TargetDto) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const r = await this.resolveTarget(tx, access, t, VIEW);
      return { branches: r.branches.map((b) => ({ branchId: b.id, branchName: b.name })), skipped: r.skipped, label: targetText(r.label) };
    });
  }

  // -------------------------------------------------------------------------
  // Çok şubeye tek seferde görev
  // -------------------------------------------------------------------------

  /**
   * Hedefteki her şubeye ayrı bir ekip görevi açar; görevler ortak
   * `groupId` (dağıtım kimliği) taşır. Acil görevde şubelerde çalışan
   * herkese bildirim gider.
   */
  dispatch(access: Access, dto: DispatchDto) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const target = await this.resolveTarget(tx, access, dto, 'TASK_MANAGE');
      if (dto.approvalRequired && !target.branches.every((b) => isTaskHq(access, b))) throw hqOnly('Merkez onayını yalnız işletme ya da hesap düzeyindeki görev yöneticisi isteyebilir.');
      const id = randomUUID();
      const defs = readItemDefs(dto.checklist ?? []);
      const dueAt = dto.dueAt ? new Date(dto.dueAt) : null;
      if (dueAt && Number.isNaN(dueAt.getTime())) throw new BadRequestException('Son zaman geçersiz.');
      const name = await this.memberName(tx, access);
      await tx.networkTaskDispatch.create({ data: { id, accountId: access.accountId, title: dto.title, targetLabel: target.label || `${target.branches.length} şube`, branchCount: target.branches.length, dueAt, createdById: access.userId, createdByName: name } });
      for (const b of target.branches) {
        const task = await tx.task.create({
          data: {
            accountId: access.accountId,
            branchId: b.id,
            targetKind: 'TEAM',
            title: dto.title,
            description: dto.description || null,
            checklist: newChecklist(defs) as unknown as Prisma.InputJsonValue,
            dueAt,
            photoRequired: dto.photoRequired ?? false,
            approvalRequired: dto.approvalRequired ?? false,
            urgent: dto.urgent ?? false,
            groupId: id,
            createdById: access.userId,
          },
        });
        if (dto.urgent) {
          const people = await branchPeople(tx, b.id);
          await notifyLocalized(this.notifications, tx, access.accountId, {
            kind: 'TASK_URGENT',
            title: (l) => t(l, 'Acil görev (genel merkez): {gorev}', { gorev: dto.title }),
            body: b.name,
            entityType: 'TASK',
            entityId: task.id,
            branchId: b.id,
            recipients: targetMembers(people, { kind: 'TEAM', assigneeIds: [], roleIds: [] }),
            exclude: access.membershipId,
          });
        }
      }
      await audit(tx, access, { action: 'network.tasks_dispatched', entityType: 'NetworkTaskDispatch', entityId: id, meta: { title: dto.title, branches: target.branches.length, skipped: target.skipped.length } });
      return { id, created: target.branches.length, skipped: target.skipped };
    });
  }

  dispatches(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const where = access.branchWhere('TASK_VIEW') ?? access.branchWhere('TASK_MANAGE');
      if (!where) throw new ForbiddenException('Görevleri görme yetkiniz yok.');
      const list = await tx.networkTaskDispatch.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
      const tasks = await tx.task.findMany({
        where: { groupId: { in: list.map((d) => d.id) }, branch: where as Prisma.BranchWhereInput },
        select: { id: true, groupId: true, branchId: true, status: true, completedAt: true, dueAt: true, approvalRequired: true, submittedAt: true, branch: { select: { name: true } } },
      });
      return list
        .map((d) => {
          const own = tasks.filter((t) => t.groupId === d.id);
          const done = own.filter((t) => t.status === 'DONE');
          const waiting = own.filter((t) => t.status === 'OPEN' && !!t.submittedAt);
          const late = own.filter((t) => t.status !== 'DONE' && !t.submittedAt && t.dueAt && t.dueAt < now);
          return {
            id: d.id,
            title: d.title,
            targetLabel: targetText(d.targetLabel),
            branchCount: d.branchCount,
            dueAt: d.dueAt,
            createdByName: d.createdByName,
            createdAt: d.createdAt,
            visible: own.length,
            done: done.length,
            late: late.length,
            approvalRequired: own.some((t) => t.approvalRequired),
            awaitingApproval: waiting.length,
            percent: own.length ? Math.round((done.length / own.length) * 100) : 0,
            branches: own
              .map((t) => ({ taskId: t.id, branchId: t.branchId, branchName: t.branch.name, status: t.status, completedAt: t.completedAt, late: late.includes(t), awaitingApproval: waiting.includes(t) }))
              .sort((a, b) => Number(a.status === 'DONE') - Number(b.status === 'DONE') || a.branchName.localeCompare(b.branchName, 'tr')),
          };
        })
        .filter((d) => d.visible > 0);
    });
  }

  /** Tamamlamayan şubelere hatırlatma (Kardo'da yok): şubede çalışanlara bildirim. */
  remindDispatch(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const d = await tx.networkTaskDispatch.findUnique({ where: { id } });
      if (!d) throw new NotFoundException('Dağıtım bulunamadı.');
      const open = await tx.task.findMany({ where: { groupId: id, status: { not: 'DONE' }, submittedAt: null }, select: { id: true, branchId: true, branch: { select: { name: true, businessId: true } } } });
      let reminded = 0;
      for (const task of open) {
        if (!access.coversBranch('TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId })) continue;
        const people = await branchPeople(tx, task.branchId);
        await notifyLocalized(this.notifications, tx, access.accountId, {
          kind: 'TASK_OVERDUE',
          title: (l) => t(l, 'Hatırlatma (genel merkez): {gorev}', { gorev: d.title }),
          body: task.branch.name,
          entityType: 'TASK',
          entityId: task.id,
          branchId: task.branchId,
          recipients: targetMembers(people, { kind: 'TEAM', assigneeIds: [], roleIds: [] }),
          exclude: access.membershipId,
        });
        await tx.task.update({ where: { id: task.id }, data: { lastRemindedAt: new Date() } });
        reminded++;
      }
      return { reminded };
    });
  }

  // -------------------------------------------------------------------------
  // Açılış projeleri
  // -------------------------------------------------------------------------

  private projectView(p: Prisma.StoreOpeningProjectGetPayload<{ include: { steps: true } }>, branchName: string, names: Map<string, string>, today: string, canEdit: boolean) {
    const steps = [...p.steps].sort((a, b) => a.position - b.position);
    return {
      id: p.id,
      branchId: p.branchId,
      branchName,
      name: p.name,
      targetOn: day(p.targetOn),
      status: p.status,
      ownerMembershipId: p.ownerMembershipId,
      ownerName: p.ownerMembershipId ? (names.get(p.ownerMembershipId) ?? null) : null,
      note: p.note,
      completedAt: p.completedAt,
      canEdit,
      progress: projectProgress(steps.map((s) => ({ phase: s.phase, dueOn: day(s.dueOn), doneAt: s.doneAt })), day(p.targetOn), today),
      steps: steps.map((s) => ({
        id: s.id,
        phase: s.phase,
        title: s.title,
        position: s.position,
        assigneeMembershipId: s.assigneeMembershipId,
        assigneeName: s.assigneeMembershipId ? (names.get(s.assigneeMembershipId) ?? null) : null,
        dueOn: day(s.dueOn),
        doneAt: s.doneAt,
        taskId: s.taskId,
        note: s.note,
        late: !s.doneAt && !!s.dueOn && isoDay(s.dueOn) < today,
      })),
    };
  }

  projects(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const branches = await this.visibleBranches(tx, access);
      const name = new Map(branches.map((b) => [b.id, b]));
      const rows = await tx.storeOpeningProject.findMany({ where: { branchId: { in: branches.map((b) => b.id) } }, include: { steps: true }, orderBy: [{ status: 'asc' }, { targetOn: 'asc' }, { createdAt: 'desc' }] });
      const names = await this.memberNames(tx, rows.flatMap((p) => [p.ownerMembershipId, ...p.steps.map((s) => s.assigneeMembershipId)]));
      const today = todayIn(now);
      return rows.map((p) => this.projectView(p, name.get(p.branchId)!.name, names, today, access.coversBranch(EDIT, name.get(p.branchId)!)));
    });
  }

  private async loadProject(tx: Tx, access: Access, id: string, edit: boolean) {
    const p = await tx.storeOpeningProject.findUnique({ where: { id }, include: { steps: true } });
    if (!p) throw new NotFoundException('Proje bulunamadı.');
    const branch = await this.branchFor(tx, access, p.branchId, edit ? EDIT : VIEW, tmsg('Bu şubenin açılış projesini değiştiremezsiniz.'));
    return { p, branch };
  }

  private async oneProject(tx: Tx, access: Access, id: string, now = new Date()) {
    const { p, branch } = await this.loadProject(tx, access, id, false);
    const names = await this.memberNames(tx, [p.ownerMembershipId, ...p.steps.map((s) => s.assigneeMembershipId)]);
    return this.projectView(p, branch.name, names, todayIn(now), access.coversBranch(EDIT, branch));
  }

  createProject(access: Access, dto: OpeningProjectDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const branch = await this.branchFor(tx, access, dto.branchId, EDIT, tmsg('Bu şube için açılış projesi açamazsınız.'));
      if (await tx.storeOpeningProject.count({ where: { branchId: branch.id, status: 'ACTIVE' } })) throw new BadRequestException('Bu şubenin süren bir açılış projesi var.');
      await this.assertMember(tx, dto.ownerMembershipId);
      const p = await tx.storeOpeningProject.create({
        data: { accountId: access.accountId, branchId: branch.id, name: dto.name, targetOn: dayOrNull(dto.targetOn) ?? null, ownerMembershipId: dto.ownerMembershipId ?? null, note: dto.note ?? null, createdById: access.userId },
      });
      if (dto.useTemplate !== false) {
        // Hazır aşama listesi; hedef gün verildiyse adımların son günü hedeften geriye sayılır.
        await tx.storeOpeningStep.createMany({
          data: OPENING_TEMPLATE.map((s, i) => ({ accountId: access.accountId, projectId: p.id, phase: s.phase, title: s.title, position: i, dueOn: dto.targetOn ? dayDate(addDays(dto.targetOn, -s.offset)) : null })),
        });
      }
      // Proje açılan şube "planlandı" ya da durumsuzsa "açılış hazırlığında"ya alınır.
      const profile = await tx.branchProfile.findUnique({ where: { branchId: branch.id } });
      if (profile?.status === 'PLANNED') {
        await tx.branchProfile.update({ where: { branchId: branch.id }, data: { status: 'OPENING', statusSince: dayDate(todayIn(now)) } });
        await tx.branchStatusChange.create({ data: { accountId: access.accountId, branchId: branch.id, fromStatus: 'PLANNED', toStatus: 'OPENING', effectiveOn: dayDate(todayIn(now)), reason: `Açılış projesi: ${dto.name}`, changedById: access.userId, changedByName: await this.memberName(tx, access) } });
      }
      await audit(tx, access, { action: 'network.opening_saved', entityType: 'StoreOpeningProject', entityId: p.id, meta: { branch: branch.name, name: dto.name } });
      return this.oneProject(tx, access, p.id, now);
    });
  }

  updateProject(access: Access, id: string, dto: UpdateOpeningProjectDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const { p, branch } = await this.loadProject(tx, access, id, true);
      await this.assertMember(tx, dto.ownerMembershipId);
      if (dto.status === 'DONE' && p.steps.some((s) => !s.doneAt)) throw new BadRequestException('Bütün adımlar tamamlanmadan proje bitirilemez.');
      await tx.storeOpeningProject.update({
        where: { id },
        data: {
          name: dto.name,
          targetOn: dayOrNull(dto.targetOn),
          ownerMembershipId: dto.ownerMembershipId,
          note: dto.note,
          status: dto.status,
          completedAt: dto.status === 'DONE' ? now : dto.status ? null : undefined,
        },
      });
      await audit(tx, access, { action: 'network.opening_saved', entityType: 'StoreOpeningProject', entityId: id, meta: { branch: branch.name, status: dto.status ?? p.status } });
      return this.oneProject(tx, access, id, now);
    });
  }

  addStep(access: Access, projectId: string, dto: OpeningStepDto) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const { p } = await this.loadProject(tx, access, projectId, true);
      await this.assertMember(tx, dto.assigneeMembershipId);
      const last = p.steps.reduce((m, s) => Math.max(m, s.position), -1);
      await tx.storeOpeningStep.create({ data: { accountId: access.accountId, projectId, phase: dto.phase, title: dto.title, position: last + 1, assigneeMembershipId: dto.assigneeMembershipId ?? null, dueOn: dayOrNull(dto.dueOn) ?? null } });
      return this.oneProject(tx, access, projectId);
    });
  }

  updateStep(access: Access, projectId: string, stepId: string, dto: UpdateOpeningStepDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const { p, branch } = await this.loadProject(tx, access, projectId, true);
      const step = p.steps.find((s) => s.id === stepId);
      if (!step) throw new NotFoundException('Adım bulunamadı.');
      await this.assertMember(tx, dto.assigneeMembershipId);
      await tx.storeOpeningStep.update({
        where: { id: stepId },
        data: {
          phase: dto.phase,
          title: dto.title,
          assigneeMembershipId: dto.assigneeMembershipId,
          dueOn: dayOrNull(dto.dueOn),
          note: dto.note,
          doneAt: dto.done === undefined ? undefined : dto.done ? (step.doneAt ?? now) : null,
          doneById: dto.done === undefined ? undefined : dto.done ? access.userId : null,
        },
      });
      if (dto.done !== undefined) await audit(tx, access, { action: 'network.opening_step_saved', entityType: 'StoreOpeningStep', entityId: stepId, meta: { branch: branch.name, step: step.title, done: dto.done } });
      return this.oneProject(tx, access, projectId, now);
    });
  }

  removeStep(access: Access, projectId: string, stepId: string) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const { p } = await this.loadProject(tx, access, projectId, true);
      if (!p.steps.some((s) => s.id === stepId)) throw new NotFoundException('Adım bulunamadı.');
      await tx.storeOpeningStep.delete({ where: { id: stepId } });
      return this.oneProject(tx, access, projectId);
    });
  }

  /**
   * Adımı şubede göreve çevirir (Kardo'da yok): sorumlu seçiliyse ona,
   * değilse şube ekibine; görev tamamlanınca adım da tamamlanmış sayılır.
   */
  stepToTask(access: Access, projectId: string, stepId: string) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const { p, branch } = await this.loadProject(tx, access, projectId, true);
      if (!access.coversBranch('TASK_MANAGE', branch)) throw new ForbiddenException('Bu şubeye görev verme yetkiniz yok.');
      const step = p.steps.find((s) => s.id === stepId);
      if (!step) throw new NotFoundException('Adım bulunamadı.');
      if (step.taskId) throw new BadRequestException('Bu adımın görevi zaten açılmış.');
      const task = await tx.task.create({
        data: {
          accountId: access.accountId,
          branchId: p.branchId,
          assigneeId: step.assigneeMembershipId,
          targetKind: step.assigneeMembershipId ? 'PERSON' : 'TEAM',
          title: `${p.name}: ${step.title}`.slice(0, 160),
          description: `Açılış projesi adımı (${step.phase}).`,
          dueAt: step.dueOn ? new Date(`${isoDay(step.dueOn)}T18:00:00+03:00`) : null,
          createdById: access.userId,
        },
      });
      await tx.storeOpeningStep.update({ where: { id: stepId }, data: { taskId: task.id } });
      if (step.assigneeMembershipId) {
        await notifyLocalized(this.notifications, tx, access.accountId, { kind: 'TASK_ASSIGNED', title: (l) => t(l, 'Size görev verildi: {gorev}', { gorev: task.title }), body: branch.name, entityType: 'TASK', entityId: task.id, branchId: p.branchId, recipients: [step.assigneeMembershipId], exclude: access.membershipId });
      }
      return this.oneProject(tx, access, projectId);
    });
  }

  /** Göreve çevrilmiş adımları görevin durumuyla eşitler (liste açılırken çağrılır). */
  syncProjectTasks(access: Access) {
    return this.db.run(access, async (tx) => {
      const steps = await tx.storeOpeningStep.findMany({ where: { taskId: { not: null }, doneAt: null } });
      if (!steps.length) return { synced: 0 };
      const done = await tx.task.findMany({ where: { id: { in: steps.map((s) => s.taskId!) }, status: 'DONE' }, select: { id: true, completedAt: true, completedById: true } });
      for (const t of done) {
        await tx.storeOpeningStep.updateMany({ where: { taskId: t.id, doneAt: null }, data: { doneAt: t.completedAt ?? new Date(), doneById: null } });
      }
      return { synced: done.length };
    });
  }

  // -------------------------------------------------------------------------
  // Ürün lansmanı
  // -------------------------------------------------------------------------

  private async launchView(tx: Tx, access: Access, l: Prisma.ProductLaunchGetPayload<{ include: { branches: true } }>, today: string) {
    const branchRows = await tx.branch.findMany({ where: { id: { in: l.branches.map((b) => b.branchId) } }, select: { id: true, name: true, businessId: true } });
    const visible = branchRows.filter((b) => access.coversBranch(VIEW, b));
    const item = l.itemId ? await tx.posMenuItem.findUnique({ where: { id: l.itemId }, select: { id: true, name: true, businessId: true, active: true, archivedAt: true, imageKey: true, price: true, productKey: true } }) : null;
    const overrides = item ? await tx.posMenuItemPrice.findMany({ where: { itemId: item.id, branchId: { in: visible.map((b) => b.id) } }, select: { branchId: true, price: true, available: true } }) : [];
    const recipe = item ? await tx.stockRecipe.findFirst({ where: { businessId: item.businessId, productKey: item.productKey, archivedAt: null }, select: { id: true } }) : null;
    const manual = cleanChecklist(Array.isArray(l.checklist) ? (l.checklist as unknown[]).filter((x): x is string => typeof x === 'string') : []);
    const rows = visible.map((b) => {
      const lb = l.branches.find((x) => x.branchId === b.id)!;
      const checks = (lb.checks ?? {}) as Record<string, { at: string; by: string | null } | undefined>;
      const ov = overrides.find((o) => o.branchId === b.id) ?? null;
      const auto = autoChecks({
        item: item ? { businessId: item.businessId, active: item.active, archived: !!item.archivedAt, hasImage: !!item.imageKey, price: item.price } : null,
        branchBusinessId: b.businessId,
        override: ov,
        hasRecipe: !!recipe,
      });
      const r = readiness(manual, checks, auto);
      return {
        branchId: b.id,
        branchName: b.name,
        manual: manual.map((m) => ({ item: m, done: !!checks[m], at: checks[m]?.at ?? null, by: checks[m]?.by ?? null })),
        auto,
        ...r,
        readyAt: lb.readyAt,
        canMark: access.coversBranch(EDIT, b) || access.coversBranch('TASK_MANAGE', b),
      };
    });
    const daysLeft = daysBetween(today, isoDay(l.launchOn));
    return {
      id: l.id,
      name: l.name,
      description: l.description,
      itemId: l.itemId,
      itemName: item?.name ?? null,
      launchOn: isoDay(l.launchOn),
      daysLeft,
      status: l.status,
      autoLive: l.autoLive,
      liveAt: l.liveAt,
      liveByName: l.liveByName,
      checklist: manual,
      branchCount: rows.length,
      readyCount: rows.filter((r) => r.ready).length,
      /** Lansman günü gelmiş ya da 3 günden az kalmışken hazır olmayan şubeler (Kardo'da yok: risk uyarısı). */
      atRisk: l.status === 'PLANNED' && daysLeft <= 3 ? rows.filter((r) => !r.ready).map((r) => r.branchName) : [],
      branches: rows.sort((a, b) => Number(a.ready) - Number(b.ready) || a.branchName.localeCompare(b.branchName, 'tr')),
      canManage: NetworkService.canManageNetwork(access),
    };
  }

  /** Lansmana bağlanabilecek kasa ürünleri (arşivde olmayanlar). */
  launchItems(access: Access) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      this.assertNetworkManager(access);
      const rows = await tx.posMenuItem.findMany({ where: { archivedAt: null }, select: { id: true, name: true, business: { select: { name: true } } }, orderBy: { name: 'asc' }, take: 2000 });
      return rows.map((r) => ({ id: r.id, name: r.name, businessName: r.business.name }));
    });
  }

  launches(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      if (!access.branchWhere(VIEW)) throw new ForbiddenException('Şubeleri görme yetkiniz yok.');
      const list = await tx.productLaunch.findMany({ include: { branches: true }, orderBy: [{ launchOn: 'desc' }], take: 50 });
      const today = todayIn(now);
      const out = [];
      for (const l of list) {
        const v = await this.launchView(tx, access, l, today);
        if (v.branchCount || v.canManage) out.push(v);
      }
      return out;
    });
  }

  private async oneLaunch(tx: Tx, access: Access, id: string, now = new Date()) {
    const l = await tx.productLaunch.findUnique({ where: { id }, include: { branches: true } });
    if (!l) throw new NotFoundException('Lansman bulunamadı.');
    return this.launchView(tx, access, l, todayIn(now));
  }

  private async assertItem(tx: Tx, itemId: string | null | undefined) {
    if (!itemId) return;
    const item = await tx.posMenuItem.findUnique({ where: { id: itemId }, select: { archivedAt: true } });
    if (!item || item.archivedAt) throw new BadRequestException('Ürün bulunamadı.');
  }

  createLaunch(access: Access, dto: LaunchDto) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      this.assertNetworkManager(access);
      if (!isRealDay(dto.launchOn)) throw new BadRequestException('Geçersiz tarih.');
      await this.assertItem(tx, dto.itemId);
      const target = await this.resolveTarget(tx, access, dto, VIEW);
      const l = await tx.productLaunch.create({
        data: { accountId: access.accountId, name: dto.name, description: dto.description ?? null, itemId: dto.itemId ?? null, launchOn: dayDate(dto.launchOn), checklist: cleanChecklist(dto.checklist ?? []), autoLive: dto.autoLive ?? true, createdById: access.userId },
      });
      await tx.productLaunchBranch.createMany({ data: target.branches.map((b) => ({ accountId: access.accountId, launchId: l.id, branchId: b.id })) });
      await audit(tx, access, { action: 'network.launch_saved', entityType: 'ProductLaunch', entityId: l.id, meta: { name: l.name, branches: target.branches.length } });
      return this.oneLaunch(tx, access, l.id);
    });
  }

  updateLaunch(access: Access, id: string, dto: UpdateLaunchDto, now = new Date()) {
    let touched: string[] = [];
    const res = this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      this.assertNetworkManager(access);
      const l = await tx.productLaunch.findUnique({ where: { id }, include: { branches: true } });
      if (!l) throw new NotFoundException('Lansman bulunamadı.');
      if (dto.launchOn && !isRealDay(dto.launchOn)) throw new BadRequestException('Geçersiz tarih.');
      if (l.status === 'LIVE' && dto.itemId !== undefined && dto.itemId !== l.itemId) throw new BadRequestException('Satıştaki lansmanın ürünü değişmez; önce satışı geri alın.');
      await this.assertItem(tx, dto.itemId);
      const by = await this.actor(tx, access);
      // Durum değişikliği kasaya yansır: LIVE ürünü açar, LIVE'dan çıkış geri alır.
      if (dto.status === 'LIVE' && l.status !== 'LIVE') {
        const itemId = dto.itemId !== undefined ? dto.itemId : l.itemId;
        touched = await this.trackLaunch(tx, access.accountId, { id: access.membershipId, name: by, reason: l.name }, itemId, () => this.goLive(tx, access.accountId, { ...l, itemId }, by, now));
        await audit(tx, access, { action: 'network.launch_live', entityType: 'ProductLaunch', entityId: id, meta: { branches: touched.length } });
      } else if (dto.status && dto.status !== 'LIVE' && l.status === 'LIVE') {
        const itemId = (l.posBefore as unknown as LaunchPosBefore | null)?.itemId ?? null;
        touched = await this.trackLaunch(tx, access.accountId, { id: access.membershipId, name: by, reason: l.name }, itemId, () => this.revertLive(tx, access.accountId, l));
        await audit(tx, access, { action: 'network.launch_reverted', entityType: 'ProductLaunch', entityId: id, meta: { branches: touched.length } });
      }
      await tx.productLaunch.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          itemId: dto.itemId,
          launchOn: dto.launchOn ? dayDate(dto.launchOn) : undefined,
          status: dto.status === 'LIVE' ? undefined : dto.status,
          checklist: dto.checklist ? cleanChecklist(dto.checklist) : undefined,
          autoLive: dto.autoLive,
        },
      });
      await audit(tx, access, { action: 'network.launch_saved', entityType: 'ProductLaunch', entityId: id, meta: { name: dto.name ?? l.name, status: dto.status ?? l.status } });
      return this.oneLaunch(tx, access, id);
    });
    return res.then((r) => {
      if (touched.length) this.events.publish(touched, { type: 'menu' });
      return r;
    });
  }

  /** Lansmanı hedef şubelerde kasada satışa açar. */
  launchLive(access: Access, id: string, now = new Date()) {
    return this.updateLaunch(access, id, { status: 'LIVE' }, now);
  }

  /** Satışa açmayı geri alır: kasa eski hâline döner, lansman planlanmışa iner ve kendiliğinden açılmaz. */
  launchRevert(access: Access, id: string, now = new Date()) {
    return this.updateLaunch(access, id, { status: 'PLANNED', autoLive: false }, now);
  }

  private async actor(tx: Tx, access: Access): Promise<string | null> {
    const m = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
    return m?.user.fullName ?? null;
  }

  /** Lansmanla satışı açılan ya da kapanan şubelere menü değişikliği bildirimi gider. */
  private async trackLaunch<T>(tx: Tx, accountId: string, by: MenuActor, itemId: string | null, work: () => Promise<T>): Promise<T> {
    const item = itemId ? await tx.posMenuItem.findUnique({ where: { id: itemId }, select: { businessId: true } }) : null;
    if (!item) return work();
    await lockItems(tx, accountId, [itemId!]);
    return trackMenu(tx, { accountId, businessId: item.businessId }, by, [itemId!], work);
  }

  /**
   * Ürünü hedef şubelerde satışa açar: şubedeki kapalı satış durumu açılır,
   * tükendi işareti kalkar. Ürün işletmede kapalıysa açılır, hedef dışındaki
   * şubelerde ise kapalı tutulur (lansman yalnız hedefte başlar). Önceki
   * durum `posBefore`'a yazılır; dokunulan şubeleri döner.
   */
  private async goLive(tx: Tx, accountId: string, l: { id: string; itemId: string | null; branches: { branchId: string }[] }, by: string | null, now: Date): Promise<string[]> {
    if (!l.itemId) throw new BadRequestException('Kasada satışa açmak için lansmana kasa ürünü bağlayın.');
    const item = await tx.posMenuItem.findUnique({ where: { id: l.itemId }, select: { id: true, businessId: true, active: true, archivedAt: true } });
    if (!item || item.archivedAt) throw new BadRequestException('Bağlı kasa ürünü bulunamadı ya da arşivde.');
    const all = await tx.branch.findMany({ where: { businessId: item.businessId, archivedAt: null }, select: { id: true } });
    const wanted = new Set(l.branches.map((b) => b.branchId));
    const targets = all.filter((b) => wanted.has(b.id)).map((b) => b.id);
    if (!targets.length) throw new BadRequestException('Hedef şubelerden hiçbiri ürünün işletmesinde değil.');
    const others = item.active ? [] : all.map((b) => b.id).filter((b) => !wanted.has(b));
    const touched = [...targets, ...others];
    const prices = await tx.posMenuItemPrice.findMany({ where: { itemId: item.id, branchId: { in: touched } }, select: { branchId: true, price: true, available: true, staffPoints: true, taxRateBp: true } });
    const outs = await tx.posStockOut.findMany({ where: { menuItemId: item.id, branchId: { in: targets } } });
    const before: LaunchPosBefore = {
      itemId: item.id,
      itemActive: item.active,
      touched,
      prices: prices.map((p) => ({ branchId: p.branchId, price: p.price, available: p.available, staffPoints: p.staffPoints, taxRateBp: p.taxRateBp })),
      stockOuts: outs.map((o) => ({ branchId: o.branchId, name: o.name, remaining: o.remaining, remainingMilli: o.remainingMilli, reason: o.reason, setByMembershipId: o.setByMembershipId, setByName: o.setByName })),
    };
    if (!item.active) await tx.posMenuItem.update({ where: { id: item.id }, data: { active: true } });
    for (const branchId of others) {
      await tx.posMenuItemPrice.upsert({
        where: { itemId_branchId: { itemId: item.id, branchId } },
        create: { accountId, itemId: item.id, branchId, price: null, available: false, updatedByName: by },
        update: { available: false, updatedByName: by },
      });
    }
    for (const branchId of targets) {
      const row = prices.find((p) => p.branchId === branchId);
      if (!row || row.available) continue;
      if (row.price === null && row.staffPoints === null && row.taxRateBp === null) await tx.posMenuItemPrice.deleteMany({ where: { itemId: item.id, branchId } });
      else await tx.posMenuItemPrice.update({ where: { itemId_branchId: { itemId: item.id, branchId } }, data: { available: true, updatedByName: by } });
    }
    if (outs.length) await removeStockOuts(tx, accountId, { id: { in: outs.map((o) => o.id) } }, 'launch', by ?? undefined);
    await tx.productLaunch.update({ where: { id: l.id }, data: { status: 'LIVE', liveAt: now, liveByName: by, posBefore: before as unknown as Prisma.InputJsonValue } });
    return touched;
  }

  /** `goLive`'ın yaptığını geri alır (dokunulan şubelerin satış durumu, tükendi işaretleri, ürünün açıklığı). */
  private async revertLive(tx: Tx, accountId: string, l: { id: string; posBefore: Prisma.JsonValue }): Promise<string[]> {
    const before = l.posBefore as unknown as LaunchPosBefore | null;
    if (before?.itemId) {
      const item = await tx.posMenuItem.findUnique({ where: { id: before.itemId }, select: { id: true } });
      if (item) {
        await tx.posMenuItem.update({ where: { id: item.id }, data: { active: before.itemActive } });
        await tx.posMenuItemPrice.deleteMany({ where: { itemId: item.id, branchId: { in: before.touched } } });
        const live = new Set((await tx.branch.findMany({ where: { id: { in: before.touched } }, select: { id: true } })).map((b) => b.id));
        const rows = before.prices.filter((p) => live.has(p.branchId));
        if (rows.length) await tx.posMenuItemPrice.createMany({ data: rows.map((p) => ({ accountId, itemId: item.id, branchId: p.branchId, price: p.price, available: p.available, staffPoints: p.staffPoints, taxRateBp: p.taxRateBp ?? null })) });
        const outs = before.stockOuts.filter((o) => live.has(o.branchId));
        if (outs.length) await tx.posStockOut.createMany({ data: outs.map((o) => ({ accountId, menuItemId: item.id, ...o })), skipDuplicates: true });
      }
    }
    await tx.productLaunch.update({ where: { id: l.id }, data: { liveAt: null, liveByName: null, posBefore: Prisma.DbNull } });
    return before?.touched ?? [];
  }

  /** Lansman günü gelmiş, kendiliğinden açılacak lansmanları bütün hesaplarda satışa açar (zamanlayıcı). */
  async openDueLaunches(now = new Date()): Promise<number> {
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT product_launch_due_account_ids AS id FROM product_launch_due_account_ids()`));
    let opened = 0;
    for (const { id: accountId } of rows) {
      const touched: string[] = [];
      try {
        opened += await this.db.run({ accountId }, async (tx) => {
          const due = await tx.productLaunch.findMany({ where: { status: 'PLANNED', autoLive: true, itemId: { not: null }, launchOn: { lte: dayDate(todayIn(now)) } }, include: { branches: true } });
          let n = 0;
          for (const l of due) {
            try {
              const work = { id: null, name: null, reason: l.name, batch: `launch:${l.id}` };
              touched.push(...(await this.trackLaunch(tx, accountId, work, l.itemId, () => this.goLive(tx, accountId, l, 'Lansman günü (kendiliğinden)', now))));
              n += 1;
            } catch {
              // Açılamayan lansman (ürün arşivde, hedef başka işletmede) bir daha denenmesin.
              await tx.productLaunch.update({ where: { id: l.id }, data: { autoLive: false } });
            }
          }
          return n;
        });
      } finally {
        if (touched.length) this.events.publish(touched, { type: 'menu' });
      }
    }
    return opened;
  }

  addLaunchBranches(access: Access, id: string, t: TargetDto) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      this.assertNetworkManager(access);
      const l = await tx.productLaunch.findUnique({ where: { id } });
      if (!l) throw new NotFoundException('Lansman bulunamadı.');
      const target = await this.resolveTarget(tx, access, t, VIEW);
      await tx.productLaunchBranch.createMany({ data: target.branches.map((b) => ({ accountId: access.accountId, launchId: id, branchId: b.id })), skipDuplicates: true });
      return this.oneLaunch(tx, access, id);
    });
  }

  /** Şubenin elle hazırlık maddesini işaretler; bütün maddeler (otomatikler dahil) tamamsa şube hazır sayılır. */
  setLaunchCheck(access: Access, id: string, branchId: string, item: string, done: boolean, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const lb = await tx.productLaunchBranch.findUnique({ where: { launchId_branchId: { launchId: id, branchId } }, include: { launch: true } });
      if (!lb) throw new NotFoundException('Lansman bu şubede yok.');
      const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, businessId: true } });
      if (!branch || !access.coversBranch(VIEW, branch)) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch(EDIT, branch) && !access.coversBranch('TASK_MANAGE', branch)) throw new ForbiddenException('Bu şubenin hazırlığını işaretleyemezsiniz.');
      if (lb.launch.status === 'CANCELLED') throw new BadRequestException('İptal edilen lansmanda işaretleme yapılamaz.');
      const manual = cleanChecklist(Array.isArray(lb.launch.checklist) ? (lb.launch.checklist as unknown[]).filter((x): x is string => typeof x === 'string') : []);
      if (!manual.includes(item)) throw new BadRequestException('Bu madde lansmanın hazırlık listesinde yok.');
      const checks = { ...((lb.checks ?? {}) as Record<string, unknown>) };
      if (done) checks[item] = { at: now.toISOString(), by: await this.memberName(tx, access) };
      else delete checks[item];
      await tx.productLaunchBranch.update({ where: { id: lb.id }, data: { checks: checks as Prisma.InputJsonValue } });
      const view = await this.oneLaunch(tx, access, id, now);
      const row = view.branches.find((b) => b.branchId === branchId);
      // Hazır olduğu an kaydedilir; hazır olmaktan çıkarsa silinir.
      const readyAt = row?.ready ? (lb.readyAt ?? now) : null;
      if ((readyAt === null) !== (lb.readyAt === null)) await tx.productLaunchBranch.update({ where: { id: lb.id }, data: { readyAt } });
      await audit(tx, access, { action: 'network.launch_check_set', entityType: 'ProductLaunch', entityId: id, meta: { branch: branch.name, item, done } });
      return this.oneLaunch(tx, access, id, now);
    });
  }
}

/**
 * Lansman gününde ürünü hedef şubelerde kasada satışa açar.
 * `PRODUCT_LAUNCH_CHECK_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 */
@Injectable()
export class ProductLaunchScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ProductLaunches');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly network: NetworkService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.PRODUCT_LAUNCH_CHECK_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    setTimeout(() => void this.tick(), 30_000).unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return 0;
    this.running = true;
    try {
      const opened = await this.network.openDueLaunches(now);
      if (opened) this.logger.log(`${opened} ürün lansmanı kasada satışa açıldı.`);
      return opened;
    } catch (e) {
      this.logger.error(`Lansman kontrolü çalışmadı: ${(e as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
