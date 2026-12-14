/**
 * Satış ekranının ödeme yöntemleri (POS-1). İşletmeye aittir; ilk açılışta
 * Nakit, Kredi kartı ve Yemek kartı hazır gelir. Her yöntemin türü raporlara,
 * adı fişe ve kasa kapanışına gider. "Kasadaki karşılık": yöntem 47. aşamanın
 * gün sonu kapanış kalemine bağlanır; kalem yalnız belirli adları sayıyorsa
 * yöntemin adı o kaleme eklenir (kapanış formu POS ödemesini doğru kaleme yazar).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { SalePaymentMethod } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { PAYMENT_LABEL } from '../sales/normalized';
import { CreatePaymentMethodDto, type ReorderDto, TERMINAL_TYPES, TerminalType, UpdatePaymentMethodDto } from './pos.dto';

const PERM = 'POS_MANAGE';

export const DEFAULT_METHODS: ({ kind: SalePaymentMethod; name: string } & Partial<MethodFlags>)[] = [
  { kind: 'CASH', name: 'Nakit', terminalType: 'CASH', openDrawer: true, showChangeCalculator: true },
  { kind: 'CARD', name: 'Kredi kartı', terminalType: 'CARD', printReceipt: true },
  { kind: 'MEAL_CARD', name: 'Yemek kartı' },
];

/** POS-1b: yöntemin davranış bayrakları (satış paketiyle terminale iner; uygulanışı POS-5/6/9). */
export interface MethodFlags {
  terminalType: TerminalType;
  printReceipt: boolean;
  openDrawer: boolean;
  showChangeCalculator: boolean;
  allowCloseWithoutIntegration: boolean;
  /** D1-10: tek dokunuşla tam ödeme. */
  fastPayment: boolean;
  /** D1-10: kısayol tuşu (F1–F12) ya da boş. */
  shortcut: string | null;
}

export function methodFlags(m: { terminalType: string; printReceipt: boolean; openDrawer: boolean; showChangeCalculator: boolean; allowCloseWithoutIntegration: boolean; fastPayment?: boolean; shortcut?: string | null }): MethodFlags {
  return {
    fastPayment: !!m.fastPayment,
    shortcut: m.shortcut ?? null,
    terminalType: (TERMINAL_TYPES as readonly string[]).includes(m.terminalType) ? (m.terminalType as TerminalType) : 'NONE',
    printReceipt: m.printReceipt,
    openDrawer: m.openDrawer,
    showChangeCalculator: m.showChangeCalculator,
    allowCloseWithoutIntegration: m.allowCloseWithoutIntegration,
  };
}

const flagData = (dto: Partial<MethodFlags>) => ({
  ...(dto.terminalType !== undefined ? { terminalType: dto.terminalType } : {}),
  ...(dto.printReceipt !== undefined ? { printReceipt: dto.printReceipt } : {}),
  ...(dto.openDrawer !== undefined ? { openDrawer: dto.openDrawer } : {}),
  ...(dto.showChangeCalculator !== undefined ? { showChangeCalculator: dto.showChangeCalculator } : {}),
  ...(dto.allowCloseWithoutIntegration !== undefined ? { allowCloseWithoutIntegration: dto.allowCloseWithoutIntegration } : {}),
  ...(dto.fastPayment !== undefined ? { fastPayment: dto.fastPayment } : {}),
  ...(dto.shortcut !== undefined ? { shortcut: dto.shortcut } : {}),
});

/**
 * İşletme bu hesapta ve açık mı? Başka hesabın işletmesi satır düzeyi
 * güvenlik yüzünden görünmez: 404 (aksi hâlde hazır yöntemleri eklemeye
 * çalışıp veritabanı reddiyle 409/500 dönüyordu).
 */
async function ensureBusiness(tx: Tx, businessId: string) {
  const b = await tx.business.findUnique({ where: { id: businessId }, select: { archivedAt: true } });
  if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
}

