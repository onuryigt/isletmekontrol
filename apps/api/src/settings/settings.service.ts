/**
 * Ayarlar merkezi ve işletme bilgileri (54. aşama, G9).
 *
 *  - İşletme logosu: yalnız PNG, JPEG ya da WebP, en çok 1 MB. SVG kabul
 *    edilmez (betik taşıyabilir). Dosyanın türü ilk baytlarından anlaşılır.
 *  - Şube haftalık çalışma saatleri: gün gün açılış, kapanış, kapalı gün.
 *    Kaydedilince şubenin ciro hedefi varsa onun açılış-kapanış saati aynı
 *    değerden doldurulur. İş günü kesim saati kendiliğinden değişmez; öneri döner.
 *  - Ayar özeti: ayar kartlarındaki sayılar (kişinin görebildiği alanlar için)
 *    ve işlem geçmişinden son ayar değişiklikleri.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { AccountFileStorage, detectSupportFile, LOGO_MAX_BYTES, TAX_CERTIFICATE_MAX_BYTES } from '../account/account-files';
import { audit, AUDIT_ACTIONS } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { PosEventsService } from '../pos/events.service';
import { printKitChanged } from '../pos/printing/print-kit-changed';
import { defaultIntradayFrom, validateHours } from '../sales/targets.service';
import { detectImage } from '../workforce/task-photo-storage';
import { HolidayPolicyDto, SpecialDayDto, WorkingHoursDto } from './settings.dto';
import { addDays, localClock } from '../common/clock';
import { loadHolidayCalendar } from './holiday-calendar';
import { resolveDay, upcomingDays } from './holiday-hours';

/** Tatil ve istisna günleri bugünden bu kadar gün ileriye listelenir/yazılır. */
const HOLIDAY_HORIZON_DAYS = 366;
import { defaultWeek, suggestedCutoffHour, targetHoursFromWeek, WorkingDay } from './working-hours';
import { labelText } from '../i18n/label-text';

/** Ayar özetindeki son değişikliklerde gösterilen eylemler (önek). */
const SETTINGS_ACTION_PREFIXES = [
  'account.updated',
  'business.',
  'branch.',
  'role.',
  'module.',
  'member.permission_override',
  'sales.day_rule',
  'hr_score.',
  'attendance_policy',
  'break',
  'leave_policy',
  'leave_type',
  'finance.settings',
  'stock.settings',
  'reminder',
  'quiet_hours',
];

/** Ayar kartı sayıları: anahtar, izin ve sayım. İzni olmayan kişiye o sayı dönmez. */
const COUNTS: { key: string; permission: string; count: (tx: Tx) => Promise<number> }[] = [
  { key: 'businesses', permission: 'BUSINESS_VIEW', count: (tx) => tx.business.count({ where: { archivedAt: null } }) },
  { key: 'branches', permission: 'BRANCH_VIEW', count: (tx) => tx.branch.count({ where: { archivedAt: null } }) },
  { key: 'roles', permission: 'ROLE_VIEW', count: (tx) => tx.role.count() },
  { key: 'members', permission: 'MEMBER_VIEW', count: (tx) => tx.membership.count({ where: { status: 'ACTIVE' } }) },
  { key: 'shiftTemplates', permission: 'SHIFT_MANAGE', count: (tx) => tx.shiftTemplate.count() },
  { key: 'breakTypes', permission: 'ATTENDANCE_MANAGE', count: (tx) => tx.breakType.count() },
  { key: 'attendancePolicies', permission: 'ATTENDANCE_MANAGE', count: (tx) => tx.attendancePolicy.count() },
  { key: 'leaveTypes', permission: 'LEAVE_MANAGE', count: (tx) => tx.leaveTypeSetting.count() },
  { key: 'reminderPolicies', permission: 'ACCOUNT_MANAGE', count: (tx) => tx.reminderPolicy.count() },
  { key: 'quietHours', permission: 'ACCOUNT_MANAGE', count: (tx) => tx.branchQuietHours.count() },
  { key: 'expenseCategories', permission: 'FINANCE_MANAGE', count: (tx) => tx.expenseCategory.count() },
  { key: 'vatGroups', permission: 'FINANCE_MANAGE', count: (tx) => tx.vatGroup.count() },
  { key: 'stockWarehouses', permission: 'STOCK_MANAGE', count: (tx) => tx.stockWarehouse.count() },
  { key: 'stockUnits', permission: 'STOCK_MANAGE', count: (tx) => tx.stockUnit.count() },
  { key: 'salesSources', permission: 'SALES_MANAGE', count: (tx) => tx.salesSource.count() },
  { key: 'inspectionForms', permission: 'INSPECTION_MANAGE', count: (tx) => tx.inspectionForm.count() },
  { key: 'personnelDocumentTypes', permission: 'PERSONNEL_MANAGE', count: (tx) => tx.personnelDocumentType.count() },
  { key: 'ackDocumentTypes', permission: 'DOC_ACK_MANAGE', count: (tx) => tx.ackDocumentType.count() },
  { key: 'branchWorkingHours', permission: 'BRANCH_VIEW', count: async (tx) => (await tx.branchWorkingHours.groupBy({ by: ['branchId'] })).length },
];

