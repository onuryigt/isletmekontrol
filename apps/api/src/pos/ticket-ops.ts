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
 *
 * Her işlem sebep listesinden sebep ister (ayar açıklamayı da zorunlu
 * kılabilir), yetki + rol limiti + onay kuralıyla tartılır; gerekirse
 * yöneticinin yerinde PIN onayıyla uygulanır ve onay kaydı olay günlüğüne
 * bağlanır.
 */
import { BadRequestException, ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import type { MemberAccess } from './members';
import { membersWithAccess } from './members';
import { isValidQuantity, lineTotal } from './money';
import { ACTION_PERMISSION, APPROVAL_ACTION_LABEL, ApprovalAction, DAILY_EVENT_TYPES, decide, defaultReasonOptions, MERGE_UNDO_MS, NOTE_SETTING, ReasonKind, ReasonOption, RoleLimitValues } from './ops-policy';
import type { TicketCommandDto } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { discountAmount, percentOf, priceTicket } from './pricing';
import { recordPriceChanges } from './sales-bridge';
import type { PosSettingsValues } from './settings';

/** `tickets.service` ile paylaşılan satır ve adisyon biçimi (döngüsel bağımlılık olmasın diye gevşek). */
export type LineRow = Prisma.PosTicketLineGetPayload<object>;
export type TicketRowLike = Prisma.PosTicketGetPayload<{ include: { lines: true; payments: true; table: { select: { id: true; name: true; area: { select: { name: true } } } } } }>;

export interface EventInfo {
  clientOpId: string | null;
  type: string;
  payload: Record<string, unknown>;
  amount?: number | null;
  approvalId?: string | null;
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

export interface OpsEnv {
  tx: Tx;
  ctx: StaffCtx;
  t: TicketRowLike;
  dto: TicketCommandDto;
  now: Date;
  settings: PosSettingsValues;
  live: LineRow[];
  top: LineRow[];
  ticketData: Prisma.PosTicketUncheckedUpdateInput;
  effects: { menu: boolean; floor: boolean; others: { id: string; tableId: string | null; version: number }[] };
  approver: (MemberAccess & { request?: { id: string; action: string; amount: number; via: string } }) | null;
  /** Olay kaydının parasal etkisi ve onay kaydı. */
  event: { amount: number | null; approvalId: string | null };
  host: OpsHost;
}

export const POS4_COMMANDS = new Set(['TREAT', 'UNTREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT', 'REMOVE_DISCOUNT', 'SERVICE_CHARGE', 'PRICE_OVERRIDE', 'CANCEL_TICKET', 'MOVE_TABLE', 'MERGE', 'UNDO_MERGE', 'MOVE_LINES']);
/** İki adisyonu birden değiştiren komutlar: satır kilitleri sıralı alınır. */
export const TWO_TICKET_COMMANDS = new Set(['MERGE', 'UNDO_MERGE', 'MOVE_LINES']);

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const NO_LOCK = { lockMembershipId: null, lockName: null, lockTerminalId: null, lockTerminalName: null, lockSince: null, lockExpiresAt: null };
const tl = (k: number) => `${(k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;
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
  if (env.live.some((l) => l.id === lineId)) throw bad('POS_LINE_CHILD', 'Seçenek satırı ayrıca değiştirilemez; kalemi seçin.');
  throw bad('POS_LINE_NOT_FOUND', 'Kalem bulunamadı.');
}

// ---- Sebep ----

export async function reasonOptions(tx: Tx, businessId: string, kind: ReasonKind): Promise<ReasonOption[]> {
  const rows = await tx.posReason.findMany({ where: { businessId, kind, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  return rows.length ? rows.map((r) => ({ id: r.id, name: r.name, needsNote: r.needsNote })) : defaultReasonOptions(kind);
}

/** Sebep listeden seçilmeli; ayar ya da sebep ("Diğer") açıklama isteyebilir: 422 NOTE_REQUIRED. */
async function takeReason(env: OpsEnv, kind: ReasonKind, opts: { optional?: boolean; fallback?: string } = {}): Promise<{ reason: string | null; note: string | null }> {
  const note = env.dto.reasonNote?.trim() || null;
  const raw = env.dto.reason?.trim() || opts.fallback || '';
  if (!raw) {
    if (opts.optional) return { reason: null, note };
    const options = await reasonOptions(env.tx, env.ctx.businessId, kind);
    throw bad('POS_REASON_REQUIRED', 'Sebep seçin.', { kind, options });
  }
  const options = await reasonOptions(env.tx, env.ctx.businessId, kind);
  const hit = options.find((o) => o.name.toLocaleLowerCase('tr-TR') === raw.toLocaleLowerCase('tr-TR'));
  if (!hit && !opts.fallback) throw bad('POS_REASON_INVALID', 'Sebep listede yok; listeden seçin.', { kind, options });
  if (!note && (env.settings[NOTE_SETTING[kind]] || hit?.needsNote)) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'NOTE_REQUIRED', kind, message: hit?.needsNote ? `"${hit.name}" seçildiğinde açıklama yazın.` : 'Bu işlemde açıklama zorunlu.' });
  }
  return { reason: hit?.name ?? raw, note };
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

/** Bu işlemi onaylayabilecek kişiler (PIN'i olan, POS_APPROVE ve işlemin yetkisi olan; kendisi hariç). */
export async function approversFor(tx: Tx, ctx: StaffCtx, permission: string) {
  const pins = await tx.posStaffPin.findMany({ select: { membershipId: true } });
  if (!pins.length) return [];
  const members = await membersWithAccess(tx, ctx.accountId, { ids: pins.map((p) => p.membershipId) });
  return members
    .filter((m) => m.membershipId !== ctx.membershipId && m.access.coversBranch('POS_APPROVE', branchOf(ctx)) && m.access.coversBranch(permission, branchOf(ctx)))
    .map((m) => ({ membershipId: m.membershipId, name: m.fullName }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

interface GateInput {
  action: ApprovalAction | 'MOVE_TABLE' | 'MERGE' | 'MOVE_LINES';
  amount: number;
  percent?: number;
  summary: string;
}

/**
 * İşlemi tartar. Onay gerekmezse null; gerekip onaylayan yoksa 403
 * POS_APPROVAL_REQUIRED (sebepler, açıklamalar, onaylayabilecekler); onaylayan
 * varsa onay kaydını yazar ve kimliğini döner.
 */
async function gate(env: OpsEnv, i: GateInput): Promise<string | null> {
  const { tx, ctx } = env;
  const permission = ACTION_PERMISSION[i.action];
  const hasPermission = ctx.access.coversBranch(permission, branchOf(ctx));
  const isApprover = ctx.access.coversBranch('POS_APPROVE', branchOf(ctx));
  const isRuleAction = i.action !== 'MOVE_TABLE' && i.action !== 'MERGE' && i.action !== 'MOVE_LINES';
  let limit: RoleLimitValues | null = null;
  let rule: { enabled: boolean; threshold: number } | null = null;
  let usedToday: { amount: number; count: number } | undefined;
  if (isRuleAction && !isApprover) {
    limit = await tx.posRoleLimit.findUnique({ where: { businessId_roleId: { businessId: ctx.businessId, roleId: ctx.access.roleId } } });
    rule = await tx.posApprovalRule.findUnique({ where: { businessId_action: { businessId: ctx.businessId, action: i.action } } });
    const policy = await tx.posRemotePolicy.findUnique({ where: { branchId: ctx.branchId } });
    const override = (policy?.settings as unknown as import('./remote-policy').RemotePolicyDto | undefined)?.rules.find(r => r.action === i.action);
    if (override) rule = override;
    const types = DAILY_EVENT_TYPES[i.action as ApprovalAction];
    if (types && limit) {
      const branch = await tx.branch.findUnique({ where: { id: ctx.branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
      const since = startOfDay(branch?.timezone ?? branch?.business.timezone ?? 'Europe/Istanbul', env.now);
      const agg = await tx.posTicketEvent.aggregate({ where: { membershipId: ctx.membershipId, type: { in: types }, createdAt: { gte: since } }, _sum: { amount: true }, _count: { _all: true } });
      usedToday = { amount: agg._sum.amount ?? 0, count: agg._count._all };
    }
  }
  const d = decide({ action: i.action, amount: i.amount, percent: i.percent, hasPermission, isApprover, limit, usedToday, rule });
  const request = env.approver?.request;
  if (request && (request.action !== i.action || request.amount !== i.amount)) throw new ConflictException({ code: 'targets_changed', message: 'İşlem değişti.' });
  if (!d.required && !request) return null;
  const label = isRuleAction ? APPROVAL_ACTION_LABEL[i.action as ApprovalAction] : { MOVE_TABLE: 'Masa taşıma', MERGE: 'Birleştirme', MOVE_LINES: 'Ürün taşıma' }[i.action as 'MOVE_TABLE'];
  const a = env.approver;
  if (!a) {
    throw new ForbiddenException({
      statusCode: 403,
      code: 'POS_APPROVAL_REQUIRED',
      message: `${label} için yönetici onayı gerekli.`,
      action: i.action,
      actionLabel: label,
      summary: i.summary,
      percent: i.percent,
      amount: i.amount,
      reasons: d.reasons,
      details: d.details,
      approvers: await approversFor(tx, ctx, permission),
    });
  }
  if (a.membershipId === ctx.membershipId) throw bad('POS_APPROVER_SELF', 'Kendi işleminizi onaylayamazsınız.');
  if (!a.access.coversBranch('POS_APPROVE', branchOf(ctx)) || !a.access.coversBranch(permission, branchOf(ctx))) {
    throw new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_INVALID', message: `${a.fullName} bu işlemi onaylayamaz.` });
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
    },
  });
  await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.approval_granted', entityType: 'PosTicket', entityId: env.t.id, meta: { action: i.action, amount: i.amount, approver: a.fullName, number: env.t.number } });
  env.event.approvalId = approval.id;
  return approval.id;
}

// ---- Satır işlemleri ----

/** Kalemin `qty` adedini ayrı kaleme ayırır (alt satırlarıyla); ayrılan yeni kalemi döner. */
async function splitLine(env: OpsEnv, line: LineRow, qty: number): Promise<LineRow> {
  const total = Number(line.quantity);
  if (!isValidQuantity(qty) || qty >= total) throw bad('POS_QUANTITY_INVALID', `Adet 0 ile ${total} arasında olmalı.`);
  const rows = subtree(env.live, line.id);
  const ratio = qty / total;
  const idMap = new Map<string, string>();
  let created: LineRow | null = null;
  for (const r of rows) {
    const q = roundQty(Number(r.quantity) * ratio);
    const { id: _id, updatedAt: _u, ...rest } = r;
    const splitAmount = r.discountType === 'AMOUNT' && r.discountValue ? Math.round(r.discountValue * ratio) : r.discountValue;
    const row = await env.tx.posTicketLine.create({
      data: {
        ...rest,
        unitQuantity: r.unitQuantity,
        parentLineId: r.parentLineId ? (idMap.get(r.parentLineId) ?? null) : null,
        quantity: new Prisma.Decimal(q),
        total: lineTotal(r.unitPrice, q),
        discountValue: splitAmount,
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
    await env.tx.posTicketLine.update({ where: { id: line.id }, data: { discountValue: line.discountValue - Math.round(line.discountValue * ratio) } });
  }
  return created!;
}

async function treat(env: OpsEnv) {
  const { tx, ctx, dto } = env;
  let line = topLine(env, dto.lineId);
  if (line.treat) throw bad('POS_ALREADY_TREAT', 'Bu kalem zaten ikram.');
  const r = await takeReason(env, 'TREAT');
  const qty = dto.quantity !== undefined && dto.quantity < Number(line.quantity) ? dto.quantity : Number(line.quantity);
  paidGuard(line, qty);
  const amount = Math.round((grossOf(subtree(env.live, line.id)) * qty) / Number(line.quantity));
  await gate(env, { action: 'TREAT', amount, summary: `İkram: ${qty} × ${line.name} (${tl(amount)}) · ${r.reason}` });
  if (qty < Number(line.quantity)) line = await splitLine(env, line, qty);
  await tx.posTicketLine.update({ where: { id: line.id }, data: { treat: true, treatReason: r.reason, treatNote: r.note, treatedByName: ctx.staffName, discountType: null, discountValue: null, discountName: null, discountReason: null, discountId: null, discountByName: null } });
  env.event.amount = amount;
  return { lineId: line.id, name: line.name, quantity: qty, amount, reason: r.reason, ...(r.note ? { note: r.note } : {}) };
}

async function untreat(env: OpsEnv) {
  const line = topLine(env, env.dto.lineId);
  if (!line.treat) throw bad('POS_NOT_TREAT', 'Bu kalem ikram değil.');
  // İkramı kaldırmak müşteri aleyhine değildir; yalnız ikram yetkisi (yoksa yerinde onay) ister.
  await gate(env, { action: 'TREAT', amount: 0, summary: `İkram kaldırıldı: ${line.name}` });
  await env.tx.posTicketLine.update({ where: { id: line.id }, data: { treat: false, treatReason: null, treatNote: null, treatedByName: null } });
  return { lineId: line.id, name: line.name, from: { reason: line.treatReason, by: line.treatedByName } };
}

async function voidLine(env: OpsEnv, waste: boolean) {
  const { tx, ctx, dto, now } = env;
  let line = topLine(env, dto.lineId);
  const draft = isDraft(line, env.t, ctx.membershipId);
  const qty = dto.quantity !== undefined && dto.quantity < Number(line.quantity) ? dto.quantity : Number(line.quantity);
  if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', 'Adet geçersiz.');
  paidGuard(line, qty);
  // Taslak kalemi iptal etmek sebepsiz ve onaysızdır (gönderilmeden çıkarıldı); zayi her zaman kayıtlıdır.
  const kind: ReasonKind = waste ? 'WASTE' : 'VOID';
  const r = !waste && draft ? await takeReason(env, kind, { optional: true }) : await takeReason(env, kind);
  const amount = Math.round((grossOf(subtree(env.live, line.id)) * qty) / Number(line.quantity));
  if (waste || !draft) await gate(env, { action: waste ? 'WASTE' : 'LINE_VOID', amount, summary: `${waste ? 'Zayi' : 'İptal'}: ${qty} × ${line.name} (${tl(amount)}) · ${r.reason ?? ''}` });
  if (qty < Number(line.quantity)) {
    line = await splitLine(env, line, qty);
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
  return { lineId: line.id, name: line.name, quantity: qty, amount, kind: removeKind, ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { note: r.note } : {}) };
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

async function discount(env: OpsEnv) {
  const { tx, ctx, dto } = env;
  const policy = await opsPolicy(tx, ctx.businessId);
  let type: string;
  let value: number;
  let name: string | null = null;
  let discountId: string | null = null;
  const forLine = !!dto.lineId;
  if (dto.discountId) {
    const d = await tx.posDiscount.findFirst({ where: { id: dto.discountId, businessId: ctx.businessId, archivedAt: null } });
    if (!d) throw bad('POS_DISCOUNT_NOT_FOUND', 'İndirim türü bulunamadı.');
    if ((d.scope === 'LINE' && !forLine) || (d.scope === 'TICKET' && forLine)) throw bad('POS_DISCOUNT_SCOPE', d.scope === 'LINE' ? 'Bu indirim yalnız kaleme uygulanır.' : 'Bu indirim yalnız adisyona uygulanır.');
    type = d.type;
    value = d.value;
    name = d.name;
    discountId = d.id;
  } else {
    if (!dto.discountType || !dto.discountValue) throw bad('POS_COMMAND_INVALID', 'İndirim türünü ve değerini girin.');
    if (policy.onlyDefinedDiscounts) throw bad('POS_DISCOUNT_DEFINED_ONLY', 'Yalnız tanımlı indirimler uygulanabilir.');
    type = dto.discountType;
    value = dto.discountValue;
    if (type === 'PERCENT') {
      if (value > 10_000) throw bad('POS_DISCOUNT_INVALID', 'Yüzde 100\'den büyük olamaz.');
      if (policy.allowedDiscountRates.length && (value % 100 !== 0 || !policy.allowedDiscountRates.includes(value / 100))) {
        throw bad('POS_DISCOUNT_RATE_NOT_ALLOWED', `İzin verilen oranlar: ${policy.allowedDiscountRates.map((x) => `%${x}`).join(', ')}.`, { allowed: policy.allowedDiscountRates });
      }
    }
  }
  // POS-5: sadakat ödemesi alınmış adisyonda elle indirim yapılmaz (Kardo: sadakat ve elle indirim birlikte olmaz).
  if (livePayments(env.t).some((p) => p.kind === 'LOYALTY')) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_WITH_DISCOUNT', message: 'Sadakat puanıyla ödeme alınmış adisyonda elle indirim yapılamaz; önce sadakat ödemesini silin.' });
  }
  const r = await takeReason(env, 'DISCOUNT', name ? { fallback: name } : {});
  let base: number;
  let line: LineRow | null = null;
  if (forLine) {
    line = topLine(env, dto.lineId);
    if (line.treat) throw bad('POS_LINE_TREAT', 'İkram kaleme indirim yapılamaz.');
    paidGuard(line, Number(line.quantity));
    base = grossOf(subtree(env.live, line.id));
  } else {
    // Taban: kalem indirimleri ve otomatik promosyonlardan sonra (fiyatlamadaki sırayla aynı).
    const p = priceTicket(env.live.map((l) => ({ ...l, quantity: Number(l.quantity), promoAmount: l.parentLineId ? 0 : l.promoDiscount })), { promoAmount: env.t.promoDiscount });
    base = p.total;
  }
  const amount = discountAmount(base, type, value);
  if (amount <= 0) throw bad('POS_DISCOUNT_INVALID', 'İndirim tutarı sıfır.');
  const percent = percentOf(amount, base);
  const label = type === 'PERCENT' ? `%${(value / 100).toLocaleString('tr-TR')}` : tl(value);
  await gate(env, { action: 'DISCOUNT', amount, percent, summary: `${forLine ? `Kalem indirimi: ${line!.name}` : 'Adisyon indirimi'} ${label} (${tl(amount)}) · ${r.reason ?? ''}` });
  const fields = { discountType: type, discountValue: value, discountName: name, discountReason: r.reason, discountId, discountByName: ctx.staffName };
  const from = line ? { type: line.discountType, value: line.discountValue, name: line.discountName } : { type: env.t.discountType, value: env.t.discountValue, name: env.t.discountName };
  if (line) await tx.posTicketLine.update({ where: { id: line.id }, data: fields });
  else Object.assign(env.ticketData, fields);
  env.event.amount = amount;
  return { ...(line ? { lineId: line.id, name: line.name } : { scope: 'TICKET' }), type, value, amount, percent, ...(name ? { discountName: name } : {}), reason: r.reason, ...(r.note ? { note: r.note } : {}), ...(from.type ? { from } : {}) };
}

async function removeDiscount(env: OpsEnv) {
  const { tx, dto } = env;
  const clear = { discountType: null, discountValue: null, discountName: null, discountReason: null, discountId: null, discountByName: null };
  if (dto.lineId) {
    const line = topLine(env, dto.lineId);
    if (!line.discountType) throw bad('POS_NO_DISCOUNT', 'Bu kalemde indirim yok.');
    await tx.posTicketLine.update({ where: { id: line.id }, data: clear });
    return { lineId: line.id, name: line.name, from: { type: line.discountType, value: line.discountValue, name: line.discountName, reason: line.discountReason, by: line.discountByName } };
  }
  if (!env.t.discountType) throw bad('POS_NO_DISCOUNT', 'Adisyonda indirim yok.');
  Object.assign(env.ticketData, clear);
  return { scope: 'TICKET', from: { type: env.t.discountType, value: env.t.discountValue, name: env.t.discountName, reason: env.t.discountReason, by: env.t.discountByName } };
}

async function serviceCharge(env: OpsEnv) {
  const { tx, ctx, dto, t } = env;
  if (dto.serviceCharge === 'APPLY') {
    const p = await opsPolicy(tx, ctx.businessId);
    if (p.serviceChargeType === 'NONE' || !p.serviceChargeValue) throw bad('POS_SERVICE_CHARGE_OFF', 'İşletmede servis ücreti tanımlı değil.');
    Object.assign(env.ticketData, { serviceChargeType: p.serviceChargeType, serviceChargeValue: p.serviceChargeValue, serviceChargeRemoved: false });
    return { action: 'APPLY', type: p.serviceChargeType, value: p.serviceChargeValue };
  }
  if (dto.serviceCharge !== 'REMOVE') throw bad('POS_COMMAND_INVALID', 'Uygula ya da kaldır seçin.');
  if (!t.serviceChargeType) throw bad('POS_NO_SERVICE_CHARGE', 'Adisyonda servis ücreti yok.');
  const amount = t.serviceChargeTotal;
  const r = await takeReason(env, 'DISCOUNT');
  await gate(env, { action: 'DISCOUNT', amount, summary: `Servis ücreti kaldırıldı (${tl(amount)}) · ${r.reason}` });
  Object.assign(env.ticketData, { serviceChargeType: null, serviceChargeValue: null, serviceChargeRemoved: true });
  env.event.amount = amount;
  return { action: 'REMOVE', amount, from: { type: t.serviceChargeType, value: t.serviceChargeValue }, reason: r.reason, ...(r.note ? { note: r.note } : {}) };
}

async function priceOverride(env: OpsEnv) {
  const { tx, ctx, dto } = env;
  const line = topLine(env, dto.lineId);
  if (line.kind === 'SET') throw bad('POS_PRICE_SET', 'Menü ürününün fiyatı değiştirilemez.');
  if (dto.unitPrice === undefined) throw bad('POS_COMMAND_INVALID', 'Yeni fiyatı girin.');
  if (dto.unitPrice === line.unitPrice) throw bad('POS_PRICE_SAME', 'Fiyat aynı.');
  paidGuard(line, Number(line.quantity));
  const r = await takeReason(env, 'PRICE');
  const qty = Number(line.quantity);
  const drop = dto.unitPrice < line.unitPrice ? lineTotal(line.unitPrice, qty) - lineTotal(dto.unitPrice, qty) : 0;
  const percent = drop ? percentOf(line.unitPrice - dto.unitPrice, line.unitPrice) : 0;
  await gate(env, { action: 'PRICE_DROP', amount: drop, percent, summary: `Fiyat: ${line.name} ${tl(line.unitPrice)} → ${tl(dto.unitPrice)} · ${r.reason}` });
  await tx.posTicketLine.update({ where: { id: line.id }, data: { unitPrice: dto.unitPrice, total: lineTotal(dto.unitPrice, qty), listUnitPrice: line.listUnitPrice ?? line.unitPrice, priceReason: r.reason } });
  env.event.amount = drop || null;
  // 38. aşamanın "fiyat değişiklikleri" raporuna (kalem bazında, sebep ve değiştirenle).
  await recordPriceChanges(tx, { accountId: ctx.accountId, businessId: ctx.businessId }, [
    { externalId: `pos-line:${line.id}:${env.dto.clientOpId}`, productName: line.name, productCode: line.code, category: line.categoryName, oldPrice: line.unitPrice, newPrice: dto.unitPrice, reason: [r.reason, r.note].filter(Boolean).join(' · ') || null, changedById: ctx.membershipId, changedByName: ctx.staffName, changedAt: env.now, branchId: ctx.branchId },
  ]);
  return { lineId: line.id, name: line.name, from: line.unitPrice, to: dto.unitPrice, listUnitPrice: line.listUnitPrice ?? line.unitPrice, quantity: qty, amount: drop, reason: r.reason, ...(r.note ? { note: r.note } : {}) };
}

async function cancelTicket(env: OpsEnv) {
  const { ctx, t, now } = env;
  // POS-5: başarılı ya da bekleyen ödeme (silinen ve geçmeyen ödeme sayılmaz).
  if (livePayments(t).length) throw new ConflictException({ statusCode: 409, code: 'POS_TICKET_PAID', message: 'Ödemesi alınmış adisyon iptal edilemez; önce ödemeyi silin ya da kapanınca iade edin.' });
  const allDraft = env.top.every((l) => isDraft(l, t, ctx.membershipId));
  const r = allDraft ? await takeReason(env, 'CANCEL', { optional: true }) : await takeReason(env, 'CANCEL');
  const amount = t.total;
  if (!allDraft) await gate(env, { action: 'TICKET_CANCEL', amount, summary: `Adisyon iptali #${t.number} (${tl(amount)}) · ${r.reason}` });
  Object.assign(env.ticketData, { status: 'CANCELLED', closedAt: now, closedByName: ctx.staffName, cancelReason: r.reason, cancelNote: r.note, cancelledByName: ctx.staffName, billRequestedAt: null, payingAt: null, ...NO_LOCK });
  // Kalemler adisyonda kalır: satış kaydı "iptal" olarak ürünleriyle görünür. Kalan adet sayaçları geri döner.
  for (const l of env.top) if (l.menuItemId) await env.host.consume(env.tx, ctx, l.menuItemId, l.name, -Number(l.quantity), env.effects);
  env.event.amount = allDraft ? null : amount;
  env.effects.floor = !!t.tableId;
  return { amount, ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { note: r.note } : {}), lines: env.top.length };
}

