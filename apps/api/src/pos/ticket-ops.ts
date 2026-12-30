/**
 * POS-4: adisyon işlemleri (docs/pos-4.md). `PosTicketsService.apply`
 * komutu kira, sürüm ve terminal rolü denetiminden geçirdikten sonra
 * POS-4 komutlarını buraya yollar:
 *
 * - TREAT / UNTREAT: ikram (kalem ve alt satırları 0; liste değeri raporda).
 * - VOID_LINE / WASTE_LINE: kayda geçmiş kalemi iptal ya da zayi olarak
 *   çıkarır (kısmi adet olabilir); satış kaydında "silinen kalem" olur.
 * - DISCOUNT / REMOVE_DISCOUNT: kalem ya da adisyon indirimi (tanımlı tür ya
 *   da elle yüzde/tutar); indirim kaldırılabilir ve izi kalır.
 * - SERVICE_CHARGE: işletmenin servis ücretini uygula/kaldır.
 * - PRICE_OVERRIDE: kalemin birim fiyatını değiştir (düşüş onay kuralına tabi).
 * - CANCEL_TICKET: ödemesi alınmamış adisyonu sebeple iptal eder.
 * - MOVE_TABLE, MERGE, UNDO_MERGE, MOVE_LINES: masa taşıma, birleştirme,
 *   birleştirmeyi geri alma, kalem taşıma (iki adisyon birden değişir).
 * - POS-4b: UNDO_REMOVE (kalem çıkarma/iptal/zayiyi 15 sn içinde geri al),
 *   UNDO_MOVE (ürün ve masa taşımayı 30 dk içinde geri al); PRICE_OVERRIDE
 *   çoklu kalem ve kısmi başarı; fiyat artırma ayrı yetki; ikramın reçete
 *   maliyeti; zayi nedenleri stokla ortak; indirim türü ekleri.
 *
 * Her işlem sebep listesinden sebep ister (ayar açıklamayı da zorunlu
 * kılabilir), yetki + rol limiti + onay kuralıyla tartılır; gerekirse
 * yöneticinin yerinde PIN onayıyla uygulanır ve onay kaydı olay günlüğüne
 * bağlanır.
 */
import { randomUUID } from 'node:crypto';