@Injectable()
export class SettingsService {
  constructor(
    private readonly db: PrismaService,
    private readonly files: AccountFileStorage,
    private readonly events: PosEventsService,
  ) {}

  // ---- logo ----

  private async business(tx: Tx, access: Access, id: string, permission: 'BUSINESS_VIEW' | 'BUSINESS_UPDATE') {
    const b = await tx.business.findUnique({ where: { id } });
    if (!b || !access.coversBusiness('BUSINESS_VIEW', b.id)) throw new NotFoundException('İşletme bulunamadı.');
    if (permission === 'BUSINESS_UPDATE' && !access.coversBusiness('BUSINESS_UPDATE', b.id)) {
      throw new ForbiddenException('Bu işletmeyi düzenleme yetkiniz yok.');
    }
    return b;
  }

  async uploadLogo(access: Access, businessId: string, file: { buffer: Buffer; size: number } | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Logo dosyası seçin.');
    if (file.size > LOGO_MAX_BYTES) throw new BadRequestException('Logo en fazla 1 MB olabilir.');
    const kind = detectImage(file.buffer);
    if (!kind) throw new BadRequestException('Logo PNG, JPEG ya da WebP olmalı.');
    const key = AccountFileStorage.logoKey(access.accountId, businessId, randomUUID(), kind.ext);
    const old = await this.db.run(access, (tx) => this.business(tx, access, businessId, 'BUSINESS_UPDATE'));
    await this.files.save(key, file.buffer);
    try {
      const updated = await this.db.run(access, async (tx) => {
        const b = await tx.business.update({ where: { id: businessId }, data: { logoKey: key, logoMime: kind.mime, logoUpdatedAt: new Date() } });
        await audit(tx, access, { action: 'business.logo_updated', entityType: 'Business', entityId: businessId, meta: { name: b.name, bytes: file.size } });
        await printKitChanged(tx, this.events, { businessId });
        return b;
      });
      if (old.logoKey && old.logoKey !== key) await this.files.remove(old.logoKey);
      return updated;
    } catch (e) {
      await this.files.remove(key);
      throw e;
    }
  }

  async removeLogo(access: Access, businessId: string) {
    const { business, oldKey } = await this.db.run(access, async (tx) => {
      const b = await this.business(tx, access, businessId, 'BUSINESS_UPDATE');
      if (!b.logoKey) return { business: b, oldKey: null };
      const u = await tx.business.update({ where: { id: businessId }, data: { logoKey: null, logoMime: null, logoUpdatedAt: new Date() } });
      await audit(tx, access, { action: 'business.logo_removed', entityType: 'Business', entityId: businessId, meta: { name: b.name } });
      await printKitChanged(tx, this.events, { businessId });
      return { business: u, oldKey: b.logoKey };
    });
    await this.files.remove(oldKey);
    return business;
  }