// ---- Masa ve adisyonlar arası ----

async function tableLock(tx: Tx, ids: (string | null | undefined)[]) {
  for (const id of [...new Set(ids.filter((x): x is string => !!x))].sort()) {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-table:${id}`}, 0))`);
  }
}

async function loadTable(tx: Tx, ctx: StaffCtx, tableId: string) {
  const row = await tx.posTable.findUnique({ where: { id: tableId }, select: { id: true, name: true, branchId: true, archivedAt: true, area: { select: { archivedAt: true, name: true } } } });
  if (!row || row.branchId !== ctx.branchId || row.archivedAt || row.area.archivedAt) throw bad('POS_TABLE_NOT_FOUND', 'Masa bulunamadı.');
  return row;
}

async function moveTable(env: OpsEnv) {
  const { tx, ctx, t, dto } = env;
  if (!dto.tableId) throw bad('POS_COMMAND_INVALID', 'Hedef masayı seçin.');
  if (dto.tableId === t.tableId) throw bad('POS_TABLE_SAME', 'Adisyon zaten bu masada.');
  if (!env.settings.tableSales) throw bad('POS_TABLE_SALES_OFF', 'Bu terminalde masalı satış kapalı.');
  await gate(env, { action: 'MOVE_TABLE', amount: 0, summary: `Masa taşıma #${t.number}` });
  await tableLock(tx, [t.tableId, dto.tableId]);
  const target = await loadTable(tx, ctx, dto.tableId);
  const open = await tx.posTicket.findMany({ where: { tableId: target.id, status: 'OPEN', id: { not: t.id } }, select: { id: true, number: true, total: true } });
  if (open.length && !env.settings.multiTicket) {
    throw new ConflictException({ statusCode: 409, code: 'TABLE_OCCUPIED', message: `${target.name} masasında açık adisyon var (#${open[0].number}); birleştirmeyi seçebilirsiniz.`, tickets: open });
  }
  await tx.posTable.update({ where: { id: target.id }, data: { dirtyAt: null } });
  Object.assign(env.ticketData, { tableId: target.id, orderType: 'DINE_IN' });
  env.effects.floor = true;
  return { from: t.tableId ? { tableId: t.tableId, name: t.table?.name ?? null } : null, to: { tableId: target.id, name: target.name, areaName: target.area.name } };
}

