/**
 * POS-5: satış ekranı ödeme raporları (panel). Hepsi SALES_VIEW kapsamındaki
 * şubelerde, iş günü aralığında (verilmezse son 30 gün), sayfalı ve CSV
 * dışa aktarmalı:
 *  - tips: bahşiş (gün / personel / yöntem; işletmenin dağıtım kuralıyla);
 *  - refunds: iadeler (yöntem dağılımı, sebep, yapan, onaylayan);
 *  - payments: ödemeler (Kardo "Ödemeler" süzgeçleri: tarih, yöntem, banka,
 *    kaynak, durum, silinmiş);
 *  - unpaid: "Ödenmez" ile kapatılanlar;
 *  - pending: şubede asılı bekleyen (terminal yanıtı beklenen) ödemeler;
 *  - mismatch-count: kapanmış adisyonda başarılı ödeme toplamı ≠ adisyon
 *    toplamı olanların sayısı ("POS fişleri: 0 hatalı").
 *    adisyon2: satıra "incelendi / uzlaştırıldı" işareti ve notu; işaret
 *    anındaki toplam ve ödenen saklanır, tutar sonradan değişirse işaret
 *    geçersiz sayılır ve adisyon yeniden "bekleyen" olur (`review` süzgeci).
 *  - cash-diffs (POS-10b): çevrimdışı alınıp adisyona işlenemeyen nakit
 *    (kasa farkı: müşteriye iade / kasada fazla).
 * POS-10b: ödemelerde "Çevrimdışı" işareti ve süzgeci (`offline`), kart
 * "sonra eşle" durumu ve süzgeci (`match`).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { moduleDisabled } from '../modules/errors';
import type { Lang } from '../i18n/language';
import { localizedTableFile } from './export-lang';
import { CsvColumn } from '../reports/csv';
import { stampDates } from '../reports/local-stamp';
import { actorName } from '../stock/stock-common';
import { fileSlug } from '../pdf/pdf';
import { paymentsPdf, PDF_ROWS } from './payments-pdf';
import { dailyMethodsPdf, dailyMethodsPdfName } from './daily-methods-pdf';
import { PAYMENT_LABEL } from '../sales/normalized';
import { LOOSE_REFUND } from './loose-refund';
import { OPEN_RETURN, PAID_STATUSES, TAKEN_STATUSES } from './payments';
import { offeredRates, type TipRates, tipRates } from './tip-rates';
import { priceOf } from './pricing';
import { serviceOf } from './refund-quote';
import { tmsg } from '../i18n/msg';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const PERM = 'SALES_VIEW';
const DAY_MS = 86_400_000;
const MAX_DAYS = 366;
const EXPORT_ROWS = 50_000;
const DEFAULT_LIMIT = 100;

export const POS_PAYMENT_STATUSES = ['PENDING', 'SUCCESS', 'FAILED', 'VOIDED', 'PENDING_DEVICE_VOID', 'RETURNED'] as const;
export const STATUS_LABEL: Record<string, string> = { PENDING: 'Bekliyor', SUCCESS: 'Başarılı', FAILED: 'Başarısız', VOIDED: 'Silindi', PENDING_DEVICE_VOID: 'Cihazda iptal bekleniyor', RETURNED: 'İade edildi' };
export const SOURCE_LABEL: Record<string, string> = { TERMINAL: 'POS cihazı', QR: 'QR ödeme', ECR: 'Yazarkasa (ÖKC)', MANUAL: 'Kullanıcı', PANEL: 'Panel', TSM: 'TSM' };
export function paymentSources(keys: string[]) {
  return [...new Set(['TERMINAL', 'QR', 'TSM', 'MANUAL', ...keys])].map(key => ({ key, label: labelText(SOURCE_LABEL[key]) ?? key }));
}
export const TIP_RULE_LABEL: Record<string, string> = { TAKER: 'Ödemeyi alan personel', WAITER: 'Masanın garsonu', POOL: 'Havuz (o gün ödeme alanlara eşit)' };
const DELETED = ['VOIDED'];

export type PaymentReport = 'tips' | 'refunds' | 'payments' | 'unpaid' | 'pending' | 'mismatch-count' | 'cash-diffs' | 'sold-lines' | 'daily-methods';
export const PAYMENT_REPORTS: PaymentReport[] = ['tips', 'refunds', 'payments', 'unpaid', 'pending', 'mismatch-count', 'cash-diffs', 'sold-lines', 'daily-methods'];
/** Satılan ürünler: kalemin durumu. */
export const LINE_STATE_LABEL: Record<string, string> = { SOLD: 'Satıldı', TREAT: 'İkram', VOID: 'İptal edildi', WASTE: 'Atık' };
/** Tutar hatalı: ödenen > toplam fazla, ödenen < toplam eksik ödenmiş. */
/** Tutar hatalı: inceleme işareti. */
export const REVIEW_STATUSES = ['REVIEWED', 'RECONCILED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_LABEL: Record<string, string> = { REVIEWED: 'İncelendi', RECONCILED: 'Uzlaştırıldı' };
/**
 * İşaretlemek için gereken izinlerden biri (şube kapsamında): uzlaştırma
 * muhasebe işidir (FINANCE_MANAGE); yalnız satış ekranı kullanan işletmede
 * satış ekranı onay yetkisi (POS_APPROVE) de yeter. Yalnız görme yetkisi yetmez.
 */
const REVIEW_PERMS = ['FINANCE_MANAGE', 'POS_APPROVE'] as const;
const canReviewBranch = (access: Access, b: { id: string; businessId: string }) => REVIEW_PERMS.some((p) => access.coversBranch(p, b));
export const MISMATCH_SIDE_LABEL: Record<string, string> = { OVER: 'Fazla ödenmiş', UNDER: 'Eksik ödenmiş' };
/** POS-10b: kart "sonra eşle" durumları. */
export const MATCH_LABEL: Record<string, string> = { UNMATCHED: 'Eşlenecek', MATCHED: 'Eşlendi', NOT_FOUND: 'Cihazda bulunamadı' };
export const CASH_DIFF_LABEL: Record<string, string> = { REFUNDED: 'Müşteriye iade edildi', KEPT: 'Kasada fazla' };
export const CASH_DIFF_REASON_LABEL: Record<string, string> = { TICKET_CLOSED: 'Adisyon başka cihazda kapandı', AMOUNT_CHANGED: 'Tutar başka cihazda değişti', OVERPAID: 'Alınan, kalandan fazla', UNAUTHORIZED: 'Ödeme alma yetkisi yok (yetki kontrolü gerekli)', DAY_CLOSED: 'İş günü kapanmış', DRAWER_REQUIRED: 'Kasa oturumu kapalıydı (kasaya işlenmeli)', REJECTED: 'Sunucu ödemeyi kabul etmedi', PAYMENT_ABANDONED: '"Alınmadı" diye kapatılan ödeme sonradan geldi' };

export interface PaymentReportQuery {
  businessId?: string;
  branchId?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
  /** payments: virgülle birden çok durum. */
  status?: string;
  /** payments/tips: ödeme yöntemi (PosPaymentMethod.id). */
  methodId?: string;
  /** payments: ödeme türü (CASH, CARD…). */
  kind?: string;
  bank?: string;
  source?: string;
  provider?: string;
  /** payments: silinmiş ödemeler: include (varsayılan), exclude, only. */
  deleted?: 'include' | 'exclude' | 'only';
  /** payments: fiş no, yetki kodu, referans, son 4 hane. */
  q?: string;
  /** POS-10b payments: çevrimdışı alınanlar: include (varsayılan), exclude, only. */
  offline?: 'include' | 'exclude' | 'only';
  /** POS-10b payments: kart "sonra eşle" durumu (UNMATCHED, MATCHED, NOT_FOUND). */
  match?: string;
  /** mismatch-count: yalnız fazla (over) ya da eksik (under) ödenmiş. */
  side?: 'over' | 'under';
  /** mismatch-count: bu kuruşa kadarki fark yok sayılır (varsayılan 0: her kuruş). */
  tolerance?: number;
  /** mismatch-count: open (işaretsiz ya da işareti geçersizleşmiş), marked (geçerli işaretli), all (varsayılan). */
  review?: 'open' | 'marked' | 'all';
  /** sold-lines: evet/hayır süzgeçleri. */
  treat?: 'yes' | 'no';
  voided?: 'yes' | 'no';
  waste?: 'yes' | 'no';
  discounted?: 'yes' | 'no';
  /** sold-lines: kalemi ekleyen / silen personel (ad). */
  staff?: string;
  removedBy?: string;
}

interface Scope {
  branches: { id: string; name: string; businessId: string; timezone: string }[];
  branchIds: string[];
  fromDay: string;
  toDay: string;
}

type Row = Record<string, unknown>;
export interface ReportOut {
  report: PaymentReport;
  range: { fromDay: string; toDay: string } | null;
  count: number;
  rows: Row[];
  totals?: Row;
  [k: string]: unknown;
}

const tl = (k: number | null | undefined) => (k === null || k === undefined ? null : Math.round(k) / 100);
const dayOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const todayIn = (tz: string, now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
const validDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const asDate = (d: string) => new Date(`${d}T00:00:00.000Z`);

@Injectable()
export class PosPaymentReportsService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  private async scope(tx: Tx, access: Access, q: PaymentReportQuery, dated = true): Promise<Scope> {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    const where = access.branchWhere(PERM);
    if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    const rows = await tx.branch.findMany({ where, include: { business: { select: { timezone: true } } }, orderBy: { name: 'asc' } });
    let branches = rows.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, timezone: b.timezone ?? b.business.timezone }));
    if (q.businessId) {
      if (!branches.some((b) => b.businessId === q.businessId)) {
        const exists = await tx.business.findUnique({ where: { id: q.businessId }, select: { id: true } });
        if (!exists) throw new NotFoundException('İşletme bulunamadı.');
        if (!access.coversBusiness(PERM, q.businessId)) throw new ForbiddenException('Bu işletmenin satışlarını göremezsiniz.');
      }
      branches = branches.filter((b) => b.businessId === q.businessId);
    }
    if (q.branchId) {
      const one = branches.find((b) => b.id === q.branchId);
      if (!one) {
        const exists = await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } });
        if (!exists) throw new NotFoundException('Şube bulunamadı.');
        throw new ForbiddenException('Bu şubenin satışlarını göremezsiniz.');
      }
      branches = [one];
    }
    const tz = branches[0]?.timezone ?? 'Europe/Istanbul';
    const toDay = q.to ?? todayIn(tz, this.now());
    const fromDay = q.from ?? addDays(toDay, -29);
    if (dated) {
      if (!validDay(fromDay) || !validDay(toDay)) throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
      if (toDay < fromDay) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
      if ((Date.parse(toDay) - Date.parse(fromDay)) / DAY_MS + 1 > MAX_DAYS) throw new BadRequestException(tmsg('Aralık en fazla {MAX_DAYS} gün olabilir.', { MAX_DAYS }));
    }
    return { branches, branchIds: branches.map((b) => b.id), fromDay, toDay };
  }

  private page(q: PaymentReportQuery, exporting: boolean) {
    return exporting ? { skip: 0, take: EXPORT_ROWS } : { skip: q.offset ?? 0, take: q.limit ?? DEFAULT_LIMIT };
  }

  run(access: Access, report: string, q: PaymentReportQuery, exporting = false): Promise<ReportOut> {
    if (!(PAYMENT_REPORTS as string[]).includes(report)) throw new NotFoundException('Rapor bulunamadı.');
    return this.db.run({ accountId: access.accountId }, async (tx) => {
      switch (report as PaymentReport) {
        case 'tips':
          return this.tips(tx, access, q, exporting);
        case 'refunds':
          return this.refunds(tx, access, q, exporting);
        case 'payments':
          return this.payments(tx, access, q, exporting);
        case 'unpaid':
          return this.unpaid(tx, access, q, exporting);
        case 'pending':
          return this.pending(tx, access, q, exporting);
        case 'mismatch-count':
          return this.mismatch(tx, access, q, exporting);
        case 'cash-diffs':
          return this.cashDiffs(tx, access, q, exporting);
        case 'sold-lines':
          return this.soldLines(tx, access, q, exporting);
        case 'daily-methods':
          return this.dailyMethods(tx, access, q);
      }
      // Kalabalık dönemin dosyası beş saniyeyi aşabilir.
    }, { timeoutMs: 30_000 });
  }

  /** CSV dosyası (Türkçe Excel uyumlu). */
  async exportCsv(access: Access, report: string, q: PaymentReportQuery, format: 'csv' | 'xlsx' = 'csv', lang: Lang = 'tr') {
    const out = await this.run(access, report, q, true);
    const columns = out.report === 'daily-methods' ? dailyColumns((out.methods ?? []) as DailyMethod[]) : CSV_COLUMNS[out.report];
    const range = out.range ? `-${out.range.fromDay}_${out.range.toDay}` : '';
    // Her satır kendi şubesinin saatiyle yazılır.
    const ids = [...new Set(out.rows.map((r) => r.branchId as string).filter(Boolean))];
    const branches = ids.length
      ? await this.db.run({ accountId: access.accountId }, (tx) => tx.branch.findMany({ where: { id: { in: ids } }, select: { id: true, timezone: true, business: { select: { timezone: true } } } }))
      : [];
    const zones = new Map(branches.map((b) => [b.id, b.timezone ?? b.business.timezone]));
    const rows = stampDates(out.rows, (r) => zones.get(r.branchId as string) ?? 'Europe/Istanbul');
    return localizedTableFile(lang, format, `pos-${out.report}${range}`, 'Ödeme raporu', columns, rows, { report: out.report, ...out.range, businessId: q.businessId ?? null, branchId: q.branchId ?? null });
  }

  /** Günlük hesap tablosunun ve ödemeler listesinin PDF'i. Ödemeler, listeyle aynı sorgudan ve aynı süzgeçlerle çıkar. */
  async exportPdf(access: Access, report: string, q: PaymentReportQuery, lang: Lang = 'tr') {
    const now = this.now();
    if (report === 'payments') {
      const out = await this.run(access, report, { ...q, offset: 0, limit: PDF_ROWS });
      const scopeLabel = String(out.scopeLabel ?? '');
      const labels = { status: STATUS_LABEL, source: SOURCE_LABEL, match: MATCH_LABEL, kind: PAYMENT_LABEL as Record<string, string> };
      const body = await paymentsPdf(out, q, { scopeLabel, timeZone: String(out.timeZone ?? 'Europe/Istanbul'), now, labels, lang });
      return { body, filename: `odemeler-${fileSlug(scopeLabel)}-${out.range!.fromDay}_${out.range!.toDay}.pdf`, meta: { report, format: 'pdf', ...out.range, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: out.rows.length, count: out.count } };
    }
    if (report !== 'daily-methods') throw new BadRequestException('PDF yalnız günlük hesap tablosu ve ödemeler listesi için hazırlanır.');
    const out = await this.run(access, report, q, true);
    const scopeLabel = String(out.scopeLabel ?? '');
    const body = await dailyMethodsPdf(out, { scopeLabel, timeZone: String(out.timeZone ?? 'Europe/Istanbul'), now, lang });
    return { body, filename: dailyMethodsPdfName(out, scopeLabel), meta: { report, format: 'pdf', ...out.range, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: out.rows.length } };
  }

  private ticketDays(s: Scope): Prisma.PosTicketWhereInput {
    return { branchId: { in: s.branchIds }, businessDate: { gte: asDate(s.fromDay), lte: asDate(s.toDay) } };
  }

  // ---- ödemeler ----

  private async payments(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    const and: Prisma.PosTicketPaymentWhereInput[] = [{ ticket: this.ticketDays(s) }];
    if (q.status) {
      const list = q.status.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
      const bad = list.filter((x) => !(POS_PAYMENT_STATUSES as readonly string[]).includes(x));
      if (bad.length) throw new BadRequestException(tmsg('Bilinmeyen durum: {statuses}', { statuses: bad.join(', ') }));
      and.push({ status: { in: list } });
    }
    if (q.deleted === 'exclude') and.push({ status: { notIn: DELETED } });
    if (q.deleted === 'only') and.push({ status: { in: DELETED } });
    if (q.methodId) and.push({ paymentMethodId: q.methodId });
    if (q.kind) and.push({ kind: q.kind as never });
    if (q.bank) and.push(trContains('bankName', q.bank.trim()));
    if (q.source) and.push({ source: q.source });
    if (q.provider) and.push({ provider: q.provider });
    if (q.offline === 'only') and.push({ offline: true });
    if (q.offline === 'exclude') and.push({ offline: false });
    if (q.match) {
      if (!MATCH_LABEL[q.match]) throw new BadRequestException(tmsg('Bilinmeyen eşleme durumu: {match}', { match: q.match }));
      and.push({ matchStatus: q.match });
    }
    if (q.q?.trim()) {
      const text = q.q.trim();
      const or: Prisma.PosTicketPaymentWhereInput[] = [trContains('authCode', text), trContains('referenceNo', text), { cardLast4: text }];
      if (/^\d{1,9}$/.test(text)) or.push({ ticket: { number: Number(text) } });
      and.push({ OR: or });
    }
    const where: Prisma.PosTicketPaymentWhereInput = { AND: and };
    const [rows, count, byStatus, facets] = await Promise.all([
      tx.posTicketPayment.findMany({
        where,
        include: { ticket: { select: { id: true, number: true, branchId: true, businessDate: true, saleId: true, terminal: { select: { name: true } } } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...this.page(q, exporting),
      }),
      tx.posTicketPayment.count({ where }),
      tx.posTicketPayment.groupBy({ by: ['status'], where, _sum: { amount: true, tip: true }, _count: { _all: true } }),
      // Süzgeç seçenekleri: aralıktaki yöntemler, bankalar, kaynaklar, sağlayıcılar.
      tx.posTicketPayment.findMany({ where: { ticket: this.ticketDays(s) }, distinct: ['paymentMethodId', 'name', 'bankName', 'source', 'provider'], select: { paymentMethodId: true, name: true, kind: true, bankName: true, source: true, provider: true }, take: 500 }),
    ]);
    const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
    const uniq = <T>(xs: T[]) => [...new Set(xs)];
    return {
      report: 'payments',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      timeZone: s.branches[0]?.timezone ?? 'Europe/Istanbul',
      scopeLabel: s.branches.length === 1 ? s.branches[0].name : `${s.branches.length} şube`,
      count,
      rows: rows.map((p) => ({
        id: p.id,
        createdAt: p.createdAt,
        settledAt: p.settledAt,
        businessDate: dayOf(p.ticket.businessDate),
        branchId: p.ticket.branchId,
        branchName: branchName.get(p.ticket.branchId) ?? null,
        ticketId: p.ticket.id,
        ticketNumber: p.ticket.number,
        saleId: p.ticket.saleId,
        methodId: p.paymentMethodId,
        methodName: p.name,
        kind: p.kind,
        kindLabel: labelText(PAYMENT_LABEL[p.kind]) ?? p.kind,
        provider: p.provider,
        mode: p.mode,
        amount: p.amount,
        tip: p.tip,
        tendered: p.tendered,
        change: p.change,
        ...(p.foreignCode ? { foreign: { code: p.foreignCode, amount: p.foreignAmount, rate: Number(p.foreignRate) } } : {}),
        status: p.status,
        statusLabel: labelText(STATUS_LABEL[p.status]) ?? p.status,
        deleted: DELETED.includes(p.status),
        bankName: p.bankName,
        cardLast4: p.cardLast4,
        authCode: p.authCode,
        referenceNo: p.referenceNo,
        source: p.source,
        sourceLabel: labelText(SOURCE_LABEL[p.source]) ?? p.source,
        terminalName: p.source === 'PANEL' ? 'Panel' : (p.ticket.terminal?.name ?? null),
        takenByName: p.takenByName,
        failureCode: p.failureCode,
        failureMessage: p.failureMessage,
        voidedAt: p.voidedAt,
        voidedByName: p.voidedByName,
        voidReason: p.voidReason,
        refundedAmount: p.refundedAmount,
        note: p.note,
        // POS-10b
        offline: p.offline,
        offlineLabel: p.offline ? 'Çevrimdışı' : null,
        clientAt: p.clientAt,
        matchStatus: p.matchStatus,
        matchLabel: p.matchStatus ? (MATCH_LABEL[p.matchStatus] ?? p.matchStatus) : null,
        matchedByName: p.matchedByName,
        matchNote: p.matchNote,
      })),
      totals: Object.fromEntries(byStatus.map((g) => [g.status, { count: g._count._all, amount: g._sum.amount ?? 0, tip: g._sum.tip ?? 0 }])),
      options: {
        statuses: POS_PAYMENT_STATUSES.map((k) => ({ key: k, label: labelText(STATUS_LABEL[k]) })),
        methods: uniq(facets.map((f) => JSON.stringify({ id: f.paymentMethodId, name: f.name, kind: f.kind }))).map((x) => JSON.parse(x) as { id: string | null; name: string; kind: string }),
        banks: uniq(facets.map((f) => f.bankName).filter((x): x is string => !!x)).sort(),
        sources: paymentSources(facets.map((f) => f.source)),
        providers: uniq(facets.map((f) => f.provider).filter((x): x is string => !!x)).sort(),
      },
    };
  }

  // ---- bahşiş ----

  private async tips(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    const [paid, policies] = await Promise.all([
      tx.posTicketPayment.findMany({
        where: { status: { in: TAKEN_STATUSES }, ticket: this.ticketDays(s), ...(q.methodId ? { paymentMethodId: q.methodId } : {}) },
        select: { id: true, amount: true, tip: true, tendered: true, kind: true, name: true, paymentMethodId: true, takenByMembershipId: true, takenByName: true, ticket: { select: { branchId: true, businessDate: true, waiterName: true, waiterMembershipId: true } } },
      }),
      tx.posOpsPolicy.findMany({ where: { businessId: { in: [...new Set(s.branches.map((b) => b.businessId))] } }, select: { businessId: true, tipDistribution: true } }),
    ]);
    const ruleOf = new Map(policies.map((p) => [p.businessId, p.tipDistribution]));
    const branchOf = new Map(s.branches.map((b) => [b.id, b]));
    const ruleFor = (branchId: string) => ruleOf.get(branchOf.get(branchId)?.businessId ?? '') ?? 'TAKER';
    // Üyenin uygulamadan ödediğini kasada kimse almadı: bahşişi adisyonun garsonuna yazılır, havuzda pay almaz.
    const takerOf = (p: (typeof paid)[number]) => (p.takenByMembershipId ? p.takenByName : p.ticket.waiterMembershipId ? p.ticket.waiterName ?? p.takenByName : p.takenByName);
    // Havuz: o gün o şubede ödeme alan personel.
    const takers = new Map<string, Set<string>>();
    for (const p of paid) {
      if (!p.takenByMembershipId) continue;
      const k = `${p.ticket.branchId}|${dayOf(p.ticket.businessDate)}`;
      if (!takers.has(k)) takers.set(k, new Set());
      takers.get(k)!.add(p.takenByName);
    }
    const acc = new Map<string, { businessDate: string | null; branchId: string; staffName: string; methodName: string; kind: string; tip: number; cashPayout: number; count: number }>();
    const add = (day: string | null, branchId: string, staff: string, p: { name: string; kind: string }, tip: number, count: number) => {
      const key = `${day}|${branchId}|${staff}|${p.name}`;
      const r = acc.get(key) ?? { businessDate: day, branchId, staffName: staff, methodName: p.name, kind: p.kind, tip: 0, cashPayout: 0, count: 0 };
      r.tip += tip;
      // Kartla (nakit dışı) alınan bahşiş personele kasadan nakit ödenir.
      if (p.kind !== 'CASH') r.cashPayout += tip;
      r.count += count;
      acc.set(key, r);
    };
    for (const p of paid.filter((x) => x.tip > 0)) {
      const day = dayOf(p.ticket.businessDate);
      const rule = ruleFor(p.ticket.branchId);
      if (rule === 'POOL') {
        const staff = [...(takers.get(`${p.ticket.branchId}|${day}`) ?? new Set([takerOf(p)]))].sort((a, b) => a.localeCompare(b, 'tr'));
        const base = Math.floor(p.tip / staff.length);
        let rest = p.tip - base * staff.length;
        const counted = staff.includes(takerOf(p)) ? takerOf(p) : staff[0];
        for (const name of staff) {
          add(day, p.ticket.branchId, name, p, base + (rest > 0 ? 1 : 0), name === counted ? 1 : 0);
          if (rest > 0) rest--;
        }
      } else if (rule === 'WAITER') {
        add(day, p.ticket.branchId, p.ticket.waiterName ?? p.takenByName, p, p.tip, 1);
      } else add(day, p.ticket.branchId, takerOf(p), p, p.tip, 1);
    }
    const all = [...acc.values()]
      .map((r) => ({ ...r, branchName: branchOf.get(r.branchId)?.name ?? null, rule: ruleFor(r.branchId), ruleLabel: labelText(TIP_RULE_LABEL[ruleFor(r.branchId)]) ?? ruleFor(r.branchId) }))
      .sort((a, b) => (b.businessDate ?? '').localeCompare(a.businessDate ?? '') || a.staffName.localeCompare(b.staffName, 'tr') || a.methodName.localeCompare(b.methodName, 'tr') || (a.branchName ?? '').localeCompare(b.branchName ?? '', 'tr'));
    const byStaff = new Map<string, { staffName: string; tip: number; cashPayout: number }>();
    for (const r of all) {
      const x = byStaff.get(r.staffName) ?? { staffName: r.staffName, tip: 0, cashPayout: 0 };
      x.tip += r.tip;
      x.cashPayout += r.cashPayout;
      byStaff.set(r.staffName, x);
    }
    // Önerilen oranlar işletmeye aittir; birkaç işletme birlikte bakılınca sonucu yazılmaz. Üyenin uygulamadan ödediğinde öneriyi kasa yapmaz.
    const [businessId, ...others] = new Set(s.branches.map((b) => b.businessId));
    let rates: TipRates | null = null;
    if (businessId && !others.length && !exporting) {
      const open = new Set((await tx.posPaymentMethod.findMany({ where: { businessId, allowTip: true }, select: { id: true } })).map((m) => m.id));
      const offered = await offeredRates(tx, businessId, s.branches.map((b) => b.id));
      if (offered) rates = tipRates(paid.filter((p) => p.takenByMembershipId && p.paymentMethodId && open.has(p.paymentMethodId)), offered);
    }
    const { skip, take } = this.page(q, exporting);
    return {
      report: 'tips', rates,
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count: all.length,
      rows: all.slice(skip, skip + take),
      totals: { tip: all.reduce((a, r) => a + r.tip, 0), cashPayout: all.reduce((a, r) => a + r.cashPayout, 0) },
      byStaff: [...byStaff.values()].sort((a, b) => b.tip - a.tip || a.staffName.localeCompare(b.staffName, 'tr')),
      rules: [...new Set(s.branches.map((b) => b.businessId))].map((id) => ({ businessId: id, rule: ruleOf.get(id) ?? 'TAKER', label: labelText(TIP_RULE_LABEL[ruleOf.get(id) ?? 'TAKER']) })),
    };
  }

  // ---- iadeler ----

  private async refunds(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    // Açık adisyon iadesinin satışı yoktur: paranın çıktığı kasanın günündedir.
    const day = Prisma.sql`COALESCE(s.business_date, pos_business_day(r.account_id, r.branch_id, r.created_at AT TIME ZONE 'UTC'))`;
    const base = Prisma.sql`
      FROM pos_refunds r
      JOIN pos_tickets t ON t.id = r.ticket_id
      JOIN branches br ON br.id = r.branch_id
      LEFT JOIN sales s ON s.id = r.sale_id
      LEFT JOIN pos_approvals a ON a.id = r.approval_id
      WHERE r.branch_id = ANY(${s.branchIds}::uuid[])
        AND (r.sale_id IS NOT NULL OR (r.kind = ${OPEN_RETURN} AND NOT r.payments @> '[{"status":"PENDING"}]'::jsonb AND NOT r.payments @> '[{"status":"FAILED"}]'::jsonb))
        AND ${day} BETWEEN ${s.fromDay}::date AND ${s.toDay}::date`;
    const { skip, take } = this.page(q, exporting);
    const [rows, totals] = await Promise.all([
      tx.$queryRaw<Row[]>(Prisma.sql`
        SELECT r.id, r.created_at, r.ticket_id, t.number AS ticket_number, t.sale_id AS ticket_sale_id, r.sale_id, r.seq, r.kind, r.amount, r.payments, r.lines,
          r.reason, r.note, r.by_name, r.restock AS restock_requested,
          -- Seçim değil sonuç: iade fişi stoğa net giriş yazdı mı (eski kayıtlarda ayar kapalıysa yazmamıştır).
          EXISTS (SELECT 1 FROM stock_movements m WHERE m.account_id = r.account_id AND m.source_type = 'SALE' AND m.source_id = r.sale_id
            GROUP BY m.warehouse_id, m.product_id HAVING SUM(m.quantity) > 0) AS restock,
          br.id AS branch_id, br.name AS branch_name, a.approver_name,
          to_char(${day}, 'YYYY-MM-DD') AS business_date
        ${base}
        ORDER BY r.created_at DESC, r.id
        LIMIT ${take} OFFSET ${skip}`),
      tx.$queryRaw<{ n: number; amount: number }[]>(Prisma.sql`SELECT count(*)::int AS n, COALESCE(SUM(r.amount), 0)::float8 AS amount ${base}`),
    ]);
    const byMethodTotal = new Map<string, number>();
    const out = rows.map((r) => {
      const pays = (Array.isArray(r.payments) ? r.payments : []) as { kind?: string; name?: string; amount?: number }[];
      const methods = new Map<string, number>();
      for (const p of pays) {
        const name = p.name ?? (p.kind ? (PAYMENT_LABEL as Record<string, string>)[p.kind] : null) ?? 'Diğer';
        methods.set(name, (methods.get(name) ?? 0) + (p.amount ?? 0));
        byMethodTotal.set(name, (byMethodTotal.get(name) ?? 0) + (p.amount ?? 0));
      }
      const lines = (Array.isArray(r.lines) ? r.lines : []) as { name?: string; quantity?: number; service?: number }[];
      return {
        id: r.id,
        createdAt: r.created_at,
        businessDate: r.business_date,
        branchId: r.branch_id,
        branchName: r.branch_name,
        ticketId: r.ticket_id,
        ticketNumber: r.ticket_number,
        ticketSaleId: r.ticket_sale_id,
        saleId: r.sale_id,
        seq: r.seq,
        kind: r.kind,
        kindLabel: r.kind === OPEN_RETURN ? 'Açık adisyon iadesi' : r.kind === LOOSE_REFUND ? 'Fişsiz iade' : r.kind === 'FULL' ? 'Tam iade' : 'Kısmi iade',
        amount: r.amount,
        methods: [...methods].map(([name, amount]) => ({ name, amount })),
        lines: lines.map((l) => ({ name: l.name ?? '', quantity: Number(l.quantity ?? 0) })),
        reason: r.reason,
        note: r.note,
        byName: r.by_name,
        approverName: r.approver_name ?? null,
        /** Stoğa gerçekten döndü. */
        restock: r.restock,
        /** Kasada "stoğa geri al" seçilmişti. */
        restockRequested: r.restock_requested,
        service: serviceOf(lines),
      };
    });
    return {
      report: 'refunds',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count: totals[0]?.n ?? 0,
      rows: out,
      totals: { amount: totals[0]?.amount ?? 0 },
      /** Bu sayfadaki iadelerin yöntem dağılımı. */
      byMethod: [...byMethodTotal].map(([name, amount]) => ({ name, amount })),
    };
  }

  // ---- ödenmez ----

  private async unpaid(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    const where: Prisma.PosTicketPaymentWhereInput = { kind: 'UNPAID', status: 'SUCCESS', ticket: this.ticketDays(s) };
    const [rows, count, sum] = await Promise.all([
      tx.posTicketPayment.findMany({
        where,
        include: { ticket: { select: { id: true, number: true, branchId: true, businessDate: true, saleId: true, tableId: true, table: { select: { name: true } } } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...this.page(q, exporting),
      }),
      tx.posTicketPayment.count({ where }),
      tx.posTicketPayment.aggregate({ where, _sum: { amount: true } }),
    ]);
    const approvals = rows.map((r) => r.approvalId).filter((x): x is string => !!x);
    const approverOf = new Map((approvals.length ? await tx.posApproval.findMany({ where: { id: { in: approvals } }, select: { id: true, approverName: true } }) : []).map((a) => [a.id, a.approverName]));
    const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
    return {
      report: 'unpaid',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count,
      rows: rows.map((p) => {
        const items = (Array.isArray(p.allocation) ? p.allocation : []) as { name?: string; amount?: number }[];
        return {
          id: p.id,
          createdAt: p.createdAt,
          businessDate: dayOf(p.ticket.businessDate),
          branchId: p.ticket.branchId,
          branchName: branchName.get(p.ticket.branchId) ?? null,
          ticketId: p.ticket.id,
          ticketNumber: p.ticket.number,
          saleId: p.ticket.saleId,
          tableName: p.ticket.table?.name ?? null,
          /** Liste değeri (kuruş): ödenmez denen tutar; ciroya girmez. */
          amount: p.amount,
          reason: p.reason,
          note: p.note,
          takenByName: p.takenByName,
          approverName: p.approvalId ? (approverOf.get(p.approvalId) ?? null) : null,
          items: items.map((i) => ({ name: i.name ?? '', amount: i.amount ?? 0 })),
        };
      }),
      totals: { amount: sum._sum.amount ?? 0 },
    };
  }

  // ---- bekleyen ----

  private async pending(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q, false);
    const where: Prisma.PosTicketPaymentWhereInput = { status: { in: ['PENDING', 'PENDING_DEVICE_VOID'] }, ticket: { branchId: { in: s.branchIds } } };
    const [rows, count] = await Promise.all([
      tx.posTicketPayment.findMany({
        where,
        include: { ticket: { select: { id: true, number: true, status: true, branchId: true, table: { select: { name: true } }, terminal: { select: { name: true } } } } },
        orderBy: [{ requestedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        ...this.page(q, exporting),
      }),
      tx.posTicketPayment.count({ where }),
    ]);
    const now = this.now().getTime();
    const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
    return {
      report: 'pending',
      range: null,
      count,
      rows: rows.map((p) => ({
        id: p.id,
        ticketId: p.ticket.id,
        ticketNumber: p.ticket.number,
        ticketStatus: p.ticket.status,
        branchId: p.ticket.branchId,
        branchName: branchName.get(p.ticket.branchId) ?? null,
        tableName: p.ticket.table?.name ?? null,
        methodName: p.name,
        kind: p.kind,
        provider: p.provider,
        amount: p.amount,
        tip: p.tip,
        status: p.status,
        statusLabel: labelText(STATUS_LABEL[p.status]) ?? p.status,
        source: p.source,
        terminalName: p.source === 'PANEL' ? 'Panel' : (p.ticket.terminal?.name ?? null),
        takenByName: p.takenByName,
        requestedAt: p.requestedAt ?? p.createdAt,
        ageSeconds: Math.max(0, Math.round((now - (p.requestedAt ?? p.createdAt).getTime()) / 1000)),
      })),
      totals: { amount: rows.reduce((a, p) => a + p.amount, 0) },
    };
  }

  // ---- POS-10b: kasa farkı ----

  private async cashDiffs(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    // Kasa farkının iş günü yok: kaydın (sunucu) günü şubenin saat diliminde değil, UTC gün sınırıyla süzülür; aralık bir gün geniş tutulur.
    const where: Prisma.PosCashDiffWhereInput = { branchId: { in: s.branchIds }, createdAt: { gte: asDate(addDays(s.fromDay, -1)), lt: asDate(addDays(s.toDay, 2)) } };
    const [rows, count, sums] = await Promise.all([
      tx.posCashDiff.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], ...this.page(q, exporting) }),
      tx.posCashDiff.count({ where }),
      tx.posCashDiff.groupBy({ by: ['resolution'], where, _sum: { amount: true }, _count: { _all: true } }),
    ]);
    const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
    const terminalIds = [...new Set(rows.map((r) => r.terminalId).filter((x): x is string => !!x))];
    const terminals = terminalIds.length ? await tx.posTerminal.findMany({ where: { id: { in: terminalIds } }, select: { id: true, name: true } }) : [];
    const termName = new Map(terminals.map((t) => [t.id, t.name]));
    return {
      report: 'cash-diffs',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count,
      rows: rows.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        clientAt: r.clientAt,
        branchId: r.branchId,
        branchName: branchName.get(r.branchId) ?? null,
        ticketId: r.ticketId,
        ticketNumber: r.ticketNumber,
        amount: r.amount,
        resolution: r.resolution,
        resolutionLabel: labelText(CASH_DIFF_LABEL[r.resolution]) ?? r.resolution,
        reason: r.reason,
        reasonLabel: labelText(CASH_DIFF_REASON_LABEL[r.reason]) ?? r.reason,
        note: r.note,
        staffName: r.staffName,
        terminalName: r.terminalId ? (termName.get(r.terminalId) ?? null) : null,
      })),
      totals: Object.fromEntries(sums.map((g) => [g.resolution, { count: g._count._all, amount: g._sum.amount ?? 0 }])),
    };
  }

  // ---- tutar hatalı ----

  /**
   * Kapanmış adisyonda başarılı ödeme toplamı ≠ adisyon toplamı. Varsayılan
   * eşik 0: kuruş farkı da yakalanır (`tolerance` ile yuvarlama payı verilebilir).
   * Fazla / eksik ödenmiş ayrımı ve süzgeci; satırda masa, kapatan, indirim,
   * servis ve adisyonun bütün ödemeleri (silinenler dahil, durumlarıyla).
   */
  private async mismatch(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    const tol = Math.max(0, Math.trunc(q.tolerance ?? 0));
    const base = Prisma.sql`
      FROM pos_tickets t
      LEFT JOIN LATERAL (SELECT COALESCE(SUM(p.amount), 0)::float8 AS paid FROM pos_ticket_payments p WHERE p.ticket_id = t.id AND p.status IN (${Prisma.join(PAID_STATUSES)})) x ON true
      LEFT JOIN pos_ticket_reviews r ON r.ticket_id = t.id
      WHERE t.status = 'PAID' AND t.branch_id = ANY(${s.branchIds}::uuid[])
        AND t.business_date BETWEEN ${s.fromDay}::date AND ${s.toDay}::date`;
    const bad = Prisma.sql`abs(x.paid - t.total) > ${tol}`;
    // İşaret yalnız işaretlendiği andaki tutarlar hâlâ aynıysa geçerlidir.
    const marked = Prisma.sql`(r.id IS NOT NULL AND r.total_at = t.total AND r.paid_at = x.paid)`;
    const review = q.review === 'open' ? Prisma.sql` AND NOT ${marked}` : q.review === 'marked' ? Prisma.sql` AND ${marked}` : Prisma.empty;
    const side = q.side === 'over' ? Prisma.sql` AND x.paid > t.total` : q.side === 'under' ? Prisma.sql` AND x.paid < t.total` : Prisma.empty;
    const { skip, take } = this.page(q, exporting);
    const [agg, raw] = await Promise.all([
      tx.$queryRaw<{ checked: number; bad: number; over: number; over_amount: number; under: number; under_amount: number; marked: number; reviewed: number; reconciled: number; stale: number }[]>(Prisma.sql`
        SELECT count(*)::int AS checked,
          (count(*) FILTER (WHERE ${bad}))::int AS bad,
          (count(*) FILTER (WHERE ${bad} AND ${marked}))::int AS marked,
          (count(*) FILTER (WHERE ${bad} AND ${marked} AND r.status = 'REVIEWED'))::int AS reviewed,
          (count(*) FILTER (WHERE ${bad} AND ${marked} AND r.status = 'RECONCILED'))::int AS reconciled,
          (count(*) FILTER (WHERE ${bad} AND r.id IS NOT NULL AND NOT ${marked}))::int AS stale,
          (count(*) FILTER (WHERE ${bad} AND x.paid > t.total))::int AS over,
          COALESCE(SUM(x.paid - t.total) FILTER (WHERE ${bad} AND x.paid > t.total), 0)::float8 AS over_amount,
          (count(*) FILTER (WHERE ${bad} AND x.paid < t.total))::int AS under,
          COALESCE(SUM(t.total - x.paid) FILTER (WHERE ${bad} AND x.paid < t.total), 0)::float8 AS under_amount
        ${base}`),
      tx.$queryRaw<{ id: string; paid: number }[]>(Prisma.sql`
        SELECT t.id, x.paid
        ${base} AND ${bad}${side}${review}
        ORDER BY t.closed_at DESC NULLS LAST, t.id
        LIMIT ${take} OFFSET ${skip}`),
    ]);
    const ids = raw.map((r) => r.id);
    const tickets = ids.length
      ? await tx.posTicket.findMany({
          where: { id: { in: ids } },
          select: {
            id: true, number: true, saleId: true, branchId: true, businessDate: true, closedAt: true, closedByName: true, openedByName: true, total: true,
            discountTotal: true, serviceChargeTotal: true, table: { select: { name: true } },
            review: { select: { status: true, note: true, totalAt: true, paidAt: true, reviewedByName: true, reviewedAt: true } },
            payments: { select: { name: true, kind: true, amount: true, status: true, takenByName: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
          },
        })
      : [];
    const byId = new Map(tickets.map((t) => [t.id, t]));
    const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
    const a = agg[0];
    // Sayı, listedeki süzgeçlerle (yön + işaret) aynı kümeyi sayar.
    let count = q.side === 'over' ? (a?.over ?? 0) : q.side === 'under' ? (a?.under ?? 0) : (a?.bad ?? 0);
    if (q.review === 'open' || q.review === 'marked') {
      const c = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n ${base} AND ${bad}${side}${review}`);
      count = c[0]?.n ?? 0;
    }
    return {
      report: 'mismatch-count',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count,
      /** Denetlenen kapanmış POS adisyonu sayısı. */
      checked: a?.checked ?? 0,
      tolerance: tol,
      totals: { over: { count: a?.over ?? 0, amount: a?.over_amount ?? 0 }, under: { count: a?.under ?? 0, amount: a?.under_amount ?? 0 } },
      /** İşaret özeti: geçerli işaretli (incelendi / uzlaştırıldı), işaretten sonra tutarı değişen. */
      reviews: { marked: a?.marked ?? 0, reviewed: a?.reviewed ?? 0, reconciled: a?.reconciled ?? 0, stale: a?.stale ?? 0, open: (a?.bad ?? 0) - (a?.marked ?? 0) },
      canReview: s.branches.some((b) => canReviewBranch(access, b)),
      rows: raw.flatMap((r) => {
        const t = byId.get(r.id);
        if (!t) return [];
        const diff = Number(r.paid) - t.total;
        const sideKey = diff > 0 ? 'OVER' : 'UNDER';
        return [{
          id: t.id,
          ticketId: t.id,
          ticketNumber: t.number,
          saleId: t.saleId,
          branchId: t.branchId,
          branchName: branchName.get(t.branchId) ?? null,
          businessDate: dayOf(t.businessDate),
          closedAt: t.closedAt,
          closedByName: t.closedByName,
          openedByName: t.openedByName,
          tableName: t.table?.name ?? null,
          total: t.total,
          paid: Number(r.paid),
          diff,
          discount: t.discountTotal,
          serviceCharge: t.serviceChargeTotal,
          side: sideKey,
          sideLabel: labelText(MISMATCH_SIDE_LABEL[sideKey]),
          review: t.review
            ? {
                status: t.review.status,
                statusLabel: labelText(REVIEW_LABEL[t.review.status]) ?? t.review.status,
                note: t.review.note,
                byName: t.review.reviewedByName,
                at: t.review.reviewedAt,
                /** İşaretten sonra toplam ya da ödenen değişti: işaret artık geçerli değil. */
                stale: t.review.totalAt !== t.total || t.review.paidAt !== Number(r.paid),
              }
            : null,
          payments: t.payments.map((p) => ({ name: p.name, kind: p.kind, amount: p.amount, status: p.status, statusLabel: labelText(STATUS_LABEL[p.status]) ?? p.status, takenByName: p.takenByName })),
        }];
      }),
    };
  }

  /**
   * Tutar hatalı adisyonu "incelendi" ya da "uzlaştırıldı" olarak işaretler
   * (varsa işareti günceller). Yalnız kapanmış ve şu an tutarı tutmayan adisyon
   * işaretlenir; işaret anındaki toplam ve ödenen saklanır. Uzlaştırmada not
   * zorunludur (ne yapıldığı yazılmalı). İşlem kaydı tutulur.
   */
  async markMismatch(access: Access, ticketId: string, dto: { status: ReviewStatus; note?: string | null }) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    if (!(REVIEW_STATUSES as readonly string[]).includes(dto.status)) throw new BadRequestException('İşaret geçersiz.');
    const note = dto.note?.trim() || null;
    if (dto.status === 'RECONCILED' && !note) throw new BadRequestException('Uzlaştırmada ne yapıldığını not olarak yazın.');
    return this.db.run({ accountId: access.accountId }, async (tx) => {
      const t = await this.reviewTarget(tx, access, ticketId);
      if (t.paid === t.total) throw new ConflictException('Bu adisyonun tutarı artık tutuyor; işarete gerek yok.');
      const byName = (await actorName(tx, access)) || 'Panel';
      const data = { status: dto.status, note, totalAt: t.total, paidAt: t.paid, reviewedById: access.userId ?? null, reviewedByName: byName, reviewedAt: this.now() };
      const prev = await tx.posTicketReview.findUnique({ where: { accountId_ticketId: { accountId: access.accountId, ticketId } } });
      const saved = prev
        ? await tx.posTicketReview.update({ where: { id: prev.id }, data })
        : await tx.posTicketReview.create({ data: { accountId: access.accountId, ticketId, branchId: t.branchId, ...data } });
      await audit(tx, access, {
        action: 'pos.mismatch_reviewed',
        entityType: 'PosTicket',
        entityId: ticketId,
        meta: { ticketNumber: t.number, branchId: t.branchId, status: dto.status, note, total: t.total, paid: t.paid, diff: t.paid - t.total, previous: prev ? { status: prev.status, note: prev.note } : null },
      });
      return { ticketId, status: saved.status, statusLabel: labelText(REVIEW_LABEL[saved.status]), note: saved.note, byName: saved.reviewedByName, at: saved.reviewedAt, stale: false };
    });
  }

  /** İşareti kaldırır (adisyon yeniden "bekleyen" olur); işlem kaydı tutulur. */
  async clearMismatchMark(access: Access, ticketId: string) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    return this.db.run({ accountId: access.accountId }, async (tx) => {
      const t = await this.reviewTarget(tx, access, ticketId);
      const prev = await tx.posTicketReview.findUnique({ where: { accountId_ticketId: { accountId: access.accountId, ticketId } } });
      if (!prev) throw new NotFoundException('Bu adisyonda işaret yok.');
      await tx.posTicketReview.delete({ where: { id: prev.id } });
      await audit(tx, access, {
        action: 'pos.mismatch_review_cleared',
        entityType: 'PosTicket',
        entityId: ticketId,
        meta: { ticketNumber: t.number, branchId: t.branchId, status: prev.status, note: prev.note, reviewedByName: prev.reviewedByName },
      });
      return { ticketId, cleared: true };
    });
  }

  private async reviewTarget(tx: Tx, access: Access, ticketId: string) {
    const t = await tx.posTicket.findUnique({ where: { id: ticketId }, select: { id: true, number: true, status: true, total: true, branchId: true, businessId: true } });
    if (!t || !access.coversBranch(PERM, { id: t.branchId, businessId: t.businessId })) throw new NotFoundException('Adisyon bulunamadı.');
    if (!canReviewBranch(access, { id: t.branchId, businessId: t.businessId })) throw new ForbiddenException('Tutar hatalı adisyonu işaretleme yetkiniz yok.');
    if (t.status !== 'PAID') throw new ConflictException('Yalnız kapanmış adisyon işaretlenebilir.');
    const agg = await tx.posTicketPayment.aggregate({ where: { ticketId, status: { in: [...PAID_STATUSES] } }, _sum: { amount: true } });
    return { ...t, paid: agg._sum.amount ?? 0 };
  }

  // ---- satılan ürünler ----

  /**
   * Kalem kalem satılan ürünler (Kardo "Satılan Ürünler"in karşılığı, daha
   * fazlasıyla): ikram / iptal / atık / indirim evet-hayır süzgeçleri, ekleyen
   * ve silen personel, ürün adı araması; satırda seçenekler, brüt, kalem
   * indirimi (adisyonun fiyatlamasıyla, fişle aynı kuruş), net, sebepler.
   * Hiç gönderilmeden silinen taslak kalemler (DRAFT) satış sayılmaz, gösterilmez.
   */
  private async soldLines(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    const ticket: Prisma.PosTicketWhereInput = { ...this.ticketDays(s), status: { not: 'MERGED' } };
    const base: Prisma.PosTicketLineWhereInput[] = [{ parentLineId: null, ticket }, { OR: [{ removeKind: null }, { removeKind: { not: 'DRAFT' } }] }];
    const and: Prisma.PosTicketLineWhereInput[] = [...base];
    const voided: Prisma.PosTicketLineWhereInput = { removeKind: 'VOID', removedAt: { not: null } };
    const wasted: Prisma.PosTicketLineWhereInput = { removeKind: 'WASTE', removedAt: { not: null } };
    const discounted: Prisma.PosTicketLineWhereInput = { OR: [{ discountType: { not: null } }, { promoDiscount: { gt: 0 } }] };
    if (q.treat === 'yes') and.push({ treat: true });
    if (q.treat === 'no') and.push({ treat: false });
    if (q.voided === 'yes') and.push(voided);
    if (q.voided === 'no') and.push({ NOT: voided });
    if (q.waste === 'yes') and.push(wasted);
    if (q.waste === 'no') and.push({ NOT: wasted });
    if (q.discounted === 'yes') and.push(discounted);
    if (q.discounted === 'no') and.push({ discountType: null, promoDiscount: 0 });
    if (q.staff?.trim()) and.push({ addedByName: q.staff.trim() });
    if (q.removedBy?.trim()) and.push({ removedByName: q.removedBy.trim() });
    if (q.q?.trim()) and.push({ OR: [trContains('name', q.q.trim()), trContains('code', q.q.trim())] });
    const where: Prisma.PosTicketLineWhereInput = { AND: and };
    const sumOf = (extra: Prisma.PosTicketLineWhereInput) => tx.posTicketLine.aggregate({ where: { AND: [...and, extra] }, _sum: { total: true }, _count: { _all: true } });
    const [rows, count, all, treat, voids, waste, staffOpts, removerOpts] = await Promise.all([
      tx.posTicketLine.findMany({
        where,
        include: { ticket: { select: { id: true, number: true, saleId: true, branchId: true, businessDate: true, status: true, table: { select: { name: true } } } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...this.page(q, exporting),
      }),
      tx.posTicketLine.count({ where }),
      tx.posTicketLine.aggregate({ where, _sum: { total: true, quantity: true } }),
      sumOf({ treat: true }),
      sumOf(voided),
      sumOf(wasted),
      tx.posTicketLine.findMany({ where: { AND: base }, distinct: ['addedByName'], select: { addedByName: true }, take: 300 }),
      tx.posTicketLine.findMany({ where: { AND: [...base, { removedByName: { not: null } }] }, distinct: ['removedByName'], select: { removedByName: true }, take: 300 }),
    ]);
    // Kalem indirimi ve seçenekler: sayfadaki adisyonların bütün kalemleriyle fiyatlama.
    const ticketIds = [...new Set(rows.map((r) => r.ticketId))];
    const [ticketsFull, kids] = ticketIds.length
      ? await Promise.all([
          tx.posTicket.findMany({
            where: { id: { in: ticketIds } },
            select: { id: true, discountType: true, discountValue: true, discountMaxAmount: true, extraDiscounts: true, serviceChargeType: true, serviceChargeValue: true, guestCount: true, promoDiscount: true, lines: { select: { id: true, kind: true, parentLineId: true, unitPrice: true, quantity: true, taxRateBp: true, treat: true, discountType: true, discountValue: true, discountMaxAmount: true, promoDiscount: true, removedAt: true } } },
          }),
          tx.posTicketLine.findMany({ where: { parentLineId: { in: rows.map((r) => r.id) } }, select: { parentLineId: true, name: true, removedAt: true }, orderBy: { sortOrder: 'asc' } }),
        ])
      : [[], []];
    const tops = new Map<string, { lineDiscount: number; promo: number; net: number }>();
    for (const t of ticketsFull) {
      const p = priceOf(t);
      for (const [id, v] of p.tops) tops.set(id, v);
    }
    const optionsOf = new Map<string, string[]>();
    for (const k of kids) if (!k.removedAt && k.parentLineId) optionsOf.set(k.parentLineId, [...(optionsOf.get(k.parentLineId) ?? []), k.name]);
    const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
    return {
      report: 'sold-lines',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count,
      rows: rows.map((l) => {
        const state = l.removedAt && l.removeKind === 'VOID' ? 'VOID' : l.removedAt && l.removeKind === 'WASTE' ? 'WASTE' : l.treat ? 'TREAT' : 'SOLD';
        const priced = tops.get(l.id);
        const discount = state === 'SOLD' && priced ? priced.lineDiscount + priced.promo : 0;
        return {
          id: l.id,
          createdAt: l.createdAt,
          businessDate: dayOf(l.ticket.businessDate),
          branchId: l.ticket.branchId,
          branchName: branchName.get(l.ticket.branchId) ?? null,
          ticketId: l.ticket.id,
          ticketNumber: l.ticket.number,
          saleId: l.ticket.saleId,
          ticketStatus: l.ticket.status,
          tableName: l.ticket.table?.name ?? null,
          name: l.name,
          code: l.code,
          categoryName: l.categoryName,
          options: optionsOf.get(l.id) ?? [],
          quantity: Number(l.quantity),
          unitPrice: l.unitPrice,
          /** İndirim ve ikram öncesi (kuruş). */
          amount: l.total,
          discount,
          /** Müşteriden alınan kalem payı (adisyon indirimi hariç); ikram, iptal ve atıkta 0. */
          net: state === 'SOLD' ? Math.max(0, l.total - discount) : 0,
          state,
          stateLabel: labelText(LINE_STATE_LABEL[state]),
          note: l.note,
          discountReason: l.discountReason ?? l.promoName ?? null,
          discountName: l.discountName,
          treatReason: l.treatReason,
          removeReason: l.removeReason,
          reason: state === 'VOID' || state === 'WASTE' ? l.removeReason : state === 'TREAT' ? l.treatReason : discount > 0 ? (l.discountReason ?? l.promoName ?? l.discountName) : null,
          addedByName: l.addedByName,
          removedByName: l.removedByName,
          removedAt: l.removedAt,
        };
      }),
      totals: {
        count,
        quantity: Number(all._sum.quantity ?? 0),
        amount: all._sum.total ?? 0,
        treat: { count: treat._count._all, amount: treat._sum.total ?? 0 },
        voided: { count: voids._count._all, amount: voids._sum.total ?? 0 },
        waste: { count: waste._count._all, amount: waste._sum.total ?? 0 },
      },
      options: {
        staff: staffOpts.map((x) => x.addedByName).filter(Boolean).sort((a, b) => a.localeCompare(b, 'tr')),
        removers: removerOpts.map((x) => x.removedByName).filter((x): x is string => !!x).sort((a, b) => a.localeCompare(b, 'tr')),
      },
    };
  }

  // ---- günlük hesap (gün × ödeme yöntemi) ----

  /**
   * İş günü başına: adisyon sayısı, satış, ödeme yöntemleri sütunları (iadeler
   * düşülmüş), tahsilat (ödenmez hariç), KDV, KDV hariç, indirim, ikram, servis,
   * iptal edilen ve atık kalem tutarları. Alt satırda toplam ve yöntem payı.
   * Hücreler panelde o günün o yönteme süzülmüş ödeme listesine iner.
   */
  private async dailyMethods(tx: Tx, access: Access, q: PaymentReportQuery): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    const inRange = Prisma.sql`t.branch_id = ANY(${s.branchIds}::uuid[]) AND t.business_date BETWEEN ${s.fromDay}::date AND ${s.toDay}::date`;
    const [tickets, taken, removed, open, loose] = await Promise.all([
      tx.$queryRaw<{ d: string; n: number; total: number; tax: number; discount: number; treat: number; service: number; refunded: number }[]>(Prisma.sql`
        SELECT to_char(t.business_date, 'YYYY-MM-DD') AS d, count(*)::int AS n, COALESCE(SUM(t.total), 0)::float8 AS total, COALESCE(SUM(t.tax_total), 0)::float8 AS tax,
          COALESCE(SUM(t.discount_total), 0)::float8 AS discount, COALESCE(SUM(t.treat_total), 0)::float8 AS treat, COALESCE(SUM(t.service_charge_total), 0)::float8 AS service,
          COALESCE(SUM(t.refunded_total), 0)::float8 AS refunded
        FROM pos_tickets t WHERE t.status = 'PAID' AND ${inRange}
        GROUP BY 1 ORDER BY 1 DESC`),
      tx.$queryRaw<{ d: string; method_id: string | null; name: string; kind: string; amount: number; n: number }[]>(Prisma.sql`
        SELECT to_char(t.business_date, 'YYYY-MM-DD') AS d, p.payment_method_id AS method_id, p.name, p.kind::text AS kind,
          COALESCE(SUM(p.amount - COALESCE(p.refunded_amount, 0)), 0)::float8 AS amount, count(*)::int AS n
        FROM pos_ticket_payments p JOIN pos_tickets t ON t.id = p.ticket_id
        WHERE p.status IN (${Prisma.join(PAID_STATUSES)}) AND ${inRange}
        GROUP BY 1, 2, 3, 4`),
      tx.$queryRaw<{ d: string; voided: number; waste: number }[]>(Prisma.sql`
        SELECT to_char(t.business_date, 'YYYY-MM-DD') AS d,
          COALESCE(SUM(l.total) FILTER (WHERE l.remove_kind = 'VOID'), 0)::float8 AS voided,
          COALESCE(SUM(l.total) FILTER (WHERE l.remove_kind = 'WASTE'), 0)::float8 AS waste
        FROM pos_ticket_lines l JOIN pos_tickets t ON t.id = l.ticket_id
        WHERE l.parent_line_id IS NULL AND l.removed_at IS NOT NULL AND t.status <> 'MERGED' AND ${inRange}
        GROUP BY 1`),
      tx.posTicket.count({ where: { branchId: { in: s.branchIds }, status: 'OPEN' } }),
      // Fişsiz iadenin düşülecek ödemesi yoktur: yapıldığı günün yönteminden çıkar.
      tx.$queryRaw<{ d: string; method_id: string | null; name: string; kind: string; amount: number; n: number }[]>(Prisma.sql`
        SELECT to_char(x.business_date, 'YYYY-MM-DD') AS d, q->>'methodId' AS method_id, q->>'name' AS name, q->>'kind' AS kind, -SUM((q->>'amount')::int)::float8 AS amount, 0 AS n
        FROM pos_refunds r JOIN sales x ON x.id = r.sale_id AND x.branch_id = r.branch_id, jsonb_array_elements(r.payments) q
        WHERE r.kind = ${LOOSE_REFUND} AND r.branch_id = ANY(${s.branchIds}::uuid[]) AND x.business_date BETWEEN ${s.fromDay}::date AND ${s.toDay}::date
        GROUP BY 1, 2, 3, 4`),
    ]);
    const pays = [...taken, ...loose];
    // Yöntem sütunları: aynı yöntem kimliği bir sütun; kimliksizler adıyla.
    const methodKey = (p: { method_id: string | null; name: string }) => p.method_id ?? `ad:${p.name}`;
    const methods = new Map<string, DailyMethod>();
    for (const p of pays) {
      const key = methodKey(p);
      const m = methods.get(key) ?? { key, methodId: p.method_id, name: p.name, kind: p.kind, amount: 0, count: 0, share: 0, unpaid: p.kind === 'UNPAID' };
      m.amount += Number(p.amount);
      m.count += Number(p.n);
      methods.set(key, m);
    }
    const days = new Map<string, Row & { methods: Record<string, number> }>();
    const dayRow = (d: string) => {
      let r = days.get(d);
      if (!r) {
        r = { businessDate: d, ticketCount: 0, sales: 0, collected: 0, unpaid: 0, tax: 0, net: 0, discount: 0, treat: 0, serviceCharge: 0, refunded: 0, voided: 0, waste: 0, methods: {} };
        days.set(d, r);
      }
      return r;
    };
    for (const t of tickets) {
      const r = dayRow(t.d);
      Object.assign(r, { ticketCount: Number(t.n), sales: Number(t.total), tax: Number(t.tax), net: Number(t.total) - Number(t.tax), discount: Number(t.discount), treat: Number(t.treat), serviceCharge: Number(t.service), refunded: Number(t.refunded) });
    }
    for (const p of pays) {
      const r = dayRow(p.d);
      const key = methodKey(p);
      r.methods[key] = (r.methods[key] ?? 0) + Number(p.amount);
      if (p.kind === 'UNPAID') r.unpaid = Number(r.unpaid) + Number(p.amount);
      else r.collected = Number(r.collected) + Number(p.amount);
    }
    for (const x of loose) dayRow(x.d).refunded = Number(dayRow(x.d).refunded) - Number(x.amount);
    for (const x of removed) Object.assign(dayRow(x.d), { voided: Number(x.voided), waste: Number(x.waste) });
    const rows = [...days.values()].sort((a, b) => String(b.businessDate).localeCompare(String(a.businessDate)));
    const sum = (k: string) => rows.reduce((acc, r) => acc + Number(r[k] ?? 0), 0);
    const collected = sum('collected');
    const list = [...methods.values()]
      .map((m) => ({ ...m, share: m.unpaid || collected <= 0 ? 0 : Math.round((m.amount * 1000) / collected) / 10 }))
      .sort((a, b) => Number(a.unpaid) - Number(b.unpaid) || b.amount - a.amount || a.name.localeCompare(b.name, 'tr'));
    return {
      report: 'daily-methods',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count: rows.length,
      rows,
      methods: list,
      totals: Object.fromEntries(['ticketCount', 'sales', 'collected', 'unpaid', 'tax', 'net', 'discount', 'treat', 'serviceCharge', 'refunded', 'voided', 'waste'].map((k) => [k, sum(k)])),
      /** Şu an açık (kapanmamış) adisyon sayısı: iş gününe henüz yazılmadılar. */
      openTickets: open,
      /** PDF başlığı için: tek şubeyse adı, değilse şube sayısı. */
      scopeLabel: s.branches.length === 1 ? s.branches[0].name : `${s.branches.length} şube`,
      timeZone: s.branches[0]?.timezone ?? 'Europe/Istanbul',
    };
  }
}

export interface DailyMethod {
  key: string;
  methodId: string | null;
  name: string;
  kind: string;
  amount: number;
  count: number;
  /** Tahsilattaki payı (yüzde, bir ondalık); ödenmezde 0. */
  share: number;
  unpaid: boolean;
}

/** Günlük hesap dışa aktarımı: sabit sütunların arasına dönemin yöntemleri. */
export function dailyColumns(methods: DailyMethod[]): CsvColumn<Row>[] {
  return [
    { header: 'İş günü', value: str('businessDate') },
    { header: 'Adisyon', value: str('ticketCount') },
    { header: 'Satış (TL)', value: money('sales') },
    ...methods.map((m) => ({ header: `${m.name} (TL)`, value: (r: Row) => tl(((r.methods ?? {}) as Record<string, number>)[m.key] ?? 0) })),
    { header: 'Tahsilat (TL)', value: money('collected') },
    { header: 'KDV (TL)', value: money('tax') },
    { header: 'KDV hariç (TL)', value: money('net') },
    { header: 'İndirim (TL)', value: money('discount') },
    { header: 'İkram (TL)', value: money('treat') },
    { header: 'Servis (TL)', value: money('serviceCharge') },
    { header: 'İade (TL)', value: money('refunded') },
    { header: 'İptal edilen kalem (TL)', value: money('voided') },
    { header: 'Atık (TL)', value: money('waste') },
  ];
}

const money = (k: string) => (r: Row) => tl(r[k] as number);
const str = (k: string) => (r: Row) => (r[k] ?? '') as string | number;

export const CSV_COLUMNS: Record<Exclude<PaymentReport, 'daily-methods'>, CsvColumn<Row>[]> = {
  'sold-lines': [
    { header: 'Eklenme', value: str('createdAt') },
    { header: 'İş günü', value: str('businessDate') },
    { header: 'Şube', value: str('branchName') },
    { header: 'Fiş no', value: str('ticketNumber') },
    { header: 'Masa', value: str('tableName') },
    { header: 'Ürün', value: str('name') },
    { header: 'Kategori', value: str('categoryName') },
    { header: 'Seçenekler', value: (r) => ((r.options as string[]) ?? []).join(', ') },
    { header: 'Adet', value: (r) => String(r.quantity ?? '').replace('.', ',') },
    { header: 'Birim fiyat (TL)', value: money('unitPrice') },
    { header: 'Tutar (TL)', value: money('amount') },
    { header: 'İndirim (TL)', value: money('discount') },
    { header: 'Net (TL)', value: money('net') },
    { header: 'Durum', value: str('stateLabel') },
    { header: 'Sebep', value: str('reason') },
    { header: 'Not', value: str('note') },
    { header: 'Ekleyen', value: str('addedByName') },
    { header: 'Silen', value: str('removedByName') },
  ],
  payments: [
    { header: 'Tarih', value: str('createdAt') },
    { header: 'İş günü', value: str('businessDate') },
    { header: 'Şube', value: str('branchName') },
    { header: 'Fiş no', value: str('ticketNumber') },
    { header: 'Ödeme yöntemi', value: str('methodName') },
    { header: 'Tür', value: str('kindLabel') },
    { header: 'Sağlayıcı', value: str('provider') },
    { header: 'Tutar (TL)', value: money('amount') },
    { header: 'Bahşiş (TL)', value: money('tip') },
    { header: 'Durum', value: str('statusLabel') },
    { header: 'Banka', value: str('bankName') },
    { header: 'Kart son 4', value: str('cardLast4') },
    { header: 'Yetki kodu', value: str('authCode') },
    { header: 'Referans', value: str('referenceNo') },
    { header: 'Kaynak', value: str('sourceLabel') },
    { header: 'Terminal', value: str('terminalName') },
    { header: 'Alan', value: str('takenByName') },
    { header: 'Hata', value: str('failureMessage') },
    { header: 'Silen', value: str('voidedByName') },
    { header: 'Silme sebebi', value: str('voidReason') },
    { header: 'Çevrimdışı', value: (r) => (r.offline ? 'Evet' : '') },
    { header: 'Kart eşleme', value: str('matchLabel') },
  ],
  'cash-diffs': [
    { header: 'Kayıt', value: str('createdAt') },
    { header: 'Cihaz saati', value: str('clientAt') },
    { header: 'Şube', value: str('branchName') },
    { header: 'Fiş no', value: str('ticketNumber') },
    { header: 'Tutar (TL)', value: money('amount') },
    { header: 'Karar', value: str('resolutionLabel') },
    { header: 'Neden', value: str('reasonLabel') },
    { header: 'Açıklama', value: str('note') },
    { header: 'Personel', value: str('staffName') },
    { header: 'Terminal', value: str('terminalName') },
  ],
  tips: [
    { header: 'İş günü', value: str('businessDate') },
    { header: 'Şube', value: str('branchName') },
    { header: 'Personel', value: str('staffName') },
    { header: 'Ödeme yöntemi', value: str('methodName') },
    { header: 'Bahşiş (TL)', value: money('tip') },
    { header: 'Kasadan nakit ödenecek (TL)', value: money('cashPayout') },
    { header: 'Ödeme sayısı', value: str('count') },
    { header: 'Dağıtım kuralı', value: str('ruleLabel') },
  ],
  refunds: [
    { header: 'Tarih', value: str('createdAt') },
    { header: 'İş günü', value: str('businessDate') },
    { header: 'Şube', value: str('branchName') },
    { header: 'Fiş no', value: str('ticketNumber') },
    { header: 'Tür', value: str('kindLabel') },
    { header: 'Tutar (TL)', value: money('amount') },
    { header: 'Yöntemler', value: (r) => ((r.methods as { name: string; amount: number }[]) ?? []).map((m) => `${m.name} ${(m.amount / 100).toFixed(2).replace('.', ',')}`).join(', ') },
    { header: 'Kalemler', value: (r) => ((r.lines as { name: string; quantity: number }[]) ?? []).map((l) => `${l.quantity} × ${l.name}`).join(', ') },
    { header: 'Sebep', value: str('reason') },
    { header: 'Açıklama', value: str('note') },
    { header: 'Yapan', value: str('byName') },
    { header: 'Onaylayan', value: str('approverName') },
    { header: 'Stoğa döndü', value: (r) => !!r.restock },
  ],
  unpaid: [
    { header: 'Tarih', value: str('createdAt') },
    { header: 'İş günü', value: str('businessDate') },
    { header: 'Şube', value: str('branchName') },
    { header: 'Fiş no', value: str('ticketNumber') },
    { header: 'Masa', value: str('tableName') },
    { header: 'Liste değeri (TL)', value: money('amount') },
    { header: 'Sebep', value: str('reason') },
    { header: 'Açıklama', value: str('note') },
    { header: 'Yapan', value: str('takenByName') },
    { header: 'Onaylayan', value: str('approverName') },
    { header: 'Kalemler', value: (r) => ((r.items as { name: string }[]) ?? []).map((i) => i.name).join(', ') },
  ],
  pending: [
    { header: 'İstek', value: str('requestedAt') },
    { header: 'Şube', value: str('branchName') },
    { header: 'Fiş no', value: str('ticketNumber') },
    { header: 'Masa', value: str('tableName') },
    { header: 'Ödeme yöntemi', value: str('methodName') },
    { header: 'Tutar (TL)', value: money('amount') },
    { header: 'Durum', value: str('statusLabel') },
    { header: 'Terminal', value: str('terminalName') },
    { header: 'Alan', value: str('takenByName') },
    { header: 'Bekleme (sn)', value: str('ageSeconds') },
  ],
  'mismatch-count': [
    { header: 'İş günü', value: str('businessDate') },
    { header: 'Şube', value: str('branchName') },
    { header: 'Fiş no', value: str('ticketNumber') },
    { header: 'Masa', value: str('tableName') },
    { header: 'Kapanış', value: str('closedAt') },
    { header: 'Kapatan', value: str('closedByName') },
    { header: 'Toplam (TL)', value: money('total') },
    { header: 'Ödenen (TL)', value: money('paid') },
    { header: 'Fark (TL)', value: money('diff') },
    { header: 'Tür', value: str('sideLabel') },
    { header: 'İşaret', value: (r) => { const v = r.review as { statusLabel: string; stale: boolean } | null; return v ? (v.stale ? `${v.statusLabel} (tutar değişti)` : v.statusLabel) : ''; } },
    { header: 'İşaret notu', value: (r) => ((r.review as { note: string | null } | null)?.note ?? '') },
    { header: 'İşaretleyen', value: (r) => ((r.review as { byName: string } | null)?.byName ?? '') },
    { header: 'Ödemeler', value: (r) => ((r.payments as { name: string; amount: number; statusLabel: string }[]) ?? []).map((p) => `${p.name} ${(p.amount / 100).toFixed(2).replace('.', ',')} (${p.statusLabel})`).join(', ') },
  ],
};
