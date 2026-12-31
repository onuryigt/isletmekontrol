/**
 * Dönem okuyan rapor soruları: kategori, yoğun saat, personel satışı, iptal ve
 * zayi, şube değişimi, gelir-gider, tahmini kâr ve molalar.
 *
 * Rakamlar paneldeki raporların servislerinden gelir; burada ayrı formül
 * yoktur. Aynı dönem ve şubelerle açılan rapor aynı rakamı gösterir. Erişim
 * nesnesi asistan sınırıyla daraltılmış gelir (`AiToolsService.run`).
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { addDays, zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { FinanceReportsService } from '../finance/finance-reports.service';
import { profitOf } from '../finance/finance';
import { dbDate } from '../finance/finance-common';
import type { DepthQueryDto } from '../sales/dto';
import { RevenueWhyService } from '../sales/revenue-why.service';
import { ReportResult, SalesDepthService } from '../sales/sales-depth.service';
import { FEE_KEY } from '../pos/delivery-fee';
import { NO_STAFF, SalesReportsService } from '../sales/sales-reports.service';
import { BreaksService } from '../workforce/breaks.service';
import { dayIn } from '../workforce/dates';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { PurchasingInsightsService } from '../purchasing/purchasing-insights.service';
import { StockLevelsService } from '../stock/stock-levels.service';
import { LaborReportService } from '../payroll/labor-report.service';
import { WorkingHoursService } from '../workforce/working-hours.service';
import { change, nf, num, pctText, signedPct } from './answer-format';
import { money, periodView, revenueAnswer, revenueRows, windows } from './business-day';
import { normalizeTr, reportText } from './catalog';
import { UNITS_CHANGED, unitsOf } from './coverage';
import { hoursText, say } from './say';
import { PRESET_ANSWERS, PRESET_PERMISSION, type PresetKit, type ReportPermission, tillOut } from './preset-answers';
import { DayRange, Period, PeriodSpec, parsePeriod, monthText, periodLabel, rangeText, resolvePeriod, spanDays } from './period';
import { asksFutureRevenue, asksRevenue, EXCLUDING, FIXED_REVENUE, isRevenue, isRevenueLike, NamedUnit, personAsked, reportPeriodOf, takeNames, unitName, unknownWords } from './report-questions';
import type { AnsweredScope, ToolInput, ToolResult, ToolSource } from './tools';

/** Takvim gününe bakan raporlar; ötekiler iş gününe bakar. */
const CALENDAR_DAY = new Set(['staff_breaks', 'staff_hours', 'labor_cost', 'stock_value', 'purchase_savings', 'customer_transactions', 'app_usage', 'app_payments', 'app_products', 'staff_purchases']);
/** Aracın dayandığı izin; panel raporuyla aynı. */
export const REPORT_PERMISSION: Record<string, ReportPermission> = {
  sales_by_category: 'SALES_VIEW',
  busiest_hours: 'SALES_VIEW',
  cancellations: 'SALES_VIEW',
  branch_change: 'SALES_VIEW',
  revenue_period: 'SALES_VIEW',
  revenue_why: 'SALES_VIEW',
  staff_sales: 'SALES_VIEW',
  staff_breaks: 'ATTENDANCE_VIEW',
  income_expense: 'FINANCE_VIEW',
  net_profit: 'FINANCE_VIEW',
  ...PRESET_PERMISSION,
};

export type Answer = Omit<ToolResult, 'tool'> & { /** Tablo kesilmeden önceki satır sayısı. */ rowCount?: number };
export type Cell = string | number;
export interface Branch {
  id: string;
  name: string;
  businessId: string;
  business: string;
  currency: string;
  tz: string;
  active: boolean;
}
/** Tek para birimli rapor kapsamı: bütün şubeler, tek şube ya da tek işletme. */
export interface Scope {
  q: { branchId?: string; businessId?: string };
  /** Birden çok para birimi varken işletme adı; yoksa boş. */
  name: string;
  currency: string;
}
export interface Ctx {
  access: Access;
  period: Period;
  /** Yanıtın kapsadığı şubeler: görülebilenler ya da adı yazılan işletmeninkiler. */
  branches: Branch[];
  branch?: Branch;
  /** Adı yazılan işletme. */
  business?: { id: string; name: string };
  /** "Tüm şubeler · Bu ay (1 Aralık 2026 – 21 Aralık 2026)". */
  when: string;
  /** Hesapta bu yanıta girmeyen şube var; panel sayfası daha çok şube gösterebilir. */
  partial: boolean;
  /** Dış bağlantının izinli grupları; boşsa hepsi. */
  categories: string[];
  now: Date;
  /** Sorudaki kişi adının sözcükleri; yalnız kişi adı kabul eden raporlarda. */
  person: string[];
  /** Geçmiş yanıt, verildiği anla yeniden kuruluyor. */
  replay: boolean;
}
/** Bir kapsamın yanıtı; para birimi başına bir tane üretilir. */
export interface Part {
  text: string;
  rows: Cell[][];
  data: Record<string, unknown>;
}

const ROWS = 15;
/** Farklı para birimlerinde işletmeler ayrı ayrı yazılır; bir yanıtta en çok bu kadarı. */
const BUSINESSES = 10;
const TABLE_ROWS = 100;
/** Silinen ürün raporunun kabul ettiği en uzun dönem. */
const REMOVED_DAYS = 90;
const BREAK_DAYS = 62;
const BREAK_ROWS = 2000;
const NO_SHARE = 'İadeler düşülünce satış tutarı sıfır ya da altında kaldığı için pay hesaplanmadı.';
const deny = (text: string): Answer => ({ text, sources: [], denied: true });

@Injectable()
export class AiReportAnswers {
  constructor(
    private readonly db: PrismaService,
    private readonly depth: SalesDepthService,
    private readonly sales: SalesReportsService,
    private readonly finance: FinanceReportsService,
    private readonly breaks: BreaksService,
    private readonly hours: WorkingHoursService,
    private readonly loyalty: LoyaltyService,
    private readonly whys: RevenueWhyService,
    private readonly labor: LaborReportService,
    private readonly stock: StockLevelsService,
    private readonly purchasing: PurchasingInsightsService,
  ) {}