/** Hedef adisyonu yükler ve düzenlenebilir mi bakar (açık, aynı şube, başkasının kirasında değil). */
async function loadTarget(env: OpsEnv, id: string) {
  if (id === env.t.id) throw bad('POS_TARGET_SAME', 'Hedef aynı adisyon.');
  const target = await env.host.load(env.tx, env.ctx, id);
  if (target.status !== 'OPEN') throw new ConflictException({ statusCode: 409, code: 'TICKET_CLOSED', message: `#${target.number} adisyonu kapanmış.` });
  const held = lockOf(target, env.now.getTime());
  if (held && held.membershipId !== env.ctx.membershipId) throw env.host.lockedError(target, held);
  return target;
}

async function merge(env: OpsEnv) {
  const { tx, ctx, t, dto, now } = env;
  if (!dto.targetTicketId) throw bad('POS_COMMAND_INVALID', 'Birleştirilecek adisyonu seçin.');
  const target = await loadTarget(env, dto.targetTicketId);
  if (livePayments(t).length) throw new ConflictException({ statusCode: 409, code: 'POS_TICKET_PAID', message: 'Ödemesi alınmış adisyon birleştirilemez.' });
  if (t.discountType) throw new ConflictException({ statusCode: 409, code: 'POS_MERGE_DISCOUNT', message: 'Önce bu adisyonun indirimini kaldırın (birleşen adisyonda hedefin indirimi geçerlidir).' });
  await gate(env, { action: 'MERGE', amount: 0, summary: `Birleştirme #${t.number} → #${target.number}` });
  await tableLock(tx, [t.tableId, target.tableId]);
  const lineIds = t.lines.map((l) => l.id);
  const offset = target.lines.length;
  for (const l of t.lines) await tx.posTicketLine.update({ where: { id: l.id }, data: { ticketId: target.id, sortOrder: offset + l.sortOrder } });
  const guestCount = t.guestCount || target.guestCount ? (t.guestCount ?? 0) + (target.guestCount ?? 0) : null;
  const from = { ticketId: t.id, number: t.number, tableId: t.tableId, tableName: t.table?.name ?? null, guestCount: t.guestCount, total: t.total };
  const other = await env.host.commitOther(tx, ctx, target.id, { guestCount, lastOrderAt: t.lastOrderAt && (!target.lastOrderAt || t.lastOrderAt > target.lastOrderAt) ? t.lastOrderAt : undefined }, {
    clientOpId: null,
    type: 'MERGE_IN',
    payload: { from, lineIds, guestCountBefore: target.guestCount },
    approvalId: env.event.approvalId,
  });
  env.effects.others.push(other);
  Object.assign(env.ticketData, { status: 'MERGED', mergedIntoId: target.id, closedAt: now, closedByName: ctx.staffName, billRequestedAt: null, payingAt: null, ...NO_LOCK });
  env.effects.floor = true;
  return { into: { ticketId: target.id, number: target.number, tableId: target.tableId, tableName: target.table?.name ?? null }, lineIds, guestCountBefore: target.guestCount, from };
}

