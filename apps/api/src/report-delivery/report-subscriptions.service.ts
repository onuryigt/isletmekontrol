/**
 * E-postayla rapor aboneliği (rapor3): günlük, haftalık ya da aylık özet;
 * istenirse süzgeçleriyle kaydedilen bir satış raporu da eklenir.
 *
 * Güvenlik kuralları:
 *  - Kapsam (işletme/şube) aboneliği en son kaydeden kişinin O ANKİ yetkisiyle
 *    belirlenir; onun göremediği yere genişletilemez.
 *  - İşletme kullanıcısına giden özet ve dosyalar o kapsamda, ALICININ o anki
 *    yetkisiyle hazırlanır; göremediği bölüm hiç yazılmaz. Hesap dışı adrese
 *    aboneliği kaydedenin yetkisiyle gider.
 *  - İşletme kullanıcısı alıcı, kapsamdaki her şubenin satışını (yalnız stok
 *    bölümü alacaksa en az bir şubenin stoğunu) görmelidir; görmüyorsa
 *    kaydedilemez, sonradan kaybederse o alıcıya gönderilmez ("atlandı"
 *    olarak teslim kaydına düşer).
 *  - Hesap dışı e-posta adresi yalnız hesap sahibi ya da satış yönetim izni
 *    olan kişinin aboneliğinde bulunabilir.
 *  - Aynı dönem aynı alıcıya iki kez gitmez: abonelikte iyimser kilit vardır ve
 *    gönderim hakkı e-postadan önce alınır (tekil anahtar). Sunucu gönderirken
 *    kapanır ya da veritabanı koparsa kalan alıcılara devam edilir; sonucu bilinmeyen e-posta
 *    yeniden gönderilmez.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { type Prisma, type ReportSubscription } from '@prisma/client';

import { Access, type BranchRef } from '../access/access';
import { AccessService } from '../access/access.service';
import { seesMember } from '../access/member-visibility';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { franchiseDaily } from '../franchise-office/franchise-daily';
import { appName, appUrl, MAIL_SENDER, MAX_ATTACHMENT_BYTES, type MailSender } from '../mail/mail';
import { buildXlsx } from '../timesheet/xlsx';
import { SalesDepthService } from '../sales/sales-depth.service';
import { SalesReportsService } from '../sales/sales-reports.service';
import { stockDigest, stockPeriodDigest } from '../stock/stock-digest';
import { businessModelOf } from '../accounts/business-model';
import { type DepthQueryDto, REPORT_FORMATS, type ReportFormat } from '../sales/dto';
import { buildNetwork, EXTRA_PERMISSION, treatLimits } from '../sales/network-reports';
import { loadThresholds } from '../sales/sales-report-settings';
import { comparable, type CurrencyInfo, moneyUnit, settingDiffers, storedCurrencies } from '../sales/currency';
import { SalesBudgetsService } from '../sales/budgets.service';
import { MONTH_LABELS } from '../sales/budgets';
import type { WorkingHoursQueryDto } from '../workforce/phase41.dto';
import { WorkingHoursService } from '../workforce/working-hours.service';
import { DELIVERY_FILE_TTL_DAYS, DeliveryFilesService, type StoredAttachment } from './delivery-files.service';
import { type DeliveryNeeds, needsOf } from './delivery-needs';
import { mobileDigest } from './mobile-digest';
import { reportFilters, reportQuery } from './scheduled-report';
import { workHoursAlerts, workHoursLimitText } from './work-hours-alert';
import {
  addDays,
  attachmentName,
  chartAttachmentName,
  dayStr,
  salesChartSvg,
  type DigestData,
  digestSheets,
  FREQUENCIES,
  type Frequency,
  localParts,
  nextRunAt,
  periodFor,
  periodLabel,
  renderDigest,
  isStockSection,
  SALES_SECTIONS,
  type Schedule,
  scheduleLabel,
  SECTION_CATALOG,
  SECTION_KEYS,
  type SectionKey,
  validTimeZone,
  WEEKDAY_LABELS,
} from './digest';
import { SaveReportSubscriptionDto } from './report-delivery.dto';
import { accountLanguage, recipientLanguage, requestLanguage } from '../i18n/language';
import { t, translateText, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { emailText, PANEL_USERS } from '../members/login-type';

const DEFAULT_TZ = 'Europe/Istanbul';
const MAX_RECIPIENTS = 30;
/** Aynı abonelikte iki deneme gönderimi arasında en az bu kadar süre. */
const TEST_COOLDOWN_MS = 60_000;
/** Bu kadar süre bitmeyen gönderim yarıda kalmış sayılır (report_job_account_ids ile aynı). */
const STALE_RUN_MS = 15 * 60_000;
const MAX_RUN_ATTEMPTS = 3;
const UNKNOWN_RESULT = 'Gönderim yarıda kaldı; e-posta gitmiş olabilir. Yeniden gönderilmedi.';
const MAIL_OFF = 'E-posta gönderimi bu kurulumda kapalı; dosyalar panelden indirilebilir.';
const NOTHING_TO_SEE = 'Seçilen bölümleri görme izni yok.';

/** Aboneliğin seçtikleri; `report`: raporun kısa adı. */
interface Wants {
  sections: string[];
  report: string | null;
}

interface Recipient {
  email: string;
  memberId: string | null;
  name: string | null;
  /** Gönderilmeyecekse nedeni. */
  skip: string | null;
  /** İçeriğin hazırlanacağı yetki; hesap dışı adreste aboneliği kaydedeninki. */
  access: Access;
}

interface Scope {
  businessId: string | null;
  branchId: string | null;
}

interface SavedReport {
  slug: string;
  title: string;
  format: ReportFormat;
  params: Record<string, string>;
}