  async answer(key: string, access: Access, now: Date, input: Omit<ToolInput, 'answered'> & { answered?: AnsweredScope }): Promise<Answer> {
    const perm = REPORT_PERMISSION[key] ?? 'SALES_VIEW';
    const { branches: visible, days, counts } = await this.db.run(access, (tx) => this.branches(tx, access, perm, now));
    if (!visible.length) return deny(say('Bu bilgiyi görebildiğiniz şube yok.'));
    const picked = input.answered ? unitAgain(input.answered, visible) : this.read(key, input, visible);
    if (typeof picked === 'string') return deny(picked);
    const { branch, spec } = picked;
    // Görülen her yer zaten bu işletmedeyse süzgeç gerekmez.
    const business = visible.some((b) => b.businessId !== picked.business?.id) ? picked.business : undefined;
    const branches = branch ? [branch] : business ? visible.filter((b) => b.businessId === business.id) : visible;
    // Satışı olmayan arşiv ciro tablosundan düşer: ciroda arşivlenen şube de kapsamı değiştirir.
    const units = unitsOf(branches.map((b) => (isRevenueLike(key) && !b.active ? `${b.id}:arşiv` : b.id)));
    if (input.answered && input.answered.units !== units) return deny(say(UNITS_CHANGED));
    // Mola ve giriş-çıkış ekranı takvim gününe, satış ve finans raporları iş gününe bakar.
    // Arşivdeki şube günü belirlemez; kapsamda yalnız arşiv varsa belirler.
    const live = branches.some((b) => b.active) ? branches.filter((b) => b.active) : branches;
    const workdays = CALENDAR_DAY.has(key) ? [dayIn(now, zoneOf(branches))] : [...new Set(live.map((b) => days.get(b.id)!))].sort();
    const workday = workdays.at(-1)!;
    // Takipte tarihler aynen kalır; yalnız dönemin sürüp sürmediği bugüne göredir.
    // Gece yarısından sonra yılsız yazılan bugünün tarihi: iş günü henüz dünse geçen yılın aynı günü sanılmaz.
    const calendar = dayIn(now, zoneOf(branches));
    const ahead = spec?.kind === 'date' && !spec.year && calendar > workday && spec.month === Number(calendar.slice(5, 7)) && spec.day === Number(calendar.slice(8));
    const resolved = input.answered ? { ...input.answered.period, running: input.answered.period.to === workday } : ahead ? null : resolvePeriod(spec!, workday);
    // Bugünün tarihi yazıldıysa "bugün" yazılmış gibidir: bitmemiş günü kıyaslayan rapor onu okumaz.
    if (spec?.kind === 'date' && resolved?.running && !reportPeriodOf(FIXED_REVENUE[key] ? 'revenue_period' : key, 'bugun')) return deny(say(UNREAD_PERIOD));
    const period = resolved && isRevenueLike(key) && !input.answered ? weekly(resolved) : resolved;
    if (!period) return deny(say('Bu dönem henüz başlamadı; gösterilecek kayıt yok.'));
    // Adı yazılan işletmenin ya da hesabın görülmeyen (veya asistanın kapalı olduğu) şubesi varsa söylenir.
    const partial = branches.length < (business ? counts.get(business.id)! : [...counts.values()].reduce((a, n) => a + n, 0));
    const where = branch
      ? labelOf(branch, visible)
      : business
        ? `${business.name}${partial ? ' ' + say('(görebildiğiniz şubeler)') : ''}`
        : visible.length === 1 ? visible[0].name : partial ? say('Görebildiğiniz şubeler') : say('Tüm şubeler');
    const ctx: Ctx = { access, partial, period, branches, branch, business, when: `${where} · ${periodLabel(period)} (${rangeText(period)})`, categories: input.categories ?? [], now, person: picked.person ?? [], replay: !!input.answered };
    const out = await this.answerOf(key, ctx);
    if (out.denied) return out;
    const answered: AnsweredScope = { period, ...(branch ? { branchId: branch.id } : {}), ...(business ? { businessId: business.id } : {}), units };
    // Gece yarısı ile kesim saati arasında şubelerin iş günü farklı olabilir; bitmemiş günün satışı döneme girmez.
    const behind = workdays[0] < period.from || (!period.running && workdays[0] <= period.to);
    if (!behind) return { ...out, answered };
    if (isRevenue(key) && period.label === TODAY) return { ...out, answered, text: say('{text} Bazı şubelerde iş günü hâlâ {part}; her şubenin rakamı tablodaki kendi iş gününedir.', { text: out.text, part: rangeText({ from: workdays[0], to: workdays[0] }) }) };
    return { ...out, answered, text: say('{text} Bazı şubelerde iş günü hâlâ {part}; dönem, yeni güne geçen şubelere göre seçildi. Günü bitmeyen şubeyi adını yazarak sorun.', { text: out.text, part: rangeText({ from: workdays[0], to: workdays[0] }) }) };
  }

  /** Sorudaki dönem, şube ve işletme; okunamıyorsa kişiye söylenecek neden. */
  private read(key: string, input: ToolInput, visible: Branch[]): Picked | string {
    const asked = input.period ?? input.text ?? '';
    const { rest, found } = takeNames(reportText(asked), visible.flatMap((b) => [keyOf(b.name), keyOf(b.business)]));
    if (EXCLUDING.test(rest)) return say('Bir şubeyi, dönemi ya da kalemi dışarıda bırakarak hesaplayamıyorum. Tek bir şubenin adını yazabilir ya da bütün şubeler için sorabilirsiniz.');
    // Eski ciro araçları: metin ciro sormuyorsa (eski istemcinin başlığı gibi) aracın kendi dönemi kalır.
    const fixed = FIXED_REVENUE[key];
    if (fixed && !asksRevenue(rest)) return { ...unitOrAll(unitOf(found, visible)), spec: fixed };
    const rule = fixed ? 'revenue_period' : key;
    if (isRevenue(rule) && asksFutureRevenue(rest)) return say('Gereken, kalan ya da ileride olacak ciroyu hesaplayamıyorum; bugüne kadarki ciroyu da onun yerine vermeyeyim. Gerçekleşen ciro için "bu ay ciro" gibi yazabilirsiniz.');
    const read = reportPeriodOf(rule, rest);
    const spec = read && fixed && !parsePeriod(rest)?.spec ? fixed : read;
    if (!spec || (input.period !== undefined && !parsePeriod(rest)?.spec)) {
      return say(UNREAD_PERIOD);
    }
    const unit = unitOf(found, visible);
    if (typeof unit === 'string') return unit;
    const person = personAsked(rule, rest);
    if (person.length) return { ...unit, spec, person };
    const unknown = unknownWords(rule, rest);
    if (unknown.length) return notFound(asked, unknown);
    return { ...unit, spec };
  }

  private answerOf(key: string, ctx: Ctx): Promise<Answer> {
    const preset = PRESET_ANSWERS[key];
    if (preset) return preset(this.kit(ctx), ctx);
    switch (key) {
      case 'sales_by_category':
        return this.byCategory(ctx);
      case 'busiest_hours':
        return this.busiestHours(ctx);
      case 'cancellations':
        return this.cancellations(ctx);
      case 'branch_change':
        return this.branchChange(ctx);
      case 'staff_sales':
        return this.staffSales(ctx);
      case 'revenue_period':
      case 'revenue_today':
      case 'revenue_yesterday':
      case 'revenue_week':
        return this.revenue(key, ctx);
      case 'staff_breaks':
        return this.staffBreaks(ctx);
      case 'income_expense':
        return this.incomeExpense(ctx);
      default:
        return this.netProfit(ctx);
    }
  }

  /** Hazır soru yanıtlarının kullandığı ortak parçalar (preset-answers.ts). */
  private kit(ctx: Ctx): PresetKit {
    return {
      collect: (columns, sources, opts, run) => this.collect(ctx, columns, sources, opts, run),
      report: (slug, q, range) => this.report(ctx, slug, q, range),
      link: (label, slug, params, range) => this.link(ctx, label, slug, params, range),
      read: (fn) => this.db.run(ctx.access, fn),
      why: (s) => this.whys.why(ctx.access, { from: ctx.period.from, to: ctx.period.to, ...s.q, sameTime: '1' }, ctx.now, ctx.period.previous),
      // Personel ayrı bir bağlantı grubudur; izinsiz grubun tutarı farka da girmez.
      profitWhy: (s, spread) => this.finance.profitWhy(ctx.access, { from: ctx.period.from, to: ctx.period.to, ...s.q, spread }, !ctx.categories.length || ctx.categories.includes('STAFF')),
      branchProfit: (s, spread) => this.finance.profitBranches(ctx.access, { from: ctx.period.from, to: ctx.period.to, ...s.q, spread }, !ctx.categories.length || ctx.categories.includes('STAFF')),
      laborCost: (s, before) => this.labor.compare(ctx.access, s.q, before, ctx.period, ctx.now),
      // Geçmiş yanıt yeniden kurulurken eldeki stok o günkü değildir; o günün sonu hareketlerden bulunur.
      stockValue: (businessIds, branchId) => this.stock.valueChange(ctx.access, { businessIds, branchId }, ctx.period, ctx.replay ? new Date() : ctx.now),
      breakEven: (s) => this.finance.breakEven(ctx.access, s.q, !ctx.categories.length || ctx.categories.includes('STAFF'), ctx.replay ? ctx.period.to : undefined),
      purchaseSavings: (s) => this.purchasing.savings(ctx.access, { from: ctx.period.from, to: ctx.period.to, ...s.q }),
      financeLink: (tab) => this.financeSource(ctx, tab),
      loyalty: (q) => this.loyalty.transactions(ctx.access, q),
      hours: ({ branchIds, ...range }) => this.hours.report(ctx.access, range, { branchIds }),
    };
  }

