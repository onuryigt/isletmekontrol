import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import type { PermissionKey } from '../../access/permissions';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { dayIn } from '../../workforce/dates';
import { actorName, dbDate, requireAny } from '../finance-common';
import { balanceEffect, InvoiceKind, sideOf } from '../ledger';
import { clean, coversAnyBranch, dayOf, LEDGER_READERS, LedgerFile, ledgerScope, paidAmounts, PARTY_WRITERS, tableFile, tl } from '../ledger-common';
import { letterPdf, letterPdfFilename } from './letter-pdf';
import {
  directionOf,
  DIRECTION_LABEL,
  DISPUTE_RAISED_BY_LABEL,
  DISPUTE_STATUS_LABEL,
  disputeAmountError,
  DisputeRaisedBy,
  DisputeStatus,
  INSTALLMENT_STATE_LABEL,
  installmentsError,
  installmentStates,
  LETTER_RESPONSE_LABEL,
  letterDifference,
  letterEmail,
  letterReference,
  LetterResponse,
  mailtoLink,
  MoneyMove,
  PLAN_INTERVAL_LABEL,
  PlanInterval,
  PROMISE_STATE_LABEL,
  promiseStates,
  roundSummary,
  splitInstallments,
} from './party-relations.calc';
import {
  CancelDto,
  CreateDisputeDto,
  CreatePlanDto,
  CreatePromiseDto,
  CreateRoundDto,
  DisputeListQueryDto,
  LetterResponseDto,
  PromiseListQueryDto,
  ResolveDisputeDto,
  RoundListQueryDto,
  UpdateInstallmentsDto,
} from './party-relations.dto';
import { t, type Lang } from '../../i18n/dictionary';
import { accountLanguage } from '../../i18n/language';

type Side = 'PAYABLE' | 'RECEIVABLE';
const SIDE_LABEL: Record<Side, string> = { PAYABLE: 'Borcumuz (tedarikçi hesabı)', RECEIVABLE: 'Alacağımız (müşteri hesabı)' };
/** İtirazı sonuçlandırabilenler (fatura onaylayan ya da finans yöneticisi). */
export const DISPUTE_RESOLVERS = ['INVOICE_APPROVE', 'FINANCE_MANAGE'] as const satisfies readonly PermissionKey[];
const TZ = 'Europe/Istanbul';
const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

const PLAN_INCLUDE = { installments: { orderBy: { seq: 'asc' } } } satisfies Prisma.LedgerPaymentPlanInclude;
type PlanRow = Prisma.LedgerPaymentPlanGetPayload<{ include: typeof PLAN_INCLUDE }>;
type PartyRef = { id: string; businessId: string; name: string; isSupplier: boolean; isCustomer: boolean; email: string | null; taxId: string | null; archivedAt: Date | null };

function promiseView(r: Prisma.LedgerPaymentPromiseGetPayload<object>, s: { collected: number; state: keyof typeof PROMISE_STATE_LABEL; overdue: boolean }, partyName: string | null) {
  return {
    id: r.id,
    partyId: r.partyId,
    partyName,
    side: r.side as Side,
    givenOn: dayOf(r.givenOn),
    promiseDate: dayOf(r.promiseDate),
    amount: r.amount,
    promisedBy: r.promisedBy,
    note: r.note,
    collected: s.collected,
    missing: Math.max(0, r.amount - s.collected),
    state: s.state,
    stateLabel: PROMISE_STATE_LABEL[s.state],
    overdue: s.overdue,
    cancelReason: r.cancelReason,
    cancelledAt: r.cancelledAt,
    cancelledByName: r.cancelledByName,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
  };
}

/**
 * Cari ilişkileri: taksitli ödeme planı, ödeme sözü, cari mutabakat turları
 * ve fatura itirazı. Okuma cari okuma izinleriyle, yazma cari kart yazma
 * izinleriyle; itiraz sonucu fatura onay ya da finans yönetimi izniyle.
 * Plan ve söz durumu, işletmenin bütün şubelerindeki onaylı ödeme ve
 * tahsilatlardan hesaplanır (plan işletme düzeyindedir).
 */
