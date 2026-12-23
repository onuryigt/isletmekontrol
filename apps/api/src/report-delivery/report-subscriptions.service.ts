/**
 * E-postayla rapor aboneliği (rapor3): günlük ya da haftalık satış özeti.
 *
 * Güvenlik kuralları:
 *  - Özet, aboneliği en son kaydeden kişinin O ANKİ yetkisiyle hesaplanır;
 *    kapsamı (işletme/şube) o kişinin göremediği yere genişletilemez.
 *  - İşletme kullanıcısı alıcı, özetteki her şubenin satışını görme iznine
 *    sahip olmalıdır; izni yoksa kaydedilemez, sonradan kaybederse o alıcıya
 *    gönderilmez ("atlandı" olarak teslim kaydına düşer).
 *  - Hesap dışı e-posta adresi yalnız hesap sahibi ya da satış yönetim izni
 *    olan kişinin aboneliğinde bulunabilir.
 *  - Aynı dönem aynı alıcıya iki kez gitmez (teslim kaydında tekil anahtar,
 *    abonelikte iyimser kilit).
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type ReportSubscription } from '@prisma/client';

import { Access, type BranchRef } from '../access/access';
import { AccessService } from '../access/access.service';
import { seesMember } from '../access/member-visibility';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { franchiseDaily } from '../franchise-office/franchise-daily';
import { appName, appUrl, MAIL_SENDER, MAX_ATTACHMENT_BYTES, type MailAttachment, type MailSender } from '../mail/mail';
import { buildXlsx } from '../timesheet/xlsx';
import { SalesReportsService } from '../sales/sales-reports.service';
import { businessModelOf } from '../accounts/business-model';
import type { DepthQueryDto } from '../sales/dto';
import { buildNetwork, treatLimits } from '../sales/network-reports';
import { loadThresholds } from '../sales/sales-report-settings';
import { comparable, type CurrencyInfo, moneyUnit, settingDiffers, storedCurrencies } from '../sales/currency';
import { SalesBudgetsService } from '../sales/budgets.service';
import { MONTH_LABELS } from '../sales/budgets';
import type { WorkingHoursQueryDto } from '../workforce/phase41.dto';
import { WorkingHoursService } from '../workforce/working-hours.service';
import { mobileDigest } from './mobile-digest';
import { workHoursAlerts, workHoursLimitText } from './work-hours-alert';
import {
  attachmentName,
  chartAttachmentName,
  salesChartSvg,
  type DigestData,
  digestSheets,
  nextRunAt,
  periodFor,
  renderDigest,
  scheduleLabel,
  SECTION_CATALOG,
  SECTION_KEYS,
  type SectionKey,
  validTimeZone,
  WEEKDAY_LABELS,
} from './digest';
import { SaveReportSubscriptionDto } from './report-delivery.dto';
import { accountLanguage, recipientLanguage, requestLanguage } from '../i18n/language';
import type { Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { emailText, PANEL_USERS } from '../members/login-type';

const DEFAULT_TZ = 'Europe/Istanbul';
const MAX_RECIPIENTS = 30;
/** Aynı abonelikte iki deneme gönderimi arasında en az bu kadar süre. */
const TEST_COOLDOWN_MS = 60_000;

interface Recipient {
  email: string;
  memberId: string | null;
  name: string | null;
}

const SELECTABLE_SELECT = {
  id: true,
  userId: true,
  user: { select: { fullName: true, email: true } },
  role: { select: { name: true, isOwner: true, permissions: { where: { permission: 'SALES_VIEW' }, select: { scope: true } } } },
  units: { select: { businessId: true, branchId: true, branch: { select: { businessId: true } } } },
} satisfies Prisma.MembershipSelect;
type SelectableMember = Prisma.MembershipGetPayload<{ select: typeof SELECTABLE_SELECT }>;

interface Normalized {
  name: string;
  sections: SectionKey[];
  frequency: 'DAILY' | 'WEEKLY';
  weekday: number | null;
  sendHour: number;
  timeZone: string;
  businessId: string | null;
  branchId: string | null;
  memberIds: string[];
  emails: string[];
  active: boolean;
  scopeLabel: string;
  attachXlsx: boolean;
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Injectable()
export class ReportSubscriptionsService {
  private readonly logger = new Logger('ReportSubscriptions');

  constructor(
    private readonly db: PrismaService,
    private readonly accessService: AccessService,
    private readonly sales: SalesReportsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    private readonly budgets: SalesBudgetsService,
    private readonly workingHours: WorkingHoursService,
  ) {}

  catalog() {
    return {
      sections: SECTION_CATALOG,
      weekdays: WEEKDAY_LABELS.map((label, i) => ({ value: i + 1, label })),
      defaultTimeZone: DEFAULT_TZ,
      maxRecipients: MAX_RECIPIENTS,
    };
  }

  /** Görebildiği (`visible`) her aboneliği yönetebilir mi? */
  private managesVisible(access: Access) {
    return access.isOwner || access.has('SALES_MANAGE');
  }

  private canExternal(access: Access) {
    return access.isOwner || access.has('SALES_MANAGE');
  }