  async readLogo(access: Access, businessId: string) {
    const b = await this.db.run(access, (tx) => this.business(tx, access, businessId, 'BUSINESS_VIEW'));
    if (!b.logoKey || !b.logoMime) throw new NotFoundException('Bu işletmenin logosu yok.');
    const data = await this.files.read(b.logoKey).catch(() => null);
    if (!data) throw new NotFoundException('Logo dosyası bulunamadı.');
    const ext = b.logoMime.split('/')[1] === 'jpeg' ? 'jpg' : b.logoMime.split('/')[1];
    return { data, mime: b.logoMime, name: `logo.${ext}` };
  }

  // ---- vergi levhası ----

  async uploadTaxCertificate(access: Access, businessId: string, file: { buffer: Buffer; size: number } | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Vergi levhası dosyası seçin.');
    if (file.size > TAX_CERTIFICATE_MAX_BYTES) throw new BadRequestException('Vergi levhası en fazla 5 MB olabilir.');
    const kind = detectSupportFile(file.buffer);
    if (!kind || kind.mime === 'image/gif') throw new BadRequestException('Vergi levhası PDF, PNG, JPEG ya da WebP olmalı.');
    const key = AccountFileStorage.taxCertificateKey(access.accountId, businessId, randomUUID(), kind.ext);
    const old = await this.db.run(access, (tx) => this.business(tx, access, businessId, 'BUSINESS_UPDATE'));
    await this.files.save(key, file.buffer);
    try {
      const updated = await this.db.run(access, async (tx) => {
        const b = await tx.business.update({ where: { id: businessId }, data: { taxCertificateKey: key, taxCertificateMime: kind.mime, taxCertificateUpdatedAt: new Date() } });
        await audit(tx, access, { action: 'business.tax_certificate_updated', entityType: 'Business', entityId: businessId, meta: { name: b.name, bytes: file.size, mime: kind.mime } });
        return b;
      });
      if (old.taxCertificateKey && old.taxCertificateKey !== key) await this.files.remove(old.taxCertificateKey);
      return updated;
    } catch (e) {
      await this.files.remove(key);
      throw e;
    }
  }

  async removeTaxCertificate(access: Access, businessId: string) {
    const { business, oldKey } = await this.db.run(access, async (tx) => {
      const b = await this.business(tx, access, businessId, 'BUSINESS_UPDATE');
      if (!b.taxCertificateKey) return { business: b, oldKey: null };
      const u = await tx.business.update({ where: { id: businessId }, data: { taxCertificateKey: null, taxCertificateMime: null, taxCertificateUpdatedAt: new Date() } });
      await audit(tx, access, { action: 'business.tax_certificate_removed', entityType: 'Business', entityId: businessId, meta: { name: b.name } });
      return { business: u, oldKey: b.taxCertificateKey };
    });
    await this.files.remove(oldKey);
    return business;
  }

  async readTaxCertificate(access: Access, businessId: string) {
    const b = await this.db.run(access, (tx) => this.business(tx, access, businessId, 'BUSINESS_VIEW'));
    if (!b.taxCertificateKey || !b.taxCertificateMime) throw new NotFoundException('Bu işletmenin vergi levhası yüklenmemiş.');
    const data = await this.files.read(b.taxCertificateKey).catch(() => null);
    if (!data) throw new NotFoundException('Vergi levhası dosyası bulunamadı.');
    const ext = b.taxCertificateMime === 'application/pdf' ? 'pdf' : b.taxCertificateMime === 'image/jpeg' ? 'jpg' : b.taxCertificateMime.split('/')[1];
    return { data, mime: b.taxCertificateMime, name: `vergi-levhasi.${ext}` };
  }

  // ---- çalışma saatleri ----