/** Bir yetkiyle hazırlanan içerik; aynı yetkideki alıcılar paylaşır. */
interface Content {
  data: DigestData;
  access: Access;
  /** Aboneliğin seçilen, bu yetkiyle de yazılan bölümleri. */
  sections: SectionKey[];
}

interface Rendered {
  mail: { subject: string; text: string; html: string };
  files: { digest: StoredAttachment | null; chart: StoredAttachment | null; report: (StoredAttachment & { attached: boolean }) | null };
  needs: DeliveryNeeds;
  report: { title: string; filename: string | null; bytes: number | null; rows: number | null; attached: boolean; error: string | null } | null;
  empty: boolean;
}

const refOf = (b: { id: string; businessId: string }): BranchRef => ({ id: b.id, businessId: b.businessId });
const isSection = (k: string): k is SectionKey => (SECTION_KEYS as readonly string[]).includes(k);
/** Rapor listesinde gösterilmeyen süzgeçler: tarihi aboneliğin dönemi belirler. */
const PERIOD_FILTERS = new Set(['range', 'range2', 'day', 'day2', 'days']);

const SELECTABLE_SELECT = {
  id: true,
  userId: true,
  user: { select: { fullName: true, email: true } },
  role: { select: { name: true, isOwner: true, permissions: { where: { permission: { in: ['SALES_VIEW', 'STOCK_VIEW'] } }, select: { permission: true, scope: true } } } },
  units: { select: { businessId: true, branchId: true, branch: { select: { businessId: true } } } },
} satisfies Prisma.MembershipSelect;
type SelectableMember = Prisma.MembershipGetPayload<{ select: typeof SELECTABLE_SELECT }>;

interface Normalized {
  name: string;
  sections: SectionKey[];
  frequency: Frequency;
  weekday: number | null;
  monthDay: number | null;
  sendHour: number;
  timeZone: string;
  businessId: string | null;
  branchId: string | null;
  memberIds: string[];
  emails: string[];
  active: boolean;
  scopeLabel: string;
  attachXlsx: boolean;
  reportSlug: string | null;
  reportFormat: string | null;
  reportParams: Record<string, string>;
}

/** Kaydedilen alanlar. */
const columnsOf = (n: Normalized) => {
  const { scopeLabel: _label, ...columns } = n;
  return columns;
};