  /** İznin kapsadığı şubeler (raporlar gibi arşivdekiler dahil), her birinin iş günü ve işletmelerin şube sayısı. */
  private async branches(tx: Tx, access: Access, perm: string, now: Date) {
    const where = access.branchWhere(perm);
    const rows = where
      ? await tx.branch.findMany({ where, include: { business: { select: { name: true, currency: true, timezone: true, archivedAt: true } } }, orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }] })
      : [];
    const branches: Branch[] = rows.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, business: b.business.name, currency: b.business.currency, tz: b.timezone ?? b.business.timezone, active: !b.archivedAt && !b.business.archivedAt }));
    const found = branches.length ? await tx.$queryRaw<{ id: string; day: string }[]>(Prisma.sql`${windows(branches.map((b) => b.id), now)} SELECT id::text AS id, workday::text AS day FROM days`) : [];
    const counts = await tx.branch.groupBy({ by: ['businessId'], _count: { _all: true } });
    return { branches, days: new Map(found.map((d) => [d.id, d.day])), counts: new Map(counts.map((c) => [c.businessId, c._count._all])) };
  }

  /**
   * Para birimleri toplanmaz: tek birim varsa tek rapor, yoksa işletme başına
   * rapor. Bir işletmenin satışlarında iki birim varsa o işletme atlanır ve
   * söylenir. `idle`: satışı olmayan işletmeler de sayılır. Raporlar arşivi de
   * okur; arşivdeki işletme dönemde gider ya da zayi kaydı varsa sayılır.
   */
  private async scopes(ctx: Ctx, range: DayRange, idle?: Idle): Promise<{ scopes: Scope[]; note: string }> {
    const { branches } = ctx;
    const ids = branches.map((b) => b.id);
    const [used, recorded] = await this.db.run(ctx.access, async (tx) => [
      await tx.$queryRaw<{ id: string; currency: string }[]>(Prisma.sql`
        SELECT DISTINCT business_id::text AS id, currency FROM sales
        WHERE branch_id = ANY(${ids}::uuid[]) AND business_date BETWEEN ${range.from}::date AND ${range.to}::date`),
      idle ? new Set((await tx.$queryRaw<{ id: string }[]>(recordedIn(idle, ids, range))).map((r) => r.id)) : new Set<string>(),
    ] as const);
    const byBusiness = new Map<string, { name: string; currencies: Set<string>; records: boolean }>();
    for (const b of branches) {
      const own = used.filter((u) => u.id === b.businessId).map((u) => u.currency);
      const records = own.length > 0 || recorded.has(b.id) || !!byBusiness.get(b.businessId)?.records;
      if (records || (idle && b.active)) byBusiness.set(b.businessId, { name: b.business, currencies: new Set(idle ? [...own, b.currency] : own), records });
    }
    const all = [...new Set([...byBusiness.values()].flatMap((b) => [...b.currencies]))];
    if (all.length <= 1) return { scopes: [{ q: unitQuery(ctx), name: '', currency: all[0] ?? branches[0].currency }], note: '' };
    const mixed = [...byBusiness.values()].filter((b) => b.currencies.size > 1).map((b) => b.name);
    // Kaydı olan işletmeler önce yazılır; sığmayanlar söylenir.
    const single = [...byBusiness].filter(([, b]) => b.currencies.size === 1).sort(([, a], [, b]) => Number(b.records) - Number(a.records));
    const left = single.length - BUSINESSES;
    return {
      scopes: single.slice(0, BUSINESSES).map(([businessId, b]) => ({ q: { businessId }, name: b.name, currency: [...b.currencies][0] })),
      note: ' ' + say('Farklı para birimleri toplanmadı.{part}', { part: left > 0 ? ' ' + say('{left} işletme daha var; rakamı için işletmenin ya da şubenin adını yazın.', { left: nf(left) }) : '' }) +
        (mixed.length ? ' ' + say('{mixed}{part} birden fazla para birimi olduğu için rakam verilmedi.', { mixed: mixed.slice(0, BUSINESSES).join(', '), part: mixed.length > BUSINESSES ? ' ' + say('ve {part} işletmede', { part: nf(mixed.length - BUSINESSES) }) : ' ' + say('işletmesinde') }) : ''),
    };
  }

  /** Raporu her kapsam için çalıştırır, metin ve tabloları birleştirir. */
  private async collect(ctx: Ctx, columns: string[], sources: ToolSource[], opts: CollectOpts, run: (s: Scope, fmt: (minor: number) => string) => Promise<Part>): Promise<Answer> {
    const { scopes, note } = await this.scopes(ctx, opts.range ?? ctx.period, opts.idle);
    const parts: { scope: Scope; part: Part }[] = [];
    for (const scope of scopes) parts.push({ scope, part: await run(scope, (minor) => money(minor, scope.currency)) });
    const many = !!note;
    const limit = opts.rows ?? ROWS;
    const all = parts.flatMap(({ scope, part }) => part.rows.slice(0, limit).map((r) => (many ? [scope.name, ...r] : r)));
    const rows = all.slice(0, TABLE_ROWS);
    const cut = parts.some(({ part }) => part.rows.length > limit) ? ' ' + say('Tabloda {part}ilk {limit} satır gösteriliyor.', { part: many ? say('işletme başına') + ' ' : '', limit }) : '';
    return {
      text: `${ctx.when}: ${parts.map(({ scope, part }) => (scope.name ? `${scope.name}: ` : '') + part.text).join(' ')}${note}${opts.note ? ` ${opts.note}` : ''}${cut}${all.length > rows.length ? ' ' + say('Tablo {TABLE_ROWS} satırda kesildi.', { TABLE_ROWS }) : ''}`.trim(),
      table: rows.length ? { columns: many ? [say('İşletme'), ...columns] : columns, rows } : undefined,
      rowCount: parts.reduce((n, { part }) => n + part.rows.length, 0),
      sources,
      data: { from: ctx.period.from, to: ctx.period.to, unit: 'minor', results: parts.map(({ scope, part }) => ({ ...(scope.name ? { business: scope.name } : {}), currency: scope.currency, ...part.data })) },
    };
  }

  private report(ctx: Ctx, slug: string, q: Partial<DepthQueryDto>, range: DayRange = ctx.period) {
    return this.depth.run(ctx.access, slug, { from: range.from, to: range.to, ...q } as DepthQueryDto);
  }

  /** Aynı süzgeçlerle açılan satış raporu. */
  private link(ctx: Ctx, label: string, slug: string, params: Record<string, string> = {}, range: DayRange = ctx.period): ToolSource {
    const branch = onlyBranch(ctx);
    return { label: label + wider(ctx), path: `/panel/satis-raporlari/${slug}?${new URLSearchParams({ ...params, from: range.from, to: range.to, ...(branch ? { branchId: branch.id } : {}) })}` };
  }

  // ---- Satış ----

  private byCategory(ctx: Ctx) {
    const params = { groupBy: 'category' };
    return this.collect(ctx, [say('Kategori'), say('Adet'), say('Satış tutarı'), say('Pay')], [this.link(ctx, say('Satış sayıları · Kategori'), 'sell-counts', params)], {}, async (s, fmt) => {
      const r = await this.report(ctx, 'sell-counts', { ...params, ...s.q });
      const { receipts, service, excluded, undetailed } = receiptParts(r.sections);
      const revenue = num(r.totals?.revenue);
      const data = { revenue, receiptTotal: receipts, withoutItems: undetailed, categories: r.rows.map((x) => ({ category: String(x.label || say('Kategorisiz')), quantity: num(x.quantity), revenue: num(x.revenue), sharePct: num(x.share) })) };
      if (!r.rows.length) return { text: receipts ? say('Fiş toplamı {receipts}, ama fişlerde ürün bilgisi yok; kategori dağılımı çıkarılamıyor.', { receipts: fmt(receipts) }) : say('kayıtlı ürün satışı yok.'), rows: [], data };
      const top = data.categories[0];
      const shares = revenue > 0;
      const gap = [service ? say('servis ücreti {service}', { service: fmt(service) }) : '', excluded ? say('ciro dışı satırlar {excluded}', { excluded: fmt(excluded) }) : '', undetailed ? say('ürün bilgisi gelmeyen fişler ve fiş indirimleri {undetailed} (kategorilere girmez)', { undetailed: fmt(undetailed) }) : ''].filter(Boolean);
      return {
        text: say('Ürün satış tutarı {revenue}. En yüksek kategori {category}: {revenue2}{part}.{part2}', { revenue: fmt(revenue), category: top.category, revenue2: fmt(top.revenue), part: shares ? ` (${pctText(top.sharePct)})` : '', part2: shares ? '' : ` ${say(NO_SHARE)}` }) +
          (gap.length ? ' ' + say('Fiş toplamı {receipts}; fark: {gap}.', { receipts: fmt(receipts), gap: gap.join(', ') }) : ''),
        rows: data.categories.map((c) => [c.category, c.quantity, fmt(c.revenue), shares ? pctText(c.sharePct) : '—']),
        data,
      };
    });
  }

  /** Fiş sayısıdır; para toplanmadığı için para birimi ayrımı gerekmez. */
  private async busiestHours(ctx: Ctx): Promise<Answer> {
    const params = { bucket: 'hour', dim: 'total', measure: 'receipts' } as const;
    const r = await this.report(ctx, 'matrix', { ...params, ...unitQuery(ctx) });
    const row = r.rows[0] ?? {};
    const total = num(row.total);
    const hours = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'))
      .map((h) => ({ hour: `${h}:00`, receipts: num(row[`b_${h}`]), sharePct: num(row[`share_b_${h}`]) }))
      .filter((h) => h.receipts > 0)
      .sort((a, b) => b.receipts - a.receipts || a.hour.localeCompare(b.hour));
    const sources = [this.link(ctx, say('Zaman kırılımı · Saat'), 'matrix', params)];
    const data = { from: ctx.period.from, to: ctx.period.to, receipts: total, hours };
    if (!hours.length) return { text: say('{when}: kapanan satış fişi yok.', { when: ctx.when }), sources, data };
    const best = hours.filter((h) => h.receipts === hours[0].receipts);
    return {
      text: say('{when}: En yoğun saat {best}, {part}{receipts} fiş ({sharePct}). Toplam {total} fiş. Yoğunluk kapanan satış fişi sayısına göredir.', { when: ctx.when, best: best.map((h) => h.hour).join(' ' + say('ve') + ' '), part: best.length > 1 ? say('her birinde') + ' ' : '', receipts: nf(best[0].receipts), sharePct: pctText(best[0].sharePct), total: nf(total) }),
      table: { columns: [say('Saat'), say('Fiş'), say('Pay')], rows: hours.map((h) => [h.hour, h.receipts, pctText(h.sharePct)]) },
      sources,
      data,
    };
  }

  /** Adlar yalnız tabloda: metin konuşma geçmişiyle modele gidebilir. */
  private staffSales(ctx: Ctx) {
    const params = { groupBy: 'product', measure: 'revenue' } as const;
    return this.collect(ctx, [say('Kişi'), say('Satış tutarı'), say('Pay')], [this.link(ctx, say('Garson satışları'), 'staff-matrix', params)], {}, async (s, fmt) => {
      const r = await this.report(ctx, 'staff-matrix', { ...params, ...s.q });
      const total = num(r.totals?.total);
      const named = r.rows.filter((x) => x.staff !== NO_STAFF);
      const unknown = num(r.rows.find((x) => x.staff === NO_STAFF)?.total);
      const { receipts, undetailed } = receiptParts(r.sections);
      const data = { total, people: named.length, withoutStaff: unknown, withoutItems: undetailed };
      if (!r.rows.length) return { text: receipts ? say('Fiş toplamı {receipts}, ama fişlerde ürün bilgisi yok; kişi dağılımı çıkarılamıyor.', { receipts: fmt(receipts) }) : say('kayıtlı ürün satışı yok.'), rows: [], data };
      const gap = undetailed ? ' ' + say('Ürün bilgisi gelmeyen fişler ve fiş indirimleri ({undetailed}) kişilere yazılmadı.', { undetailed: fmt(undetailed) }) : '';
      if (!named.length) return { text: say('Satışlarda garson bilgisi yok ({unknown}); kişi dağılımı çıkarılamıyor.{gap}', { unknown: fmt(unknown), gap }), rows: [], data };
      return {
        text: say('{count} kişinin ürün satış tutarı {part}; en yüksek {num}. Kişiler tabloda yüksekten düşüğe sıralı.', { count: named.length, part: fmt(total - unknown), num: fmt(num(named[0].total)) }) +
          (unknown ? ' ' + say('{unknown} tutarındaki satışta garson bilgisi yok.', { unknown: fmt(unknown) }) : '') + gap + (total > 0 ? '' : ` ${say(NO_SHARE)}`) + ' ' + say('Aynı adlı kişiler birlikte sayılır.'),
        rows: named.map((x) => [String(x.staff), fmt(num(x.total)), total > 0 ? pctText(Math.round((num(x.total) / total) * 1000) / 10) : '—']),
        data,
      };
    });
  }

  /** İptal edilen fişlerin ürünleri; panelde "İptal fişlerin dökümü" satırlarının ürüne göre toplamı. */
  private async cancelledProducts(ctx: Ctx, q: Scope['q']) {
    const ids = ctx.branches.filter((b) => (!q.branchId || b.id === q.branchId) && (!q.businessId || b.businessId === q.businessId)).map((b) => b.id);
    return this.db.run(ctx.access, (tx) => tx.$queryRaw<{ product: string; quantity: number; total: number }[]>(Prisma.sql`
      SELECT i.name AS product, SUM(i.quantity)::float8 AS quantity, SUM(i.total)::float8 AS total FROM sales s JOIN sale_items i ON i.sale_id = s.id
      WHERE s.branch_id = ANY(${ids}::uuid[]) AND s.business_date BETWEEN ${ctx.period.from}::date AND ${ctx.period.to}::date AND s.status = 'CANCELLED' AND s.type = 'SALE' AND i.product_key IS DISTINCT FROM ${FEE_KEY}
      GROUP BY 1 ORDER BY 2 DESC, 3 DESC, 1 LIMIT ${ROWS}`));
  }

  private cancellations(ctx: Ctx) {
    const { access, period } = ctx;
    const listable = spanDays(period) <= REMOVED_DAYS;
    // Stok ayrı bir yetki, modül ve bağlantı grubudur: yalnız yanıttaki şubelerden stoku da görülebilenler sayılır.
    const allowed = !ctx.categories.length || ctx.categories.includes('OPERATIONS');
    const stocked = allowed ? ctx.branches.filter((b) => access.coversBranch('STOCK_VIEW', b)) : [];
    const stock = stocked.length > 0;
    const partial = stock && stocked.length < ctx.branches.length;
    const sources = [
      ...(listable ? [this.link(ctx, say('Silinen ürünler'), 'removed', { groupBy: 'product' }), this.link(ctx, say('Silinen ürünler · Zayi'), 'removed', { groupBy: 'product', line: 'waste' })] : []),
      this.link(ctx, say('İptal fişlerin dökümü'), 'items', { state: 'cancelled' }),
      ...(stock ? [{ label: say('Stok zayi{part}', { part: stocked.length > 1 ? wider(ctx) : '' }), path: `/panel/stok/zayi?${new URLSearchParams({ bas: period.from, bit: period.to, ...(stocked.length === 1 ? { sube: stocked[0].id } : {}) })}` }] : []),
    ];
    const note = (stock
      ? say('Fişten silinenler satış fiyatıyla, stok zayisi maliyetle hesaplanır; ikisi toplanmaz.{part}', { part: partial ? ' ' + say('Stok zayisi yalnız stokunu görebildiğiniz şubeleri kapsar.') : '' })
      : allowed
        ? say('Stokta girilen zayi, stok yetkisi ya da modülü olmadığı için eklenmedi.')
        : say('Stokta girilen zayi, bu bağlantının izinli grupları dışında olduğu için eklenmedi.')) +
      (listable ? '' : ' ' + say('Silinen ürün raporu en fazla {REMOVED_DAYS} günlük dönem okur; silinenler ve zayisi için daha kısa bir dönem sorun.', { REMOVED_DAYS }));
    return this.collect(ctx, [say('Kalem'), say('Adet'), say('Tutar')], sources, { idle: stock ? 'stock' : undefined, note }, async (s, fmt) => {
      const { totals: t } = await this.sales.summary(access, { from: period.from, to: period.to, ...s.q });
      const rows: Cell[][] = [[say('İptal edilen fişler'), t.cancelledCount, fmt(t.cancelledTotal)], [say('İadeler'), t.returnCount, fmt(t.returns)]];
      const data: Record<string, unknown> = { cancelledCount: t.cancelledCount, cancelledTotal: t.cancelledTotal, returnCount: t.returnCount, returns: t.returns };
      const text = [say('{cancelledCount} fiş iptal edildi ({cancelledTotal}).', { cancelledCount: nf(t.cancelledCount), cancelledTotal: fmt(t.cancelledTotal) })];
      if (!t.receipts && !t.returnCount && !t.cancelledCount) text.splice(0, 1, say('Kapanan ya da iptal edilen fiş kaydı yok.'));
      if (t.cancelledCount) {
        const products = await this.cancelledProducts(ctx, s.q);
        data.cancelledProducts = products;
        if (products.length) text.push(say('İptal edilen fişlerdeki ürünler: {productNames}.', { productNames: productNames(products) }));
      }
      if (listable) {
        const [removed, waste] = [await this.report(ctx, 'removed', { groupBy: 'product', ...s.q }), await this.report(ctx, 'removed', { groupBy: 'product', line: 'waste', ...s.q })];
        const [r, w] = [removed.totals ?? {}, waste.totals ?? {}];
        rows.push([say('Fişten silinen ürünler (zayi dahil)'), num(r.quantity), fmt(num(r.total))], [say('Bunların zayi olanı'), num(w.quantity), fmt(num(w.total))]);
        Object.assign(data, { removedQuantity: num(r.quantity), removedTotal: num(r.total), wasteQuantity: num(w.quantity), wasteTotal: num(w.total) });
        const products = (x: typeof removed) => x.rows.slice(0, ROWS).map((y) => ({ product: String(y.label), quantity: num(y.quantity), total: num(y.total) }));
        Object.assign(data, { removedProducts: products(removed), wasteProducts: products(waste) });
        const top = (x: typeof removed) => (x.rows[0] ? ' ' + say('En yüksek tutar: {label}.{part}', { label: String(x.rows[0].label), part: x.rows.length > 1 ? ' ' + say('Ürünler: {productNames}.', { productNames: productNames(products(x), x.rows.length) }) : '' }) : '');
        text.push(
          num(r.count) ? say('Fişlerden {num} adet ürün silindi ({num2}).{top}', { num: nf(num(r.quantity)), num2: fmt(num(r.total)), top: top(removed) }) : say('Fişten silinen ürün kaydı yok.'),
          num(w.count) ? say('Silinenlerin {num} adedi zayi ({num2}).{top}', { num: nf(num(w.quantity)), num2: fmt(num(w.total)), top: top(waste) }) : say('Fişten zayi olarak silinen ürün kaydı yok.'),
        );
      }
      const own = stocked.filter((b) => !s.q.businessId || b.businessId === s.q.businessId);
      if (own.length) {
        const z = await this.stockWaste(ctx, own.map((b) => b.id));
        rows.push([say('Stokta girilen zayi (maliyet)'), z.count, z.count > z.unpriced ? fmt(z.cost) : '—']);
        Object.assign(data, { stockWasteCount: z.count, stockWasteCost: z.cost, stockWasteUnpriced: z.unpriced });
        text.push(z.count ? say('Stokta {count} zayi kaydı var{part}.{part2}', { count: nf(z.count), part: z.count > z.unpriced ? say(', maliyeti {cost}', { cost: fmt(z.cost) }) : '', part2: z.unpriced ? ' ' + say('{unpriced} kaydın maliyeti bilinmiyor.', { unpriced: nf(z.unpriced) }) : '' }) : partial ? say('Görebildiğiniz stoklarda zayi kaydı yok.') : say('Stokta zayi kaydı yok.'));
      }
      const none = !t.receipts && !t.returnCount && !t.cancelledCount && !data.removedQuantity && !data.stockWasteCount;
      return { text: text.join(' '), rows: none ? [] : rows, data };
    });
  }

  /** Stok zayi listesinin toplamı. Liste servisi eksik nedenleri yazdığı için burada yalnız okunur. */
  private stockWaste(ctx: Ctx, branchIds: string[]) {
    return this.db.run(ctx.access, async (tx) => {
      const where = { branchId: { in: branchIds }, status: 'ACTIVE' as const, wasteDate: { gte: dbDate(ctx.period.from), lte: dbDate(ctx.period.to) } };
      const sum = await tx.stockWaste.aggregate({ where, _sum: { costAmount: true }, _count: { _all: true, costAmount: true } });
      return { count: sum._count._all, cost: sum._sum.costAmount ?? 0, unpriced: sum._count._all - sum._count.costAmount };
    });
  }

  /** Her dönemde şube başına bir satır; aynı tarih ve şubelerle açılan şube raporunun rakamı. */
  private async revenue(key: string, ctx: Ctx): Promise<Answer> {
    const { period } = ctx;
    const { previous, running, label } = period;
    const today = label === TODAY;
    const until = running ? say(', aynı saate kadar') : '';
    const view = today
      ? undefined
      : label === YESTERDAY
        ? periodView(say('Geçen haftanın aynı gününe göre'), say('Geçen haftanın aynı gününde kayıt yok.'), say('Geçen hafta aynı gün'))
        : periodView(say('Önceki döneme ({previous}{until}) göre', { previous: rangeText(previous), until }), say('Önceki dönemde ({previous}{until}) kayıt yok.', { previous: rangeText(previous), until }), say('Önceki dönem'));
    const rows = await this.db.run(ctx.access, (tx) => revenueRows(tx, ctx.branches.map((b) => b.id), ctx.now, { from: period.from, to: period.to, previous, running, today, replay: ctx.replay }));
    const out = revenueAnswer(rows, view);
    const data = out.data as { results: { currency: string; net: number; receipts: number; previousNet: number }[] };
    const dayBefore = (currency: string) => rows.filter((r) => r.currency === currency).reduce((a, r) => a + (r.day_before ?? 0), 0);
    const extra = label === YESTERDAY && data.results.length ? ' ' + say('Önceki gün {results}.', { results: data.results.map((r) => money(dayBefore(r.currency), r.currency)).join(' ' + say('ve') + ' ') }) : '';
    // Tek para birimi varken eski araçların düz alanları da dolar; birden çoksa düz toplam verilmez.
    const [one] = data.results.length === 1 ? data.results : data.results.length ? [] : [{ currency: ctx.branches[0].currency, net: 0, receipts: 0, previousNet: 0 }];
    const gross = rows.reduce((a, r) => a + (r.gross ?? 0), 0);
    const flat = !one
      ? {}
      : key === 'revenue_yesterday' && label === YESTERDAY
        ? { net: one.net, receipts: one.receipts, avgBasket: one.receipts ? Math.round(gross / one.receipts) : 0, previousDayNet: dayBefore(one.currency), lastWeekNet: one.previousNet, currency: one.currency }
        : { net: one.net, receipts: one.receipts, previousNet: one.previousNet, currency: one.currency };
    const legacy = key === 'revenue_yesterday' ? { day: period.from } : key === 'revenue_week' ? { weekStart: period.from } : {};
    return {
      ...out,
      text: `${ctx.when}: ${out.text}${extra}`,
      sources: [this.link(ctx, say('Şube gelir raporu'), 'branches')],
      data: { from: period.from, to: period.to, previousFrom: previous.from, previousTo: previous.to, ...legacy, ...flat, ...data },
    };
  }

  private branchChange(ctx: Ctx) {
    const { previous, running } = ctx.period;
    const sources = [this.link(ctx, say('Şube ciroları'), 'branches'), this.link(ctx, say('Şube ciroları · Önceki dönem'), 'branches', {}, previous)];
    const days = spanDays(ctx.period);
    // Raporun "Önceki dönem" sütunu takvime değil hemen önceki gün sayısına bakar; yüzdesi bu yüzden ayrılabilir.
    const sameAsPanel = previous.to === addDays(ctx.period.from, -1) && spanDays(previous) === days;
    const note = [
      running ? say('Bugün henüz bitmediği için fark gün sonunda değişebilir.') : '',
      sameAsPanel ? '' : say('Şube raporundaki "Önceki dönem" sütunu hemen önceki {days} günü alır; oradaki değişim yüzdesi farklı olabilir.', { days }),
    ].filter(Boolean).join(' ');
    return this.collect(ctx, [say('Şube'), say('Net ciro'), say('Önceki dönem'), say('Değişim')], sources, { range: { from: previous.from, to: ctx.period.to }, note }, async (s, fmt) => {
      const [now, before] = [await this.report(ctx, 'branches', s.q), await this.report(ctx, 'branches', s.q, previous)];
      const idOf = (r: Record<string, unknown>) => (r._link as { params: { branchId: string } }).params.branchId;
      const rows = new Map<string, { branch: string; net: number; previousNet: number; receipts: number; previousReceipts: number }>();
      for (const r of now.rows) rows.set(idOf(r), { branch: `${r.business} · ${r.branch}`, net: num(r.net), previousNet: 0, receipts: num(r.receipts), previousReceipts: 0 });
      for (const r of before.rows) {
        const cur = rows.get(idOf(r)) ?? { branch: `${r.business} · ${r.branch}`, net: 0, previousNet: 0, receipts: 0, previousReceipts: 0 };
        rows.set(idOf(r), { ...cur, previousNet: num(r.net), previousReceipts: num(r.receipts) });
      }
      const list = [...rows.values()].map((r) => ({ ...r, changePct: change(r.net, r.previousNet) }));
      const net = list.reduce((a, r) => a + r.net, 0);
      const previousNet = list.reduce((a, r) => a + r.previousNet, 0);
      const data = { net, previousNet, changePct: change(net, previousNet), previousFrom: previous.from, previousTo: previous.to, branches: list };
      const hasSales = list.some((r) => r.receipts || r.net);
      const compared = list.some((r) => r.previousReceipts || r.previousNet);
      const span = say('önceki dönemde ({previous})', { previous: rangeText(previous) });
      if (!hasSales && !compared) return { text: say('bu dönemde de {span} de kayıtlı satış yok; karşılaştırma yapılamıyor.', { span }), rows: [], data };
      return {
        text: `${hasSales ? say('Net ciro {net}', { net: fmt(net) }) : say('Kayıtlı satış yok')}; ${span} ${compared ? `${fmt(previousNet)}${data.changePct === null ? '' : ` (${signedPct(data.changePct)})`}` : say('kayıtlı satış yok, değişim hesaplanamıyor')}.`,
        rows: list.map((r) => [r.branch, r.receipts || r.net ? fmt(r.net) : say('Satış yok'), r.previousReceipts || r.previousNet ? fmt(r.previousNet) : say('Satış yok'), r.changePct === null ? '—' : signedPct(r.changePct)]),
        data,
      };
    });
  }

  // ---- Finans ----

  /** Finans raporları sayfası dönemi adresten okumaz, bu ayla açılır. */
  private financeSource(ctx: Ctx, tab: string): ToolSource {
    const branch = onlyBranch(ctx);
    const thisMonth = ctx.period.running && ctx.period.from === `${ctx.period.to.slice(0, 7)}-01`;
    return { label: say('Finans raporları · {tab}{wider}', { tab, wider: wider(ctx, thisMonth ? '' : say('dönemi sayfada seçin')) }), path: `/panel/finans/raporlar${branch ? `?sube=${branch.id}` : ''}` };
  }

  private incomeExpense(ctx: Ctx) {
    return this.collect(ctx, [say('Ay'), say('Ciro'), say('Gider'), say('Fark')], [this.financeSource(ctx, say('Gider grafiği'))], { idle: 'finance', note: ctx.period.running ? say('İçinde bulunulan ay henüz bitmedi.') : undefined }, async (s, fmt) => {
      const r = await this.finance.expenseChart(ctx.access, { from: ctx.period.from, to: ctx.period.to, groupBy: 'month', ...s.q });
      const income = r.buckets.some((b) => b.revenue !== null);
      const spent = r.total.amount !== 0;
      const months = r.buckets.map((b) => ({ month: b.label, revenue: b.revenue, expenses: b.total, difference: b.revenue === null ? null : b.revenue - b.total }));
      const data = { revenue: income ? r.total.revenue : null, expenses: r.total.amount, difference: income ? r.total.revenue - r.total.amount : null, months };
      if (!income && !spent) return { text: say('girilmiş ciro ya da gider yok.'), rows: [], data };
      return {
        text: income && spent
          ? say('Ciro {revenue}, gider {amount}, fark {part}. Fark net kâr değildir; personel maliyeti ve ödenmemiş sabit maliyetler içinde yoktur.', { revenue: fmt(r.total.revenue), amount: fmt(r.total.amount), part: fmt(r.total.revenue - r.total.amount) })
          : income
            ? say('Ciro {revenue}. Bu dönemde girilmiş gider yok; ciro kâr gibi okunmamalı.', { revenue: fmt(r.total.revenue) })
            : say('Gider {amount}. Bu dönemde kayıtlı ciro yok; fark hesaplanamıyor.', { amount: fmt(r.total.amount) }),
        rows: months.map((m) => [monthText(m.month), m.revenue === null ? say('Kayıt yok') : fmt(m.revenue), m.expenses ? fmt(m.expenses) : say('Kayıt yok'), m.revenue === null || !m.expenses ? '—' : fmt(m.revenue - m.expenses)]),
        data,
      };
    });
  }

  private netProfit(ctx: Ctx) {
    // Personel ayrı bir bağlantı grubudur; stok zayisinde olduğu gibi izinsiz grubun tutarı yanıta girmez.
    const staffAllowed = !ctx.categories.length || ctx.categories.includes('STAFF');
    return this.collect(ctx, [say('Kalem'), say('Tutar')], [this.financeSource(ctx, say('Tahmini kâr'))], { idle: 'finance', note: say('Bu işletme içi bir tahmindir; vergi, amortisman ve stok hareketi içermez.') }, async (s, fmt) => {
      const r = await this.finance.profit(ctx.access, { from: ctx.period.from, to: ctx.period.to, groupBy: 'month', ...s.q });
      const t = staffAllowed ? r.total : { ...r.total, staffCost: null, profit: profitOf({ ...r.total, staffCost: null }).profit };
      const status = staffAllowed ? r.staffCostStatus : 'NOT_SHARED';
      const spent = t.expenses !== 0 || t.fixedCosts !== 0;
      const staffOk = status === 'OK';
      // Panel gibi: personel maliyeti eksikse oran verilmez.
      const margin = staffOk && !r.staffMissingRates ? t.marginPct : null;
      const data = { ...t, marginPct: margin, staffCostStatus: status, staffWithoutRate: staffAllowed ? r.staffMissingRates : null, pendingFixedCosts: r.pendingFixedCosts };
      if (!r.hasRevenue && !spent && !t.staffCost && !t.otherPayments && !t.otherCollections) return { text: say('girilmiş ciro ya da gider yok; kâr hesaplanamıyor.'), rows: [], data };
      const missing = [
        t.revenue > 0 ? '' : say('{part}; kâr marjı hesaplanamıyor.', { part: r.hasRevenue ? say('Ciro sıfır ya da altında') : say('Kayıtlı ciro yok') }),
        spent ? '' : say('Bu dönemde girilmiş gider ya da sabit maliyet yok; bu yüzden kâr güvenilir değil.'),
        status === 'NOT_SHARED' ? say('Personel maliyeti, bu bağlantının izinli grupları dışında olduğu için hesaba katılmadı; gerçek kâr daha düşük olabilir.') : '',
        status === 'NO_PERMISSION' ? say('Personel maliyetini görme yetkiniz olmadığı için hesaba katılmadı; gerçek kâr daha düşük olabilir.') : '',
        status === 'PARTIAL' ? say('Personel maliyeti eksik: ücretlerini göremediğiniz ya da arşivdeki şubelerin personeli hesapta yok; gerçek kâr daha düşük olabilir.') : '',
        status === 'UNAVAILABLE' ? say('Personel maliyeti hesaplanamadı; hesaba katılmadı.') : '',
        staffOk && r.staffMissingRates ? say('{staffMissingRates} kişinin ücreti girilmediği için personel maliyeti eksik.', { staffMissingRates: nf(r.staffMissingRates) }) : '',
        staffOk && !t.staffCost && !r.staffMissingRates ? say('Personel maliyeti kaydı yok; giriş-çıkış ve ücretler girilmediyse gerçek kâr daha düşüktür.') : '',
        r.pendingFixedCosts ? say('Sabit maliyetlerin {pendingFixedCosts} tutarı henüz ödenmedi.', { pendingFixedCosts: fmt(r.pendingFixedCosts) }) : '',
      ].filter(Boolean);
      return {
        text: [say('Tahmini net kâr {profit}{part}.{part2}', { profit: fmt(t.profit), part: margin === null ? '' : say(', kâr marjı {margin}', { margin: pctText(margin) }), part2: r.hasRevenue ? ' ' + say('Ciro {revenue}.', { revenue: fmt(t.revenue) }) : '' }), ...missing].join(' '),
        rows: [
          [say('Ciro'), r.hasRevenue ? fmt(t.revenue) : say('Kayıt yok')],
          [say('Giderler'), t.expenses ? fmt(t.expenses) : say('Kayıt yok')],
          [say('Sabit maliyetler'), t.fixedCosts ? fmt(t.fixedCosts) : say('Kayıt yok')],
          [say('Personel maliyeti'), t.staffCost === null ? say('Hesaba katılmadı') : t.staffCost ? fmt(t.staffCost) : staffOk ? say('Kayıt yok') : say('Eksik hesaplandı')],
          [say('Diğer ödemeler'), fmt(t.otherPayments)],
          [say('Diğer tahsilatlar'), fmt(t.otherCollections)],
          [say('Tahmini net kâr'), fmt(t.profit)],
          [say('Kâr marjı'), margin === null ? '—' : pctText(margin)],
        ],
        data,
      };
    });
  }

  // ---- Personel ----

  /** Adlar yalnız tabloda: metin konuşma geçmişiyle modele gidebilir. */
  private async staffBreaks(ctx: Ctx): Promise<Answer> {
    const { access, period, branches } = ctx;
    const tz = zoneOf(branches);
    const range = { from: zonedInstant(period.from, 0, tz), to: zonedInstant(addDays(period.to, 1), 0, tz) };
    // Mola ekranının sınırı saatle ölçülür: saatin geri alındığı 62 gün sınırı bir saat aşar.
    if (range.to.getTime() - range.from.getTime() > BREAK_DAYS * 86_400_000) return deny(say('Mola raporu en fazla {BREAK_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.', { BREAK_DAYS }));
    // Şubeler açıkça verilir: asistanın kapalı olduğu şube, hesap kapsamında da dışarıda kalır.
    const r = await this.breaks.list(
      access,
      { from: range.from.toISOString(), to: range.to.toISOString() },
      { branchIds: branches.map((b) => b.id) },
    );
    const sources = [{ label: say('Giriş-çıkış · Molalar'), path: '/panel/giris-cikis' }];
    const people = [...r.people].sort((a, b) => b.minutes - a.minutes || a.personName.localeCompare(b.personName, 'tr'));
    const sum = (f: (p: (typeof people)[number]) => number) => people.reduce((a, p) => a + f(p), 0);
    const [count, minutes, unpaid, long, open] = [sum((p) => p.count), sum((p) => p.minutes), sum((p) => p.unpaidMinutes), sum((p) => p.longCount), people.filter((p) => p.onBreak).length];
    const data = { from: period.from, to: period.to, people: people.length, count, minutes, unpaidMinutes: unpaid, longCount: long, onBreak: open };
    if (!count) return { text: say('{when}: mola kaydı yok. Molasını sisteme girmeyenler burada görünmez.', { when: ctx.when }), sources, data };
    return {
      text: say('{when}: {count} kişi {count2} mola yaptı, toplam {minutes} (ücretsiz {unpaid}). Mola başına ortalama {average}.', { when: ctx.when, count: people.length, count2: nf(count), minutes: hoursText(minutes), unpaid: hoursText(unpaid), average: hoursText(Math.round(minutes / count)) }) +
        (long ? ' ' + say('{late} mola süresini aştı.', { late: nf(long) }) : '') + (open ? ' ' + say('{open} kişinin molası açık; süresi işlemeye devam ediyor.', { open }) : '') +
        (r.rows.length >= BREAK_ROWS ? ' ' + say('Yalnız son {BREAK_ROWS} mola sayıldı; daha kısa bir dönem sorun.', { BREAK_ROWS: nf(BREAK_ROWS) }) : '') + (people.length > ROWS ? ' ' + say('Tabloda ilk {ROWS} kişi gösteriliyor.', { ROWS }) : ''),
      table: { columns: [say('Kişi'), say('Mola'), say('Toplam süre'), say('Ortalama'), say('Süresi aşan')], rows: people.slice(0, ROWS).map((p) => [p.personName, p.count, hoursText(p.minutes), hoursText(Math.round(p.minutes / p.count)), p.longCount]) },
      rowCount: people.length,
      sources,
      data,
    };
  }
}

