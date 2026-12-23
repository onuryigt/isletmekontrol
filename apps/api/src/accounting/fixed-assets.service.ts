/**
 * Demirbaş kartı: elle ya da onaylı alış faturası kaleminden oluşturma,
 * yıllık amortisman tablosu (hesaplanır, saklanmaz), zimmet geçmişi, elden
 * çıkarma ve Excel dökümü.
 *
 * Yetki: görmek FINANCE_VIEW (şube kapsamı), yazmak FINANCE_MANAGE (şube kapsamı).
 * Her yazma denetim kaydına düşer. Kapanmış döneme tarihli alış/elden çıkarma
 * girilemez (dönem kilidi).
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, RequestKey, requestKey, seenRequest } from '../db/request-repeat';
import { actorName, businessToday, coveredBranch, dbDate, FinBranch, mustDay, visibleBranches } from '../finance/finance-common';
import { CsvColumn } from '../reports/csv';
import { ExportFile, exportFile } from '../stock/stock-products.service';
import { ASSET_CATEGORIES, AssetCategory, bookValueAt, DEPRECIATION_METHODS, DepreciationMethod, depreciationSchedule, normalizeAccountCode } from './accounting';
import { AssetFromInvoiceDto, AssetQueryDto, AssignAssetDto, CreateAssetDto, DisposeAssetDto, InvoiceLineQueryDto, ReturnAssetDto, UpdateAssetDto } from './accounting.dto';
import { assertPeriodOpen } from './period-lock';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';

const READ = ['FINANCE_VIEW', 'FINANCE_MANAGE'] as const;
const WRITE = ['FINANCE_MANAGE'] as const;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const LIST_LIMIT = 1000;

/** Açık zimmeti, üyeliği kapanmış (işten ayrılmış) ya da silinmiş kişide olan üyelik kimlikleri. */
async function leftHolders(tx: Tx, rows: { assignments: { membershipId: string | null; returnedAt: Date | null }[] }[]): Promise<Set<string>> {
  const ids = [...new Set(rows.flatMap((r) => r.assignments.filter((x) => !x.returnedAt && x.membershipId).map((x) => x.membershipId as string)))];
  if (!ids.length) return new Set();
  const live = await tx.membership.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true } });
  const ok = new Set(live.map((m) => m.id));
  return new Set(ids.filter((id) => !ok.has(id)));
}

const ASSET_INCLUDE = {
  assignments: { orderBy: [{ assignedAt: 'desc' }, { createdAt: 'desc' }] },
} satisfies Prisma.FixedAssetInclude;
type AssetRow = Prisma.FixedAssetGetPayload<{ include: typeof ASSET_INCLUDE }>;

@Injectable()
export class FixedAssetsService {
  constructor(private readonly db: PrismaService) {}

  now() {
    return new Date();
  }

  private view(a: AssetRow, branchName: string, today: string, left: ReadonlySet<string> = new Set()) {
    const schedule = depreciationSchedule({ cost: a.cost, salvageValue: a.salvageValue, usefulLifeYears: a.usefulLifeYears, method: a.method as DepreciationMethod, acquisitionYear: a.acquisitionDate.getUTCFullYear() });
    const at = a.disposedAt ? dayOf(a.disposedAt) : today;
    const book = bookValueAt(schedule, a.cost, at);
    const holder = a.assignments.find((x) => !x.returnedAt) ?? null;
    return {
      id: a.id,
      businessId: a.businessId,
      branch: { id: a.branchId, name: branchName },
      code: a.code,
      name: a.name,
      category: a.category as AssetCategory,
      categoryLabel: ASSET_CATEGORIES[a.category as AssetCategory]?.label ?? a.category,
      serialNo: a.serialNo,
      acquisitionDate: dayOf(a.acquisitionDate),
      cost: a.cost,
      salvageValue: a.salvageValue,
      usefulLifeYears: a.usefulLifeYears,
      method: a.method as DepreciationMethod,
      methodLabel: DEPRECIATION_METHODS[a.method as DepreciationMethod] ?? a.method,
      accountCode: a.accountCode,
      sourceInvoiceId: a.sourceInvoiceId,
      status: a.status as 'ACTIVE' | 'DISPOSED',
      disposedAt: a.disposedAt ? dayOf(a.disposedAt) : null,
      disposalAmount: a.disposalAmount,
      disposalNote: a.disposalNote,
      note: a.note,
      accumulated: book.accumulated,
      netBookValue: book.net,
      /** Elden çıkarmada kâr/zarar: satış bedeli − net defter değeri. */
      disposalGain: a.disposedAt && a.disposalAmount !== null ? a.disposalAmount - book.net : null,
      // k-cihaz: zimmetli kişi işten ayrıldıysa (üyelik kapalı ya da silinmiş) "left" ile işaretlenir; demirbaş geri alınmalı.
      holder: holder ? { id: holder.id, name: holder.assigneeName, since: dayOf(holder.assignedAt), membershipId: holder.membershipId, left: !!holder.membershipId && left.has(holder.membershipId) } : null,
      createdByName: a.createdByName,
      createdAt: a.createdAt.toISOString(),
    };
  }

