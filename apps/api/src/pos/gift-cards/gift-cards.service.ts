/**
 * Hediye ve ön ödemeli kart: panel (grup, kart, bakiye verme, hareket, dosya)
 * ve satış ekranı (okutma, yükleme, geri alma, SMS kodu). Bakiye ve ödeme
 * kuralları `gift-card-db.ts` içindedir.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosGiftCard, type PosGiftCardEntry, type PosGiftCardGroup } from '@prisma/client';
import { createHash, randomInt, randomUUID } from 'node:crypto';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { addDays } from '../../common/clock';
import { inChunks } from '../../db/id-list';
import { PrismaService, Tx } from '../../db/prisma.service';
import { escapeLike, trContains } from '../../db/tr-search';
import { actorName, requireAny } from '../../finance/finance-common';
import { LEDGER_READERS, LedgerFile, ledgerScope, nameKey, tableFile, tl } from '../../finance/ledger-common';
import { firstLoadGiftOf, giveFirstLoadGift, takeBackFirstLoadGift } from '../../loyalty/first-load-gift';
import { t, type Lang } from '../../i18n/dictionary';
import { accountLanguage } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { PDF_MIME, pdfDate, pdfMoney, PdfReport } from '../../pdf/pdf';
import { asciiOnly, CODE_TTL_MINUTES, codeHash, isTurkishMobile, newPhoneCode, PHONE_WINDOWS, RESEND_COOLDOWN_SECONDS, smsText, windowWait } from '../../phone/phone-code';
import { SMS_SENDER, SmsSender } from '../../phone/sms';
import { normalizePhone } from '../../trial/trial';
import { COLLECT_METHOD_LABEL, type CollectMethod } from '../accounts';
import { takeCash } from '../cash-limit';
import { lockRequest, refuseReusedCollection, sameTill, undoCollection } from '../collection-repeat';
import { businessDayAt } from '../drawer/session-day';
import type { StaffCtx } from '../pos-auth.service';
import type { ReverseCollectionDto } from '../pos5-extras.dto';
import { activePaymentMethods } from '../payment-methods.service';
import { lockParty } from '../account-matching';
import { actorOf, assertUsable, balanceOn, cardAttempt, cardKey, cardNotFound, cardState, dayText, dbDay, GIFT_PROVIDER, lockCards, maskCard, partyAdjust, post, rollDay, type GiftActor, type GiftCard, type GiftEntryKind } from './gift-card-db';
import { BATCH_LIMIT, type CardExportQueryDto, type CardListQueryDto, type CreateGiftGroupDto, type GenerateCardsDto, type GiftBusinessQueryDto, type GiftLoadDto, type GrantDto, type ImportCardsDto, type MovementExportQueryDto, type MovementQueryDto, type UpdateCardDto, type UpdateGiftGroupDto } from './gift-cards.dto';
import { giftResults, unexpired, waiting } from './gift-results';
import { labelText } from '../../i18n/label-text';

const PAGE = 50;
const EXPORT_LIMIT = 20_000;
const MAX_BALANCE = 1_000_000_000;
const NUMBER = /^[A-Z0-9]{4,32}$/;
const LONG = { timeoutMs: 60_000 };

const KIND_LABEL: Record<GiftEntryKind, string> = { LOAD: 'Yükleme', LOAD_BACK: 'Yükleme iadesi', GRANT: 'Bedelsiz bakiye', SPEND: 'Harcama', RETURN: 'Karta iade', RESET: 'Gün sonu sıfırlama' };
const STATE_LABEL = { ACTIVE: 'Kullanımda', BLOCKED: 'Kapalı', EXPIRED: 'Süresi doldu', ARCHIVED: 'Kaldırıldı' } as const;

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });
const newNumber = () => `${randomInt(10_000_000, 100_000_000)}${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
const hashOf = (content: unknown) => createHash('sha256').update(JSON.stringify(content)).digest('hex');
type EntryRow = PosGiftCardEntry & { card?: { number: string; holderName: string | null } };

@Injectable()
export class GiftCardsService {
  constructor(
    private readonly db: PrismaService,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
  ) {}

  // ---------------------------------------------------------------- ortak

  private mustManage(access: Access, businessId: string) {
    if (!access.coversBusiness('FINANCE_MANAGE', businessId)) throw new ForbiddenException('Hediye kartlarını yönetme yetkiniz yok.');
  }

  private async group(tx: Tx, access: Access, id: string): Promise<PosGiftCardGroup> {
    const g = await tx.posGiftCardGroup.findUnique({ where: { id } });
    if (!g) throw new NotFoundException('Kart grubu bulunamadı.');
    this.mustManage(access, g.businessId);
    return g;
  }

  private open(g: PosGiftCardGroup) {
    if (g.archivedAt) throw conflict('GIFT_CARD_ARCHIVED', tmsg('Kart grubu kaldırılmış.'));
    return g;
  }

  /** Panelden yapılan işlemin iş günü: grubun ilk şubesinin, yoksa işletmenin ilk şubesinin günü. */
  private async today(tx: Tx, accountId: string, businessId: string, branchIds: string[] = []): Promise<string> {
    const branchId = branchIds[0] ?? (await tx.branch.findFirst({ where: { businessId, archivedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id;
    return branchId ? businessDayAt(tx, accountId, branchId, new Date()) : dayText(new Date());
  }

  private async panelActor(tx: Tx, access: Access): Promise<GiftActor> {
    return { accountId: access.accountId!, branchId: null, byName: await actorName(tx, access), membershipId: access.membershipId };
  }

  private cardView(c: PosGiftCard, g: PosGiftCardGroup, day: string) {
    return {
      id: c.id,
      number: c.number,
      groupId: g.id,
      groupName: g.name,
      holderName: c.holderName,
      phone: c.phone,
      balance: balanceOn(c, g, day),
      dailyAmount: g.dailyAmount,
      expiresOn: c.expiresOn ? dayText(c.expiresOn) : null,
      state: cardState(c, g, day),
      blockedReason: c.blockedReason,
      createdAt: c.createdAt,
    };
  }

  private entryView(e: EntryRow, reversed: Set<string>) {
    return {
      id: e.id,
      kind: e.kind as GiftEntryKind,
      kindLabel: labelText(KIND_LABEL[e.kind as GiftEntryKind]),
      amount: e.amount,
      balanceAfter: e.balanceAfter,
      method: e.method,
      methodLabel: e.method ? COLLECT_METHOD_LABEL[e.method as CollectMethod] ?? e.method : null,
      note: e.note,
      ticketId: e.ticketId,
      ticketNumber: e.ticketNumber,
      branchId: e.branchId,
      byName: e.byName,
      businessDate: dayText(e.businessDate),
      createdAt: e.createdAt,
      ...(e.kind === 'LOAD' ? { reversed: reversed.has(e.id) } : {}),
      ...(e.card ? { cardId: e.cardId, cardNumber: e.card.number, holderName: e.card.holderName } : {}),
    };
  }

  private async entryViews(tx: Tx, rows: EntryRow[]) {
    const loads = rows.filter((r) => r.kind === 'LOAD').map((r) => r.id);
    const back = await inChunks(loads, (part) => tx.posGiftCardEntry.findMany({ where: { reversesId: { in: part } }, select: { reversesId: true } }));
    const reversed = new Set(back.map((b) => b.reversesId!));
    return rows.map((r) => this.entryView(r, reversed));
  }

  // ---------------------------------------------------------------- grup

  groups(access: Access, q: GiftBusinessQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const rows = await tx.posGiftCardGroup.findMany({ where: { businessId: q.businessId, ...(q.archived === 'true' ? {} : { archivedAt: null }) }, orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }] });
      const ids = rows.map((r) => r.id);
      const [cards, entries] = await Promise.all([
        tx.posGiftCard.groupBy({ by: ['groupId'], where: { groupId: { in: ids } }, _count: { _all: true }, _sum: { balance: true } }),
        tx.posGiftCardEntry.groupBy({ by: ['groupId', 'kind'], where: { businessId: q.businessId, groupId: { in: ids } }, _sum: { amount: true } }),
      ]);
      const sum = (id: string, ...kinds: GiftEntryKind[]) => entries.filter((e) => e.groupId === id && kinds.includes(e.kind as GiftEntryKind)).reduce((a, e) => a + (e._sum.amount ?? 0), 0);
      const items = rows.map((g) => {
        const c = cards.find((x) => x.groupId === g.id);
        return {
          id: g.id, name: g.name, branchIds: g.branchIds, validDays: g.validDays, smsRequired: g.smsRequired, dailyAmount: g.dailyAmount, loadBonusBp: g.loadBonusBp, archived: !!g.archivedAt,
          cards: c?._count._all ?? 0,
          /** Kartlarda duran, henüz harcanmamış para. */
          balance: c?._sum.balance ?? 0,
          loaded: sum(g.id, 'LOAD', 'LOAD_BACK'), granted: sum(g.id, 'GRANT', 'RESET'), spent: -sum(g.id, 'SPEND', 'RETURN'),
        };
      });
      return { items, balance: items.reduce((a, i) => a + i.balance, 0), canManage: access.coversBusiness('FINANCE_MANAGE', q.businessId), smsEnabled: this.sms.enabled, acceptsLoadBonus: true, results: true };
    });
  }

  results(access: Access, businessId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      await ledgerScope(tx, access, LEDGER_READERS, { businessId });
      return giftResults(tx, { accountId: access.accountId!, businessId, day: await this.today(tx, access.accountId!, businessId) });
    }, { timeoutMs: 20_000 });
  }

  private async assertBranches(tx: Tx, businessId: string, ids: string[] | undefined) {
    if (!ids?.length) return;
    if ((await tx.branch.count({ where: { businessId, id: { in: ids } } })) !== new Set(ids).size) throw new BadRequestException('Şube bulunamadı.');
  }

  private async assertName(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const rows = await tx.posGiftCardGroup.findMany({ where: { businessId, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
    if (rows.some((r) => nameKey(r.name) === nameKey(name))) throw conflict('GIFT_GROUP_NAME_IN_USE', tmsg('Bu adla bir kart grubu var.'));
  }

  /** Günlük karta para yüklenmez; bonus oranı orada hiç işlemez. */
  private assertBonus(dailyAmount: number | null, loadBonusBp: number) {
    if (dailyAmount !== null && loadBonusBp) throw bad('GIFT_GROUP_DAILY_BONUS', tmsg('Bakiyesi her gün yenilenen gruba para yüklenmez; yükleme bonusu verilemez.'));
  }

  createGroup(access: Access, dto: CreateGiftGroupDto) {
    this.mustManage(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: dto.businessId }, select: { archivedAt: true } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      await this.assertBranches(tx, dto.businessId, dto.branchIds);
      await this.assertName(tx, dto.businessId, dto.name);
      this.assertBonus(dto.dailyAmount ?? null, dto.loadBonusBp ?? 0);
      const by = await actorName(tx, access);
      const base = { accountId: access.accountId!, businessId: dto.businessId };
      const party = await tx.ledgerParty.create({ data: { ...base, name: `Hediye kartı · ${dto.name}`, isCustomer: true, isSupplier: false, posAccount: false, noDueReminder: true, createdById: access.membershipId, createdByName: by } });
      const row = await tx.posGiftCardGroup.create({ data: { ...base, partyId: party.id, name: dto.name, branchIds: [...new Set(dto.branchIds ?? [])], validDays: dto.validDays ?? null, smsRequired: dto.smsRequired ?? false, dailyAmount: dto.dailyAmount ?? null, loadBonusBp: dto.loadBonusBp ?? 0, createdByName: by } });
      const paymentMethod = await this.ensureMethod(tx, access.accountId!, dto.businessId);
      await audit(tx, access, { action: 'pos.gift_group_saved', entityType: 'PosGiftCardGroup', entityId: row.id, meta: { created: true, name: row.name, businessId: row.businessId, smsRequired: row.smsRequired, dailyAmount: row.dailyAmount, validDays: row.validDays, loadBonusBp: row.loadBonusBp } });
      return { id: row.id, paymentMethod };
    });
  }

  /** Kartla ödemenin kasadaki yöntemi; yoksa açılır. */
  private async ensureMethod(tx: Tx, accountId: string, businessId: string) {
    const methods = await activePaymentMethods(tx, accountId, businessId);
    const own = methods.find((m) => m.kind === 'ACCOUNT' && m.provider === GIFT_PROVIDER);
    if (own) return { id: own.id, name: own.name };
    const taken = new Set(methods.map((m) => nameKey(m.name)));
    let name = 'Hediye kartı';
    for (let i = 2; taken.has(nameKey(name)); i++) name = `Hediye kartı ${i}`;
    const row = await tx.posPaymentMethod.create({ data: { accountId, businessId, kind: 'ACCOUNT', name, provider: GIFT_PROVIDER, terminalType: 'NONE', sortOrder: Math.max(-1, ...methods.map((m) => m.sortOrder)) + 1 } });
    return { id: row.id, name: row.name };
  }

  updateGroup(access: Access, id: string, dto: UpdateGiftGroupDto) {
    return this.db.run(access, async (tx) => {
      // Önce cari: süren yükleme ve ödeme biter, sonra gelen grubun son hâlini okur (bkz. lockCards).
      await lockParty(tx, (await this.group(tx, access, id)).partyId);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_gift_card_groups WHERE id = ${id}::uuid FOR UPDATE`);
      const g = await this.group(tx, access, id);
      await this.assertBranches(tx, g.businessId, dto.branchIds);
      const name = dto.name ?? g.name;
      const archived = dto.archived ?? !!g.archivedAt;
      if (!archived && (dto.name !== undefined || g.archivedAt)) await this.assertName(tx, g.businessId, name, id);
      if (dto.dailyAmount !== undefined && (dto.dailyAmount === null) !== (g.dailyAmount === null) && await tx.posGiftCard.count({ where: { groupId: id } })) {
        throw conflict('GIFT_GROUP_DAILY_FIXED', tmsg('Kartı olan grupta günlük bakiye açılıp kapatılamaz. Yeni grup açın.'));
      }
      this.assertBonus(dto.dailyAmount === undefined ? g.dailyAmount : dto.dailyAmount, dto.loadBonusBp ?? g.loadBonusBp);
      if (archived && !g.archivedAt) await this.settleBeforeArchive(tx, access, g);
      const row = await tx.posGiftCardGroup.update({ where: { id }, data: {
        name, ...(dto.branchIds ? { branchIds: [...new Set(dto.branchIds)] } : {}), ...(dto.validDays !== undefined ? { validDays: dto.validDays } : {}),
        ...(dto.smsRequired !== undefined ? { smsRequired: dto.smsRequired } : {}), ...(dto.dailyAmount !== undefined ? { dailyAmount: dto.dailyAmount } : {}), ...(dto.loadBonusBp !== undefined ? { loadBonusBp: dto.loadBonusBp } : {}),
        ...(dto.archived !== undefined ? { archivedAt: archived ? g.archivedAt ?? new Date() : null } : {}),
      } });
      if (name !== g.name) await tx.ledgerParty.update({ where: { id: g.partyId }, data: { name: `Hediye kartı · ${name}` } });
      if (!row.archivedAt) await this.ensureMethod(tx, access.accountId!, g.businessId);
      const changed = (['name', 'branchIds', 'validDays', 'smsRequired', 'dailyAmount', 'loadBonusBp', 'archivedAt'] as const).filter((k) => JSON.stringify(g[k]) !== JSON.stringify(row[k]));
      await audit(tx, access, { action: 'pos.gift_group_saved', entityType: 'PosGiftCardGroup', entityId: id, meta: { name: row.name, businessId: row.businessId, changed, before: Object.fromEntries(changed.map((k) => [k, g[k]])), after: Object.fromEntries(changed.map((k) => [k, row[k]])) } });
      return { id };
    }, LONG);
  }

  /** Müşterinin parası duran grup kaldırılamaz; günlük hakkın kalanı sıfırlanır. */
  private async settleBeforeArchive(tx: Tx, access: Access, g: PosGiftCardGroup) {
    const left = await tx.posGiftCard.findMany({ where: { groupId: g.id, balance: { gt: 0 } }, select: { id: true } });
    if (!left.length) return;
    if (g.dailyAmount === null) throw conflict('GIFT_GROUP_HAS_BALANCE', tmsg('Bu grupta bakiyesi olan {sayi} kart var; grup kaldırılamaz.', { sayi: left.length }));
    const actor = await this.panelActor(tx, access);
    const day = await this.today(tx, actor.accountId, g.businessId, g.branchIds);
    const cards = await inChunks(left.map((c) => c.id).sort(), (part) => lockCards(tx, part));
    const total = cards.reduce((a, c) => a + c.balance, 0);
    await post(tx, actor, g, day, cards.map((card) => ({ card, kind: 'RESET' as const, amount: -card.balance, note: 'Grup kaldırıldı' })));
    await partyAdjust(tx, actor, g, day, -total, 'Grup kaldırıldı');
  }

  // ---------------------------------------------------------------- kart

  private async cardWhere(tx: Tx, access: Access, q: CardListQueryDto) {
    await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
    const day = await this.today(tx, access.accountId!, q.businessId);
    const term = q.q?.trim();
    const key = term ? cardKey(term) : '';
    const phone = term?.replace(/\D/g, '').replace(/^0+/, '');
    const past = { expiresOn: { lt: dbDay(day) } };
    const where: Prisma.PosGiftCardWhereInput = {
      businessId: q.businessId, groupId: q.groupId, batchId: q.batchId,
      ...(term ? { OR: [{ number: { contains: escapeLike(key) } }, trContains('holderName', term), ...(phone && phone.length >= 4 ? [{ phone: { contains: phone } }] : [])] } : {}),
      ...(q.state === 'BLOCKED' ? { blockedAt: { not: null } } : q.state === 'EXPIRED' ? { blockedAt: null, ...past } : q.state === 'IDLE' || q.state === 'EXPIRING' ? waiting(q.state, day) : q.state === 'ACTIVE' ? { blockedAt: null, ...unexpired(day), group: { archivedAt: null } } : {}),
    };
    return { where, day };
  }

  private readonly cardOrder = [{ createdAt: 'desc' }, { id: 'asc' }] satisfies Prisma.PosGiftCardOrderByWithRelationInput[];

  cards(access: Access, q: CardListQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const { where, day } = await this.cardWhere(tx, access, q);
      const page = q.page ?? 1;
      const [total, rows] = await Promise.all([
        tx.posGiftCard.count({ where }),
        tx.posGiftCard.findMany({ where, include: { group: true }, orderBy: this.cardOrder, skip: (page - 1) * PAGE, take: PAGE }),
      ]);
      return { items: rows.map((c) => this.cardView(c, c.group, day)), total, page, pageSize: PAGE, canManage: access.coversBusiness('FINANCE_MANAGE', q.businessId) };
    });
  }

  /** Karta yazacak iş için grup: carisi kartlardan önce kilitlenir (bkz. lockCards), grubun son hâli sonra okunur. */
  private async heldGroup(tx: Tx, access: Access, id: string) {
    const { partyId } = await this.group(tx, access, id);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM ledger_parties WHERE id = ${partyId}::uuid FOR KEY SHARE`);
    return this.group(tx, access, id);
  }

  /** Aynı istek ikinci kez yazılmaz; aynı kimlikle başka içerik reddedilir. */
  private async repeated(tx: Tx, access: Access, requestId: string, contentHash: string) {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-hediye:${access.accountId}:${requestId}`}, 0))`);
    const row = await tx.posGiftCardBatch.findUnique({ where: { accountId_requestId: { accountId: access.accountId!, requestId } } });
    if (row && row.contentHash !== contentHash) throw conflict('REQUEST_ID_REUSED', tmsg('Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.'));
    return row && { batchId: row.id, count: row.count, amount: row.amount, duplicate: true };
  }

  private expiry(g: PosGiftCardGroup, day: string, expiresOn: string | null | undefined): Date | null {
    if (expiresOn === undefined) return g.validDays ? dbDay(addDays(day, g.validDays)) : null;
    if (expiresOn === null) return null;
    this.realDay(expiresOn);
    if (expiresOn < day) throw bad('GIFT_CARD_EXPIRY', tmsg('Son kullanma tarihi geçmiş bir gün olamaz.'));
    return dbDay(expiresOn);
  }

  private realDay(day: string) {
    const d = dbDay(day);
    if (Number.isNaN(d.getTime()) || dayText(d) !== day) throw bad('GIFT_CARD_EXPIRY', tmsg('Tarih geçersiz.'));
  }

  /** İlk bakiyeyi (bedelsiz) verir ve toplu işlemi kaydeder. */
  private async finishBatch(tx: Tx, access: Access, g: PosGiftCardGroup, day: string, b: { id: string; requestId: string; kind: 'GENERATE' | 'IMPORT'; contentHash: string }, cards: { id: string; amount: number }[]) {
    const actor = await this.panelActor(tx, access);
    const total = cards.reduce((a, c) => a + c.amount, 0);
    if (total > MAX_BALANCE) throw bad('GIFT_CARD_TOTAL', tmsg('Bir seferde verilen toplam bakiye çok yüksek. Daha az kartla deneyin.'));
    await post(tx, actor, g, day, cards.map((c) => ({ card: { id: c.id, balance: 0 }, kind: 'GRANT' as const, amount: c.amount, note: 'İlk bakiye', batchId: b.id })));
    await partyAdjust(tx, actor, g, day, total, `İlk bakiye · ${cards.length} kart`);
    await tx.posGiftCardBatch.create({ data: { ...b, accountId: actor.accountId, groupId: g.id, count: cards.length, amount: total, createdByName: actor.byName } });
    await audit(tx, access, { action: 'pos.gift_cards_created', entityType: 'PosGiftCardGroup', entityId: g.id, meta: { name: g.name, businessId: g.businessId, kind: b.kind, count: cards.length, amount: total } });
    return { batchId: b.id, count: cards.length, amount: total };
  }

  generate(access: Access, dto: GenerateCardsDto) {
    return this.db.run(access, async (tx) => {
      const g = await this.heldGroup(tx, access, dto.groupId);
      const content = { kind: 'GENERATE', groupId: g.id, count: dto.count, amount: dto.amount ?? 0, expiresOn: dto.expiresOn ?? null };
      const contentHash = hashOf(content);
      const seen = await this.repeated(tx, access, dto.requestId, contentHash);
      if (seen) return seen;
      this.open(g);
      const day = await this.today(tx, access.accountId!, g.businessId, g.branchIds);
      const expiresOn = this.expiry(g, day, dto.expiresOn);
      const batchId = randomUUID();
      // Günlük kartın ilk bakiyesi günlük hakkıdır.
      const amount = g.dailyAmount ?? dto.amount ?? 0;
      const base = { accountId: access.accountId!, businessId: g.businessId, groupId: g.id, batchId, balanceDay: dbDay(day), expiresOn };
      // Çakışan numara atlanır, eksik kalan yeniden üretilir.
      for (let left = dto.count; left > 0; ) {
        left -= (await tx.posGiftCard.createMany({ data: Array.from({ length: left }, () => ({ ...base, number: newNumber() })), skipDuplicates: true })).count;
      }
      const cards = await tx.posGiftCard.findMany({ where: { batchId }, select: { id: true } });
      return this.finishBatch(tx, access, g, day, { id: batchId, requestId: dto.requestId, kind: 'GENERATE', contentHash }, cards.map((c) => ({ id: c.id, amount })));
    }, LONG);
  }

  import(access: Access, dto: ImportCardsDto) {
    return this.db.run(access, async (tx) => {
      const g = await this.heldGroup(tx, access, dto.groupId);
      const rows = dto.cards.map((c) => ({ number: cardKey(c.number), holderName: c.holderName || null, phone: c.phone || null, amount: c.amount ?? 0 }));
      const contentHash = hashOf({ kind: 'IMPORT', groupId: g.id, rows, expiresOn: dto.expiresOn ?? null });
      const seen = await this.repeated(tx, access, dto.requestId, contentHash);
      if (seen) return seen;
      this.open(g);
      const wrong = rows.flatMap((r, i) => (!NUMBER.test(r.number) || (r.phone && !normalizePhone(r.phone)) ? [i + 1] : []));
      if (wrong.length) throw bad('GIFT_CARD_ROWS', tmsg('{sayi} satırda numara ya da telefon geçersiz. Numara 4-32 harf ya da rakam olmalı.', { sayi: wrong.length }), { rows: wrong.slice(0, 100) });
      const count = new Map<string, number>();
      for (const r of rows) count.set(r.number, (count.get(r.number) ?? 0) + 1);
      const used = new Set((await tx.posGiftCard.findMany({ where: { businessId: g.businessId, number: { in: [...count.keys()] } }, select: { number: true } })).map((c) => c.number));
      const clash = rows.flatMap((r, i) => (used.has(r.number) || count.get(r.number)! > 1 ? [i + 1] : []));
      if (clash.length) throw conflict('GIFT_CARD_NUMBER_IN_USE', tmsg('{sayi} satırdaki numara zaten kayıtlı ya da dosyada iki kez geçiyor. Hiçbir kart eklenmedi.', { sayi: clash.length }), { rows: clash.slice(0, 100) });
      const day = await this.today(tx, access.accountId!, g.businessId, g.branchIds);
      const batchId = randomUUID();
      const base = { accountId: access.accountId!, businessId: g.businessId, groupId: g.id, batchId, balanceDay: dbDay(day), expiresOn: this.expiry(g, day, dto.expiresOn) };
      const cards = rows.map((r) => ({ ...base, id: randomUUID(), number: r.number, holderName: r.holderName, phone: normalizePhone(r.phone) }));
      await this.unique(tx.posGiftCard.createMany({ data: cards }));
      return this.finishBatch(tx, access, g, day, { id: batchId, requestId: dto.requestId, kind: 'IMPORT', contentHash }, cards.map((c, i) => ({ id: c.id, amount: g.dailyAmount ?? rows[i].amount })));
    }, LONG);
  }

  private async unique<T>(work: Promise<T>): Promise<T> {
    try { return await work; } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw conflict('GIFT_CARD_NUMBER_IN_USE', tmsg('Bu numarayla bir kart var.'));
      throw e;
    }
  }

  updateCard(access: Access, id: string, dto: UpdateCardDto) {
    return this.db.run(access, async (tx) => {
      const [card] = await lockCards(tx, [id]);
      if (!card) throw cardNotFound();
      this.mustManage(access, card.businessId);
      const day = await this.today(tx, access.accountId!, card.businessId, card.group.branchIds);
      const data: Prisma.PosGiftCardUpdateInput = {};
      if (dto.holderName !== undefined) data.holderName = dto.holderName || null;
      if (dto.phone !== undefined) {
        const phone = normalizePhone(dto.phone);
        if (dto.phone && !phone) throw bad('GIFT_CARD_PHONE', tmsg('Telefon geçersiz.'));
        data.phone = phone;
        // Eski numaraya giden kod yeni sahibin yerine geçmesin.
        if (phone !== card.phone) await tx.posGiftCardCode.updateMany({ where: { cardId: id, usedAt: null }, data: { usedAt: new Date() } });
      }
      if (dto.expiresOn !== undefined) data.expiresOn = this.expiry(card.group, day, dto.expiresOn);
      if (dto.blocked !== undefined) Object.assign(data, dto.blocked ? { blockedAt: card.blockedAt ?? new Date(), blockedReason: dto.blockedReason || null } : { blockedAt: null, blockedReason: null });
      if (dto.number !== undefined) {
        const number = cardKey(dto.number);
        if (!NUMBER.test(number)) throw bad('GIFT_CARD_NUMBER', tmsg('Kart numarası 4-32 harf ya da rakam olmalı.'));
        data.number = number;
      }
      const row = await this.unique(tx.posGiftCard.update({ where: { id }, data, include: { group: true } }));
      // Ad ve telefon kişisel veridir: denetim kaydına yalnız değiştiği yazılır.
      await audit(tx, access, { action: 'pos.gift_card_updated', entityType: 'PosGiftCard', entityId: id, meta: { card: maskCard(row.number), previousCard: maskCard(card.number), businessId: card.businessId, changed: Object.keys(data), blocked: !!row.blockedAt, reason: row.blockedReason, expiresOn: row.expiresOn ? dayText(row.expiresOn) : null } });
      return this.cardView(row, row.group, day);
    });
  }

  /** Bedelsiz bakiye: gruptaki kullanılabilir bütün kartlara ya da seçilenlere. */
  grant(access: Access, dto: GrantDto) {
    const chosen = dto.cardIds && [...new Set(dto.cardIds.map((x) => x.toLowerCase()))].sort();
    if (dto.amount < 0 && chosen?.length !== 1) throw bad('GIFT_CARD_GRANT_NEGATIVE', tmsg('Bakiye yalnız tek karttan düşülebilir.'));
    return this.db.run(access, async (tx) => {
      const g = await this.heldGroup(tx, access, dto.groupId);
      const contentHash = hashOf({ kind: 'GRANT', groupId: g.id, cardIds: chosen ?? null, amount: dto.amount, note: dto.note });
      const seen = await this.repeated(tx, access, dto.requestId, contentHash);
      if (seen) return seen;
      this.open(g);
      const day = await this.today(tx, access.accountId!, g.businessId, g.branchIds);
      const ids = chosen ?? (await tx.posGiftCard.findMany({ where: { groupId: g.id, blockedAt: null, OR: [{ expiresOn: null }, { expiresOn: { gte: dbDay(day) } }] }, select: { id: true }, orderBy: { id: 'asc' }, take: EXPORT_LIMIT + 1 })).map((c) => c.id);
      if (ids.length > EXPORT_LIMIT) throw bad('GIFT_CARD_GRANT_LIMIT', tmsg('Bir seferde en çok {sayi} karta bakiye verilir. Kartları seçerek deneyin.', { sayi: EXPORT_LIMIT }));
      const cards = await inChunks(ids, (part) => lockCards(tx, part), BATCH_LIMIT);
      if (chosen && (cards.length !== chosen.length || cards.some((c) => c.groupId !== g.id))) throw cardNotFound();
      const usable = cards.filter((c) => cardState(c, g, day) === 'ACTIVE');
      if (!usable.length) throw conflict('GIFT_CARD_NONE', tmsg('Bakiye verilebilecek kullanımda kart yok.'));
      const actor = await this.panelActor(tx, access);
      const total = usable.length * dto.amount;
      if (Math.abs(total) > MAX_BALANCE || usable.some((c) => c.balance + dto.amount > MAX_BALANCE)) throw bad('GIFT_CARD_TOTAL', tmsg('Bir seferde verilen toplam bakiye çok yüksek. Daha az kartla deneyin.'));
      await rollDay(tx, actor, g, day, usable);
      const batchId = randomUUID();
      await post(tx, actor, g, day, usable.map((card) => ({ card, kind: 'GRANT' as const, amount: dto.amount, note: dto.note, batchId })));
      await partyAdjust(tx, actor, g, day, total, dto.note);
      await tx.posGiftCardBatch.create({ data: { id: batchId, requestId: dto.requestId, kind: 'GRANT', contentHash, accountId: actor.accountId, groupId: g.id, count: usable.length, amount: total, createdByName: actor.byName } });
      await audit(tx, access, { action: 'pos.gift_card_granted', entityType: 'PosGiftCardGroup', entityId: g.id, meta: { name: g.name, businessId: g.businessId, count: usable.length, amount: total, note: dto.note, ...(usable.length === 1 ? { card: maskCard(usable[0].number) } : {}) } });
      return { batchId, count: usable.length, amount: total, skipped: cards.length - usable.length };
    }, LONG);
  }

  // ---------------------------------------------------------------- hareketler

  private async movementWhere(tx: Tx, access: Access, q: MovementQueryDto): Promise<Prisma.PosGiftCardEntryWhereInput> {
    for (const d of [q.from, q.to]) if (d) this.realDay(d);
    const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId, branchId: q.branchId });
    const all = LEDGER_READERS.some((p) => access.coversBusiness(p, q.businessId));
    return {
      businessId: q.businessId, groupId: q.groupId, cardId: q.cardId, kind: q.kind,
      ...(q.branchId ? { branchId: q.branchId } : all ? {} : { OR: [{ branchId: { in: scope.branchIds } }, { branchId: null }] }),
      ...(q.from || q.to ? { businessDate: { ...(q.from ? { gte: dbDay(q.from) } : {}), ...(q.to ? { lte: dbDay(q.to) } : {}) } } : {}),
    };
  }

  private readonly withCard = { card: { select: { number: true, holderName: true } } } as const;

  movements(access: Access, q: MovementQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const where = await this.movementWhere(tx, access, q);
      const page = q.page ?? 1;
      const [groups, rows] = await Promise.all([
        tx.posGiftCardEntry.groupBy({ by: ['kind'], where, _sum: { amount: true }, _count: { _all: true } }),
        tx.posGiftCardEntry.findMany({ where, include: this.withCard, orderBy: { seq: 'desc' }, skip: (page - 1) * PAGE, take: PAGE }),
      ]);
      return {
        items: await this.entryViews(tx, rows), page, pageSize: PAGE, total: groups.reduce((a, g) => a + g._count._all, 0),
        totals: groups.map((g) => ({ kind: g.kind as GiftEntryKind, label: labelText(KIND_LABEL[g.kind as GiftEntryKind]), count: g._count._all, amount: g._sum.amount ?? 0 })),
      };
    });
  }

  // ---------------------------------------------------------------- dosya

  private capped<T>(rows: T[]): T[] {
    if (rows.length > EXPORT_LIMIT) throw bad('GIFT_CARD_EXPORT_LIMIT', tmsg('Dosyada en çok {sayi} satır olabilir. Süzgeci daraltın.', { sayi: EXPORT_LIMIT }));
    return rows;
  }

  private async pdf<T>(tx: Tx, businessId: string, lang: Lang, title: string, subtitle: string | undefined, columns: { header: string; width: number; align?: 'right'; value: (r: T) => string }[], rows: T[]): Promise<Buffer> {
    const b = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { name: true, timezone: true } });
    const pdf = new PdfReport({ title, subtitle, meta: [[t(lang, 'İşletme'), b.name]], generatedAt: new Date(), timeZone: b.timezone, lang });
    await pdf.tableInTurns<T>(columns, rows);
    return pdf.toBuffer();
  }

  async exportCards(access: Access, q: CardExportQueryDto, lang: Lang): Promise<LedgerFile> {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const { where, day } = await this.cardWhere(tx, access, q);
      const found = this.capped(await tx.posGiftCard.findMany({ where, include: { group: true }, orderBy: this.cardOrder, take: EXPORT_LIMIT + 1 }));
      const rows = found.map((c) => this.cardView(c, c.group, day));
      type R = (typeof rows)[number];
      const T = (s: string) => t(lang, s);
      const meta = { businessId: q.businessId, groupId: q.groupId ?? null, rows: rows.length };
      const until = (r: R) => (r.expiresOn ? pdfDate(r.expiresOn, true, lang) : T('Süresiz'));
      if (q.format === 'pdf') {
        const body = await this.pdf<R>(tx, q.businessId, lang, T('Hediye kartları'), undefined, [
          { header: T('Kart no'), width: 130, value: (r) => r.number.replace(/(.{4})(?=.)/g, '$1 ') }, { header: T('Grup'), width: 100, value: (r) => r.groupName },
          { header: T('Kart sahibi'), width: 110, value: (r) => r.holderName ?? '' }, { header: T('Bakiye'), width: 70, align: 'right', value: (r) => pdfMoney(r.balance) },
          { header: T('Son gün'), width: 60, value: until }, { header: T('Durum'), width: 60, value: (r) => T(STATE_LABEL[r.state]) },
        ], rows);
        return { filename: 'hediye-kartlari.pdf', mime: PDF_MIME, body, meta };
      }
      return tableFile<R>(q.format, 'hediye-kartlari', T('Hediye kartları'), [
        { header: T('Kart no'), value: (r) => r.number, width: 22 }, { header: T('Grup'), value: (r) => r.groupName, width: 22 }, { header: T('Kart sahibi'), value: (r) => r.holderName, width: 24 },
        { header: T('Telefon'), value: (r) => r.phone, width: 16 }, { header: T('Bakiye (TL)'), value: (r) => tl(r.balance), width: 14 }, { header: T('Son gün'), value: (r) => r.expiresOn, width: 12 }, { header: T('Durum'), value: (r) => T(STATE_LABEL[r.state]), width: 14 },
      ], rows, meta);
    }, LONG);
  }

  async exportMovements(access: Access, q: MovementExportQueryDto, lang: Lang): Promise<LedgerFile> {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const where = await this.movementWhere(tx, access, q);
      const found = this.capped(await tx.posGiftCardEntry.findMany({ where, include: this.withCard, orderBy: { seq: 'asc' }, take: EXPORT_LIMIT + 1 }));
      const rows = await this.entryViews(tx, found);
      type R = (typeof rows)[number];
      const T = (s: string) => t(lang, s);
      const meta = { businessId: q.businessId, groupId: q.groupId ?? null, from: q.from ?? null, to: q.to ?? null, rows: rows.length };
      if (q.format === 'pdf') {
        const range = q.from || q.to ? [q.from, q.to].map((d) => (d ? pdfDate(d, true, lang) : '…')).join(' – ') : undefined;
        const body = await this.pdf<R>(tx, q.businessId, lang, T('Hediye kartı hareketleri'), range, [
          { header: T('Tarih'), width: 60, value: (r) => pdfDate(r.businessDate, true, lang) }, { header: T('Kart no'), width: 110, value: (r) => r.cardNumber ?? '' }, { header: T('İşlem'), width: 90, value: (r) => T(r.kindLabel) },
          { header: T('Adisyon'), width: 50, value: (r) => (r.ticketNumber ? `#${r.ticketNumber}` : '') }, { header: T('Tutar'), width: 70, align: 'right', value: (r) => pdfMoney(r.amount) },
          { header: T('Bakiye'), width: 70, align: 'right', value: (r) => pdfMoney(r.balanceAfter) }, { header: T('Kişi'), width: 80, value: (r) => r.byName },
        ], rows);
        return { filename: 'hediye-karti-hareketleri.pdf', mime: PDF_MIME, body, meta };
      }
      return tableFile<R>(q.format, 'hediye-karti-hareketleri', T('Hediye kartı hareketleri'), [
        { header: T('Tarih'), value: (r) => r.businessDate, width: 12 }, { header: T('Kart no'), value: (r) => r.cardNumber ?? null, width: 22 }, { header: T('Kart sahibi'), value: (r) => r.holderName ?? null, width: 24 },
        { header: T('İşlem'), value: (r) => T(r.kindLabel), width: 20 }, { header: T('Ödeme yöntemi'), value: (r) => (r.methodLabel ? T(r.methodLabel) : null), width: 16 }, { header: T('Adisyon'), value: (r) => r.ticketNumber, width: 10 },
        { header: T('Tutar (TL)'), value: (r) => tl(r.amount), width: 14 }, { header: T('Bakiye (TL)'), value: (r) => tl(r.balanceAfter), width: 14 }, { header: T('Kişi'), value: (r) => r.byName, width: 20 }, { header: T('Not'), value: (r) => r.note, width: 28 },
      ], rows, meta);
    }, LONG);
  }

  // ---------------------------------------------------------------- satış ekranı

  private may(ctx: StaffCtx, permission: 'POS_TAKE_PAYMENT' | 'POS_ACCOUNT_MANAGE' | 'POS_PAYMENT_VOID') {
    return ctx.access.coversBranch(permission, { id: ctx.branchId, businessId: ctx.businessId });
  }

  private requireTake(ctx: StaffCtx) {
    if (!this.may(ctx, 'POS_TAKE_PAYMENT')) throw new ForbiddenException({ statusCode: 403, code: 'POS_PAYMENT_NOT_ALLOWED', message: 'Ödeme almaya yetkiniz yok.' });
  }

  private canLoad(ctx: StaffCtx, method: CollectMethod) {
    return this.may(ctx, 'POS_TAKE_PAYMENT') && (method === 'CASH' || method === 'CARD' || this.may(ctx, 'POS_ACCOUNT_MANAGE'));
  }

  private async tillView(tx: Tx, ctx: StaffCtx, c: GiftCard, day: string) {
    const entries = await tx.posGiftCardEntry.findMany({ where: { cardId: c.id }, orderBy: { seq: 'desc' }, take: 20 });
    const here = !c.group.branchIds.length || c.group.branchIds.includes(ctx.branchId);
    const card = this.cardView(c, c.group, day);
    const usable = card.state === 'ACTIVE' && here;
    const { phone: _, ...rest } = card;
    return {
      // Kasada numaranın tamamı değil son iki hanesi görünür.
      card: { ...rest, phoneEnd: c.phone?.slice(-2) ?? null, usable, validHere: here, smsRequired: c.group.smsRequired, loadBonusBp: c.group.loadBonusBp, canLoad: usable && c.group.dailyAmount === null && this.canLoad(ctx, 'CASH'), canReverse: this.may(ctx, 'POS_PAYMENT_VOID') },
      entries: await this.entryViews(tx, entries),
    };
  }

  /** Kart okutulunca: bakiye, geçerlilik, son hareketler. Yanlış numara sayılır. */
  async lookup(ctx: StaffCtx, typed: string) {
    this.requireTake(ctx);
    const r = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const card = await cardAttempt(tx, ctx, typed);
      if (!card || card instanceof HttpException) return card ?? cardNotFound();
      return this.tillView(tx, ctx, card, await businessDayAt(tx, ctx.accountId, ctx.branchId, new Date()));
    });
    if (r instanceof HttpException) throw r;
    return r;
  }

  private async tillCard(tx: Tx, ctx: StaffCtx, id: string): Promise<GiftCard> {
    const [card] = await lockCards(tx, [id]);
    if (!card || card.businessId !== ctx.businessId) throw cardNotFound();
    return card;
  }

  /** Karta para yükler: para kasaya cari tahsilatı olarak girer, ciro yazılmaz. */
  load(ctx: StaffCtx, id: string, dto: GiftLoadDto) {
    if (!this.canLoad(ctx, dto.method)) throw new ForbiddenException({ statusCode: 403, code: 'GIFT_CARD_LOAD_NOT_ALLOWED', message: tmsg('Bu yöntemle karta para yükleme yetkiniz yok.') });
    const requestId = dto.clientRequestId.toLowerCase();
    return refuseReusedCollection(this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await lockRequest(tx, requestId);
      const card = await this.tillCard(tx, ctx, id);
      const day = await businessDayAt(tx, ctx.accountId, ctx.branchId, new Date());
      const note = dto.note || null;
      const saved = await tx.posGiftCardEntry.findUnique({ where: { id: requestId } });
      if (saved) {
        if (saved.kind !== 'LOAD' || saved.cardId !== card.id || saved.branchId !== ctx.branchId || saved.amount !== dto.amount || saved.method !== dto.method || saved.note !== note) {
          throw conflict('REQUEST_ID_REUSED', tmsg('Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.'));
        }
        return { ...await this.tillView(tx, ctx, card, day), entryId: saved.id, bonus: await this.bonusOf(tx, saved.id), gift: await firstLoadGiftOf(tx, saved.id), duplicate: true };
      }
      assertUsable(card, day, ctx.branchId);
      if (card.group.dailyAmount !== null) throw conflict('GIFT_CARD_DAILY', tmsg('Bu kartın bakiyesi her gün yenilenir; para yüklenemez.'));
      const bonus = Math.floor((dto.amount * card.group.loadBonusBp) / 10_000);
      if (card.balance + dto.amount + bonus > MAX_BALANCE) throw bad('GIFT_CARD_TOTAL', tmsg('Kartın bakiyesi bu kadar yüksek olamaz.'));
      await sameTill(tx, ctx, dto.sessionId, dto.method === 'CASH');
      const cash = dto.method === 'CASH' ? await tx.posGiftCardEntry.aggregate({ where: { cardId: card.id, kind: { in: ['LOAD', 'LOAD_BACK'] }, method: 'CASH', businessDate: dbDay(day) }, _sum: { amount: true } }) : null;
      const cashLimit = cash && await takeCash(tx, { accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, staffName: ctx.staffName, source: 'COLLECTION', recordId: requestId, ownerId: card.group.partyId, before: Math.max(0, cash._sum.amount ?? 0), amount: dto.amount });
      await tx.posAccountEntry.create({ data: {
        id: requestId, accountId: ctx.accountId, businessId: ctx.businessId, partyId: card.group.partyId, branchId: ctx.branchId, kind: 'COLLECTION', amount: dto.amount, method: dto.method,
        note: maskCard(card.number), byMembershipId: ctx.membershipId, byName: ctx.staffName, terminalId: ctx.terminalId, businessDate: dbDay(day),
      } });
      await post(tx, actorOf(ctx), card.group, day, [{ id: requestId, card, kind: 'LOAD', amount: dto.amount, method: dto.method, note }, { card, kind: 'GRANT', amount: bonus, note: 'Yükleme bonusu', loadId: requestId }]);
      await partyAdjust(tx, actorOf(ctx), card.group, day, bonus, `Yükleme bonusu · ${maskCard(card.number)}`);
      const gift = await giveFirstLoadGift(tx, card, requestId, dto.amount);
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.gift_card_loaded', entityType: 'PosGiftCard', entityId: card.id, meta: { card: maskCard(card.number), businessId: ctx.businessId, branchId: ctx.branchId, amount: dto.amount, bonus, ...(gift ? { gift: gift.name } : {}), method: dto.method, terminalId: ctx.terminalId } });
      return { ...await this.tillView(tx, ctx, card, day), entryId: requestId, bonus, gift, ...(cashLimit ? { cashLimit } : {}) };
    }));
  }

  /** Yüklemeyle verilen bonus; geri alınmış olsa da verildiği tutar. */
  private async bonusOf(tx: Tx, loadId: string) {
    return (await tx.posGiftCardEntry.aggregate({ where: { loadId, amount: { gt: 0 } }, _sum: { amount: true } }))._sum.amount ?? 0;
  }

  /**
   * Yanıtı kaybolan yüklemenin sonucu; hiçbir şey yazmaz. `id`: yüklemenin istek kimliği. Süren istek
   * varsa onun bitmesini bekler; yalnız bu şubenin yüklemesini söyler.
   */
  loadResult(ctx: StaffCtx, id: string) {
    this.requireTake(ctx);
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await lockRequest(tx, id);
      const e = await tx.posGiftCardEntry.findFirst({ where: { id: id.toLowerCase(), kind: 'LOAD', branchId: ctx.branchId } });
      if (!e) return { recorded: false };
      const reversed = (await tx.posGiftCardEntry.count({ where: { reversesId: e.id } })) > 0;
      return { recorded: true, cardId: e.cardId, amount: e.amount, bonus: await this.bonusOf(tx, e.id), gift: await firstLoadGiftOf(tx, e.id), method: e.method, note: e.note, createdAt: e.createdAt, reversed };
    });
  }

  /** Yanlış yüklemeyi geri alır; yüklenen para karttan harcandıysa alınamaz. */
  reverseLoad(ctx: StaffCtx, entryId: string, dto: ReverseCollectionDto) {
    if (!this.may(ctx, 'POS_PAYMENT_VOID')) throw new ForbiddenException({ statusCode: 403, code: 'COLLECTION_REVERSE_NOT_ALLOWED', message: tmsg('Yüklemeyi geri almak için ödeme silme yetkisi gerekir.') });
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const e = await tx.posGiftCardEntry.findUnique({ where: { id: entryId } });
      if (!e || e.kind !== 'LOAD' || e.businessId !== ctx.businessId) throw new NotFoundException({ statusCode: 404, code: 'COLLECTION_NOT_FOUND', message: tmsg('Yükleme bulunamadı.') });
      const card = await this.tillCard(tx, ctx, e.cardId);
      const day = await businessDayAt(tx, ctx.accountId, ctx.branchId, new Date());
      if (await tx.posGiftCardEntry.count({ where: { reversesId: e.id } })) return { ...await this.tillView(tx, ctx, card, day), duplicate: true };
      if (e.branchId !== ctx.branchId) throw conflict('COLLECTION_OTHER_BRANCH', tmsg('Bu yüklemeyi yalnız yapıldığı şube geri alabilir.'));
      const bonus = await this.bonusOf(tx, e.id);
      if (card.balance < e.amount + bonus) throw conflict('GIFT_CARD_BALANCE_LOW', bonus ? tmsg('Yüklenen paranın ya da bonusun bir kısmı harcanmış; yükleme geri alınamaz.') : tmsg('Yüklenen paranın bir kısmı harcanmış; yükleme geri alınamaz.'), { balance: card.balance });
      await sameTill(tx, ctx, dto.sessionId, e.method === 'CASH');
      const now = new Date();
      const money = await tx.posAccountEntry.findUniqueOrThrow({ where: { id: e.id } });
      const { reversal, back } = await undoCollection(tx, ctx, money, dto.reason, now);
      await tx.posAccountEntry.update({ where: { id: money.id }, data: { reversal, ...(back ? {} : { reversedAt: now }) } });
      await post(tx, actorOf(ctx), card.group, day, [{ card, kind: 'LOAD_BACK', amount: -e.amount, method: e.method, note: dto.reason, reversesId: e.id }, { card, kind: 'GRANT', amount: -bonus, note: 'Yükleme bonusu geri alındı', loadId: e.id }]);
      await partyAdjust(tx, actorOf(ctx), card.group, day, -bonus, `Yükleme bonusu geri alındı · ${maskCard(card.number)}`);
      const gift = await takeBackFirstLoadGift(tx, e.id, ctx.staffName);
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.gift_card_load_reversed', entityType: 'PosGiftCard', entityId: card.id, meta: { card: maskCard(card.number), businessId: ctx.businessId, branchId: ctx.branchId, amount: e.amount, bonus, ...(gift ? { gift } : {}), method: e.method, reason: dto.reason, terminalId: ctx.terminalId } });
      return this.tillView(tx, ctx, card, day);
    });
  }

  /** Kart sahibinin telefonuna tek kullanımlık harcama kodu. */
  async sendCode(ctx: StaffCtx, id: string) {
    this.requireTake(ctx);
    if (!this.sms.enabled) throw conflict('SMS_DISABLED', tmsg('SMS gönderimi kapalı; bu kartla ödeme alınamaz.'));
    const { phone, code, codeId, name, lang } = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const card = await this.tillCard(tx, ctx, id);
      assertUsable(card, await businessDayAt(tx, ctx.accountId, ctx.branchId, new Date()), ctx.branchId);
      if (!isTurkishMobile(card.phone)) throw bad('GIFT_CARD_PHONE', tmsg('Kartta kayıtlı cep telefonu yok. Panelden ekleyin.'));
      const now = new Date();
      const sent = await tx.posGiftCardCode.findMany({ where: { cardId: id, createdAt: { gte: new Date(now.getTime() - 86_400_000) } }, select: { createdAt: true } });
      const wait = windowWait(sent.map((s) => s.createdAt), now, PHONE_WINDOWS, RESEND_COOLDOWN_SECONDS);
      if (wait > 0) throw new HttpException({ statusCode: 429, code: 'CODE_COOLDOWN', message: tmsg('Yeni kod için {saniye} saniye bekleyin.', { saniye: wait }), retryAfterSeconds: wait }, HttpStatus.TOO_MANY_REQUESTS);
      await tx.posGiftCardCode.updateMany({ where: { cardId: id, usedAt: null }, data: { usedAt: now } });
      const codeId = randomUUID();
      const code = newPhoneCode();
      await tx.posGiftCardCode.create({ data: { id: codeId, accountId: ctx.accountId, cardId: id, codeHash: codeHash(codeId, code), expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000), createdAt: now } });
      const business = await tx.business.findUniqueOrThrow({ where: { id: ctx.businessId }, select: { name: true } });
      return { phone: card.phone, code, codeId, name: asciiOnly(business.name).trim().slice(0, 40) || 'Isletme', lang: await accountLanguage(tx, ctx.accountId) };
    });
    try {
      await this.sms.send({ to: phone, text: smsText(t(lang, '{isletme} hediye karti kodunuz: {kod}. Kod 5 dakika gecerlidir, yalnizca kasada soyleyin.', { isletme: name, kod: code }), lang) });
    } catch {
      await this.db.run({ accountId: ctx.accountId }, (tx) => tx.posGiftCardCode.update({ where: { id: codeId }, data: { usedAt: new Date() } }));
      throw conflict('SMS_FAILED', tmsg('SMS gönderilemedi. Yeniden deneyin.'));
    }
    return { sent: true, expiresInSeconds: CODE_TTL_MINUTES * 60 };
  }
}
