/**
 * POS-5: satış ekranında cari hesap (Kardo "Cari hesaplar", D·E10, D·P8):
 * cari listesi (ad/telefon/bakiye/limit/vadesi geçmiş rozeti), detay ve fişe
 * bağlı hareketler, satış ekranından yeni cari, tahsilat (beş yöntem, Kardo
 * AddBalance K kod/B:170). Cari ekranı POS_ACCOUNT_MANAGE ister (Kardo'da
 * rota korumasızdı); ödeme ekranında cari seçmek POS_TAKE_PAYMENT yeter.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { Prisma } from '@prisma/client';
import { tmsg } from '../i18n/msg';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { accountsDisabled, accountsEnabled, accountSummaries, COLLECT_METHOD_LABEL, CollectMethod, PANEL_COLLECT_METHODS, DEFAULT_TERM_DAYS, discountNote, entryLabel, noteView, reversalView } from './accounts';
import { collectionResult, discountOf, findCollection, picksOf, openTill, refuseReusedCollection, sameTill, undoCollection } from './collection-repeat';
import { entryMatches, aging, link, loadBook, lockParty, matchOldest, releaseCredits, ticketRows, wanted, type MatchBook } from './account-matching';
import { takeCash } from './cash-limit';
import { businessDayAt } from './drawer/session-day';
import { loyaltyQuote } from './loyalty-pay';
import { panelCtx } from './panel-ctx';
import type { StaffCtx } from './pos-auth.service';
import { DEFAULT_SETTINGS, readLayer } from './settings';
import { assertTicketsVisible } from './ticket-visibility';
import type { CollectDto, CreatePosAccountDto, MatchAccountDto, ReverseCollectionDto } from './pos5-extras.dto';
import { escapeLike, trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const LIST_LIMIT = 200;
const ENTRY_LIMIT = 300;
const OPEN_LIMIT = 500;

interface MatchResult { tickets: { id: string; ticketId: string | null; ticketNumber: number | null; amount: number; remaining: number; closed: boolean }[]; advance: number }
interface Matching { picks?: unknown[]; result?: MatchResult }

type PartyRow = Prisma.LedgerPartyGetPayload<object>;

const nameKey = (s: string) => s.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');

/** Cari hareketlerinin görünümü: yürüyen bakiye (eskiden yeniye) ve fiş bağlantısı. */
export function entryRows(
  entries: Prisma.PosAccountEntryGetPayload<object>[],
  saleOf: Map<string, string | null>,
  opening = 0,
  matches?: Map<string, object>,
) {
  const asc = [...entries].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  let running = opening;
  const rows = asc.map((e) => {
    if (!e.reversedAt) running += e.amount;
    return {
      id: e.id,
      kind: e.kind,
      kindLabel: entryLabel(e),
      amount: e.amount,
      method: e.method,
      methodLabel: e.method ? (COLLECT_METHOD_LABEL[e.method as CollectMethod] ?? e.method) : null,
      ticketId: e.ticketId,
      ticketNumber: e.ticketNumber,
      saleId: e.ticketId ? (saleOf.get(e.ticketId) ?? e.saleId) : e.saleId,
      paymentId: e.paymentId,
      note: noteView(e),
      byName: e.byName,
      businessDate: e.businessDate ? e.businessDate.toISOString().slice(0, 10) : null,
      createdAt: e.createdAt,
      reversed: !!e.reversedAt,
      reversedAt: e.reversedAt,
      balanceAfter: running,
      ...reversalView(e),
      ...(matches?.has(e.id) ? { match: matches.get(e.id) } : {}),
    };
  });
  return rows.reverse();
}