const TODAY = 'Bugün';
const YESTERDAY = 'Dün';
/** Tek gün, bir önceki günle değil geçen haftanın aynı günüyle karşılaştırılır. */
const weekly = (p: Period): Period => (p.label === TODAY || p.label === YESTERDAY ? { ...p, previous: { from: addDays(p.from, -7), to: addDays(p.to, -7) } } : p);
const UNREAD_PERIOD = 'Bu dönemi okuyamadım, başka bir dönemin rakamını da vermeyeyim. Örneğin "geçen ay", "son 7 gün" ya da "Mart 2026" yazabilirsiniz.';
const unitOrAll = (unit: Unit | string): Unit => (typeof unit === 'string' ? {} : unit);

/** Satışı olmayan işletmelerin de sayıldığı raporlar ve baktıkları kayıtlar. */
type Idle = 'finance' | 'stock' | 'till' | 'purchase';
export interface CollectOpts {
  idle?: Idle;
  /** Para birimlerinin arandığı günler; varsayılanı yanıtın dönemi. */
  range?: DayRange;
  note?: string;
  /** Kapsam başına en çok satır. */
  rows?: number;
}

/** Dönemde kaydı olan şubeler. Yalnız kapsamı belirler; tutarlar raporlardan gelir. */
function recordedIn(idle: Idle, ids: string[], range: DayRange) {
  if (idle === 'till') return Prisma.sql`SELECT DISTINCT branch AS id FROM (${tillOut(ids, range.from, range.to)}) t`;
  const from = (table: string, day: string, live = 'TRUE') =>
    Prisma.sql`SELECT branch_id::text AS id FROM ${Prisma.raw(table)} WHERE branch_id = ANY(${ids}::uuid[]) AND ${Prisma.raw(day)} BETWEEN ${range.from}::date AND ${range.to}::date AND ${Prisma.raw(live)}`;
  const parts = idle === 'stock'
    ? [from('stock_wastes', 'waste_date', "status = 'ACTIVE'")]
    : idle === 'purchase'
    ? [from('stock_entries', 'entry_date', "status = 'ACTIVE'"), from('purchase_orders', 'order_date', "status NOT IN ('DRAFT', 'CANCELLED')")]
    : [
        from('expenses', 'business_date', 'deleted_at IS NULL'),
        from('manual_revenues', 'business_date'),
        from('recurring_cost_occurrences', 'due_date', "status <> 'SKIPPED'"),
        from('other_payments', 'business_date', "deleted_at IS NULL AND status = 'APPROVED'"),
      ];
  return Prisma.join(parts, ' UNION ');
}