  /**
   * Hesap kapsamındaki satış yöneticisi bütün abonelikleri, dar kapsamlı olan
   * kendininkileri ve kapsadığı işletme ile şubelerinkileri, diğerleri yalnız
   * kendininkini görür. İşletmesi seçilmemiş abonelik birden çok işletmenin
   * cirosunu taşıyabilir: yalnız hesabın her işletmesini kapsayana görünür.
   */
  private async visible(tx: Tx, access: Access): Promise<Prisma.ReportSubscriptionWhereInput> {
    const own = { ownerUserId: access.userId };
    const businessIds = access.isOwner ? 'ALL' : access.visibleBusinessIds('SALES_MANAGE');
    if (businessIds === 'ALL') return {};
    if (!businessIds) return own;
    const branches = await tx.branch.findMany({ where: access.branchWhere('SALES_MANAGE')!, select: { id: true } });
    const outside = await tx.business.count({ where: { id: { notIn: businessIds } } });
    return {
      OR: [
        own,
        { branchId: { in: branches.map((b) => b.id) } },
        { branchId: null, businessId: { in: businessIds } },
        ...(outside ? [] : [{ branchId: null, businessId: null }]),
      ],
    };
  }

  /**
   * Alıcı olarak seçilebilecek işletme kullanıcıları: üye listesindeki kuralla
   * görülebilen etkin üyeler. Kapsam dışındaki kişi yalnız, açılabilen bir
   * abonelikte zaten alıcıysa döner (`savedOnly`); ad ve e-postası o aboneliğin
   * önizlemesinde de yazar, rolü verilmez. Böylece kayıtlı abonelik
   * düzenlenirken alıcı kaybolmaz.
   */
  async recipientOptions(access: Access) {
    return this.db.run(access, async (tx) => {
      const { visible, saved } = await this.selectable(tx, access);
      const option = (m: SelectableMember, savedOnly: boolean) => ({
        id: m.id,
        name: m.user.fullName,
        email: emailText(m.user.email),
        role: savedOnly ? '' : m.role.name,
        canSeeSales: m.role.isOwner || m.role.permissions.length > 0,
        savedOnly,
      });
      return [...visible.map((m) => option(m, false)), ...saved.map((m) => option(m, true))];
    });
  }

  /** Alıcı seçilebilen etkin üyeler: görülebilenler ve yalnız kayıtlı aboneliklerden gelenler. */
  private async selectable(tx: Tx, access: Access) {
    const [members, subs] = await Promise.all([
      // E-postası olmayan kasa personeline rapor gönderilemez.
      tx.membership.findMany({ where: { status: 'ACTIVE', ...PANEL_USERS }, select: SELECTABLE_SELECT, orderBy: { user: { fullName: 'asc' } } }),
      tx.reportSubscription.findMany({ where: await this.visible(tx, access), select: { memberIds: true } }),
    ]);
    const used = new Set(subs.flatMap((s) => s.memberIds));
    return {
      visible: members.filter((m) => seesMember(access, m)),
      saved: members.filter((m) => !seesMember(access, m) && used.has(m.id)),
    };
  }

  private view(s: ReportSubscription & { _last?: { createdAt: Date; status: string } | null }) {
    return {
      id: s.id,
      name: s.name,
      sections: s.sections,
      frequency: s.frequency,
      weekday: s.weekday,
      sendHour: s.sendHour,
      timeZone: s.timeZone,
      scheduleLabel: scheduleLabel({ frequency: s.frequency as 'DAILY' | 'WEEKLY', weekday: s.weekday, sendHour: s.sendHour, timeZone: s.timeZone }),
      businessId: s.businessId,
      branchId: s.branchId,
      memberIds: s.memberIds,
      emails: s.emails,
      active: s.active,
      attachXlsx: s.attachXlsx,
      ownerUserId: s.ownerUserId,
      ownerName: s.ownerName,
      nextRunAt: s.active ? s.nextRunAt.toISOString() : null,
      lastRunAt: s.lastRunAt?.toISOString() ?? null,
      lastStatus: s.lastStatus,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  async list(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.reportSubscription.findMany({ where: await this.visible(tx, access), orderBy: [{ active: 'desc' }, { name: 'asc' }] });
      return rows.map((r) => ({ ...this.view(r), editable: this.editable(access, r) }));
    });
  }

  private editable(access: Access, s: Pick<ReportSubscription, 'ownerUserId'>) {
    return this.managesVisible(access) || s.ownerUserId === access.userId;
  }

  private async find(access: Access, id: string, tx: Tx) {
    const row = await tx.reportSubscription.findFirst({ where: { AND: [{ id }, await this.visible(tx, access)] } });
    if (!row) throw new NotFoundException('Abonelik bulunamadı.');
    return row;
  }