/** Fişin satış kaydı (`/panel/fisler?saleId=` bağlantısı). */
export async function saleIdsOf(tx: Tx, ticketIds: (string | null)[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(ticketIds.filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const rows = await tx.posTicket.findMany({ where: { id: { in: ids } }, select: { id: true, saleId: true } });
  return new Map(rows.map((r) => [r.id, r.saleId]));
}

@Injectable()
export class PosAccountsService {
  constructor(private readonly db: PrismaService) {}

  private run<T>(ctx: StaffCtx, fn: (tx: Tx) => Promise<T>) {
    return this.db.run({ accountId: ctx.accountId }, fn);
  }

  /** Panelden işlem yapan kişinin bağlamı; yetki aynı kurallarla denetlenir. */
  panel(access: Access, branchId: string) {
    return this.db.run(access, (tx) => panelCtx(tx, access, branchId));
  }

  /** Nakit çekmecede, kart cihazın gün sonunda sayılır: ikisi de yalnız kasadan alınır ve geri verilir. */
  private requireTill(ctx: StaffCtx, method: string | null) {
    if (ctx.terminalId || PANEL_COLLECT_METHODS.includes(method as CollectMethod)) return;
    throw new ConflictException({ statusCode: 409, code: 'COLLECTION_NEEDS_TILL', message: tmsg('Nakit ve kart tahsilatı yalnız kasadan alınır ve geri verilir.') });
  }

  /** Panelin cari sayfası: açık adisyonlar ve kişinin buradan yapabilecekleri. */
  async panelSheet(ctx: StaffCtx, id: string) {
    return { ...await this.openTickets(ctx, id), methods: PANEL_COLLECT_METHODS.map((key) => ({ key, label: labelText(COLLECT_METHOD_LABEL[key]) })), canDiscount: this.canDiscount(ctx), fullDiscount: this.canDiscount(ctx), canReverseCollection: this.canReverse(ctx) };
  }

  private branch(ctx: StaffCtx) {
    return { id: ctx.branchId, businessId: ctx.businessId };
  }

  private requireManage(ctx: StaffCtx) {
    if (!ctx.access.coversBranch('POS_ACCOUNT_MANAGE', this.branch(ctx))) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_ACCOUNT_NOT_ALLOWED', message: 'Cari hesapları görme ve yönetme yetkiniz yok.' });
    }
  }

  private async requireEnabled(tx: Tx, ctx: StaffCtx) {
    if (!(await accountsEnabled(tx, ctx.businessId))) throw accountsDisabled();
  }

  private async views(tx: Tx, parties: PartyRow[]) {
    const sums = await accountSummaries(tx, parties);
    return parties.map((p) => {
      const s = sums.get(p.id)!;
      return {
        id: p.id,
        name: p.name,
        phone: p.phone,
        balance: s.balance,
        allowNegative: p.allowNegative,
        creditLimit: p.creditLimit,
        remainingLimit: s.remainingLimit,
        paymentTermDays: p.paymentTermDays ?? DEFAULT_TERM_DAYS,
        overdue: s.overdue,
        overdueAmount: s.overdueAmount,
        lastEntryAt: s.lastEntryAt,
      };
    });
  }

  private async search(tx: Tx, ctx: StaffCtx, q: string | undefined, initial?: string) {
    const term = q?.trim();
    return tx.ledgerParty.findMany({
      where: {
        businessId: ctx.businessId,
        ...(initial ? { AND: [{ OR: [initial.toLocaleUpperCase('tr'), initial.toLocaleLowerCase('tr')].map((startsWith) => ({ name: { startsWith } })) }] } : {}),
        posAccount: true,
        archivedAt: null,
        ...(term ? { OR: [trContains('name', term), { phone: { contains: escapeLike(term.replace(/\s/g, '')) } }, { phone: { contains: escapeLike(term) } }] } : {}),
      },
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
      take: LIST_LIMIT,
    });
  }

  /** Cari ekranı listesi. */
  list(ctx: StaffCtx, q: string | undefined, initial?: string) {
    this.requireManage(ctx);
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      const items = await this.views(tx, await this.search(tx, ctx, q, initial));
      return { items, ...await this.collectFlags(tx, ctx), totals: { count: items.length, debt: items.reduce((a, i) => a + Math.min(0, i.balance), 0), overdue: items.filter((i) => i.overdue).length } };
    });
  }

  /** Ödeme ekranında cari seçimi: yalnız ad, telefon, bakiye ve limit. */
  pick(ctx: StaffCtx, q: string | undefined) {
    if (!ctx.access.coversBranch('POS_TAKE_PAYMENT', this.branch(ctx))) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_PAYMENT_NOT_ALLOWED', message: 'Ödeme almaya yetkiniz yok.' });
    }
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      const items = await this.views(tx, await this.search(tx, ctx, q));
      return {
        items: items.map((i) => ({ id: i.id, name: i.name, phone: i.phone, balance: i.balance, allowNegative: i.allowNegative, creditLimit: i.creditLimit, remainingLimit: i.remainingLimit, overdue: i.overdue })),
      };
    });
  }

  private async party(tx: Tx, ctx: StaffCtx, id: string) {
    const p = await tx.ledgerParty.findUnique({ where: { id } });
    if (!p || p.businessId !== ctx.businessId || !p.posAccount) throw new NotFoundException({ statusCode: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Cari bulunamadı.' });
    return p;
  }

  /** Cari detayı ve fişe bağlı hareketler (yeniden eskiye). */
  detail(ctx: StaffCtx, id: string) {
    this.requireManage(ctx);
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      const p = await this.party(tx, ctx, id);
      const [view] = await this.views(tx, [p]);
      const total = await tx.posAccountEntry.count({ where: { partyId: id } });
      const entries = await tx.posAccountEntry.findMany({ where: { partyId: id }, orderBy: { createdAt: 'desc' }, take: ENTRY_LIMIT });
      // Gösterilmeyen eski hareketler açılış bakiyesi olur.
      const shownIds = entries.map((e) => e.id);
      const older = total > entries.length ? await tx.posAccountEntry.aggregate({ where: { partyId: id, reversedAt: null, id: { notIn: shownIds } }, _sum: { amount: true } }) : null;
      const saleOf = await saleIdsOf(tx, entries.map((e) => e.ticketId));
      const policy = await tx.posOpsPolicy.findUnique({ where: { businessId: ctx.businessId }, select: { qrTopUp: true } });
      const { topUpAmounts = DEFAULT_SETTINGS.topUpAmounts, topUpDefault = null } = readLayer((await tx.posSettings.findUnique({ where: { businessId: ctx.businessId }, select: { settings: true } }))?.settings);
      return { account: { ...view, qrTopUp: policy?.qrTopUp ?? false, topUpOptions: { amounts: topUpAmounts, default: topUpDefault }, canDiscount: this.canDiscount(ctx), fullDiscount: this.canDiscount(ctx), archived: !!p.archivedAt, note: p.note }, entries: entryRows(entries, saleOf, older?._sum.amount ?? 0, await entryMatches(tx, id, await loadBook(tx, id))), truncated: total > entries.length, ...await this.collectFlags(tx, ctx) };
    });
  }

  /** Tahsilat isteğinin kabul ettiği alanlar ve ekranın göndereceği kasa oturumu (docs/pos-8.md "Cari tahsilatın tekrarı"). */
  private async collectFlags(tx: Tx, ctx: StaffCtx) {
    return { acceptsRequestId: true, acceptsSessionId: true, acceptsTickets: true, acceptsExpectedBalance: true, branchId: ctx.branchId, canReverseCollection: this.canReverse(ctx), drawerSessionId: (await openTill(tx, ctx))?.id ?? null };
  }

  /** Satış ekranından yeni cari (müşteri kartı, satış ekranında cari açık). */
  create(ctx: StaffCtx, dto: CreatePosAccountDto) {
    this.requireManage(ctx);
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      // Eski terminaller tek ad gönderir. Yeni müşteri formunda telefon zorunlu.
      if (dto.surname && !/^\+?[0-9 ()-]+$/.test(dto.phone ?? '')) throw new BadRequestException('Telefon gerekli.');
      if (dto.surname && !/^\d{7,15}$/.test((dto.phone ?? '').replace(/\D/g, ''))) throw new BadRequestException('Telefon geçersiz.');
      const name = [dto.name, dto.surname].filter(Boolean).join(' ').trim().replace(/\s+/g, ' ');
      if (name.length > 120) throw new BadRequestException('Ad ve soyad en çok 120 karakter olabilir.');
      if (!name) throw new BadRequestException('Ad boş olamaz.');
      const others = await tx.ledgerParty.findMany({ where: { businessId: ctx.businessId }, select: { id: true, name: true, archivedAt: true, posAccount: true } });
      const same = others.find((o) => nameKey(o.name) === nameKey(name));
      if (same) {
        throw new ConflictException({ statusCode: 409, code: 'PARTY_NAME_IN_USE', message: same.archivedAt ? tmsg('Bu adla bir cari kart var (arşivde).') : same.posAccount ? tmsg('Bu adla bir cari kart var.') : tmsg('Bu adla bir cari kart var (satış ekranında cari kapalı; panelden açın).'), partyId: same.id });
      }
      const row = await tx.ledgerParty.create({
        data: {
          accountId: ctx.accountId,
          businessId: ctx.businessId,
          name,
          phone: dto.phone?.trim() || null,
          isCustomer: true,
          isSupplier: false,
          posAccount: true,
          createdById: ctx.membershipId,
          createdByName: ctx.staffName,
        },
      });
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'ledger.party_created', entityType: 'LEDGER_PARTY', entityId: row.id, meta: { name, isCustomer: true, posAccount: true, via: 'POS', terminalId: ctx.terminalId } });
      const [view] = await this.views(tx, [row]);
      return view;
    });
  }

  private canDiscount(ctx: StaffCtx) {
    return ctx.access.coversBranch('POS_DISCOUNT', this.branch(ctx)) && ctx.access.coversBranch('POS_APPROVE', this.branch(ctx));
  }

  topUp(ctx: StaffCtx, id: string, amount: number) {
    this.requireManage(ctx);
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      const party = await this.party(tx, ctx, id);
      const { businessId, branchId, accountId } = ctx;
      const policy = await tx.posOpsPolicy.findUnique({ where: { businessId } });
      if (!policy?.qrTopUp || party.archivedAt) throw new ConflictException('Bu cariye QR ile yükleme kapalı.');
      const request = await tx.posBalanceRequest.create({ data: {
        accountId, businessId, branchId, partyId: id, amount, expiresAt: new Date(Date.now() + 300_000),
      } });
      const qr = await QRCode.toDataURL('pos:balance:' + request.id + ':' + amount, { margin: 2 });
      return { id: request.id, amount, expiresAt: request.expiresAt, status: request.status, qr };
    });
  }

  topUpStatus(ctx: StaffCtx, id: string) {
    this.requireManage(ctx);
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      const row = await tx.posBalanceRequest.findFirst({ where: { id, branchId: ctx.branchId, businessId: ctx.businessId } });
      if (!row) throw new NotFoundException('Yükleme bulunamadı.');
      return { status: row.status === 'PENDING' && row.expiresAt.getTime() <= Date.now() ? 'EXPIRED' : row.status };
    });
  }

  /** Tahsilat: cari bakiyesine ödeme (nakit, kart, EFT, hesaba ödeme, diğer). */
  collect(ctx: StaffCtx, id: string, dto: CollectDto) {
    this.requireManage(ctx);
    return refuseReusedCollection(this.run(ctx, async (tx) => {
      // Cari, kasa ya da borç bu arada değişmiş olabilir; tekrar bu yüzden bütün denetimlerden önce aranır.
      const saved = await findCollection(tx, ctx.branchId, id, dto);
      if (saved) {
        const { result } = saved.entry.matching as unknown as Matching ?? {};
        const [account] = await this.views(tx, [await this.party(tx, ctx, id)]);
        return { account, discount: saved.discount, net: saved.entry.amount, entry: entryRows([saved.entry], new Map(), saved.opening)[0], ...(dto.tickets && result ? { matching: result } : {}), duplicate: true };
      }
      await this.requireEnabled(tx, ctx);
      this.requireTill(ctx, dto.method);
      const discount = dto.discount ?? 0;
      if (discount && !this.canDiscount(ctx)) throw new ForbiddenException('Tahsilat indirimi için indirim ve onay yetkisi gerekli.');
      if (discount > dto.amount) throw new BadRequestException(tmsg('İndirim tutardan büyük olamaz.'));
      const net = dto.amount - discount;
      // Para alınmadan silinen borcun nedeni kayıtta durmalı.
      if (!net && !dto.note?.trim()) throw new BadRequestException({ statusCode: 400, code: 'COLLECTION_NOTE_REQUIRED', message: tmsg('Borcun tamamı silinecekse not yazın.') });
      const picks = dto.tickets ?? [];
      if (new Set(picks.map((t) => t.id.toLowerCase())).size !== picks.length || picks.reduce((a, t) => a + (t.amount ?? 0), 0) > dto.amount) {
        throw new BadRequestException({ statusCode: 400, code: 'ACCOUNT_SELECTION_INVALID', message: tmsg('Seçilen adisyonların toplamı tahsilattan fazla olamaz ve bir adisyon iki kez seçilemez.') });
      }
      await tx.$queryRawUnsafe('SELECT id FROM ledger_parties WHERE account_id=$1::uuid AND id=$2::uuid FOR UPDATE', ctx.accountId, id);
      const p = await this.party(tx, ctx, id);
      if (p.archivedAt) throw new ConflictException({ statusCode: 409, code: 'ACCOUNT_ARCHIVED', message: 'Cari arşivde.' });
      const [before] = await this.views(tx, [p]);
      // Öteki kasa bu arada tahsil ettiyse aynı borç ikinci kez istenmez; kişi yeni bakiyeyi görüp karar verir.
      if (dto.expectedBalance != null && dto.expectedBalance !== before.balance) {
        throw new ConflictException({ statusCode: 409, code: 'ACCOUNT_BALANCE_CHANGED', message: tmsg('Carinin bakiyesi değişti. Tahsilat kaydedilmedi. Güncel bakiyeyi kontrol edip yeniden onaylayın.'), expectedBalance: dto.expectedBalance, balance: before.balance });
      }
      // Seçim para yazılmadan önce denetlenir: borcu bu arada kapanan adisyona ikinci tahsilat girmez.
      if (picks.length) wanted(await loadBook(tx, p.id), picks);
      await sameTill(tx, ctx, dto.sessionId, dto.method === 'CASH');
      if (discount && dto.amount > -before.balance) throw new BadRequestException('İndirimli tahsilat borcu aşamaz.');
      const now = new Date();
      const day = await businessDayAt(tx, ctx.accountId, ctx.branchId, now);
      const entryId = dto.clientRequestId ?? randomUUID();
      const cashLimit = net && dto.method === 'CASH' ? await this.collectedCash(tx, ctx, p.id, entryId, net, new Date(`${day}T00:00:00.000Z`)) : null;
      const e = await tx.posAccountEntry.create({
        data: {
          id: entryId,
          accountId: ctx.accountId,
          businessId: ctx.businessId,
          partyId: p.id,
          branchId: ctx.branchId,
          kind: 'COLLECTION',
          amount: net,
          method: dto.method,
          note: dto.note?.trim() || null,
          byMembershipId: ctx.membershipId,
          byName: ctx.staffName,
          terminalId: ctx.terminalId,
          businessDate: new Date(`${day}T00:00:00.000Z`),
          createdAt: now,
          matching: {},
        },
      });
      const credits = [e.id];
      if (discount) {
        const cut = await tx.posAccountEntry.create({ data: {
          accountId: ctx.accountId, businessId: ctx.businessId, partyId: id, branchId: ctx.branchId, kind: 'ADJUST',
          amount: discount, note: discountNote(e.id), byMembershipId: ctx.membershipId,
          byName: ctx.staffName, terminalId: ctx.terminalId, businessDate: e.businessDate, matching: {},
        } });
        credits.push(cut.id);
      }
      const result = await this.place(tx, ctx, p, credits, dto);
      await tx.posAccountEntry.update({ where: { id: e.id }, data: { matching: { picks: picksOf(dto), result } as unknown as Prisma.InputJsonValue } });
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'ledger.party_updated', entityType: 'LEDGER_PARTY', entityId: p.id, meta: { posCollection: true, name: p.name, amount: net, discount, method: dto.method, terminalId: ctx.terminalId } });
      const [view] = await this.views(tx, [p]);
      return { account: view, discount, net, entry: entryRows([e], new Map(), view.balance - dto.amount)[0], ...(cashLimit ? { cashLimit } : {}), ...(dto.tickets ? { matching: result } : {}) };
    }));
  }

  /** Yeni tahsilatı (indirimiyle birlikte) seçilen adisyonlara, seçim yoksa en eski borca yazar. */
  private async place(tx: Tx, ctx: StaffCtx, p: PartyRow, creditIds: string[], dto: CollectDto): Promise<MatchResult> {
    const owner = { accountId: ctx.accountId, businessId: ctx.businessId, partyId: p.id, byName: ctx.staffName };
    const book = await loadBook(tx, p.id);
    const own = book.credits.filter((c) => creditIds.includes(c.entryId));
    const picks = dto.tickets ?? [];
    let rows;
    if (picks.length) {
      const { debts, want } = wanted(book, picks);
      rows = await link(tx, owner, own, debts, want);
    } else rows = await matchOldest(tx, owner, book);
    const amountOf = new Map<string, number>(picks.map((t) => [t.id.toLowerCase(), 0]));
    const groupOf = new Map(book.debts.map((d) => [d.entryId, d.group]));
    for (const r of rows) if (creditIds.includes(r.creditEntryId)) amountOf.set(groupOf.get(r.chargeEntryId)!, (amountOf.get(groupOf.get(r.chargeEntryId)!) ?? 0) + r.amount);
    const { items } = this.sheet(book, p, new Date());
    return {
      tickets: items.filter((t) => amountOf.has(t.id)).map((t) => ({ id: t.id, ticketId: t.ticketId, ticketNumber: t.ticketNumber, amount: amountOf.get(t.id)!, remaining: t.remaining, closed: t.remaining === 0 })),
      advance: own.reduce((a, c) => a + c.free, 0),
    };
  }

  private sheet(book: MatchBook, p: Pick<PartyRow, 'paymentTermDays'>, now: Date) {
    const items = ticketRows(book, p.paymentTermDays ?? DEFAULT_TERM_DAYS, now);
    const { remaining, unmatched, advance } = book.totals;
    return { items, totals: { remaining, unmatched, advance, balance: unmatched + advance - remaining, due: items.reduce((a, t) => a + t.due, 0) } };
  }

  /** Kalan borcu olan adisyonlar (eskiden yeniye), toplamlar ve vade dağılımı. */
  private async openSheet(tx: Tx, p: PartyRow) {
    const { items, totals } = this.sheet(await loadBook(tx, p.id), p, new Date());
    const open = items.filter((t) => t.remaining > 0);
    const saleOf = await saleIdsOf(tx, open.map((t) => t.ticketId));
    return { items: open.slice(0, OPEN_LIMIT).map((t) => ({ ...t, saleId: t.ticketId ? saleOf.get(t.ticketId) ?? null : null })), truncated: open.length > OPEN_LIMIT, totals, aging: aging(items) };
  }

  openTickets(ctx: StaffCtx, id: string) {
    this.requireManage(ctx);
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      return this.openSheet(tx, await this.party(tx, ctx, id));
    });
  }

  /**
   * Eşleşmemiş eski tahsilat ve duran avans kişinin kararıyla adisyonlara bağlanır.
   * Tekrarı zararsızdır: kapanan borca ikinci kez yazılmaz, serbest para bir kez kullanılır.
   */
  match(ctx: StaffCtx, id: string, dto: MatchAccountDto) {
    this.requireManage(ctx);
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      await lockParty(tx, id);
      const p = await this.party(tx, ctx, id);
      if (p.archivedAt) throw new ConflictException({ statusCode: 409, code: 'ACCOUNT_ARCHIVED', message: 'Cari arşivde.' });
      const book = await loadBook(tx, id);
      const ids = dto.tickets && [...new Set(dto.tickets.map((t) => t.toLowerCase()))];
      const debts = ids ? ids.flatMap((g) => book.debts.filter((d) => d.group === g)) : book.debts;
      const owner = { accountId: ctx.accountId, businessId: ctx.businessId, partyId: id, byName: ctx.staffName };
      const rows = await link(tx, owner, book.credits, debts, new Map(debts.map((d) => [d.entryId, d.remaining])));
      const matched = rows.reduce((a, r) => a + r.amount, 0);
      if (matched) await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'ledger.party_updated', entityType: 'LEDGER_PARTY', entityId: id, meta: { posMatch: true, name: p.name, amount: matched, terminalId: ctx.terminalId } });
      return { matched, ...await this.openSheet(tx, p) };
    });
  }

  private canReverse(ctx: StaffCtx) {
    return ctx.access.coversBranch('POS_ACCOUNT_MANAGE', this.branch(ctx)) && ctx.access.coversBranch('POS_PAYMENT_VOID', this.branch(ctx));
  }

  /**
   * Tahsilatı geri alır; kapattığı adisyonlar yeniden açılır. Kasası sayılmamışsa kayıt
   * geri alınır. Sayılmışsa o sayım ve kapanan gün değişmez: para bugün açık kasadan çıkar.
   */
  reverseCollection(ctx: StaffCtx, id: string, entryId: string, dto: ReverseCollectionDto) {
    this.requireManage(ctx);
    if (!this.canReverse(ctx)) throw new ForbiddenException({ statusCode: 403, code: 'COLLECTION_REVERSE_NOT_ALLOWED', message: tmsg('Tahsilatı geri almak için cari yönetme ve ödeme silme yetkisi gerekir.') });
    return this.run(ctx, async (tx) => {
      await this.requireEnabled(tx, ctx);
      await lockParty(tx, id);
      const p = await this.party(tx, ctx, id);
      const e = await tx.posAccountEntry.findFirst({ where: { id: entryId, partyId: p.id, kind: 'COLLECTION', reversesId: null } });
      if (!e) throw new NotFoundException({ statusCode: 404, code: 'COLLECTION_NOT_FOUND', message: tmsg('Tahsilat bulunamadı.') });
      const answer = async (entry: typeof e, extra: object = {}) => {
        const [account] = await this.views(tx, [p]);
        // Tek satırdan yürüyen bakiye çıkmaz; carinin bakiyesi `account` alanındadır.
        const [{ balanceAfter: _, ...row }] = entryRows([entry], new Map());
        return { account, entry: row, ...await this.openSheet(tx, p), ...extra };
      };
      if (e.reversal || e.reversedAt) return answer(e, { duplicate: true });
      if (e.branchId !== ctx.branchId) throw new ConflictException({ statusCode: 409, code: 'COLLECTION_OTHER_BRANCH', message: tmsg('Bu tahsilatı yalnız alındığı şube geri alabilir.') });
      this.requireTill(ctx, e.method);
      await sameTill(tx, ctx, dto.sessionId, e.method === 'CASH');
      const now = new Date();
      const { reversal, back } = await undoCollection(tx, ctx, e, dto.reason, now);
      const cut = await discountOf(tx, e);
      const done = await tx.posAccountEntry.update({ where: { id: e.id }, data: { reversal, ...(back ? {} : { reversedAt: now }) } });
      if (cut) await tx.posAccountEntry.update({ where: { id: cut.id }, data: { reversedAt: now } });
      await releaseCredits(tx, cut ? [e.id, cut.id] : [e.id], dto.reason);
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'ledger.party_updated', entityType: 'LEDGER_PARTY', entityId: p.id, meta: { posCollectionReversed: true, name: p.name, amount: e.amount + (cut?.amount ?? 0), method: e.method, reason: dto.reason, terminalId: ctx.terminalId } });
      return answer(done);
    });
  }

  /** Nakit sınırı: carinin o iş gününde verdiği bütün nakit toplanır; cari satırı kilitliyken çağrılır. */
  private async collectedCash(tx: Tx, { accountId, businessId, branchId, staffName }: StaffCtx, partyId: string, recordId: string, amount: number, businessDate: Date) {
    const taken = await tx.posAccountEntry.aggregate({ where: { partyId, kind: 'COLLECTION', method: 'CASH', businessDate, amount: { gt: 0 }, reversal: { equals: Prisma.DbNull }, reversedAt: null }, _sum: { amount: true } });
    return takeCash(tx, { accountId, businessId, branchId, staffName, source: 'COLLECTION', recordId, ownerId: partyId, before: taken._sum.amount ?? 0, amount });
  }

  /** Yanıtı kaybolan tahsilatın sonucu; hiçbir şey yazmaz. */
  collectResult(ctx: StaffCtx, clientRequestId: string) {
    this.requireManage(ctx);
    return this.run(ctx, (tx) => collectionResult(tx, ctx.branchId, clientRequestId));
  }

  /** Ödeme ekranı: adisyonun sadakat durumu ve önerilen tutar. */
  loyalty(ctx: StaffCtx, ticketId: string) {
    return this.run(ctx, async (tx) => {
      await assertTicketsVisible(tx, ctx, [ticketId]);
      return loyaltyQuote(tx, ctx, ticketId);
    });
  }
}
