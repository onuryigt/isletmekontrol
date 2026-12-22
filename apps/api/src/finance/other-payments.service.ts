import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { oncePerRequest, RequestKeyInfo, requestRecordRemoved } from '../common/request-key';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { dayIn } from '../workforce/dates';
import { dayOf, PAYMENT_METHOD_LABEL, PaymentMethodKey } from './finance';
import { actorName, businessToday, coveredBranch, dbDate, FinBranch, mustDay, requireAny, resolveRange, visibleBranches } from './finance-common';
import { documentsOf } from './expenses.service';
import { CreateOtherPaymentDto, OtherPaymentQueryDto, UpdateOtherPaymentDto } from './finance.dto';
import { t, type Lang } from '../i18n/dictionary';

const INCLUDE = { branch: { select: { name: true } } } satisfies Prisma.OtherPaymentInclude;
type Row = Prisma.OtherPaymentGetPayload<{ include: typeof INCLUDE }>;

const VIEWERS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE'] as const;
const DIRECTION_LABEL = { PAYMENT: 'Ödeme', COLLECTION: 'Tahsilat' } as const;
const STATUS_LABEL = { PENDING: 'Onay bekliyor', APPROVED: 'Onaylandı', REJECTED: 'Reddedildi' } as const;

const clean = (v: string | null | undefined) => {
  const t = (v ?? '').trim().replace(/\s+/g, ' ');
  return t || null;
};