import { BadRequestException, ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { type PosDiscount, PosTicket, Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { guestMixOf, mergeGuests, readGuests, type GuestMix } from './guest-mix';
import { lockCounters } from './daily-limits.service';
import type { MemberAccess } from './members';
import { QR_ONLY_PIN, WITH_PIN } from './pin';
import { membersWithAccess } from './members';
import { amountOf } from './line-amount';
import { allocate, isValidQuantity, lineTotal, moneyText } from './money';
import { ensureWasteReasons } from '../stock/stock-common';
import { DEFAULT_WASTE_REASONS } from '../stock/stock';
import { ACTION_PERMISSION, APPROVAL_ACTION_LABEL, ApprovalAction, DAILY_EVENT_TYPES, decide, defaultReasonOptions, GATE_ONLY_LABEL, GateAction, MERGE_UNDO_MS, MOVE_UNDO_MS, NOTE_SETTING, overRefundLimit, ReasonKind, ReasonOption, RoleLimitValues, TICKET_NOTE_COVERS, UNDO_REMOVE_MS, undoExpired } from './ops-policy';
import { undoneEvents } from './undone-events';
import type { TicketCommandDto } from './pos.dto';
import { offlineCommandAt } from './offline-time';
import type { StaffCtx } from './pos-auth.service';
import { clampRequestedAt, resolveRule } from './approvals';
import { refundedSince, secondApprovals, voidedSince } from './refund-rule';
import { chosen, defaults, remoteApprovers, type RemotePolicyDto } from './remote-policy';
import { planPriceChange, SKIP_CODE } from './price-plan';
import { branchStaff, type DiscountStaff } from './discount-staff';
import { categoryRatesOf, rateFor } from './discount-scope';
import { cappedDiscount, discountAmount, ExtraDiscount, extraDiscountsOf, percentOf, PriceTicket, priceTicket } from './pricing';
import { recordPriceChanges } from './sales-bridge';
import type { PosSettingsValues } from './settings';
import { applyPromotion, removePromotion } from './promo-ops';
import { lineShare } from './split';
import { treatCostOf } from './treat-cost';
import { openAreas } from './revenue-centers/person-areas';
import { assertTicketsVisible, OWNER_FIELDS, publicTickets } from './ticket-visibility';
import { tmsg } from '../i18n/msg';
import { assertGrantsFit, assertPackagesUnused, assertWholePackage, claimGrant, leftOf, packageLineError } from './packages/packages';

/** `tickets.service` ile paylaşılan satır ve adisyon biçimi (döngüsel bağımlılık olmasın diye gevşek). */
export type LineRow = Prisma.PosTicketLineGetPayload<object>;
export type TicketRowLike = Prisma.PosTicketGetPayload<{ include: { lines: true; payments: true; table: { select: { id: true; name: true; areaId: true; area: { select: { name: true } } } } } }>;

export interface EventInfo {
  clientOpId: string | null;
  type: string;
  payload: Record<string, unknown>;
  amount?: number | null;
  approvalId?: string | null;
  /** POS-10a: çevrimdışı yapılan işlem ve cihaz saati (yalnız komutun kendi olayında). */
  offline?: boolean;
  clientAt?: Date | null;
  /** Kampanyaların hesaplanacağı an (kesintide yapılan komutta kendi anı); boşsa şimdi. Olaya yazılmaz. */
  at?: Date | null;
  /** Yeni siparişte seçilen müşteri kartı (kampanya türü için); olaya yazılmaz. */
  customerId?: string;
}

/** `apply`ın işlemlere açtığı yardımcılar. */
export interface OpsHost {
  load(tx: Tx, ctx: StaffCtx, id: string): Promise<TicketRowLike>;
  setLineQuantity(tx: Tx, line: LineRow, live: LineRow[], qty: number): Promise<void>;
  consume(tx: Tx, ctx: StaffCtx, menuItemId: string, name: string, delta: number, effects: { menu: boolean }): Promise<void>;
  /** Başka bir adisyonu (birleştirme/taşıma hedefi) sürüm, olay, toplam ve satış kaydıyla kaydeder. */
  commitOther(tx: Tx, ctx: StaffCtx, ticketId: string, data: Prisma.PosTicketUncheckedUpdateInput, ev: EventInfo): Promise<{ id: string; tableId: string | null; version: number }>;
  /** Boş masaya yeni adisyon açar (kalem taşımada). */
  createTableTicket(tx: Tx, ctx: StaffCtx, tableId: string): Promise<string>;
  lockedError(t: TicketRowLike, held: NonNullable<ReturnType<typeof lockOf>>): Error;
}

/**
 * Uygulama ödemesinin panelden iadesi için gelen komut. Ödeme silinirken ya da iade edilirken iade kuralı
 * `amount` ile (üyeye dönecek tutar) tartılır, tutar uygulama iadelerinde sayılır. Kapalı adisyonun iadesinde
 * tutarı adisyon hesaplar. `approver`: PIN'i önceden doğrulanmış onaylayan.
 */
export interface AppRefund { amount?: number; approver?: MemberAccess | null }

export interface OpsEnv {
  /** Satışı yazılmış adisyonda satışın kayıtlı para birimi; boşsa kasanınki. */
  currency?: string;
  tx: Tx;
  ctx: StaffCtx;
  t: TicketRowLike;
  dto: TicketCommandDto;
  now: Date;
  /** Kesintide yapılan işlemin kendi anı; günlük sınır o günden sayılır. Boşsa `now`. */
  at?: Date | null;
  settings: PosSettingsValues;
  live: LineRow[];
  top: LineRow[];
  ticketData: Prisma.PosTicketUncheckedUpdateInput;
  effects: { menu: boolean; floor: boolean; others: { id: string; tableId: string | null; version: number }[] };
  approver: (MemberAccess & { request?: { id: string; action: string; amount: number; via: string; requestedAt: Date; decidedAt: Date } }) | null;
  /** Olay kaydının parasal etkisi ve onay kaydı. */
  event: { amount: number | null; approvalId: string | null };
  appRefund?: AppRefund | null;
  /** Yanlış kupon kodu sınırı doldu (bkz. `couponAttempt`). */
  couponLocked?: Error | null;
  /** Satırı bu adisyonla birlikte, kimlik sırasıyla kilitlenmiş öbür adisyon. */
  peer?: string | null;
  host: OpsHost;
  /** Adisyona uygulanan indirim kategori oranlarıyla kalemlere dağıtılıyor. */
  spread?: true;
  /** Kategori oranlı ve üst sınırlı indirimde kalemin sınırdan aldığı pay (bkz. `capShares`). */
  caps?: Map<string, number>;
  /** Toplu işlemde kalemlerin kapı girdileri burada birikir; hepsi bir kez, toplam tutarla tartılır. */
  collect?: GateInput[];
  /** Toplu işlemde ilk kalemden sonrakilerin olayları (`tickets.service` aynı sürümle yazar). */
  extra?: { payload: Record<string, unknown>; amount: number | null }[];
}

export const POS4_COMMANDS = new Set(['TREAT', 'UNTREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT', 'REMOVE_DISCOUNT', 'SERVICE_CHARGE', 'PRICE_OVERRIDE', 'CANCEL_TICKET', 'MOVE_TABLE', 'MERGE', 'UNDO_MERGE', 'MOVE_LINES', 'UNDO_REMOVE', 'UNDO_MOVE', 'APPLY_PROMOTION', 'REMOVE_PROMOTION', 'USE_PACKAGE']);
/** Kesintide kuyruğa ekrandaki tutarıyla (`offlineAmount`) yazılabilen komutlar. */
export const OFFLINE_AMOUNT_COMMANDS = new Set(['DISCOUNT', 'TREAT', 'VOID_LINE', 'WASTE_LINE']);
/** İki adisyonu birden değiştiren komutlar: satır kilitleri sıralı alınır. */
export const TWO_TICKET_COMMANDS = new Set(['MERGE', 'UNDO_MERGE', 'MOVE_LINES', 'UNDO_MOVE']);

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const NO_LOCK = { lockMembershipId: null, lockName: null, lockTerminalId: null, lockTerminalName: null, lockSince: null, lockExpiresAt: null };
/** Tutarın yazısı: kapanmış satışta satışın kayıtlı birimi, açık adisyonda kasanınki. */
const tl = (k: number, env: Pick<OpsEnv, 'currency' | 'ctx'>) => moneyText(k, env.currency ?? env.ctx.currency);
const roundQty = (q: number) => Math.round(q * 1000) / 1000;

/** Etkin kira (tickets.service `lockView` ile aynı kural). */
export function lockOf(t: { lockMembershipId: string | null; lockName: string | null; lockTerminalId: string | null; lockTerminalName: string | null; lockSince: Date | null; lockExpiresAt: Date | null }, now = Date.now()) {
  if (!t.lockMembershipId || !t.lockExpiresAt || t.lockExpiresAt.getTime() <= now) return null;
  return { membershipId: t.lockMembershipId, name: t.lockName, terminalId: t.lockTerminalId, terminalName: t.lockTerminalName, since: t.lockSince, expiresAt: t.lockExpiresAt };
}

/**
 * Taslak kalem: bu düzenleme oturumunda bu kişinin eklediği ve henüz kayda
 * geçmemiş (oturum kapanınca `sentAt` dolar). Taslak kalem serbestçe
 * çıkarılır; kayda geçmiş kalem iptal ya da zayi ile çıkar.
 */
export function isDraft(l: { sentAt: Date | null; addedByMembershipId: string | null; createdAt: Date }, t: { lockSince: Date | null }, membershipId: string): boolean {
  return !l.sentAt && l.addedByMembershipId === membershipId && !!t.lockSince && l.createdAt.getTime() >= t.lockSince.getTime();
}

const branchOf = (ctx: StaffCtx) => ({ id: ctx.branchId, businessId: ctx.businessId });

function subtree(live: LineRow[], id: string): LineRow[] {
  const out: LineRow[] = [];
  const walk = (pid: string) => {
    for (const c of live.filter((x) => x.parentLineId === pid)) {
      out.push(c);
      walk(c.id);
    }
  };
  const root = live.find((l) => l.id === id);
  if (root) out.push(root);
  walk(id);
  return out;
}

const grossOf = (rows: LineRow[]) => rows.reduce((a, r) => a + lineTotal(r.unitPrice, Number(r.quantity)), 0);

function topLine(env: OpsEnv, lineId: string | undefined): LineRow {
  const line = env.top.find((l) => l.id === lineId);
  if (line) return line;
  if (env.live.some((l) => l.id === lineId)) throw bad('POS_LINE_CHILD', tmsg('Seçenek satırı ayrıca değiştirilemez; kalemi seçin.'));
  throw bad('POS_LINE_NOT_FOUND', tmsg('Kalem bulunamadı.'));
}

// ---- Sebep ----

/**
 * POS-4b: zayi nedenleri stoktaki zayi nedenleriyle tek listedir. Stokta hiç
 * neden yoksa stok modülünün hazır listesi (sistem anahtarlı) oluşturulur.
 */
export async function wasteReasonOptions(tx: Tx, businessId: string): Promise<ReasonOption[]> {
  let rows = await tx.stockWasteReason.findMany({ where: { businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  if (!rows.length && !(await tx.stockWasteReason.count({ where: { businessId } }))) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { accountId: true } });
    if (b) await ensureWasteReasons(tx, b.accountId, businessId);
    rows = await tx.stockWasteReason.findMany({ where: { businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }
  if (!rows.length) return DEFAULT_WASTE_REASONS.map((r) => ({ id: null, name: r.name, needsNote: r.key === 'OTHER' }));
  return rows.map((r) => ({ id: r.id, name: r.name, needsNote: r.systemKey === 'OTHER' || r.name.toLocaleLowerCase('tr-TR') === 'diğer' }));
}

export async function reasonOptions(tx: Tx, businessId: string, kind: ReasonKind): Promise<ReasonOption[]> {
  if (kind === 'WASTE') return wasteReasonOptions(tx, businessId);
  const rows = await tx.posReason.findMany({ where: { businessId, kind, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  return rows.length ? rows.map((r) => ({ id: r.id, name: r.name, needsNote: r.needsNote })) : defaultReasonOptions(kind);
}

/** Sebep listeden seçilmeli; ayar ya da sebep ("Diğer") açıklama isteyebilir: 422 NOTE_REQUIRED. */
async function takeReason(env: OpsEnv, kind: ReasonKind, opts: { optional?: boolean; fallback?: string } = {}): Promise<{ reason: string | null; note: string | null; reasonId?: string | null }> {
  let note = env.dto.reasonNote?.trim() || null;
  const raw = env.dto.reason?.trim() || opts.fallback || '';
  if (!raw) {
    if (opts.optional) return { reason: null, note };
    const options = await reasonOptions(env.tx, env.ctx.businessId, kind);
    throw bad('POS_REASON_REQUIRED', tmsg('Sebep seçin.'), { kind, options });
  }
  const options = await reasonOptions(env.tx, env.ctx.businessId, kind);
  const hit = options.find((o) => o.name.toLocaleLowerCase('tr-TR') === raw.toLocaleLowerCase('tr-TR'));
  if (!hit && !opts.fallback) throw bad('POS_REASON_INVALID', tmsg('Sebep listede yok; listeden seçin.'), { kind, options });
  // d1c: ayarın açıklama zorunluluğunu adisyon notu karşılar (Kardo kuralı); açıklama olarak not yazılır.
  const ticketNote = env.t.ticketNote?.trim() || null;
  if (!note && ticketNote && !hit?.needsNote && env.settings[NOTE_SETTING[kind]] && TICKET_NOTE_COVERS.includes(kind)) note = `Adisyon notu: ${ticketNote}`.slice(0, 200);
  if (!note && (env.settings[NOTE_SETTING[kind]] || hit?.needsNote)) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'NOTE_REQUIRED', kind, message: hit?.needsNote ? tmsg('"{name}" seçildiğinde açıklama yazın.', { name: hit.name }) : 'Bu işlemde açıklama zorunlu.' });
  }
  return { reason: hit?.name ?? raw, note, reasonId: hit?.id ?? null };
}

// ---- Yetki, limit, onay ----

/** Bugün (şubenin saat diliminde) başlangıcı. */
export function startOfDay(tz: string, now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const offset = local - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day')) - offset);
}

/**
 * Kişinin `at` anının gününde (şube saati) yaptığı bu türden işlemler; geri alınanlar sayılmaz.
 * Kesintide yapılan işlem yapıldığı güne, güvenilmeyen cihaz saatiyle gelen ise geldiği güne yazılır:
 * cihaz saatini geri almak sınırı yenilemez.
 */
export async function dailyUse(tx: Tx, ctx: Pick<StaffCtx, 'branchId' | 'membershipId'>, types: string[], at: Date): Promise<{ amount: number; count: number; since: Date }> {
  const branch = await tx.branch.findUnique({ where: { id: ctx.branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
  const tz = branch?.timezone ?? branch?.business.timezone ?? 'Europe/Istanbul';
  const since = startOfDay(tz, at);
  const until = startOfDay(tz, new Date(since.getTime() + 36 * 60 * 60_000));
  const undone = await undoneEvents(tx, { membershipId: ctx.membershipId }, since);
  const rows = await tx.posTicketEvent.findMany({
    where: { membershipId: ctx.membershipId, type: { in: types }, createdAt: { gte: since } },
    select: { id: true, amount: true, offline: true, clientAt: true, createdAt: true, ticket: { select: { openedAt: true, clientOpenedAt: true, offline: true } } },
  });
  const mine = rows.filter((e) => {
    if (undone.has(e.id)) return false;
    const done = offlineCommandAt({ offline: e.offline, clientAt: e.clientAt?.toISOString() }, e.createdAt, e.ticket) ?? e.createdAt;
    return done >= since && done < until;
  });
  return { amount: mine.reduce((a, e) => a + (e.amount ?? 0), 0), count: mine.length, since };
}

/** Kesintide ekranda görünen tutar sunucununkiyle aynı olmalı; onaydan önce bakılır ki yönetici yanlış tutarı onaylamasın. */
function assertOfflineAmount(env: OpsEnv, amount: number) {
  const { offlineAmount } = env.dto;
  if (env.collect || offlineAmount === undefined || offlineAmount === amount) return;
  throw new ConflictException({
    statusCode: 409, code: 'POS_OFFLINE_AMOUNT_CHANGED', expectedAmount: offlineAmount, amount,
    message: tmsg('Tutar değişmiş: ekranda {expected}, şimdi {amount}.', { expected: tl(offlineAmount, env), amount: tl(amount, env) }),
  });
}

/** Satış ekranı PIN'i olan etkin üyeler (kasada onaycı adayları). Yalnız QR ile giren kişi kasada PIN'le onay veremez, telefonundan onaylar. */
export const pinHolders = (tx: Tx, accountId: string) => membersByPin(tx, accountId, WITH_PIN);

/** Kasaya yalnız QR ile giren etkin üyeler: uzaktan onay ayarı yapılmamış şubede de telefonlarından onay verirler. */
const qrOnlyMembers = (tx: Tx, accountId: string) => membersByPin(tx, accountId, QR_ONLY_PIN);

async function membersByPin(tx: Tx, accountId: string, where: Prisma.PosStaffPinWhereInput): Promise<MemberAccess[]> {
  const pins = await tx.posStaffPin.findMany({ where, select: { membershipId: true } });
  if (!pins.length) return [];
  return membersWithAccess(tx, accountId, { ids: pins.map((p) => p.membershipId) });
}

/** Şubede onaycı olabilecekler: kasada PIN'iyle ya da (yalnız QR ile giriyorsa) telefonundan. Yetkileri ayrıca denetlenir. */
export async function approverPool(tx: Tx, accountId: string): Promise<(branchId: string) => MemberAccess[]> {
  const pinned = await pinHolders(tx, accountId);
  const away = await qrOnlyMembers(tx, accountId);
  if (!away.length) return () => pinned;
  const policies = new Map((await tx.posRemotePolicy.findMany({ where: { accountId } })).map((p) => [p.branchId, p.settings as unknown as RemotePolicyDto]));
  return (branchId) => [...pinned, ...away.filter((m) => chosen(m, policies.get(branchId) ?? defaults))];
}

/** POS-4b: şubede bu yetkideki işlemi onaylayabilir mi (POS_APPROVE + işlemin yetkisi). */
export const canApprove = (m: MemberAccess, branch: { id: string; businessId: string }, permission: string) => m.access.coversBranch('POS_APPROVE', branch) && m.access.coversBranch(permission, branch);

/** Bu işlemi onaylayabilecek kişiler (PIN'i olan, POS_APPROVE ve işlemin yetkisi olan; kendisi hariç). */
export async function approversFor(tx: Tx, ctx: StaffCtx, permission: string, allows: (m: MemberAccess) => boolean = () => true) {
  const members = await pinHolders(tx, ctx.accountId);
  return members
    .filter((m) => m.membershipId !== ctx.membershipId && canApprove(m, branchOf(ctx), permission) && allows(m))
    .map((m) => ({ membershipId: m.membershipId, name: m.fullName }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** Onay anındaki görüntü: ilgili kalemler (kalem işleminde kalem ve alt satırları, taşımada seçilenler, adisyon işleminde tümü), adisyon toplamı ve sürüm. */
function approvalSnapshot(env: OpsEnv) {
  const { dto, t } = env;
  const selected = dto.lineIds?.length ? dto.lineIds : dto.lineId ? [dto.lineId] : dto.lines?.map((p) => p.lineId);
  const ids = new Set(selected?.flatMap((id) => subtree(env.live, id).map((l) => l.id)));
  const rows = selected?.length ? env.live.filter((l) => ids.has(l.id)) : env.live;
  return {
    command: dto.type,
    ticketId: t.id,
    number: t.number,
    version: t.version,
    ticketTotal: t.total,
    lines: rows.slice(0, 100).map((l) => ({ lineId: l.id, parentLineId: l.parentLineId, name: l.name, quantity: Number(l.quantity), unitPrice: l.unitPrice, total: l.total, treat: l.treat })),
    ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
    ...(dto.unitPrice !== undefined ? { unitPrice: dto.unitPrice } : {}),
  };
}

/** Ek yetki ve rol süzgeci yalnız sunucuda kalır. Talebi uygun kişilere yöneltmek için kullanılır. `ownerDecides`: seçili kimse kalmazsa talep hesap sahibine gider. */
export class ApprovalNeeded extends ForbiddenException {
  constructor(body: Record<string, unknown>, readonly allows: (m: MemberAccess) => boolean, readonly ownerDecides = false) {
    super(body);
  }
}

interface GateInput {
  /** Aynı komutta hem düşüş hem yetkisiz artış varsa tek onaycı ikisini de yapabilmeli. */
  needsIncrease?: boolean;
  /** Farklı bölümlerin adisyonları birleşiyor: ayrı yetki de aranır, onaylayanda da olmalı. */
  needsAreas?: boolean;
  action: GateAction;
  amount: number;
  percent?: number;
  summary: string;
  /** İşlemin kendi yetkisi aranmaz, yalnız işletme kuralı tartılır (uygulama ödemesinin iadesi). */
  ruleOnly?: boolean;
  /** Alınmış ödemenin silinmesi: para kasadan çıkar, iade sınırı geçerlidir (`refund-rule.paidOut`). */
  paidOut?: boolean;
  /** Tahsil edilmemiş kaydın (Ödenmez, personel puanı) iadesi: para çıkmaz, ikinci onay ve günlük toplam aranmaz. */
  notCollected?: boolean;
  /** Ödemeyle birlikte silinen bahşiş: `amount`a katılmaz, iade sınırında sayılır. */
  tip?: number;
  /** POS-4b: rolü kısıtlı indirim türü: kişinin rolü listede değilse işlem onaya düşer; onaylayanın rolü listede olmalı. */
  roleOnly?: { roleIds: string[]; name: string };
  /** Toplu işlemde kalem sayısı (günlük adet sınırı); boşsa 1. */
  count?: number;
  /** Kural ne derse desin başka bir yetkilinin PIN'i aranır (hesap sahibi hariç). Adisyonu olmayan işlemdir: uzaktan onay yoktur. */
  always?: string;
}

/**
 * İşlemi tartar. Onay gerekmezse null; gerekip onaylayan yoksa 403
 * POS_APPROVAL_REQUIRED (sebepler, açıklamalar, onaylayabilecekler); onaylayan
 * varsa onay kaydını yazar ve kimliğini döner.
 */
async function gate(env: OpsEnv, i: GateInput): Promise<string | null> {
  if (env.collect) {
    env.collect.push(i);
    return null;
  }
  const { tx, ctx } = env;
  const permission = ACTION_PERMISSION[i.action];
  const mayCross = (access: MemberAccess['access']) => !i.needsAreas || access.coversBranch('POS_MERGE_AREAS', branchOf(ctx));
  const hasPermission = !!i.ruleOnly || (ctx.access.coversBranch(permission, branchOf(ctx)) && mayCross(ctx.access));
  const isApprover = ctx.access.coversBranch('POS_APPROVE', branchOf(ctx));
  const isRuleAction = !(i.action in GATE_ONLY_LABEL);
  let limit: RoleLimitValues | null = null;
  let rule: { enabled: boolean; threshold: number } | null = null;
  const remote = await tx.posRemotePolicy.findUnique({ where: { branchId: ctx.branchId } });
  const policy = remote?.settings as unknown as RemotePolicyDto | undefined;
  let usedToday: { amount: number; count: number } | undefined;
  const isRefund = i.action === 'REFUND';
  // Büyük iadede ikinci onay: kural onaycıyı da bağlar. Hesap sahibinin üstünde kimse yok; o beklemez.
  const second = isRefund || i.paidOut ? await secondApprovals(tx, ctx.businessId) : null;
  const bindsApprover = isRefund && !i.notCollected && isApprover && !ctx.access.isOwner && !!second?.refundSecondApproval;
  // Alınmış ödemeyi silmek de parayı çıkarır: hesap sahibi dışında herkes iade sınırına uyar.
  const paysOut = !!i.paidOut && !ctx.access.isOwner && !!second?.paymentVoidApproval;
  let payoutRule: ReturnType<typeof resolveRule> = null;
  let refundedToday = 0;
  let voidedToday = 0;
  const loadRule = async (action: GateAction) => resolveRule(
    // POS-4b: şube kuralı varsa o işlem için işletme kuralını ezer.
    await tx.posApprovalRule.findMany({ where: { businessId: ctx.businessId, action, OR: [{ branchId: null }, { branchId: ctx.branchId }] } }),
    action, ctx.branchId, policy?.rules);
  if (isRuleAction && (!isApprover || bindsApprover)) {
    // Kaldırma yeni bir harcama oluşturmaz. Yetki ve kural eşiği yine denetlenir.
    // Dış programın rolü yoktur; onu işletmenin onay kuralı bağlar.
    if (!isApprover && ctx.access.roleId && env.dto.type !== 'UNTREAT' && env.dto.type !== 'REMOVE_DISCOUNT') {
      limit = await tx.posRoleLimit.findUnique({ where: { businessId_roleId: { businessId: ctx.businessId, roleId: ctx.access.roleId } } });
    }
    rule = await loadRule(i.action);
    const types = DAILY_EVENT_TYPES[i.action as ApprovalAction];
    if (types && limit) {
      usedToday = await dailyUse(tx, ctx, types, env.at ?? env.now);
    }
  }
  if (paysOut) payoutRule = await loadRule('REFUND');
  // Para parçalara bölünerek eşiğin altında çıkarılmasın: iade ve silinen ödeme birlikte sayılır.
  if ((isRefund && !i.notCollected && rule?.enabled) || payoutRule?.enabled) {
    const today = startOfDay(ctx.timezone, env.now);
    refundedToday = await refundedSince(tx, env.t.id, today);
    if (second?.paymentVoidApproval) voidedToday = await voidedSince(tx, env.t.id, today);
  }
  const d = decide({ currency: env.currency ?? ctx.currency, action: i.action, amount: i.amount, percent: i.percent, hasPermission, isApprover, limit, usedToday, rule, bindsApprover, refundedToday, voidedToday, payoutRule, tip: i.tip, count: i.count });
  const roleOk = (roleId: string) => !i.roleOnly || !i.roleOnly.roleIds.length || i.roleOnly.roleIds.includes(roleId);
  if (!roleOk(ctx.access.roleId)) {
    d.required = true;
    d.reasons = [...d.reasons, 'ROLE'];
    d.details = [...d.details, `"${i.roleOnly!.name}" indirimini rolünüz kullanamaz; bu türe yetkili biri onaylamalı.`];
  }
  if (i.always && !ctx.access.isOwner) {
    d.required = true;
    if (!d.reasons.includes('RULE')) d.reasons.push('RULE');
    d.details.push(i.always);
  }
  const request = env.approver?.request;
  // Karma fiyat değişikliğinde onay yalnız artış için istenmiş olabilir.
  if (!d.required && request?.action !== i.action) return null;
  if (request && (request.action !== i.action || request.amount !== i.amount)) throw new ConflictException({ code: 'targets_changed', message: 'İşlem değişti.' });
  const label = isRuleAction ? APPROVAL_ACTION_LABEL[i.action as ApprovalAction] : GATE_ONLY_LABEL[i.action as keyof typeof GATE_ONLY_LABEL];
  const a = env.approver;
  const allows = (m: MemberAccess) => roleOk(m.access.roleId) && mayCross(m.access) && (!i.needsIncrease || m.access.coversBranch(ACTION_PERMISSION.PRICE_INCREASE, branchOf(ctx)));
  if (!a) {
    const approvers = await approversFor(tx, ctx, permission, allows);
    // PIN'i olmayan bir yönetici şubeye uzaktan onaycı olarak seçilmiş olabilir. İadede ve iade sınırını aşan ödeme silmede hesap sahibi her zaman uzaktan onaylayabilir.
    const ownerDecides = isRefund || overRefundLimit(payoutRule, i.amount + (i.tip ?? 0), refundedToday + voidedToday);
    const others = (m: MemberAccess) => m.membershipId !== ctx.membershipId && allows(m);
    // Yalnız QR ile giren onaycı kasada PIN kullanamaz; şubede uzaktan onay ayarı yapılmamışsa da talep telefonuna gidebilir.
    const candidates = approvers.length || i.always ? [] : (ownerDecides ? ctx.terminalId : policy) ? await membersWithAccess(tx, ctx.accountId) : ctx.terminalId ? await qrOnlyMembers(tx, ctx.accountId) : [];
    const away = remoteApprovers(candidates, branchOf(ctx), i.action, policy ?? defaults, others, ownerDecides);
    const available = approvers.length > 0 || away.length > 0;
    if (away.length) {
      const adlar = away.slice(0, 3).map((m) => m.fullName).join(', ');
      d.details.push(away.length > 3
        ? tmsg('Kasada onaylayacak kimse yok. Uzaktan onay isteyin. Onaylayabilecek: {adlar} ve {adet} kişi daha.', { adlar, adet: away.length - 3 })
        : tmsg('Kasada onaylayacak kimse yok. Uzaktan onay isteyin. Onaylayabilecek: {adlar}.', { adlar }));
    }
    const nobody = ownerDecides && !ctx.terminalId
      ? isRefund
        ? tmsg("İade için onay gerekli, ancak PIN'i tanımlı bir onaycı yok. Bu iadeyi hesap sahibi yapabilir.")
        : tmsg("Ödemeyi silmek için onay gerekli, ancak PIN'i tanımlı bir onaycı yok. Bu ödemeyi hesap sahibi silebilir.")
      : `${label} için yönetici onayı gerekli, ancak bu şubede bu işleme onay verebilecek kimse yok (satış ekranı PIN'i ve onay yetkisi olan). Yöneticinize başvurun.`;
    throw new ApprovalNeeded({
      statusCode: 403,
      code: available ? 'POS_APPROVAL_REQUIRED' : 'POS_NO_APPROVER',
      message: available ? `${label} için yönetici onayı gerekli.` : nobody,
      approvalRequired: true,
      action: i.action,
      actionLabel: label,
      summary: i.summary,
      percent: i.percent,
      amount: i.amount,
      reasons: d.reasons,
      details: d.details,
      approvers,
      /** Karar süresi için: terminal onaylı yeniden gönderimde `approval.requestedAt` olarak geri yollar. */
      requestedAt: env.now.toISOString(),
    }, allows, ownerDecides);
  }
  if (a.membershipId === ctx.membershipId) throw bad('POS_APPROVER_SELF', tmsg('Kendi işleminizi onaylayamazsınız.'));
  if (!a.access.coversBranch('POS_APPROVE', branchOf(ctx)) || !a.access.coversBranch(permission, branchOf(ctx)) || !allows(a)) {
    throw new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_INVALID', message: tmsg('{fullName} bu işlemi onaylayamaz.', { fullName: a.fullName }) });
  }
  const approval = await tx.posApproval.create({
    data: {
      accountId: ctx.accountId,
      businessId: ctx.businessId,
      branchId: ctx.branchId,
      ticketId: env.t.id,
      ticketNumber: env.t.number,
      action: i.action,
      amount: i.amount,
      reasons: d.reasons,
      id: request?.id,
      method: request && request.via !== 'POS_PIN' ? 'REMOTE' : 'PIN',
      status: 'APPROVED',
      requestedByMembershipId: ctx.membershipId,
      requestedByName: ctx.staffName,
      approverMembershipId: a.membershipId,
      approverName: a.fullName,
      terminalId: ctx.terminalId,
      terminalName: ctx.terminalName,
      summary: i.summary.slice(0, 300),
      ...(request
        ? { requestedAt: request.requestedAt, decisionMs: Math.max(0, request.decidedAt.getTime() - request.requestedAt.getTime()) }
        : clampRequestedAt(env.dto.approval?.requestedAt, env.now) ?? {}),
      decidedVia: request?.via ?? 'POS_PIN',
      snapshot: approvalSnapshot(env) as Prisma.InputJsonValue,
      applyStatus: 'APPLIED',
    },
  });
  await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.approval_granted', entityType: 'PosTicket', entityId: env.t.id, meta: { action: i.action, amount: i.amount, approver: a.fullName, number: env.t.number } });
  env.event.approvalId = approval.id;
  return approval.id;
}

/** Uygulama ödemesinin iadesinde iade kuralı. `ruleOnly`: iade yetkisi aranmaz (ödeme silinir ya da adisyonda yoktur). */
export const gateAppAmount = (env: OpsEnv, amount: number, ruleOnly: boolean) =>
  gate(env, { action: 'REFUND', amount, ruleOnly, summary: `Uygulama ödemesi iadesi #${env.t.number} ${tl(amount, env)}` });

/**
 * Adisyon komutundan geçmeyen uygulama ödemesi iadesi: aynı iade kuralı, aynı onay
 * kaydı. Onay gerekip verilmediyse 403. Tutarın ayrıldığı işlemde çağrılır.
 */
export async function gateAppRefund(tx: Tx, ctx: StaffCtx, i: { ticketId: string; amount: number; approver: MemberAccess | null; requestedAt?: string }): Promise<string | null> {
  // Aynı satışın eşzamanlı iadeleri birbirinin toplamını görsün.
  await tx.$queryRaw`SELECT id FROM pos_tickets WHERE account_id = ${ctx.accountId}::uuid AND id = ${i.ticketId}::uuid FOR UPDATE`;
  const t = await tx.posTicket.findUniqueOrThrow({ where: { id: i.ticketId } });
  const dto = { type: 'REFUND', approval: { requestedAt: i.requestedAt } } as unknown as TicketCommandDto;
  const env = { tx, ctx, t, dto, now: new Date(), live: [], approver: i.approver, event: { amount: null, approvalId: null } } as unknown as OpsEnv;
  return gateAppAmount(env, i.amount, true);
}

// ---- Satır işlemleri ----

/** Kalemin `qty` adedini ayrı kaleme ayırır (alt satırlarıyla); ayrılan yeni kalemi döner. */
async function splitLine(env: OpsEnv, line: LineRow, qty: number): Promise<LineRow> {
  const total = Number(line.quantity);
  if (!isValidQuantity(qty) || qty >= total) throw bad('POS_QUANTITY_INVALID', tmsg('Adet 0 ile {total} arasında olmalı.', { total }));
  await assertWholePackage(env.tx, line.menuItemId, qty);
  const rows = subtree(env.live, line.id);
  const ratio = qty / total;
  const share = (amount: number) => lineShare(amount, total, qty);
  const idMap = new Map<string, string>();
  let created: LineRow | null = null;
  for (const r of rows) {
    const q = roundQty(Number(r.quantity) * ratio);
    const { id: _id, updatedAt: _u, ...rest } = r;
    const splitAmount = r.discountType === 'AMOUNT' && r.discountValue ? share(r.discountValue) : r.discountValue;
    const splitCost = r.treatCost !== null ? share(r.treatCost) : null;
    const row = await env.tx.posTicketLine.create({
      data: {
        ...rest,
        unitQuantity: r.unitQuantity,
        parentLineId: r.parentLineId ? (idMap.get(r.parentLineId) ?? null) : null,
        quantity: new Prisma.Decimal(q),
        total: amountOf(r.unitPrice, q),
        discountValue: splitAmount,
        promoDiscount: share(r.promoDiscount),
        discountMaxAmount: r.discountMaxAmount === null ? null : share(r.discountMaxAmount),
        treatCost: splitCost,
        sortOrder: r.sortOrder,
        // POS-5: ayrılan adet ödenmemiş adetten gelir (ödenmiş adet kalanda kalır).
        paidQuantity: new Prisma.Decimal(0),
        paidAmount: 0,
        refundedQuantity: new Prisma.Decimal(0),
        // Ayrılan kalem kalanın hemen arkasında görünsün (sıra eşitse zamana bakılır).
        createdAt: new Date(r.createdAt.getTime() + 1),
      },
    });
    idMap.set(r.id, row.id);
    if (r.id === line.id) created = row;
  }
  // Kalanı: üst kalemin adedi düşer (alt satırlar birlikte); tutar indiriminin kalan payı.
  await env.host.setLineQuantity(env.tx, line, env.live, roundQty(total - qty));
  if (line.discountType === 'AMOUNT' && line.discountValue) {
    await env.tx.posTicketLine.update({ where: { id: line.id }, data: { discountValue: line.discountValue - share(line.discountValue) } });
  }
  if (line.promoDiscount) await env.tx.posTicketLine.update({ where: { id: line.id }, data: { promoDiscount: line.promoDiscount - share(line.promoDiscount) } });
  if (line.discountMaxAmount !== null) {
    await env.tx.posTicketLine.update({ where: { id: line.id }, data: { discountMaxAmount: line.discountMaxAmount - share(line.discountMaxAmount) } });
  }
  if (line.treatCost !== null) await env.tx.posTicketLine.update({ where: { id: line.id }, data: { treatCost: line.treatCost - share(line.treatCost) } });
  return created!;
}

/** Ayrılmış kalemi (alt satırlarıyla) kalan kaleme geri katar: adet, tutar indirimi ve ikram maliyeti birleşir. */
async function rejoin(env: OpsEnv, kept: LineRow, piece: LineRow, live: LineRow[]) {
  await env.host.setLineQuantity(env.tx, kept, live, roundQty(Number(kept.quantity) + Number(piece.quantity)));
  const data: Prisma.PosTicketLineUncheckedUpdateInput = {};
  if (kept.discountType === 'AMOUNT' && piece.discountType === 'AMOUNT') data.discountValue = (kept.discountValue ?? 0) + (piece.discountValue ?? 0);
  if (piece.promoDiscount) data.promoDiscount = kept.promoDiscount + piece.promoDiscount;
  if (kept.discountMaxAmount !== null && piece.discountMaxAmount !== null) data.discountMaxAmount = kept.discountMaxAmount + piece.discountMaxAmount;
  if (kept.treatCost !== null || piece.treatCost !== null) data.treatCost = (kept.treatCost ?? 0) + (piece.treatCost ?? 0);
  if (Object.keys(data).length) await env.tx.posTicketLine.update({ where: { id: kept.id }, data });
  // Alt satırlar üst satırla birlikte silinir (ON DELETE CASCADE).
  await env.tx.posTicketLine.delete({ where: { id: piece.id } });
}

const NO_LINE_DISCOUNT = { discountType: null, discountValue: null, discountMaxAmount: null, discountName: null, discountReason: null, discountId: null, discountByName: null, packageGrantId: null, packageUsedAt: null };

async function treat(env: OpsEnv) {
  const { tx, ctx, dto } = env;
  let line = topLine(env, dto.lineId);
  if (line.treat) throw bad('POS_ALREADY_TREAT', tmsg('Bu kalem zaten ikram.'));
  const r = await takeReason(env, 'TREAT');
  const qty = dto.quantity !== undefined && dto.quantity < Number(line.quantity) ? dto.quantity : Number(line.quantity);
  paidGuard(line, qty);
  const amount = Math.round((grossOf(subtree(env.live, line.id)) * qty) / Number(line.quantity));
  assertOfflineAmount(env, amount);
  await gate(env, { action: 'TREAT', amount, summary: `İkram: ${qty} × ${line.name} (${tl(amount, env)}) · ${r.reason}` });
  if (qty < Number(line.quantity)) {
    await assertPackagesUnused(tx, new Map([[line.id, qty]]));
    line = await splitLine(env, line, qty);
    env.live.push(...(await tx.posTicketLine.findMany({ where: { ticketId: env.t.id, removedAt: null, id: { notIn: env.live.map((l) => l.id) } } })));
  }
  // POS-4b: ikram edilen adedin reçete maliyeti (opsiyon ve menü bileşenleri dahil; reçete yoksa boş).
  const cost = await treatCostOf(tx, ctx.businessId, subtree(env.live, line.id));
  const dropped = discountDropOf(env, line);
  await tx.posTicketLine.update({ where: { id: line.id }, data: { treat: true, treatReason: r.reason, treatNote: r.note, treatedByName: ctx.staffName, treatCost: cost, ...NO_LINE_DISCOUNT } });
  env.event.amount = amount;
  return { lineId: line.id, name: line.name, quantity: qty, amount, cost, reason: r.reason, ...dropped, ...(r.note ? { note: r.note } : {}) };
}

async function untreat(env: OpsEnv) {
  const line = topLine(env, env.dto.lineId);
  if (!line.treat) throw bad('POS_NOT_TREAT', tmsg('Bu kalem ikram değil.'));
  // Kaldırma da ikram yetkisine ve tutar eşiğine bağlıdır.
  env.event.amount = grossOf(subtree(env.live, line.id));
  await gate(env, { action: 'TREAT', amount: env.event.amount, summary: `İkram kaldırıldı: ${line.name}` });
  await env.tx.posTicketLine.update({ where: { id: line.id }, data: { treat: false, treatReason: null, treatNote: null, treatedByName: null, treatCost: null } });
  return { lineId: line.id, name: line.name, from: { reason: line.treatReason, by: line.treatedByName, cost: line.treatCost } };
}

async function voidLine(env: OpsEnv, waste: boolean) {
  const { tx, ctx, dto, now } = env;
  let line = topLine(env, dto.lineId);
  const discountTotals = discountTotalsOf(env.live);
  // Paneldeki gerekçeli kaldırma, aynı kişinin terminalde açtığı taslakta da iptaldir.
  const draft = !!ctx.terminalId && isDraft(line, env.t, ctx.membershipId);
  const qty = dto.quantity !== undefined && dto.quantity < Number(line.quantity) ? dto.quantity : Number(line.quantity);
  if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', tmsg('Adet geçersiz.'));
  paidGuard(line, qty);
  // Taslak kalemi iptal etmek sebepsiz ve onaysızdır (gönderilmeden çıkarıldı); zayi her zaman kayıtlıdır.
  const kind: ReasonKind = waste ? 'WASTE' : 'VOID';
  await assertPackagesUnused(tx, new Map([[line.id, qty]]));
  const r = !waste && draft ? await takeReason(env, kind, { optional: true }) : await takeReason(env, kind);
  const amount = Math.round((grossOf(subtree(env.live, line.id)) * qty) / Number(line.quantity));
  assertOfflineAmount(env, amount);
  if (waste || !draft) await gate(env, { action: waste ? 'WASTE' : 'LINE_VOID', amount, summary: `${waste ? 'Zayi' : 'İptal'}: ${qty} × ${line.name} (${tl(amount, env)}) · ${r.reason ?? ''}` });
  let split: { keptLineId: string; keptQty: number; kept?: LineFingerprint } | null = null;
  if (qty < Number(line.quantity)) {
    const keptLineId = line.id;
    line = await splitLine(env, line, qty);
    const kept = await tx.posTicketLine.findUniqueOrThrow({ where: { id: keptLineId } });
    split = { keptLineId, keptQty: Number(kept.quantity), kept: fingerprintOf(kept) };
    env.live.push(...(await tx.posTicketLine.findMany({ where: { ticketId: env.t.id, removedAt: null, id: { notIn: env.live.map((l) => l.id) } } })));
  }
  const rows = subtree(env.live, line.id);
  const removeKind = waste ? 'WASTE' : draft ? 'DRAFT' : 'VOID';
  await tx.posTicketLine.updateMany({
    where: { id: { in: rows.map((x) => x.id) } },
    data: { removedAt: now, removedByName: ctx.staffName, removedByMembershipId: ctx.membershipId, removeKind, removeReason: r.reason, removeNote: r.note },
  });
  // İptal edilen ürün hazırlanmadıysa "kalan adet" sayacına geri döner; zayi tüketilmiştir.
  if (!waste && line.menuItemId) await env.host.consume(tx, ctx, line.menuItemId, line.name, -qty, env.effects);
  env.event.amount = removeKind === 'DRAFT' ? null : amount;
  // POS-4b: geri alma için çıkarılan satırlar ve (kısmi adette) kalan kalem.
  return { lineId: line.id, name: line.name, quantity: qty, amount, kind: removeKind, ...(r.reason ? { reason: r.reason } : {}), ...(r.reasonId ? { reasonId: r.reasonId } : {}), ...(r.note ? { note: r.note } : {}), rowIds: rows.map((x) => x.id), ...discountTotals, ...(split ? { split } : {}) };
}

async function opsPolicy(tx: Tx, businessId: string) {
  const p = await tx.posOpsPolicy.findUnique({ where: { businessId } });
  return {
    serviceChargeType: p?.serviceChargeType ?? 'NONE',
    serviceChargeValue: p?.serviceChargeValue ?? 0,
    serviceChargeAuto: p?.serviceChargeAuto ?? false,
    serviceChargeOrderTypes: p?.serviceChargeOrderTypes ?? ['DINE_IN'],
    allowedDiscountRates: p?.allowedDiscountRates ?? [],
    onlyDefinedDiscounts: p?.onlyDefinedDiscounts ?? false,
  };
}
export { opsPolicy };

const MAX_TICKET_DISCOUNTS = 5;
const asJson = (v: ExtraDiscount[]) => v as unknown as Prisma.JsonArray;

/** Adisyonun elle indirimleri, uygulanma sırasıyla. İlki sütunlarda durur ve kimliği `FIRST`tür; ek indirim varsa ilki de vardır. */
export function ticketDiscounts(t: Pick<PosTicket, 'discountType' | 'discountValue' | 'discountMaxAmount' | 'discountName' | 'discountReason' | 'discountId' | 'discountByName' | 'extraDiscounts'>): ExtraDiscount[] {
  if (!t.discountType) return [];
  return [{ id: 'FIRST', type: t.discountType as ExtraDiscount['type'], value: t.discountValue ?? 0, maxAmount: t.discountMaxAmount, name: t.discountName, reason: t.discountReason, discountId: t.discountId, byName: t.discountByName }, ...extraDiscountsOf(t.extraDiscounts)];
}

const priceable = (live: LineRow[]) => live.map((l) => ({ ...l, quantity: Number(l.quantity), promoAmount: l.parentLineId ? 0 : l.promoDiscount }));

const ticketPricing = (env: OpsEnv, over: PriceTicket = {}) =>
  priceTicket(priceable(env.live), { ...env.t, ...over, promoAmount: env.t.promoDiscount });

const notForItem = (name: string) => bad('POS_DISCOUNT_NOT_FOR_ITEM', tmsg('"{name}" indirimi bu ürünlerde geçerli değil.', { name }));

/** Kalemlerin, kategorisine göre bu indirimden aldığı oran. */
async function lineRates(env: OpsEnv, d: Pick<PosDiscount, 'value' | 'categoryRates'>, lines: LineRow[]): Promise<Map<string, number>> {
  const { tx, ctx } = env;
  const ids = [...new Set(lines.flatMap((l) => (l.menuItemId ? [l.menuItemId] : [])))];
  const [items, cats] = await Promise.all([
    tx.posMenuItem.findMany({ where: { businessId: ctx.businessId, id: { in: ids } }, select: { id: true, menuCategoryId: true } }),
    tx.posMenuCategory.findMany({ where: { businessId: ctx.businessId } }),
  ]);
  const categoryOf = new Map(items.map((i) => [i.id, i.menuCategoryId]));
  const rates = categoryRatesOf(d.categoryRates);
  return new Map(lines.map((l) => [l.id, rateFor(rates, cats, (l.menuItemId && categoryOf.get(l.menuItemId)) || null, d.value)]));
}

/**
 * Kategoriye göre oranı olan indirim bütün adisyona seçilince uygun kalemlere dağılır.
 * Ödenmiş, ikram ve zaten indirimli kalem atlanır. Böyle bir indirim değilse null.
 */
async function spreadLines(env: OpsEnv): Promise<string[] | null> {
  const { dto, ctx } = env;
  if (dto.type !== 'DISCOUNT' || !dto.discountId || dto.lineId) return null;
  const d = await env.tx.posDiscount.findFirst({ where: { id: dto.discountId, businessId: ctx.businessId, archivedAt: null } });
  if (!d || d.scope === 'LINE' || !categoryRatesOf(d.categoryRates).length) return null;
  if (dto.addDiscount) throw bad('POS_COMMAND_INVALID', tmsg('Kalemde tek indirim olur; ikinci indirim yalnız adisyona eklenir.'));
  const open = env.top.filter((l) => !l.treat && !l.discountType && !Number(l.paidQuantity));
  const rates = await lineRates(env, d, open);
  const ids = open.filter((l) => rates.get(l.id)! > 0 && grossOf(subtree(env.live, l.id)) > 0).map((l) => l.id);
  if (!ids.length) throw notForItem(d.name);
  return ids;
}

/**
 * Kategoriye göre oranı ve en çok tutarı olan indirimde sınır bütün adisyonundur: aynı indirimin
 * önceki kalemlerinden kalan tutar, yeni kalemlere hesaplanan indirimleri oranında dağıtılır.
 * Pay kalemde saklanır; sınır o an dolmasa da hepsi dağıtılır ki adet artınca toplam sınırı aşmasın.
 * Sınırsız ya da başka türde indirimse null.
 */
async function capShares(env: OpsEnv, ids: string[]): Promise<Map<string, number> | null> {
  const { tx, ctx, dto } = env;
  if (dto.type !== 'DISCOUNT' || !dto.discountId || !ids.length) return null;
  const d = await tx.posDiscount.findFirst({ where: { id: dto.discountId, businessId: ctx.businessId, archivedAt: null } });
  if (!d || d.type !== 'PERCENT' || d.maxAmount === null || !categoryRatesOf(d.categoryRates).length) return null;
  const picked = env.top.filter((l) => ids.includes(l.id) && !l.treat);
  const { tops } = ticketPricing(env);
  const others = env.top.filter((l) => l.discountId === d.id && !l.treat && !ids.includes(l.id));
  const amountOf = (l: LineRow) => tops.get(l.id)?.lineDiscount ?? 0;
  const left = d.maxAmount - others.reduce((a, l) => a + amountOf(l), 0);
  const rates = await lineRates(env, d, picked);
  const amounts = picked.map((l) => discountAmount(grossOf(subtree(env.live, l.id)), 'PERCENT', rates.get(l.id)));
  if (!amounts.some(Boolean)) return null;
  if (left <= 0) throw bad('POS_DISCOUNT_CAP_REACHED', tmsg('"{name}" indirimi bu adisyonda en çok tutarına ulaştı.', { name: d.name }));
  // Kullanılmayan pay yeni kalemlere geçer: önceki kalemlerin indirimi değişmez, sınırı bugünkü tutarına iner.
  for (const l of others) if (l.discountMaxAmount !== amountOf(l)) await tx.posTicketLine.update({ where: { id: l.id }, data: { discountMaxAmount: amountOf(l) } });
  const shares = allocate(left, amounts);
  return new Map(picked.map((l, i) => [l.id, shares[i]]));
}

/**
 * Kalem çıkmadan önce sınırlı indirimlerin adisyondaki toplamı. Çıkarma ve taşıma olayında durur:
 * geri alınca adisyonda zaten verilmiş indirim azalmasın (birleşen masalar, sonradan düşürülen sınır).
 */
export function discountTotalsOf(live: LineRow[]): { discountTotals?: Record<string, number> } {
  const capped = live.filter((l) => !l.parentLineId && !l.treat && l.discountId && l.discountMaxAmount !== null);
  if (!capped.length) return {};
  const { tops } = priceTicket(priceable(live));
  const totals: Record<string, number> = {};
  for (const l of capped) totals[l.discountId!] = (totals[l.discountId!] ?? 0) + (tops.get(l.id)?.lineDiscount ?? 0);
  return { discountTotals: totals };
}

/**
 * Kalemde duran sınırlı indirim bilerek kaldırılıyor, ikramla düşüyor ya da değişiyor: azalan tutar olaya
 * yazılır ve daha önceki olaylardaki toplamdan düşülür. Aynı indirim başka kaleme verilince iki kez sayılmaz.
 */
function discountDropOf(env: OpsEnv, line: LineRow, now: { discountId: string | null; amount: number } | null = null): { discountDrop?: Record<string, number> } {
  if (!line.discountId || line.discountMaxAmount === null) return {};
  const drop = (priceTicket(priceable(env.live)).tops.get(line.id)?.lineDiscount ?? 0) - (now?.discountId === line.discountId ? now.amount : 0);
  return drop > 0 ? { discountDrop: { [line.discountId]: drop } } : {};
}

/**
 * Silinen ya da taşınan kalem geri gelince adisyon sınırı yeniden tutturulur: o arada aynı indirim
 * başka kaleme verildiyse dönen kalem yalnız kalan tutarı alır, kalan yoksa indirimsiz döner.
 * Sınır, tanımdaki tutar ile adisyonun çıkarmadan önce taşıdığı toplamın büyüğüdür. Birkaç işlem
 * farklı sırayla geri alınabildiği için adisyonun bütün çıkarma ve taşıma olaylarına bakılır;
 * olaydan sonra bilerek kaldırılan indirim (`discountDrop`) o olayın toplamından düşer.
 * Dönen kalemin payı hiçbir zaman eskisini aşmaz.
 */
async function fitCaps(tx: Tx, ticketId: string, returned: string[]) {
  const live = await tx.posTicketLine.findMany({ where: { ticketId, removedAt: null }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  const capped = live.filter((l) => !l.parentLineId && !l.treat && l.discountId && l.discountMaxAmount !== null);
  const back = capped.filter((l) => returned.includes(l.id));
  if (!back.length) return;
  const { tops } = priceTicket(priceable(live));
  const amountOf = (l: LineRow) => tops.get(l.id)?.lineDiscount ?? 0;
  const defs = await tx.posDiscount.findMany({ where: { id: { in: [...new Set(back.map((l) => l.discountId!))] } } });
  const events = await tx.posTicketEvent.findMany({ where: { ticketId, type: { in: [...REMOVE_EVENTS, 'MOVE_LINES', 'DISCOUNT', 'REMOVE_DISCOUNT', 'TREAT'] } }, select: { payload: true, versionAfter: true } });
  const noted = (e: (typeof events)[number], key: 'discountTotals' | 'discountDrop', id: string) => (e.payload as Partial<Record<typeof key, Record<string, number>>> | null)?.[key]?.[id] ?? 0;
  for (const d of defs) {
    if (d.type !== 'PERCENT' || d.maxAmount === null || !categoryRatesOf(d.categoryRates).length) continue;
    const drops = events.map((e) => ({ at: e.versionAfter, amount: noted(e, 'discountDrop', d.id) })).filter((x) => x.amount);
    const kept = events.map((e) => noted(e, 'discountTotals', d.id) - drops.reduce((a, x) => a + (x.at > e.versionAfter ? x.amount : 0), 0));
    const limit = Math.max(d.maxAmount, ...kept);
    const all = capped.filter((l) => l.discountId === d.id);
    if (all.reduce((a, l) => a + l.discountMaxAmount!, 0) <= limit) continue;
    const mine = back.filter((l) => l.discountId === d.id);
    const others = all.filter((l) => !mine.includes(l));
    const left = Math.max(0, limit - others.reduce((a, l) => a + amountOf(l), 0));
    for (const l of others) if (l.discountMaxAmount !== amountOf(l)) await tx.posTicketLine.update({ where: { id: l.id }, data: { discountMaxAmount: amountOf(l) } });
    const amounts = mine.map(amountOf);
    const shares = left && amounts.some(Boolean) ? allocate(left, amounts) : amounts.map(() => 0);
    for (const [i, l] of mine.entries()) {
      const share = Math.min(shares[i], l.discountMaxAmount!);
      await tx.posTicketLine.update({ where: { id: l.id }, data: share ? { discountMaxAmount: share } : NO_LINE_DISCOUNT });
    }
  }
}

async function discount(env: OpsEnv) {
  const { tx, ctx, dto } = env;
  const policy = await opsPolicy(tx, ctx.businessId);
  let type: string;
  let value: number;
  let name: string | null = null;
  let discountId: string | null = null;
  let maxAmount: number | null = null;
  let roleOnly: { roleIds: string[]; name: string } | undefined;
  let staff: DiscountStaff | undefined;
  const forLine = !!dto.lineId;
  if (dto.discountId) {
    const d = await tx.posDiscount.findFirst({ where: { id: dto.discountId, businessId: ctx.businessId, archivedAt: null } });
    if (!d) throw bad('POS_DISCOUNT_NOT_FOUND', tmsg('İndirim türü bulunamadı.'));
    // POS-4b: pasif tür kullanılamaz; rol kısıtlı türü yalnız listedeki roller kullanır.
    if (!d.active) throw bad('POS_DISCOUNT_INACTIVE', tmsg('"{name}" indirimi pasif.', { name: d.name }));
    if ((d.scope === 'LINE' && !forLine) || (d.scope === 'TICKET' && forLine && !env.spread)) throw bad('POS_DISCOUNT_SCOPE', d.scope === 'LINE' ? tmsg('Bu indirim yalnız kaleme uygulanır.') : tmsg('Bu indirim yalnız adisyona uygulanır.'));
    if (d.noteRequired && !dto.reasonNote?.trim()) throw new UnprocessableEntityException({ statusCode: 422, code: 'NOTE_REQUIRED', kind: 'DISCOUNT', message: tmsg('"{name}" seçildiğinde açıklama yazın.', { name: d.name }) });
    if (d.staffRequired && !dto.discountStaffId) throw new UnprocessableEntityException({ statusCode: 422, code: 'DISCOUNT_STAFF_REQUIRED', message: tmsg('"{name}" indiriminin hangi çalışan için yapıldığını seçin.', { name: d.name }) });
    if (d.referenceRequired && !dto.discountReference) throw new UnprocessableEntityException({ statusCode: 422, code: 'DISCOUNT_REFERENCE_REQUIRED', message: tmsg('"{name}" indirimi için referans numarasını yazın.', { name: d.name }) });
    if (d.branchIds.length && !d.branchIds.includes(ctx.branchId)) throw bad('POS_DISCOUNT_NOT_IN_BRANCH', tmsg('"{name}" indirimi bu şubede geçerli değil.', { name: d.name }));
    type = d.type;
    value = d.value;
    if (forLine && categoryRatesOf(d.categoryRates).length) {
      const target = topLine(env, dto.lineId);
      value = (await lineRates(env, d, [target])).get(target.id)!;
      if (!value) throw notForItem(d.name);
    }
    name = d.name;
    discountId = d.id;
    maxAmount = env.caps?.get(dto.lineId ?? '') ?? d.maxAmount;
    if (d.roleIds.length) roleOnly = { roleIds: d.roleIds, name: d.name };
    if (dto.discountStaffId) {
      [staff] = await branchStaff(tx, ctx, dto.discountStaffId);
      if (!staff) throw bad('DISCOUNT_STAFF_INVALID', tmsg('Seçilen kişi bu şubede çalışmıyor.'));
    }
  } else {
    if (dto.discountStaffId || dto.discountReference) throw bad('POS_COMMAND_INVALID', tmsg('Personel ve referans yalnız tanımlı indirimde yazılır.'));
    if (!dto.discountType || !dto.discountValue) throw bad('POS_COMMAND_INVALID', tmsg('İndirim türünü ve değerini girin.'));
    if (policy.onlyDefinedDiscounts) throw bad('POS_DISCOUNT_DEFINED_ONLY', tmsg('Yalnız tanımlı indirimler uygulanabilir.'));
    type = dto.discountType;
    value = dto.discountValue;
    if (type === 'PERCENT') {
      if (value > 10_000) throw bad('POS_DISCOUNT_INVALID', tmsg('Yüzde 100\'den büyük olamaz.'));
      if (policy.allowedDiscountRates.length && (value % 100 !== 0 || !policy.allowedDiscountRates.includes(value / 100))) {
        throw bad('POS_DISCOUNT_RATE_NOT_ALLOWED', tmsg('İzin verilen oranlar: {rates}.', { rates: policy.allowedDiscountRates.map((x) => `%${x}`).join(', ') }), { allowed: policy.allowedDiscountRates });
      }
    }
  }
  // POS-5: sadakat ödemesi alınmış adisyonda elle indirim yapılmaz (Kardo: sadakat ve elle indirim birlikte olmaz).
  if (livePayments(env.t).some((p) => p.kind === 'LOYALTY')) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_WITH_DISCOUNT', message: 'Sadakat puanıyla ödeme alınmış adisyonda elle indirim yapılamaz; önce sadakat ödemesini silin.' });
  }
  const r = await takeReason(env, 'DISCOUNT', name ? { fallback: name } : {});
  const add = !!dto.addDiscount;
  if (add && forLine) throw bad('POS_COMMAND_INVALID', tmsg('Kalemde tek indirim olur; ikinci indirim yalnız adisyona eklenir.'));
  const current = add ? ticketDiscounts(env.t) : [];
  if (current.length >= MAX_TICKET_DISCOUNTS) throw bad('POS_DISCOUNT_LIMIT', tmsg('Bir adisyona en çok {n} indirim eklenir.', { n: MAX_TICKET_DISCOUNTS }));
  if (discountId && current.some((d) => d.discountId === discountId)) throw bad('POS_DISCOUNT_DUPLICATE', tmsg('"{name}" indirimi bu adisyonda zaten var.', { name: name! }));
  // İzinli oranlar elle girilen yüzdelerin birleşik etkisini de sınırlar: 5 × %10, %41 etmez.
  const maxRate = Math.max(0, ...policy.allowedDiscountRates);
  if (maxRate && type === 'PERCENT' && !discountId) {
    const kept = current.filter((d) => d.type === 'PERCENT' && !d.discountId).reduce((left, d) => left * (1 - d.value / 10_000), 1 - value / 10_000);
    if (current.length && (1 - kept) * 100 > maxRate + 1e-9) {
      throw bad('POS_DISCOUNT_RATE_NOT_ALLOWED', tmsg('İndirimlerin toplamı izin verilen en yüksek oranı (%{max}) aşıyor.', { max: maxRate }), { allowed: policy.allowedDiscountRates, max: maxRate });
    }
  }
  let base: number;
  /** Eklemede önceki indirimlerin tutarı: sınır ve onay toplam indirimle tartılır. */
  let before = 0;
  let line: LineRow | null = null;
  if (forLine) {
    line = topLine(env, dto.lineId);
    if (line.packageGrantId) throw packageLineError(line.name);
    if (line.treat) throw bad('POS_LINE_TREAT', tmsg('İkram kaleme indirim yapılamaz.'));
    paidGuard(line, Number(line.quantity));
    base = grossOf(subtree(env.live, line.id));
  } else {
    // Taban: kalem indirimleri ve otomatik promosyonlardan sonra (fiyatlamadaki sırayla aynı).
    const p = priceTicket(env.live.map((l) => ({ ...l, quantity: Number(l.quantity), promoAmount: l.parentLineId ? 0 : l.promoDiscount })), { promoAmount: env.t.promoDiscount });
    base = p.total;
    if (add) before = ticketPricing(env).ticketDiscount;
  }
  if (type === 'AMOUNT' && value > base - before) throw bad('POS_DISCOUNT_INVALID', tmsg('İndirim tutarı toplamı aşamaz.'));
  // Yüzde ve üst sınır birlikte saklanır. Sepet büyüyünce sınır, küçülünce oran korunur.
  const { amount, capped } = cappedDiscount(base - before, type, value, maxAmount);
  if (amount <= 0) throw bad('POS_DISCOUNT_INVALID', tmsg('İndirim tutarı sıfır.'));
  assertOfflineAmount(env, amount);
  const percent = percentOf(before + amount, base);
  const label = type === 'PERCENT' ? `%${(value / 100).toLocaleString('tr-TR')}` : tl(value, env);
  await gate(env, { action: 'DISCOUNT', amount: before + amount, percent, roleOnly, summary: `${forLine ? `Kalem indirimi: ${line!.name}` : before ? 'Ek adisyon indirimi' : 'Adisyon indirimi'} ${label} (${tl(amount, env)}${before ? `, toplam ${tl(before + amount, env)}` : ''}) · ${r.reason ?? ''}` });
  const fields = { discountType: type, discountValue: value, discountMaxAmount: type === 'PERCENT' ? maxAmount : null, discountName: name, discountReason: r.reason, discountId, discountByName: ctx.staffName };
  const from = line ? { type: line.discountType, value: line.discountValue, name: line.discountName } : { type: env.t.discountType, value: env.t.discountValue, name: env.t.discountName };
  if (line) await tx.posTicketLine.update({ where: { id: line.id }, data: fields });
  else if (current.length) {
    const extra: ExtraDiscount = { id: randomUUID(), type: type as ExtraDiscount['type'], value, maxAmount: fields.discountMaxAmount, name, reason: r.reason, discountId, byName: ctx.staffName };
    env.ticketData.extraDiscounts = asJson([...extraDiscountsOf(env.t.extraDiscounts), extra]);
  } else Object.assign(env.ticketData, fields, { extraDiscounts: [] });
  env.event.amount = amount;
  return { ...(line ? { lineId: line.id, name: line.name, ...discountDropOf(env, line, { discountId, amount }) } : { scope: 'TICKET' }), type, value, amount, percent, ...(current.length ? { added: true, discountTotal: before + amount } : {}), ...(capped ? { capped: true, maxAmount } : {}), ...(discountId ? { discountId } : {}), ...(name ? { discountName: name } : {}), reason: r.reason, ...(r.note ? { note: r.note } : {}), ...(staff ? { staff } : {}), ...(dto.discountReference ? { reference: dto.discountReference } : {}), ...(from.type && !current.length ? { from } : {}) };
}

/** USE_PACKAGE: kalemi müşterinin önceden ödediği paketten düşer. Ek seçimlerin farkı müşteriden alınır. */
async function usePackage(env: OpsEnv) {
  const { tx, ctx, dto, t } = env;
  if (dto.offline) throw bad('PACKAGE_OFFLINE', tmsg('Paket hakkı internet ister: kalan hak doğrulanmadan ürün paketten düşülemez.'));
  if (!dto.packageGrantId) throw bad('POS_COMMAND_INVALID', tmsg('Kullanılacak paketi seçin.'));
  let line = topLine(env, dto.lineId);
  if (line.packageGrantId) throw packageLineError(line.name);
  if (line.treat) throw bad('POS_LINE_TREAT', tmsg('İkram kaleme indirim yapılamaz.'));
  if (line.discountType) throw bad('PACKAGE_LINE_DISCOUNTED', tmsg('Kalemde indirim var; paketten düşmek için önce indirimi kaldırın.'));
  const total = Number(line.quantity);
  const qty = dto.quantity ?? total;
  if (!Number.isInteger(qty) || qty < 1 || qty > total) throw bad('POS_QUANTITY_INVALID', tmsg('Adet geçersiz.'));
  paidGuard(line, qty);
  if (line.total <= 0) throw bad('POS_DISCOUNT_INVALID', tmsg('İndirim tutarı sıfır.'));
  const grant = await claimGrant(tx, t, dto.packageGrantId, line, qty);
  if (qty < total) {
    line = await splitLine(env, line, qty);
    env.live.push(...(await tx.posTicketLine.findMany({ where: { ticketId: t.id, removedAt: null, id: { notIn: env.live.map((l) => l.id) } } })));
  }
  await tx.posTicketLine.update({
    where: { id: line.id },
    data: { ...NO_LINE_DISCOUNT, discountType: 'AMOUNT', discountValue: line.total, discountName: grant.name, discountByName: ctx.staffName, packageGrantId: grant.id, packageUsedAt: env.now },
  });
  env.event.amount = line.total;
  return { lineId: line.id, name: line.name, quantity: qty, amount: line.total, packageGrantId: grant.id, packageName: grant.name, left: leftOf(grant) - qty };
}

async function removeDiscount(env: OpsEnv) {
  const { tx, dto } = env;
  const pricing = ticketPricing(env);
  const clear = { discountType: null, discountValue: null, discountMaxAmount: null, discountName: null, discountReason: null, discountId: null, discountByName: null };
  if (dto.lineId) {
    const line = topLine(env, dto.lineId);
    if (!line.discountType) throw bad('POS_NO_DISCOUNT', tmsg('Bu kalemde indirim yok.'));
    paidGuard(line, Number(line.quantity));
    env.event.amount = pricing.tops.get(line.id)?.lineDiscount ?? 0;
    // Paket hakkını geri bırakmak indirim yetkisi istemez: müşteri ürünü parayla alır.
    if (!line.packageGrantId) await gate(env, { action: 'DISCOUNT', amount: env.event.amount, summary: `Kalem indirimi kaldırıldı: ${line.name}` });
    await tx.posTicketLine.update({ where: { id: line.id }, data: NO_LINE_DISCOUNT });
    return { lineId: line.id, name: line.name, ...discountDropOf(env, line), from: { type: line.discountType, value: line.discountValue, name: line.discountName, reason: line.discountReason, by: line.discountByName } };
  }
  if (!env.t.discountType) throw bad('POS_NO_DISCOUNT', tmsg('Adisyonda indirim yok.'));
  const all = ticketDiscounts(env.t);
  const gone = dto.discountKey ? all.find((d) => d.id === dto.discountKey) : undefined;
  if (dto.discountKey && !gone) throw bad('POS_NO_DISCOUNT', tmsg('Adisyonda indirim yok.'));
  if (gone && all.length > 1) {
    const [first, ...rest] = all.filter((d) => d !== gone);
    const next = { discountType: first.type, discountValue: first.value, discountMaxAmount: first.maxAmount, discountName: first.name, discountReason: first.reason, discountId: first.discountId, discountByName: first.byName, extraDiscounts: asJson(rest) };
    // Yüzdeler kalan tutara uygulandığından etki, toplamların farkıdır.
    env.event.amount = pricing.ticketDiscount - ticketPricing(env, next).ticketDiscount;
    await gate(env, { action: 'DISCOUNT', amount: env.event.amount, summary: `Adisyon indirimi kaldırıldı${gone.name ? `: ${gone.name}` : ''}` });
    Object.assign(env.ticketData, next);
    return { scope: 'TICKET', from: { type: gone.type, value: gone.value, name: gone.name, reason: gone.reason, by: gone.byName }, left: all.length - 1 };
  }
  env.event.amount = pricing.ticketDiscount;
  await gate(env, { action: 'DISCOUNT', amount: env.event.amount, summary: 'Adisyon indirimi kaldırıldı' });
  Object.assign(env.ticketData, clear, { extraDiscounts: [] });
  return { scope: 'TICKET', ...(all.length > 1 ? { removed: all.length } : {}), from: { type: env.t.discountType, value: env.t.discountValue, name: env.t.discountName, reason: env.t.discountReason, by: env.t.discountByName } };
}

async function serviceCharge(env: OpsEnv) {
  const { tx, ctx, dto, t } = env;
  if (dto.serviceCharge === 'APPLY') {
    const p = await opsPolicy(tx, ctx.businessId);
    if (p.serviceChargeType === 'NONE' || !p.serviceChargeValue) throw bad('POS_SERVICE_CHARGE_OFF', tmsg('İşletmede servis ücreti tanımlı değil.'));
    // POS-4b: kişi başı ücrette kişi sayısı sorulur (Kardo `each_customer`); gelen sayı adisyona yazılır.
    let guestCount: number | null = null;
    if (p.serviceChargeType === 'PER_GUEST') {
      const guests = dto.guests && readGuests(dto.guests, dto.guestCount);
      guestCount = guests?.count ?? dto.guestCount ?? t.guestCount;
      if (!guestCount) throw bad('POS_GUEST_COUNT_REQUIRED', tmsg('Kişi başı servis ücreti için kişi sayısını girin.'));
      if (guests) Object.assign(env.ticketData, { guestCount, guestMix: { ...guests.mix } });
      else if (dto.guestCount) Object.assign(env.ticketData, { guestCount: dto.guestCount, ...(dto.guestCount !== t.guestCount ? { guestMix: Prisma.DbNull } : {}) });
    }
    Object.assign(env.ticketData, { serviceChargeType: p.serviceChargeType, serviceChargeValue: p.serviceChargeValue, serviceChargeRemoved: false });
    return { action: 'APPLY', type: p.serviceChargeType, value: p.serviceChargeValue, ...(guestCount ? { guestCount } : {}) };
  }
  if (dto.serviceCharge !== 'REMOVE') throw bad('POS_COMMAND_INVALID', tmsg('Uygula ya da kaldır seçin.'));
  if (!t.serviceChargeType) throw bad('POS_NO_SERVICE_CHARGE', tmsg('Adisyonda servis ücreti yok.'));
  const amount = t.serviceChargeTotal;
  const r = await takeReason(env, 'DISCOUNT');
  await gate(env, { action: 'DISCOUNT', amount, summary: `Servis ücreti kaldırıldı (${tl(amount, env)}) · ${r.reason}` });
  Object.assign(env.ticketData, { serviceChargeType: null, serviceChargeValue: null, serviceChargeRemoved: true });
  env.event.amount = amount;
  return { action: 'REMOVE', amount, from: { type: t.serviceChargeType, value: t.serviceChargeValue }, reason: r.reason, ...(r.note ? { note: r.note } : {}) };
}

/**
 * Kalem(ler)in birim fiyatını değiştirir. POS-4b: `lineIds[]` ile birden çok
 * kalem (tek `lineId` geriye uyumlu); menü, aynı fiyatlı ve ikram kalemler
 * atlanır (kısmi başarı). Düşüş onay kapısından toplam düşüş tutarı ve en
 * yüksek yüzdeyle bir kez geçer; artış ayrı yetki (POS_PRICE_INCREASE) ister.
 */
async function priceOverride(env: OpsEnv) {
  const { tx, ctx, dto } = env;
  const ids = dto.lineIds?.length ? [...new Set(dto.lineIds)] : dto.lineId ? [dto.lineId] : [];
  if (!ids.length) throw bad('POS_COMMAND_INVALID', tmsg('Kalemi seçin.'));
  if (dto.unitPrice === undefined) throw bad('POS_COMMAND_INVALID', tmsg('Yeni fiyatı girin.'));
  const unitPrice = dto.unitPrice;
  const rows = ids.map((id) => topLine(env, id));
  // Fiyat planında atlanacak olsa bile ödenmiş bir kalem seçildiyse isteğin tamamını reddet.
  for (const row of rows) {
    paidGuard(row, Number(row.quantity));
    if (row.packageGrantId) throw packageLineError(row.name);
  }
  const plan = planPriceChange(rows.map((row) => ({ id: row.id, name: row.name, kind: row.kind, unitPrice: row.unitPrice, quantity: Number(row.quantity), treat: row.treat, row })), unitPrice);
  if (!plan.changes.length) {
    const first = plan.skipped[0];
    throw bad(SKIP_CODE[first.reason], first.message, { skippedLines: plan.skipped });
  }
  const r = await takeReason(env, 'PRICE');
  const what = plan.changes.length === 1 ? plan.changes[0].line.name : `${plan.changes.length} kalem`;
  const summary = `Fiyat: ${what} → ${tl(unitPrice, env)} · ${r.reason}`;
  const needsIncrease = plan.increase && !ctx.access.coversBranch(ACTION_PERMISSION.PRICE_INCREASE, branchOf(ctx));
  const dropApproval = plan.totalDrop > 0 && await gate(env, { action: 'PRICE_DROP', amount: plan.totalDrop, percent: plan.maxPercent, summary, needsIncrease });
  if (plan.increase && !dropApproval) await gate(env, { action: 'PRICE_INCREASE', amount: 0, summary });
  for (const c of plan.changes) {
    const line = c.line.row;
    await tx.posTicketLine.update({ where: { id: line.id }, data: { unitPrice, total: amountOf(unitPrice, c.line.quantity, c.to > c.from ? line : undefined), listUnitPrice: line.listUnitPrice ?? line.unitPrice, priceReason: r.reason } });
  }
  env.event.amount = plan.totalDrop || null;
  // 38. aşamanın "fiyat değişiklikleri" raporuna (kalem bazında, sebep ve değiştirenle).
  const reason = [r.reason, r.note].filter(Boolean).join(' · ') || null;
  await recordPriceChanges(
    tx,
    { accountId: ctx.accountId, businessId: ctx.businessId },
    plan.changes.map((c) => ({ externalId: `pos-line:${c.line.id}:${dto.clientOpId}`, productName: c.line.row.name, productCode: c.line.row.code, category: c.line.row.categoryName, oldPrice: c.from, newPrice: c.to, reason, changedById: ctx.membershipId, changedByName: ctx.staffName, changedAt: env.now, branchId: ctx.branchId })),
  );
  const lines = plan.changes.map((c) => ({ lineId: c.line.id, name: c.line.name, from: c.from, to: c.to, listUnitPrice: c.line.row.listUnitPrice ?? c.from, quantity: c.line.quantity, amount: c.drop }));
  const one = lines.length === 1 ? lines[0] : null;
  return {
    // Tek kalemde eski biçim (işlem günlüğü ve terminal bunu okur).
    ...(one ? { lineId: one.lineId, name: one.name, from: one.from, to: one.to, listUnitPrice: one.listUnitPrice, quantity: one.quantity } : { to: unitPrice }),
    amount: plan.totalDrop,
    percent: plan.maxPercent,
    changed: plan.changes.length,
    skipped: plan.skipped.length,
    lines,
    skippedLines: plan.skipped,
    reason: r.reason,
    ...(r.note ? { note: r.note } : {}),
  };
}

async function cancelTicket(env: OpsEnv) {
  const { ctx, t, now } = env;
  // POS-5: başarılı ya da bekleyen ödeme (silinen ve geçmeyen ödeme sayılmaz).
  if (livePayments(t).length) throw new ConflictException({ statusCode: 409, code: 'POS_TICKET_PAID', message: 'Ödemesi alınmış adisyon iptal edilemez; önce ödemeyi silin ya da iade edin.' });
  await assertPackagesUnused(env.tx, new Map(env.top.map((l) => [l.id, Number(l.quantity)])));
  const allDraft = env.top.every((l) => isDraft(l, t, ctx.membershipId));
  const r = allDraft ? await takeReason(env, 'CANCEL', { optional: true }) : await takeReason(env, 'CANCEL');
  const amount = t.total;
  if (!allDraft) await gate(env, { action: 'TICKET_CANCEL', amount, summary: `Adisyon iptali #${t.number} (${tl(amount, env)}) · ${r.reason}` });
  Object.assign(env.ticketData, { status: 'CANCELLED', closedAt: now, closedByName: ctx.staffName, cancelReason: r.reason, cancelNote: r.note, cancelledByName: ctx.staffName, billRequestedAt: null, payingAt: null, ...NO_LOCK });
  // Kalemler adisyonda kalır: satış kaydı "iptal" olarak ürünleriyle görünür. Kalan adet sayaçları geri döner.
  await lockCounters(env.tx, ctx, env.top.map((l) => l.menuItemId), false);
  for (const l of env.top) if (l.menuItemId) await env.host.consume(env.tx, ctx, l.menuItemId, l.name, -Number(l.quantity), env.effects);
  env.event.amount = allDraft ? null : amount;
  env.effects.floor = !!t.tableId;
  return { amount, ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { note: r.note } : {}), lines: env.top.length };
}

// ---- Masa ve adisyonlar arası ----

/** Masa kilitleri hep aynı sırayla alınır; adisyon açma, taşıma, birleştirme ve rezervasyon aynı kilidi kullanır. */
export async function tableLock(tx: Tx, ids: (string | null | undefined)[]) {
  for (const id of [...new Set(ids.flatMap((x) => x?.toLowerCase() ?? []))].sort()) {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-table:${id}`}, 0))`);
  }
}

/** Terminalde ya da kişiye kapalı bölümün masasında yeni adisyon açılmaz, oraya adisyon ya da ürün taşınmaz, oradakiyle birleştirilmez. Seçilen bölümlerin hepsi kaldırılmışsa kural yok. */
export async function assertAreaVisible(tx: Tx, ctx: Pick<StaffCtx, 'branchId' | 'terminalId' | 'membershipId'>, terminalAreaIds: string[], areaId: string) {
  const { branchId } = ctx;
  const { ids: areaIds, mine } = await openAreas(tx, ctx, terminalAreaIds);
  if (!areaIds.length || areaIds.includes(areaId) || !(await tx.posArea.count({ where: { id: { in: areaIds }, branchId, archivedAt: null } }))) return;
  throw new ForbiddenException({ statusCode: 403, code: 'POS_AREA_HIDDEN', message: mine ? tmsg('Bu bölüm size açık değil.') : tmsg('Bu bölüm bu terminalde kapalı.') });
}

async function loadTable(tx: Tx, ctx: StaffCtx, tableId: string) {
  const row = await tx.posTable.findUnique({ where: { id: tableId }, select: { id: true, name: true, branchId: true, areaId: true, archivedAt: true, area: { select: { archivedAt: true, name: true } } } });
  if (!row || row.branchId !== ctx.branchId || row.archivedAt || row.area.archivedAt) throw bad('POS_TABLE_NOT_FOUND', tmsg('Masa bulunamadı.'));
  return row;
}

async function moveTable(env: OpsEnv) {
  const { tx, ctx, t, dto } = env;
  if (!dto.tableId) throw bad('POS_COMMAND_INVALID', tmsg('Hedef masayı seçin.'));
  if (dto.tableId === t.tableId) throw bad('POS_TABLE_SAME', tmsg('Adisyon zaten bu masada.'));
  if (dto.fromTableId !== undefined && dto.fromTableId !== t.tableId) throw new ConflictException({ statusCode: 409, code: 'POS_TABLE_MOVED', message: tmsg('Adisyon başka bir kasada taşınmış; masası değiştirilmedi.') });
  if (!env.settings.tableSales) throw bad('POS_TABLE_SALES_OFF', tmsg('Bu terminalde masalı satış kapalı.'));
  await gate(env, { action: 'MOVE_TABLE', amount: 0, summary: `Masa taşıma #${t.number}` });
  await tableLock(tx, [t.tableId, dto.tableId]);
  const target = await loadTable(tx, ctx, dto.tableId);
  await assertAreaVisible(tx, ctx, env.settings.areaIds, target.areaId);
  const open = await tx.posTicket.findMany({ where: { tableId: target.id, status: 'OPEN', id: { not: t.id } }, select: { id: true, number: true, total: true, ...OWNER_FIELDS } });
  if (open.length && !env.settings.multiTicket) {
    throw new ConflictException({ statusCode: 409, code: 'TABLE_OCCUPIED', message: tmsg('{name} masasında açık adisyon var (#{number}); birleştirmeyi seçebilirsiniz.', { name: target.name, number: open[0].number }), tickets: publicTickets(ctx, open) });
  }
  await tx.posTable.update({ where: { id: target.id }, data: { dirtyAt: null } });
  Object.assign(env.ticketData, { tableId: target.id, orderType: 'DINE_IN' });
  env.effects.floor = true;
  return { from: t.tableId ? { tableId: t.tableId, name: t.table?.name ?? null } : null, to: { tableId: target.id, name: target.name, areaName: target.area.name }, orderTypeBefore: t.orderType };
}

/** Hedef adisyonu yükler ve düzenlenebilir mi bakar (açık, aynı şube, başkasının kirasında değil). */
async function loadTarget(env: OpsEnv, id: string) {
  if (id === env.t.id) throw bad('POS_TARGET_SAME', tmsg('Hedef aynı adisyon.'));
  const target = await env.host.load(env.tx, env.ctx, id);
  if (target.status !== 'OPEN') throw new ConflictException({ statusCode: 409, code: 'TICKET_CLOSED', message: tmsg('#{number} adisyonu kapanmış.', { number: target.number }) });
  const held = lockOf(target, env.now.getTime());
  if (held && held.membershipId !== env.ctx.membershipId) throw env.host.lockedError(target, held);
  const table = target.tableId ? await env.tx.posTable.findUnique({ where: { id: target.tableId }, select: { areaId: true } }) : null;
  if (table) await assertAreaVisible(env.tx, env.ctx, env.settings.areaIds, table.areaId);
  return target;
}

async function merge(env: OpsEnv) {
  const { tx, ctx, t, dto, now } = env;
  if (!dto.targetTicketId) throw bad('POS_COMMAND_INVALID', tmsg('Birleştirilecek adisyonu seçin.'));
  const target = await loadTarget(env, dto.targetTicketId);
  if (livePayments(t).length || livePayments(target).length) throw new ConflictException({ statusCode: 409, code: 'POS_TICKET_PAID', message: 'Ödemesi alınmış adisyon birleştirilemez.' });
  if (t.discountType) throw new ConflictException({ statusCode: 409, code: 'POS_MERGE_DISCOUNT', message: 'Önce bu adisyonun indirimini kaldırın (birleşen adisyonda hedefin indirimi geçerlidir).' });
  const needsAreas = !!t.table && !!target.table && t.table.areaId !== target.table.areaId;
  await gate(env, { action: 'MERGE', amount: 0, summary: `Birleştirme #${t.number} → #${target.number}`, needsAreas });
  await tableLock(tx, [t.tableId, target.tableId]);
  const lineIds = t.lines.map((l) => l.id);
  const offset = target.lines.length;
  for (const l of t.lines) await tx.posTicketLine.update({ where: { id: l.id }, data: { ticketId: target.id, sortOrder: offset + l.sortOrder } });
  const guestCount = t.guestCount || target.guestCount ? (t.guestCount ?? 0) + (target.guestCount ?? 0) : null;
  const mix = mergeGuests(t, target);
  const mixBefore = guestMixOf(target.guestMix);
  const from = { ticketId: t.id, number: t.number, tableId: t.tableId, tableName: t.table?.name ?? null, guestCount: t.guestCount, total: t.total };
  const other = await env.host.commitOther(tx, ctx, target.id, { guestCount, guestMix: mix ? { ...mix } : Prisma.DbNull, lastOrderAt: t.lastOrderAt && (!target.lastOrderAt || t.lastOrderAt > target.lastOrderAt) ? t.lastOrderAt : undefined }, {
    clientOpId: null,
    type: 'MERGE_IN',
    payload: { from, lineIds, guestCountBefore: target.guestCount },
    approvalId: env.event.approvalId,
  });
  env.effects.others.push(other);
  Object.assign(env.ticketData, { status: 'MERGED', mergedIntoId: target.id, closedAt: now, closedByName: ctx.staffName, billRequestedAt: null, payingAt: null, ...NO_LOCK });
  env.effects.floor = true;
  return { into: { ticketId: target.id, number: target.number, tableId: target.tableId, tableName: target.table?.name ?? null }, lineIds, guestCountBefore: target.guestCount, ...(mixBefore ? { guestMixBefore: { ...mixBefore } } : {}), from };
}

/** Birleştirmeyi geri al: komut hedef (birleşen) adisyona gelir, `targetTicketId` kapanan adisyondur. */
async function undoMerge(env: OpsEnv) {
  const { tx, ctx, t, dto, now } = env;
  if (!dto.targetTicketId) throw bad('POS_COMMAND_INVALID', tmsg('Geri alınacak birleştirmeyi seçin.'));
  const source = await env.host.load(tx, ctx, dto.targetTicketId);
  if (source.status !== 'MERGED' || source.mergedIntoId !== t.id) throw bad('POS_UNDO_INVALID', tmsg('Bu adisyon buraya birleştirilmemiş.'));
  if (!source.closedAt || now.getTime() - source.closedAt.getTime() > MERGE_UNDO_MS) throw new ConflictException({ statusCode: 409, code: 'POS_UNDO_EXPIRED', message: tmsg('Birleştirme {MERGE_UNDO_MS} dakika içinde geri alınabilir.', { MERGE_UNDO_MS: MERGE_UNDO_MS / 60_000 }) });
  const ev = await tx.posTicketEvent.findFirst({ where: { ticketId: source.id, type: 'MERGE' }, orderBy: { createdAt: 'desc' } });
  const p = (ev?.payload ?? {}) as { lineIds?: string[]; guestCountBefore?: number | null; guestMixBefore?: GuestMix; from?: { tableId?: string | null; guestCount?: number | null } };
  const ids = p.lineIds ?? [];
  const here = t.lines.filter((l) => ids.includes(l.id));
  if (!ids.length || here.length !== ids.length) throw new ConflictException({ statusCode: 409, code: 'POS_UNDO_STALE', message: 'Birleştirmeden sonra ürünler taşındı; geri alınamaz.' });
  for (const line of here) paidGuard(line, Number(line.quantity));
  await gate(env, { action: 'MERGE', amount: 0, summary: `Birleştirme geri alındı #${source.number} ← #${t.number}` });
  await tableLock(tx, [t.tableId, source.tableId]);
  if (source.tableId && source.tableId !== t.tableId) {
    const busy = await tx.posTicket.count({ where: { tableId: source.tableId, status: 'OPEN' } });
    if (busy && !env.settings.multiTicket) throw new ConflictException({ statusCode: 409, code: 'TABLE_OCCUPIED', message: 'Eski masada yeni bir adisyon açılmış; geri alınamaz.' });
  }
  await tx.posTicketLine.updateMany({ where: { id: { in: ids } }, data: { ticketId: source.id } });
  const other = await env.host.commitOther(tx, ctx, source.id, { status: 'OPEN', mergedIntoId: null, closedAt: null, closedByName: null }, { clientOpId: null, type: 'UNMERGE', payload: { from: { ticketId: t.id, number: t.number }, lineIds: ids }, approvalId: env.event.approvalId });
  env.effects.others.push(other);
  if (p.guestCountBefore !== undefined) Object.assign(env.ticketData, { guestCount: p.guestCountBefore, guestMix: p.guestMixBefore ? { ...p.guestMixBefore } : Prisma.DbNull });
  env.effects.floor = true;
  return { restored: { ticketId: source.id, number: source.number, tableId: source.tableId }, lineIds: ids };
}

/** Ürün taşınan masanın tek açık adisyonu. Kilitsiz bakıştır; masa kilidinden sonra yeniden denetlenir. */
export async function tablePeer(tx: Tx, ctx: Pick<StaffCtx, 'branchId'>, id: string, tableId?: string): Promise<string | null> {
  if (!tableId) return null;
  const open = await tx.posTicket.findMany({ where: { branchId: ctx.branchId, tableId, status: 'OPEN', id: { not: id } }, select: { id: true }, take: 2 });
  return open.length === 1 ? open[0].id : null;
}

async function moveLines(env: OpsEnv) {
  const { tx, ctx, t, dto, now } = env;
  const picks = dto.lines ?? [];
  if (!picks.length) throw bad('POS_COMMAND_INVALID', tmsg('Taşınacak ürünleri seçin.'));
  // Hedef: adisyon ya da masa (boşsa yeni adisyon açılır; birden çok açık adisyonda seçim istenir).
  let targetId = dto.targetTicketId ?? null;
  let created = false;
  if (!targetId && dto.tableId && !dto.offline) {
    // Masadaki tek adisyon kişiye kapalıysa onay istemeden söylenir.
    const there = await tx.posTicket.findMany({ where: { tableId: dto.tableId, status: 'OPEN', id: { not: t.id } }, select: { id: true }, take: 2 });
    if (there.length === 1) await assertTicketsVisible(tx, ctx, [there[0].id]);
  }
  await gate(env, { action: 'MOVE_LINES', amount: 0, summary: `Ürün taşıma #${t.number}` });
  if (!targetId) {
    if (!dto.tableId) throw bad('POS_COMMAND_INVALID', tmsg('Hedef masayı ya da adisyonu seçin.'));
    await tableLock(tx, [t.tableId, dto.tableId]);
    const table = await loadTable(tx, ctx, dto.tableId);
    const open = await tx.posTicket.findMany({ where: { tableId: table.id, status: 'OPEN', id: { not: t.id } }, select: { id: true, number: true, customerName: true, total: true, ...OWNER_FIELDS }, orderBy: { openedAt: 'asc' } });
    if (open.length > 1) throw new ConflictException({ statusCode: 409, code: 'POS_TARGET_AMBIGUOUS', message: tmsg('{name} masasında birden çok adisyon var; adisyonu seçin.', { name: table.name }), tickets: publicTickets(ctx, open) });
    if (open.length === 1) {
      targetId = open[0].id;
      // Masanın adisyonu biz kilidi beklerken değişti. Masa kilidi elimizdeyken satırını beklemek masa taşımayla kilitlenirdi.
      if (targetId !== env.peer && !(await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${targetId}::uuid FOR UPDATE SKIP LOCKED`)).length) {
        throw new ConflictException({ statusCode: 409, code: 'POS_TARGET_CHANGED', message: tmsg('Masadaki adisyon bu sırada değişti. Yeniden deneyin.') });
      }
    } else {
      await assertAreaVisible(tx, ctx, env.settings.areaIds, table.areaId);
      targetId = await env.host.createTableTicket(tx, ctx, table.id);
      created = true;
    }
  }
  if (!dto.offline) await assertTicketsVisible(tx, ctx, [targetId]);
  const target = await loadTarget(env, targetId);
  const discountTotals = discountTotalsOf(env.live);
  const moved: { lineId: string; name: string; quantity: number }[] = [];
  // POS-4b: geri alma için taşınan satırlar (eski sıralarıyla), ayrılan kalemler ve kalemin taşındığı andaki hali.
  const rowsBefore: { id: string; sortOrder: number }[] = [];
  const splits: { keptLineId: string; movedLineId: string; keptQty: number; kept?: LineFingerprint }[] = [];
  const fingerprint: LineFingerprint[] = [];
  let order = target.lines.length;
  // Kullanılmış paketin bir kısmı ayrılırsa yeni kalemin hakkı boş görünür ve iptal edilip parası geri alınabilirdi.
  await assertPackagesUnused(tx, new Map(env.top.flatMap((l) => {
    const pick = picks.find((p) => p.lineId === l.id);
    return pick?.quantity !== undefined && pick.quantity < Number(l.quantity) ? [[l.id, pick.quantity] as const] : [];
  })));
  for (const pick of picks) {
    let line = topLine(env, pick.lineId);
    const qty = pick.quantity !== undefined && pick.quantity < Number(line.quantity) ? pick.quantity : Number(line.quantity);
    paidGuard(line, qty);
    if (qty < Number(line.quantity)) {
      const kept = line;
      line = await splitLine(env, line, qty);
      splits.push({ keptLineId: kept.id, movedLineId: line.id, keptQty: roundQty(Number(kept.quantity) - qty), kept: fingerprintOf(await tx.posTicketLine.findUniqueOrThrow({ where: { id: kept.id } })) });
      env.live.push(...(await tx.posTicketLine.findMany({ where: { ticketId: t.id, removedAt: null, id: { notIn: env.live.map((l) => l.id) } } })));
    }
    const rows = subtree(env.live, line.id);
    for (const r of rows) {
      rowsBefore.push({ id: r.id, sortOrder: r.sortOrder });
      await tx.posTicketLine.update({ where: { id: r.id }, data: { ticketId: target.id, sortOrder: order++ } });
    }
    fingerprint.push(fingerprintOf(line));
    env.live = env.live.filter((l) => !rows.includes(l));
    env.top = env.top.filter((l) => l.id !== line.id && l.id !== pick.lineId) as LineRow[];
    moved.push({ lineId: line.id, name: line.name, quantity: qty });
  }
  // Kaynakta ürün kalmadıysa adisyon hedefe karışmış sayılır (kaldırılan kalemlerin izi de taşınır).
  const remaining = await tx.posTicketLine.count({ where: { ticketId: t.id, removedAt: null } });
  let emptied = false;
  let traceRowIds: string[] = [];
  if (!remaining) {
    traceRowIds = (await tx.posTicketLine.findMany({ where: { ticketId: t.id }, select: { id: true } })).map((x) => x.id);
    await tx.posTicketLine.updateMany({ where: { ticketId: t.id }, data: { ticketId: target.id } });
    Object.assign(env.ticketData, { status: 'MERGED', mergedIntoId: target.id, closedAt: now, closedByName: ctx.staffName, billRequestedAt: null, payingAt: null, ...NO_LOCK });
    emptied = true;
  }
  const other = await env.host.commitOther(tx, ctx, target.id, { lastOrderAt: now }, { clientOpId: null, type: 'MOVE_LINES_IN', payload: { from: { ticketId: t.id, number: t.number, tableId: t.tableId }, lines: moved }, approvalId: env.event.approvalId });
  env.effects.others.push(other);
  env.effects.floor = true;
  return { to: { ticketId: target.id, number: target.number, tableId: target.tableId, tableName: target.table?.name ?? null, created }, lines: moved, ...(emptied ? { emptied: true, traceRowIds } : {}), rows: rowsBefore, ...discountTotals, splits, fingerprint };
}

// ---- POS-4b: geri alma ----

const REMOVE_EVENTS = new Set(['REMOVE_LINE', 'VOID_LINE', 'WASTE_LINE']);
const stale = (message: string) => new ConflictException({ statusCode: 409, code: 'POS_UNDO_STALE', message });
const expired = (message: string) => new ConflictException({ statusCode: 409, code: 'POS_UNDO_EXPIRED', message });

/** Taşınan kalemin taşındığı andaki hali: hedefte "dokunulmamış" mı bakılır. */
interface LineFingerprint {
  lineId: string;
  quantity: number;
  unitPrice: number;
  treat: boolean;
  discountType: string | null;
  discountValue: number | null;
  discountId?: string | null;
  discountMaxAmount?: number | null;
  note?: string | null;
}
const fingerprintOf = (l: LineRow): LineFingerprint => ({ lineId: l.id, quantity: Number(l.quantity), unitPrice: l.unitPrice, treat: l.treat, discountType: l.discountType, discountValue: l.discountValue, discountId: l.discountId, discountMaxAmount: l.discountMaxAmount, note: l.note });
const sameFingerprint = (l: LineRow, f: LineFingerprint) =>
  Number(l.quantity) === f.quantity && l.unitPrice === f.unitPrice && l.treat === f.treat && (l.discountType ?? null) === f.discountType && (l.discountValue ?? null) === f.discountValue &&
  (f.discountId === undefined || l.discountId === f.discountId) &&
  (f.discountMaxAmount === undefined || l.discountMaxAmount === f.discountMaxAmount) &&
  (f.note === undefined || l.note === f.note);

/** Bu olay daha önce geri alındı mı. */
async function alreadyUndone(tx: Tx, type: 'UNDO_REMOVE' | 'UNDO_MOVE', eventId: string) {
  const n = await tx.posTicketEvent.count({ where: { type, payload: { path: ['eventId'], equals: eventId } } });
  return n > 0;
}

async function approvalInfo(tx: Tx, approvalId: string | null) {
  if (!approvalId) return {};
  const a = await tx.posApproval.findUnique({ where: { id: approvalId }, select: { id: true, approverName: true } });
  return a ? { approvalId: a.id, approverName: a.approverName } : {};
}

/**
 * Kalem çıkarma (taslak), iptal ya da zayiyi geri alır. Yalnız işlemi yapan
 * kişi, işlemden sonraki 15 sn içinde (terminal düğmeyi 5 sn gösterir) ve
 * ilgili kalemlere o arada dokunulmadıysa. Kalem eski haline (adet, alt
 * satırlar, kalan adet sayacı) döner; satış kaydı ve stok yeniden
 * yansıtılınca silinen kalem ve zayi hareketi de geri döner. Onaylı
 * iptalin geri alınması da yapılabilir; onay kaydı geri alma olayında durur.
 */
async function undoRemove(env: OpsEnv) {
  const { tx, ctx, t, dto, now } = env;
  if (!dto.eventId) throw bad('POS_COMMAND_INVALID', tmsg('Geri alınacak işlemi seçin.'));
  const ev = await tx.posTicketEvent.findUnique({ where: { id: dto.eventId } });
  if (!ev || ev.ticketId !== t.id || !REMOVE_EVENTS.has(ev.type)) throw bad('POS_UNDO_INVALID', tmsg('Bu işlem geri alınamaz.'));
  if (await alreadyUndone(tx, 'UNDO_REMOVE', ev.id)) throw bad('POS_UNDO_INVALID', tmsg('Bu işlem zaten geri alındı.'));
  if (ev.membershipId !== ctx.membershipId) throw new ForbiddenException({ statusCode: 403, code: 'POS_UNDO_NOT_YOURS', message: 'Yalnız işlemi yapan kişi geri alabilir.' });
  if (undoExpired(ev.createdAt, now, UNDO_REMOVE_MS)) throw expired(tmsg('Geri alma süresi geçti.'));
  const p = (ev.payload ?? {}) as { lineId?: string; rowIds?: string[]; split?: { keptLineId: string; keptQty: number; kept?: LineFingerprint } };
  const rowIds = p.rowIds ?? [];
  if (!p.lineId || !rowIds.length) throw bad('POS_UNDO_INVALID', tmsg('Bu işlem geri alınamaz.'));
  const rows = await tx.posTicketLine.findMany({ where: { id: { in: rowIds } } });
  const root = rows.find((r) => r.id === p.lineId);
  if (!root || rows.length !== rowIds.length || rows.some((r) => r.ticketId !== t.id || !r.removedAt)) throw stale(tmsg('Kalem o arada değişti; geri alınamaz.'));
  let kept: LineRow | null = null;
  if (p.split) {
    kept = env.top.find((l) => l.id === p.split!.keptLineId) ?? null;
    if (!kept || Number(kept.quantity) !== p.split.keptQty || (p.split.kept && !sameFingerprint(kept, p.split.kept))) throw stale(tmsg('Kalan kaleme o arada dokunuldu; geri alınamaz.'));
  }
  const qty = Number(root.quantity);
  // İptal ve taslak çıkarmada kalan adet sayacı geri dönmüştü: yeniden düşer (zayide değişmemişti).
  if (ev.type !== 'WASTE_LINE' && root.menuItemId) await env.host.consume(tx, ctx, root.menuItemId, root.name, qty, env.effects);
  if (kept) {
    // Ayrılan parça kalan kaleme katılır (kalem tek parça olarak döner).
    await rejoin(env, kept, root, env.live);
  } else {
    await tx.posTicketLine.updateMany({ where: { id: { in: rowIds } }, data: { removedAt: null, removedByName: null, removedByMembershipId: null, removeKind: null, removeReason: null, removeNote: null } });
    await assertGrantsFit(tx, (await tx.posTicketLine.findMany({ where: { id: { in: rowIds } }, select: { packageGrantId: true } })).map((l) => l.packageGrantId));
  }
  await fitCaps(tx, t.id, [kept?.id ?? root.id]);
  return { eventId: ev.id, undoneType: ev.type, lineId: kept?.id ?? root.id, name: root.name, quantity: qty, amount: ev.amount, ...(await approvalInfo(tx, ev.approvalId)) };
}

/** UNDO_MOVE: iki adisyonlu geri almada kilitlenecek öbür adisyon (satır kilitleri sırayla alınsın). */
export async function undoPeer(tx: Tx, ticketId: string, eventId: string | undefined): Promise<string | null> {
  if (!eventId) return null;
  const ev = await tx.posTicketEvent.findUnique({ where: { id: eventId }, select: { ticketId: true, type: true, payload: true } });
  if (!ev || ev.type !== 'MOVE_LINES') return null;
  const to = ((ev.payload ?? {}) as { to?: { ticketId?: string } }).to?.ticketId;
  if (!to) return null;
  return ticketId === ev.ticketId ? to : ticketId === to ? ev.ticketId : null;
}

/**
 * Ürün ya da masa taşımayı geri alır (30 dk; birleştirmeyle aynı). Ürün
 * taşımada komut kaynak ya da hedef adisyona gelebilir; kaynak boşalıp
 * kapandıysa hedefe gelir. Masa taşımada adisyonun kendisine gelir.
 */
async function undoMove(env: OpsEnv) {
  const { tx, t, dto, now } = env;
  if (!dto.eventId) throw bad('POS_COMMAND_INVALID', tmsg('Geri alınacak taşımayı seçin.'));
  const ev = await tx.posTicketEvent.findUnique({ where: { id: dto.eventId } });
  if (!ev || (ev.type !== 'MOVE_LINES' && ev.type !== 'MOVE_TABLE')) throw bad('POS_UNDO_INVALID', tmsg('Bu işlem geri alınamaz.'));
  if (await alreadyUndone(tx, 'UNDO_MOVE', ev.id)) throw bad('POS_UNDO_INVALID', tmsg('Bu taşıma zaten geri alındı.'));
  if (ev.type === 'MOVE_TABLE' && ev.ticketId !== t.id) throw bad('POS_UNDO_INVALID', tmsg('Bu taşıma bu adisyonun değil.'));
  if (undoExpired(ev.createdAt, now, MOVE_UNDO_MS)) throw expired(tmsg('Taşıma {MOVE_UNDO_MS} dakika içinde geri alınabilir.', { MOVE_UNDO_MS: MOVE_UNDO_MS / 60_000 }));
  return ev.type === 'MOVE_TABLE' ? undoMoveTable(env, ev) : undoMoveLines(env, ev);
}

type EventRow = Prisma.PosTicketEventGetPayload<object>;

async function undoMoveTable(env: OpsEnv, ev: EventRow) {
  const { tx, ctx, t } = env;
  const p = (ev.payload ?? {}) as { from?: { tableId: string | null; name: string | null } | null; to?: { tableId: string; name: string }; orderTypeBefore?: string };
  if (!p.to || t.tableId !== p.to.tableId) throw stale(tmsg('Adisyon o arada başka masaya geçti; geri alınamaz.'));
  const later = await tx.posTicketEvent.count({ where: { ticketId: t.id, type: { in: ['MOVE_TABLE', 'UNDO_MOVE', 'MERGE_IN', 'UNMERGE'] }, versionAfter: { gt: ev.versionAfter } } });
  if (later) throw stale(tmsg('Taşımadan sonra adisyon yeniden taşındı ya da birleştirildi; geri alınamaz.'));
  await gate(env, { action: 'MOVE_TABLE', amount: 0, summary: `Masa taşıma geri alındı #${t.number}` });
  const back = p.from?.tableId ?? null;
  await tableLock(tx, [t.tableId, back]);
  if (back) {
    const table = await loadTable(tx, ctx, back);
    const busy = await tx.posTicket.findMany({ where: { tableId: table.id, status: 'OPEN', id: { not: t.id } }, select: { id: true, number: true, total: true, ...OWNER_FIELDS } });
    if (busy.length && !env.settings.multiTicket) throw new ConflictException({ statusCode: 409, code: 'TABLE_OCCUPIED', message: tmsg('{name} masasında açık adisyon var (#{number}); geri alınamaz.', { name: table.name, number: busy[0].number }), tickets: publicTickets(ctx, busy) });
    await tx.posTable.update({ where: { id: table.id }, data: { dirtyAt: null } });
    Object.assign(env.ticketData, { tableId: table.id, orderType: p.orderTypeBefore ?? 'DINE_IN' });
  } else {
    // Hızlı satıştan masaya taşınmıştı: yeniden masasız hızlı satış.
    Object.assign(env.ticketData, { tableId: null, orderType: p.orderTypeBefore ?? 'TAKEAWAY' });
  }
  env.effects.floor = true;
  return { eventId: ev.id, undoneType: 'MOVE_TABLE', from: p.to, to: p.from ?? null };
}

async function undoMoveLines(env: OpsEnv, ev: EventRow) {
  const { tx, ctx, t, now } = env;
  const p = (ev.payload ?? {}) as {
    to?: { ticketId: string; created?: boolean };
    lines?: { lineId: string; name: string; quantity: number }[];
    rows?: { id: string; sortOrder: number }[];
    splits?: { keptLineId: string; movedLineId: string; keptQty: number; kept?: LineFingerprint }[];
    fingerprint?: LineFingerprint[];
    emptied?: boolean;
    traceRowIds?: string[];
  };
  if (!p.to || !p.rows?.length) throw bad('POS_UNDO_INVALID', tmsg('Bu taşıma geri alınamaz.'));
  const srcId = ev.ticketId;
  const dstId = p.to.ticketId;
  if (t.id !== srcId && t.id !== dstId) throw bad('POS_UNDO_INVALID', tmsg('Bu taşıma bu adisyonun değil.'));
  const other = await env.host.load(tx, ctx, t.id === srcId ? dstId : srcId);
  if (!env.dto.offline) await assertTicketsVisible(tx, ctx, [other.id]);
  const src = t.id === srcId ? t : other;
  const dst = t.id === dstId ? t : other;
  if (dst.status !== 'OPEN') throw stale(tmsg('Ürünlerin taşındığı adisyon kapanmış; geri alınamaz.'));
  if (p.emptied ? src.status !== 'MERGED' || src.mergedIntoId !== dst.id : src.status !== 'OPEN') throw stale(tmsg('Kaynak adisyon o arada değişti; geri alınamaz.'));
  const held = lockOf(other, now.getTime());
  if (held && held.membershipId !== ctx.membershipId) throw env.host.lockedError(other, held);
  const ids = p.rows.map((r) => r.id);
  const rows = dst.lines.filter((l) => ids.includes(l.id));
  if (rows.length !== ids.length || rows.some((r) => r.removedAt)) throw stale(tmsg('Taşınan ürünler o arada değişti; geri alınamaz.'));
  for (const line of rows) paidGuard(line, Number(line.quantity));
  for (const f of p.fingerprint ?? []) {
    const row = rows.find((r) => r.id === f.lineId);
    if (!row || !sameFingerprint(row, f)) throw stale(tmsg('Taşınan ürünlere hedefte dokunuldu; geri alınamaz.'));
  }
  await gate(env, { action: 'MOVE_LINES', amount: 0, summary: `Ürün taşıma geri alındı #${dst.number} → #${src.number}` });
  await tableLock(tx, [src.tableId, dst.tableId]);
  if (p.emptied && src.tableId && src.tableId !== dst.tableId) {
    const busy = await tx.posTicket.findMany({ where: { tableId: src.tableId, status: 'OPEN', id: { not: src.id } }, select: { id: true, number: true, total: true, ...OWNER_FIELDS } });
    if (busy.length && !env.settings.multiTicket) throw new ConflictException({ statusCode: 409, code: 'TABLE_OCCUPIED', message: 'Eski masada yeni bir adisyon açılmış; geri alınamaz.', tickets: publicTickets(ctx, busy) });
  }
  for (const r of p.rows) await tx.posTicketLine.update({ where: { id: r.id }, data: { ticketId: src.id, sortOrder: r.sortOrder } });
  if (p.emptied && p.traceRowIds?.length) await tx.posTicketLine.updateMany({ where: { id: { in: p.traceRowIds }, ticketId: dst.id }, data: { ticketId: src.id } });
  // Kısmi adetle ayrılan kalem kaynaktaki kalemle yeniden birleşir (kalana dokunulmadıysa).
  if (p.splits?.length) {
    const live = await tx.posTicketLine.findMany({ where: { ticketId: src.id, removedAt: null } });
    for (const s of p.splits) {
      const kept = live.find((l) => l.id === s.keptLineId && !l.parentLineId);
      const piece = live.find((l) => l.id === s.movedLineId);
      if (kept && piece && Number(kept.quantity) === s.keptQty && (!s.kept || sameFingerprint(kept, s.kept))) await rejoin(env, kept, piece, live);
    }
  }
  await fitCaps(tx, src.id, [...ids, ...(p.splits ?? []).map((s) => s.keptLineId)]);
  const srcData: Prisma.PosTicketUncheckedUpdateInput = p.emptied ? { status: 'OPEN', mergedIntoId: null, closedAt: null, closedByName: null } : {};
  // Taşımayla açılan hedef adisyon boş kaldıysa kapanır (masa boşalır).
  const left = await tx.posTicketLine.count({ where: { ticketId: dst.id, removedAt: null } });
  const dstData: Prisma.PosTicketUncheckedUpdateInput = p.to.created && !left ? { status: 'CANCELLED', closedAt: now, closedByName: ctx.staffName, billRequestedAt: null, payingAt: null, ...NO_LOCK } : {};
  const result = { eventId: ev.id, undoneType: 'MOVE_LINES', from: { ticketId: dst.id, number: dst.number }, to: { ticketId: src.id, number: src.number, reopened: !!p.emptied }, lines: p.lines ?? [], ...(dstData.status ? { closedTarget: true } : {}) };
  const otherData = other.id === src.id ? srcData : dstData;
  Object.assign(env.ticketData, other.id === src.id ? dstData : srcData);
  const o = await env.host.commitOther(tx, ctx, other.id, otherData, { clientOpId: null, type: 'UNDO_MOVE_IN', payload: { eventId: ev.id, from: { ticketId: t.id, number: t.number }, lineIds: ids }, approvalId: env.event.approvalId });
  env.effects.others.push(o);
  env.effects.floor = true;
  return result;
}

/** `lineIds` ile birden çok kaleme uygulanabilen işlemler (PRICE_OVERRIDE kendi içinde çözer). */
const BULK_COMMANDS = new Set(['TREAT', 'UNTREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT', 'REMOVE_DISCOUNT']);
const BULK_LABEL: Record<string, string> = { TREAT: 'İkram', UNTREAT: 'İkram kaldırıldı', VOID_LINE: 'İptal', WASTE_LINE: 'Zayi', DISCOUNT: 'Kalem indirimi', REMOVE_DISCOUNT: 'Kalem indirimi kaldırıldı' };

/**
 * Seçilen kalemlerin hepsine aynı işlem: ya hepsi uygulanır ya hiçbiri. Yetki, sınır ve
 * onay kalem kalem değil toplam tutarla bir kez tartılır; bölerek sınırın altında kalınmaz.
 * Her kalem kendi olayını alır (rapor ve günlük sayımlar tek tek yapılmış gibi kalır).
 */
async function runBulk(env: OpsEnv, dtos: TicketCommandDto[], label: string): Promise<Record<string, unknown>> {
  const collect: GateInput[] = [];
  const done: { payload: Record<string, unknown>; amount: number | null }[] = [];
  for (const dto of dtos) {
    const event: OpsEnv['event'] = { amount: null, approvalId: null };
    done.push({ payload: await runOne({ ...env, dto, event, collect }), amount: event.amount });
  }
  const sum = (rows: { amount?: number | null }[]) => rows.reduce((a, x) => a + (x.amount ?? 0), 0);
  const total = sum(done.map((x) => ({ amount: x.amount ?? (x.payload.amount as number | null) })));
  assertOfflineAmount(env, total);
  if (collect.length) {
    const percents = collect.flatMap((i) => (i.percent === undefined ? [] : [i.percent]));
    const amount = sum(collect);
    await gate(env, { ...collect[0], amount, count: collect.length, ...(percents.length ? { percent: Math.max(...percents) } : {}), summary: `${label}: ${collect.length} kalem (${tl(amount, env)})${env.dto.reason ? ` · ${env.dto.reason}` : ''}` });
  }
  const [first, ...rest] = done;
  env.event.amount = first.amount;
  env.extra = rest;
  return { ...first.payload, bulk: { count: done.length, amount: total } };
}

/** Üst sınırlı kategori indiriminde kalemlerin payını hazırlar; sınırdan bir kuruş bile düşmeyen kalem atlanır. */
async function withCaps(env: OpsEnv, ids: string[]): Promise<string[]> {
  const caps = await capShares(env, ids);
  if (!caps) return ids;
  env.caps = caps;
  return ids.filter((id) => caps.get(id) !== 0);
}

/** POS-4 komutunu uygular; olay günlüğü kaydının gövdesini döner. */
export async function runOp(env: OpsEnv): Promise<Record<string, unknown>> {
  const { dto } = env;
  // Boş seçim "bütün adisyon" demek değildir; adisyon işlemi `lineIds` göndermez.
  if (BULK_COMMANDS.has(dto.type) && dto.lineIds?.length === 0) throw bad('POS_COMMAND_INVALID', tmsg('İşlem yapılacak ürünleri seçin.'));
  if (BULK_COMMANDS.has(dto.type) && dto.lineIds?.length) {
    const ids = [...new Set(dto.lineIds)];
    if (dto.lineId || (dto.quantity !== undefined && ids.length > 1)) throw bad('POS_COMMAND_INVALID', tmsg('Birden çok kalem seçiliyken işlem kalemlerin tamamına uygulanır; adet girilmez.'));
    const picked = await withCaps(env, ids);
    if (picked.length === 1) return runOne({ ...env, dto: { ...dto, lineId: picked[0], lineIds: undefined } });
    return runBulk(env, picked.map((lineId) => ({ ...dto, lineId, lineIds: undefined })), BULK_LABEL[dto.type]);
  }
  const all = await spreadLines(env);
  if (!all && dto.type === 'DISCOUNT' && dto.lineId) await withCaps(env, [dto.lineId]);
  if (all) {
    const spread = await withCaps(env, all);
    env.spread = true;
    const each = spread.map((lineId) => ({ ...dto, lineId }));
    return each.length === 1 ? runOne({ ...env, dto: each[0] }) : runBulk(env, each, BULK_LABEL.DISCOUNT);
  }
  if (dto.type === 'UNDO_REMOVE' && dto.eventId) {
    // Toplu çıkarma birlikte geri gelir; tek tek geri alınmış kalemler atlanır.
    const rest = await env.tx.posTicketEvent.findMany({ where: { ticketId: env.t.id, type: { in: ['VOID_LINE', 'WASTE_LINE'] }, payload: { path: ['bulkOf'], equals: dto.eventId } }, select: { id: true }, orderBy: { createdAt: 'asc' } });
    if (rest.length) {
      const open: string[] = [];
      for (const id of [dto.eventId, ...rest.map((e) => e.id)]) if (!(await alreadyUndone(env.tx, 'UNDO_REMOVE', id))) open.push(id);
      if (open.length) return runBulk(env, open.map((eventId) => ({ ...dto, eventId })), 'Geri alma');
    }
  }
  return runOne(env);
}

async function runOne(env: OpsEnv): Promise<Record<string, unknown>> {
  switch (env.dto.type) {
    case 'TREAT':
      return treat(env);
    case 'UNTREAT':
      return untreat(env);
    case 'VOID_LINE':
      return voidLine(env, false);
    case 'WASTE_LINE':
      return voidLine(env, true);
    case 'DISCOUNT':
      return discount(env);
    case 'REMOVE_DISCOUNT':
      return removeDiscount(env);
    case 'SERVICE_CHARGE':
      return serviceCharge(env);
    case 'PRICE_OVERRIDE':
      return priceOverride(env);
    case 'CANCEL_TICKET':
      return cancelTicket(env);
    case 'MOVE_TABLE':
      return moveTable(env);
    case 'MERGE':
      return merge(env);
    case 'UNDO_MERGE':
      return undoMerge(env);
    case 'MOVE_LINES':
      return moveLines(env);
    // POS-4b: elle kampanya ve kupon (promo-ops.ts)
    case 'APPLY_PROMOTION':
    case 'REMOVE_PROMOTION':
      if (livePayments(env.t).length) throw new ConflictException({ statusCode: 409, code: 'POS_TICKET_PAID', message: 'Kampanyayı değiştirmek için önce ödemeyi silin ya da iade edin veya bekleyen ödemeyi iptal edin.' });
      return env.dto.type === 'APPLY_PROMOTION' ? applyPromotion(env) : removePromotion(env);
    case 'USE_PACKAGE':
      return usePackage(env);
    case 'UNDO_REMOVE':
      return undoRemove(env);
    case 'UNDO_MOVE':
      return undoMove(env);
    default:
      throw bad('POS_COMMAND_INVALID', tmsg('Bilinmeyen komut.'));
  }
}

// ---- POS-5: ödenmiş kalem koruması ve ödeme motoruna açılanlar ----

/** Adisyona sayılan ödemeler: başarılı, bekleyen ve cihazda iptali beklenen (silinen ve geçmeyen hariç). */
export const LIVE_PAYMENT_STATUSES = ['SUCCESS', 'PENDING', 'PENDING_DEVICE_VOID'] as const;
export function livePayments<P extends { status: string }>(t: { payments: P[] }): P[] {
  return t.payments.filter((p) => (LIVE_PAYMENT_STATUSES as readonly string[]).includes(p.status));
}

/**
 * Ödenmiş kalem koruması: kalem bazlı ödemeyle ödenmiş adet ödeme
 * silinmeden değiştirilemez. `qty` işlemin dokunduğu adet; ödenmemiş adedi
 * aşarsa 409 LINE_PAID.
 */
export function paidGuard(line: { id: string; name: string; quantity: Prisma.Decimal | number; paidQuantity: Prisma.Decimal | number }, qty: number) {
  const paid = Number(line.paidQuantity);
  if (paid <= 0) return;
  const open = roundQty(Number(line.quantity) - paid);
  if (qty > open + 1e-9) {
    throw new ConflictException({
      statusCode: 409,
      code: 'LINE_PAID',
      lineId: line.id,
      paidQuantity: paid,
      message: open > 0 ? tmsg('{name}: {paid} adedin ödemesi alınmış; en çok {open} adet değiştirilebilir.', { name: line.name, paid, open }) : tmsg('{name} ödendi; değiştirmek için önce ödemesini silin ya da iade edin.', { name: line.name }),
    });
  }
}

export { gate, takeReason, tl };
