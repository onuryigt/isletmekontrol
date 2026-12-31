/**
 * Asistanın salt okunur araçları (56. aşama).
 *
 * Her araç, soranın `Access` nesnesiyle mevcut servisleri ya da aynı
 * kapsam kurallarıyla yazılmış sorguları çağırır: panelde görmediği şubeyi,
 * kişiyi ya da modülü asistanda da göremez. Hiçbir araç yazmaz.
 *
 * Çıktı: kısa Türkçe yanıt, isteğe bağlı tablo ve verinin geldiği panel
 * sayfaları (kaynaklar).
 */
import { ForbiddenException, HttpException, Injectable, Logger } from '@nestjs/common';

import { Access, anyBranchWhere } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { addDays, zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { ExpensesService } from '../finance/expenses.service';
import { type FinBranch, latestToday, visibleBranches } from '../finance/finance-common';
import { InvoicesService } from '../finance/invoices.service';
import { currentLanguage } from '../i18n/language';
import { LEDGER_READERS } from '../finance/ledger-common';
import { PartiesService } from '../finance/parties.service';
import { getModule, moduleOfPermission } from '../modules/modules';
import { formatShiftRange, leaveTypeLabel } from '../notifications/format';
import { TeamService } from '../overview/team.service';
import { StockLevelsService } from '../stock/stock-levels.service';
import { ApprovalsService } from '../workforce/approvals.service';
import { isoWeekday, localParts } from '../workforce/availability';
import { dayIn } from '../workforce/dates';
import { businessLimitsOf, loadEffectiveLimits } from '../workforce/planning-limits';
import { PlanningService } from '../workforce/planning.service';
import { dailyPriorities, PRIORITY_KEYS, setupStatus } from './business-brief';
import { money, reportToday } from './business-day';
import { comparable, currencyCode, type CurrencyInfo, resolve, storedCurrencies } from '../sales/currency';
import { matchTool, questionText, TOOL_CATALOG, ToolMeta, turkishQuestion } from './catalog';
import { recordSources, ToolRecord } from './record-links';
import { COVERAGE, UNITS_CHANGED, unitsOf } from './coverage';
import type { Period } from './period';
import { AiReportAnswers, REPORT_PERMISSION } from './report-answers';
import { FIXED_REVENUE } from './report-questions';
import { pctText } from './answer-format';
import { answerLocale, hoursText, inline, say } from './say';
import { escapeLike, trContains } from '../db/tr-search';

export interface ToolSource {
  label: string;
  /** Panel sayfası (ör. /panel/gec-kalanlar). */
  path: string;
}

export interface ToolTable {
  columns: string[];
  rows: (string | number)[][];
}

/** Yanıtın kapsadığı şubelerin özeti; değiştiyse kapsam aynı değildir. */
export interface AnsweredUnits {
  units: string;
}
/** Rapor yanıtının çözülmüş kapsamı: takip sorusu soruyu yeniden okumaz, bunu kullanır. */
export interface AnsweredScope extends AnsweredUnits {
  period: Period;
  branchId?: string;
  businessId?: string;
}

export interface ToolResult {
  tool: string;
  text: string;
  table?: ToolTable;
  sources: ToolSource[];
  /** Yetki ya da modül yüzünden yanıtlanamadı. */
  denied?: boolean;
  /** Öneri anahtarları, gösterilmeden önce erişilebilir hazır sorularla kesişir. */
  followUps?: string[];
  /** Yorumlanabilen yanıtın çözülmüş kapsamı; yalnız iletiyle saklanır, dışarı verilmez. */
  answered?: AnsweredUnits | AnsweredScope;
  /** Ham veri (dış asistan için yapılandırılmış çıktı). */
  data?: unknown;
}

/** Yanıt hazırlanırken okunan bir rapor: ne kadar sürdü, okunabildi mi. */
export interface ReportRead {
  key: string;
  label: string;
  path: string | null;
  ok: boolean;
  durationMs: number;
  /** Yalnız listenin bir kısmı okunduysa: okunan ve toplam satır (toplam bilinmiyorsa null). */
  partial?: { rows: number; of: number | null };
}

/** Aracın iç çıktısı: dayandığı kayıtlar `run` içinde yetkiye göre bağlantıya çevrilir. */
type RunnerResult = Omit<ToolResult, 'tool'> & {
  /** Tablo kesilmeden önceki satır sayısı; sorgunun kendisi sınıra dayandıysa null. */
  rowCount?: number | null;
  records?: (Omit<ToolRecord, 'branch'> & { branchId?: string })[] };

const DEFAULT_TZ = 'Europe/Istanbul';
const ROW_LIMIT = 15;
/** Sayısı sorguda sınırlanan listelerin üst sınırı. */
const TAKE = 200;

interface ToolBranch {
  id: string;
  name: string;
  businessId: string;
  timezone: string;
}

/** k5-kapanis (78): tek kayıt araçlarının arama metni. */
export interface ToolInput {
  q?: string;
  /** Yazılan soru: rapor araçları dönemi ve şube adını buradan okur. */
  text?: string;
  /** Yalnız dönem metni (dış asistan); okunamazsa varsayılana düşülmez. */
  period?: string;
  /** Takip sorusu: önceki yanıtın kapsamı. Verilince metin okunmaz; şubeler yine izinle denetlenir. */
  answered?: AnsweredUnits | AnsweredScope;
  /** Dış bağlantının izinli grupları; boşsa hepsi. Rapor, izinsiz grubun verisini yanıta katmaz. */
  categories?: string[];
  /** Verilirse okunan her rapor buraya yazılır. */
  reads?: ReportRead[];
}

/** Liste kesildiyse kaç satırın okunduğu; tamamı okunduysa boş. */
function partialRead(out: RunnerResult | null): Pick<ReportRead, 'partial'> {
  if (!out || out.denied || !out.table || out.rowCount === undefined) return {};
  const rows = out.table.rows.length;
  return out.rowCount === null || out.rowCount > rows ? { partial: { rows, of: out.rowCount } } : {};
}

type Runner = (access: Access, now: Date, input: ToolInput) => Promise<RunnerResult>;

const SALE_STATUS: Record<string, string> = { COMPLETED: 'Kapandı', CANCELLED: 'İptal', OPEN: 'Açık' };
const FIND_LIMIT = 6;
/** Arama metni: boşluklar sadeleşir, en çok 80 karakter. */
const cleanQuery = (q: unknown) => (typeof q === 'string' ? q.replace(/\s+/g, ' ').trim().slice(0, 80) : '');

/** Yönetici kapsamındaki (OWN değil) izin. */
const managerScope = (access: Access, perm: string) => {
  const s = access.scopeOf(perm);
  return !!s && s !== 'OWN';
};

/** Ayarları farklı işletmelerin gider ve faturasında tutarın yerini alan cümle. */
const NO_AMOUNT = 'Birden çok para birimi olduğu için tutar verilmedi;';
const clock = (d: Date | string, tz: string) => {
  const m = localParts(new Date(d), tz).minute;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const dmy = (day: string) => {
  const [, m, d] = day.split('-');
  return `${Number(d)}.${m}`;
};

@Injectable()
export class AiToolsService {
  private readonly logger = new Logger('AiTools');

  constructor(
    private readonly db: PrismaService,
    private readonly team: TeamService,
    private readonly approvals: ApprovalsService,
    private readonly stock: StockLevelsService,
    private readonly planning: PlanningService,
    private readonly expenses: ExpensesService,
    private readonly invoices: InvoicesService,
    private readonly parties: PartiesService,
    private readonly reports: AiReportAnswers,
  ) {}

  /** Aracın gerektirdiği izinler (biri yeter). */
  private readonly needs: Record<string, (a: Access) => boolean> = {
    daily_priorities: (a) => a.has('AI_USE') && PRIORITY_KEYS.some(key => this.needs[key](a)),
    setup_status: (a) => a.isOwner || managerScope(a, 'POS_MANAGE'),
    revenue_today: (a) => managerScope(a, 'SALES_VIEW'),
    top_products_today: (a) => managerScope(a, 'SALES_VIEW'),
    payments_today: (a) => managerScope(a, 'SALES_VIEW'),
    covers_today: (a) => managerScope(a, 'SALES_VIEW'),
    late_today: (a) => managerScope(a, 'ATTENDANCE_VIEW'),
    working_now: (a) => managerScope(a, 'ATTENDANCE_VIEW'),
    revenue_yesterday: (a) => a.has('SALES_VIEW'),
    revenue_week: (a) => a.has('SALES_VIEW'),
    pending_approvals: (a) => a.has('LEAVE_APPROVE') || a.has('SHIFT_MANAGE') || a.has('ATTENDANCE_MANAGE'),
    critical_stock: (a) => a.has('STOCK_VIEW'),
    week_hours: (a) => managerScope(a, 'SHIFT_VIEW') || a.has('SHIFT_MANAGE'),
    overtime_pending: (a) => managerScope(a, 'ATTENDANCE_VIEW'),
    leaves_week: (a) => managerScope(a, 'LEAVE_APPROVE') || managerScope(a, 'LEAVE_MANAGE'),
    tomorrow_shifts: (a) => managerScope(a, 'SHIFT_VIEW'),
    open_shifts: (a) => managerScope(a, 'SHIFT_VIEW') || a.has('SHIFT_MANAGE'),
    staffing_gaps: (a) => a.has('SHIFT_MANAGE'),
    overdue_tasks: (a) => managerScope(a, 'TASK_VIEW'),
    expenses_month: (a) => a.has('FINANCE_VIEW') || a.has('FINANCE_MANAGE'),
    overdue_invoices: (a) => LEDGER_READERS.some((p) => a.has(p)),
    // k5-kapanis (78): tek kayıt araçları; şube/işletme kapsamı sorguda ve bağlantıda ayrıca denetlenir.
    find_sale: (a) => managerScope(a, 'SALES_VIEW'),
    find_invoice: (a) => LEDGER_READERS.some((p) => a.has(p)),
    find_party: (a) => LEDGER_READERS.some((p) => a.has(p)),
    ...Object.fromEntries(Object.entries(REPORT_PERMISSION).map(([key, perm]) => [key, (a: Access) => managerScope(a, perm)])),
    // Demografi, satış raporlarının içindedir: iki izin de gerekir.
    staff_demographics: (a) => managerScope(a, 'PERSONNEL_VIEW') && managerScope(a, 'SALES_VIEW'),
  };

  /** Modül kapalı olduğu için yanıtlanamayan araç: hangi modül. */
  private readonly modulePerm: Record<string, string> = {
    revenue_today: 'SALES_VIEW',
    top_products_today: 'SALES_VIEW',
    payments_today: 'SALES_VIEW',
    covers_today: 'SALES_VIEW',
    setup_status: 'POS_MANAGE',
    revenue_yesterday: 'SALES_VIEW',
    revenue_week: 'SALES_VIEW',
    critical_stock: 'STOCK_VIEW',
    expenses_month: 'FINANCE_VIEW',
    overdue_invoices: 'FINANCE_VIEW',
    find_sale: 'SALES_VIEW',
    find_invoice: 'FINANCE_VIEW',
    find_party: 'FINANCE_VIEW',
    ...REPORT_PERMISSION,
  };

  /** Kişinin kullanabildiği araçlar. */
  available(access: Access, categories: string[] = []): ToolMeta[] {
    return TOOL_CATALOG.filter((t) => this.needs[t.key]?.(access) && (!categories.length || (!t.combined && categories.includes(t.category))));
  }

  /** Hazır soru olarak gösterilenler: arama metni isteyen tek kayıt araçları hariç. */
  presets(access: Access): ToolMeta[] {
    return this.available(access).filter((t) => !t.input);
  }

  /** Kişi asistanda birden çok etkin şubenin satışını görüyor mu? "Şubeler" grubu buna göre açılır. */
  async manyBranches(access: Access): Promise<boolean> {
    if (!managerScope(access, 'SALES_VIEW')) return false;
    const where = (access.has('AI_USE') ? access.withScopeCeiling('AI_USE') : access).branchWhere('SALES_VIEW');
    if (!where) return false;
    const rows = await this.db.run(access, (tx) => tx.branch.findMany({ where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] }, select: { id: true }, take: 2 }));
    return rows.length > 1;
  }

  /** Kişiye gösterilen hazır sorular; şube karşılaştıran sorular tek şubede çıkmaz. */
  async shownPresets(access: Access): Promise<{ manyBranches: boolean; presets: ToolMeta[] }> {
    const manyBranches = await this.manyBranches(access);
    return { manyBranches, presets: this.presets(access).filter((t) => manyBranches || !t.manyOnly) };
  }

  /** Soranın panelde gördüğü şube ve işletme adları. */
  async unitNames(access: Access): Promise<string[]> {
    const ors = [...new Set(['AI_USE', ...Object.values(REPORT_PERMISSION)])].map((p) => access.branchWhere(p)).filter((w): w is Record<string, unknown> => !!w);
    const rows = await this.db.run(access, (tx) => tx.branch.findMany({ where: anyBranchWhere(ors), select: { name: true, business: { select: { name: true } } } }));
    return rows.flatMap((b) => [b.name, b.business.name]);
  }

  /** Yazılan sorunun aracı. Rapor soruları, soranın panelde gördüğü şube ve işletme adlarıyla okunur. */
  async match(access: Access, text: string): Promise<string | null> {
    return matchTool(text, await this.unitNames(access));
  }

  async run(key: string, access: Access, now = new Date(), input: ToolInput = {}): Promise<ToolResult> {
    // The public HTTP and MCP entrypoints already require AI_USE. Domain
    // services must also see that grant as an upper bound for every query.
    if (access.has('AI_USE')) access = access.withScopeCeiling('AI_USE');
    const meta = TOOL_CATALOG.find((t) => t.key === key);
    const runner = this.runners[key];
    if (!meta || !runner) return { tool: key, text: say('Bu soruyu tanımıyorum.'), sources: [], denied: true };
    if (!this.needs[key](access)) return { tool: key, ...this.deniedResult(key, access) };
    if (input.text) input = { ...input, text: turkishQuestion(meta, input.text) };
    const began = performance.now();
    // Birleşik özet kendisi rapor değildir; okuduğu raporlar tek tek yazılır.
    const read = (out: RunnerResult | null) => {
      if (meta.combined || !input.reads) return;
      const source = out?.denied ? undefined : out?.sources[0];
      input.reads.push({ key, label: source?.label ?? questionText(meta), path: source?.path || null, ok: !!out && !out.denied, durationMs: Math.round(performance.now() - began), ...partialRead(out) });
    };
    try {
      const units = await this.coverage(key, access);
      if (units && input.answered && input.answered.units !== units) return { tool: key, text: say(UNITS_CHANGED), sources: [], denied: true };
      const { records, rowCount, ...out } = await runner(access, now, input);
      read({ ...out, rowCount });
      // k4-sadakat (78): kayıt kaynakları; kimliği ham çıktıda olmayan ya da açma izni olmayan düşer.
      const linked = recordSources(access, await this.withBranches(access, records), out.data);
      return { tool: key, ...out, sources: [...out.sources, ...linked], ...(units && !out.denied ? { answered: { units } } : {}) };
    } catch (e) {
      read(null);
      if (e instanceof ForbiddenException || (e instanceof HttpException && e.getStatus() === 403)) return { tool: key, ...this.deniedResult(key, access) };
      throw e;
    }
  }

  /** Günlük yanıtın kapsadığı şubelerin özeti; başka araçta null. */
  private async coverage(key: string, access: Access): Promise<string | null> {
    const c = COVERAGE[key];
    if (!c) return null;
    const ors = c.perms.filter((p) => managerScope(access, p)).map((p) => access.branchWhere(p)).filter((w): w is Record<string, unknown> => !!w);
    if (!ors.length) return unitsOf([]);
    const rows = await this.db.run(access, (tx) =>
      tx.branch.findMany({
        where: { AND: [anyBranchWhere(ors), c.archived ? {} : { archivedAt: null, business: { archivedAt: null } }] },
        select: { id: true },
      }));
    return unitsOf(rows.map((b) => b.id));
  }

  private deniedResult(key: string, access: Access): Omit<ToolResult, 'tool'> {
    const perm = this.modulePerm[key];
    const blocked = perm ? access.blockedByModule(perm) : undefined;
    const module = blocked ?? (perm ? moduleOfPermission(perm) : undefined);
    if (blocked && module) {
      return { text: say('{part} modülü kapalı olduğu için bu soruyu yanıtlayamıyorum. Hesap sahibi Ayarlar > Modüller sayfasından açabilir.', { part: say(getModule(module)?.label ?? module) }), sources: [], denied: true };
    }
    return { text: say('Bu bilgiyi görme yetkiniz yok. Asistan yalnızca sizin panelde görebildiğiniz veriyi okur.'), sources: [], denied: true };
  }

  /** Kayıtların şubesine işletmesini ekler (izin şube kapsamıyla denetlenir). */
  private async withBranches(access: Access, records: RunnerResult['records']): Promise<ToolRecord[]> {
    if (!records?.length) return [];
    const ids = [...new Set(records.map((r) => r.branchId).filter((b): b is string => !!b))];
    const rows = ids.length ? await this.db.run(access, (tx) => tx.branch.findMany({ where: { id: { in: ids } }, select: { id: true, businessId: true } })) : [];
    const biz = new Map(rows.map((b) => [b.id, b.businessId]));
    return records.flatMap(({ branchId, ...r }) => {
      if (!branchId) return [r];
      const businessId = biz.get(branchId);
      // Şubesi okunamayan kayda bağlantı verilmez.
      return businessId ? [{ ...r, branch: { id: branchId, businessId } }] : [];
    });
  }

  /** İzinle kapsanan aktif şubeler (OWN kapsamı hariç). */
  private async branchesFor(tx: Tx, access: Access, perms: string[]): Promise<ToolBranch[]> {
    const ors = perms
      .filter((p) => managerScope(access, p))
      .map((p) => access.branchWhere(p))
      .filter((w): w is Record<string, unknown> => !!w);
    if (!ors.length) return [];
    const rows = await tx.branch.findMany({
      where: { AND: [anyBranchWhere(ors), { archivedAt: null, business: { archivedAt: null } }] },
      select: { id: true, name: true, businessId: true, timezone: true, business: { select: { timezone: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, timezone: b.timezone ?? b.business.timezone ?? DEFAULT_TZ }));
  }

  /** The AI grant can be narrower than the underlying sales or POS grant. */
  private async assistantBranches(tx: Tx, access: Access, permission: string) {
    return (await this.branchesFor(tx, access, [permission])).filter(b => access.coversBranch('AI_USE', b));
  }

  /**
   * Gider ve fatura kendi para birimini saklamaz; birim, aracın kendi izniyle
   * görülen işletmelerin ayarıdır. Arşivdekiler de sayılır: kayıtları toplamdadır.
   */
  private async financeMoney(tx: Tx, access: Access, perms: readonly PermissionKey[]): Promise<{ branches: FinBranch[]; money: CurrencyInfo }> {
    const branches = await visibleBranches(tx, access, perms, { includeArchived: true });
    const settings = await tx.business.findMany({ where: { id: { in: [...new Set(branches.map((b) => b.businessId))] } }, select: { currency: true } });
    return { branches, money: resolve(settings.map((b) => b.currency), []) };
  }

  /** Belge ve cari kendi birimini saklamaz: tutar işletmesinin ayarıyla yazılır. */
  private async moneyOf(access: Access, businessIds: string[]) {
    const rows = await this.db.run(access, (tx) => tx.business.findMany({ where: { id: { in: [...new Set(businessIds)] } }, select: { id: true, currency: true } }));
    const codes = new Map(rows.map((b) => [b.id, currencyCode(b.currency)]));
    const code = (businessId: string) => codes.get(businessId) ?? 'TRY';
    return { code, tl: (businessId: string, kurus: number) => money(kurus, code(businessId)) };
  }

  private salesToday(key: Parameters<typeof reportToday>[3]): Runner {
    return (access, now) => this.db.run(access, async tx => {
      const branches = await this.assistantBranches(tx, access, 'SALES_VIEW');
      return reportToday(tx, branches.map(b => b.id), now, key);
    });
  }

  private readonly runners: Record<string, Runner> = {
    daily_priorities: (access, now, { reads }) => dailyPriorities((key) =>
      this.run(key, access, now, { reads }).catch((e: Error) => {
        this.logger.error(`Günlük özetin raporu okunamadı (${key}): ${e.message}`);
        return null;
      })),
    setup_status: (access, now) => this.db.run(access, async tx =>
      setupStatus(tx, access, now, await this.assistantBranches(tx, access, 'POS_MANAGE'))),
    top_products_today: this.salesToday('top_products_today'),
    payments_today: this.salesToday('payments_today'),
    covers_today: this.salesToday('covers_today'),
    late_today: async (access, now) => {
      const t = await this.team.team(access, {}, now);
      const tz = t.timeZone;
      const late = (t.shifts ?? []).filter((s) => s.lateMinutes > 0 || s.state === 'NOT_ARRIVED' || s.state === 'ABSENT');
      const sources = [{ label: say('Geç kalanlar'), path: '/panel/gec-kalanlar' }, { label: say('Genel bakış · Günün ekibi'), path: '/panel' }];
      if (!t.shifts?.length) return { text: say('Bugün planlanmış vardiya yok.'), sources, data: { day: t.day, late: [] } };
      if (!late.length) return { text: say('Bugün {count} vardiyada geç kalan yok.', { count: t.shifts.length }), sources, data: { day: t.day, late: [] } };
      const stateText = (s: (typeof late)[number]) =>
        s.state === 'NOT_ARRIVED' ? say('Henüz gelmedi') : s.state === 'ABSENT' ? say('Gelmedi') : say('{lateMinutes} dk geç', { lateMinutes: s.lateMinutes });
      const lateCount = late.filter((s) => s.lateMinutes > 0).length;
      const notYet = late.filter((s) => s.state === 'NOT_ARRIVED').length;
      const absent = late.filter((s) => s.state === 'ABSENT').length;
      const parts = [lateCount ? say('{lateCount} kişi geç kaldı', { lateCount }) : null, notYet ? say('{notYet} kişi henüz gelmedi', { notYet }) : null, absent ? say('{absent} kişi gelmedi', { absent }) : null].filter(Boolean);
      return {
        text: say('Bugün {count} vardiyadan {parts}.', { count: t.shifts.length, parts: parts.join(', ') }),
        table: {
          columns: [say('Kişi'), say('Şube'), say('Vardiya'), say('Giriş'), say('Durum')],
          rows: late
            .sort((a, b) => b.lateMinutes - a.lateMinutes)
            .slice(0, ROW_LIMIT)
            .map((s) => [s.personName, s.branchName, `${clock(s.startsAt, tz)}–${clock(s.endsAt, tz)}`, s.firstClockIn ? clock(s.firstClockIn, tz) : '-', stateText(s)]),
        },
        rowCount: late.length,
        sources,
        data: { day: t.day, late: late.map((s) => ({ membershipId: s.membershipId, person: s.personName, branch: s.branchName, startsAt: s.startsAt, lateMinutes: s.lateMinutes, state: s.state })) },
        records: personRecords(late),
      };
    },

    working_now: async (access, now) => {
      const t = await this.team.team(access, {}, now);
      const tz = t.timeZone;
      const inside = (t.shifts ?? []).filter((s) => s.state === 'WORKING' || s.state === 'ON_BREAK');
      const unplanned = (t.unplanned ?? []).filter((u) => u.lastClockOut === null);
      const notArrived = (t.shifts ?? []).filter((s) => s.state === 'NOT_ARRIVED');
      const sources = [{ label: say('Giriş-çıkış'), path: '/panel/giris-cikis' }, { label: say('Genel bakış · Günün ekibi'), path: '/panel' }];
      const total = inside.length + unplanned.length;
      const onBreak = inside.filter((s) => s.state === 'ON_BREAK').length + unplanned.filter((u) => u.onBreak).length;
      const rows: (string | number)[][] = [
        ...inside.map((s) => [s.personName, s.branchName, s.firstClockIn ? clock(s.firstClockIn, tz) : '-', s.state === 'ON_BREAK' ? say('Molada') : say('Çalışıyor')]),
        ...unplanned.map((u) => [u.personName, u.branchName, clock(u.firstClockIn, tz), u.onBreak ? say('Molada (plansız)') : say('Çalışıyor (plansız)')]),
        ...notArrived.map((s) => [s.personName, s.branchName, '-', say('Gelmedi (vardiya {startsAt})', { startsAt: clock(s.startsAt, tz) })]),
      ];
      const text = total
        ? say('Şu an {total} kişi içeride{part}.{part2}', { total, part: onBreak ? say(', {onBreak} kişi molada', { onBreak }) : '', part2: notArrived.length ? ' ' + say('Vardiyası başladığı halde {count} kişi henüz gelmedi.', { count: notArrived.length }) : '' })
        : notArrived.length
          ? say('Şu an içeride kimse yok; vardiyası başladığı halde {count} kişi henüz gelmedi.', { count: notArrived.length })
          : say('Şu an içeride kimse yok.');
      const people = [...inside, ...unplanned, ...notArrived];
      return {
        text,
        table: rows.length ? { columns: [say('Kişi'), say('Şube'), say('Giriş'), say('Durum')], rows: rows.slice(0, ROW_LIMIT) } : undefined,
        rowCount: rows.length,
        sources,
        data: { inside: total, onBreak, notArrived: notArrived.length, people: people.map((p) => ({ membershipId: p.membershipId, person: p.personName })) },
        records: personRecords(people),
      };
    },

    pending_approvals: async (access) => {
      const s = await this.approvals.summary(access);
      const sources = [{ label: say('Onaylar'), path: '/panel/onaylar' }];
      const tabs = s.tabs.filter((t) => t.available);
      if (!tabs.length) return { text: say('Onay verebileceğiniz bir iş türü yok.'), sources, denied: true };
      const open = tabs.filter((t) => t.count > 0);
      return {
        text: s.total ? say('Kararınızı bekleyen {total} iş var: {open}.', { total: s.total, open: open.map((t) => `${t.count} ${inline(t.label)}`).join(', ') }) : say('Kararınızı bekleyen bir iş yok.'),
        table: open.length ? { columns: [say('Tür'), say('Bekleyen')], rows: open.map((t) => [t.label, t.count]) } : undefined,
        sources,
        data: { total: s.total, tabs: tabs.map((t) => ({ key: t.key, label: t.label, count: t.count })) },
      };
    },

    critical_stock: async (access) => {
      const o = await this.stock.overview(access, {});
      const sources = [{ label: say('Stok genel bakış'), path: '/panel/stok/genel' }, { label: say('Stok durumu'), path: '/panel/stok/durum?kritik=1' }];
      const coverage = { products: o.levelProductCount, withLevel: o.levelTrackedCount, missingLevel: o.levelMissingCount };
      // Seviyesi olmayan ürünün azaldığı bilinemez: boş liste "stok yeterli" diye anlatılmaz.
      const missing = o.levelMissingCount ? ' ' + say('{levelMissingCount} üründe kritik seviye eksik; onların durumu tam bilinmiyor.', { levelMissingCount: o.levelMissingCount }) : '';
      if (!o.criticalCount) {
        const text = !o.productCount
          ? say('Kayıtlı stok ürünü yok; kritik stok söylenemez.')
          : !o.levelTrackedCount
            ? say('Hiçbir üründe kritik seviye tanımlı değil ({productCount} ürün), bu yüzden hangi stoğun azaldığını söyleyemem. Seviyeyi ürün kartından girebilirsiniz.', { productCount: o.productCount })
            : missing
              ? say('Kritik seviyesi olan {levelTrackedCount} ürün içinde seviyenin altına düşen yok.{missing}', { levelTrackedCount: o.levelTrackedCount, missing })
              : say('Kritik seviyenin altında ürün yok ({productCount} ürün).', { productCount: o.productCount });
        return { text, sources, data: { critical: [], coverage } };
      }
      return {
        text: say('{criticalCount} ürün kritik seviyenin altında.{part}{missing}', { criticalCount: o.criticalCount, part: o.criticalCount > o.critical.length ? ' ' + say('En acil {count} tanesi aşağıda.', { count: o.critical.length }) : '', missing }),
        table: { columns: [say('Ürün'), say('Şube'), say('Kalan'), say('Kritik seviye')], rows: o.critical.map((c) => [c.name, c.branchName, `${c.quantity.toLocaleString(answerLocale())} ${say(c.unit)}`, `${c.criticalLevel.toLocaleString(answerLocale())} ${say(c.unit)}`]) },
        sources,
        data: { count: o.criticalCount, coverage, critical: o.critical.map((c) => ({ productId: c.productId, product: c.name, branch: c.branchName, quantity: c.quantity, criticalLevel: c.criticalLevel, unit: c.unit })) },
        records: o.critical.map((c) => ({ kind: 'stockProduct' as const, id: c.productId, label: c.name, branchId: c.branchId })),
      };
    },

    week_hours: async (access, now) =>
      this.db.run(access, async (tx) => {
        const branches = await this.branchesFor(tx, access, ['SHIFT_VIEW', 'SHIFT_MANAGE']);
        const sources = [{ label: say('Vardiya planı'), path: '/panel/vardiya' }, { label: say('Fazla mesai'), path: '/panel/fazla-mesai' }];
        if (!branches.length) return { text: say('Vardiyasını görebildiğiniz şube yok.'), sources };
        const tz = branches[0].timezone;
        const today = dayIn(now, tz);
        const monday = addDays(today, 1 - isoWeekday(today));
        const from = zoned(monday, tz);
        const to = zoned(addDays(monday, 7), tz);
        const shifts = await tx.shift.findMany({
          where: { branchId: { in: branches.map((b) => b.id) }, startsAt: { gte: from, lt: to } },
          select: { membershipId: true, branchId: true, startsAt: true, endsAt: true, membership: { select: { user: { select: { fullName: true } } } } },
        });
        const per = new Map<string, { name: string; minutes: number; businessId: string }>();
        for (const s of shifts) {
          const b = branches.find((x) => x.id === s.branchId)!;
          const cur = per.get(s.membershipId) ?? { name: s.membership.user.fullName, minutes: 0, businessId: b.businessId };
          cur.minutes += Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000);
          per.set(s.membershipId, cur);
        }
        const over: { name: string; minutes: number; limit: number; source: string }[] = [];
        const byBusiness = new Map<string, string[]>();
        for (const [id, p] of per) byBusiness.set(p.businessId, [...(byBusiness.get(p.businessId) ?? []), id]);
        for (const [businessId, ids] of byBusiness) {
          const limits = await loadEffectiveLimits(tx, ids, await businessLimitsOf(tx, businessId));
          for (const id of ids) {
            const lim = limits.get(id)?.weeklyMaxMinutes;
            const p = per.get(id)!;
            if (lim?.value !== null && lim?.value !== undefined && p.minutes > lim.value) over.push({ name: p.name, minutes: p.minutes, limit: lim.value, source: lim.source });
          }
        }
        over.sort((a, b) => b.minutes - b.limit - (a.minutes - a.limit));
        const sourceLabel = { PERSON: inline(say('Kişi')), ROLE: inline(say('Rol')), BUSINESS: inline(say('İşletme')) } as Record<string, string>;
        return {
          text: over.length
            ? say('Bu hafta {count} kişi planda haftalık sınırını aşıyor; toplam {over} fazla.', { count: over.length, over: hoursText(over.reduce((a, o) => a + o.minutes - o.limit, 0)) })
            : say('Bu haftanın planında haftalık sınırını aşan kimse yok ({size} kişi planlı).', { size: per.size }),
          table: over.length ? { columns: [say('Kişi'), say('Planlı'), say('Sınır'), say('Fazla')], rows: over.slice(0, ROW_LIMIT).map((o) => [o.name, hoursText(o.minutes), `${hoursText(o.limit)} (${sourceLabel[o.source]})`, hoursText(o.minutes - o.limit)]) } : undefined,
          rowCount: over.length,
          sources,
          data: { weekStart: monday, over: over.map((o) => ({ person: o.name, plannedMinutes: o.minutes, limitMinutes: o.limit, limitSource: o.source })) },
        };
      }),

    overtime_pending: async (access, now) =>
      this.db.run(access, async (tx) => {
        const branches = await this.branchesFor(tx, access, ['ATTENDANCE_VIEW']);
        const sources = [{ label: say('Fazla mesai'), path: '/panel/fazla-mesai' }, { label: say('Onaylar'), path: '/panel/onaylar?sekme=fazla-mesai' }];
        if (!branches.length) return { text: say('Mesaisini görebildiğiniz şube yok.'), sources };
        const since = new Date(`${addDays(dayIn(now, branches[0].timezone), -30)}T00:00:00.000Z`);
        const rows = await tx.overtimeRecord.findMany({
          where: { branchId: { in: branches.map((b) => b.id) }, status: 'PENDING', workDate: { gte: since } },
          select: { workDate: true, declaredMinutes: true, branchId: true, membershipId: true },
          orderBy: { workDate: 'desc' },
          take: TAKE,
        });
        const name = new Map(branches.map((b) => [b.id, b.name]));
        const members = rows.length ? await tx.membership.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.membershipId))] } }, select: { id: true, user: { select: { fullName: true } } } }) : [];
        const person = new Map(members.map((m) => [m.id, m.user.fullName]));
        const total = rows.reduce((a, r) => a + r.declaredMinutes, 0);
        return {
          text: rows.length ? say('Son 30 günde onay bekleyen {count} fazla mesai kaydı var; toplam {total}.', { count: rows.length, total: hoursText(total) }) : say('Onay bekleyen fazla mesai kaydı yok.'),
          table: rows.length ? { columns: [say('Kişi'), say('Gün'), say('Şube'), say('Süre')], rows: rows.slice(0, ROW_LIMIT).map((r) => [person.get(r.membershipId) ?? '', dmy(r.workDate.toISOString().slice(0, 10)), name.get(r.branchId) ?? '', hoursText(r.declaredMinutes)]) } : undefined,
          rowCount: rows.length < TAKE ? rows.length : null,
          sources,
          data: { count: rows.length, totalMinutes: total, people: [...person.keys()] },
          records: rows.map((r) => ({ kind: 'person' as const, id: r.membershipId, label: person.get(r.membershipId) ?? '', branchId: r.branchId })).filter((r) => r.label),
        };
      }),

    leaves_week: async (access, now) =>
      this.db.run(access, async (tx) => {
        const branches = await this.branchesFor(tx, access, ['LEAVE_APPROVE', 'LEAVE_MANAGE']);
        const sources = [{ label: say('İzinler'), path: '/panel/izinler' }];
        if (!branches.length) return { text: say('İznini görebildiğiniz kişi yok.'), sources };
        const tz = branches[0].timezone;
        const today = dayIn(now, tz);
        const monday = addDays(today, 1 - isoWeekday(today));
        const sunday = addDays(monday, 6);
        const visible = new Set(branches.map((b) => b.id));
        const visibleBiz = new Set(branches.map((b) => b.businessId));
        const accountWide = access.scopeOf('LEAVE_APPROVE') === 'ACCOUNT' || access.scopeOf('LEAVE_MANAGE') === 'ACCOUNT';
        const rows = await tx.leaveRequest.findMany({
          where: { status: 'APPROVED', startDate: { lte: new Date(`${sunday}T00:00:00.000Z`) }, endDate: { gte: new Date(`${monday}T00:00:00.000Z`) } },
          select: { type: true, startDate: true, endDate: true, membership: { select: { user: { select: { fullName: true } }, units: { select: { branchId: true, businessId: true } } } } },
          orderBy: { startDate: 'asc' },
        });
        const mine = rows.filter((r) => {
          const u = r.membership.units;
          if (!u.length) return accountWide;
          return u.some((x) => (x.branchId && visible.has(x.branchId)) || (x.businessId && visibleBiz.has(x.businessId)));
        });
        const iso = (d: Date) => d.toISOString().slice(0, 10);
        const todayCount = mine.filter((r) => iso(r.startDate) <= today && iso(r.endDate) >= today).length;
        return {
          text: mine.length ? say('Bu hafta {count} onaylı izin var; bugün {todayCount} kişi izinde.', { count: mine.length, todayCount }) : say('Bu hafta onaylı izin yok.'),
          table: mine.length ? { columns: [say('Kişi'), say('Tür'), say('Başlangıç'), say('Bitiş')], rows: mine.slice(0, ROW_LIMIT).map((r) => [r.membership.user.fullName, leaveTypeLabel(r.type, currentLanguage()), dmy(iso(r.startDate)), dmy(iso(r.endDate))]) } : undefined,
          rowCount: mine.length,
          sources,
          data: { weekStart: monday, count: mine.length, today: todayCount },
        };
      }),

    tomorrow_shifts: async (access, now) =>
      this.db.run(access, async (tx) => {
        const branches = await this.branchesFor(tx, access, ['SHIFT_VIEW']);
        const sources = [{ label: say('Vardiya planı'), path: '/panel/vardiya' }];
        if (!branches.length) return { text: say('Vardiyasını görebildiğiniz şube yok.'), sources };
        const tz = branches[0].timezone;
        const tomorrow = addDays(dayIn(now, tz), 1);
        const rows = await tx.shift.findMany({
          where: { branchId: { in: branches.map((b) => b.id) }, startsAt: { gte: zoned(tomorrow, tz), lt: zoned(addDays(tomorrow, 1), tz) } },
          select: { startsAt: true, endsAt: true, branchId: true, membershipId: true, membership: { select: { user: { select: { fullName: true } } } } },
          orderBy: { startsAt: 'asc' },
        });
        const name = new Map(branches.map((b) => [b.id, b.name]));
        const people = new Set(rows.map((r) => r.membership.user.fullName)).size;
        return {
          text: rows.length ? say('Yarın ({tomorrow}) {count} vardiyada {people} kişi çalışıyor.', { tomorrow: dmy(tomorrow), count: rows.length, people }) : say('Yarın ({tomorrow}) için planlanmış vardiya yok.', { tomorrow: dmy(tomorrow) }),
          table: rows.length ? { columns: [say('Kişi'), say('Saat'), say('Şube')], rows: rows.slice(0, ROW_LIMIT * 2).map((r) => [r.membership.user.fullName, formatShiftRange(r.startsAt, r.endsAt, tz, currentLanguage()), name.get(r.branchId) ?? '']) } : undefined,
          rowCount: rows.length,
          sources,
          data: { day: tomorrow, shifts: rows.length, people, membershipIds: [...new Set(rows.map((r) => r.membershipId))] },
          records: personRecords(rows.map((r) => ({ membershipId: r.membershipId, personName: r.membership.user.fullName, branchId: r.branchId }))),
        };
      }),

    open_shifts: async (access, now) =>
      this.db.run(access, async (tx) => {
        const branches = await this.branchesFor(tx, access, ['SHIFT_VIEW', 'SHIFT_MANAGE']);
        const sources = [{ label: say('Açık vardiyalar'), path: '/panel/acik-vardiyalar' }];
        if (!branches.length) return { text: say('Vardiyasını görebildiğiniz şube yok.'), sources };
        const tz = branches[0].timezone;
        const rows = await tx.openShift.findMany({
          where: { branchId: { in: branches.map((b) => b.id) }, status: 'OPEN', startsAt: { gte: now, lt: new Date(now.getTime() + 7 * 86_400_000) } },
          select: { startsAt: true, endsAt: true, branchId: true, _count: { select: { applications: { where: { status: 'APPLIED' } } } } },
          orderBy: { startsAt: 'asc' },
        });
        const name = new Map(branches.map((b) => [b.id, b.name]));
        return {
          text: rows.length ? say('Önümüzdeki 7 günde {count} açık vardiya henüz dolmadı; {count2} tanesine başvuru yok.', { count: rows.length, count2: rows.filter((r) => r._count.applications === 0).length }) : say('Önümüzdeki 7 günde boşta açık vardiya yok.'),
          table: rows.length ? { columns: [say('Saat'), say('Şube'), say('Başvuru')], rows: rows.slice(0, ROW_LIMIT).map((r) => [formatShiftRange(r.startsAt, r.endsAt, tz, currentLanguage()), name.get(r.branchId) ?? '', r._count.applications]) } : undefined,
          rowCount: rows.length,
          sources,
          data: { count: rows.length },
        };
      }),

    staffing_gaps: async (access, now) => {
      const branches = await this.db.run(access, (tx) => this.branchesFor(tx, access, ['SHIFT_MANAGE']));
      const sources = [{ label: say('Vardiya planı'), path: '/panel/vardiya' }, { label: say('Planlama ayarları'), path: '/panel/planlama-ayarlari' }];
      if (!branches.length) return { text: say('Planlayabildiğiniz şube yok.'), sources };
      const rows: (string | number)[][] = [];
      let rules = 0;
      let under = 0;
      for (const b of branches.slice(0, 10)) {
        const today = dayIn(now, b.timezone);
        const monday = addDays(today, 1 - isoWeekday(today));
        const g = await this.planning.staffingGaps(access, b.id, monday);
        rules += g.ruleCount;
        for (const i of g.items.filter((x) => x.kind === 'UNDER')) {
          under += 1;
          rows.push([b.name, dmy(i.day), `${i.start}–${i.end}`, `${i.planned}/${i.required}`]);
        }
      }
      return {
        text: !rules ? say('Kadro kuralı tanımlı değil; Planlama ayarlarından şube için en az kişi sayısı girebilirsiniz.') : under ? say('Bu haftanın planında {under} saat aralığında en az kişi sayısı karşılanmıyor.', { under }) : say('Bu haftanın planı kadro kurallarını karşılıyor.'),
        table: rows.length ? { columns: [say('Şube'), say('Gün'), say('Saat'), say('Planlı / gerekli')], rows: rows.slice(0, ROW_LIMIT) } : undefined,
        rowCount: rows.length,
        sources,
        data: { rules, under },
      };
    },

    overdue_tasks: async (access, now) =>
      this.db.run(access, async (tx) => {
        const branches = await this.branchesFor(tx, access, ['TASK_VIEW']);
        const sources = [{ label: say('Görevler'), path: '/panel/gorevler' }];
        if (!branches.length) return { text: say('Görevini görebildiğiniz şube yok.'), sources };
        const tz = branches[0].timezone;
        const rows = await tx.task.findMany({
          where: { branchId: { in: branches.map((b) => b.id) }, status: 'OPEN', submittedAt: null, dueAt: { lt: now, gte: new Date(now.getTime() - 7 * 86_400_000) } },
          select: { title: true, dueAt: true, branchId: true, assignee: { select: { user: { select: { fullName: true } } } } },
          orderBy: { dueAt: 'asc' },
          take: TAKE,
        });
        const name = new Map(branches.map((b) => [b.id, b.name]));
        return {
          text: rows.length ? say('Son 7 günde son zamanı geçmiş {count} açık görev var.', { count: rows.length }) : say('Son 7 günde geciken görev yok.'),
          table: rows.length ? { columns: [say('Görev'), say('Şube'), say('Sorumlu'), say('Son zaman')], rows: rows.slice(0, ROW_LIMIT).map((r) => [r.title, name.get(r.branchId) ?? '', r.assignee?.user.fullName ?? '-', `${dmy(dayIn(r.dueAt!, tz))} ${clock(r.dueAt!, tz)}`]) } : undefined,
          rowCount: rows.length < TAKE ? rows.length : null,
          sources,
          data: { count: rows.length },
        };
      }),

    expenses_month: async (access, now) => {
      const today = await this.db.run(access, async (tx) => latestToday(await visibleBranches(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE'], { includeArchived: true }), now));
      const from = `${today.slice(0, 7)}-01`;
      const e = await this.expenses.list(access, { from, to: today });
      const { info, sameSales } = await this.db.run(access, async (tx) => {
        const { branches, money: info } = await this.financeMoney(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
        // Satış modülü kapalıyken gider raporu ciroyu satıştan okumaz.
        const [sold] = await storedCurrencies(tx, access.moduleEnabled('SALES') ? branches.map((b) => b.id) : [], [{ fromDay: from, toDay: today }]);
        return { info, sameSales: comparable(info, sold) };
      });
      const sources = [{ label: say('Giderler'), path: '/panel/finans/giderler' }];
      const none = say('Bu ay kayıtlı gider yok.');
      if (info.currencies.length > 1) {
        // Tutar gibi tutara göre sıra da birimleri karıştırır; kategoriler adede göre dizilir.
        const rows = [...e.byCategory].sort((x, y) => y.count - x.count || x.name.localeCompare(y.name, 'tr'));
        return {
          text: e.total.count ? say('Bu ay ({from}–{today}) {count} gider kaydı var. {NO_AMOUNT} Giderler sayfasında bir şube seçin.', { from: dmy(from), today: dmy(today), count: e.total.count, NO_AMOUNT: say(NO_AMOUNT) }) : none,
          table: rows.length ? { columns: [say('Kategori'), say('Kayıt')], rows: rows.slice(0, ROW_LIMIT).map((c) => [c.name, c.count]) } : undefined,
          rowCount: rows.length,
          sources,
          data: { from, to: today, count: e.total.count, currency: null, currencies: info.currencies },
        };
      }
      const currency = info.currency ?? 'TRY';
      const tl = (kurus: number) => money(kurus, currency);
      // Satışlar başka birimdeyse gider ciroya oranlanmaz.
      const ratio = sameSales ? e.revenue?.ratioPct : null;
      return {
        text: e.total.count
          ? say('Bu ay ({from}–{today}) {count} gider kaydı, toplam {part}.{part2}', { from: dmy(from), today: dmy(today), count: e.total.count, part: tl(e.total.amount ?? 0), part2: ratio !== null && ratio !== undefined ? ' ' + say('Ciroya oranı {ratio}.', { ratio: pctText(ratio) }) : '' })
          : none,
        table: e.byCategory.length ? { columns: [say('Kategori'), say('Tutar'), say('Kayıt'), say('Pay')], rows: e.byCategory.slice(0, ROW_LIMIT).map((c) => [c.name, tl(c.amount ?? 0), c.count, pctText(c.sharePct ?? 0)]) } : undefined,
        rowCount: e.byCategory.length,
        sources,
        data: { from, to: today, total: e.total.amount, count: e.total.count, currency, unit: 'kuruş' },
      };
    },

    overdue_invoices: async (access) => {
      const s = await this.invoices.summary(access, {});
      const { money: info } = await this.db.run(access, (tx) => this.financeMoney(tx, access, LEDGER_READERS));
      const sources = [{ label: say('Faturalar'), path: '/panel/finans/faturalar' }];
      const late = s.overduePayable.count || s.overdueReceivable.count;
      const rows = [
        [say('Vadesi geçen borç'), s.overduePayable],
        [say('Vadesi geçen alacak'), s.overdueReceivable],
        [say('{dueSoonDays} gün içinde ödenecek', { dueSoonDays: s.dueSoonDays }), s.soonPayable],
        [say('{dueSoonDays} gün içinde tahsil edilecek', { dueSoonDays: s.dueSoonDays }), s.soonReceivable],
      ] as const;
      if (info.currencies.length > 1) {
        return {
          text: late
            ? say('Vadesi geçen {count} tedarikçi faturası ve {count2} müşteri faturası var. {NO_AMOUNT} Faturalar sayfasında bir şube seçin.', { count: s.overduePayable.count, count2: s.overdueReceivable.count, NO_AMOUNT: say(NO_AMOUNT) })
            : say('Vadesi geçen fatura yok.'),
          table: { columns: ['', say('Adet')], rows: rows.map(([label, x]) => [label, x.count]) },
          sources,
          data: { overduePayable: { count: s.overduePayable.count }, overdueReceivable: { count: s.overdueReceivable.count }, awaitingApproval: s.awaitingApproval, currency: null, currencies: info.currencies },
        };
      }
      const currency = info.currency ?? 'TRY';
      const tl = (kurus: number) => money(kurus, currency);
      return {
        text:
          late
            ? say('Vadesi geçen {count} tedarikçi faturası ({amount} borç) ve {count2} müşteri faturası ({amount2} alacak) var.', { count: s.overduePayable.count, amount: tl(s.overduePayable.amount), count2: s.overdueReceivable.count, amount2: tl(s.overdueReceivable.amount) })
            : say('Vadesi geçen fatura yok.'),
        table: { columns: ['', say('Adet'), say('Tutar')], rows: rows.map(([label, x]) => [label, x.count, tl(x.amount)]) },
        sources,
        data: { overduePayable: s.overduePayable, overdueReceivable: s.overdueReceivable, awaitingApproval: s.awaitingApproval, currency, unit: 'kuruş' },
      };
    },

    // -----------------------------------------------------------------------
    // k5-kapanis (78): tek kayıt araçları. Her biri yalnız soranın görebildiği
    // şube/işletmede arar (hesap ayrımı db.run içinde), bulduğu kaydı kimliğiyle
    // döndürür; bağlantı `run` içinde açma izni ve şube kapsamıyla verilir.
    // -----------------------------------------------------------------------

    find_sale: async (access, _now, input) =>
      this.db.run(access, async (tx) => {
        const q = cleanQuery(input.q);
        const sources = [{ label: say('Fişler'), path: '/panel/fisler' }];
        if (!q) return { text: say('Hangi fişi arıyorsunuz? Fiş ya da adisyon numarasını yazın (ör. "1234 numaralı fiş").'), sources, data: { query: '', sales: [] } };
        const branches = await this.branchesFor(tx, access, ['SALES_VIEW']);
        if (!branches.length) return { text: say('Satışını görebildiğiniz şube yok.'), sources, data: { query: q, sales: [] } };
        const select = { id: true, receiptNo: true, soldAt: true, total: true, type: true, status: true, branchId: true, tableName: true, currency: true } as const;
        const inBranches = { branchId: { in: branches.map((b) => b.id) } };
        // Önce birebir numara; yoksa numarayı içeren fişler.
        let rows = await tx.sale.findMany({ where: { ...inBranches, receiptNo: { equals: escapeLike(q), mode: 'insensitive' } }, select, orderBy: { soldAt: 'desc' }, take: FIND_LIMIT });
        if (!rows.length) rows = await tx.sale.findMany({ where: { ...inBranches, ...trContains('receiptNo', q) }, select, orderBy: { soldAt: 'desc' }, take: FIND_LIMIT });
        const branch = new Map(branches.map((b) => [b.id, b]));
        if (!rows.length) return { text: say('"{q}" numaralı fiş görebildiğiniz şubelerde bulunamadı.', { q }), sources, data: { query: q, sales: [] } };
        const when = (r: (typeof rows)[number]) => {
          const tz = branch.get(r.branchId)?.timezone ?? DEFAULT_TZ;
          return `${dmy(dayIn(r.soldAt, tz))} ${clock(r.soldAt, tz)}`;
        };
        const status = (r: (typeof rows)[number]) => `${say(SALE_STATUS[r.status] ?? r.status)}${r.type === 'RETURN' ? ` (${inline(say('İade'))})` : ''}`;
        const one = rows[0];
        return {
          text:
            rows.length === 1
              ? say('{receiptNo} numaralı fiş: {part}, {when}{part2}, {total}, {part3}.', { receiptNo: one.receiptNo, part: branch.get(one.branchId)?.name ?? '', when: when(one), part2: one.tableName ? say(', masa {tableName}', { tableName: one.tableName }) : '', total: money(one.total, currencyCode(one.currency)), part3: inline(status(one)) })
              : say('"{q}" ile eşleşen {count} fiş bulundu.', { q, count: rows.length }),
          table: rows.length > 1 ? { columns: [say('Fiş'), say('Şube'), say('Tarih'), say('Tutar'), say('Durum')], rows: rows.map((r) => [r.receiptNo ?? '-', branch.get(r.branchId)?.name ?? '', when(r), money(r.total, currencyCode(r.currency)), status(r)]) } : undefined,
          sources,
          data: { query: q, sales: rows.map((r) => ({ saleId: r.id, receiptNo: r.receiptNo, branch: branch.get(r.branchId)?.name ?? null, soldAt: r.soldAt, total: r.total, currency: currencyCode(r.currency), status: r.status, type: r.type, unit: 'kuruş' })) },
          records: rows.map((r) => ({ kind: 'sale' as const, id: r.id, label: r.receiptNo ?? say('Fiş'), branchId: r.branchId })),
        };
      }),

    find_invoice: async (access, _now, input) => {
      const q = cleanQuery(input.q);
      const sources = [{ label: say('Faturalar'), path: '/panel/finans/faturalar' }];
      if (!q) return { text: say('Hangi faturayı arıyorsunuz? Belge numarasını yazın (ör. "ABC2026000000123 numaralı fatura").'), sources, data: { query: '', invoices: [] } };
      // Fatura listesiyle aynı kapsam: soranın görebildiği şubelerin silinmemiş belgeleri.
      const l = await this.invoices.list(access, { q });
      const exact = l.items.filter((i) => i.documentNo?.toLocaleLowerCase('tr-TR') === q.toLocaleLowerCase('tr-TR'));
      const found = exact.length ? exact : l.items;
      const rows = found.slice(0, FIND_LIMIT);
      if (!rows.length) return { text: say('"{q}" ile eşleşen fatura görebildiğiniz şubelerde bulunamadı.', { q }), sources, data: { query: q, invoices: [] } };
      const one = rows[0];
      const { code, tl } = await this.moneyOf(access, rows.map((i) => i.businessId));
      const openText = (i: (typeof rows)[number]) => (i.open === null ? '' : i.open > 0 ? say(', açık {open}', { open: tl(i.businessId, i.open) }) : say(', kapandı'));
      return {
        text:
          rows.length === 1
            ? say('{part} numaralı {kindLabel}: {part2}, {documentDate}, {grandTotal}{openText} ({statusLabel}, {branchName}).', { part: one.documentNo ?? say('Numarasız'), kindLabel: inline(one.kindLabel), part2: one.partyName ?? '-', documentDate: dmy(one.documentDate), grandTotal: tl(one.businessId, one.grandTotal), openText: openText(one), statusLabel: inline(one.statusLabel), branchName: one.branchName })
            : say('"{q}" ile eşleşen {count} belge bulundu.', { q, count: rows.length }),
        table: rows.length > 1 ? { columns: [say('Belge'), say('Tür'), say('Cari'), say('Tarih'), say('Tutar'), say('Durum')], rows: rows.map((i) => [i.documentNo ?? '-', i.kindLabel, i.partyName ?? '-', dmy(i.documentDate), tl(i.businessId, i.grandTotal), i.statusLabel]) } : undefined,
        rowCount: found.length,
        sources,
        data: {
          query: q,
          invoices: rows.map((i) => ({ invoiceId: i.id, documentNo: i.documentNo, kind: i.kind, party: i.partyName, documentDate: i.documentDate, dueDate: i.dueDate, total: i.grandTotal, open: i.open, currency: code(i.businessId), status: i.status, branch: i.branchName, unit: 'kuruş' })),
        },
        records: rows.map((i) => ({ kind: 'invoice' as const, id: i.id, label: i.documentNo ?? i.partyName ?? say('Belge'), branchId: i.branchId })),
      };
    },

    find_party: async (access, _now, input) => {
      const q = cleanQuery(input.q);
      const sources = [{ label: say('Cariler'), path: '/panel/finans/cariler' }];
      if (!q) return { text: say('Hangi cariyi arıyorsunuz? Adını, vergi numarasını ya da telefonunu yazın.'), sources, data: { query: '', parties: [] } };
      // Cari listesiyle aynı kapsam: soranın görebildiği işletmeler; bakiye yalnız gördüğü şubelerden.
      const l = await this.parties.list(access, { q });
      const rows = l.items.slice(0, FIND_LIMIT);
      if (!rows.length) return { text: say('"{q}" ile eşleşen cari kart bulunamadı.', { q }), sources, data: { query: q, parties: [] } };
      const one = rows[0];
      const { code, tl } = await this.moneyOf(access, rows.map((p) => p.businessId));
      const balance = (p: (typeof rows)[number]) => say('borç {payable}, alacak {receivable}', { payable: tl(p.businessId, p.payable), receivable: tl(p.businessId, p.receivable) });
      return {
        text:
          rows.length === 1
            ? `${one.name} (${one.businessName}): ${balance(one)}${one.overduePayable || one.overdueReceivable ? say('; vadesi geçen borç {overduePayable}, alacak {overdueReceivable}', { overduePayable: tl(one.businessId, one.overduePayable), overdueReceivable: tl(one.businessId, one.overdueReceivable) }) : ''}.${l.partialScope ? ' ' + say('Bakiye yalnız görebildiğiniz şubelerin belgelerinden hesaplandı.') : ''}`
            : say('"{q}" ile eşleşen {count} cari kart bulundu.', { q, count: rows.length }),
        table: rows.length > 1 ? { columns: [say('Cari'), say('İşletme'), say('Borç'), say('Alacak')], rows: rows.map((p) => [p.name, p.businessName, tl(p.businessId, p.payable), tl(p.businessId, p.receivable)]) } : undefined,
        rowCount: l.items.length,
        sources,
        data: {
          query: q,
          partialScope: l.partialScope,
          parties: rows.map((p) => ({ partyId: p.id, name: p.name, business: p.businessName, payable: p.payable, receivable: p.receivable, overduePayable: p.overduePayable, overdueReceivable: p.overdueReceivable, currency: code(p.businessId), unit: 'kuruş' })),
        },
        records: rows.map((p) => ({ kind: 'party' as const, id: p.id, label: p.name })),
      };
    },

    // Dönemi sorudan okuyan rapor araçları (report-answers.ts). Ciro soruları tek hesaptan geçer;
    // ciro araçları yalnız dönem yazılmadığında gösterdikleri dönemle ayrılır.
    ...Object.fromEntries([...Object.keys(FIXED_REVENUE), ...Object.keys(REPORT_PERMISSION)].map((key) => [key, ((access, now, input) => this.reports.answer(key, access, now, { ...input, answered: input.answered as AnsweredScope | undefined })) as Runner])),
  };
}

/** Kişi kayıtları (aynı kişi bir kez; ilk görüldüğü şubeyle). */
function personRecords(rows: { membershipId: string; personName: string; branchId: string }[]) {
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    if (seen.has(r.membershipId)) return [];
    seen.add(r.membershipId);
    return [{ kind: 'person' as const, id: r.membershipId, label: r.personName, branchId: r.branchId }];
  });
}

/** Yerel günün başlangıcı (şubenin saat dilimine göre). */
const zoned = (day: string, tz: string) => zonedInstant(day, 0, tz);