/** Süren gönderim yok. */
const IDLE = { runAt: null, runClaimedAt: null, runAttempts: 0 };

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
    private readonly depth: SalesDepthService,
    private readonly files: DeliveryFilesService,
  ) {}

  async catalog(access: Access) {
    const lang = await requestLanguage();
    const reports = await this.reports(access);
    return {
      sections: SECTION_CATALOG.map((s) => ({ key: s.key, label: translateText(lang, s.label), description: translateText(lang, s.description) })),
      weekdays: WEEKDAY_LABELS.map((label, i) => ({ value: i + 1, label })),
      defaultTimeZone: DEFAULT_TZ,
      maxRecipients: MAX_RECIPIENTS,
      frequencies: FREQUENCIES,
      reports: reports.map((r) => ({ slug: r.slug, title: r.title, group: r.group, description: r.description, filters: r.filters.filter((f) => !PERIOD_FILTERS.has(f)) })),
      reportFormats: REPORT_FORMATS,
      deliveryFiles: true,
      fileTtlDays: DELIVERY_FILE_TTL_DAYS,
      mailEnabled: this.mailEnabled(),
    };
  }

  private mailEnabled() {
    return this.mail.driver !== 'none';
  }

  /** Kişinin aboneliğe ekleyebileceği raporlar. */
  private async reports(access: Access) {
    return (await this.depth.catalog(access)).filter((r) => {
      const extra = EXTRA_PERMISSION[r.slug];
      return !('hidden' in r && r.hidden) && (!extra || access.has(extra));
    });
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
        canSeeSales: m.role.isOwner || m.role.permissions.some((p) => p.permission === 'SALES_VIEW'),
        canSeeStock: m.role.isOwner || m.role.permissions.some((p) => p.permission === 'STOCK_VIEW'),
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
      monthDay: s.monthDay,
      sendHour: s.sendHour,
      timeZone: s.timeZone,
      scheduleLabel: scheduleLabel(this.schedule(s)),
      businessId: s.businessId,
      branchId: s.branchId,
      memberIds: s.memberIds,
      emails: s.emails,
      active: s.active,
      attachXlsx: s.attachXlsx,
      report: this.reportOf(s),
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
  private async normalize(access: Access, dto: SaveReportSubscriptionDto, current: ReportSubscription | 'preview' | null): Promise<Normalized> {
    if (!access.has('SALES_VIEW')) throw new ForbiddenException('Satış raporlarını görme yetkiniz yok.');
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Abonelik adını yazın.');
    const sections = SECTION_KEYS.filter((k) => dto.sections.includes(k));
    const saved = current && current !== 'preview' ? current : null;
    // Alanı bilmeyen eski ekran göndermez: kayıtlı rapor ve ay günü korunur.
    const keepsReport = dto.report === undefined && !!saved?.reportSlug;
    if (!sections.length && !dto.report && !keepsReport) throw new BadRequestException('En az bir bölüm seçin.');
    const monthDay = dto.frequency === 'MONTHLY' ? (dto.monthDay ?? saved?.monthDay ?? (current === 'preview' ? 1 : null)) : null;
    if (dto.frequency === 'MONTHLY' && !monthDay) throw new BadRequestException('Aylık gönderim için gün seçin.');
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
    const refs = scope.branches.map(refOf);
    const report = keepsReport
      ? { reportSlug: saved!.reportSlug, reportFormat: saved!.reportFormat, reportParams: saved!.reportParams as Record<string, string> }
      : await this.normalizeReport(access, dto.report ?? null, { businessId, branchId });
    const wants: Wants = { sections, report: report.reportSlug };
    const memberEmails = new Set<string>();
    if (memberIds.length) {
      const mayKeep = (id: string) =>
        current === 'preview' || (!!current && current.memberIds.includes(id) && current.businessId === businessId && current.branchId === branchId);
      const { visible, saved } = await this.db.run(access, (tx) => this.selectable(tx, access));
      const members = [...visible, ...saved.filter((m) => mayKeep(m.id))].filter((m) => memberIds.includes(m.id));
      if (members.length !== memberIds.length) throw new BadRequestException('Seçilen kullanıcılardan biri bulunamadı ya da etkin değil.');
      for (const m of members) {
        const member = await this.memberAccess(m.userId, access.accountId);
        if (!member || !this.sees(member, refs, wants)) {
          const data = { name: m.user.fullName };
          if (this.onlyStock(wants)) throw new BadRequestException(tmsg('{name} bu kapsamdaki şubelerin stoğunu göremiyor; alıcı olarak eklenemez.', data));
          if (member && this.seesSales(member, refs)) throw new BadRequestException(tmsg('{name} seçilen bölüm ve raporlardan hiçbirini göremiyor; alıcı olarak eklenemez.', data));
          throw new BadRequestException(tmsg('{name} bu kapsamdaki şubelerin satışlarını göremiyor; alıcı olarak eklenemez.', data));
        }
        memberEmails.add(emailText(m.user.email).toLowerCase());
      }
    }
    const emails = [...new Set(dto.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))].filter((e) => !memberEmails.has(e));
    if (emails.length && !this.canExternal(access)) {
      throw new ForbiddenException('Hesap dışı e-posta adresine rapor göndermek için hesap sahibi ya da satış yönetim izni gerekir. İşletme kullanıcılarını seçin.');
    }
    if (memberIds.length + emails.length === 0) throw new BadRequestException('En az bir alıcı seçin.');
    if (memberIds.length + emails.length > MAX_RECIPIENTS) throw new BadRequestException(tmsg('En çok {max} alıcı eklenebilir.', { max: MAX_RECIPIENTS }));
    return { ...report, name, sections, frequency: dto.frequency, weekday, monthDay, sendHour: dto.sendHour, timeZone, businessId, branchId, memberIds, emails, active: dto.active ?? true, scopeLabel, attachXlsx: dto.attachXlsx ?? true };
  }

  private async normalizeReport(access: Access, report: SaveReportSubscriptionDto['report'], scope: Scope): Promise<Pick<Normalized, 'reportSlug' | 'reportFormat' | 'reportParams'>> {
    if (!report) return { reportSlug: null, reportFormat: null, reportParams: {} };
    if (!(await this.reports(access)).some((r) => r.slug === report.slug)) throw new NotFoundException('Rapor bulunamadı.');
    const params = await reportFilters(report.params ?? {}, scope);
    // Bölge ve sütun seçimi dünün verisiyle sınanır.
    const yesterday = addDays(new Date().toISOString().slice(0, 10), -1);
    await this.depth.checkFilters(access, report.slug, reportQuery(report.slug, params, scope, { from: yesterday, to: yesterday }, yesterday));
    return { reportSlug: report.slug, reportFormat: report.format ?? 'xlsx', reportParams: params };
  }

  /** Üyenin o anki yetkisi; hesapta etkin değilse null. */
  private async memberAccess(userId: string, accountId: string): Promise<Access | null> {
    const loaded = await this.accessService.load(userId, accountId);
    return loaded.ok ? loaded.access : null;
  }

  private onlyStock(wants: Wants) {
    return !wants.report && wants.sections.length > 0 && wants.sections.every(isStockSection);
  }

  private seesSales(access: Access, refs: BranchRef[]) {
    return access.has('SALES_VIEW') && refs.every((b) => access.coversBranch('SALES_VIEW', b));
  }

  /** Aboneliğin seçtiklerinden en az birini alabilir mi: satış bölümleri ve rapor bütün şubeleri, stok en az bir şubeyi ister. */
  private sees(access: Access, refs: BranchRef[], wants: Wants) {
    const extra = wants.report && EXTRA_PERMISSION[wants.report];
    const report = !!wants.report && (!extra || refs.some((b) => access.coversBranch(extra, b)));
    if ((report || wants.sections.some((k) => !isStockSection(k))) && this.seesSales(access, refs)) return true;
    return wants.sections.some(isStockSection) && access.has('STOCK_VIEW') && refs.some((b) => access.coversBranch('STOCK_VIEW', b));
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
          ...columnsOf(n),
          ownerUserId: access.userId,
          ownerName: await this.ownerName(access, tx),
          nextRunAt: nextRunAt(n, now),
        },
      });
      await audit(tx, access, { action: 'report.subscription_created', entityType: 'REPORT_SUBSCRIPTION', entityId: row.id, meta: { name: n.name, frequency: n.frequency, report: n.reportSlug ?? undefined, recipients: n.memberIds.length + n.emails.length, external: n.emails.length } });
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
          ...columnsOf(n),
          ...IDLE,
          ownerUserId: access.userId,
          ownerName: await this.ownerName(access, tx),
          nextRunAt: nextRunAt(n, now),
        },
      });
      await audit(tx, access, {
        action: 'report.subscription_updated',
        entityType: 'REPORT_SUBSCRIPTION',
        entityId: id,
        meta: { name: n.name, frequency: n.frequency, report: n.reportSlug ?? undefined, recipients: n.memberIds.length + n.emails.length, external: n.emails.length, previousOwner: existing.ownerUserId !== access.userId ? existing.ownerName : undefined },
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
        data: { active, ...(active ? { nextRunAt: nextRunAt(this.schedule(s), new Date()), ...IDLE } : {}) },
      });
      await audit(tx, access, { action: 'report.subscription_toggled', entityType: 'REPORT_SUBSCRIPTION', entityId: id, meta: { name: s.name, active } });
      return { ...this.view(row), editable: true };
    });
  }

  async remove(access: Access, id: string) {
    const blobs = await this.db.run(access, async (tx) => {
      const s = await this.find(access, id, tx);
      if (!this.editable(access, s)) throw new ForbiddenException('Bu aboneliği silemezsiniz.');
      const own = await this.files.blobsOf(tx, id);
      await tx.reportSubscription.delete({ where: { id } });
      await audit(tx, access, { action: 'report.subscription_deleted', entityType: 'REPORT_SUBSCRIPTION', entityId: id, meta: { name: s.name } });
      return own;
    });
    await this.files.dropBlobs(access.accountId, blobs);
  }

  downloadFile(access: Access, fileId: string) {
    return this.files.download(access, fileId, (tx) => this.visible(tx, access));
  }

  async deliveries(access: Access, id: string, limit = 100) {
    return this.db.run(access, async (tx) => {
      await this.find(access, id, tx);
      const lang = await requestLanguage();
      const rows = await tx.reportDelivery.findMany({
        where: { subscriptionId: id },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 200),
        include: { files: { where: { expiresAt: { gt: new Date() } }, orderBy: { fileName: 'asc' } } },
      });
      return rows.map((d) => ({
        id: d.id,
        createdAt: d.createdAt.toISOString(),
        recipient: d.recipient,
        memberId: d.recipientMemberId,
        // Eski ekran yalnız SENT, FAILED ve SKIPPED bilir.
        status: d.status === 'UNKNOWN' ? 'FAILED' : d.status,
        uncertain: d.status === 'UNKNOWN',
        error: d.error === null ? null : translateText(lang, d.error),
        subject: d.subject,
        isTest: d.isTest,
        periodFrom: d.periodFrom?.toISOString().slice(0, 10) ?? null,
        periodTo: d.periodTo?.toISOString().slice(0, 10) ?? null,
        files: d.files.map((f) => this.files.view(access, f)),
      }));
    });
  }

  // ---------------------------------------------------------------------------
  // Özet hesaplama ve önizleme
  // ---------------------------------------------------------------------------

  private async salesData(owner: Access, s: Scope & { sections?: string[] }, businessIds: string[], period: { from: string; to: string }): Promise<DigestData> {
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
      mobile: s.sections?.includes('mobile') ? await this.mobileOf(owner, businessIds, period, res.currency) : null,
    };
  }

  /** Bir yetkinin aboneliğin kapsamında görebildikleri; göremediği bölüm `hidden` ile işaretlenir. */
  private async content(access: Access, s: Scope & { sections: string[] }, refs: BranchRef[], period: { from: string; to: string }): Promise<Content> {
    const sections = s.sections.filter(isSection);
    const sales = this.seesSales(access, refs);
    const hidden = new Set<SectionKey>(sales ? [] : sections.filter((k) => SALES_SECTIONS.has(k)));
    const businessIds = [...new Set(refs.map((b) => b.businessId))];
    const data: DigestData = sales && sections.some((k) => SALES_SECTIONS.has(k)) ? await this.salesData(access, s, businessIds, period) : emptyDigest(period);
    if (sections.includes('mobile') && !data.mobile) hidden.add('mobile');
    // Yalnız seçilen bölümün verisi okunur; stoğu göremeyen alıcıda bölüm hiç yazılmaz.
    const stockScope = { businessId: s.businessId, branchIds: refs.map((b) => b.id) };
    if (sections.includes('stockCritical') || sections.includes('stockOnHand')) data.stock = await this.db.run(access, (tx) => stockDigest(tx, access, stockScope), { timeoutMs: 30_000 });
    if (sections.includes('stockUsage') || sections.includes('stockCounts')) data.stockPeriod = await this.db.run(access, (tx) => stockPeriodDigest(tx, access, stockScope, period), { timeoutMs: 30_000 });
    if (!data.stock && !data.stockPeriod) sections.filter(isStockSection).forEach((k) => hidden.add(k));
    data.hidden = [...hidden];
    return { data, access, sections: sections.filter((k) => !hidden.has(k)) };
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
            skipped.push(e instanceof ForbiddenException ? 'Personel-saat uyarısı için çalışma saatlerini görme izni gerekir.' : e.message);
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
  private async mobileOf(owner: Access, businessIds: string[], period: { from: string; to: string }, currency: string | null): Promise<DigestData['mobile']> {
    return this.db.run(owner, (tx) => mobileDigest(tx, owner, { businessIds }, period, currency), { snapshot: true, timeoutMs: 30_000 });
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

  /** Aboneliği kaydedenin o anda gördüğü şubeler: gönderimin kapsamı. */
  private async scopeOf(owner: Access, s: Scope) {
    return this.db.run(owner, async (tx) => {
      const { branches } = await this.sales.scope(tx, owner, { businessId: s.businessId ?? undefined, branchId: s.branchId ?? undefined }, new Date());
      const ids = new Set(branches.map((b) => b.id));
      const all = await tx.branch.findMany({ select: { id: true } });
      const first = branches[0];
      const label =
        s.branchId && first ? `${first.businessName} › ${first.name}` : s.businessId && first ? `${first.businessName} (bütün şubeler)` : `${branches.length} şube`;
      return { refs: branches.map(refOf), outside: all.filter((b) => !ids.has(b.id)).map((b) => b.id), label };
    });
  }

  private reportOf(s: Pick<ReportSubscription, 'reportSlug' | 'reportFormat' | 'reportParams'>): SavedReport | null {
    if (!s.reportSlug) return null;
    return { slug: s.reportSlug, title: this.depth.titleOf(s.reportSlug), format: (s.reportFormat ?? 'xlsx') as ReportFormat, params: s.reportParams as Record<string, string> };
  }

  /** Süzgeçli raporun dosyası; kişi raporu göremiyorsa null, hazırlanamıyorsa nedeni. */
  private async reportFile(access: Access, report: SavedReport, s: Scope & { timeZone: string }, refs: BranchRef[], period: { from: string; to: string }, lang: Lang) {
    if (!this.seesSales(access, refs)) return null;
    const now = localParts(new Date(), s.timeZone);
    const today = dayStr(now.y, now.m, now.d);
    try {
      const f = await this.depth.export(access, report.slug, reportQuery(report.slug, report.params, s, period, today), report.format, lang);
      return { file: { filename: f.filename, contentType: f.mime, content: Buffer.from(f.body) }, rows: f.meta.rows, error: null };
    } catch (e) {
      if (e instanceof ForbiddenException) return null;
      if (e instanceof HttpException) return { file: null, rows: null, error: e.message };
      throw e;
    }
  }

  /** İçeriği bir dilde e-postaya ve eklere çevirir. */
  private async render(
    s: Pick<ReportSubscription, 'name' | 'attachXlsx' | 'reportSlug' | 'reportFormat' | 'timeZone'> & Scope & { sections: string[]; reportParams: unknown },
    c: Content,
    scope: { refs: BranchRef[]; label: string },
    period: { from: string; to: string },
    lang: Lang,
    test = false,
  ): Promise<Rendered> {
    const saved = this.reportOf(s as ReportSubscription);
    const made = saved && (await this.reportFile(c.access, saved, s, scope.refs, period, lang));
    // Yalnız rapor gönderen abonelikte hata, boş e-posta yerine gönderimi durdurur.
    if (made?.error && !s.sections.length) throw new ConflictException(made.error);
    const input = { name: s.name, sections: s.sections.filter(isSection), scopeLabel: scope.label };
    const sheets = s.attachXlsx ? digestSheets(input, c.data, lang) : [];
    const digest = sheets.length ? fits({ filename: attachmentName(s.name, period), contentType: XLSX_TYPE, content: buildXlsx(sheets) }) : null;
    // u-rapor-satis (28): "Satış grafiği" bölümü seçiliyse net ciro grafiği SVG eki.
    const chart = c.sections.includes('chart') ? fits({ filename: chartAttachmentName(s.name, period), contentType: 'image/svg+xml', content: Buffer.from(salesChartSvg(s.name, c.data, lang), 'utf8') }) : null;
    const used = (digest?.content.length ?? 0) + (chart?.content.length ?? 0);
    const file = made?.file ? { ...made.file, attached: made.file.content.length + used <= MAX_ATTACHMENT_BYTES } : null;
    const title = saved ? translateText(lang, saved.title) : '';
    const notes = !made
      ? []
      : made.error
        ? [t(lang, 'Rapor hazırlanamadı: {rapor}. {neden}', { rapor: title, neden: translateText(lang, made.error) })]
        : [
            file!.attached
              ? t(lang, 'Ekteki rapor: {rapor} ({n} satır).', { rapor: title, n: made.rows ?? 0 })
              : t(lang, 'Rapor e-postaya sığmayacak kadar büyük: {rapor}. Dosyayı panelde Raporlar › Rapor dosyaları ve abonelikler sayfasından indirebilirsiniz.', { rapor: title }),
          ];
    return {
      mail: renderDigest({ ...input, appName: appName(), link: `${appUrl()}/panel/satis-raporlari`, test, notes }, c.data, lang),
      files: { digest, chart, report: file },
      needs: needsOf(c.access, { sections: c.sections, report: made ? saved : null, branches: scope.refs }),
      report: saved && made ? { title, filename: file?.filename ?? null, bytes: file?.content.length ?? null, rows: made.rows, attached: !!file?.attached, error: made.error } : null,
      empty: !c.sections.length && !made,
    };
  }

  private previewView(c: Content, r: Rendered) {
    const { digest, chart } = r.files;
    return {
      ...r.mail,
      attachment: digest ? { filename: digest.filename, bytes: digest.content.length } : null,
      chart: chart ? { filename: chart.filename, bytes: chart.content.length, svg: chart.content.toString('utf8') } : null,
      report: r.report,
      hiddenSections: c.data.hidden ?? [],
    };
  }

  /** Kaydedilmemiş taslağın önizlemesi (kaydedenin yetkisiyle); hiçbir şey gönderilmez. */
  async previewDraft(access: Access, dto: SaveReportSubscriptionDto, now = new Date()) {
    const n = await this.normalize(access, { ...dto, memberIds: dto.memberIds ?? [], emails: dto.emails ?? [] }, 'preview');
    const period = periodFor(n, nextRunAt(n, now));
    const scope = await this.scopeOf(access, n);
    const c = await this.content(access, n, scope.refs, period);
    const r = await this.render(n, c, scope, period, await requestLanguage());
    return { ...this.previewView(c, r), period, recipients: n.memberIds.length + n.emails.length };
  }

  private async ownerAccess(s: ReportSubscription): Promise<Access> {
    const loaded = await this.accessService.load(s.ownerUserId, s.accountId);
    if (!loaded.ok) throw new ConflictException('Aboneliği kaydeden kişi artık bu hesabın üyesi değil. Aboneliği yeniden kaydedin.');
    if (!loaded.access.has('SALES_VIEW')) throw new ConflictException('Aboneliği kaydeden kişinin satış raporlarını görme izni kalmadı. Aboneliği yeniden kaydedin.');
    return loaded.access;
  }

  /**
   * Kayıtlı aboneliğin bir sonraki gönderimde gidecek e-postası; gönderilmez.
   * Kapsam kaydedenin, içerik önizleyenin yetkisiyledir: aboneliği yönetebilen
   * dar yetkili kişi, kaydedenin gördüğü stok ya da çalışma saatini görmez.
   */
  async preview(access: Access, id: string, now = new Date()) {
    const s = await this.db.run(access, (tx) => this.find(access, id, tx));
    const owner = await this.ownerAccess(s);
    const at = s.active && s.nextRunAt > now ? s.nextRunAt : nextRunAt(this.schedule(s), now);
    const period = periodFor(this.schedule(s), at);
    const scope = await this.scopeOf(owner, s);
    const c = await this.content(access.withoutBranches(scope.outside), s, scope.refs, period);
    const r = await this.render(s, c, scope, period, await requestLanguage());
    const recipients = (await this.recipients(s, owner, scope)).map((x) => ({ email: x.email, name: x.name, memberId: x.memberId, skip: x.skip }));
    return { ...this.previewView(c, r), period, sendAt: at.toISOString(), recipients };
  }

  private schedule(s: Pick<ReportSubscription, 'frequency' | 'weekday' | 'monthDay' | 'sendHour' | 'timeZone'>): Schedule {
    return { frequency: s.frequency as Frequency, weekday: s.weekday, monthDay: s.monthDay, sendHour: s.sendHour, timeZone: s.timeZone };
  }

  /** Alıcılar ve gönderilmeyecek olanların nedeni. */
  private async recipients(s: ReportSubscription, owner: Access, scope: { refs: BranchRef[]; outside: string[] }): Promise<Recipient[]> {
    const wants: Wants = { sections: s.sections, report: s.reportSlug };
    const out: Recipient[] = [];
    const members = s.memberIds.length
      ? await this.db.run({ accountId: s.accountId }, (tx) =>
          tx.membership.findMany({ where: { id: { in: s.memberIds } }, select: { id: true, userId: true, status: true, user: { select: { fullName: true, email: true } } } }),
        )
      : [];
    for (const id of s.memberIds) {
      const m = members.find((x) => x.id === id);
      if (!m) {
        out.push({ email: `üye:${id.slice(0, 8)}`, memberId: id, name: null, skip: 'Kullanıcı artık hesapta değil.', access: owner });
        continue;
      }
      if (!m.user.email) {
        out.push({ email: `üye:${id.slice(0, 8)}`, memberId: m.id, name: m.user.fullName, skip: 'Kullanıcının e-posta adresi yok.', access: owner });
        continue;
      }
      const member = m.status === 'ACTIVE' ? await this.memberAccess(m.userId, s.accountId) : null;
      const skip = !member
        ? 'Kullanıcı etkin değil.'
        : this.sees(member, scope.refs, wants)
          ? null
          : this.onlyStock(wants)
            ? 'Kullanıcının bu şubelerin stoğunu görme izni yok.'
            : this.seesSales(member, scope.refs)
              ? NOTHING_TO_SEE
              : 'Kullanıcının bu şubelerin satışlarını görme izni yok.';
      // Alıcı daha geniş yetkili olsa da içerik aboneliğin kapsamında kalır.
      out.push({ email: m.user.email.toLowerCase(), memberId: m.id, name: m.user.fullName, skip, access: member?.withoutBranches(scope.outside) ?? owner });
    }
    const external = this.canExternal(owner);
    for (const e of s.emails) {
      if (out.some((r) => r.email === e)) continue;
      out.push({ email: e, memberId: null, name: null, skip: external ? null : 'Hesap dışı adrese gönderme izni kalmadı.', access: owner });
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Gönderim
  // ---------------------------------------------------------------------------

  /**
   * Her alıcının içeriğini hazırlar; yetkisi ve dili aynı olanlar aynı içeriği
   * paylaşır. Birinin içeriği hazırlanamıyorsa (ör. satışlar iki para biriminde)
   * ötekiler beklemez; hiçbiri hazırlanamıyorsa neden fırlatılır.
   */
  private async prepare(s: ReportSubscription, owner: Access, period: { from: string; to: string }, test: boolean) {
    const scope = await this.scopeOf(owner, s);
    const list = await this.recipients(s, owner, scope);
    // Alıcının dili: üyeyse üyeliğindeki dil, hesap dışı adreste hesabın varsayılan dili.
    const langs = await this.db.run({ accountId: s.accountId }, async (tx) => {
      const out = new Map<string, Lang>();
      for (const r of list) {
        if (r.skip) continue;
        out.set(r.email, r.memberId ? await recipientLanguage(tx, { accountId: s.accountId, membershipId: r.memberId }) : await accountLanguage(tx, s.accountId));
      }
      return out;
    });
    const contents = new Map<string, Content>();
    const rendered = new Map<string, Rendered | HttpException>();
    const out: (Recipient & { content: Rendered | null; failed: string | null })[] = [];
    let failure: HttpException | null = null;
    for (const r of list) {
      if (r.skip) {
        out.push({ ...r, content: null, failed: null });
        continue;
      }
      const who = r.access.signature();
      const lang = langs.get(r.email) ?? 'tr';
      const key = `${lang}|${who}`;
      let content = rendered.get(key);
      if (!content) {
        try {
          let c = contents.get(who);
          if (!c) contents.set(who, (c = await this.content(r.access, s, scope.refs, period)));
          content = await this.render(s, c, scope, period, lang, test);
        } catch (e) {
          if (!(e instanceof HttpException)) throw e;
          content = e;
        }
        rendered.set(key, content);
      }
      if (content instanceof HttpException) {
        failure ??= content;
        out.push({ ...r, content: null, failed: content.message });
      } else out.push(content.empty ? { ...r, skip: NOTHING_TO_SEE, content: null, failed: null } : { ...r, content, failed: null });
    }
    if (failure && out.every((r) => !r.content)) throw failure;
    return out;
  }

  /** Teslim kaydı ekler; kayıt değiştirilemediği için aynı dönemin yeni denemesi ayrı satır olur. */
  private async record(tx: Tx, data: Prisma.ReportDeliveryUncheckedCreateInput): Promise<string> {
    const { subscriptionId, runKey, recipient } = data;
    const again = await tx.reportDelivery.count({ where: { subscriptionId, recipient, OR: [{ runKey }, { runKey: { startsWith: `${runKey}#` } }] } });
    return (await tx.reportDelivery.create({ data: { ...data, runKey: again ? `${runKey}#${again + 1}` : runKey }, select: { id: true } })).id;
  }

  private async deliver(s: ReportSubscription, owner: Access, period: { from: string; to: string; key: string }, test: boolean) {
    const list = await this.prepare(s, owner, period, test);
    const runKey = test ? `T:${new Date().toISOString()}` : period.key;
    const plain = `${test ? '[Deneme] ' : ''}${s.name} · ${periodLabel(period)}`;
    const { accountId } = s;
    const results: { recipient: string; status: 'SENT' | 'FAILED' | 'SKIPPED'; error: string | null }[] = [];
    for (const r of list) {
      const { content } = r;
      const row = {
        accountId,
        subscriptionId: s.id,
        runKey,
        recipient: r.email,
        recipientMemberId: r.memberId,
        subject: content?.mail.subject ?? plain,
        periodFrom: new Date(`${period.from}T00:00:00Z`),
        periodTo: new Date(`${period.to}T00:00:00Z`),
      };
      // Hak e-postadan önce alınır; alınmışsa e-posta gitti ya da gidiyor.
      const claim = await this.db.run({ accountId }, async (tx) => {
        const taken = await tx.reportDeliveryClaim.createMany({ data: row, skipDuplicates: true });
        return taken.count ? tx.reportDeliveryClaim.findFirst({ where: { subscriptionId: s.id, runKey, recipient: r.email }, select: { id: true } }) : null;
      });
      if (!claim) continue;
      let status: 'SENT' | 'FAILED' | 'SKIPPED' = 'SENT';
      let error: string | null = null;
      if (r.failed) {
        status = 'FAILED';
        error = r.failed.slice(0, 300);
      } else if (!content) {
        status = 'SKIPPED';
        error = r.skip;
      } else if (this.mailEnabled()) {
        try {
          const { digest, chart, report } = content.files;
          const attachments = [digest, chart, report?.attached ? report : null].filter((f): f is StoredAttachment => !!f).map(({ filename, contentType, content: body }) => ({ filename, contentType, content: body }));
          await this.mail.send({ to: r.email, ...content.mail, ...(attachments.length ? { attachments } : {}) });
        } catch (e) {
          status = 'FAILED';
          error = ((e as Error).message || 'Gönderilemedi.').slice(0, 300);
        }
      } else {
        status = 'SKIPPED';
        error = MAIL_OFF;
      }
      results.push({ recipient: r.email, status, error });
      const id = await this.db.run({ accountId }, async (tx) => {
        // Gitmediği kesin olan alıcı, dönem yeniden çalışırsa yeniden denenir.
        if (status === 'SENT') await tx.reportDeliveryClaim.updateMany({ where: { id: claim.id }, data: { settled: true } });
        else await tx.reportDeliveryClaim.deleteMany({ where: { id: claim.id } });
        return this.record(tx, { ...row, isTest: test, status, error });
      });
      if (content && status !== 'FAILED') {
        const { digest, chart, report } = content.files;
        await this.files.save(accountId, id, [digest, chart, report].filter((f): f is NonNullable<typeof f> => !!f), content.needs);
      }
    }
    const sent = results.filter((r) => r.status === 'SENT').length;
    return { results, sent, lastStatus: await this.runStatus(s, runKey, list.map((r) => r.email)), subject: list.find((r) => r.content)?.content?.mail.subject ?? plain };
  }

  /** Sunucu e-postayı yollarken kapanmış: gidip gitmediği bilinmez, ikinci kez yollanmaz. */
  private async closeUnknown(accountId: string) {
    await this.db.run({ accountId }, async (tx) => {
      const stale = await tx.reportDeliveryClaim.findMany({ where: { settled: false, claimedAt: { lte: new Date(Date.now() - STALE_RUN_MS) } }, take: 500 });
      for (const { id, settled: _settled, claimedAt, runKey, ...c } of stale) {
        if (!(await tx.reportDeliveryClaim.updateMany({ where: { id, settled: false }, data: { settled: true } })).count) continue;
        await this.record(tx, { ...c, runKey, isTest: runKey.startsWith('T:'), status: 'UNKNOWN', error: UNKNOWN_RESULT, createdAt: claimedAt });
      }
    });
  }

  /** Dönemin bütün alıcılardaki sonucu; yarıda kalıp sonra tamamlanan gönderimde öncekiler de sayılır. */
  private async runStatus(s: ReportSubscription, runKey: string, recipients: string[]) {
    if (!recipients.length) return 'NO_RECIPIENT';
    const rows = await this.db.run({ accountId: s.accountId }, (tx) =>
      tx.reportDelivery.findMany({
        where: { subscriptionId: s.id, recipient: { in: recipients }, status: 'SENT', OR: [{ runKey }, { runKey: { startsWith: `${runKey}#` } }] },
        select: { recipient: true },
        distinct: ['recipient'],
      }),
    );
    const sent = rows.length;
    return sent === recipients.length ? 'SENT' : sent === 0 ? 'FAILED' : 'PARTIAL';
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

  /**
   * Zamanı gelen etkin abonelikleri gönderir; sunucu kapanıp yarıda kalan
   * gönderimi kaldığı alıcıdan sürdürür. Dönen: gönderilen e-posta sayısı.
   */
  async runAccount(accountId: string, now = new Date()): Promise<number> {
    await this.files.expire(accountId, now);
    await this.closeUnknown(accountId);
    const stale = new Date(now.getTime() - STALE_RUN_MS);
    const { halted, due } = await this.db.run({ accountId }, async (tx) => {
      return {
        halted: await tx.reportSubscription.findMany({ where: { active: true, runAt: { not: null }, runClaimedAt: { lte: stale } }, orderBy: { runAt: 'asc' }, take: 50 }),
        due: await tx.reportSubscription.findMany({ where: { active: true, nextRunAt: { lte: now } }, orderBy: { nextRunAt: 'asc' }, take: 50 }),
      };
    });
    let sent = 0;
    const started = Date.now();
    // İyimser kilit: aynı anda çalışan ikinci sunucu bu satırı alamaz. Damga alındığı
    // andır; öncekiler uzun sürdüyse yeni alınan gönderim yarıda kalmış sayılmasın.
    const claim = async (where: Prisma.ReportSubscriptionWhereInput, data: Prisma.ReportSubscriptionUpdateManyMutationInput) => {
      const at = new Date(now.getTime() + Date.now() - started);
      const taken = await this.db.run({ accountId }, (tx) => tx.reportSubscription.updateMany({ where: { ...where, active: true }, data: { ...data, runClaimedAt: at } }));
      return taken.count ? at : null;
    };
    for (const s of halted) {
      if (s.runAttempts >= MAX_RUN_ATTEMPTS) {
        this.logger.error(`Rapor aboneliği ${MAX_RUN_ATTEMPTS} denemede tamamlanamadı (${s.id}).`);
        await this.db.run({ accountId }, (tx) => tx.reportSubscription.updateMany({ where: { id: s.id, runClaimedAt: s.runClaimedAt }, data: { ...IDLE, lastRunAt: now, lastStatus: 'FAILED' } }));
        continue;
      }
      const claimed = await claim({ id: s.id, runClaimedAt: s.runClaimedAt }, { runAttempts: { increment: 1 } });
      if (claimed) sent += await this.runOne(s, s.runAt!, claimed, s.runAttempts + 1);
    }
    for (const s of due) {
      const claimed = await claim({ id: s.id, nextRunAt: s.nextRunAt }, { nextRunAt: nextRunAt(this.schedule(s), now), runAt: s.nextRunAt, runAttempts: 1 });
      if (claimed) sent += await this.runOne(s, s.nextRunAt, claimed, 1);
    }
    return sent;
  }

  /** `claimed`: gönderimin alındığı an. Geçici hatada iz kalır; kalan alıcılara yarıda kalan gönderim gibi devam edilir. */
  private async runOne(s: ReportSubscription, at: Date, claimed: Date, attempt: number): Promise<number> {
    const { accountId } = s;
    const period = periodFor(this.schedule(s), at);
    let sent = 0;
    let lastStatus = 'FAILED';
    let resume = false;
    try {
      const out = await this.deliver(s, await this.ownerAccess(s), period, false);
      sent = out.sent;
      lastStatus = out.lastStatus;
    } catch (e) {
      this.logger.error(`Rapor aboneliği gönderilemedi (${s.id}): ${(e as Error).message}`);
      resume = !(e instanceof HttpException) && attempt < MAX_RUN_ATTEMPTS;
      if (!resume) {
        await this.db
          .run({ accountId }, (tx) =>
            this.record(tx, { accountId, subscriptionId: s.id, runKey: period.key, recipient: '-', status: 'FAILED', error: (e instanceof HttpException ? e.message : 'Özet hazırlanamadı.').slice(0, 300), subject: s.name, periodFrom: new Date(`${period.from}T00:00:00Z`), periodTo: new Date(`${period.to}T00:00:00Z`) }),
          )
          .catch(() => undefined);
      }
    }
    // Bu arada başka sunucu devraldıysa ya da abonelik değiştiyse onun izi silinmez.
    await this.db.run({ accountId }, async (tx) => {
      await tx.reportSubscription.updateMany({ where: { id: s.id }, data: { lastRunAt: claimed, lastStatus } });
      if (!resume) await tx.reportSubscription.updateMany({ where: { id: s.id, runClaimedAt: claimed }, data: IDLE });
    });
    return sent;
  }
}

/** Sınırı aşan ek gönderilmez; e-posta yine gider. */
const fits = (f: StoredAttachment): StoredAttachment | null => (f.content.length > MAX_ATTACHMENT_BYTES ? null : f);

/** Satış bölümü gitmeyen e-postanın verisi: satış okunmaz. */
const emptyDigest = (period: { from: string; to: string }): DigestData => ({
  period: { from: period.from, to: period.to },
  compare: null,
  totals: { net: 0, gross: 0, receipts: 0, avgBasket: 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 },
  branches: [],
  products: [],
  categories: [],
  payments: [],
  hours: [],
});

const addDaysIso = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