/** "Tost (2), Çay (1)"; metinde en çok beş ürün, kalanı sayıyla söylenir. */
const productNames = (list: { product: string; quantity: number }[], count = list.length) =>
  list.slice(0, NAMED_PRODUCTS).map((p) => `${p.product} (${nf(p.quantity)})`).join(', ') + (count > NAMED_PRODUCTS ? ' ' + say('ve {part}', { part: count >= ROWS ? say('başka ürünler') : say('{part} ürün daha', { part: nf(count - NAMED_PRODUCTS) }) }) : '');
const NAMED_PRODUCTS = 5;

/** Fişle karşılaştırma bölümü: ürün satırlarına yansımayan tutarlar (panel raporunun kendi satırları). */
function receiptParts(sections: ReportResult['sections']) {
  const rows = sections?.[0]?.rows ?? [];
  const of = (name: string) => num(rows.find((r) => r.name === name)?.value);
  return { receipts: of(say('Dönemin fiş toplamı')), service: of(say('Servis')), excluded: of(say('Ciro dışı')), undetailed: of(say('Fiş ile kalemler arasındaki fark')) };
}

/** Raporun şube ya da işletme süzgeci. */
const unitQuery = (ctx: Ctx): Scope['q'] => (ctx.branch ? { branchId: ctx.branch.id } : ctx.business ? { businessId: ctx.business.id } : {});
/** Yanıt tek şubeye dayanıyorsa o şube; panel bağlantısı onunla süzülür. */
const onlyBranch = (ctx: Ctx) => ctx.branch ?? (ctx.branches.length === 1 ? ctx.branches[0] : undefined);
/** Bağlantının açtığı sayfa yanıttan geniş ya da başka dönemdeyse etikete yazılır. */
function wider(ctx: Ctx, ...notes: string[]): string {
  const all = [onlyBranch(ctx) ? '' : ctx.business ? say('bütün işletmeler') : ctx.partial ? say('panelde görebildiğiniz bütün şubeler') : '', ...notes].filter(Boolean);
  return all.length ? ` (${all.join('; ')})` : '';
}
const zoneOf = (branches: Branch[]) => (branches.find((b) => b.active) ?? branches[0]).tz;
const keyOf = (name: string) => unitName(normalizeTr(name));
/** Aynı adlı şube varsa işletmesiyle birlikte. */
const labelOf = (b: Branch, all: Branch[]) => (all.some((o) => o.id !== b.id && keyOf(o.name) === keyOf(b.name)) ? `${b.business} ${b.name}` : b.name);