  /**
   * Kapsamı, alıcıları ve saat dilimini doğrular; kaydedenin yetkisiyle sınırlar.
   * Görülemeyen kayıtlı alıcı yalnız kendi aboneliğinde (`current`) ve o
   * aboneliğin kapsamı değişmeden kalabilir; yeni aboneliğe eklenemez.
   */
  private async normalize(access: Access, dto: SaveReportSubscriptionDto, current: Pick<ReportSubscription, 'memberIds' | 'businessId' | 'branchId'> | 'preview' | null): Promise<Normalized> {
    if (!access.has('SALES_VIEW')) throw new ForbiddenException('Satış raporlarını görme yetkiniz yok.');
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Abonelik adını yazın.');
    const sections = SECTION_KEYS.filter((k) => dto.sections.includes(k));
    if (!sections.length) throw new BadRequestException('En az bir bölüm seçin.');
    const weekday = dto.frequency === 'WEEKLY' ? (dto.weekday ?? null) : null;
    if (dto.frequency === 'WEEKLY' && !weekday) throw new BadRequestException('Haftalık gönderim için gün seçin.');
    const branchId = dto.branchId || null;
    const businessId = branchId ? null : dto.businessId || null;
    const scope = await this.db.run(access, (tx) => this.sales.scope(tx, access, { businessId: businessId ?? undefined, branchId: branchId ?? undefined }, new Date()));
    if (!scope.branches.length) throw new BadRequestException('Seçilen kapsamda satışını görebildiğiniz şube yok.');
    let timeZone = dto.timeZone?.trim() || scope.branches[0]?.timezone || DEFAULT_TZ;
    if (!validTimeZone(timeZone)) {
      if (dto.timeZone) throw new BadRequestException('Saat dilimi tanınmadı.');
      timeZone = DEFAULT_TZ;
    }
    const scopeLabel = branchId
      ? `${scope.branches[0].businessName} › ${scope.branches[0].name}`
      : businessId
        ? `${scope.branches[0].businessName} (bütün şubeler)`
        : 'Yetkinizdeki bütün şubeler';

    const memberIds = [...new Set(dto.memberIds.map((m) => m.toLowerCase()))];
    const refs: BranchRef[] = scope.branches.map((b) => ({ id: b.id, businessId: b.businessId }));
    const memberEmails = new Set<string>();
    if (memberIds.length) {
      const mayKeep = (id: string) =>
        current === 'preview' || (!!current && current.memberIds.includes(id) && current.businessId === businessId && current.branchId === branchId);
      const { visible, saved } = await this.db.run(access, (tx) => this.selectable(tx, access));
      const members = [...visible, ...saved.filter((m) => mayKeep(m.id))].filter((m) => memberIds.includes(m.id));
      if (members.length !== memberIds.length) throw new BadRequestException('Seçilen kullanıcılardan biri bulunamadı ya da etkin değil.');
      for (const m of members) {
        const ok = await this.memberCovers(m.userId, access.accountId, refs);
        if (!ok) throw new BadRequestException(tmsg('{name} bu kapsamdaki şubelerin satışlarını göremiyor; alıcı olarak eklenemez.', { name: m.user.fullName }));
        memberEmails.add(emailText(m.user.email).toLowerCase());
      }
    }
    const emails = [...new Set(dto.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))].filter((e) => !memberEmails.has(e));
    if (emails.length && !this.canExternal(access)) {
      throw new ForbiddenException('Hesap dışı e-posta adresine rapor göndermek için hesap sahibi ya da satış yönetim izni gerekir. İşletme kullanıcılarını seçin.');
    }
    if (memberIds.length + emails.length === 0) throw new BadRequestException('En az bir alıcı seçin.');
    if (memberIds.length + emails.length > MAX_RECIPIENTS) throw new BadRequestException(tmsg('En çok {max} alıcı eklenebilir.', { max: MAX_RECIPIENTS }));
    return { name, sections, frequency: dto.frequency, weekday, sendHour: dto.sendHour, timeZone, businessId, branchId, memberIds, emails, active: dto.active ?? true, scopeLabel, attachXlsx: dto.attachXlsx ?? true };
  }

  private async memberCovers(userId: string, accountId: string, refs: BranchRef[]) {
    const loaded = await this.accessService.load(userId, accountId);
    if (!loaded.ok || !loaded.access.has('SALES_VIEW')) return false;
    return refs.every((b) => loaded.access.coversBranch('SALES_VIEW', b));
  }

  private async ownerName(access: Access, tx: Tx) {
    const me = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
    return me?.fullName ?? 'Kullanıcı';
  }

  async create(access: Access, dto: SaveReportSubscriptionDto) {
    const n = await this.normalize(access, dto, null);
    const now = new Date();
    return this.db.run(access, async (tx) => {
      const row = await tx.reportSubscription.create({
        data: {
          accountId: access.accountId,
          name: n.name,
          sections: n.sections,
          frequency: n.frequency,
          weekday: n.weekday,
          sendHour: n.sendHour,
          timeZone: n.timeZone,
          businessId: n.businessId,
          branchId: n.branchId,
          memberIds: n.memberIds,
          emails: n.emails,
          active: n.active,
          attachXlsx: n.attachXlsx,
          ownerUserId: access.userId,
          ownerName: await this.ownerName(access, tx),
          nextRunAt: nextRunAt(n, now),
        },
      });
      await audit(tx, access, { action: 'report.subscription_created', entityType: 'REPORT_SUBSCRIPTION', entityId: row.id, meta: { name: n.name, frequency: n.frequency, recipients: n.memberIds.length + n.emails.length, external: n.emails.length } });
      return { ...this.view(row), editable: true };
    });
  }