  private async load(tx: Tx, id: string) {
    const a = await tx.fixedAsset.findUnique({ where: { id }, include: ASSET_INCLUDE });
    if (!a) throw new NotFoundException('Demirbaş bulunamadı.');
    return a;
  }

  private async nextCode(tx: Tx, businessId: string) {
    // İşletme başına sıra: DMR-0001. Aynı anda iki kayıt çakışmasın diye işletme satırı kilitlenir.
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "businesses" WHERE "id" = ${businessId}::uuid FOR UPDATE`);
    const rows = await tx.fixedAsset.findMany({ where: { businessId, code: { startsWith: 'DMR-' } }, select: { code: true } });
    const max = rows.reduce((m, r) => Math.max(m, Number(r.code.slice(4)) || 0), 0);
    return `DMR-${String(max + 1).padStart(4, '0')}`;
  }

  list(access: Access, q: AssetQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, READ, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const branchName = new Map(branches.map((b) => [b.id, b.name]));
      const today = branches.length ? businessToday(branches.find((b) => !b.archived) ?? branches[0], this.now()) : dayOf(this.now());
      const text = q.q?.trim();
      const rows = await tx.fixedAsset.findMany({
        where: {
          branchId: { in: branches.map((b) => b.id) },
          ...(q.status && q.status !== 'ALL' ? { status: q.status } : {}),
          ...(q.category ? { category: q.category } : {}),
          ...(text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { code: { contains: text, mode: 'insensitive' } }, { serialNo: { contains: text, mode: 'insensitive' } }, { assignments: { some: { returnedAt: null, assigneeName: { contains: text, mode: 'insensitive' } } } }] } : {}),
        },
        include: ASSET_INCLUDE,
        orderBy: [{ status: 'asc' }, { code: 'asc' }],
        take: LIST_LIMIT + 1,
      });
      const left = await leftHolders(tx, rows);
      const items = rows.slice(0, LIST_LIMIT).map((a) => this.view(a, branchName.get(a.branchId) ?? '', today, left));
      const active = items.filter((i) => i.status === 'ACTIVE');
      const thisYear = Number(today.slice(0, 4));
      const yearDep = rows
        .filter((a) => a.status === 'ACTIVE')
        .reduce((s, a) => s + (depreciationSchedule({ cost: a.cost, salvageValue: a.salvageValue, usefulLifeYears: a.usefulLifeYears, method: a.method as DepreciationMethod, acquisitionYear: a.acquisitionDate.getUTCFullYear() }).find((r) => r.year === thisYear)?.depreciation ?? 0), 0);
      return {
        today,
        canManage: branches.some((b) => WRITE.some((p) => access.coversBranch(p, b))),
        manageBranches: branches.filter((b) => !b.archived && WRITE.some((p) => access.coversBranch(p, b))).map((b) => ({ id: b.id, name: b.name, businessId: b.businessId })),
        categories: Object.entries(ASSET_CATEGORIES).map(([key, v]) => ({ key, label: v.label, years: v.years })),
        methods: Object.entries(DEPRECIATION_METHODS).map(([key, label]) => ({ key, label })),
        summary: {
          count: active.length,
          cost: active.reduce((s, a) => s + a.cost, 0),
          netBookValue: active.reduce((s, a) => s + a.netBookValue, 0),
          yearDepreciation: yearDep,
          unassigned: active.filter((a) => !a.holder).length,
          /** İşten ayrılmış kişide kalan demirbaş sayısı. */
          heldByLeavers: active.filter((a) => a.holder?.left).length,
        },
        truncated: rows.length > LIST_LIMIT,
        items,
      };
    });
  }

  detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const a = await this.load(tx, id);
      const branch = await coveredBranch(tx, access, a.branchId, READ);
      const today = businessToday(branch, this.now());
      const schedule = depreciationSchedule({ cost: a.cost, salvageValue: a.salvageValue, usefulLifeYears: a.usefulLifeYears, method: a.method as DepreciationMethod, acquisitionYear: a.acquisitionDate.getUTCFullYear() });
      let invoice: { id: string; documentNo: string; documentDate: string; partyName: string | null } | null = null;
      if (a.sourceInvoiceId) {
        const inv = await tx.ledgerInvoice.findUnique({ where: { id: a.sourceInvoiceId }, select: { id: true, documentNo: true, documentDate: true, party: { select: { name: true } } } });
        if (inv) invoice = { id: inv.id, documentNo: inv.documentNo, documentDate: dayOf(inv.documentDate), partyName: inv.party?.name ?? null };
      }
      return {
        ...this.view(a, branch.name, today, await leftHolders(tx, [a])),
        canManage: WRITE.some((p) => access.coversBranch(p, branch)),
        schedule,
        invoice,
        assignments: a.assignments.map((x) => ({ id: x.id, name: x.assigneeName, membershipId: x.membershipId, assignedAt: dayOf(x.assignedAt), returnedAt: x.returnedAt ? dayOf(x.returnedAt) : null, note: x.note, assignedByName: x.assignedByName, returnedByName: x.returnedByName })),
      };
    });
  }

  private checkValues(v: { cost: number; salvageValue?: number; usefulLifeYears: number; category: string; method: string }) {
    if (!(v.category in ASSET_CATEGORIES)) throw new BadRequestException('Demirbaş türünü seçin.');
    if (!(v.method in DEPRECIATION_METHODS)) throw new BadRequestException('Amortisman yöntemini seçin.');
    if ((v.salvageValue ?? 0) >= v.cost) throw new BadRequestException('Hurda değeri maliyetten küçük olmalı.');
  }

  private code(raw: string | null | undefined) {
    try {
      return normalizeAccountCode(raw);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  private async assertMember(tx: Tx, membershipId: string | null | undefined) {
    if (!membershipId) return;
    const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { id: true, status: true } });
    if (!m) throw new BadRequestException('Zimmetlenecek kişi bu hesapta değil.');
    if (m.status !== 'ACTIVE') throw new BadRequestException('Bu kişinin üyeliği kapalı; ayrılan personele zimmet açılamaz.');
  }

  create(access: Access, dto: CreateAssetDto) {
    const request = requestKey(access, ['fixed-asset'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, WRITE, { active: true });
      if (request && (await seenRequest(tx, access, request))) return { ...(await this.detailIn(tx, access, request.id)), duplicate: true };
      const day = mustDay(dto.acquisitionDate, 'Alış tarihi');
      if (day > businessToday(branch, this.now())) throw new BadRequestException('İleri tarihli demirbaş girilemez.');
      const method = dto.method ?? 'STRAIGHT_LINE';
      this.checkValues({ ...dto, method });
      await assertPeriodOpen(tx, branch.businessId, day);
      await this.assertMember(tx, dto.assignee?.membershipId);
      const id = await this.insert(tx, access, branch, {
        name: dto.name.trim(),
        category: dto.category,
        serialNo: dto.serialNo?.trim() || null,
        acquisitionDate: day,
        cost: dto.cost,
        salvageValue: dto.salvageValue ?? 0,
        usefulLifeYears: dto.usefulLifeYears,
        method,
        accountCode: this.code(dto.accountCode),
        note: dto.note?.trim() || null,
        sourceInvoiceId: null,
        sourceInvoiceLineId: null,
        assignee: dto.assignee?.name?.trim() ? { name: dto.assignee.name.trim(), membershipId: dto.assignee.membershipId ?? null } : null,
        request,
      });
      return this.detailIn(tx, access, id);
    }));
  }

  private async insert(
    tx: Tx,
    access: Access,
    branch: FinBranch,
    v: {
      name: string;
      category: string;
      serialNo: string | null;
      acquisitionDate: string;
      cost: number;
      salvageValue: number;
      usefulLifeYears: number;
      method: string;
      accountCode: string | null;
      note: string | null;
      sourceInvoiceId: string | null;
      sourceInvoiceLineId: string | null;
      assignee: { name: string; membershipId: string | null } | null;
      request?: RequestKey;
    },
  ) {
    const actor = await actorName(tx, access);
    const code = await this.nextCode(tx, branch.businessId);
    const { assignee, acquisitionDate, request, ...rest } = v;
    const row = await tx.fixedAsset.create({
      data: { id: request?.id, accountId: access.accountId, businessId: branch.businessId, branchId: branch.id, code, ...rest, acquisitionDate: dbDate(acquisitionDate), createdById: access.userId ?? null, createdByName: actor },
    });
    if (assignee) {
      await tx.fixedAssetAssignment.create({ data: { accountId: access.accountId, assetId: row.id, membershipId: assignee.membershipId, assigneeName: assignee.name, assignedAt: dbDate(acquisitionDate), assignedByName: actor } });
    }
    await audit(tx, access, {
      action: 'accounting.asset_created',
      entityType: 'FIXED_ASSET',
      entityId: row.id,
      meta: { code, name: v.name, cost: v.cost, branchName: branch.name, fromInvoice: !!v.sourceInvoiceLineId },
      request,
    });
    return row.id;
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    const a = await this.load(tx, id);
    const branch = await coveredBranch(tx, access, a.branchId, READ);
    return this.view(a, branch.name, businessToday(branch, this.now()), await leftHolders(tx, [a]));
  }

  update(access: Access, id: string, dto: UpdateAssetDto) {
    return this.db.run(access, async (tx) => {
      const a = await this.load(tx, id);
      const branch = await coveredBranch(tx, access, a.branchId, WRITE);
      if (a.status === 'DISPOSED') throw new ConflictException('Elden çıkarılan demirbaş düzeltilemez.');
      const next = {
        cost: dto.cost ?? a.cost,
        salvageValue: dto.salvageValue ?? a.salvageValue,
        usefulLifeYears: dto.usefulLifeYears ?? a.usefulLifeYears,
        category: dto.category ?? a.category,
        method: dto.method ?? a.method,
      };
      this.checkValues(next);
      const day = dto.acquisitionDate ? mustDay(dto.acquisitionDate, 'Alış tarihi') : dayOf(a.acquisitionDate);
      if (day > businessToday(branch, this.now())) throw new BadRequestException('İleri tarihli demirbaş girilemez.');
      // Maliyet ve tarih kapanmış dönemi etkiler: eski ve yeni tarih açık olmalı.
      if (dto.cost !== undefined || dto.acquisitionDate !== undefined || dto.salvageValue !== undefined || dto.usefulLifeYears !== undefined || dto.method !== undefined) {
        await assertPeriodOpen(tx, a.businessId, dayOf(a.acquisitionDate), day);
      }
      if (a.sourceInvoiceLineId && dto.cost !== undefined && dto.cost !== a.cost) throw new ConflictException('Faturadan oluşan demirbaşın maliyeti faturadan gelir; değiştirmek için faturayı düzeltin.');
      await tx.fixedAsset.update({
        where: { id },
        data: {
          ...next,
          acquisitionDate: dbDate(day),
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.serialNo !== undefined ? { serialNo: dto.serialNo?.trim() || null } : {}),
          ...(dto.accountCode !== undefined ? { accountCode: this.code(dto.accountCode) } : {}),
          ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
        },
      });
      await audit(tx, access, {
        action: 'accounting.asset_updated',
        entityType: 'FIXED_ASSET',
        entityId: id,
        meta: { code: a.code, before: { name: a.name, cost: a.cost, usefulLifeYears: a.usefulLifeYears, method: a.method }, after: { name: dto.name ?? a.name, ...next } },
      });
      return this.detailIn(tx, access, id);
    });
  }

  /** Faturadan demirbaşa dönüştürülebilecek kalemler: onaylı alış faturaları, henüz kartı olmayanlar. */
  invoiceLines(access: Access, q: InvoiceLineQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, WRITE, { businessId: q.businessId, includeArchived: false });
      const text = q.q?.trim();
      const lines = await tx.ledgerInvoiceLine.findMany({
        where: {
          invoice: { branchId: { in: branches.map((b) => b.id) }, kind: 'PURCHASE', status: 'APPROVED', isReturn: false },
          stockProductId: null,
          ...(text ? { OR: [{ productName: { contains: text, mode: 'insensitive' } }, { invoice: { documentNo: { contains: text, mode: 'insensitive' } } }, { invoice: { party: { name: { contains: text, mode: 'insensitive' } } } }] } : {}),
        },
        select: { id: true, productName: true, quantity: true, unit: true, base: true, otv: true, invoice: { select: { id: true, documentNo: true, documentDate: true, branchId: true, party: { select: { name: true } } } } },
        orderBy: [{ invoice: { documentDate: 'desc' } }, { sortOrder: 'asc' }],
        take: 200,
      });
      const used = new Set((await tx.fixedAsset.findMany({ where: { sourceInvoiceLineId: { in: lines.map((l) => l.id) } }, select: { sourceInvoiceLineId: true } })).map((a) => a.sourceInvoiceLineId));
      const branchName = new Map(branches.map((b) => [b.id, b.name]));
      return {
        items: lines
          .filter((l) => !used.has(l.id))
          .slice(0, 100)
          .map((l) => ({
            id: l.id,
            productName: l.productName,
            quantity: Number(l.quantity),
            unit: l.unit,
            cost: l.base + l.otv,
            invoice: { id: l.invoice.id, documentNo: l.invoice.documentNo, documentDate: dayOf(l.invoice.documentDate), partyName: l.invoice.party?.name ?? null, branchName: branchName.get(l.invoice.branchId) ?? '' },
          })),
      };
    });
  }

  /** Onaylı alış faturası kaleminden demirbaş: maliyet KDV hariç kalem tutarı, tarih fatura tarihi. */
  fromInvoice(access: Access, dto: AssetFromInvoiceDto) {
    return this.db.run(access, async (tx) => {
      const line = await tx.ledgerInvoiceLine.findUnique({
        where: { id: dto.invoiceLineId },
        select: { id: true, productName: true, base: true, otv: true, stockProductId: true, invoice: { select: { id: true, kind: true, status: true, isReturn: true, branchId: true, documentDate: true, businessId: true } } },
      });
      if (!line) throw new NotFoundException('Fatura kalemi bulunamadı.');
      const inv = line.invoice;
      const branch = await coveredBranch(tx, access, inv.branchId, WRITE, { active: true });
      if (inv.kind !== 'PURCHASE' || inv.isReturn) throw new BadRequestException('Yalnız alış faturası kalemi demirbaşa dönüştürülür.');
      if (inv.status !== 'APPROVED') throw new ConflictException('Fatura onaylı değil. Önce faturayı onaylayın.');
      if (line.stockProductId) throw new BadRequestException('Bu kalem stok ürününe bağlı; demirbaş olarak açılamaz.');
      const used = await tx.fixedAsset.findUnique({ where: { sourceInvoiceLineId: line.id }, select: { code: true } });
      if (used) throw new ConflictException(tmsg('Bu kalem için {code} numaralı demirbaş zaten açıldı.', { code: used.code }));
      const cost = line.base + line.otv;
      if (cost <= 0) throw new BadRequestException('Kalem tutarı sıfır; demirbaş açılamaz.');
      const category = dto.category ?? 'OTHER';
      const method = dto.method ?? 'STRAIGHT_LINE';
      const usefulLifeYears = dto.usefulLifeYears ?? ASSET_CATEGORIES[category as AssetCategory]?.years ?? 5;
      this.checkValues({ cost, salvageValue: dto.salvageValue ?? 0, usefulLifeYears, category, method });
      await this.assertMember(tx, dto.assignee?.membershipId);
      const id = await this.insert(tx, access, branch, {
        name: dto.name?.trim() || line.productName,
        category,
        serialNo: dto.serialNo?.trim() || null,
        acquisitionDate: dayOf(inv.documentDate),
        cost,
        salvageValue: dto.salvageValue ?? 0,
        usefulLifeYears,
        method,
        accountCode: this.code(dto.accountCode),
        note: dto.note?.trim() || null,
        sourceInvoiceId: inv.id,
        sourceInvoiceLineId: line.id,
        assignee: dto.assignee?.name?.trim() ? { name: dto.assignee.name.trim(), membershipId: dto.assignee.membershipId ?? null } : null,
      });
      return this.detailIn(tx, access, id);
    });
  }

  /**
   * Zimmet kişi seçicisi: hesaptaki etkin kişiler (ad ve şube bağı). Demirbaşı
   * yönetebilen herkes görür; personel listesini görme izni (MEMBER_VIEW) gerekmez,
   * yalnız ad ve kimlik döner. Şubesine bağlı (ya da bütün hesapta çalışan) kişiler önce gelir.
   */
  assignees(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, branchId, WRITE);
      const rows = await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, user: { select: { fullName: true, email: true } }, units: { select: { branchId: true, businessId: true } } },
      });
      const people = rows.map((m) => {
        const inBranch = !m.units.length || m.units.some((u) => u.branchId === branch.id || (!u.branchId && u.businessId === branch.businessId));
        return { membershipId: m.id, name: (m.user.fullName || m.user.email || '').trim() || 'Adsız kişi', inBranch };
      });
      people.sort((x, y) => Number(y.inBranch) - Number(x.inBranch) || x.name.localeCompare(y.name, 'tr'));
      return { items: people };
    });
  }

  /** Zimmetle: açık zimmet varsa bugün tarihiyle iade alınır, yenisi açılır. */
  assign(access: Access, id: string, dto: AssignAssetDto) {
    return this.db.run(access, async (tx) => {
      const a = await this.load(tx, id);
      const branch = await coveredBranch(tx, access, a.branchId, WRITE);
      if (a.status === 'DISPOSED') throw new ConflictException('Elden çıkarılan demirbaş zimmetlenemez.');
      await this.assertMember(tx, dto.membershipId);
      const today = businessToday(branch, this.now());
      const day = dto.date ? mustDay(dto.date, 'Zimmet tarihi') : today;
      if (day > today) throw new BadRequestException('İleri tarihli zimmet girilemez.');
      if (day < dayOf(a.acquisitionDate)) throw new BadRequestException('Zimmet tarihi alış tarihinden önce olamaz.');
      const actor = await actorName(tx, access);
      const open = a.assignments.find((x) => !x.returnedAt);
      if (open) {
        if (day < dayOf(open.assignedAt)) throw new BadRequestException('Yeni zimmet tarihi önceki zimmetin başlangıcından önce olamaz.');
        await tx.fixedAssetAssignment.update({ where: { id: open.id }, data: { returnedAt: dbDate(day), returnedByName: actor } });
      }
      const name = dto.name.trim();
      await tx.fixedAssetAssignment.create({ data: { accountId: access.accountId, assetId: id, membershipId: dto.membershipId ?? null, assigneeName: name, assignedAt: dbDate(day), note: dto.note?.trim() || null, assignedByName: actor } });
      await audit(tx, access, { action: 'accounting.asset_assigned', entityType: 'FIXED_ASSET', entityId: id, meta: { code: a.code, from: open?.assigneeName ?? null, to: name, date: day } });
      return this.detailIn(tx, access, id);
    });
  }

  returnAsset(access: Access, id: string, dto: ReturnAssetDto) {
    return this.db.run(access, async (tx) => {
      const a = await this.load(tx, id);
      const branch = await coveredBranch(tx, access, a.branchId, WRITE);
      const open = a.assignments.find((x) => !x.returnedAt);
      if (!open) throw new ConflictException('Demirbaş kimsede zimmetli değil.');
      const today = businessToday(branch, this.now());
      const day = dto.date ? mustDay(dto.date, 'İade tarihi') : today;
      if (day > today) throw new BadRequestException('İleri tarihli iade girilemez.');
      if (day < dayOf(open.assignedAt)) throw new BadRequestException('İade tarihi zimmet tarihinden önce olamaz.');
      const actor = await actorName(tx, access);
      await tx.fixedAssetAssignment.update({ where: { id: open.id }, data: { returnedAt: dbDate(day), returnedByName: actor, ...(dto.note?.trim() ? { note: [open.note, `İade: ${dto.note.trim()}`].filter(Boolean).join(' · ') } : {}) } });
      await audit(tx, access, { action: 'accounting.asset_returned', entityType: 'FIXED_ASSET', entityId: id, meta: { code: a.code, from: open.assigneeName, date: day } });
      return this.detailIn(tx, access, id);
    });
  }

  /** Elden çıkarma (satış, hurda, kayıp): açık zimmet kapanır, amortisman o gün durur. */
  dispose(access: Access, id: string, dto: DisposeAssetDto) {
    return this.db.run(access, async (tx) => {
      const a = await this.load(tx, id);
      const branch = await coveredBranch(tx, access, a.branchId, WRITE);
      if (a.status === 'DISPOSED') throw new ConflictException('Demirbaş zaten elden çıkarılmış.');
      const today = businessToday(branch, this.now());
      const day = dto.date ? mustDay(dto.date, 'Çıkış tarihi') : today;
      if (day > today) throw new BadRequestException('İleri tarihli çıkış girilemez.');
      if (day < dayOf(a.acquisitionDate)) throw new BadRequestException('Çıkış tarihi alış tarihinden önce olamaz.');
      await assertPeriodOpen(tx, a.businessId, day);
      const actor = await actorName(tx, access);
      const open = a.assignments.find((x) => !x.returnedAt);
      if (open) await tx.fixedAssetAssignment.update({ where: { id: open.id }, data: { returnedAt: dbDate(day < dayOf(open.assignedAt) ? dayOf(open.assignedAt) : day), returnedByName: actor } });
      await tx.fixedAsset.update({ where: { id }, data: { status: 'DISPOSED', disposedAt: dbDate(day), disposalAmount: dto.amount ?? null, disposalNote: dto.note.trim() } });
      await audit(tx, access, { action: 'accounting.asset_disposed', entityType: 'FIXED_ASSET', entityId: id, meta: { code: a.code, date: day, amount: dto.amount ?? null, note: dto.note.trim() } });
      return this.detailIn(tx, access, id);
    });
  }

  async export(access: Access, q: AssetQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    const list = await this.list(access, q);
    type Row = (typeof list.items)[number];
    const tl = (k: number | null) => (k === null ? '' : k / 100);
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Demirbaş no'), value: (r) => r.code },
      { header: t(lang, 'Ad'), value: (r) => r.name },
      { header: t(lang, 'Tür'), value: (r) => r.categoryLabel },
      { header: t(lang, 'Seri no'), value: (r) => r.serialNo ?? '' },
      { header: t(lang, 'Şube'), value: (r) => r.branch.name },
      { header: t(lang, 'Alış tarihi'), value: (r) => r.acquisitionDate },
      { header: t(lang, 'Maliyet (TL)'), value: (r) => tl(r.cost) },
      { header: t(lang, 'Hurda değeri (TL)'), value: (r) => tl(r.salvageValue) },
      { header: t(lang, 'Faydalı ömür (yıl)'), value: (r) => r.usefulLifeYears },
      { header: t(lang, 'Yöntem'), value: (r) => r.methodLabel },
      { header: t(lang, 'Birikmiş amortisman (TL)'), value: (r) => tl(r.accumulated) },
      { header: t(lang, 'Net defter değeri (TL)'), value: (r) => tl(r.netBookValue) },
      { header: t(lang, 'Zimmetli kişi'), value: (r) => r.holder?.name ?? '' },
      { header: t(lang, 'Zimmet tarihi'), value: (r) => r.holder?.since ?? '' },
      { header: t(lang, 'Hesap kodu'), value: (r) => r.accountCode ?? '' },
      { header: t(lang, 'Durum'), value: (r) => (r.status === 'ACTIVE' ? t(lang, 'Kullanımda') : t(lang, 'Elden çıkarıldı ({date})', { date: r.disposedAt })) },
    ];
    return exportFile(`demirbaslar-${list.today}`, t(lang, 'Demirbaşlar'), q.format, columns, list.items, { businessId: q.businessId ?? null });
  }
}