/** Tanınmayan sözcükler yazıldığı gibi gösterilir. Gizli şube ile hiç olmayan şube aynı yanıtı alır. */
function notFound(asked: string, unknown: string[]): string {
  const words = asked.split(/[^\p{L}\p{N}\p{M}]+/u).filter((w) => unknown.includes(normalizeTr(w)));
  return say('"{part}" adını görebildiğiniz şube ve işletmeler arasında bulamadım. Bu rapor bütün şubeler, bir işletme ya da bir şube için yanıt verir; başka bir rakam vermeyeyim.', { part: (words.length ? words : unknown).slice(0, 4).join(' ').slice(0, 60) });
}

type Unit = { branch?: Branch; business?: { id: string; name: string } };
type Picked = Unit & { spec?: PeriodSpec; person?: string[] };

/** Saklanan şube ya da işletme, kişinin şimdi görebildikleri arasında yeniden bulunur. */
function unitAgain(s: AnsweredScope, all: Branch[]): Picked | string {
  const branch = s.branchId ? all.find((b) => b.id === s.branchId) : undefined;
  const of = s.businessId ? all.find((b) => b.businessId === s.businessId) : undefined;
  if ((s.branchId && !branch) || (s.businessId && !of)) return say(UNITS_CHANGED);
  return { branch, business: of && { id: of.businessId, name: of.business } };
}