  private async branch(tx: Tx, access: Access, id: string) {
    const b = await tx.branch.findUnique({
      where: { id },
      include: { salesTarget: { select: { openHour: true, closeHour: true } }, business: { select: { name: true, timezone: true } } },
    });
    if (!b || !access.coversBranch('BRANCH_VIEW', b)) throw new NotFoundException('Şube bulunamadı.');
    return b;
  }

  private async view(tx: Tx, access: Access, branchId: string) {
    const b = await this.branch(tx, access, branchId);
    const rows = await tx.branchWorkingHours.findMany({ where: { branchId }, orderBy: { weekday: 'asc' } });
    const configured = rows.length === 7;
    const days: WorkingDay[] = configured
      ? rows.map((r) => ({ weekday: r.weekday, closed: r.closed, openMinute: r.openMinute, closeMinute: r.closeMinute }))
      : defaultWeek(b.salesTarget);
    const suggested = suggestedCutoffHour(days);
    return {
      branchId: b.id,
      branchName: b.name,
      businessName: b.business.name,
      configured,
      days,
      updatedAt: configured ? rows.reduce((a, r) => (r.updatedAt > a ? r.updatedAt : a), rows[0].updatedAt) : null,
      salesTarget: b.salesTarget ? { openHour: b.salesTarget.openHour, closeHour: b.salesTarget.closeHour } : null,
      dayCutoffHour: b.dayCutoffHour,
      suggestedCutoffHour: suggested,
      canEdit: access.coversBranch('BRANCH_UPDATE', b),
      ...(await this.holidayView(tx, b, configured ? days : [])),
    };
  }

  // ---- u-merkez F4: resmi tatil ve özel gün ----

  /** Bugünün geçerli saati, tatil kuralı ve önümüzdeki bir yılın tatil/istisna günleri. */
  private async holidayView(tx: Tx, b: { id: string; businessId: string; timezone: string | null; business: { timezone?: string | null } }, week: WorkingDay[]) {
    const tz = b.timezone ?? b.business.timezone ?? 'Europe/Istanbul';
    const today = localClock(new Date(), tz).day;
    const until = addDays(today, HOLIDAY_HORIZON_DAYS);
    const cal = await loadHolidayCalendar(tx, b, addDays(today, -1), until, week);
    return {
      closedOnHolidays: cal.closedOnHolidays,
      today: resolveDay(today, cal),
      specialDays: upcomingDays(today, until, cal),
    };
  }