@Injectable()
export class PartyRelationsService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  private today() {
    return dayIn(this.now(), TZ);
  }

  // -------------------------------------------------------------------------
  // Ortak
  // -------------------------------------------------------------------------

  private async party(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[]): Promise<PartyRef> {
    const row = await tx.ledgerParty.findUnique({
      where: { id },
      select: { id: true, businessId: true, name: true, isSupplier: true, isCustomer: true, email: true, taxId: true, archivedAt: true },
    });
    if (!row) throw new NotFoundException('Cari kart bulunamadı.');
    if (!(await coversAnyBranch(tx, access, row.businessId, perms))) throw new ForbiddenException('Bu kart yetki alanınızda değil.');
    return row;
  }

  private sideFor(p: PartyRef, side: Side | undefined): Side {
    const s = side ?? (p.isSupplier ? 'PAYABLE' : 'RECEIVABLE');
    if (s === 'PAYABLE' && !p.isSupplier) throw new BadRequestException('Bu kart tedarikçi değil; borç tarafında kayıt açılamaz.');
    if (s === 'RECEIVABLE' && !p.isCustomer) throw new BadRequestException('Bu kart müşteri değil; alacak tarafında kayıt açılamaz.');
    return s;
  }

  private async businessBranchIds(tx: Tx, businessId: string) {
    return (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
  }

  /** Onaylı ödeme (borç tarafı) ya da tahsilatlar: carinin hesabından kapanan tutarlar. */
  private async moves(tx: Tx, partyIds: string[], side: Side, branchIds: string[], from?: string): Promise<Map<string, MoneyMove[]>> {
    const map = new Map<string, MoneyMove[]>(partyIds.map((id) => [id, []]));
    if (!partyIds.length || !branchIds.length) return map;
    const kind: InvoiceKind = side === 'PAYABLE' ? 'PAYMENT' : 'COLLECTION';
    const rows = await tx.ledgerInvoice.findMany({
      where: { partyId: { in: partyIds }, branchId: { in: branchIds }, deletedAt: null, status: 'APPROVED', kind, ...(from ? { documentDate: { gte: dbDate(from) } } : {}) },
      select: { partyId: true, kind: true, isReturn: true, grandTotal: true, settlementDiscount: true, documentDate: true },
      orderBy: [{ documentDate: 'asc' }, { createdAt: 'asc' }],
      take: 20_000,
    });
    for (const r of rows) {
      map.get(r.partyId!)?.push({ date: dayOf(r.documentDate), amount: -balanceEffect({ kind: r.kind as InvoiceKind, isReturn: r.isReturn, grandTotal: r.grandTotal, settlementDiscount: r.settlementDiscount }) });
    }
    return map;
  }

  /** Kesim tarihindeki (dahil) bakiyeler; yalnız onaylı belgeler, verilen şubeler. */
  private async balancesAt(tx: Tx, partyIds: string[], branchIds: string[], cutoff: string | null) {
    const map = new Map<string, { payable: number; receivable: number }>(partyIds.map((id) => [id, { payable: 0, receivable: 0 }]));
    if (!partyIds.length || !branchIds.length) return map;
    const sums = await tx.ledgerInvoice.groupBy({
      by: ['partyId', 'kind', 'isReturn'],
      where: { partyId: { in: partyIds }, branchId: { in: branchIds }, deletedAt: null, status: 'APPROVED', ...(cutoff ? { documentDate: { lte: dbDate(cutoff) } } : {}) },
      _sum: { grandTotal: true, settlementDiscount: true },
    });
    for (const s of sums) {
      const b = map.get(s.partyId!);
      if (!b) continue;
      const kind = s.kind as InvoiceKind;
      const effect = balanceEffect({ kind, isReturn: s.isReturn, grandTotal: s._sum.grandTotal ?? 0, settlementDiscount: s._sum.settlementDiscount ?? 0 });
      if (sideOf(kind) === 'PAYABLE') b.payable += effect;
      else if (sideOf(kind) === 'RECEIVABLE') b.receivable += effect;
    }
    return map;
  }

  // -------------------------------------------------------------------------
  // Taksitli ödeme planı
  // -------------------------------------------------------------------------

  private planView(p: PlanRow, moves: MoneyMove[], today: string) {
    const list = p.installments.map((i) => ({ dueDate: dayOf(i.dueDate), amount: i.amount }));
    const countFrom = dayOf(p.countFrom);
    const calc = installmentStates(list, moves, countFrom, today);
    const cancelled = p.status === 'CANCELLED';
    return {
      id: p.id,
      partyId: p.partyId,
      side: p.side as Side,
      sideLabel: SIDE_LABEL[p.side as Side],
      title: p.title,
      totalAmount: p.totalAmount,
      countFrom,
      interval: p.interval,
      intervalLabel: p.interval === 'CUSTOM' ? 'Elle düzenlenmiş' : PLAN_INTERVAL_LABEL[p.interval as PlanInterval],
      invoiceIds: (p.invoiceIds as string[] | null) ?? [],
      note: p.note,
      status: p.status as 'ACTIVE' | 'CANCELLED',
      statusLabel: cancelled ? 'İptal edildi' : calc.completed ? 'Tamamlandı' : calc.overdueCount ? 'Gecikmede' : 'Sürüyor',
      cancelReason: p.cancelReason,
      cancelledAt: p.cancelledAt,
      cancelledByName: p.cancelledByName,
      createdByName: p.createdByName,
      createdAt: p.createdAt,
      installments: calc.items.map((i) => ({ ...i, stateLabel: INSTALLMENT_STATE_LABEL[i.state] })),
      paidTotal: calc.paidTotal,
      remaining: calc.remaining,
      overdueAmount: cancelled ? 0 : calc.overdueAmount,
      overdueCount: cancelled ? 0 : calc.overdueCount,
      surplus: calc.surplus,
      next: cancelled ? null : calc.next,
      completed: calc.completed,
    };
  }

  private async plansOf(tx: Tx, partyId: string, businessId: string) {
    const plans = await tx.ledgerPaymentPlan.findMany({ where: { partyId }, include: PLAN_INCLUDE, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 100 });
    const branchIds = await this.businessBranchIds(tx, businessId);
    const today = this.today();
    const bySide = new Map<Side, MoneyMove[]>();
    for (const side of new Set(plans.map((p) => p.side as Side))) bySide.set(side, (await this.moves(tx, [partyId], side, branchIds)).get(partyId) ?? []);
    return plans.map((p) => this.planView(p, bySide.get(p.side as Side) ?? [], today));
  }

  listPlans(access: Access, partyId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const p = await this.party(tx, access, partyId, LEDGER_READERS);
      const items = await this.plansOf(tx, p.id, p.businessId);
      return { items, canManage: await coversAnyBranch(tx, access, p.businessId, PARTY_WRITERS), today: this.today() };
    });
  }

  /** Plan önerisi için açık faturalar ve güncel bakiye (seçim penceresi). */
  planCandidates(access: Access, partyId: string, side?: Side) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const p = await this.party(tx, access, partyId, LEDGER_READERS);
      const s = this.sideFor(p, side);
      const branchIds = await this.businessBranchIds(tx, p.businessId);
      const bal = (await this.balancesAt(tx, [p.id], branchIds, null)).get(p.id)!;
      const invoices = await this.openInvoices(tx, p.id, s, branchIds);
      return { side: s, sideLabel: SIDE_LABEL[s], balance: s === 'PAYABLE' ? bal.payable : bal.receivable, invoices, today: this.today() };
    });
  }

  private async openInvoices(tx: Tx, partyId: string, side: Side, branchIds: string[], ids?: string[]) {
    const kind: InvoiceKind = side === 'PAYABLE' ? 'PURCHASE' : 'SALES';
    const rows = await tx.ledgerInvoice.findMany({
      where: { partyId, branchId: { in: branchIds }, deletedAt: null, status: 'APPROVED', kind, isReturn: false, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, documentNo: true, documentDate: true, dueDate: true, grandTotal: true },
      orderBy: [{ dueDate: 'asc' }, { documentDate: 'asc' }],
      take: 500,
    });
    const paid = await paidAmounts(tx, rows.map((r) => r.id));
    return rows
      .map((r) => ({ id: r.id, documentNo: r.documentNo, documentDate: dayOf(r.documentDate), dueDate: r.dueDate ? dayOf(r.dueDate) : null, grandTotal: r.grandTotal, open: r.grandTotal - (paid.get(r.id)?.closed ?? 0) }))
      .filter((r) => r.open > 0);
  }

  createPlan(access: Access, partyId: string, dto: CreatePlanDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const p = await this.party(tx, access, partyId, PARTY_WRITERS);
      if (p.archivedAt) throw new BadRequestException('Arşivdeki karta plan açılamaz.');
      const side = this.sideFor(p, dto.side);
      const active = await tx.ledgerPaymentPlan.count({ where: { partyId: p.id, side, status: 'ACTIVE' } });
      if (active) throw new ConflictException({ statusCode: 409, code: 'PLAN_EXISTS', message: 'Bu cari için bu tarafta süren bir plan var. Ödemeler iki plana birden sayılmasın diye önce onu iptal edin ya da taksitlerini düzeltin.' });
      const branchIds = await this.businessBranchIds(tx, p.businessId);
      const invoiceIds = [...new Set(dto.invoiceIds ?? [])];
      let total = dto.totalAmount;
      if (invoiceIds.length) {
        const open = await this.openInvoices(tx, p.id, side, branchIds, invoiceIds);
        if (open.length !== invoiceIds.length) throw new BadRequestException('Seçilen faturalardan biri bu cariye ait değil, onaylı değil ya da açık tutarı kalmamış.');
        total ??= open.reduce((a, i) => a + i.open, 0);
      }
      if (total === undefined) {
        const bal = (await this.balancesAt(tx, [p.id], branchIds, null)).get(p.id)!;
        total = side === 'PAYABLE' ? bal.payable : bal.receivable;
      }
      if (!total || total <= 0) throw new BadRequestException('Plana bölünecek açık bakiye yok. Tutarı elle yazın.');
      const today = this.today();
      let installments = dto.installments?.map((i) => ({ dueDate: i.dueDate, amount: i.amount }));
      let interval: string = dto.interval ?? 'MONTH';
      if (installments) {
        if (!dto.interval) interval = 'CUSTOM';
      } else {
        if (!dto.count || !dto.firstDueDate) throw new BadRequestException('Taksit sayısını ve ilk vadeyi girin ya da taksitleri tek tek yazın.');
        try {
          installments = splitInstallments(total, dto.count, dto.firstDueDate, dto.interval ?? 'MONTH', dto.step ?? 1);
        } catch (e) {
          throw new BadRequestException((e as Error).message);
        }
      }
      const error = installmentsError(installments, total);
      if (error) throw new BadRequestException(error);
      const countFrom = dto.countFrom ?? today;
      if (countFrom > installments[0].dueDate) throw new BadRequestException('Ödemeleri saymaya başlama günü ilk vadeden sonra olamaz.');
      const actor = await actorName(tx, access);
      const plan = await tx.ledgerPaymentPlan.create({
        data: {
          accountId: access.accountId,
          businessId: p.businessId,
          partyId: p.id,
          side,
          title: clean(dto.title) ?? `${installments.length} taksitli plan`,
          totalAmount: total,
          countFrom: dbDate(countFrom),
          interval,
          invoiceIds,
          note: clean(dto.note),
          createdById: access.membershipId,
          createdByName: actor,
          installments: { create: installments.map((i, n) => ({ seq: n + 1, dueDate: dbDate(i.dueDate), amount: i.amount })) },
        },
        include: PLAN_INCLUDE,
      });
      await audit(tx, access, {
        action: 'ledger.payment_plan_created',
        entityType: 'LEDGER_PAYMENT_PLAN',
        entityId: plan.id,
        meta: { partyId: p.id, partyName: p.name, side, total, count: installments.length, interval, firstDue: installments[0].dueDate, invoices: invoiceIds.length },
      });
      const moves = (await this.moves(tx, [p.id], side, branchIds)).get(p.id) ?? [];
      return this.planView(plan, moves, today);
    });
  }

  private async loadPlan(tx: Tx, access: Access, id: string) {
    const plan = await tx.ledgerPaymentPlan.findUnique({ where: { id }, include: PLAN_INCLUDE });
    if (!plan) throw new NotFoundException('Ödeme planı bulunamadı.');
    const p = await this.party(tx, access, plan.partyId, PARTY_WRITERS);
    if (plan.status !== 'ACTIVE') throw new ConflictException('Plan iptal edilmiş; değiştirilemez.');
    return { plan, p };
  }

  updateInstallments(access: Access, id: string, dto: UpdateInstallmentsDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const { plan, p } = await this.loadPlan(tx, access, id);
      const list = dto.installments.map((i) => ({ dueDate: i.dueDate, amount: i.amount }));
      const error = installmentsError(list, plan.totalAmount);
      if (error) throw new BadRequestException(error);
      await tx.ledgerPaymentPlanInstallment.deleteMany({ where: { planId: id } });
      await tx.ledgerPaymentPlanInstallment.createMany({ data: list.map((i, n) => ({ accountId: access.accountId, planId: id, seq: n + 1, dueDate: dbDate(i.dueDate), amount: i.amount })) });
      const updated = await tx.ledgerPaymentPlan.update({ where: { id }, data: { interval: 'CUSTOM' }, include: PLAN_INCLUDE });
      await audit(tx, access, {
        action: 'ledger.payment_plan_updated',
        entityType: 'LEDGER_PAYMENT_PLAN',
        entityId: id,
        meta: {
          partyName: p.name,
          before: plan.installments.map((i) => [dayOf(i.dueDate), i.amount]),
          after: list.map((i) => [i.dueDate, i.amount]),
        },
      });
      const branchIds = await this.businessBranchIds(tx, p.businessId);
      const moves = (await this.moves(tx, [p.id], plan.side as Side, branchIds)).get(p.id) ?? [];
      return this.planView(updated, moves, this.today());
    });
  }

  cancelPlan(access: Access, id: string, dto: CancelDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const { plan, p } = await this.loadPlan(tx, access, id);
      const reason = clean(dto.reason);
      if (!reason || reason.length < 3) throw new BadRequestException('Gerekçe en az 3 karakter olmalı.');
      const actor = await actorName(tx, access);
      const updated = await tx.ledgerPaymentPlan.update({
        where: { id },
        data: { status: 'CANCELLED', cancelReason: reason, cancelledAt: this.now(), cancelledById: access.membershipId, cancelledByName: actor },
        include: PLAN_INCLUDE,
      });
      await audit(tx, access, { action: 'ledger.payment_plan_cancelled', entityType: 'LEDGER_PAYMENT_PLAN', entityId: id, meta: { partyName: p.name, total: plan.totalAmount, reason } });
      const branchIds = await this.businessBranchIds(tx, p.businessId);
      const moves = (await this.moves(tx, [p.id], plan.side as Side, branchIds)).get(p.id) ?? [];
      return this.planView(updated, moves, this.today());
    });
  }

  // -------------------------------------------------------------------------
  // Ödeme sözü
  // -------------------------------------------------------------------------

  private async promiseViews(tx: Tx, rows: Prisma.LedgerPaymentPromiseGetPayload<object>[], partyNames?: Map<string, string>) {
    const today = this.today();
    const out: ReturnType<typeof promiseView>[] = [];
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = `${r.businessId}|${r.side}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    for (const [key, list] of groups) {
      const [businessId, side] = key.split('|') as [string, Side];
      const branchIds = await this.businessBranchIds(tx, businessId);
      const from = list.reduce((m, r) => (dayOf(r.givenOn) < m ? dayOf(r.givenOn) : m), '9999-12-31');
      const moves = await this.moves(tx, [...new Set(list.map((r) => r.partyId))], side, branchIds, from);
      const byParty = new Map<string, typeof list>();
      for (const r of list) byParty.set(r.partyId, [...(byParty.get(r.partyId) ?? []), r]);
      for (const [partyId, prs] of byParty) {
        // Aynı carinin bütün sözleri birlikte hesaplanır ki bir ödeme iki söze sayılmasın.
        const all = await tx.ledgerPaymentPromise.findMany({ where: { partyId, side } });
        const states = promiseStates(
          all.map((x) => ({ id: x.id, givenOn: dayOf(x.givenOn), promiseDate: dayOf(x.promiseDate), amount: x.amount, cancelled: !!x.cancelledAt })),
          moves.get(partyId) ?? [],
          today,
        );
        for (const r of prs) out.push(promiseView(r, states.get(r.id)!, partyNames?.get(partyId) ?? null));
      }
    }
    return out.sort((a, b) => (a.promiseDate === b.promiseDate ? 0 : a.promiseDate < b.promiseDate ? 1 : -1));
  }

  listPromises(access: Access, partyId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const p = await this.party(tx, access, partyId, LEDGER_READERS);
      const rows = await tx.ledgerPaymentPromise.findMany({ where: { partyId: p.id }, orderBy: { promiseDate: 'desc' }, take: 300 });
      return { items: await this.promiseViews(tx, rows), canManage: await coversAnyBranch(tx, access, p.businessId, PARTY_WRITERS), today: this.today() };
    });
  }

  createPromise(access: Access, partyId: string, dto: CreatePromiseDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const p = await this.party(tx, access, partyId, PARTY_WRITERS);
      if (p.archivedAt) throw new BadRequestException('Arşivdeki karta söz kaydedilemez.');
      const side = this.sideFor(p, dto.side);
      const givenOn = dto.givenOn ?? this.today();
      if (dto.promiseDate < givenOn) throw new BadRequestException('Söz günü, sözün alındığı günden önce olamaz.');
      const actor = await actorName(tx, access);
      const row = await tx.ledgerPaymentPromise.create({
        data: {
          accountId: access.accountId,
          businessId: p.businessId,
          partyId: p.id,
          side,
          givenOn: dbDate(givenOn),
          promiseDate: dbDate(dto.promiseDate),
          amount: dto.amount,
          promisedBy: clean(dto.promisedBy),
          note: clean(dto.note),
          createdById: access.membershipId,
          createdByName: actor,
        },
      });
      await audit(tx, access, {
        action: 'ledger.payment_promise_created',
        entityType: 'LEDGER_PAYMENT_PROMISE',
        entityId: row.id,
        meta: { partyId: p.id, partyName: p.name, side, amount: dto.amount, promiseDate: dto.promiseDate, promisedBy: row.promisedBy },
      });
      return (await this.promiseViews(tx, [row]))[0];
    });
  }

  cancelPromise(access: Access, id: string, dto: CancelDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const row = await tx.ledgerPaymentPromise.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Ödeme sözü bulunamadı.');
      const p = await this.party(tx, access, row.partyId, PARTY_WRITERS);
      if (row.cancelledAt) throw new ConflictException('Söz zaten iptal edilmiş.');
      const reason = clean(dto.reason);
      if (!reason || reason.length < 3) throw new BadRequestException('Gerekçe en az 3 karakter olmalı.');
      const updated = await tx.ledgerPaymentPromise.update({ where: { id }, data: { cancelledAt: this.now(), cancelReason: reason, cancelledByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'ledger.payment_promise_cancelled', entityType: 'LEDGER_PAYMENT_PROMISE', entityId: id, meta: { partyName: p.name, amount: row.amount, reason } });
      return (await this.promiseViews(tx, [updated]))[0];
    });
  }

  /** Bütün carilerde sözler; varsayılan: vadesi geçmiş ve tutulmamış olanlar. */
  promiseList(access: Access, q: PromiseListQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const state = q.state ?? 'OVERDUE';
      const today = this.today();
      const rows = await tx.ledgerPaymentPromise.findMany({
        where: {
          businessId: { in: scope.businessIds },
          ...(state === 'ALL' ? {} : { cancelledAt: null }),
          ...(state === 'OVERDUE' ? { promiseDate: { lt: dbDate(today) } } : {}),
        },
        orderBy: { promiseDate: 'desc' },
        take: 1000,
      });
      const parties = await tx.ledgerParty.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.partyId))] } }, select: { id: true, name: true } });
      const names = new Map(parties.map((x) => [x.id, x.name]));
      const views = await this.promiseViews(tx, rows, names);
      const items = views.filter((v) => (state === 'OVERDUE' ? v.overdue : state === 'OPEN' ? v.state === 'PENDING' || v.overdue : true));
      return { items, totals: { count: items.length, missing: items.reduce((a, i) => a + i.missing, 0) }, today };
    });
  }

  // -------------------------------------------------------------------------
  // Cari mutabakat turları
  // -------------------------------------------------------------------------

  /** Turu yönetebilir mi (işletmenin bütün şubelerinde cari yazma yetkisi). */
  canManageRounds(tx: Tx, access: Access, businessId: string) {
    return this.hasFullScope(tx, access, businessId, PARTY_WRITERS);
  }

  /** Tur tam bakiye ister: kullanıcı işletmenin bütün şubelerini görmeli. */
  private async hasFullScope(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[]) {
    const all = await this.businessBranchIds(tx, businessId);
    return all.length > 0 && all.every((id) => perms.some((p) => access.coversBranch(p, { id, businessId })));
  }

  private async fullScope(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[]) {
    const all = await this.businessBranchIds(tx, businessId);
    if (!(await this.hasFullScope(tx, access, businessId, perms))) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'PARTIAL_SCOPE',
        message: 'Mutabakat bakiyesi işletmenin bütün şubelerinden hesaplanır; bunun için işletme düzeyinde yetki gerekir.',
      });
    }
    const business = await tx.business.findUnique({ where: { id: businessId }, select: { name: true } });
    return { branchIds: all, businessName: business?.name ?? '' };
  }

  /** Kesim tarihinde bakiyesi olan cariler (tur penceresinde seçim için). */
  roundPreview(access: Access, businessId: string, cutoff: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const { branchIds } = await this.fullScope(tx, access, businessId, LEDGER_READERS);
      const parties = await tx.ledgerParty.findMany({
        where: { businessId, archivedAt: null },
        select: { id: true, name: true, email: true, isSupplier: true, isCustomer: true },
        orderBy: { name: 'asc' },
        take: 2000,
      });
      const bal = await this.balancesAt(tx, parties.map((x) => x.id), branchIds, cutoff);
      return {
        cutoff,
        items: parties.map((x) => {
          const b = bal.get(x.id)!;
          const net = b.receivable - b.payable;
          return { id: x.id, name: x.name, email: x.email, isSupplier: x.isSupplier, isCustomer: x.isCustomer, payable: b.payable, receivable: b.receivable, balance: net, hasBalance: b.payable !== 0 || b.receivable !== 0 };
        }),
      };
    });
  }

  createRound(access: Access, dto: CreateRoundDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const { branchIds, businessName } = await this.fullScope(tx, access, dto.businessId, PARTY_WRITERS);
      if (dto.cutoffDate > this.today()) throw new BadRequestException('Kesim tarihi bugünden sonra olamaz.');
      const wanted = dto.partyIds ? [...new Set(dto.partyIds)] : null;
      const parties = await tx.ledgerParty.findMany({
        where: { businessId: dto.businessId, ...(wanted ? { id: { in: wanted } } : { archivedAt: null }) },
        select: { id: true, name: true, email: true, taxId: true },
        orderBy: { name: 'asc' },
      });
      if (wanted && parties.length !== wanted.length) throw new BadRequestException('Seçilen carilerden biri bu işletmeye ait değil.');
      const bal = await this.balancesAt(tx, parties.map((x) => x.id), branchIds, dto.cutoffDate);
      const chosen = parties.filter((x) => {
        const b = bal.get(x.id)!;
        return wanted ? true : b.payable !== 0 || b.receivable !== 0;
      });
      if (!chosen.length) throw new BadRequestException('Kesim tarihinde bakiyesi olan cari yok; mektup gönderilecek cariyi seçin.');
      const actor = await actorName(tx, access);
      const round = await tx.ledgerStatementRound.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          cutoffDate: dbDate(dto.cutoffDate),
          title: clean(dto.title) ?? `${dto.cutoffDate} mutabakatı`,
          note: clean(dto.note),
          createdById: access.membershipId,
          createdByName: actor,
          letters: {
            create: chosen.map((x) => {
              const b = bal.get(x.id)!;
              return { partyId: x.id, partyName: x.name, partyEmail: x.email, partyTaxId: x.taxId, payable: b.payable, receivable: b.receivable, balance: b.receivable - b.payable };
            }),
          },
        },
      });
      await audit(tx, access, {
        action: 'ledger.statement_round_created',
        entityType: 'LEDGER_STATEMENT_ROUND',
        entityId: round.id,
        meta: { businessName, cutoff: dto.cutoffDate, letters: chosen.length, selected: !!wanted },
      });
      return this.roundDetailTx(tx, access, round.id);
    });
  }

  private letterView(l: Prisma.LedgerStatementLetterGetPayload<object>, round: { cutoffDate: Date; businessName: string }, lang: Lang = 'tr') {
    const cutoff = dayOf(round.cutoffDate);
    const reference = letterReference(cutoff, l.id);
    const mail = letterEmail({ businessName: round.businessName, partyName: l.partyName, cutoff, net: l.balance, reference }, lang);
    return {
      id: l.id,
      partyId: l.partyId,
      partyName: l.partyName,
      partyEmail: l.partyEmail,
      partyTaxId: l.partyTaxId,
      payable: l.payable,
      receivable: l.receivable,
      balance: l.balance,
      direction: directionOf(l.balance),
      directionLabel: DIRECTION_LABEL[directionOf(l.balance)],
      response: l.response as LetterResponse,
      responseLabel: LETTER_RESPONSE_LABEL[l.response as LetterResponse],
      reportedBalance: l.reportedBalance,
      difference: letterDifference({ response: l.response as LetterResponse, balance: l.balance, reportedBalance: l.reportedBalance }),
      responseNote: l.responseNote,
      respondedAt: l.respondedAt,
      responseByName: l.responseByName,
      sentAt: l.sentAt,
      sentByName: l.sentByName,
      emailedAt: l.emailedAt,
      emailedTo: l.emailedTo,
      emailCount: l.emailCount,
      linkOpenedAt: l.linkOpenedAt,
      answeredVia: l.answeredVia as 'PANEL' | 'LINK' | null,
      reference,
      mail: { to: l.partyEmail, ...mail, mailto: mailtoLink(l.partyEmail, mail) },
    };
  }

  private async roundRow(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[]) {
    const round = await tx.ledgerStatementRound.findUnique({ where: { id }, include: { letters: { orderBy: { partyName: 'asc' } } } });
    if (!round) throw new NotFoundException('Mutabakat turu bulunamadı.');
    // Mektup bakiyesi işletmenin bütün şubelerini kapsar: görmek ve işlemek için tam kapsam gerekir.
    const { businessName } = await this.fullScope(tx, access, round.businessId, perms);
    return { round, businessName };
  }

  private async roundDetailTx(tx: Tx, access: Access, id: string) {
    const { round, businessName } = await this.roundRow(tx, access, id, LEDGER_READERS);
    const lang = await accountLanguage(tx, access.accountId);
    const letters = round.letters.map((l) => this.letterView(l, { cutoffDate: round.cutoffDate, businessName }, lang));
    return {
      ...this.roundHead(round, businessName),
      summary: roundSummary(round.letters.map((l) => ({ response: l.response as LetterResponse, balance: l.balance, reportedBalance: l.reportedBalance, sentAt: l.sentAt }))),
      letters,
      canManage: await this.hasFullScope(tx, access, round.businessId, PARTY_WRITERS),
    };
  }

  private roundHead(r: Prisma.LedgerStatementRoundGetPayload<object>, businessName: string) {
    return {
      id: r.id,
      businessId: r.businessId,
      businessName,
      cutoffDate: dayOf(r.cutoffDate),
      title: r.title,
      note: r.note,
      status: r.status as 'OPEN' | 'CLOSED',
      statusLabel: r.status === 'OPEN' ? 'Açık' : 'Kapandı',
      closedAt: r.closedAt,
      closedByName: r.closedByName,
      createdByName: r.createdByName,
      createdAt: r.createdAt,
      /** E-postayla gönderilen mektuba PDF eklenir mi. */
      emailAttachPdf: r.emailAttachPdf,
    };
  }

  roundDetail(access: Access, id: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, (tx) => this.roundDetailTx(tx, access, id));
  }

  listRounds(access: Access, q: RoundListQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const rounds = await tx.ledgerStatementRound.findMany({
        where: { businessId: { in: scope.businessIds } },
        include: { letters: { select: { response: true, balance: true, reportedBalance: true, sentAt: true } } },
        orderBy: [{ cutoffDate: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      });
      const names = new Map(scope.branches.map((b) => [b.businessId, b.businessName]));
      const all = await Promise.all(scope.businessIds.map(async (b) => [b, (await this.businessBranchIds(tx, b)).length] as const));
      const visible = new Map<string, number>();
      for (const b of scope.branches) visible.set(b.businessId, (visible.get(b.businessId) ?? 0) + 1);
      const full = new Set(all.filter(([b, count]) => (visible.get(b) ?? 0) >= count).map(([b]) => b));
      return {
        // Kısmi kapsamda turlar gösterilmez: mektup bakiyeleri görmediği şubeleri de içerir.
        items: rounds.filter((r) => full.has(r.businessId)).map((r) => ({
          ...this.roundHead(r, names.get(r.businessId) ?? ''),
          summary: roundSummary(r.letters.map((l) => ({ response: l.response as LetterResponse, balance: l.balance, reportedBalance: l.reportedBalance, sentAt: l.sentAt }))),
        })),
        /** Tur başlatabileceği işletmeler: bütün şubelerini kart yazma izniyle görmeli. */
        businesses: await Promise.all(
          all.map(async ([b, count]) => ({
            id: b,
            name: names.get(b) ?? '',
            fullScope: (visible.get(b) ?? 0) >= count,
            canCreate: (visible.get(b) ?? 0) >= count && (await this.hasFullScope(tx, access, b, PARTY_WRITERS)),
          })),
        ),
        today: this.today(),
      };
    });
  }

  /** Mektup ve işletme adı; işletme düzeyinde yetki ister (e-posta gönderimi de kullanır). */
  async letterRow(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[]) {
    const letter = await tx.ledgerStatementLetter.findUnique({ where: { id }, include: { round: true } });
    if (!letter) throw new NotFoundException('Mutabakat mektubu bulunamadı.');
    const { businessName } = await this.fullScope(tx, access, letter.round.businessId, perms);
    return { letter, businessName };
  }

  markSent(access: Access, id: string, sent: boolean) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const { letter, businessName } = await this.letterRow(tx, access, id, PARTY_WRITERS);
      const actor = await actorName(tx, access);
      const updated = await tx.ledgerStatementLetter.update({ where: { id }, data: sent ? { sentAt: this.now(), sentByName: actor } : { sentAt: null, sentByName: null } });
      await audit(tx, access, { action: 'ledger.statement_letter_sent', entityType: 'LEDGER_STATEMENT_LETTER', entityId: id, meta: { partyName: letter.partyName, sent } });
      return this.letterView(updated, { cutoffDate: letter.round.cutoffDate, businessName }, await accountLanguage(tx, access.accountId));
    });
  }

  respond(access: Access, id: string, dto: LetterResponseDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const { letter, businessName } = await this.letterRow(tx, access, id, PARTY_WRITERS);
      if (dto.response === 'DISAGREED' && (dto.reportedBalance === undefined || dto.reportedBalance === null)) {
        throw new BadRequestException('Mutabık değilse karşı tarafın bildirdiği bakiyeyi yazın.');
      }
      const reported = dto.response === 'DISAGREED' ? dto.reportedBalance! : dto.response === 'AGREED' ? letter.balance : null;
      const pending = dto.response === 'PENDING';
      const updated = await tx.ledgerStatementLetter.update({
        where: { id },
        data: {
          response: dto.response,
          reportedBalance: reported,
          responseNote: pending ? null : clean(dto.note),
          respondedAt: pending ? null : this.now(),
          responseByName: pending ? null : await actorName(tx, access),
          answeredVia: pending ? null : 'PANEL',
        },
      });
      await audit(tx, access, {
        action: 'ledger.statement_letter_answered',
        entityType: 'LEDGER_STATEMENT_LETTER',
        entityId: id,
        meta: { partyName: letter.partyName, previous: letter.response, response: dto.response, balance: letter.balance, reportedBalance: reported },
      });
      return this.letterView(updated, { cutoffDate: letter.round.cutoffDate, businessName }, await accountLanguage(tx, access.accountId));
    });
  }

  /** Turu kapatır: cevap gelmeyen mektuplar "cevapsız" olur. */
  closeRound(access: Access, id: string) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const { round } = await this.roundRow(tx, access, id, PARTY_WRITERS);
      if (round.status !== 'OPEN') throw new ConflictException('Tur zaten kapalı.');
      const marked = await tx.ledgerStatementLetter.updateMany({ where: { roundId: id, response: 'PENDING' }, data: { response: 'NO_RESPONSE' } });
      await tx.ledgerStatementRound.update({ where: { id }, data: { status: 'CLOSED', closedAt: this.now(), closedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'ledger.statement_round_closed', entityType: 'LEDGER_STATEMENT_ROUND', entityId: id, meta: { cutoff: dayOf(round.cutoffDate), noResponse: marked.count } });
      return this.roundDetailTx(tx, access, id);
    });
  }

  async letterPdf(access: Access, id: string): Promise<LedgerFile> {
    requireAny(access, LEDGER_READERS);
    const { letter, businessName } = await this.db.run(access, (tx) => this.letterRow(tx, access, id, LEDGER_READERS));
    const cutoff = dayOf(letter.round.cutoffDate);
    const input = {
      reference: letterReference(cutoff, letter.id),
      businessName,
      cutoff,
      party: { name: letter.partyName, taxId: letter.partyTaxId, email: letter.partyEmail },
      payable: letter.payable,
      receivable: letter.receivable,
      balance: letter.balance,
      note: letter.round.note,
      generatedAt: this.now(),
      timeZone: TZ,
    };
    return { filename: letterPdfFilename(input), mime: 'application/pdf', body: await letterPdf(input), meta: { letterId: id, roundId: letter.roundId, partyName: letter.partyName } };
  }

  async roundExport(access: Access, id: string, format: 'csv' | 'xlsx' | undefined, lang: Lang = 'tr'): Promise<LedgerFile> {
    requireAny(access, LEDGER_READERS);
    const r = await this.roundDetail(access, id);
    type Row = (typeof r.letters)[number];
    return tableFile<Row>(
      format ?? 'xlsx',
      `mutabakat-${r.cutoffDate}`,
      t(lang, 'Mutabakat'),
      [
        { header: t(lang, 'Cari'), value: (l) => l.partyName, width: 32 },
        { header: t(lang, 'VKN / TCKN'), value: (l) => l.partyTaxId, width: 14 },
        { header: t(lang, 'E-posta'), value: (l) => l.partyEmail, width: 26 },
        { header: t(lang, 'Başvuru no'), value: (l) => l.reference, width: 22 },
        { header: t(lang, 'Alacağımız (TL)'), value: (l) => tl(l.receivable), width: 15 },
        { header: t(lang, 'Borcumuz (TL)'), value: (l) => tl(l.payable), width: 15 },
        { header: t(lang, 'Net bakiye (TL)'), value: (l) => tl(Math.abs(l.balance)), width: 15 },
        { header: t(lang, 'Yön'), value: (l) => l.directionLabel, width: 10 },
        { header: t(lang, 'Gönderildi'), value: (l) => (l.sentAt ? dayIn(new Date(l.sentAt), TZ) : null), width: 12 },
        { header: t(lang, 'Cevap'), value: (l) => l.responseLabel, width: 16 },
        { header: t(lang, 'Bildirilen bakiye (TL)'), value: (l) => (l.reportedBalance !== null ? tl(l.reportedBalance) : null), width: 18 },
        { header: t(lang, 'Fark (TL)'), value: (l) => (l.difference !== null ? tl(l.difference) : null), width: 12 },
        { header: t(lang, 'Cevap notu'), value: (l) => l.responseNote, width: 30 },
      ],
      r.letters,
      { roundId: id, cutoff: r.cutoffDate, letters: r.letters.length },
      [t(lang, 'Toplam'), '', '', '', tl(r.letters.reduce((a, l) => a + l.receivable, 0)), tl(r.letters.reduce((a, l) => a + l.payable, 0)), '', '', '', t(lang, '{n} cevap', { n: r.summary.answered }), '', tl(r.summary.differenceTotal), ''],
    );
  }

  // -------------------------------------------------------------------------
  // Fatura itirazı
  // -------------------------------------------------------------------------

  private async invoiceFor(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[]) {
    const inv = await tx.ledgerInvoice.findUnique({
      where: { id },
      select: { id: true, businessId: true, branchId: true, kind: true, status: true, isReturn: true, partyId: true, documentNo: true, documentDate: true, grandTotal: true, deletedAt: true },
    });
    if (!inv || inv.deletedAt) throw new NotFoundException('Fatura bulunamadı.');
    if (!perms.some((p) => access.coversBranch(p, { id: inv.branchId, businessId: inv.businessId }))) throw new ForbiddenException('Bu fatura yetki alanınızda değil.');
    return inv;
  }

  private disputeView(d: Prisma.LedgerInvoiceDisputeGetPayload<object>, inv?: { documentNo: string; documentDate: Date; kind: string; grandTotal: number; status: string } | null, partyName?: string | null) {
    const status = d.status as DisputeStatus;
    return {
      id: d.id,
      invoiceId: d.invoiceId,
      partyId: d.partyId,
      partyName: partyName ?? null,
      branchId: d.branchId,
      raisedBy: d.raisedBy as DisputeRaisedBy,
      raisedByLabel: DISPUTE_RAISED_BY_LABEL[d.raisedBy as DisputeRaisedBy],
      reason: d.reason,
      amount: d.amount,
      status,
      statusLabel: DISPUTE_STATUS_LABEL[status],
      resolutionNote: d.resolutionNote,
      resolvedAt: d.resolvedAt,
      resolvedByName: d.resolvedByName,
      createdByName: d.createdByName,
      createdAt: d.createdAt,
      /** Kabul edilen itirazda bakiye kendiliğinden değişmez: iade ya da fark belgesi gerekir. */
      followUp: status === 'ACCEPTED' ? 'Kabul edilen tutar için iade faturası ya da fark belgesi düzenleyin; itiraz bakiyeyi kendiliğinden değiştirmez.' : null,
      // u-muhasebe B15: tedarikçiye gönderim ve bağlantıdan gelen cevap.
      emailedAt: d.emailedAt,
      emailedTo: d.emailedTo,
      emailCount: d.emailCount,
      linkOpenedAt: d.linkOpenedAt,
      partyReply: d.partyReply as 'ACCEPTED' | 'REJECTED' | null,
      partyReplyNote: d.partyReplyNote,
      partyReplyName: d.partyReplyName,
      partyRepliedAt: d.partyRepliedAt,
      invoice: inv
        ? { documentNo: inv.documentNo, documentDate: dayOf(inv.documentDate), kind: inv.kind, kindLabel: inv.kind === 'PURCHASE' ? 'Alış faturası' : 'Satış faturası', grandTotal: inv.grandTotal, status: inv.status }
        : null,
    };
  }

  /** Faturanın itirazları ve açık itiraz var mı (fatura ayrıntısında rozet için). */
  invoiceDisputes(access: Access, invoiceId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const inv = await this.invoiceFor(tx, access, invoiceId, LEDGER_READERS);
      const rows = await tx.ledgerInvoiceDispute.findMany({ where: { invoiceId }, orderBy: { createdAt: 'desc' } });
      const branch = { id: inv.branchId, businessId: inv.businessId };
      return {
        items: rows.map((d) => this.disputeView(d)),
        open: rows.find((d) => d.status === 'OPEN') ? this.disputeView(rows.find((d) => d.status === 'OPEN')!) : null,
        canDispute: (inv.kind === 'SALES' || inv.kind === 'PURCHASE') && PARTY_WRITERS.some((p) => access.coversBranch(p, branch)),
        canResolve: DISPUTE_RESOLVERS.some((p) => access.coversBranch(p, branch)),
      };
    });
  }

  createDispute(access: Access, invoiceId: string, dto: CreateDisputeDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const inv = await this.invoiceFor(tx, access, invoiceId, PARTY_WRITERS);
      if (inv.kind !== 'SALES' && inv.kind !== 'PURCHASE') throw new BadRequestException('Yalnız alış ve satış faturasına itiraz kaydedilir.');
      if (inv.status === 'CANCELLED' || inv.status === 'REJECTED') throw new BadRequestException('İptal edilmiş ya da reddedilmiş faturaya itiraz kaydedilmez.');
      const amount = dto.amount ?? inv.grandTotal;
      const error = disputeAmountError(amount, inv.grandTotal);
      if (error) throw new BadRequestException(error);
      const reason = clean(dto.reason);
      if (!reason || reason.length < 3) throw new BadRequestException('Gerekçe en az 3 karakter olmalı.');
      const open = await tx.ledgerInvoiceDispute.count({ where: { invoiceId, status: 'OPEN' } });
      if (open) throw new ConflictException({ statusCode: 409, code: 'DISPUTE_OPEN', message: 'Bu faturada açık bir itiraz var; önce onu sonuçlandırın.' });
      let row;
      try {
        row = await tx.ledgerInvoiceDispute.create({
          data: {
            accountId: access.accountId,
            businessId: inv.businessId,
            branchId: inv.branchId,
            invoiceId,
            partyId: inv.partyId,
            raisedBy: dto.raisedBy,
            reason,
            amount,
            createdById: access.membershipId,
            createdByName: await actorName(tx, access),
          },
        });
      } catch (e) {
        if (isUniqueViolation(e)) throw new ConflictException({ statusCode: 409, code: 'DISPUTE_OPEN', message: 'Bu faturada açık bir itiraz var; önce onu sonuçlandırın.' });
        throw e;
      }
      await audit(tx, access, {
        action: 'ledger.invoice_dispute_opened',
        entityType: 'LEDGER_INVOICE',
        entityId: invoiceId,
        meta: { disputeId: row.id, kind: inv.kind, documentNo: inv.documentNo, raisedBy: dto.raisedBy, amount, invoiceTotal: inv.grandTotal },
      });
      return this.disputeView(row, inv);
    });
  }

  resolveDispute(access: Access, id: string, dto: ResolveDisputeDto) {
    requireAny(access, DISPUTE_RESOLVERS);
    return this.db.run(access, async (tx) => {
      const d = await tx.ledgerInvoiceDispute.findUnique({ where: { id } });
      if (!d) throw new NotFoundException('İtiraz bulunamadı.');
      if (!DISPUTE_RESOLVERS.some((p) => access.coversBranch(p, { id: d.branchId, businessId: d.businessId }))) throw new ForbiddenException('Bu itiraz yetki alanınızda değil.');
      if (d.status !== 'OPEN') throw new ConflictException('İtiraz zaten sonuçlanmış.');
      const note = clean(dto.note);
      if (!note || note.length < 3) throw new BadRequestException('Çözüm notu en az 3 karakter olmalı.');
      const updated = await tx.ledgerInvoiceDispute.update({
        where: { id },
        data: { status: dto.outcome, resolutionNote: note, resolvedAt: this.now(), resolvedById: access.membershipId, resolvedByName: await actorName(tx, access) },
      });
      const inv = await tx.ledgerInvoice.findUnique({ where: { id: d.invoiceId }, select: { documentNo: true, documentDate: true, kind: true, grandTotal: true, status: true } });
      await audit(tx, access, {
        action: 'ledger.invoice_dispute_resolved',
        entityType: 'LEDGER_INVOICE',
        entityId: d.invoiceId,
        meta: { disputeId: id, kind: inv?.kind, documentNo: inv?.documentNo, outcome: dto.outcome, amount: d.amount },
      });
      return this.disputeView(updated, inv);
    });
  }

  private async disputeRows(tx: Tx, where: Prisma.LedgerInvoiceDisputeWhereInput) {
    const rows = await tx.ledgerInvoiceDispute.findMany({ where, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 1000 });
    const [invoices, parties] = await Promise.all([
      tx.ledgerInvoice.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.invoiceId))] } }, select: { id: true, documentNo: true, documentDate: true, kind: true, grandTotal: true, status: true } }),
      tx.ledgerParty.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.partyId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } }),
    ]);
    const inv = new Map(invoices.map((i) => [i.id, i]));
    const names = new Map(parties.map((p) => [p.id, p.name]));
    return rows.map((r) => this.disputeView(r, inv.get(r.invoiceId) ?? null, r.partyId ? names.get(r.partyId) : null));
  }

  partyDisputes(access: Access, partyId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const p = await this.party(tx, access, partyId, LEDGER_READERS);
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: p.businessId });
      const items = await this.disputeRows(tx, { partyId: p.id, branchId: { in: scope.branchIds } });
      return { items, open: items.filter((i) => i.status === 'OPEN').length, openAmount: items.filter((i) => i.status === 'OPEN').reduce((a, i) => a + i.amount, 0) };
    });
  }

  /** İtirazlı fatura listesi (varsayılan: açık itirazlar). */
  disputeList(access: Access, q: DisputeListQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const status = q.status ?? 'OPEN';
      const items = await this.disputeRows(tx, { branchId: { in: scope.branchIds }, ...(status === 'ALL' ? {} : { status }) });
      return { items, totals: { count: items.length, amount: items.reduce((a, i) => a + i.amount, 0) } };
    });
  }
}