/** Metinde bulunan adların gösterdiği tek şube ya da işletme. Belirsizse açıklaması döner. */
function unitOf(found: NamedUnit[], all: Branch[]): Unit | string {
  const branchNames = new Map<string, Branch[]>();
  const businesses = new Map<string, string>();
  for (const { name, marker } of found) {
    const own = all.filter((b) => keyOf(b.name) === name);
    // Etkin şube varken arşivdeki adaşı sorulmuş sayılmaz.
    let branches = own.some((b) => b.active) ? own.filter((b) => b.active) : own;
    let ofBusiness = all.filter((b) => keyOf(b.business) === name);
    if (marker === 'sube' && branches.length) ofBusiness = [];
    if (marker === 'isletme' && ofBusiness.length) branches = [];
    if (branches.length && ofBusiness.length) {
      // Tek şubeli işletme şubesiyle aynı adı taşıyorsa ikisi aynı yerdir.
      if (ofBusiness.length > 1 || branches.length > 1 || branches[0].id !== ofBusiness[0].id) return say('Bu ad hem bir işletmenin hem bir şubenin adı. "... şubesi" ya da "... işletmesi" diye yazın.');
      ofBusiness = [];
    }
    if (branches.length) branchNames.set(name, branches);
    for (const b of ofBusiness) businesses.set(b.businessId, b.business);
  }
  if (businesses.size > 1) return say('Birden fazla işletme bu ada uyuyor. Tek bir işletmenin adını yazın ya da bütün işletmeler için sorun.');
  const [business] = [...businesses].map(([id, name]) => ({ id, name }));
  if (!branchNames.size) return { business };
  const branches = [...branchNames.values()].flat().filter((b) => !business || b.businessId === business.id);
  if (branchNames.size > 1 || branches.length > 1) return say('Birden fazla şube bu ada uyuyor. Tek bir şubenin adını yazın ya da bütün şubeler için sorun.');
  return branches.length ? { branch: branches[0] } : say('Yazdığınız şubeyi bu işletmede bulamadım.');
}