/** İşletmenin etkin ödeme yöntemleri; işletmede hiç yöntem yoksa hazırları açılır. */
export async function activePaymentMethods(tx: Tx, accountId: string, businessId: string) {
  const any = await tx.posPaymentMethod.findFirst({ where: { businessId }, select: { id: true } });
  if (!any) {
    await tx.posPaymentMethod.createMany({ data: DEFAULT_METHODS.map(({ kind, name, ...flags }, i) => ({ accountId, businessId, kind, name, ...flagData(flags), sortOrder: i })) });
  }
  return tx.posPaymentMethod.findMany({ where: { businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
}

/** Yeni yöntemde türe göre makul başlangıç: nakit çekmeceyi açar ve para üstünü hesaplar, kart cihaza kart olarak gider. */
function defaultFlags(kind: SalePaymentMethod): Partial<MethodFlags> {
  if (kind === 'CASH') return { terminalType: 'CASH', openDrawer: true, showChangeCalculator: true };
  if (kind === 'CARD') return { terminalType: 'CARD', printReceipt: true };
  return {};
}

@Injectable()
export class PosPaymentMethodsService {
  constructor(private readonly db: PrismaService) {}

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin ödeme yöntemlerini yönetme yetkiniz yok.');
  }

  list(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await ensureBusiness(tx, businessId);
      await activePaymentMethods(tx, access.accountId, businessId);
      const [rows, lines] = await Promise.all([
        tx.posPaymentMethod.findMany({ where: { businessId }, include: { closingLine: { select: { id: true, name: true, kind: true, archivedAt: true } } }, orderBy: [{ archivedAt: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] }),
        tx.closingPaymentLine.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, kind: true, labelMatch: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      ]);
      return {
        methods: rows.map((m) => ({
          id: m.id,
          kind: m.kind,
          kindLabel: PAYMENT_LABEL[m.kind],
          name: m.name,
          sortOrder: m.sortOrder,
          archived: !!m.archivedAt,
          ...methodFlags(m),
          closingLine: m.closingLine && !m.closingLine.archivedAt ? { id: m.closingLine.id, name: m.closingLine.name, kind: m.closingLine.kind } : null,
        })),
        closingLines: lines.map((l) => ({ id: l.id, name: l.name, kind: l.kind, matchesAll: l.labelMatch.length === 0 })),
      };
    });
  }

  /** Kapanış kalemine bağlar; kalem yalnız belirli adları sayıyorsa yöntemin adı eklenir. */
  private async linkClosingLine(tx: Tx, businessId: string, kind: SalePaymentMethod, name: string, lineId: string | null | undefined) {
    if (!lineId) return;
    const line = await tx.closingPaymentLine.findUnique({ where: { id: lineId } });
    if (!line || line.businessId !== businessId || line.archivedAt) throw new BadRequestException('Kasa kapanış kalemi bulunamadı.');
    const free = (k: string) => k === 'OTHER' || k === 'TRANSFER';
    if (!free(line.kind) && kind !== 'OTHER' && line.kind !== kind) {
      throw new BadRequestException(`"${line.name}" kalemi ${PAYMENT_LABEL[line.kind as SalePaymentMethod] ?? line.kind} türünde; ödeme yöntemiyle aynı türde bir kalem seçin.`);
    }
    if (line.labelMatch.length && !line.labelMatch.some((l) => l.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) {
      await tx.closingPaymentLine.update({ where: { id: line.id }, data: { labelMatch: [...line.labelMatch, name] } });
    }
  }

  private async assertUniqueName(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const hit = await tx.posPaymentMethod.findFirst({ where: { businessId, archivedAt: null, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (hit) throw new BadRequestException('Bu adla bir ödeme yöntemi zaten var.');
  }

  /** D1-10: kısayol tuşu işletmenin açık yöntemlerinde tekil (aynı tuş iki yönteme verilemez → 409). */
  private async assertUniqueShortcut(tx: Tx, businessId: string, shortcut: string | null | undefined, exceptId?: string) {
    if (!shortcut) return;
    const hit = await tx.posPaymentMethod.findFirst({ where: { businessId, archivedAt: null, shortcut, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
    if (hit) throw new ConflictException({ statusCode: 409, code: 'POS_SHORTCUT_TAKEN', message: `${shortcut} tuşu "${hit.name}" yöntemine verilmiş. Başka bir tuş seçin ya da önce oradan kaldırın.` });
  }

  /** D1-4: yöntemlerin sırası (panelde sürükle-bırak / klavye). Satış ekranı bu sırayı izler. */
  reorder(access: Access, dto: ReorderDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await ensureBusiness(tx, dto.businessId);
      const rows = await tx.posPaymentMethod.findMany({ where: { accountId: access.accountId, businessId: dto.businessId }, select: { id: true, sortOrder: true }, orderBy: [{ archivedAt: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] });
      const known = new Set(rows.map((r) => r.id));
      if (new Set(dto.ids).size !== dto.ids.length || dto.ids.some((id) => !known.has(id))) throw new BadRequestException('Sıra listesi bu işletmenin ödeme yöntemleriyle uyuşmuyor.');
      // Listede olmayanlar (ör. arşivdekiler) sona, kendi sıralarıyla.
      const order = [...dto.ids, ...rows.map((r) => r.id).filter((id) => !dto.ids.includes(id))];
      for (const [i, id] of order.entries()) {
        if (rows.find((r) => r.id === id)?.sortOrder !== i) await tx.posPaymentMethod.update({ where: { id }, data: { sortOrder: i } });
      }
      await audit(tx, access, { action: 'pos.payment_methods_reordered', entityType: 'Business', entityId: dto.businessId, meta: { count: dto.ids.length } });
      return { ok: true, ids: order };
    });
  }

  create(access: Access, dto: CreatePaymentMethodDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await ensureBusiness(tx, dto.businessId);
      await activePaymentMethods(tx, access.accountId, dto.businessId);
      await this.assertUniqueName(tx, dto.businessId, dto.name);
      await this.assertUniqueShortcut(tx, dto.businessId, dto.shortcut);
      await this.linkClosingLine(tx, dto.businessId, dto.kind, dto.name, dto.closingLineId);
      const max = await tx.posPaymentMethod.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      const m = await tx.posPaymentMethod.create({
        data: { accountId: access.accountId, businessId: dto.businessId, kind: dto.kind, name: dto.name, closingLineId: dto.closingLineId ?? null, ...defaultFlags(dto.kind), ...flagData(dto), sortOrder: (max._max.sortOrder ?? -1) + 1 },
      });
      await audit(tx, access, { action: 'pos.payment_method_created', entityType: 'PosPaymentMethod', entityId: m.id, meta: { kind: m.kind, name: m.name } });
      return m;
    });
  }

  update(access: Access, id: string, dto: UpdatePaymentMethodDto) {
    return this.db.run(access, async (tx) => {
      const m = await tx.posPaymentMethod.findUnique({ where: { id } });
      if (!m) throw new NotFoundException('Ödeme yöntemi bulunamadı.');
      this.assertBusiness(access, m.businessId);
      const name = dto.name ?? m.name;
      const kind = dto.kind ?? m.kind;
      if (dto.name !== undefined || dto.archived === false) await this.assertUniqueName(tx, m.businessId, name, id);
      if ((dto.shortcut !== undefined || dto.archived === false) && dto.archived !== true) await this.assertUniqueShortcut(tx, m.businessId, dto.shortcut !== undefined ? dto.shortcut : m.shortcut, id);
      if (dto.archived === true) {
        const left = await tx.posPaymentMethod.count({ where: { businessId: m.businessId, archivedAt: null, id: { not: id } } });
        if (!left) throw new BadRequestException('En az bir ödeme yöntemi açık kalmalı.');
      }
      const lineId = dto.closingLineId !== undefined ? dto.closingLineId : m.closingLineId;
      if (dto.closingLineId !== undefined || dto.name !== undefined || dto.kind !== undefined) await this.linkClosingLine(tx, m.businessId, kind, name, lineId);
      const row = await tx.posPaymentMethod.update({
        where: { id },
        data: {
          kind,
          name,
          closingLineId: lineId ?? null,
          ...flagData(dto),
          ...(dto.archived !== undefined ? { archivedAt: dto.archived ? (m.archivedAt ?? new Date()) : null } : {}),
        },
      });
      await audit(tx, access, { action: dto.archived ? 'pos.payment_method_archived' : 'pos.payment_method_updated', entityType: 'PosPaymentMethod', entityId: id, meta: { before: { kind: m.kind, name: m.name, ...methodFlags(m) }, after: { kind, name, ...methodFlags(row) } } });
      return row;
    });
  }
}