  /** Kaydeden kişi aboneliğin yeni sahibi olur: özet artık onun yetkisiyle hesaplanır. */
  async update(access: Access, id: string, dto: SaveReportSubscriptionDto) {
    const existing = await this.db.run(access, (tx) => this.find(access, id, tx));
    if (!this.editable(access, existing)) throw new ForbiddenException('Bu aboneliği değiştiremezsiniz.');
    const n = await this.normalize(access, dto, existing);
    const now = new Date();
    return this.db.run(access, async (tx) => {
      const row = await tx.reportSubscription.update({
        where: { id },
        data: {
          name: n.name,
          sections: n.sections,
          frequency: n.frequency,
          weekday: n.weekday,
          sendHour: n.sendHour,
          timeZone: n.timeZone,
          businessId: n.businessId,
          branchId: n.branchId,
          memberIds: n.memberIds,
          emails: n.emails,
          active: n.active,
          attachXlsx: n.attachXlsx,
          ownerUserId: access.userId,
          ownerName: await this.ownerName(access, tx),
          nextRunAt: nextRunAt(n, now),
        },
      });
      await audit(tx, access, {
        action: 'report.subscription_updated',
        entityType: 'REPORT_SUBSCRIPTION',
        entityId: id,
        meta: { name: n.name, frequency: n.frequency, recipients: n.memberIds.length + n.emails.length, external: n.emails.length, previousOwner: existing.ownerUserId !== access.userId ? existing.ownerName : undefined },
      });
      return { ...this.view(row), editable: true };
    });
  }

  async toggle(access: Access, id: string, active: boolean) {
    return this.db.run(access, async (tx) => {
      const s = await this.find(access, id, tx);
      if (!this.editable(access, s)) throw new ForbiddenException('Bu aboneliği değiştiremezsiniz.');
      const row = await tx.reportSubscription.update({
        where: { id },
        data: { active, ...(active ? { nextRunAt: nextRunAt({ frequency: s.frequency as 'DAILY' | 'WEEKLY', weekday: s.weekday, sendHour: s.sendHour, timeZone: s.timeZone }, new Date()) } : {}) },
      });
      await audit(tx, access, { action: 'report.subscription_toggled', entityType: 'REPORT_SUBSCRIPTION', entityId: id, meta: { name: s.name, active } });
      return { ...this.view(row), editable: true };
    });
  }

  async remove(access: Access, id: string) {
    await this.db.run(access, async (tx) => {
      const s = await this.find(access, id, tx);
      if (!this.editable(access, s)) throw new ForbiddenException('Bu aboneliği silemezsiniz.');
      await tx.reportSubscription.delete({ where: { id } });
      await audit(tx, access, { action: 'report.subscription_deleted', entityType: 'REPORT_SUBSCRIPTION', entityId: id, meta: { name: s.name } });
    });
  }