/** Birleştirmeyi geri al: komut hedef (birleşen) adisyona gelir, `targetTicketId` kapanan adisyondur. */
async function undoMerge(env: OpsEnv) {
  const { tx, ctx, t, dto, now } = env;
  if (!dto.targetTicketId) throw bad('POS_COMMAND_INVALID', 'Geri alınacak birleştirmeyi seçin.');
  const source = await env.host.load(tx, ctx, dto.targetTicketId);
  if (source.status !== 'MERGED' || source.mergedIntoId !== t.id) throw bad('POS_UNDO_INVALID', 'Bu adisyon buraya birleştirilmemiş.');
  if (!source.closedAt || now.getTime() - source.closedAt.getTime() > MERGE_UNDO_MS) throw new ConflictException({ statusCode: 409, code: 'POS_UNDO_EXPIRED', message: `Birleştirme ${MERGE_UNDO_MS / 60_000} dakika içinde geri alınabilir.` });
  const ev = await tx.posTicketEvent.findFirst({ where: { ticketId: source.id, type: 'MERGE' }, orderBy: { createdAt: 'desc' } });
  const p = (ev?.payload ?? {}) as { lineIds?: string[]; guestCountBefore?: number | null; from?: { tableId?: string | null; guestCount?: number | null } };
  const ids = p.lineIds ?? [];
  const here = t.lines.filter((l) => ids.includes(l.id));
  if (!ids.length || here.length !== ids.length) throw new ConflictException({ statusCode: 409, code: 'POS_UNDO_STALE', message: 'Birleştirmeden sonra ürünler taşındı; geri alınamaz.' });
  await gate(env, { action: 'MERGE', amount: 0, summary: `Birleştirme geri alındı #${source.number} ← #${t.number}` });
  await tableLock(tx, [t.tableId, source.tableId]);
  if (source.tableId && source.tableId !== t.tableId) {
    const busy = await tx.posTicket.count({ where: { tableId: source.tableId, status: 'OPEN' } });
    if (busy && !env.settings.multiTicket) throw new ConflictException({ statusCode: 409, code: 'TABLE_OCCUPIED', message: 'Eski masada yeni bir adisyon açılmış; geri alınamaz.' });
  }
  await tx.posTicketLine.updateMany({ where: { id: { in: ids } }, data: { ticketId: source.id } });
  const other = await env.host.commitOther(tx, ctx, source.id, { status: 'OPEN', mergedIntoId: null, closedAt: null, closedByName: null }, { clientOpId: null, type: 'UNMERGE', payload: { from: { ticketId: t.id, number: t.number }, lineIds: ids }, approvalId: env.event.approvalId });
  env.effects.others.push(other);
  if (p.guestCountBefore !== undefined) env.ticketData.guestCount = p.guestCountBefore;
  env.effects.floor = true;
  return { restored: { ticketId: source.id, number: source.number, tableId: source.tableId }, lineIds: ids };
}

