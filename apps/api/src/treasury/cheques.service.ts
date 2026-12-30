import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName, businessToday, coveredBranch, dbDate, finBranch, requireAny } from '../finance/finance-common';
import { clean, dayOf, ledgerScope, tableFile, tl } from '../finance/ledger-common';
import { CreateChequeDto, ChequeQueryDto, ChequeTransitionDto } from './treasury.dto';
import { documentsOf } from '../finance/expenses.service';
import { MoneyDocs } from './money-docs';
import {
  addDay,
  CHEQUE_ACTION_LABEL,
  CHEQUE_STATUS_LABEL,
  ChequeDirection,
  ChequeStatus,
  diffDays,
  dayStr,
  initialStatus,
  INSTRUMENT_LABEL,
  Instrument,
  isDay,
  nextSteps,
  tlText,
  transitionError,
  TREASURY_READERS,
} from './treasury';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const CHEQUE_INCLUDE = {} satisfies Prisma.ChequeInclude;
type ChequeRow = Prisma.ChequeGetPayload<{ include: typeof CHEQUE_INCLUDE }>;

const MAX_LIST = 1000;

/** Çek ve senet portföyü. Cari etkisi ödeme/tahsilat belgeleriyle yazılır. */
@Injectable()
export class ChequesService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly docs: MoneyDocs,
  ) {}

  private async today(tx: Tx, access: Access, businessId?: string) {
    const scope = await ledgerScope(tx, access, TREASURY_READERS, businessId ? { businessId } : {});
    return { scope, today: scope.branches[0] ? businessToday(scope.branches[0], this.now()) : dayStr(this.now()) };
  }

  private async names(tx: Tx, rows: ChequeRow[]) {
    const partyIds = [...new Set(rows.flatMap((r) => [r.partyId, r.endorsedToId].filter(Boolean) as string[]))];
    const bankIds = [...new Set(rows.map((r) => r.bankAccountId).filter(Boolean) as string[])];
    const branchIds = [...new Set(rows.map((r) => r.branchId))];
    const [parties, banks, branches] = await Promise.all([
      partyIds.length ? tx.ledgerParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } }) : [],
      bankIds.length ? tx.bankAccount.findMany({ where: { id: { in: bankIds } }, select: { id: true, name: true } }) : [],
      tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }),
    ]);
    return {
      party: new Map(parties.map((p) => [p.id, p.name])),
      bank: new Map(banks.map((b) => [b.id, b.name])),
      branch: new Map(branches.map((b) => [b.id, b.name])),
    };
  }

  private view(r: ChequeRow, n: Awaited<ReturnType<ChequesService['names']>>, access: Access, today: string) {
    const direction = r.direction as ChequeDirection;
    const status = r.status as ChequeStatus;
    const canApprove = access.coversBranch('INVOICE_APPROVE', { id: r.branchId, businessId: r.businessId });
    return {
      id: r.id,
      businessId: r.businessId,
      branchId: r.branchId,
      branchName: n.branch.get(r.branchId) ?? '',
      direction,
      instrument: r.instrument as Instrument,
      instrumentLabel: labelText(INSTRUMENT_LABEL[r.instrument as Instrument]),
      status,
      statusLabel: labelText(CHEQUE_STATUS_LABEL[status]),
      partyId: r.partyId,
      partyName: n.party.get(r.partyId) ?? '',
      serialNo: r.serialNo,
      bankName: r.bankName,
      drawerName: r.drawerName,
      amount: r.amount,
      issueDate: dayOf(r.issueDate),
      dueDate: dayOf(r.dueDate),
      daysToDue: diffDays(today, dayOf(r.dueDate)),
      endorsedToId: r.endorsedToId,
      endorsedToName: r.endorsedToId ? (n.party.get(r.endorsedToId) ?? null) : null,
      bankAccountId: r.bankAccountId,
      bankAccountName: r.bankAccountId ? (n.bank.get(r.bankAccountId) ?? null) : null,
      documentId: r.documentId,
      note: r.note,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
      next: canApprove ? nextSteps(direction, status) : [],
      canApprove,
    };
  }

  private async detail(tx: Tx, access: Access, id: string, today: string) {
    const r = await tx.cheque.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Çek ya da senet bulunamadı.');
    const events = await tx.chequeEvent.findMany({ where: { chequeId: id }, orderBy: { createdAt: 'asc' } });
    const docIds = events.map((e) => e.documentId).filter(Boolean) as string[];
    const docs = docIds.length ? await tx.ledgerInvoice.findMany({ where: { id: { in: docIds } }, select: { id: true, documentNo: true } }) : [];
    const docNo = new Map(docs.map((d) => [d.id, d.documentNo]));
    // s-finans: çek/senet görüntüsü (taranmış ön/arka yüz ya da PDF).
    const images = (await documentsOf(tx, 'CHEQUE', [id])).get(id) ?? [];
    return {
      ...this.view(r, await this.names(tx, [r]), access, today),
      documents: images,
      canAttach: access.coversBranch('INVOICE_APPROVE', { id: r.branchId, businessId: r.businessId }) || access.coversBranch('FINANCE_MANAGE', { id: r.branchId, businessId: r.businessId }),
      history: events.map((e) => ({
        from: e.fromStatus as ChequeStatus | null,
        to: e.toStatus as ChequeStatus,
        label: e.fromStatus ? CHEQUE_STATUS_LABEL[e.toStatus as ChequeStatus] : 'Kaydedildi',
        date: dayOf(e.eventDate),
        note: e.note,
        actorName: e.actorName,
        at: e.createdAt.toISOString(),
        documentId: e.documentId,
        documentNo: e.documentId ? (docNo.get(e.documentId) ?? null) : null,
        effect: e.effect,
      })),
    };
  }

  private where(q: ChequeQueryDto, businessIds: string[], branchIds: string[]): Prisma.ChequeWhereInput {
    const text = clean(q.q);
    return {
      businessId: { in: businessIds },
      branchId: { in: branchIds },
      ...(q.direction ? { direction: q.direction } : {}),
      ...(q.status === 'OPEN' ? { status: { in: ['PORTFOLIO', 'ENDORSED', 'ISSUED', 'BOUNCED'] } } : q.status ? { status: q.status } : {}),
      ...(q.dueFrom || q.dueTo ? { dueDate: { ...(q.dueFrom ? { gte: dbDate(q.dueFrom) } : {}), ...(q.dueTo ? { lte: dbDate(q.dueTo) } : {}) } } : {}),
      ...(text
        ? {
            OR: [
              trContains('serialNo', text),
              trContains('bankName', text),
              trContains('drawerName', text),
              trContains('note', text),
            ],
          }
        : {}),
    };
  }

  list(access: Access, q: ChequeQueryDto) {
    requireAny(access, TREASURY_READERS);
    return this.db.run(access, async (tx) => {
      const { scope, today } = await this.today(tx, access, q.businessId);
      const text = clean(q.q);
      const where = this.where(q, scope.businessIds, scope.branchIds);
      if (text) {
        const parties = await tx.ledgerParty.findMany({ where: { businessId: { in: scope.businessIds }, ...trContains('name', text) }, select: { id: true }, take: 200 });
        if (parties.length) (where.OR as Prisma.ChequeWhereInput[]).push({ partyId: { in: parties.map((p) => p.id) } });
      }
      const rows = await tx.cheque.findMany({ where, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }], take: MAX_LIST });
      const n = await this.names(tx, rows);
      const imageCounts = rows.length ? await tx.financeDocument.groupBy({ by: ['ownerId'], where: { ownerType: 'CHEQUE', ownerId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }) : [];
      const imageOf = new Map(imageCounts.map((c) => [c.ownerId, c._count._all]));
      const items = rows.map((r) => ({ ...this.view(r, n, access, today), imageCount: imageOf.get(r.id) ?? 0 }));
      // Özet, süzgeçten bağımsız: işletmenin bütün açık çekleri.
      const open = await tx.cheque.findMany({
        where: { businessId: { in: scope.businessIds }, branchId: { in: scope.branchIds }, status: { in: ['PORTFOLIO', 'ENDORSED', 'ISSUED'] } },
        select: { direction: true, status: true, amount: true, dueDate: true },
      });
      const weekEnd = addDay(today, 6);
      const totals = { receivedPortfolio: 0, receivedPortfolioCount: 0, endorsed: 0, issuedOutstanding: 0, issuedOutstandingCount: 0, overdueCount: 0, dueThisWeek: 0 };
      for (const c of open) {
        const due = dayOf(c.dueDate);
        if (c.status === 'PORTFOLIO') {
          totals.receivedPortfolio += c.amount;
          totals.receivedPortfolioCount += 1;
        } else if (c.status === 'ENDORSED') totals.endorsed += c.amount;
        else {
          totals.issuedOutstanding += c.amount;
          totals.issuedOutstandingCount += 1;
        }
        if (c.status !== 'ENDORSED') {
          if (due < today) totals.overdueCount += 1;
          else if (due <= weekEnd) totals.dueThisWeek += c.amount;
        }
      }
      return { items, totals, truncated: rows.length === MAX_LIST };
    });
  }

  async export(access: Access, q: ChequeQueryDto, lang: Lang = 'tr') {
    const { items } = await this.list(access, { ...q });
    return tableFile(
      q.format,
      `cek-senet-${dayStr(this.now())}`,
      t(lang, 'Çek ve senet'),
      [
        { header: t(lang, 'Yön'), value: (r: (typeof items)[number]) => (r.direction === 'RECEIVED' ? 'Alınan' : 'Verilen'), width: 10 },
        { header: t(lang, 'Tür'), value: (r) => r.instrumentLabel, width: 8 },
        { header: t(lang, 'Seri no'), value: (r) => r.serialNo, width: 14 },
        { header: t(lang, 'Cari'), value: (r) => r.partyName, width: 28 },
        { header: t(lang, 'Banka'), value: (r) => r.bankName ?? '', width: 18 },
        { header: t(lang, 'Keşideci'), value: (r) => r.drawerName ?? '', width: 22 },
        { header: t(lang, 'Düzenleme'), value: (r) => r.issueDate, width: 12 },
        { header: t(lang, 'Vade'), value: (r) => r.dueDate, width: 12 },
        { header: t(lang, 'Tutar (TL)'), value: (r) => tl(r.amount), width: 14 },
        { header: t(lang, 'Durum'), value: (r) => r.statusLabel, width: 14 },
        { header: t(lang, 'Ciro edilen'), value: (r) => r.endorsedToName ?? '', width: 22 },
        { header: t(lang, 'Şube'), value: (r) => r.branchName, width: 18 },
      ],
      items,
      { rows: items.length, businessId: q.businessId ?? null },
      [t(lang, 'Toplam'), '', '', '', '', '', '', '', tl(items.reduce((a, r) => a + r.amount, 0)), '', '', ''],
    );
  }

  get(access: Access, id: string) {
    requireAny(access, TREASURY_READERS);
    return this.db.run(access, async (tx) => {
      const r = await tx.cheque.findUnique({ where: { id }, select: { branchId: true, businessId: true } });
      if (!r) throw new NotFoundException('Çek ya da senet bulunamadı.');
      const branch = await coveredBranch(tx, access, r.branchId, TREASURY_READERS);
      return this.detail(tx, access, id, businessToday(branch, this.now()));
    });
  }

  /** Alınan çek: müşteriden tahsilat; verilen çek: tedarikçiye ödeme yazılır. */
  create(access: Access, dto: CreateChequeDto) {
    requireAny(access, ['INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, ['INVOICE_APPROVE'], { active: true });
      if (!isDay(dto.issueDate) || !isDay(dto.dueDate)) throw new BadRequestException('Tarih geçersiz.');
      if (dto.dueDate < dto.issueDate) throw new BadRequestException('Vade, düzenleme tarihinden önce olamaz.');
      const party = await tx.ledgerParty.findFirst({ where: { id: dto.partyId, businessId: branch.businessId } });
      if (!party) throw new BadRequestException('Cari bu işletmede bulunamadı.');
      if (party.archivedAt) throw new ConflictException(tmsg('{name} arşivde.', { name: party.name }));
      const received = dto.direction === 'RECEIVED';
      if (received && !party.isCustomer) throw new BadRequestException('Alınan çek ya da senet bir müşteri carisinden gelmeli.');
      if (!received && !party.isSupplier) throw new BadRequestException('Verilen çek ya da senet bir tedarikçi carisine verilmeli.');
      const serialNo = clean(dto.serialNo) as string;
      // Aynı anda gelen eş istekler sıraya girer; ikincisi ilk kaydı görür, cariye ikinci tahsilat ya da ödeme yazılmaz.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${['cek', branch.businessId, dto.direction, dto.partyId.toLowerCase(), serialNo].join(':')},0))`;
      const dup = await tx.cheque.findFirst({ where: { businessId: branch.businessId, direction: dto.direction, serialNo, partyId: dto.partyId, status: { notIn: ['RETURNED'] } }, select: { id: true } });
      if (dup) throw new ConflictException(tmsg('{serialNo} seri numaralı belge bu cari için zaten kayıtlı.', { serialNo }));
      const actor = await actorName(tx, access);
      const today = businessToday(branch, this.now());
      const kindLabel = INSTRUMENT_LABEL[dto.instrument];
      const doc = await this.docs.create(tx, access, {
        kind: received ? 'COLLECTION' : 'PAYMENT',
        branchId: branch.id,
        businessId: branch.businessId,
        partyId: party.id,
        partyName: party.name,
        amount: dto.amount,
        date: dto.issueDate > today ? today : dto.issueDate,
        description: `${received ? 'Alınan' : 'Verilen'} ${kindLabel.toLocaleLowerCase('tr-TR')} ${serialNo}, vade ${dto.dueDate}`,
        prefix: 'CEK',
        actor,
      });
      const status = initialStatus(dto.direction);
      const row = await tx.cheque.create({
        data: {
          accountId: access.accountId,
          businessId: branch.businessId,
          branchId: branch.id,
          direction: dto.direction,
          instrument: dto.instrument,
          status,
          partyId: party.id,
          serialNo,
          bankName: dto.instrument === 'NOTE' ? null : clean(dto.bankName ?? null),
          drawerName: clean(dto.drawerName ?? null),
          amount: dto.amount,
          issueDate: dbDate(dto.issueDate),
          dueDate: dbDate(dto.dueDate),
          documentId: doc.id,
          note: clean(dto.note ?? null),
          createdById: access.membershipId,
          createdByName: actor,
        },
      });
      const effect = received ? `${party.name} carisine ${tlText(dto.amount)} tahsilat yazıldı.` : `${party.name} carisine ${tlText(dto.amount)} ödeme yazıldı.`;
      await tx.chequeEvent.create({ data: { accountId: access.accountId, chequeId: row.id, fromStatus: null, toStatus: status, eventDate: dbDate(today), note: row.note, documentId: doc.id, effect, actorId: access.membershipId, actorName: actor } });
      await audit(tx, access, {
        action: 'cheque.created',
        entityType: 'CHEQUE',
        entityId: row.id,
        meta: { direction: dto.direction, instrument: dto.instrument, serialNo, partyName: party.name, amount: dto.amount, dueDate: dto.dueDate, documentNo: doc.documentNo, branchName: branch.name },
      });
      return this.detail(tx, access, row.id, today);
    });
  }

  transition(access: Access, id: string, dto: ChequeTransitionDto) {
    requireAny(access, ['INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const r = await tx.cheque.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Çek ya da senet bulunamadı.');
      const branch = await coveredBranch(tx, access, r.branchId, ['INVOICE_APPROVE']);
      const today = businessToday(branch, this.now());
      await this.applyTransition(tx, access, r, dto.to, { partyId: dto.partyId, bankAccountId: dto.bankAccountId, date: dto.date ?? today, note: dto.note, today });
      return this.detail(tx, access, id, today);
    });
  }

  /**
   * Durum geçişi ve cari etkisi. Banka eşlemesi de (tahsil / ödendi) bunu
   * çağırır; çağıranın işlemi içinde çalışır.
   */
  async applyTransition(
    tx: Tx,
    access: Access,
    r: ChequeRow,
    to: ChequeStatus,
    o: { partyId?: string; bankAccountId?: string; date: string; note?: string | null; today: string; source?: string },
  ) {
    const direction = r.direction as ChequeDirection;
    const from = r.status as ChequeStatus;
    const err = transitionError(direction, from, to);
    if (err) throw new ConflictException(err);
    if (!isDay(o.date) || o.date > o.today) throw new BadRequestException('İşlem tarihi bugünden sonra olamaz.');
    const step = nextSteps(direction, from).find((s) => s.to === to)!;
    const note = clean(o.note ?? null);
    if (step.needs.includes('reason') && (!note || note.length < 3)) throw new BadRequestException('Bu geçiş için gerekçe yazın (en az 3 karakter).');
    const actor = await actorName(tx, access);
    const effects: string[] = [];
    let documentId: string | null = null;
    const data: Prisma.ChequeUpdateInput = { status: to };

    if (to === 'ENDORSED') {
      if (!o.partyId) throw new BadRequestException('Ciro edilecek tedarikçiyi seçin.');
      const supplier = await tx.ledgerParty.findFirst({ where: { id: o.partyId, businessId: r.businessId, isSupplier: true, archivedAt: null } });
      if (!supplier) throw new BadRequestException('Ciro yalnız bu işletmenin etkin bir tedarikçisine yapılır.');
      const doc = await this.docs.create(tx, access, {
        kind: 'PAYMENT',
        branchId: r.branchId,
        businessId: r.businessId,
        partyId: supplier.id,
        partyName: supplier.name,
        amount: r.amount,
        date: o.date,
        description: `Ciro edilen ${INSTRUMENT_LABEL[r.instrument as Instrument].toLocaleLowerCase('tr-TR')} ${r.serialNo}`,
        prefix: 'CEK',
        actor,
      });
      documentId = doc.id;
      data.endorsedToId = supplier.id;
      data.endorseDocumentId = doc.id;
      effects.push(`${supplier.name} carisine ${tlText(r.amount)} ödeme yazıldı.`);
    }

    if (to === 'COLLECTED' || to === 'PAID') {
      if (o.bankAccountId) {
        const bank = await tx.bankAccount.findFirst({ where: { id: o.bankAccountId, businessId: r.businessId } });
        if (!bank) throw new BadRequestException('Banka hesabı bu işletmede bulunamadı.');
        data.bankAccountId = bank.id;
      }
      effects.push(to === 'COLLECTED' ? 'Çek tahsil edildi; cari bakiye kayıtta zaten işlenmişti.' : 'Çek ödendi; cari bakiye kayıtta zaten işlenmişti.');
    }

    if (to === 'BOUNCED' || to === 'RETURNED') {
      const reason = `${CHEQUE_STATUS_LABEL[to]}: ${note}`;
      // Önce cirodan doğan ödeme, sonra ilk belge geri alınır: cari bakiyeler eski hâline döner.
      if (r.endorseDocumentId) {
        const t = await this.docs.cancel(tx, access, r.endorseDocumentId, reason, actor);
        if (t) effects.push(`Ciro ödemesi geri alındı: ${t}`);
      }
      if (r.documentId) {
        const t = await this.docs.cancel(tx, access, r.documentId, reason, actor);
        if (t) effects.push(direction === 'RECEIVED' ? `Müşteri tahsilatı geri alındı: ${t}` : `Tedarikçi ödemesi geri alındı: ${t}`);
      }
    }

    const moved = await tx.cheque.updateMany({ where: { id: r.id, status: from }, data: data as Prisma.ChequeUpdateManyMutationInput });
    if (!moved.count) throw new ConflictException('Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.');
    if (data.endorsedToId || data.bankAccountId) {
      await tx.cheque.update({ where: { id: r.id }, data: { ...(o.partyId && to === 'ENDORSED' ? { endorsedToId: o.partyId } : {}), ...(data.bankAccountId ? { bankAccountId: data.bankAccountId as string } : {}) } });
    }
    const effect = effects.join(' ') || null;
    await tx.chequeEvent.create({
      data: { accountId: access.accountId, chequeId: r.id, fromStatus: from, toStatus: to, eventDate: dbDate(o.date), note: note ?? o.source ?? null, documentId, effect, actorId: access.membershipId, actorName: actor },
    });
    await audit(tx, access, {
      action: 'cheque.transitioned',
      entityType: 'CHEQUE',
      entityId: r.id,
      meta: { serialNo: r.serialNo, direction, from, to, label: CHEQUE_ACTION_LABEL[to], amount: r.amount, note, effect, source: o.source ?? null },
    });
    return effect;
  }

  /** Banka eşlemesi geri alınınca tahsil / ödendi durumu geri döner. Cari etkisi yoktur. */
  async undoSettlement(tx: Tx, access: Access, chequeId: string, reason: string) {
    const r = await tx.cheque.findUnique({ where: { id: chequeId } });
    if (!r) return;
    const back: ChequeStatus | null = r.status === 'COLLECTED' ? 'PORTFOLIO' : r.status === 'PAID' ? 'ISSUED' : null;
    if (!back) return;
    const actor = await actorName(tx, access);
    await tx.cheque.update({ where: { id: chequeId }, data: { status: back, bankAccountId: null } });
    await tx.chequeEvent.create({
      data: { accountId: access.accountId, chequeId, fromStatus: r.status, toStatus: back, eventDate: dbDate(businessToday(await finBranch(tx, r.branchId), this.now())), note: `Banka eşlemesi geri alındı: ${reason}`, effect: null, actorId: access.membershipId, actorName: actor },
    });
    await audit(tx, access, { action: 'cheque.transitioned', entityType: 'CHEQUE', entityId: chequeId, meta: { serialNo: r.serialNo, from: r.status, to: back, note: reason, source: 'BANK_UNMATCH' } });
  }
}
