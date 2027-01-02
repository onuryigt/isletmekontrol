/**
 * Satış ekranının ödeme yöntemleri (POS-1). İşletmeye aittir; ilk açılışta
 * Nakit, Kredi kartı ve Yemek kartı hazır gelir. Her yöntemin türü raporlara,
 * adı fişe ve kasa kapanışına gider. "Kasadaki karşılık": yöntem 47. aşamanın
 * gün sonu kapanış kalemine bağlanır; kalem yalnız belirli adları sayıyorsa
 * yöntemin adı o kaleme eklenir (kapanış formu POS ödemesini doğru kaleme yazar).
 */
import { paymentMethodAvailable } from '../mobile-app/mobile-pay';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';
import type { PosPaymentMethod, SalePaymentMethod } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { PAYMENT_LABEL } from '../sales/normalized';
import { CreatePaymentMethodDto, TERMINAL_TYPES, TerminalType, UpdatePaymentMethodDto } from './pos.dto';
import { tmsg } from '../i18n/msg';
import { escapeLike } from '../db/tr-search';
import { GIFT_PROVIDER } from './gift-cards/gift-card-db';
import { currentRequestMeta } from '../db/request-context';
import { labelText } from '../i18n/label-text';
import { readMethodUsage, USAGE_DAYS } from './method-usage';

const PERM = 'POS_MANAGE';

/** POS-5: `PUT /pos/payment-methods/order` gövdesi. */
export class PaymentMethodOrderDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ArrayUnique() @IsUUID('all', { each: true }) ids!: string[];
}

export const DEFAULT_METHODS: ({ kind: SalePaymentMethod; name: string } & Partial<MethodFlags>)[] = [
  { kind: 'CASH', name: 'Nakit', terminalType: 'CASH', openDrawer: true, showChangeCalculator: true, allowTip: true, fastPayment: true, shortcutKey: 'F8' },
  { kind: 'CARD', name: 'Kredi kartı', terminalType: 'CARD', printReceipt: true, allowTip: true, fastPayment: true, shortcutKey: 'F9' },
  { kind: 'MEAL_CARD', name: 'Yemek kartı' },
];

/** Önceden kurulmuş işletmelerde de aynı hazır yöntemi tanı. */
export const systemMethod = (m: { kind: string; name: string }) =>
  m.kind === 'UNPAID' && m.name === 'Ödenmez';

/** POS-1b: yöntemin davranış bayrakları (satış paketiyle terminale iner; uygulanışı POS-5/6/9). */
export interface MethodFlags {
  terminalType: TerminalType;
  printReceipt: boolean;
  openDrawer: boolean;
  showChangeCalculator: boolean;
  allowCloseWithoutIntegration: boolean;
  // ---- POS-5 ----
  /** Sağlayıcı (yemek kartında MULTINET, PLUXEE, EDENRED, SETCARD, METROPOL, TOKENFLEX ya da serbest; mobilde banka). */
  provider: string | null;
  /** Hızlı ödeme düğmesi: tek dokunuşla kalanın tamamı bu yöntemle. */
  fastPayment: boolean;
  /** Klavye kısayolu (F1–F12), işletmede tekil. */
  shortcutKey: string | null;
  shortcut: string | null;
  /** Sadakat kullanılan adisyonda bu yöntemle ödeme alınabilir. */
  loyaltyAllowed: boolean;
  allowTip: boolean;
  /** Bahşiş, tutarın en çok bu yüzdesi; null: tavan yok. */
  tipMaxPercent: number | null;
  /** Seçilince onay istenir. */
  askConfirm: boolean;
  noteMode: string;
  notePresets: string[];
}

/** POS-5: yöntemi kullanmak için gereken ek yetki (yoksa satış ekranında gösterilmez; sunucu da reddeder). */
export const METHOD_PERMISSION: Partial<Record<SalePaymentMethod, string>> = { UNPAID: 'POS_UNPAID', LOYALTY: 'POS_LOYALTY', ACCOUNT: 'POS_TAKE_PAYMENT' };