  async deliveries(access: Access, id: string, limit = 100) {
    return this.db.run(access, async (tx) => {
      await this.find(access, id, tx);
      const rows = await tx.reportDelivery.findMany({ where: { subscriptionId: id }, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(limit, 1), 200) });
      return rows.map((d) => ({
        id: d.id,
        createdAt: d.createdAt.toISOString(),
        recipient: d.recipient,
        memberId: d.recipientMemberId,
        status: d.status,
        error: d.error,
        subject: d.subject,
        isTest: d.isTest,
        periodFrom: d.periodFrom?.toISOString().slice(0, 10) ?? null,
        periodTo: d.periodTo?.toISOString().slice(0, 10) ?? null,
      }));
    });
  }

  // ---------------------------------------------------------------------------
  // Özet hesaplama ve önizleme
  // ---------------------------------------------------------------------------

  private async digestData(owner: Access, s: { businessId: string | null; branchId: string | null; sections?: string[] }, period: { from: string; to: string }): Promise<DigestData> {
    const res = await this.sales.summary(owner, { from: period.from, to: period.to, businessId: s.businessId ?? undefined, branchId: s.branchId ?? undefined, compare: 'previous', top: 10 });
    // Birden çok para birimi olan dönemde yukarıdaki özet 409 verir; aşağıdaki bölümler tek birimlidir.
    const money: CurrencyInfo = { currency: res.currency, currencies: res.currencies };
    const withBudget = !!s.sections?.includes('budget') && (await this.budgetComparable(owner, s, period.to, money));
    return {
      currency: res.currency,
      period: { from: res.period.from, to: res.period.to },
      compare: res.compare ? { from: res.compare.from, to: res.compare.to, change: { net: res.compare.change.net, receipts: res.compare.change.receipts, avgBasket: res.compare.change.avgBasket } } : null,
      totals: res.totals,
      branches: res.branches.map((b) => ({ branchId: b.branchId, businessId: b.businessId, branchName: b.branchName, businessName: b.businessName, net: b.net, receipts: b.receipts, change: b.change })),
      products: res.products,
      categories: res.categories,
      payments: res.payments,
      hours: res.hours,
      days: res.days.map((d) => ({ day: d.day, net: d.net })),
      alerts: s.sections?.includes('alerts') ? await this.alertsOf(owner, s, period, res.currency) : null,
      franchise: await this.franchiseOf(owner, s, period.to),
      // u-rapor-isletme: yalnız seçilen bölüm hesaplanır.
      budget: withBudget ? await this.budgetOf(owner, s, period.to) : null,
      budgetHidden: !!s.sections?.includes('budget') && !withBudget,
      mobile: s.sections?.includes('mobile') ? await this.mobileOf(owner, s, period, res.currency) : null,
    };
  }

  /**
   * u-rapor-satis (58): olağandışı ikram ve personel-saat alt eşiği uyarıları,
   * aboneliğin sahibinin yetkisiyle. Çalışma saatlerini görme izni yoksa o
   * bölüm atlanır ve nedeni yazılır.
   */
  private async alertsOf(owner: Access, s: { businessId: string | null; branchId: string | null }, period: { from: string; to: string }, currency: string | null): Promise<DigestData['alerts']> {
    let base: (NonNullable<DigestData['alerts']> & { diffMin: number | null; branchIds: string[] }) | null;
    try {
      base = await this.db.run(owner, async (tx) => {
        const scope = await this.sales.scope(tx, owner, { businessId: s.businessId ?? undefined, branchId: s.branchId ?? undefined }, new Date());
        const thresholds = await loadThresholds(tx, owner.accountId);
        const model = await businessModelOf(tx, owner.accountId);
        const q = {} as DepthQueryDto;
        const ctx = { tx, access: owner, scope, q, model, thresholds, range: async () => ({ fromDay: period.from, toDay: period.to }), comparable: async () => true, unit: moneyUnit(currency) };
        const rows: NonNullable<DigestData['alerts']>['rows'] = [];
        const skipped: string[] = [];
        const treats = await buildNetwork('unusual-treats', ctx);
        for (const r of treats.rows) rows.push({ kind: 'Olağandışı ikram', day: String(r.day), branch: String(r.branch ?? ''), staff: String(r.staff ?? ''), detail: String(r.reason ?? '') });
        if (thresholds.staffHourMin !== null) {
          try {
            const hours = await buildNetwork('staff-hours', ctx);
            for (const r of hours.rows) if (r.alert) rows.push({ kind: 'Personel-saat', day: '', branch: String(r.branch ?? ''), staff: String(r.staff ?? ''), detail: String(r.alert) });
          } catch (e) {
            if (!(e instanceof HttpException)) throw e;
            skipped.push('Personel-saat uyarısı için çalışma saatlerini görme izni gerekir.');
          }
        } else skipped.push('Personel-saat alt eşiği tanımlı değil.');
        const t = treatLimits(q, thresholds);
        const limits = [
          `ikram ${t.factor.toLocaleString('tr-TR')} kat, en az ${(t.minTreat / 100).toLocaleString('tr-TR')} ${moneyUnit(currency)}`,
          ...(thresholds.staffHourMin !== null ? [`saat başı en az ${(thresholds.staffHourMin / 100).toLocaleString('tr-TR')} ${moneyUnit(currency)}`] : []),
          ...(thresholds.workHoursDiffMin !== null ? [workHoursLimitText(thresholds.workHoursDiffMin)] : []),
        ].join(' · ');
        return { limits, rows, skipped, diffMin: thresholds.workHoursDiffMin, branchIds: scope.branches.map((b) => b.id) };
      });
    } catch (e) {
      if (e instanceof HttpException) return null;
      throw e;
    }
    const { diffMin, branchIds, ...alerts } = base;
    // Kapatma turu (51): planlanan–gerçekleşen çalışma farkı eşiği aşan kişiler. Eşik boşsa (varsayılan) hiçbir şey eklenmez.
    if (diffMin !== null) {
      try {
        const wh = await this.workingHours.report(owner, { from: period.from, to: period.to } as WorkingHoursQueryDto, { branchIds });
        alerts.rows.push(...workHoursAlerts(wh.rows, diffMin));
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        alerts.skipped.push('Çalışma saati farkı uyarısı için raporları görme izni gerekir.');
      }
    }
    return alerts;
  }

  /**
   * Bütçe işletme ayarındaki para birimindedir. Ayar özetin biriminden farklıysa
   * ya da ayın satışları başka birim de içeriyorsa bölüm yazılmaz.
   */
  private budgetComparable(owner: Access, s: { businessId: string | null; branchId: string | null }, day: string, money: CurrencyInfo): Promise<boolean> {
    return this.db.run(owner, async (tx) => {
      const { branches } = await this.sales.scope(tx, owner, { businessId: s.businessId ?? undefined, branchId: s.branchId ?? undefined }, new Date());
      const active = branches.filter((b) => !b.archived);
      if (settingDiffers(money, active.map((b) => b.currency))) return false;
      const [month] = await storedCurrencies(tx, active.map((b) => b.id), [{ fromDay: `${day.slice(0, 7)}-01`, toDay: day }]);
      return comparable(money, month);
    });
  }

  /** u-rapor-isletme: dönemin son gününün ayındaki bütçe ilerlemesi; yetki yoksa null. */
  private async budgetOf(owner: Access, s: { businessId: string | null; branchId: string | null }, day: string): Promise<DigestData['budget']> {
    const year = Number(day.slice(0, 4));
    const month = Number(day.slice(5, 7));
    try {
      // Ay içi ilerleme dönemin son gününün ertesi sabahına göre: o gün dahil sayılır.
      const at = new Date(`${addDaysIso(day, 1)}T12:00:00.000Z`);
      const rows = await this.budgets.monthProgress(owner, s, year, month, at);
      return {
        month: `${MONTH_LABELS[month - 1]} ${year}`,
        rows: rows.map((r) => ({ branch: r.branch, budget: r.budget ?? 0, actual: r.actual, progressPct: r.progressPct, expectedPct: r.expectedPct, forecast: r.forecast, behind: r.status === 'BEHIND' })),
      };
    } catch (e) {
      if (e instanceof HttpException) return null;
      throw e;
    }
  }

  /** u-rapor-isletme: müşteri uygulaması göstergeleri; yetki yoksa null. */
  private async mobileOf(owner: Access, s: { businessId: string | null; branchId: string | null }, period: { from: string; to: string }, currency: string | null): Promise<DigestData['mobile']> {
    return this.db.run(owner, (tx) => mobileDigest(tx, owner, s, period, currency));
  }

  /** k-merkez: dönemin son gününün franchise özeti; tek işletmede ya da yetki yoksa boş. */
  private async franchiseOf(owner: Access, s: { businessId: string | null; branchId: string | null }, day: string): Promise<DigestData['franchise']> {
    try {
      const f = await this.db.run(owner, (tx) => franchiseDaily(tx, owner, day), { snapshot: true });
      const rows = f.rows.filter((r) => (!s.branchId || r.branchId === s.branchId) && (!s.businessId || r.businessId === s.businessId));
      return { day: f.day, compareDay: f.compareDay, rows: rows.map((r) => ({ branch: r.branch, currency: r.currency, net: r.net, receipts: r.receipts, avgBasket: r.avgBasket, prevNet: r.prevNet, change: r.change, alerts: r.alerts })) };
    } catch (e) {
      if (e instanceof HttpException) return null;
      throw e;
    }
  }

  private scopeLabelOf(s: { businessId: string | null; branchId: string | null }, data: DigestData) {
    if (s.branchId && data.branches[0]) return `${data.branches[0].businessName} › ${data.branches[0].branchName}`;
    if (s.businessId && data.branches[0]) return `${data.branches[0].businessName} (bütün şubeler)`;
    return `${data.branches.length} şube`;
  }

  private render(name: string, sections: string[], s: { businessId: string | null; branchId: string | null }, data: DigestData, test = false, lang: Lang = 'tr') {
    return renderDigest(
      { name, sections: sections.filter((k): k is SectionKey => (SECTION_KEYS as readonly string[]).includes(k)), scopeLabel: this.scopeLabelOf(s, data), appName: appName(), link: `${appUrl()}/panel/satis-raporlari`, test },
      data,
      lang,
    );
  }

  /** u-rapor-satis (28): "Satış grafiği" bölümü seçiliyse net ciro grafiği SVG eki. */
  private chartFile(s: { name: string; sections: string[] }, data: DigestData, lang: Lang = 'tr'): MailAttachment | null {
    if (!s.sections.includes('chart')) return null;
    const content = Buffer.from(salesChartSvg(s.name, data, lang), 'utf8');
    if (content.length > MAX_ATTACHMENT_BYTES) return null;
    return { filename: chartAttachmentName(s.name, data.period), contentType: 'image/svg+xml', content };
  }

  /** Özetin XLSX eki; sınırı aşarsa ek gönderilmez (e-posta yine gider). */
  private attachment(s: { name: string; sections: string[]; businessId: string | null; branchId: string | null }, data: DigestData, lang: Lang = 'tr'): MailAttachment | null {
    const sections = s.sections.filter((k): k is SectionKey => (SECTION_KEYS as readonly string[]).includes(k));
    const content = buildXlsx(digestSheets({ name: s.name, sections, scopeLabel: this.scopeLabelOf(s, data) }, data, lang));
    if (content.length > MAX_ATTACHMENT_BYTES) return null;
    return { filename: attachmentName(s.name, data.period), contentType: XLSX_TYPE, content };
  }

  /** Kaydedilmemiş taslağın önizlemesi (kaydedenin yetkisiyle); hiçbir şey gönderilmez. */
  async previewDraft(access: Access, dto: SaveReportSubscriptionDto, now = new Date()) {
    const n = await this.normalize(access, { ...dto, memberIds: dto.memberIds ?? [], emails: dto.emails ?? [] }, 'preview');
    const period = periodFor(n, nextRunAt(n, now));
    const data = await this.digestData(access, n, period);
    const lang = await requestLanguage();
    const file = n.attachXlsx ? this.attachment(n, data, lang) : null;
    const chart = this.chartFile(n, data, lang);
    return { ...this.render(n.name, n.sections, n, data, false, lang), period, recipients: n.memberIds.length + n.emails.length, attachment: file ? { filename: file.filename, bytes: file.content.length } : null, chart: chart ? { filename: chart.filename, bytes: chart.content.length, svg: chart.content.toString('utf8') } : null };
  }

  private async ownerAccess(s: ReportSubscription): Promise<Access> {
    const loaded = await this.accessService.load(s.ownerUserId, s.accountId);
    if (!loaded.ok) throw new ConflictException('Aboneliği kaydeden kişi artık bu hesabın üyesi değil. Aboneliği yeniden kaydedin.');
    if (!loaded.access.has('SALES_VIEW')) throw new ConflictException('Aboneliği kaydeden kişinin satış raporlarını görme izni kalmadı. Aboneliği yeniden kaydedin.');
    return loaded.access;
  }

  /** Kayıtlı aboneliğin bir sonraki gönderimde gidecek e-postası; gönderilmez. */
  async preview(access: Access, id: string, now = new Date()) {
    const s = await this.db.run(access, (tx) => this.find(access, id, tx));
    const owner = await this.ownerAccess(s);
    const at = s.active && s.nextRunAt > now ? s.nextRunAt : nextRunAt(this.schedule(s), now);
    const period = periodFor(this.schedule(s), at);
    const data = await this.digestData(owner, s, period);
    const lang = await requestLanguage();
    const file = s.attachXlsx ? this.attachment(s, data, lang) : null;
    const chart = this.chartFile(s, data, lang);
    return { ...this.render(s.name, s.sections, s, data, false, lang), period, sendAt: at.toISOString(), attachment: file ? { filename: file.filename, bytes: file.content.length } : null, chart: chart ? { filename: chart.filename, bytes: chart.content.length, svg: chart.content.toString('utf8') } : null, recipients: (await this.recipients(s, owner, data)).map((r) => ({ email: r.email, name: r.name, memberId: r.memberId, skip: r.skip })) };
  }

  private schedule(s: ReportSubscription) {
    return { frequency: s.frequency as 'DAILY' | 'WEEKLY', weekday: s.weekday, sendHour: s.sendHour, timeZone: s.timeZone };
  }

  /** Alıcılar ve gönderilmeyecek olanların nedeni. */
  private async recipients(s: ReportSubscription, owner: Access, data: DigestData): Promise<(Recipient & { skip: string | null })[]> {
    const refs = data.branches.map((b) => ({ id: b.branchId, businessId: b.businessId }));
    const out: (Recipient & { skip: string | null })[] = [];
    const members = s.memberIds.length
      ? await this.db.run({ accountId: s.accountId }, (tx) =>
          tx.membership.findMany({ where: { id: { in: s.memberIds } }, select: { id: true, userId: true, status: true, user: { select: { fullName: true, email: true } } } }),
        )
      : [];
    for (const id of s.memberIds) {
      const m = members.find((x) => x.id === id);
      if (!m) {
        out.push({ email: `üye:${id.slice(0, 8)}`, memberId: id, name: null, skip: 'Kullanıcı artık hesapta değil.' });
        continue;
      }
      if (!m.user.email) {
        out.push({ email: `üye:${id.slice(0, 8)}`, memberId: m.id, name: m.user.fullName, skip: 'Kullanıcının e-posta adresi yok.' });
        continue;
      }
      let skip: string | null = null;
      if (m.status !== 'ACTIVE') skip = 'Kullanıcı etkin değil.';
      else if (!(await this.memberCovers(m.userId, s.accountId, refs))) skip = 'Kullanıcının bu şubelerin satışlarını görme izni yok.';
      out.push({ email: m.user.email.toLowerCase(), memberId: m.id, name: m.user.fullName, skip });
    }
    const external = this.canExternal(owner);
    for (const e of s.emails) {
      if (out.some((r) => r.email === e)) continue;
      out.push({ email: e, memberId: null, name: null, skip: external ? null : 'Hesap dışı adrese gönderme izni kalmadı.' });
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Gönderim
  // ---------------------------------------------------------------------------

  private async deliver(s: ReportSubscription, owner: Access, period: { from: string; to: string; key: string }, test: boolean) {
    const data = await this.digestData(owner, s, period);
    const list = await this.recipients(s, owner, data);
    // Alıcının dili: üyeyse üyeliğindeki dil, hesap dışı adreste hesabın varsayılan dili.
    const langs = await this.db.run({ accountId: s.accountId }, async (tx) => {
      const out = new Map<string, Lang>();
      for (const r of list) {
        if (r.skip) continue;
        out.set(r.email, r.memberId ? await recipientLanguage(tx, { accountId: s.accountId, membershipId: r.memberId }) : await accountLanguage(tx, s.accountId));
      }
      return out;
    });
    // Aynı dildeki alıcılar için e-posta ve ekler bir kez hazırlanır.
    const rendered = new Map<Lang, { mail: ReturnType<ReportSubscriptionsService['render']>; files: MailAttachment[] }>();
    const forLang = (lang: Lang) => {
      let hit = rendered.get(lang);
      if (!hit) {
        const file = s.attachXlsx ? this.attachment(s, data, lang) : null;
        hit = { mail: this.render(s.name, s.sections, s, data, test, lang), files: [file, this.chartFile(s, data, lang)].filter((f): f is MailAttachment => !!f) };
        rendered.set(lang, hit);
      }
      return hit;
    };
    const runKey = test ? `T:${new Date().toISOString()}` : period.key;
    const results: { recipient: string; status: 'SENT' | 'FAILED' | 'SKIPPED'; error: string | null }[] = [];
    for (const r of list) {
      let status: 'SENT' | 'FAILED' | 'SKIPPED' = 'SENT';
      let error: string | null = r.skip;
      const { mail, files } = forLang(langs.get(r.email) ?? 'tr');
      if (r.skip) status = 'SKIPPED';
      else {
        try {
          await this.mail.send({ to: r.email, subject: mail.subject, text: mail.text, html: mail.html, ...(files.length ? { attachments: files } : {}) });
        } catch (e) {
          status = 'FAILED';
          error = ((e as Error).message || 'Gönderilemedi.').slice(0, 300);
        }
      }
      results.push({ recipient: r.email, status, error });
      await this.db
        .run({ accountId: s.accountId }, (tx) =>
          tx.reportDelivery.create({
            data: {
              accountId: s.accountId,
              subscriptionId: s.id,
              runKey,
              isTest: test,
              recipient: r.email,
              recipientMemberId: r.memberId,
              status,
              error,
              subject: mail.subject,
              periodFrom: new Date(`${period.from}T00:00:00Z`),
              periodTo: new Date(`${period.to}T00:00:00Z`),
            },
          }),
        )
        .catch((e: unknown) => {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
          throw e;
        });
    }
    const sent = results.filter((r) => r.status === 'SENT').length;
    const lastStatus = results.length === 0 ? 'NO_RECIPIENT' : sent === results.length ? 'SENT' : sent === 0 ? 'FAILED' : 'PARTIAL';
    return { results, sent, lastStatus, subject: forLang(await requestLanguage()).mail.subject };
  }

  /** "Şimdi gönder (deneme)": bütün alıcılara, konusu [Deneme] ile; zamanlamayı değiştirmez. */
  async sendTest(access: Access, id: string, now = new Date()) {
    const s = await this.db.run(access, async (tx) => {
      const row = await this.find(access, id, tx);
      if (!this.editable(access, row)) throw new ForbiddenException('Bu abonelik için deneme gönderemezsiniz.');
      const recent = await tx.reportDelivery.findFirst({ where: { subscriptionId: id, isTest: true, createdAt: { gt: new Date(now.getTime() - TEST_COOLDOWN_MS) } }, select: { id: true } });
      if (recent) throw new HttpException('Bir dakika içinde yalnız bir deneme gönderimi yapılabilir.', HttpStatus.TOO_MANY_REQUESTS);
      return row;
    });
    const owner = await this.ownerAccess(s);
    const period = periodFor(this.schedule(s), now);
    const out = await this.deliver(s, owner, period, true);
    await this.db.run(access, (tx) =>
      audit(tx, access, { action: 'report.subscription_test_sent', entityType: 'REPORT_SUBSCRIPTION', entityId: id, meta: { name: s.name, sent: out.sent, total: out.results.length } }),
    );
    return { period: { from: period.from, to: period.to }, subject: out.subject, results: out.results };
  }

  /** Zamanı gelen etkin abonelikleri gönderir. Dönen: gönderilen e-posta sayısı. */
  async runAccount(accountId: string, now = new Date()): Promise<number> {
    const due = await this.db.run({ accountId }, (tx) => tx.reportSubscription.findMany({ where: { active: true, nextRunAt: { lte: now } }, orderBy: { nextRunAt: 'asc' }, take: 50 }));
    let sent = 0;
    for (const s of due) {
      // İyimser kilit: aynı anda çalışan ikinci sunucu bu satırı alamaz.
      const next = nextRunAt(this.schedule(s), now);
      const claimed = await this.db.run({ accountId }, (tx) => tx.reportSubscription.updateMany({ where: { id: s.id, nextRunAt: s.nextRunAt, active: true }, data: { nextRunAt: next } }));
      if (!claimed.count) continue;
      const period = periodFor(this.schedule(s), s.nextRunAt);
      let lastStatus = 'FAILED';
      try {
        const owner = await this.ownerAccess(s);
        const out = await this.deliver(s, owner, period, false);
        sent += out.sent;
        lastStatus = out.lastStatus;
      } catch (e) {
        lastStatus = 'FAILED';
        this.logger.error(`Rapor aboneliği gönderilemedi (${s.id}): ${(e as Error).message}`);
        await this.db
          .run({ accountId }, (tx) =>
            tx.reportDelivery.create({
              data: { accountId, subscriptionId: s.id, runKey: period.key, recipient: '-', status: 'FAILED', error: (e instanceof HttpException ? e.message : 'Özet hazırlanamadı.').slice(0, 300), subject: s.name, periodFrom: new Date(`${period.from}T00:00:00Z`), periodTo: new Date(`${period.to}T00:00:00Z`) },
            }),
          )
          .catch(() => undefined);
      }
      await this.db.run({ accountId }, (tx) => tx.reportSubscription.updateMany({ where: { id: s.id }, data: { lastRunAt: now, lastStatus } }));
    }
    return sent;
  }
}

const addDaysIso = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
