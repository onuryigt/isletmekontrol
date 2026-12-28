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
import { ReportResult, SalesDepthService } from '../sales/sales-depth.service';
import { FEE_KEY } from '../pos/delivery-fee';
import { NO_STAFF, SalesReportsService } from '../sales/sales-reports.service';
import { BreaksService } from '../workforce/breaks.service';
import { dayIn } from '../workforce/dates';
import { hoursText } from '../workforce/shift-issues';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { WorkingHoursService } from '../workforce/working-hours.service';
import { change, nf, num, pctText, signedPct } from './answer-format';
import { money, periodView, revenueAnswer, revenueRows, windows } from './business-day';
import { normalizeTr, reportText } from './catalog';
import { UNITS_CHANGED, unitsOf } from './coverage';
import { PRESET_ANSWERS, PRESET_PERMISSION, type PresetKit, type ReportPermission, tillOut } from './preset-answers';
import { DayRange, Period, PeriodSpec, parsePeriod, rangeText, resolvePeriod, spanDays } from './period';
import { asksFutureRevenue, asksRevenue, EXCLUDING, FIXED_REVENUE, isRevenue, NamedUnit, personAsked, reportPeriodOf, takeNames, unitName, unknownWords } from './report-questions';
import type { AnsweredScope, ToolInput, ToolResult, ToolSource } from './tools';