export function methodFlags(m: {
  kind?: SalePaymentMethod;
  terminalType: string;
  printReceipt: boolean;
  openDrawer: boolean;
  showChangeCalculator: boolean;
  allowCloseWithoutIntegration: boolean;
  provider?: string | null;
  fastPayment?: boolean;
  shortcutKey?: string | null;
  shortcut?: string | null;
  loyaltyAllowed?: boolean;
  allowTip?: boolean;
  tipMaxPercent?: number | null;
  askConfirm?: boolean;
  noteMode?: string;
  notePresets?: string[];
}): MethodFlags & { terminal: boolean; permission: string | null } {
  const terminalType = (TERMINAL_TYPES as readonly string[]).includes(m.terminalType) ? (m.terminalType as TerminalType) : 'NONE';
  return {
    terminalType,
    printReceipt: m.printReceipt,
    openDrawer: m.openDrawer,
    showChangeCalculator: m.showChangeCalculator,
    allowCloseWithoutIntegration: m.allowCloseWithoutIntegration,
    provider: m.provider ?? null,
    fastPayment: m.fastPayment ?? false,
    shortcutKey: m.shortcut ?? m.shortcutKey ?? null,
    shortcut: m.shortcut ?? m.shortcutKey ?? null,
    loyaltyAllowed: m.loyaltyAllowed ?? true,
    allowTip: m.allowTip ?? false,
    tipMaxPercent: m.tipMaxPercent ?? null,
    askConfirm: m.askConfirm ?? false,
    noteMode: m.noteMode ?? 'NONE',
    notePresets: m.notePresets ?? [],
    /** Ödeme cihazına gider (kart, yemek kartı uygulaması, mobil, banka QR). */
    terminal: ['CARD', 'MEAL_CARD_APP', 'MOBILE', 'BANK_QR'].includes(terminalType),
    permission: (m.kind && METHOD_PERMISSION[m.kind]) || null,
  };
}

/** Yöntem kişinin rolüne kapalı mı? Boş liste herkese açıktır; hesap sahibi kısıtlanmaz. */
export const methodRestricted = (m: { roleIds: string[] }, access: Pick<Access, 'isOwner' | 'roleId'>) => !access.isOwner && m.roleIds.length > 0 && !m.roleIds.includes(access.roleId);

/** D1a ve POS-5 istemcileri aynı kısayolu farklı adlarla gönderir. */
function shortcutOf(dto: Partial<MethodFlags>) {
  if (dto.shortcut !== undefined && dto.shortcutKey !== undefined && dto.shortcut !== dto.shortcutKey) {
    throw new BadRequestException('Ödeme yöntemi için iki farklı kısayol verilemez.');
  }
  return dto.shortcut !== undefined ? dto.shortcut : dto.shortcutKey;
}

