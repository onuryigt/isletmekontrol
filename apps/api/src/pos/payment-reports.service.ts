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
 *  - cash-diffs (POS-10b): çevrimdışı alınıp adisyona işlenemeyen nakit
 *    (kasa farkı: müşteriye iade / kasada fazla).
 * POS-10b: ödemelerde "Çevrimdışı" işareti ve süzgeci (`offline`), kart
 * "sonra eşle" durumu ve süzgeci (`match`).
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { moduleDisabled } from '../modules/errors';
import { tableFile } from '../finance/ledger-common';
import { CsvColumn } from '../reports/csv';
import { PAYMENT_LABEL } from '../sales/normalized';
import { PAID_STATUSES } from './payments';

const PERM = 'SALES_VIEW';
const DAY_MS = 86_400_000;
const MAX_DAYS = 366;
const EXPORT_ROWS = 50_000;
const DEFAULT_LIMIT = 100;

export const POS_PAYMENT_STATUSES = ['PENDING', 'SUCCESS', 'FAILED', 'VOIDED', 'PENDING_DEVICE_VOID'] as const;
export const STATUS_LABEL: Record<string, string> = { PENDING: 'Bekliyor', SUCCESS: 'Başarılı', FAILED: 'Başarısız', VOIDED: 'Silindi', PENDING_DEVICE_VOID: 'Cihazda iptal bekleniyor' };
export const SOURCE_LABEL: Record<string, string> = { TERMINAL: 'POS cihazı', QR: 'QR ödeme', ECR: 'Yazarkasa (ÖKC)', MANUAL: 'Kullanıcı', PANEL: 'Panel', TSM: 'TSM' };
export function paymentSources(keys: string[]) {
  return [...new Set(['TERMINAL', 'QR', 'TSM', 'MANUAL', ...keys])].map(key => ({ key, label: SOURCE_LABEL[key] ?? key }));
}
export const TIP_RULE_LABEL: Record<string, string> = { TAKER: 'Ödemeyi alan personel', WAITER: 'Masanın garsonu', POOL: 'Havuz (o gün ödeme alanlara eşit)' };
const DELETED = ['VOIDED'];