/** Takvim gününe bakan raporlar; ötekiler iş gününe bakar. */
const CALENDAR_DAY = new Set(['staff_breaks', 'staff_hours', 'customer_transactions', 'app_usage', 'app_payments', 'app_products', 'staff_purchases']);
/** Aracın dayandığı izin; panel raporuyla aynı. */
export const REPORT_PERMISSION: Record<string, ReportPermission> = {
  sales_by_category: 'SALES_VIEW',
  busiest_hours: 'SALES_VIEW',
  cancellations: 'SALES_VIEW',
  branch_change: 'SALES_VIEW',
  revenue_period: 'SALES_VIEW',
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
  ) {}

  async answer(key: string, access: Access, now: Date, input: Omit<ToolInput, 'answered'> & { answered?: AnsweredScope }): Promise<Answer> {
    const perm = REPORT_PERMISSION[key] ?? 'SALES_VIEW';
    const { branches: visible, days, counts } = await this.db.run(access, (tx) => this.branches(tx, access, perm, now));
    if (!visible.length) return deny('Bu bilgiyi görebildiğiniz şube yok.');
    const picked = input.answered ? unitAgain(input.answered, visible) : this.read(key, input, visible);
    if (typeof picked === 'string') return deny(picked);
    const { branch, spec } = picked;
    // Görülen her yer zaten bu işletmedeyse süzgeç gerekmez.
    const business = visible.some((b) => b.businessId !== picked.business?.id) ? picked.business : undefined;
    const branches = branch ? [branch] : business ? visible.filter((b) => b.businessId === business.id) : visible;
    // Satışı olmayan arşiv ciro tablosundan düşer: ciroda arşivlenen şube de kapsamı değiştirir.
    const units = unitsOf(branches.map((b) => (isRevenue(key) && !b.active ? `${b.id}:arşiv` : b.id)));
    if (input.answered && input.answered.units !== units) return deny(UNITS_CHANGED);
    // Mola ve giriş-çıkış ekranı takvim gününe, satış ve finans raporları iş gününe bakar.
    // Arşivdeki şube günü belirlemez; kapsamda yalnız arşiv varsa belirler.
    const live = branches.some((b) => b.active) ? branches.filter((b) => b.active) : branches;
    const workdays = CALENDAR_DAY.has(key) ? [dayIn(now, zoneOf(branches))] : [...new Set(live.map((b) => days.get(b.id)!))].sort();
    const workday = workdays.at(-1)!;
    // Takipte tarihler aynen kalır; yalnız dönemin sürüp sürmediği bugüne göredir.
    const resolved = input.answered ? { ...input.answered.period, running: input.answered.period.to === workday } : resolvePeriod(spec!, workday);
    const period = resolved && isRevenue(key) && !input.answered ? weekly(resolved) : resolved;
    if (!period) return deny('Bu dönem henüz başlamadı; gösterilecek kayıt yok.');
    // Adı yazılan işletmenin ya da hesabın görülmeyen (veya asistanın kapalı olduğu) şubesi varsa söylenir.
    const partial = branches.length < (business ? counts.get(business.id)! : [...counts.values()].reduce((a, n) => a + n, 0));
    const where = branch
      ? labelOf(branch, visible)
      : business
        ? `${business.name}${partial ? ' (görebildiğiniz şubeler)' : ''}`
        : visible.length === 1 ? visible[0].name : partial ? 'Görebildiğiniz şubeler' : 'Tüm şubeler';
    const ctx: Ctx = { access, partial, period, branches, branch, business, when: `${where} · ${period.label} (${rangeText(period)})`, categories: input.categories ?? [], now, person: picked.person ?? [], replay: !!input.answered };
    const out = await this.answerOf(key, ctx);
    if (out.denied) return out;
    const answered: AnsweredScope = { period, ...(branch ? { branchId: branch.id } : {}), ...(business ? { businessId: business.id } : {}), units };
    // Gece yarısı ile kesim saati arasında şubelerin iş günü farklı olabilir; bitmemiş günün satışı döneme girmez.
    const behind = workdays[0] < period.from || (!period.running && workdays[0] <= period.to);
    if (!behind) return { ...out, answered };
    if (isRevenue(key) && period.label === TODAY) return { ...out, answered, text: `${out.text} Bazı şubelerde iş günü hâlâ ${rangeText({ from: workdays[0], to: workdays[0] })}; her şubenin rakamı tablodaki kendi iş gününedir.` };
    return { ...out, answered, text: `${out.text} Bazı şubelerde iş günü hâlâ ${rangeText({ from: workdays[0], to: workdays[0] })}; dönem, yeni güne geçen şubelere göre seçildi. Günü bitmeyen şubeyi adını yazarak sorun.` };
  }

  /** Sorudaki dönem, şube ve işletme; okunamıyorsa kişiye söylenecek neden. */
  private read(key: string, input: ToolInput, visible: Branch[]): Picked | string {
    const asked = input.period ?? input.text ?? '';
    const { rest, found } = takeNames(reportText(asked), visible.flatMap((b) => [keyOf(b.name), keyOf(b.business)]));
    if (EXCLUDING.test(rest)) return 'Bir şubeyi, dönemi ya da kalemi dışarıda bırakarak hesaplayamıyorum. Tek bir şubenin adını yazabilir ya da bütün şubeler için sorabilirsiniz.';
    // Eski ciro araçları: metin ciro sormuyorsa (eski istemcinin başlığı gibi) aracın kendi dönemi kalır.
    const fixed = FIXED_REVENUE[key];
    if (fixed && !asksRevenue(rest)) return { ...unitOrAll(unitOf(found, visible)), spec: fixed };
    const rule = fixed ? 'revenue_period' : key;
    if (isRevenue(rule) && asksFutureRevenue(rest)) return 'Gereken, kalan ya da ileride olacak ciroyu hesaplayamıyorum; bugüne kadarki ciroyu da onun yerine vermeyeyim. Gerçekleşen ciro için "bu ay ciro" gibi yazabilirsiniz.';
    const read = reportPeriodOf(rule, rest);
    const spec = read && fixed && !parsePeriod(rest)?.spec ? fixed : read;
    if (!spec || (input.period !== undefined && !parsePeriod(rest)?.spec)) {
      return 'Bu dönemi okuyamadım, başka bir dönemin rakamını da vermeyeyim. Örneğin "geçen ay", "son 7 gün" ya da "Mart 2026" yazabilirsiniz.';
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
      note: ` Farklı para birimleri toplanmadı.${left > 0 ? ` ${nf(left)} işletme daha var; rakamı için işletmenin ya da şubenin adını yazın.` : ''}` +
        (mixed.length ? ` ${mixed.slice(0, BUSINESSES).join(', ')}${mixed.length > BUSINESSES ? ` ve ${nf(mixed.length - BUSINESSES)} işletmede` : ' işletmesinde'} birden fazla para birimi olduğu için rakam verilmedi.` : ''),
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
    const cut = parts.some(({ part }) => part.rows.length > limit) ? ` Tabloda ${many ? 'işletme başına ' : ''}ilk ${limit} satır gösteriliyor.` : '';
    return {
      text: `${ctx.when}: ${parts.map(({ scope, part }) => (scope.name ? `${scope.name}: ` : '') + part.text).join(' ')}${note}${opts.note ? ` ${opts.note}` : ''}${cut}${all.length > rows.length ? ` Tablo ${TABLE_ROWS} satırda kesildi.` : ''}`.trim(),
      table: rows.length ? { columns: many ? ['İşletme', ...columns] : columns, rows } : undefined,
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
    return this.collect(ctx, ['Kategori', 'Adet', 'Satış tutarı', 'Pay'], [this.link(ctx, 'Satış sayıları · Kategori', 'sell-counts', params)], {}, async (s, fmt) => {
      const r = await this.report(ctx, 'sell-counts', { ...params, ...s.q });
      const { receipts, service, excluded, undetailed } = receiptParts(r.sections);
      const revenue = num(r.totals?.revenue);
      const data = { revenue, receiptTotal: receipts, withoutItems: undetailed, categories: r.rows.map((x) => ({ category: String(x.label || 'Kategorisiz'), quantity: num(x.quantity), revenue: num(x.revenue), sharePct: num(x.share) })) };
      if (!r.rows.length) return { text: receipts ? `Fiş toplamı ${fmt(receipts)}, ama fişlerde ürün bilgisi yok; kategori dağılımı çıkarılamıyor.` : 'kayıtlı ürün satışı yok.', rows: [], data };
      const top = data.categories[0];
      const shares = revenue > 0;
      const gap = [service ? `servis ücreti ${fmt(service)}` : '', excluded ? `ciro dışı satırlar ${fmt(excluded)}` : '', undetailed ? `ürün bilgisi gelmeyen fişler ve fiş indirimleri ${fmt(undetailed)} (kategorilere girmez)` : ''].filter(Boolean);
      return {
        text: `Ürün satış tutarı ${fmt(revenue)}. En yüksek kategori ${top.category}: ${fmt(top.revenue)}${shares ? ` (${pctText(top.sharePct)})` : ''}.${shares ? '' : ` ${NO_SHARE}`}` +
          (gap.length ? ` Fiş toplamı ${fmt(receipts)}; fark: ${gap.join(', ')}.` : ''),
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
    const sources = [this.link(ctx, 'Zaman kırılımı · Saat', 'matrix', params)];
    const data = { from: ctx.period.from, to: ctx.period.to, receipts: total, hours };
    if (!hours.length) return { text: `${ctx.when}: kapanan satış fişi yok.`, sources, data };
    const best = hours.filter((h) => h.receipts === hours[0].receipts);
    return {
      text: `${ctx.when}: En yoğun saat ${best.map((h) => h.hour).join(' ve ')}, ${best.length > 1 ? 'her birinde ' : ''}${nf(best[0].receipts)} fiş (${pctText(best[0].sharePct)}). Toplam ${nf(total)} fiş. Yoğunluk kapanan satış fişi sayısına göredir.`,
      table: { columns: ['Saat', 'Fiş', 'Pay'], rows: hours.map((h) => [h.hour, h.receipts, pctText(h.sharePct)]) },
      sources,
      data,
    };
  }

  /** Adlar yalnız tabloda: metin konuşma geçmişiyle modele gidebilir. */
  private staffSales(ctx: Ctx) {
    const params = { groupBy: 'product', measure: 'revenue' } as const;
    return this.collect(ctx, ['Kişi', 'Satış tutarı', 'Pay'], [this.link(ctx, 'Garson satışları', 'staff-matrix', params)], {}, async (s, fmt) => {
      const r = await this.report(ctx, 'staff-matrix', { ...params, ...s.q });
      const total = num(r.totals?.total);
      const named = r.rows.filter((x) => x.staff !== NO_STAFF);
      const unknown = num(r.rows.find((x) => x.staff === NO_STAFF)?.total);
      const { receipts, undetailed } = receiptParts(r.sections);
      const data = { total, people: named.length, withoutStaff: unknown, withoutItems: undetailed };
      if (!r.rows.length) return { text: receipts ? `Fiş toplamı ${fmt(receipts)}, ama fişlerde ürün bilgisi yok; kişi dağılımı çıkarılamıyor.` : 'kayıtlı ürün satışı yok.', rows: [], data };
      const gap = undetailed ? ` Ürün bilgisi gelmeyen fişler ve fiş indirimleri (${fmt(undetailed)}) kişilere yazılmadı.` : '';
      if (!named.length) return { text: `Satışlarda garson bilgisi yok (${fmt(unknown)}); kişi dağılımı çıkarılamıyor.${gap}`, rows: [], data };
      return {
        text: `${named.length} kişinin ürün satış tutarı ${fmt(total - unknown)}; en yüksek ${fmt(num(named[0].total))}. Kişiler tabloda yüksekten düşüğe sıralı.` +
          (unknown ? ` ${fmt(unknown)} tutarındaki satışta garson bilgisi yok.` : '') + gap + (total > 0 ? '' : ` ${NO_SHARE}`) + ' Aynı adlı kişiler birlikte sayılır.',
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
      ...(listable ? [this.link(ctx, 'Silinen ürünler', 'removed', { groupBy: 'product' }), this.link(ctx, 'Silinen ürünler · Zayi', 'removed', { groupBy: 'product', line: 'waste' })] : []),
      this.link(ctx, 'İptal fişlerin dökümü', 'items', { state: 'cancelled' }),
      ...(stock ? [{ label: `Stok zayi${stocked.length > 1 ? wider(ctx) : ''}`, path: `/panel/stok/zayi?${new URLSearchParams({ bas: period.from, bit: period.to, ...(stocked.length === 1 ? { sube: stocked[0].id } : {}) })}` }] : []),
    ];
    const note = (stock
      ? `Fişten silinenler satış fiyatıyla, stok zayisi maliyetle hesaplanır; ikisi toplanmaz.${partial ? ' Stok zayisi yalnız stokunu görebildiğiniz şubeleri kapsar.' : ''}`
      : allowed
        ? 'Stokta girilen zayi, stok yetkisi ya da modülü olmadığı için eklenmedi.'
        : 'Stokta girilen zayi, bu bağlantının izinli grupları dışında olduğu için eklenmedi.') +
      (listable ? '' : ` Silinen ürün raporu en fazla ${REMOVED_DAYS} günlük dönem okur; silinenler ve zayisi için daha kısa bir dönem sorun.`);
    return this.collect(ctx, ['Kalem', 'Adet', 'Tutar'], sources, { idle: stock ? 'stock' : undefined, note }, async (s, fmt) => {
      const { totals: t } = await this.sales.summary(access, { from: period.from, to: period.to, ...s.q });
      const rows: Cell[][] = [['İptal edilen fişler', t.cancelledCount, fmt(t.cancelledTotal)], ['İadeler', t.returnCount, fmt(t.returns)]];
      const data: Record<string, unknown> = { cancelledCount: t.cancelledCount, cancelledTotal: t.cancelledTotal, returnCount: t.returnCount, returns: t.returns };
      const text = [`${nf(t.cancelledCount)} fiş iptal edildi (${fmt(t.cancelledTotal)}).`];
      if (!t.receipts && !t.returnCount && !t.cancelledCount) text.splice(0, 1, 'Kapanan ya da iptal edilen fiş kaydı yok.');
      if (t.cancelledCount) {
        const products = await this.cancelledProducts(ctx, s.q);
        data.cancelledProducts = products;
        if (products.length) text.push(`İptal edilen fişlerdeki ürünler: ${productNames(products)}.`);
      }
      if (listable) {
        const [removed, waste] = [await this.report(ctx, 'removed', { groupBy: 'product', ...s.q }), await this.report(ctx, 'removed', { groupBy: 'product', line: 'waste', ...s.q })];
        const [r, w] = [removed.totals ?? {}, waste.totals ?? {}];
        rows.push(['Fişten silinen ürünler (zayi dahil)', num(r.quantity), fmt(num(r.total))], ['Bunların zayi olanı', num(w.quantity), fmt(num(w.total))]);
        Object.assign(data, { removedQuantity: num(r.quantity), removedTotal: num(r.total), wasteQuantity: num(w.quantity), wasteTotal: num(w.total) });
        const products = (x: typeof removed) => x.rows.slice(0, ROWS).map((y) => ({ product: String(y.label), quantity: num(y.quantity), total: num(y.total) }));
        Object.assign(data, { removedProducts: products(removed), wasteProducts: products(waste) });
        const top = (x: typeof removed) => (x.rows[0] ? ` En yüksek tutar: ${String(x.rows[0].label)}.${x.rows.length > 1 ? ` Ürünler: ${productNames(products(x), x.rows.length)}.` : ''}` : '');
        text.push(
          num(r.count) ? `Fişlerden ${nf(num(r.quantity))} adet ürün silindi (${fmt(num(r.total))}).${top(removed)}` : 'Fişten silinen ürün kaydı yok.',
          num(w.count) ? `Silinenlerin ${nf(num(w.quantity))} adedi zayi (${fmt(num(w.total))}).${top(waste)}` : 'Fişten zayi olarak silinen ürün kaydı yok.',
        );
      }
      const own = stocked.filter((b) => !s.q.businessId || b.businessId === s.q.businessId);
      if (own.length) {
        const z = await this.stockWaste(ctx, own.map((b) => b.id));
        rows.push(['Stokta girilen zayi (maliyet)', z.count, z.count > z.unpriced ? fmt(z.cost) : '—']);
        Object.assign(data, { stockWasteCount: z.count, stockWasteCost: z.cost, stockWasteUnpriced: z.unpriced });
        text.push(z.count ? `Stokta ${nf(z.count)} zayi kaydı var${z.count > z.unpriced ? `, maliyeti ${fmt(z.cost)}` : ''}.${z.unpriced ? ` ${nf(z.unpriced)} kaydın maliyeti bilinmiyor.` : ''}` : partial ? 'Görebildiğiniz stoklarda zayi kaydı yok.' : 'Stokta zayi kaydı yok.');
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
    const until = running ? ', aynı saate kadar' : '';
    const view = today
      ? undefined
      : label === YESTERDAY
        ? periodView('Geçen haftanın aynı gününe göre', 'Geçen haftanın aynı gününde kayıt yok.', 'Geçen hafta aynı gün')
        : periodView(`Önceki döneme (${rangeText(previous)}${until}) göre`, `Önceki dönemde (${rangeText(previous)}${until}) kayıt yok.`, 'Önceki dönem');
    const rows = await this.db.run(ctx.access, (tx) => revenueRows(tx, ctx.branches.map((b) => b.id), ctx.now, { from: period.from, to: period.to, previous, running, today, replay: ctx.replay }));
    const out = revenueAnswer(rows, view);
    const data = out.data as { results: { currency: string; net: number; receipts: number; previousNet: number }[] };
    const dayBefore = (currency: string) => rows.filter((r) => r.currency === currency).reduce((a, r) => a + (r.day_before ?? 0), 0);
    const extra = label === YESTERDAY && data.results.length ? ` Önceki gün ${data.results.map((r) => money(dayBefore(r.currency), r.currency)).join(' ve ')}.` : '';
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
      sources: [this.link(ctx, 'Şube gelir raporu', 'branches')],
      data: { from: period.from, to: period.to, previousFrom: previous.from, previousTo: previous.to, ...legacy, ...flat, ...data },
    };
  }

  private branchChange(ctx: Ctx) {
    const { previous, running } = ctx.period;
    const sources = [this.link(ctx, 'Şube ciroları', 'branches'), this.link(ctx, 'Şube ciroları · Önceki dönem', 'branches', {}, previous)];
    const days = spanDays(ctx.period);
    // Raporun "Önceki dönem" sütunu takvime değil hemen önceki gün sayısına bakar; yüzdesi bu yüzden ayrılabilir.
    const sameAsPanel = previous.to === addDays(ctx.period.from, -1) && spanDays(previous) === days;
    const note = [
      running ? 'Bugün henüz bitmediği için fark gün sonunda değişebilir.' : '',
      sameAsPanel ? '' : `Şube raporundaki "Önceki dönem" sütunu hemen önceki ${days} günü alır; oradaki değişim yüzdesi farklı olabilir.`,
    ].filter(Boolean).join(' ');
    return this.collect(ctx, ['Şube', 'Net ciro', 'Önceki dönem', 'Değişim'], sources, { range: { from: previous.from, to: ctx.period.to }, note }, async (s, fmt) => {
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
      const span = `önceki dönemde (${rangeText(previous)})`;
      if (!hasSales && !compared) return { text: `bu dönemde de ${span} de kayıtlı satış yok; karşılaştırma yapılamıyor.`, rows: [], data };
      return {
        text: `${hasSales ? `Net ciro ${fmt(net)}` : 'Kayıtlı satış yok'}; ${span} ${compared ? `${fmt(previousNet)}${data.changePct === null ? '' : ` (${signedPct(data.changePct)})`}` : 'kayıtlı satış yok, değişim hesaplanamıyor'}.`,
        rows: list.map((r) => [r.branch, r.receipts || r.net ? fmt(r.net) : 'Satış yok', r.previousReceipts || r.previousNet ? fmt(r.previousNet) : 'Satış yok', r.changePct === null ? '—' : signedPct(r.changePct)]),
        data,
      };
    });
  }

  // ---- Finans ----

  /** Finans raporları sayfası dönemi adresten okumaz, bu ayla açılır. */
  private financeSource(ctx: Ctx, tab: string): ToolSource {
    const branch = onlyBranch(ctx);
    const thisMonth = ctx.period.running && ctx.period.from === `${ctx.period.to.slice(0, 7)}-01`;
    return { label: `Finans raporları · ${tab}${wider(ctx, thisMonth ? '' : 'dönemi sayfada seçin')}`, path: `/panel/finans/raporlar${branch ? `?sube=${branch.id}` : ''}` };
  }

  private incomeExpense(ctx: Ctx) {
    return this.collect(ctx, ['Ay', 'Ciro', 'Gider', 'Fark'], [this.financeSource(ctx, 'Gider grafiği')], { idle: 'finance', note: ctx.period.running ? 'İçinde bulunulan ay henüz bitmedi.' : undefined }, async (s, fmt) => {
      const r = await this.finance.expenseChart(ctx.access, { from: ctx.period.from, to: ctx.period.to, groupBy: 'month', ...s.q });
      const income = r.buckets.some((b) => b.revenue !== null);
      const spent = r.total.amount !== 0;
      const months = r.buckets.map((b) => ({ month: b.label, revenue: b.revenue, expenses: b.total, difference: b.revenue === null ? null : b.revenue - b.total }));
      const data = { revenue: income ? r.total.revenue : null, expenses: r.total.amount, difference: income ? r.total.revenue - r.total.amount : null, months };
      if (!income && !spent) return { text: 'girilmiş ciro ya da gider yok.', rows: [], data };
      return {
        text: income && spent
          ? `Ciro ${fmt(r.total.revenue)}, gider ${fmt(r.total.amount)}, fark ${fmt(r.total.revenue - r.total.amount)}. Fark net kâr değildir; personel maliyeti ve ödenmemiş sabit maliyetler içinde yoktur.`
          : income
            ? `Ciro ${fmt(r.total.revenue)}. Bu dönemde girilmiş gider yok; ciro kâr gibi okunmamalı.`
            : `Gider ${fmt(r.total.amount)}. Bu dönemde kayıtlı ciro yok; fark hesaplanamıyor.`,
        rows: months.map((m) => [m.month, m.revenue === null ? 'Kayıt yok' : fmt(m.revenue), m.expenses ? fmt(m.expenses) : 'Kayıt yok', m.revenue === null || !m.expenses ? '—' : fmt(m.revenue - m.expenses)]),
        data,
      };
    });
  }

  private netProfit(ctx: Ctx) {
    // Personel ayrı bir bağlantı grubudur; stok zayisinde olduğu gibi izinsiz grubun tutarı yanıta girmez.
    const staffAllowed = !ctx.categories.length || ctx.categories.includes('STAFF');
    return this.collect(ctx, ['Kalem', 'Tutar'], [this.financeSource(ctx, 'Tahmini kâr')], { idle: 'finance', note: 'Bu işletme içi bir tahmindir; vergi, amortisman ve stok hareketi içermez.' }, async (s, fmt) => {
      const r = await this.finance.profit(ctx.access, { from: ctx.period.from, to: ctx.period.to, groupBy: 'month', ...s.q });
      const t = staffAllowed ? r.total : { ...r.total, staffCost: null, profit: profitOf({ ...r.total, staffCost: null }).profit };
      const status = staffAllowed ? r.staffCostStatus : 'NOT_SHARED';
      const spent = t.expenses !== 0 || t.fixedCosts !== 0;
      const staffOk = status === 'OK';
      // Panel gibi: personel maliyeti eksikse oran verilmez.
      const margin = staffOk && !r.staffMissingRates ? t.marginPct : null;
      const data = { ...t, marginPct: margin, staffCostStatus: status, staffWithoutRate: staffAllowed ? r.staffMissingRates : null, pendingFixedCosts: r.pendingFixedCosts };
      if (!r.hasRevenue && !spent && !t.staffCost && !t.otherPayments && !t.otherCollections) return { text: 'girilmiş ciro ya da gider yok; kâr hesaplanamıyor.', rows: [], data };
      const missing = [
        t.revenue > 0 ? '' : `${r.hasRevenue ? 'Ciro sıfır ya da altında' : 'Kayıtlı ciro yok'}; kâr marjı hesaplanamıyor.`,
        spent ? '' : 'Bu dönemde girilmiş gider ya da sabit maliyet yok; bu yüzden kâr güvenilir değil.',
        status === 'NOT_SHARED' ? 'Personel maliyeti, bu bağlantının izinli grupları dışında olduğu için hesaba katılmadı; gerçek kâr daha düşük olabilir.' : '',
        status === 'NO_PERMISSION' ? 'Personel maliyetini görme yetkiniz olmadığı için hesaba katılmadı; gerçek kâr daha düşük olabilir.' : '',
        status === 'PARTIAL' ? 'Personel maliyeti eksik: ücretlerini göremediğiniz ya da arşivdeki şubelerin personeli hesapta yok; gerçek kâr daha düşük olabilir.' : '',
        status === 'UNAVAILABLE' ? 'Personel maliyeti hesaplanamadı; hesaba katılmadı.' : '',
        staffOk && r.staffMissingRates ? `${nf(r.staffMissingRates)} kişinin ücreti girilmediği için personel maliyeti eksik.` : '',
        staffOk && !t.staffCost && !r.staffMissingRates ? 'Personel maliyeti kaydı yok; giriş-çıkış ve ücretler girilmediyse gerçek kâr daha düşüktür.' : '',
        r.pendingFixedCosts ? `Sabit maliyetlerin ${fmt(r.pendingFixedCosts)} tutarı henüz ödenmedi.` : '',
      ].filter(Boolean);
      return {
        text: [`Tahmini net kâr ${fmt(t.profit)}${margin === null ? '' : `, kâr marjı ${pctText(margin)}`}.${r.hasRevenue ? ` Ciro ${fmt(t.revenue)}.` : ''}`, ...missing].join(' '),
        rows: [
          ['Ciro', r.hasRevenue ? fmt(t.revenue) : 'Kayıt yok'],
          ['Giderler', t.expenses ? fmt(t.expenses) : 'Kayıt yok'],
          ['Sabit maliyetler', t.fixedCosts ? fmt(t.fixedCosts) : 'Kayıt yok'],
          ['Personel maliyeti', t.staffCost === null ? 'Hesaba katılmadı' : t.staffCost ? fmt(t.staffCost) : staffOk ? 'Kayıt yok' : 'Eksik'],
          ['Diğer ödemeler', fmt(t.otherPayments)],
          ['Diğer tahsilatlar', fmt(t.otherCollections)],
          ['Tahmini net kâr', fmt(t.profit)],
          ['Kâr marjı', margin === null ? '—' : pctText(margin)],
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
    if (range.to.getTime() - range.from.getTime() > BREAK_DAYS * 86_400_000) return deny(`Mola raporu en fazla ${BREAK_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.`);
    // Şubeler açıkça verilir: asistanın kapalı olduğu şube, hesap kapsamında da dışarıda kalır.
    const r = await this.breaks.list(
      access,
      { from: range.from.toISOString(), to: range.to.toISOString() },
      { branchIds: branches.map((b) => b.id) },
    );
    const sources = [{ label: 'Giriş-çıkış · Molalar', path: '/panel/giris-cikis' }];
    const people = [...r.people].sort((a, b) => b.minutes - a.minutes || a.personName.localeCompare(b.personName, 'tr'));
    const sum = (f: (p: (typeof people)[number]) => number) => people.reduce((a, p) => a + f(p), 0);
    const [count, minutes, unpaid, long, open] = [sum((p) => p.count), sum((p) => p.minutes), sum((p) => p.unpaidMinutes), sum((p) => p.longCount), people.filter((p) => p.onBreak).length];
    const data = { from: period.from, to: period.to, people: people.length, count, minutes, unpaidMinutes: unpaid, longCount: long, onBreak: open };
    if (!count) return { text: `${ctx.when}: mola kaydı yok. Molasını sisteme girmeyenler burada görünmez.`, sources, data };
    return {
      text: `${ctx.when}: ${people.length} kişi ${nf(count)} mola yaptı, toplam ${hoursText(minutes)} (ücretsiz ${hoursText(unpaid)}). Mola başına ortalama ${hoursText(Math.round(minutes / count))}.` +
        (long ? ` ${nf(long)} mola süresini aştı.` : '') + (open ? ` ${open} kişinin molası açık; süresi işlemeye devam ediyor.` : '') +
        (r.rows.length >= BREAK_ROWS ? ` Yalnız son ${nf(BREAK_ROWS)} mola sayıldı; daha kısa bir dönem sorun.` : '') + (people.length > ROWS ? ` Tabloda ilk ${ROWS} kişi gösteriliyor.` : ''),
      table: { columns: ['Kişi', 'Mola', 'Toplam süre', 'Ortalama', 'Süresi aşan'], rows: people.slice(0, ROWS).map((p) => [p.personName, p.count, hoursText(p.minutes), hoursText(Math.round(p.minutes / p.count)), p.longCount]) },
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
  list.slice(0, NAMED_PRODUCTS).map((p) => `${p.product} (${nf(p.quantity)})`).join(', ') + (count > NAMED_PRODUCTS ? ` ve ${count >= ROWS ? 'başka ürünler' : `${nf(count - NAMED_PRODUCTS)} ürün daha`}` : '');
const NAMED_PRODUCTS = 5;

/** Fişle karşılaştırma bölümü: ürün satırlarına yansımayan tutarlar (panel raporunun kendi satırları). */
function receiptParts(sections: ReportResult['sections']) {
  const rows = sections?.[0]?.rows ?? [];
  const of = (name: string) => num(rows.find((r) => r.name === name)?.value);
  return { receipts: of('Dönemin fiş toplamı'), service: of('Servis'), excluded: of('Ciro dışı'), undetailed: of('Fiş ile kalemler arasındaki fark') };
}

/** Raporun şube ya da işletme süzgeci. */
const unitQuery = (ctx: Ctx): Scope['q'] => (ctx.branch ? { branchId: ctx.branch.id } : ctx.business ? { businessId: ctx.business.id } : {});
/** Yanıt tek şubeye dayanıyorsa o şube; panel bağlantısı onunla süzülür. */
const onlyBranch = (ctx: Ctx) => ctx.branch ?? (ctx.branches.length === 1 ? ctx.branches[0] : undefined);
/** Bağlantının açtığı sayfa yanıttan geniş ya da başka dönemdeyse etikete yazılır. */
function wider(ctx: Ctx, ...notes: string[]): string {
  const all = [onlyBranch(ctx) ? '' : ctx.business ? 'bütün işletmeler' : ctx.partial ? 'panelde görebildiğiniz bütün şubeler' : '', ...notes].filter(Boolean);
  return all.length ? ` (${all.join('; ')})` : '';
}
const zoneOf = (branches: Branch[]) => (branches.find((b) => b.active) ?? branches[0]).tz;
const keyOf = (name: string) => unitName(normalizeTr(name));
/** Aynı adlı şube varsa işletmesiyle birlikte. */
const labelOf = (b: Branch, all: Branch[]) => (all.some((o) => o.id !== b.id && keyOf(o.name) === keyOf(b.name)) ? `${b.business} ${b.name}` : b.name);

/** Tanınmayan sözcükler yazıldığı gibi gösterilir. Gizli şube ile hiç olmayan şube aynı yanıtı alır. */
function notFound(asked: string, unknown: string[]): string {
  const words = asked.split(/[^\p{L}\p{N}\p{M}]+/u).filter((w) => unknown.includes(normalizeTr(w)));
  return `"${(words.length ? words : unknown).slice(0, 4).join(' ').slice(0, 60)}" adını görebildiğiniz şube ve işletmeler arasında bulamadım. Bu rapor bütün şubeler, bir işletme ya da bir şube için yanıt verir; başka bir rakam vermeyeyim.`;
}

type Unit = { branch?: Branch; business?: { id: string; name: string } };
type Picked = Unit & { spec?: PeriodSpec; person?: string[] };

/** Saklanan şube ya da işletme, kişinin şimdi görebildikleri arasında yeniden bulunur. */
function unitAgain(s: AnsweredScope, all: Branch[]): Picked | string {
  const branch = s.branchId ? all.find((b) => b.id === s.branchId) : undefined;
  const of = s.businessId ? all.find((b) => b.businessId === s.businessId) : undefined;
  if ((s.branchId && !branch) || (s.businessId && !of)) return UNITS_CHANGED;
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
      if (ofBusiness.length > 1 || branches.length > 1 || branches[0].id !== ofBusiness[0].id) return 'Bu ad hem bir işletmenin hem bir şubenin adı. "... şubesi" ya da "... işletmesi" diye yazın.';
      ofBusiness = [];
    }
    if (branches.length) branchNames.set(name, branches);
    for (const b of ofBusiness) businesses.set(b.businessId, b.business);
  }
  if (businesses.size > 1) return 'Birden fazla işletme bu ada uyuyor. Tek bir işletmenin adını yazın ya da bütün işletmeler için sorun.';
  const [business] = [...businesses].map(([id, name]) => ({ id, name }));
  if (!branchNames.size) return { business };
  const branches = [...branchNames.values()].flat().filter((b) => !business || b.businessId === business.id);
  if (branchNames.size > 1 || branches.length > 1) return 'Birden fazla şube bu ada uyuyor. Tek bir şubenin adını yazın ya da bütün şubeler için sorun.';
  return branches.length ? { branch: branches[0] } : 'Yazdığınız şubeyi bu işletmede bulamadım.';
}