const flagData = (dto: Partial<MethodFlags>) => ({
  ...(dto.terminalType !== undefined ? { terminalType: dto.terminalType } : {}),
  ...(dto.printReceipt !== undefined ? { printReceipt: dto.printReceipt } : {}),
  ...(dto.openDrawer !== undefined ? { openDrawer: dto.openDrawer } : {}),
  ...(dto.showChangeCalculator !== undefined ? { showChangeCalculator: dto.showChangeCalculator } : {}),
  ...(dto.allowCloseWithoutIntegration !== undefined ? { allowCloseWithoutIntegration: dto.allowCloseWithoutIntegration } : {}),
  // POS-5
  ...(dto.provider !== undefined ? { provider: dto.provider?.trim().toUpperCase() || null } : {}),
  ...(dto.fastPayment !== undefined ? { fastPayment: dto.fastPayment } : {}),
  shortcut: shortcutOf(dto),
  ...(dto.loyaltyAllowed !== undefined ? { loyaltyAllowed: dto.loyaltyAllowed } : {}),
  ...(dto.allowTip !== undefined ? { allowTip: dto.allowTip } : {}),
  ...(dto.tipMaxPercent !== undefined ? { tipMaxPercent: dto.tipMaxPercent } : {}),
  ...(dto.askConfirm !== undefined ? { askConfirm: dto.askConfirm } : {}),
  ...(dto.noteMode !== undefined ? { noteMode: dto.noteMode } : {}),
  ...(dto.notePresets !== undefined ? { notePresets: dto.notePresets } : {}),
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

/**
 * İşletmede hiç yöntem yoksa hazırları açar. Yöntemleri doğrudan okuyan yer
 * önce bunu çağırır: menü daha istenmemiş olabilir. Arşivlenmiş yöntem de
 * yöntemdir, hazırlar yeniden açılmaz.
 */
export async function ensurePaymentMethods(tx: Tx, accountId: string, businessId: string) {
  const any = await tx.posPaymentMethod.findFirst({ where: { businessId }, select: { id: true } });
  if (!any && !currentRequestMeta().readOnly) {
    // İki cihazın ilk isteği aynı anda gelebilir: sonraki, öncekinin açtığı yöntemleri bekleyip aynen okur (etkin ad işletmede tektir).
    await tx.posPaymentMethod.createMany({ data: DEFAULT_METHODS.map(({ kind, name, ...flags }, i) => ({ accountId, businessId, kind, name, ...flagData(flags), sortOrder: i })), skipDuplicates: true });
  }
}

/** İşletmenin etkin ödeme yöntemleri. */
export async function activePaymentMethods(tx: Tx, accountId: string, businessId: string) {
  await ensurePaymentMethods(tx, accountId, businessId);
  const methods = await tx.posPaymentMethod.findMany({ where: { businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  return methods.filter(paymentMethodAvailable);
}

/** Yeni yöntemde türe göre makul başlangıç: nakit çekmeceyi açar ve para üstünü hesaplar, kart cihaza kart olarak gider. */
function defaultFlags(kind: SalePaymentMethod): Partial<MethodFlags> {
  if (kind === 'CASH') return { terminalType: 'CASH', openDrawer: true, showChangeCalculator: true, allowTip: true };
  if (kind === 'CARD') return { terminalType: 'CARD', printReceipt: true, allowTip: true };
  // POS-5: mobil ödeme cihaza/QR'a gider; tür kuralı olan yöntemler cihaza gitmez, bahşiş almaz.
  if (kind === 'MOBILE') return { terminalType: 'MOBILE' };
  if (kind === 'UNPAID' || kind === 'LOYALTY' || kind === 'STAFF_POINTS' || kind === 'ACCOUNT') return { terminalType: 'NONE', allowTip: false, fastPayment: false };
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
          kindLabel: labelText(PAYMENT_LABEL[m.kind]),
          system: systemMethod(m),
          name: m.name,
          sortOrder: m.sortOrder,
          archived: !!m.archivedAt,
          ...methodFlags(m),
          receiptConfigured: m.receiptConfigured,
          roleIds: m.roleIds,
          closingLine: m.closingLine && !m.closingLine.archivedAt ? { id: m.closingLine.id, name: m.closingLine.name, kind: m.closingLine.kind } : null,
        })),
        /** Sunucu `GET /pos/payment-methods/usage` ucunu tanır. */
        usage: true,
        closingLines: lines.map((l) => ({ id: l.id, name: l.name, kind: l.kind, matchesAll: l.labelMatch.length === 0 })),
      };
    });
  }

  /** Açık yöntemlerin son günlerde kasadaki kullanımı ve varsa sıra önerisi. */
  usage(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await ensureBusiness(tx, businessId);
      const { timezone } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
      const methods = (await activePaymentMethods(tx, access.accountId, businessId)).map((m) => ({ id: m.id, kind: m.kind, provider: m.provider, restricted: m.roleIds.length > 0, fast: m.fastPayment, keyed: !!m.shortcut }));
      return { days: USAGE_DAYS, ...await readMethodUsage(tx, { accountId: access.accountId, businessId, timezone }, methods) };
    }, { timeoutMs: 20_000 });
  }

  /** Seçilen roller hesapta olmalı; tekrarlar düşer. */
  private async rolesData(tx: Tx, accountId: string, roleIds: string[] | undefined) {
    if (!roleIds) return {};
    const ids = [...new Set(roleIds)];
    if (ids.length && (await tx.role.count({ where: { accountId, id: { in: ids } } })) !== ids.length) {
      throw new BadRequestException({ statusCode: 400, code: 'POS_ROLE_NOT_FOUND', message: tmsg('Rol bulunamadı.') });
    }
    return { roleIds: ids };
  }

  /** Kapanış kalemine bağlar; kalem yalnız belirli adları sayıyorsa yöntemin adı eklenir. */
  private async linkClosingLine(tx: Tx, businessId: string, kind: SalePaymentMethod, name: string, lineId: string | null | undefined) {
    if (!lineId) return;
    const line = await tx.closingPaymentLine.findUnique({ where: { id: lineId } });
    if (!line || line.businessId !== businessId || line.archivedAt) throw new BadRequestException('Kasa kapanış kalemi bulunamadı.');
    const free = (k: string) => k === 'OTHER' || k === 'TRANSFER';
    if (!free(line.kind) && kind !== 'OTHER' && line.kind !== kind) {
      throw new BadRequestException(tmsg('"{name}" kalemi {kind} türünde; ödeme yöntemiyle aynı türde bir kalem seçin.', { name: line.name, kind: PAYMENT_LABEL[line.kind as SalePaymentMethod] ?? line.kind }));
    }
    if (line.labelMatch.length && !line.labelMatch.some((l) => l.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) {
      await tx.closingPaymentLine.update({ where: { id: line.id }, data: { labelMatch: [...line.labelMatch, name] } });
    }
  }

  private async assertUniqueName(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const hit = await tx.posPaymentMethod.findFirst({ where: { businessId, archivedAt: null, name: { equals: escapeLike(name), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (hit) throw new BadRequestException('Bu adla bir ödeme yöntemi zaten var.');
  }

  /** D1-10: kısayol tuşu işletmenin açık yöntemlerinde tekil (aynı tuş iki yönteme verilemez → 409). */
  private async assertUniqueShortcut(tx: Tx, businessId: string, shortcut: string | null | undefined, legacy: boolean, exceptId?: string) {
    if (!shortcut) return;
    const hit = await tx.posPaymentMethod.findFirst({ where: { businessId, archivedAt: null, shortcut, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
    // POS-5 istemcisinde aynı hata 400, D1a istemcisinde 409 döner.
    if (hit && legacy) throw new BadRequestException({ statusCode: 400, code: 'POS_SHORTCUT_TAKEN', message: tmsg('{shortcut} kısayolu "{name}" yönteminde kullanılıyor.', { shortcut, name: hit.name }) });
    if (hit) throw new ConflictException({ statusCode: 409, code: 'POS_SHORTCUT_TAKEN', message: tmsg('{shortcut} tuşu "{name}" yöntemine verilmiş. Başka bir tuş seçin ya da önce oradan kaldırın.', { shortcut, name: hit.name }) });
  }

  /** D1-4: yöntemlerin sırası (panelde sürükle-bırak / klavye). Satış ekranı bu sırayı izler. */
  reorder(access: Access, dto: PaymentMethodOrderDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await ensureBusiness(tx, dto.businessId);
      const rows = await tx.posPaymentMethod.findMany({ where: { accountId: access.accountId, businessId: dto.businessId }, select: { id: true, sortOrder: true }, orderBy: [{ archivedAt: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] });
      const known = new Set(rows.map((r) => r.id));
      const foreign = dto.ids.filter((id) => !known.has(id));
      if (foreign.length) throw new BadRequestException({ statusCode: 400, code: 'POS_PAYMENT_METHOD_INVALID', message: 'Listede bu işletmeye ait olmayan ödeme yöntemi var.', ids: foreign });
      if (new Set(dto.ids).size !== dto.ids.length) throw new BadRequestException('Sıra listesi bu işletmenin ödeme yöntemleriyle uyuşmuyor.');
      // Listede olmayanlar (ör. arşivdekiler) sona, kendi sıralarıyla.
      const order = [...dto.ids, ...rows.map((r) => r.id).filter((id) => !dto.ids.includes(id))];
      for (const [i, id] of order.entries()) {
        if (rows.find((r) => r.id === id)?.sortOrder !== i) await tx.posPaymentMethod.update({ where: { id }, data: { sortOrder: i } });
      }
      await audit(tx, access, { action: 'pos.payment_methods_reordered', entityType: 'Business', entityId: dto.businessId, meta: { count: dto.ids.length, reordered: order } });
      return order;
    }).then(async (ids) => ({ ok: true, ids, ...await this.list(access, dto.businessId) }));
  }

  create(access: Access, dto: CreatePaymentMethodDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await ensureBusiness(tx, dto.businessId);
      await activePaymentMethods(tx, access.accountId, dto.businessId);
      await this.assertUniqueName(tx, dto.businessId, dto.name);
      await this.assertUniqueShortcut(tx, dto.businessId, shortcutOf(dto), dto.shortcut === undefined);
      await this.linkClosingLine(tx, dto.businessId, dto.kind, dto.name, dto.closingLineId);
      const max = await tx.posPaymentMethod.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      const m = await tx.posPaymentMethod.create({
        data: { accountId: access.accountId, businessId: dto.businessId, kind: dto.kind, name: dto.name, closingLineId: dto.closingLineId ?? null, ...defaultFlags(dto.kind), ...flagData(dto), ...await this.rolesData(tx, access.accountId, dto.roleIds), receiptConfigured: typeof dto.printReceipt === 'boolean', sortOrder: (max._max.sortOrder ?? -1) + 1 },
      });
      await audit(tx, access, { action: 'pos.payment_method_created', entityType: 'PosPaymentMethod', entityId: m.id, meta: { kind: m.kind, name: m.name } });
      return { ...m, shortcutKey: m.shortcut };
    });
  }

  private async auditOf(tx: Tx, m: PosPaymentMethod) {
    const line = m.closingLineId ? await tx.closingPaymentLine.findUnique({ where: { id: m.closingLineId }, select: { name: true } }) : null;
    const roles = m.roleIds.length ? await tx.role.findMany({ where: { id: { in: m.roleIds } }, select: { name: true }, orderBy: { name: 'asc' } }) : [];
    return { kind: m.kind, name: m.name, ...methodFlags(m), roles: roles.map((r) => r.name), closingLine: line?.name ?? null, archived: !!m.archivedAt };
  }

  update(access: Access, id: string, dto: UpdatePaymentMethodDto) {
    return this.db.run(access, async (tx) => {
      const m = await tx.posPaymentMethod.findUnique({ where: { id } });
      if (!m) throw new NotFoundException('Ödeme yöntemi bulunamadı.');
      this.assertBusiness(access, m.businessId);
      const name = dto.name ?? m.name;
      // Hediye kartı yönteminin sağlayıcısı ve türü değişmez; eski panel formu onları boş gönderir.
      const gift = m.kind === 'ACCOUNT' && m.provider === GIFT_PROVIDER;
      const kind = gift ? m.kind : dto.kind ?? m.kind;
      if (systemMethod(m) && (name !== m.name || kind !== m.kind)) {
        throw new BadRequestException('Sistem yönteminin adı ve türü değiştirilemez.');
      }
      if (dto.name !== undefined || dto.archived === false) await this.assertUniqueName(tx, m.businessId, name, id);
      const key = shortcutOf(dto);
      if ((key !== undefined || dto.archived === false) && dto.archived !== true) {
        await this.assertUniqueShortcut(tx, m.businessId, key !== undefined ? key : m.shortcut, dto.shortcut === undefined && dto.shortcutKey !== undefined, id);
      }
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
          ...(gift ? { provider: m.provider } : {}),
          ...await this.rolesData(tx, access.accountId, dto.roleIds),
          ...(typeof dto.printReceipt === 'boolean' ? { receiptConfigured: true } : {}),
          ...(dto.archived !== undefined ? { archivedAt: dto.archived ? (m.archivedAt ?? new Date()) : null } : {}),
        },
      });
      await audit(tx, access, { action: dto.archived ? 'pos.payment_method_archived' : 'pos.payment_method_updated', entityType: 'PosPaymentMethod', entityId: id, meta: { name, before: await this.auditOf(tx, m), after: await this.auditOf(tx, row) } });
      return { ...row, shortcutKey: row.shortcut };
    });
  }
}