/** Diğer ödemeler ve tahsilatlar: gider kategorisine girmeyen, onaya bağlı para hareketleri. */
@Injectable()
export class OtherPaymentsService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  private view(access: Access, p: Row, docs: Awaited<ReturnType<typeof documentsOf>>) {
    const ref = { id: p.branchId, businessId: p.businessId };
    return {
      id: p.id,
      businessId: p.businessId,
      branchId: p.branchId,
      branchName: p.branch.name,
      direction: p.direction,
      directionLabel: DIRECTION_LABEL[p.direction],
      businessDate: dayOf(p.businessDate),
      counterparty: p.counterparty,
      description: p.description,
      paymentMethod: p.paymentMethod,
      paymentMethodLabel: PAYMENT_METHOD_LABEL[p.paymentMethod as PaymentMethodKey],
      amount: p.amount,
      status: p.status,
      statusLabel: STATUS_LABEL[p.status],
      decidedAt: p.decidedAt,
      decidedByName: p.decidedByName,
      rejectReason: p.rejectReason,
      createdByName: p.createdByName,
      createdAt: p.createdAt,
      documents: docs.get(p.id) ?? [],
      canManage: access.coversBranch('FINANCE_MANAGE', ref),
      canApprove: access.coversBranch('FINANCE_APPROVE', ref),
    };
  }

  private where(branches: FinBranch[], range: { from: string; to: string }, q: OtherPaymentQueryDto): Prisma.OtherPaymentWhereInput {
    return {
      branchId: { in: branches.map((b) => b.id) },
      deletedAt: null,
      businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) },
      ...(q.direction ? { direction: q.direction } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
  }

  list(access: Access, q: OtherPaymentQueryDto) {
    requireAny(access, VIEWERS);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, VIEWERS, { ...q, includeArchived: true });
      const range = resolveRange(q.from, q.to, dayIn(this.now(), branches[0]?.tz ?? 'Europe/Istanbul'), 30);
      const rows = await tx.otherPayment.findMany({ where: this.where(branches, range, q), include: INCLUDE, orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }], take: 2000 });
      const docs = await documentsOf(tx, 'OTHER_PAYMENT', rows.map((r) => r.id));
      const sum = (f: (r: Row) => boolean) => rows.filter(f).reduce((a, r) => a + r.amount, 0);
      return {
        from: range.from,
        to: range.to,
        items: rows.map((r) => this.view(access, r, docs)),
        totals: {
          payments: sum((r) => r.direction === 'PAYMENT' && r.status === 'APPROVED'),
          collections: sum((r) => r.direction === 'COLLECTION' && r.status === 'APPROVED'),
          pending: sum((r) => r.status === 'PENDING'),
          pendingCount: rows.filter((r) => r.status === 'PENDING').length,
        },
        canCreate: branches.some((b) => access.coversBranch('FINANCE_MANAGE', b)),
      };
    });
  }

  async export(access: Access, q: OtherPaymentQueryDto, lang: Lang = 'tr') {
    requireAny(access, VIEWERS);
    const { rows, range } = await this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, VIEWERS, { ...q, includeArchived: true });
      const range = resolveRange(q.from, q.to, dayIn(this.now(), branches[0]?.tz ?? 'Europe/Istanbul'), 30);
      const rows = await tx.otherPayment.findMany({ where: this.where(branches, range, q), include: INCLUDE, orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }], take: 20_000 });
      return { rows, range };
    });
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tarih'), value: (r) => dayOf(r.businessDate) },
      { header: t(lang, 'Şube'), value: (r) => r.branch.name },
      { header: t(lang, 'Tür'), value: (r) => DIRECTION_LABEL[r.direction] },
      { header: t(lang, 'Karşı taraf'), value: (r) => r.counterparty },
      { header: t(lang, 'Açıklama'), value: (r) => r.description },
      { header: t(lang, 'Ödeme şekli'), value: (r) => PAYMENT_METHOD_LABEL[r.paymentMethod as PaymentMethodKey] },
      { header: t(lang, 'Tutar (TL)'), value: (r) => r.amount / 100 },
      { header: t(lang, 'Durum'), value: (r) => STATUS_LABEL[r.status] },
      { header: t(lang, 'Karar veren'), value: (r) => r.decidedByName },
      { header: t(lang, 'Giren'), value: (r) => r.createdByName },
    ];
    const meta = { from: range.from, to: range.to, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: rows.length };
    const base = `diger-odemeler-${range.from}_${range.to}`;
    if (q.format === 'xlsx') {
      const sheet: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
      return { filename: `${base}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: buildXlsx([{ name: t(lang, 'Diğer ödemeler'), rows: sheet, widths: [12, 20, 12, 24, 36, 18, 14, 16, 22, 22] }]), meta };
    }
    return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows) as string | Buffer, meta };
  }

  create(access: Access, dto: CreateOtherPaymentDto, request?: RequestKeyInfo) {
    return this.db.run(access, (tx) =>
      oncePerRequest(tx, access, request, (id) => this.createIn(tx, access, dto, id), (id) => this.createdBefore(tx, access, id)),
    );
  }

  private async createIn(tx: Tx, access: Access, dto: CreateOtherPaymentDto, id?: string) {
    const branch = await coveredBranch(tx, access, dto.branchId, ['FINANCE_MANAGE'], { active: true });
    const day = mustDay(dto.businessDate);
    if (day > businessToday(branch, this.now())) throw new BadRequestException('İleri tarihli kayıt girilemez.');
    const name = await actorName(tx, access);
    const row = await tx.otherPayment.create({
      data: {
        id,
        accountId: access.accountId,
        businessId: branch.businessId,
        branchId: branch.id,
        direction: dto.direction,
        businessDate: dbDate(day),
        counterparty: clean(dto.counterparty),
        description: clean(dto.description) ?? '',
        paymentMethod: dto.paymentMethod,
        amount: dto.amount,
        createdById: access.membershipId,
        createdByName: name,
      },
      include: INCLUDE,
    });
    await audit(tx, access, {
      action: 'finance.other_payment_created',
      entityType: 'OTHER_PAYMENT',
      entityId: row.id,
      meta: { branchName: branch.name, direction: dto.direction, businessDate: day, amount: dto.amount, counterparty: row.counterparty },
    });
    return this.view(access, row, new Map());
  }

  /** Yinelenen istek: ilk kaydın güncel hali. Girme yetkisi yeniden aranır. */
  private async createdBefore(tx: Tx, access: Access, id: string) {
    const p = await tx.otherPayment.findUnique({ where: { id }, include: INCLUDE });
    if (!p) throw requestRecordRemoved();
    await coveredBranch(tx, access, p.branchId, ['FINANCE_MANAGE']);
    if (p.deletedAt) throw requestRecordRemoved();
    return this.view(access, p, await documentsOf(tx, 'OTHER_PAYMENT', [id]));
  }

  /** Düzenleme: onaylanmış kayıt değiştirilemez; reddedilen kayıt düzenlenince yeniden onaya düşer. */
  update(access: Access, id: string, dto: UpdateOtherPaymentDto) {
    return this.db.run(access, async (tx) => {
      const p = await tx.otherPayment.findUnique({ where: { id }, include: INCLUDE });
      if (!p || p.deletedAt) throw new NotFoundException('Kayıt bulunamadı.');
      const branch = await coveredBranch(tx, access, p.branchId, ['FINANCE_MANAGE']);
      if (p.status === 'APPROVED') throw new ConflictException('Onaylanmış kayıt değiştirilemez. Önce onayı geri alın.');
      const day = dto.businessDate ? mustDay(dto.businessDate) : dayOf(p.businessDate);
      if (day > businessToday(branch, this.now())) throw new BadRequestException('İleri tarihli kayıt girilemez.');
      const updated = await tx.otherPayment.update({
        where: { id },
        data: {
          ...(dto.direction ? { direction: dto.direction } : {}),
          businessDate: dbDate(day),
          ...(dto.counterparty !== undefined ? { counterparty: clean(dto.counterparty) } : {}),
          ...(dto.description !== undefined ? { description: clean(dto.description) ?? '' } : {}),
          ...(dto.paymentMethod ? { paymentMethod: dto.paymentMethod } : {}),
          ...(dto.amount !== undefined ? { amount: dto.amount } : {}),
          status: 'PENDING',
          decidedAt: null,
          decidedById: null,
          decidedByName: null,
          rejectReason: null,
        },
        include: INCLUDE,
      });
      await audit(tx, access, {
        action: 'finance.other_payment_updated',
        entityType: 'OTHER_PAYMENT',
        entityId: id,
        meta: { branchName: branch.name, before: { amount: p.amount, direction: p.direction, businessDate: dayOf(p.businessDate), status: p.status }, after: { amount: updated.amount, direction: updated.direction, businessDate: day } },
      });
      return this.view(access, updated, await documentsOf(tx, 'OTHER_PAYMENT', [id]));
    });
  }

  remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const p = await tx.otherPayment.findUnique({ where: { id }, include: INCLUDE });
      if (!p || p.deletedAt) throw new NotFoundException('Kayıt bulunamadı.');
      const branch = await coveredBranch(tx, access, p.branchId, ['FINANCE_MANAGE']);
      if (p.status === 'APPROVED') throw new ConflictException('Onaylanmış kayıt silinemez. Önce onayı geri alın.');
      await tx.otherPayment.update({ where: { id }, data: { deletedAt: this.now(), deletedById: access.membershipId } });
      await audit(tx, access, {
        action: 'finance.other_payment_deleted',
        entityType: 'OTHER_PAYMENT',
        entityId: id,
        meta: { branchName: branch.name, direction: p.direction, businessDate: dayOf(p.businessDate), amount: p.amount, description: p.description },
      });
    });
  }

  /** Onaylar, reddeder ya da kararı geri alır (yeniden onay bekler). */
  decide(access: Access, id: string, decision: 'APPROVED' | 'REJECTED' | 'PENDING', reason?: string) {
    return this.db.run(access, async (tx) => {
      const p = await tx.otherPayment.findUnique({ where: { id }, include: INCLUDE });
      if (!p || p.deletedAt) throw new NotFoundException('Kayıt bulunamadı.');
      const branch = await coveredBranch(tx, access, p.branchId, ['FINANCE_APPROVE']);
      if (p.status === decision) throw new ConflictException(decision === 'PENDING' ? 'Bu kayıt zaten onay bekliyor.' : 'Bu kayıt için karar zaten verilmiş.');
      const name = await actorName(tx, access);
      const updated = await tx.otherPayment.update({
        where: { id },
        data:
          decision === 'PENDING'
            ? { status: 'PENDING', decidedAt: null, decidedById: null, decidedByName: null, rejectReason: null }
            : { status: decision, decidedAt: this.now(), decidedById: access.membershipId, decidedByName: name, rejectReason: decision === 'REJECTED' ? clean(reason) : null },
        include: INCLUDE,
      });
      await audit(tx, access, {
        action: 'finance.other_payment_decided',
        entityType: 'OTHER_PAYMENT',
        entityId: id,
        meta: { branchName: branch.name, direction: p.direction, amount: p.amount, from: p.status, to: decision, reason: clean(reason) },
      });
      return this.view(access, updated, await documentsOf(tx, 'OTHER_PAYMENT', [id]));
    });
  }
}