async function moveLines(env: OpsEnv) {
  const { tx, ctx, t, dto, now } = env;
  const picks = dto.lines ?? [];
  if (!picks.length) throw bad('POS_COMMAND_INVALID', 'Taşınacak ürünleri seçin.');
  // Hedef: adisyon ya da masa (boşsa yeni adisyon açılır; birden çok açık adisyonda seçim istenir).
  let targetId = dto.targetTicketId ?? null;
  let created = false;
  await gate(env, { action: 'MOVE_LINES', amount: 0, summary: `Ürün taşıma #${t.number}` });
  if (!targetId) {
    if (!dto.tableId) throw bad('POS_COMMAND_INVALID', 'Hedef masayı ya da adisyonu seçin.');
    await tableLock(tx, [t.tableId, dto.tableId]);
    const table = await loadTable(tx, ctx, dto.tableId);
    const open = await tx.posTicket.findMany({ where: { tableId: table.id, status: 'OPEN', id: { not: t.id } }, select: { id: true, number: true, customerName: true, total: true }, orderBy: { openedAt: 'asc' } });
    if (open.length > 1) throw new ConflictException({ statusCode: 409, code: 'POS_TARGET_AMBIGUOUS', message: `${table.name} masasında birden çok adisyon var; adisyonu seçin.`, tickets: open });
    if (open.length === 1) targetId = open[0].id;
    else {
      targetId = await env.host.createTableTicket(tx, ctx, table.id);
      created = true;
    }
  }
  const target = await loadTarget(env, targetId);
  const moved: { lineId: string; name: string; quantity: number }[] = [];
  let order = target.lines.length;
  for (const pick of picks) {
    let line = topLine(env, pick.lineId);
    const qty = pick.quantity !== undefined && pick.quantity < Number(line.quantity) ? pick.quantity : Number(line.quantity);
    paidGuard(line, qty);
    if (qty < Number(line.quantity)) {
      line = await splitLine(env, line, qty);
      env.live.push(...(await tx.posTicketLine.findMany({ where: { ticketId: t.id, removedAt: null, id: { notIn: env.live.map((l) => l.id) } } })));
    }
    const rows = subtree(env.live, line.id);
    for (const r of rows) await tx.posTicketLine.update({ where: { id: r.id }, data: { ticketId: target.id, sortOrder: order++ } });
    env.live = env.live.filter((l) => !rows.includes(l));
    env.top = env.top.filter((l) => l.id !== line.id && l.id !== pick.lineId) as LineRow[];
    moved.push({ lineId: line.id, name: line.name, quantity: qty });
  }
  // Kaynakta ürün kalmadıysa adisyon hedefe karışmış sayılır (kaldırılan kalemlerin izi de taşınır).
  const remaining = await tx.posTicketLine.count({ where: { ticketId: t.id, removedAt: null } });
  let emptied = false;
  if (!remaining) {
    await tx.posTicketLine.updateMany({ where: { ticketId: t.id }, data: { ticketId: target.id } });
    Object.assign(env.ticketData, { status: 'MERGED', mergedIntoId: target.id, closedAt: now, closedByName: ctx.staffName, billRequestedAt: null, payingAt: null, ...NO_LOCK });
    emptied = true;
  }
  const other = await env.host.commitOther(tx, ctx, target.id, { lastOrderAt: now }, { clientOpId: null, type: 'MOVE_LINES_IN', payload: { from: { ticketId: t.id, number: t.number, tableId: t.tableId }, lines: moved }, approvalId: env.event.approvalId });
  env.effects.others.push(other);
  env.effects.floor = true;
  return { to: { ticketId: target.id, number: target.number, tableId: target.tableId, tableName: target.table?.name ?? null, created }, lines: moved, ...(emptied ? { emptied: true } : {}) };
}

/** POS-4 komutunu uygular; olay günlüğü kaydının gövdesini döner. */
export async function runOp(env: OpsEnv): Promise<Record<string, unknown>> {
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
    default:
      throw bad('POS_COMMAND_INVALID', 'Bilinmeyen komut.');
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
      message: open > 0 ? `${line.name}: ${paid} adedin ödemesi alınmış; en çok ${open} adet değiştirilebilir.` : `${line.name} ödendi; değiştirmek için önce ödemesini silin.`,
    });
  }
}

export { gate, takeReason, tl };