export type PaymentReport = 'tips' | 'refunds' | 'payments' | 'unpaid' | 'pending' | 'mismatch-count' | 'cash-diffs';
export const PAYMENT_REPORTS: PaymentReport[] = ['tips', 'refunds', 'payments', 'unpaid', 'pending', 'mismatch-count', 'cash-diffs'];
/** POS-10b: kart "sonra eşle" durumları. */
export const MATCH_LABEL: Record<string, string> = { UNMATCHED: 'Eşlenecek', MATCHED: 'Eşlendi', NOT_FOUND: 'Cihazda bulunamadı' };
export const CASH_DIFF_LABEL: Record<string, string> = { REFUNDED: 'Müşteriye iade edildi', KEPT: 'Kasada fazla' };
export const CASH_DIFF_REASON_LABEL: Record<string, string> = { TICKET_CLOSED: 'Adisyon başka cihazda kapandı', AMOUNT_CHANGED: 'Tutar başka cihazda değişti', OVERPAID: 'Alınan, kalandan fazla', UNAUTHORIZED: 'Ödeme alma yetkisi yok (yetki kontrolü gerekli)', DAY_CLOSED: 'İş günü kapanmış', DRAWER_REQUIRED: 'Kasa oturumu kapalıydı (kasaya işlenmeli)', REJECTED: 'Sunucu ödemeyi kabul etmedi' };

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
      if ((Date.parse(toDay) - Date.parse(fromDay)) / DAY_MS + 1 > MAX_DAYS) throw new BadRequestException(`Aralık en fazla ${MAX_DAYS} gün olabilir.`);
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
      }
    });
  }

  /** CSV dosyası (Türkçe Excel uyumlu). */
  async exportCsv(access: Access, report: string, q: PaymentReportQuery, format: 'csv' | 'xlsx' = 'csv') {
    const out = await this.run(access, report, q, true);
    const columns = CSV_COLUMNS[out.report];
    const range = out.range ? `-${out.range.fromDay}_${out.range.toDay}` : '';
    return tableFile(format, `pos-${out.report}${range}`, 'Ödeme raporu', columns, out.rows, { report: out.report, ...out.range, businessId: q.businessId ?? null, branchId: q.branchId ?? null });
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
      if (bad.length) throw new BadRequestException(`Bilinmeyen durum: ${bad.join(', ')}`);
      and.push({ status: { in: list } });
    }
    if (q.deleted === 'exclude') and.push({ status: { notIn: DELETED } });
    if (q.deleted === 'only') and.push({ status: { in: DELETED } });
    if (q.methodId) and.push({ paymentMethodId: q.methodId });
    if (q.kind) and.push({ kind: q.kind as never });
    if (q.bank) and.push({ bankName: { contains: q.bank.trim(), mode: 'insensitive' } });
    if (q.source) and.push({ source: q.source });
    if (q.provider) and.push({ provider: q.provider });
    if (q.offline === 'only') and.push({ offline: true });
    if (q.offline === 'exclude') and.push({ offline: false });
    if (q.match) {
      if (!MATCH_LABEL[q.match]) throw new BadRequestException(`Bilinmeyen eşleme durumu: ${q.match}`);
      and.push({ matchStatus: q.match });
    }
    if (q.q?.trim()) {
      const text = q.q.trim();
      const or: Prisma.PosTicketPaymentWhereInput[] = [{ authCode: { contains: text, mode: 'insensitive' } }, { referenceNo: { contains: text, mode: 'insensitive' } }, { cardLast4: text }];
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
        kindLabel: PAYMENT_LABEL[p.kind] ?? p.kind,
        provider: p.provider,
        mode: p.mode,
        amount: p.amount,
        tip: p.tip,
        tendered: p.tendered,
        change: p.change,
        status: p.status,
        statusLabel: STATUS_LABEL[p.status] ?? p.status,
        deleted: DELETED.includes(p.status),
        bankName: p.bankName,
        cardLast4: p.cardLast4,
        authCode: p.authCode,
        referenceNo: p.referenceNo,
        source: p.source,
        sourceLabel: SOURCE_LABEL[p.source] ?? p.source,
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
        statuses: POS_PAYMENT_STATUSES.map((k) => ({ key: k, label: STATUS_LABEL[k] })),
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
        where: { status: { in: PAID_STATUSES }, ticket: this.ticketDays(s), ...(q.methodId ? { paymentMethodId: q.methodId } : {}) },
        select: { id: true, tip: true, kind: true, name: true, takenByMembershipId: true, takenByName: true, ticket: { select: { branchId: true, businessDate: true, waiterName: true, waiterMembershipId: true } } },
      }),
      tx.posOpsPolicy.findMany({ where: { businessId: { in: [...new Set(s.branches.map((b) => b.businessId))] } }, select: { businessId: true, tipDistribution: true } }),
    ]);
    const ruleOf = new Map(policies.map((p) => [p.businessId, p.tipDistribution]));
    const branchOf = new Map(s.branches.map((b) => [b.id, b]));
    const ruleFor = (branchId: string) => ruleOf.get(branchOf.get(branchId)?.businessId ?? '') ?? 'TAKER';
    // Havuz: o gün o şubede ödeme alan personel.
    const takers = new Map<string, Set<string>>();
    for (const p of paid) {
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
        const staff = [...(takers.get(`${p.ticket.branchId}|${day}`) ?? new Set([p.takenByName]))].sort((a, b) => a.localeCompare(b, 'tr'));
        const base = Math.floor(p.tip / staff.length);
        let rest = p.tip - base * staff.length;
        for (const name of staff) {
          add(day, p.ticket.branchId, name, p, base + (rest > 0 ? 1 : 0), name === p.takenByName ? 1 : 0);
          if (rest > 0) rest--;
        }
      } else if (rule === 'WAITER') {
        add(day, p.ticket.branchId, p.ticket.waiterName ?? p.takenByName, p, p.tip, 1);
      } else add(day, p.ticket.branchId, p.takenByName, p, p.tip, 1);
    }
    const all = [...acc.values()]
      .map((r) => ({ ...r, branchName: branchOf.get(r.branchId)?.name ?? null, rule: ruleFor(r.branchId), ruleLabel: TIP_RULE_LABEL[ruleFor(r.branchId)] ?? ruleFor(r.branchId) }))
      .sort((a, b) => (b.businessDate ?? '').localeCompare(a.businessDate ?? '') || a.staffName.localeCompare(b.staffName, 'tr') || a.methodName.localeCompare(b.methodName, 'tr'));
    const byStaff = new Map<string, { staffName: string; tip: number; cashPayout: number }>();
    for (const r of all) {
      const x = byStaff.get(r.staffName) ?? { staffName: r.staffName, tip: 0, cashPayout: 0 };
      x.tip += r.tip;
      x.cashPayout += r.cashPayout;
      byStaff.set(r.staffName, x);
    }
    const { skip, take } = this.page(q, exporting);
    return {
      report: 'tips',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count: all.length,
      rows: all.slice(skip, skip + take),
      totals: { tip: all.reduce((a, r) => a + r.tip, 0), cashPayout: all.reduce((a, r) => a + r.cashPayout, 0) },
      byStaff: [...byStaff.values()].sort((a, b) => b.tip - a.tip),
      rules: [...new Set(s.branches.map((b) => b.businessId))].map((id) => ({ businessId: id, rule: ruleOf.get(id) ?? 'TAKER', label: TIP_RULE_LABEL[ruleOf.get(id) ?? 'TAKER'] })),
    };
  }

  // ---- iadeler ----

  private async refunds(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    const base = Prisma.sql`
      FROM pos_refunds r
      JOIN pos_tickets t ON t.id = r.ticket_id
      JOIN branches br ON br.id = r.branch_id
      JOIN businesses b ON b.id = r.business_id
      LEFT JOIN sales s ON s.id = r.sale_id
      LEFT JOIN pos_approvals a ON a.id = r.approval_id
      WHERE r.branch_id = ANY(${s.branchIds}::uuid[])
        AND r.sale_id IS NOT NULL
        AND COALESCE(s.business_date, ((r.created_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone))::date) BETWEEN ${s.fromDay}::date AND ${s.toDay}::date`;
    const { skip, take } = this.page(q, exporting);
    const [rows, totals] = await Promise.all([
      tx.$queryRaw<Row[]>(Prisma.sql`
        SELECT r.id, r.created_at, r.ticket_id, t.number AS ticket_number, t.sale_id AS ticket_sale_id, r.sale_id, r.seq, r.kind, r.amount, r.payments, r.lines,
          r.reason, r.note, r.by_name, r.restock, br.id AS branch_id, br.name AS branch_name, a.approver_name,
          to_char(COALESCE(s.business_date, ((r.created_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone))::date), 'YYYY-MM-DD') AS business_date
        ${base}
        ORDER BY r.created_at DESC, r.id
        LIMIT ${take} OFFSET ${skip}`),
      tx.$queryRaw<{ n: number; amount: number }[]>(Prisma.sql`SELECT count(*)::int AS n, COALESCE(SUM(r.amount), 0)::int AS amount ${base}`),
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
      const lines = (Array.isArray(r.lines) ? r.lines : []) as { name?: string; quantity?: number }[];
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
        kindLabel: r.kind === 'FULL' ? 'Tam iade' : 'Kısmi iade',
        amount: r.amount,
        methods: [...methods].map(([name, amount]) => ({ name, amount })),
        lines: lines.map((l) => ({ name: l.name ?? '', quantity: Number(l.quantity ?? 0) })),
        reason: r.reason,
        note: r.note,
        byName: r.by_name,
        approverName: r.approver_name ?? null,
        restock: r.restock,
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
        orderBy: [{ requestedAt: 'asc' }, { createdAt: 'asc' }],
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
        statusLabel: STATUS_LABEL[p.status] ?? p.status,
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
        resolutionLabel: CASH_DIFF_LABEL[r.resolution] ?? r.resolution,
        reason: r.reason,
        reasonLabel: CASH_DIFF_REASON_LABEL[r.reason] ?? r.reason,
        note: r.note,
        staffName: r.staffName,
        terminalName: r.terminalId ? (termName.get(r.terminalId) ?? null) : null,
      })),
      totals: Object.fromEntries(sums.map((g) => [g.resolution, { count: g._count._all, amount: g._sum.amount ?? 0 }])),
    };
  }

  // ---- tutar hatalı ----

  private async mismatch(tx: Tx, access: Access, q: PaymentReportQuery, exporting: boolean): Promise<ReportOut> {
    const s = await this.scope(tx, access, q);
    const base = Prisma.sql`
      FROM pos_tickets t
      LEFT JOIN LATERAL (SELECT COALESCE(SUM(p.amount), 0)::int AS paid FROM pos_ticket_payments p WHERE p.ticket_id = t.id AND p.status IN (${Prisma.join(PAID_STATUSES)})) x ON true
      WHERE t.status = 'PAID' AND t.branch_id = ANY(${s.branchIds}::uuid[])
        AND t.business_date BETWEEN ${s.fromDay}::date AND ${s.toDay}::date`;
    const { skip, take } = this.page(q, exporting);
    const [agg, rows] = await Promise.all([
      tx.$queryRaw<{ checked: number; bad: number }[]>(Prisma.sql`SELECT count(*)::int AS checked, (count(*) FILTER (WHERE x.paid <> t.total))::int AS bad ${base}`),
      tx.$queryRaw<Row[]>(Prisma.sql`
        SELECT t.id, t.number, t.sale_id, t.branch_id, t.total, x.paid, to_char(t.business_date, 'YYYY-MM-DD') AS business_date, t.closed_at
        ${base} AND x.paid <> t.total
        ORDER BY t.closed_at DESC NULLS LAST, t.id
        LIMIT ${take} OFFSET ${skip}`),
    ]);
    const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
    return {
      report: 'mismatch-count',
      range: { fromDay: s.fromDay, toDay: s.toDay },
      count: agg[0]?.bad ?? 0,
      /** Denetlenen kapanmış POS adisyonu sayısı. */
      checked: agg[0]?.checked ?? 0,
      rows: rows.map((r) => ({
        ticketId: r.id,
        ticketNumber: r.number,
        saleId: r.sale_id,
        branchId: r.branch_id,
        branchName: branchName.get(String(r.branch_id)) ?? null,
        businessDate: r.business_date,
        closedAt: r.closed_at,
        total: r.total,
        paid: r.paid,
        diff: Number(r.paid) - Number(r.total),
      })),
    };
  }
}

const money = (k: string) => (r: Row) => tl(r[k] as number);
const str = (k: string) => (r: Row) => {
  const value = r[k];
  return value instanceof Date ? value.toISOString() : (value ?? '') as string | number;
};

export const CSV_COLUMNS: Record<PaymentReport, CsvColumn<Row>[]> = {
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
    { header: 'Toplam (TL)', value: money('total') },
    { header: 'Ödenen (TL)', value: money('paid') },
    { header: 'Fark (TL)', value: money('diff') },
  ],
};