  async setHolidayPolicy(access: Access, branchId: string, dto: HolidayPolicyDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.editableBranch(tx, access, branchId);
      await tx.branchHolidayPolicy.upsert({
        where: { branchId },
        create: { accountId: access.accountId, branchId, closedOnHolidays: dto.closedOnHolidays, updatedById: access.userId },
        update: { closedOnHolidays: dto.closedOnHolidays, updatedById: access.userId },
      });
      await audit(tx, access, { action: 'branch.holiday_policy_updated', entityType: 'Branch', entityId: branchId, meta: { name: b.name, closedOnHolidays: dto.closedOnHolidays } });
      return this.view(tx, access, branchId);
    });
  }

  async setSpecialDay(access: Access, branchId: string, date: string, dto: SpecialDayDto) {
    const hasHours = dto.openMinute != null || dto.closeMinute != null;
    if (hasHours && (dto.openMinute == null || dto.closeMinute == null)) throw new BadRequestException('Özel saat için açılış ve kapanışı birlikte girin.');
    if (hasHours && !dto.open) throw new BadRequestException('Kapalı gün için saat girilmez.');
    if (hasHours && dto.openMinute === dto.closeMinute) throw new BadRequestException('Açılış ve kapanış saati aynı olamaz.');
    return this.db.run(access, async (tx) => {
      const b = await this.editableBranch(tx, access, branchId);
      const tz = b.timezone ?? b.business.timezone ?? 'Europe/Istanbul';
      const today = localClock(new Date(), tz).day;
      if (date < today) throw new BadRequestException('Geçmiş bir gün için istisna yazılamaz.');
      if (date > addDays(today, HOLIDAY_HORIZON_DAYS)) throw new BadRequestException('İstisna en çok bir yıl sonrası için yazılabilir.');
      const data = {
        open: dto.open,
        openMinute: hasHours ? dto.openMinute! : null,
        closeMinute: hasHours ? dto.closeMinute! : null,
        note: dto.note?.trim() || null,
      };
      await tx.branchSpecialDay.upsert({
        where: { branchId_date: { branchId, date: new Date(`${date}T00:00:00.000Z`) } },
        create: { accountId: access.accountId, branchId, date: new Date(`${date}T00:00:00.000Z`), createdById: access.userId, ...data },
        update: data,
      });
      await audit(tx, access, { action: 'branch.special_day_set', entityType: 'Branch', entityId: branchId, meta: { name: b.name, date, open: dto.open } });
      return this.view(tx, access, branchId);
    });
  }

  async removeSpecialDay(access: Access, branchId: string, date: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.editableBranch(tx, access, branchId);
      const res = await tx.branchSpecialDay.deleteMany({ where: { branchId, date: new Date(`${date}T00:00:00.000Z`) } });
      if (!res.count) throw new NotFoundException('Bu gün için istisna yok.');
      await audit(tx, access, { action: 'branch.special_day_removed', entityType: 'Branch', entityId: branchId, meta: { name: b.name, date } });
      return this.view(tx, access, branchId);
    });
  }

  private async editableBranch(tx: Tx, access: Access, branchId: string) {
    const b = await this.branch(tx, access, branchId);
    if (b.archivedAt) throw new BadRequestException('Arşivdeki şubenin saatleri değiştirilemez.');
    if (!access.coversBranch('BRANCH_UPDATE', b)) throw new ForbiddenException('Bu şubeyi düzenleme yetkiniz yok.');
    return b;
  }

  workingHours(access: Access, branchId: string) {
    return this.db.run(access, (tx) => this.view(tx, access, branchId));
  }

  async setWorkingHours(access: Access, branchId: string, dto: WorkingHoursDto) {
    const weekdays = new Set(dto.days.map((d) => d.weekday));
    if (weekdays.size !== 7) throw new BadRequestException('Haftanın yedi günü birer kez gönderilmeli.');
    for (const d of dto.days) {
      if (!d.closed && d.openMinute === d.closeMinute) {
        throw new BadRequestException('Açılış ve kapanış saati aynı olamaz (24 saat açık için 00:00 - 23:59 girin).');
      }
    }
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, branchId);
      if (b.archivedAt) throw new BadRequestException('Arşivdeki şubenin saatleri değiştirilemez.');
      if (!access.coversBranch('BRANCH_UPDATE', b)) throw new ForbiddenException('Bu şubeyi düzenleme yetkiniz yok.');
      const days = [...dto.days].sort((a, z) => a.weekday - z.weekday);
      const before = await tx.branchWorkingHours.findMany({ where: { branchId } });
      for (const d of days) {
        // Değişmeyen günün değişme zamanı da değişmez: geç açılış hesabı o günden öncesine bakmaz.
        if (before.some((x) => x.weekday === d.weekday && x.closed === d.closed && x.openMinute === d.openMinute && x.closeMinute === d.closeMinute)) continue;
        const data = { closed: d.closed, openMinute: d.openMinute, closeMinute: d.closeMinute, updatedById: access.userId };
        await tx.branchWorkingHours.upsert({
          where: { branchId_weekday: { branchId, weekday: d.weekday } },
          create: { accountId: access.accountId, branchId, weekday: d.weekday, ...data },
          update: data,
        });
      }
      const salesTargetSynced = await this.syncSalesTarget(tx, branchId, days);
      await audit(tx, access, {
        action: 'branch.working_hours_updated',
        entityType: 'Branch',
        entityId: branchId,
        meta: { name: b.name, closedDays: days.filter((d) => d.closed).map((d) => d.weekday), salesTargetSynced },
      });
      return { ...(await this.view(tx, access, branchId)), salesTargetSynced };
    });
  }

  /**
   * Ciro hedefi varsa açılış-kapanış saatini haftanın düzeninden doldurur.
   * Gün içi kontrol saati yeni aralığın dışında kalırsa varsayılana, dünün
   * kontrol saati kapanıştan önce kalırsa kapanışa çekilir. Yine geçersizse dokunmaz.
   */
  private async syncSalesTarget(tx: Tx, branchId: string, days: WorkingDay[]): Promise<boolean> {
    const target = await tx.branchSalesTarget.findFirst({ where: { branchId } });
    if (!target) return false;
    const hours = targetHoursFromWeek(days);
    if (!hours) return false;
    const next = {
      openHour: hours.openHour,
      closeHour: hours.closeHour,
      intradayFromHour: target.intradayFromHour,
      checkHour: target.checkHour,
      noSalesMinutes: target.noSalesMinutes,
    };
    const fits = () => {
      try {
        validateHours(next);
        return true;
      } catch {
        return false;
      }
    };
    if (!fits()) next.intradayFromHour = defaultIntradayFrom(hours);
    if (!fits() && hours.closeHour < hours.openHour) next.checkHour = Math.min(23, hours.closeHour);
    if (!fits()) return false;
    if (next.openHour === target.openHour && next.closeHour === target.closeHour) return true;
    await tx.branchSalesTarget.update({
      where: { id: target.id },
      data: { openHour: next.openHour, closeHour: next.closeHour, intradayFromHour: next.intradayFromHour, checkHour: next.checkHour },
    });
    return true;
  }

  // ---- ayar özeti ----

  async overview(access: Access) {
    return this.db.run(access, async (tx) => {
      const counts: Record<string, number> = {};
      for (const c of COUNTS) {
        if (access.has(c.permission)) counts[c.key] = await c.count(tx);
      }
      let modules: { key: string; enabled: boolean }[] | null = null;
      if (access.has('ACCOUNT_MANAGE')) {
        modules = Object.entries(access.moduleMap()).map(([key, enabled]) => ({ key, enabled }));
      }
      const canSeeHistory = access.isOwner || access.scopeOf('AUDIT_VIEW') === 'ACCOUNT';
      let recentChanges: { id: string; action: string; label: string; actorName: string | null; entityType: string | null; entityId: string | null; createdAt: Date }[] | null = null;
      if (canSeeHistory) {
        const rows = await tx.auditLog.findMany({
          where: { OR: SETTINGS_ACTION_PREFIXES.map((p) => ({ action: { startsWith: p } })) },
          orderBy: { createdAt: 'desc' },
          take: 8,
        });
        const ids = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
        const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
        const names = new Map(users.map((u) => [u.id, u.fullName]));
        recentChanges = rows.map((r) => ({
          id: r.id,
          action: r.action,
          label: labelText((AUDIT_ACTIONS as Record<string, string>)[r.action]) ?? r.action,
          actorName: (r.meta as Record<string, unknown>)?.platform === true ? labelText('Destek ekibi') : r.actorUserId ? (names.get(r.actorUserId) ?? labelText('Silinmiş kişi')) : null,
          entityType: r.entityType,
          entityId: r.entityId,
          createdAt: r.createdAt,
        }));
      }
      const branchWhere = access.branchWhere('BRANCH_VIEW');
      const branches = branchWhere
        ? await tx.branch.findMany({
            where: { AND: [branchWhere, { archivedAt: null }] },
            select: { id: true, name: true, businessId: true, dayCutoffHour: true },
            orderBy: { createdAt: 'asc' },
          })
        : [];
      const configured = branches.length
        ? new Set((await tx.branchWorkingHours.groupBy({ by: ['branchId'], where: { branchId: { in: branches.map((b) => b.id) } } })).map((g) => g.branchId))
        : new Set<string>();
      return {
        counts,
        modules,
        recentChanges,
        branches: branches.map((b) => ({ ...b, workingHoursConfigured: configured.has(b.id) })),
      };
    });
  }
}
