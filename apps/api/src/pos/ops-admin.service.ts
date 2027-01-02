/**
 * POS-4: işlem kuralları (panel, POS_MANAGE işletme kapsamında) ve satış
 * ekranının işlem verisi (terminal). Panel: sebep listeleri, indirim türleri,
 * servis ücreti ve izinli indirim oranları, onay kuralları, rol limitleri,
 * işlem günlüğü ("şüpheli işlemler"). Terminal: sebepler, indirim türleri,
 * kurallar ve giriş yapan kişinin işlem yetkileri; onaylayabilecek kişiler.
 */
import { canSell, closedPayButtons, effectiveSettings, isRole, readOffline } from './settings';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';

import { Prisma, type PosDiscount, type PosOpsPolicy, type PosPromotion } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed, changeRows, rowsOf, type ChangeRow } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { eventPayloadFor, seesCost } from '../stock/cost-access';
import { actorName, ensureWasteReasons } from '../stock/stock-common';
import { DEFAULT_WASTE_REASONS } from '../stock/stock';
import { cashLimits } from './cash-limit';
import { PosEventsService } from './events.service';
import type { RemotePolicyDto } from './remote-policy';
import { ACTION_PERMISSION, APPROVAL_ACTION_LABEL, APPROVAL_ACTIONS, ApprovalAction, CHARGE_RECORD, DAILY_EVENT_TYPES, defaultReasonOptions, MERGE_UNDO_MS, MOVE_UNDO_MS, PAYMENT_ABANDONED, REASON_KIND_LABEL, REASON_KINDS, ReasonKind, UNDO_REMOVE_BUTTON_SECONDS, UNDO_REMOVE_MS } from './ops-policy';
import { CreateDiscountDto, CreatePromotionDto, UpdatePromotionDto, CreateReasonDto, OpsLogQueryDto, PutLimitsDto, PutMemberLimitDto, PutPolicyDto, PutRulesDto, UpdateDiscountDto, UpdateReasonDto } from './ops.dto';
import type { StaffCtx } from './pos-auth.service';
import { canApproveHere } from './pin-check';
import { readReasonSuggestions, REASON_DAYS } from './reason-suggestions';
import { limitedStaff, limitFor, limitValues, memberLimitsView, saveMemberLimit } from './member-limits';
import { approverPool, approversFor, canApprove, dailyUse, opsPolicy, pinHolders, reasonOptions } from './ticket-ops';
import { resolveRule, suspiciousFlags } from './approvals';
import { readableBranches } from './readable-branches';
import { assertRefundRuleKept, refundRuleOwnerOnly, secondApprovals } from './refund-rule';
import { I18nError, mergeI18n } from './catalog-extras';
import { branchStaff } from './discount-staff';
import { type CategoryRate, categoryRatesOf } from './discount-scope';
import { assertCouponFree, checkPromoScope, couponClash, promoApp, promoData, promotionRows } from './promo-admin';
import { methodRestricted } from './payment-methods.service';
import { autoPromotions } from './promo-ops';
import { maskCustomer } from '../sales/customer-ref';
import { tmsg } from '../i18n/msg';
import { escapeLike, foldTr } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

/** Günlükte gösterilen işlem türleri. */
export const OPS_EVENT_TYPES = ['TREAT', 'UNTREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT', 'REMOVE_DISCOUNT', 'SERVICE_CHARGE', 'PRICE_OVERRIDE', 'CANCEL_TICKET', 'MOVE_TABLE', 'MERGE', 'UNDO_MERGE', 'MOVE_LINES', 'TAKEOVER', 'UNDO_REMOVE', 'UNDO_MOVE'] as const;
export const OPS_EVENT_LABEL: Record<(typeof OPS_EVENT_TYPES)[number], string> = {
  TREAT: 'İkram',
  UNTREAT: 'İkram kaldırıldı',
  VOID_LINE: 'Kalem iptali',
  WASTE_LINE: 'Zayi',
  DISCOUNT: 'İndirim',
  REMOVE_DISCOUNT: 'İndirim kaldırıldı',
  SERVICE_CHARGE: 'Servis ücreti',
  PRICE_OVERRIDE: 'Fiyat değişikliği',
  CANCEL_TICKET: 'Adisyon iptali',
  MOVE_TABLE: 'Masa taşıma',
  MERGE: 'Birleştirme',
  UNDO_MERGE: 'Birleştirme geri alındı',
  MOVE_LINES: 'Ürün taşıma',
  TAKEOVER: 'Adisyon devralındı',
  // POS-4b
  UNDO_REMOVE: 'Silme geri alındı',
  UNDO_MOVE: 'Taşıma geri alındı',
};

/** POS-4b: zayi nedenleri stoktaki zayi nedenleriyle tek liste (stok ekranından da düzenlenir). */
const REASON_SOURCES = { WASTE: 'STOCK' } as const;
const wasteNeedsNote = (r: { systemKey: string | null; name: string }) => r.systemKey === 'OTHER' || r.name.toLocaleLowerCase('tr-TR') === 'diğer';

/** Şüpheli işaretleri (rapor; işlemi engellemez). */
export const SUSPICIOUS_LABEL = {
  PIN_FAILED: 'Onay PIN\'i hatalı girildi',
  CANCEL_SENT: 'Kayda geçmiş adisyon iptal edildi',
  LARGE_DISCOUNT: '%30 ve üstü indirim',
  PRICE_DROP: 'Fiyat %30 ve üstü düşürüldü',
  REPEATED_VOID: 'Aynı gün 5 ve üstü iptal/zayi',
} as const;
type Flag = keyof typeof SUSPICIOUS_LABEL;

const discountValue = (type: string, value: number) => ({ discountRateBp: type === 'PERCENT' ? value : null, discountAmount: type === 'PERCENT' ? null : value });

/** İşlem kural ayarlarının kayıttaki hâli: servis ücretinin değeri türüne göre oran ya da tutardır. */
function policyAudit({ serviceChargeValue: value, ...p }: Partial<PosOpsPolicy> & Pick<PosOpsPolicy, 'serviceChargeType' | 'serviceChargeValue'>) {
  const { serviceChargeType: type } = p;
  return {
    serviceChargeType: type,
    serviceChargeRateBp: type === 'PERCENT' ? value : null,
    serviceChargeAmount: type === 'PERCENT' || type === 'NONE' ? null : value,
    serviceChargeAuto: p.serviceChargeAuto,
    serviceChargeOrderTypes: p.serviceChargeOrderTypes,
    allowedDiscountRates: p.allowedDiscountRates,
    onlyDefinedDiscounts: p.onlyDefinedDiscounts,
    accountsEnabled: p.accountsEnabled,
    excludeAccountFromAvg: p.excludeAccountFromAvg,
    excludeTreatFromAvg: p.excludeTreatFromAvg,
    tipDistribution: p.tipDistribution,
    branchStaffPoints: p.branchStaffPoints,
    staffNoFreeExtras: p.staffNoFreeExtras,
  };
}

const appOf = ({ appHidden, appFeatured, appPin, appText, appImageUrl }: PosPromotion) => ({ appHidden, appFeatured, appPin, appText, appImageUrl });

/** Promosyonun işlem kaydındaki hâli: indirim değeri etkisine göre oran ya da tutardır. */
async function promoAudit(tx: Tx, { effectValue, ...p }: Omit<PosPromotion, 'id' | 'accountId' | 'businessId' | 'kind' | 'archivedAt' | 'createdAt' | 'updatedAt' | 'updatedByName' | 'conditions' | 'schedule'> & { conditions: unknown; schedule: unknown }) {
  const { effectType } = p;
  const names = async (ids: string[], find: (ids: string[]) => Promise<{ name: string }[]>) => (ids.length ? (await find([...new Set(ids)])).map((x) => x.name).sort((a, b) => a.localeCompare(b, 'tr')) : []);
  const select = { name: true };
  const [items, categories, branches, customerTypes, members] = [
    await names(p.itemIds, (ids) => tx.posMenuItem.findMany({ where: { id: { in: ids } }, select })),
    await names(p.categoryIds, (ids) => tx.posMenuCategory.findMany({ where: { id: { in: ids } }, select })),
    await names(p.branchIds, (ids) => tx.branch.findMany({ where: { id: { in: ids } }, select })),
    await names(p.customerTypeIds, (ids) => tx.posCustomerType.findMany({ where: { id: { in: ids } }, select })),
    // Ad yazılmaz: üye silinince kayıtta kalmasın.
    await names(p.memberIds, async (ids) => (await tx.loyaltyMember.findMany({ where: { id: { in: ids } }, select: { code: true } })).map((m) => ({ name: maskCustomer(m.code) ?? m.code }))),
  ];
  const json = (v: unknown) => (v === Prisma.DbNull ? null : v);
  return {
    name: p.name, description: p.description, active: p.active, scope: p.scope, effectType,
    discountRateBp: effectType === 'PERCENT' ? effectValue : null,
    effectAmount: effectType === 'AMOUNT' || effectType === 'FIXED_PRICE' ? effectValue : null,
    buyQty: p.buyQty, payQty: p.payQty, minSubtotal: p.minSubtotal, startsAt: p.startsAt, endsAt: p.endsAt, dailyStart: p.dailyStart, dailyEnd: p.dailyEnd, weekdays: p.weekdays, schedule: json(p.schedule),
    applyMode: p.applyMode, couponCode: p.couponCode, usageLimit: p.usageLimit, customerLimit: p.customerLimit, stackable: p.stackable, requireCustomer: p.requireCustomer, orderTypes: p.orderTypes,
    items, categories, branches, customerTypes, members, conditions: json(p.conditions),
    appHidden: p.appHidden, appFeatured: p.appFeatured, appPin: p.appPin, appText: p.appText, appImage: !!p.appImageUrl,
  };
}

const DENIED = 'Bu işletmenin satış ekranı işlem kurallarını yönetme yetkiniz yok.';

@Injectable()
export class PosOpsService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException(DENIED);
  }

  private async business(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  /** Kurallar değişti: işletmenin (şube kuralında yalnız o şubenin) terminalleri işlem verisini yeniden okur. */
  private async notify(tx: Tx, businessId: string, branchId?: string) {
    const ids = branchId ? [branchId] : (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
    if (ids.length) this.events.publish(ids, { type: 'settings' });
  }

  // ---- Panel ----

  get(access: Access, businessId: string, includeArchived = true) {
    return this.db.run(access, async (tx) => {
      this.assert(access, businessId);
      const b = await this.business(tx, businessId);
      await ensureWasteReasons(tx, access.accountId, businessId);
      const since = new Date(Date.now() - 30 * 86_400_000);
      const [policy, reasons, wasteReasons, discounts, allRules, limits, roles, branches, approversOf, usage] = await Promise.all([
        opsPolicy(tx, businessId),
        tx.posReason.findMany({ where: { businessId, kind: { not: 'WASTE' } }, orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.stockWasteReason.findMany({ where: { businessId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
        tx.posDiscount.findMany({ where: { businessId, ...(includeArchived ? {} : { archivedAt: null }) }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.posApprovalRule.findMany({ where: { businessId } }),
        tx.posRoleLimit.findMany({ where: { businessId } }),
        tx.role.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, isOwner: true, permissions: { select: { permission: true } } } }),
        tx.branch.findMany({ where: { businessId, archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, businessId: true } }),
        approverPool(tx, access.accountId),
        // POS-4b: indirim türlerinin son 30 gündeki kullanımı (uygulama sayısı ve indirim tutarı).
        tx.$queryRaw<{ id: string; n: number; amount: bigint }[]>(Prisma.sql`
          SELECT e.payload->>'discountId' AS id, count(*)::int AS n, COALESCE(sum(e.amount), 0)::bigint AS amount
          FROM pos_ticket_events e JOIN pos_tickets t ON t.id = e.ticket_id
          WHERE t.business_id = ${businessId}::uuid AND e.type = 'DISCOUNT' AND e.created_at >= ${since} AND e.payload ? 'discountId'
          GROUP BY 1`),
      ]);
      // POS-4b: işletme geneli (branchId boş) ve şube kuralları ayrı listelenir.
      const rules = allRules.filter((r) => !r.branchId);
      const branchName = new Map(branches.map((x) => [x.id, x.name]));
      const approversAt = (br: { id: string; businessId: string }) => approversOf(br.id).filter((m) => m.access.coversBranch('POS_APPROVE', br)).map((m) => m.membershipId);
      const usageOf = new Map(usage.map((u) => [u.id, u]));
      const ruleOf = new Map(rules.map((r) => [r.action, r]));
      const limitOf = new Map(limits.map((l) => [l.roleId, l]));
      const policyRow = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { updatedByName: true, updatedAt: true } });
      const second = await secondApprovals(tx, businessId);
      return {
        business: { id: b.id, name: b.name },
        policy: { ...policy, ...(await pos5Policy(tx, businessId)), updatedByName: policyRow?.updatedByName ?? null, updatedAt: policyRow?.updatedAt ?? null },
        reasonKinds: REASON_KINDS.map((k) => ({ key: k, label: labelText(REASON_KIND_LABEL[k]) })),
        reasons: [
          ...reasons.map((r) => ({ id: r.id, kind: r.kind, name: r.name, needsNote: r.needsNote, sortOrder: r.sortOrder, archived: !!r.archivedAt, source: 'POS' as const })),
          // POS-4b: zayi nedenleri stoktan (aynı liste; stok ekranından da düzenlenir).
          ...wasteReasons.map((r) => ({ id: r.id, kind: 'WASTE', name: r.name, needsNote: wasteNeedsNote(r), sortOrder: r.sortOrder, archived: !!r.archivedAt, source: 'STOCK' as const, builtin: !!r.systemKey })),
        ],
        /** POS-4b: sebep türünün listesi nerede tutuluyor (WASTE: stok zayi nedenleri). */
        reasonSources: REASON_SOURCES,
        /** Kendi listesi olmayan türde terminalde geçen hazır liste. */
        reasonSuggestions: true as const,
        defaultReasons: Object.fromEntries(REASON_KINDS.map((k) => [k, k === 'WASTE' ? DEFAULT_WASTE_REASONS.map((r) => r.name) : defaultReasonOptions(k).map((o) => o.name)])),
        /** Kategoriye göre oranı olan indirimde en çok tutar kullanılabilir. */
        discountRateCap: true,
        discounts: discounts.map((d) => ({
          id: d.id,
          name: d.name,
          type: d.type,
          value: d.value,
          scope: d.scope,
          sortOrder: d.sortOrder,
          archived: !!d.archivedAt,
          maxAmount: d.maxAmount,
          noteRequired: d.noteRequired,
          staffRequired: d.staffRequired,
          referenceRequired: d.referenceRequired,
          roleIds: d.roleIds,
          active: d.active,
          branchIds: d.branchIds,
          categoryRates: categoryRatesOf(d.categoryRates),
          nameI18n: d.nameI18n,
          /** Son 30 gün: kaç kez uygulandı ve toplam indirim. */
          usage: { count: usageOf.get(d.id)?.n ?? 0, amount: Number(usageOf.get(d.id)?.amount ?? 0) },
        })),
        rules: APPROVAL_ACTIONS.map((a) => {
          const r = ruleOf.get(a);
          return { action: a, label: labelText(APPROVAL_ACTION_LABEL[a]), enabled: r?.enabled ?? false, threshold: r?.threshold ?? 0, permission: ACTION_PERMISSION[a], laterStage: null, updatedByName: r?.updatedByName ?? null, updatedAt: r?.updatedAt ?? null };
        }),
        /** İade kuralı onaycıya da uygulanıyor mu; kapatmak hesap sahibine kalır. */
        refundSecondApproval: { enabled: second.refundSecondApproval, canTurnOff: access.isOwner },
        /** Alınmış ödemeyi silmek iade sınırında onay istiyor mu; kapatmak hesap sahibine kalır. */
        paymentVoidApproval: { enabled: second.paymentVoidApproval, canTurnOff: access.isOwner },
        limits: roles
          .filter((r) => !r.isOwner && r.permissions.some((p) => p.permission === 'POS_SELL'))
          .map((r) => {
            const l = limitOf.get(r.id);
            return {
              roleId: r.id,
              roleName: r.name,
              approver: r.permissions.some((p) => p.permission === 'POS_APPROVE'),
              maxDiscountPercent: l?.maxDiscountPercent ?? null,
              maxDiscountAmount: l?.maxDiscountAmount ?? null,
              maxTreatDaily: l?.maxTreatDaily ?? null,
              maxVoidCountDaily: l?.maxVoidCountDaily ?? null,
              maxVoidAmountDaily: l?.maxVoidAmountDaily ?? null,
              maxPriceDropPercent: l?.maxPriceDropPercent ?? null,
              updatedByName: l?.updatedByName ?? null,
              updatedAt: l?.updatedAt ?? null,
            };
          }),
        /** Kişiye özel limitler: limitin geçtiği kişiler ve kayıtları. */
        memberLimits: await memberLimitsView(tx, access.accountId, businessId),
        /** POS-4b: şube kuralları (o işlem için işletme kuralını ezer). */
        branchRules: allRules
          .filter((r) => r.branchId)
          .map((r) => ({ branchId: r.branchId, branchName: branchName.get(r.branchId!) ?? null, action: r.action, label: labelText(APPROVAL_ACTION_LABEL[r.action as ApprovalAction]) ?? r.action, enabled: r.enabled, threshold: r.threshold, permission: ACTION_PERMISSION[r.action as ApprovalAction] ?? null, updatedByName: r.updatedByName, updatedAt: r.updatedAt }))
          .sort((a, b) => (a.branchName ?? '').localeCompare(b.branchName ?? '', 'tr') || a.action.localeCompare(b.action)),
        /** POS-4b: şubeler ve onay verebilecek kişi sayısı: kasada PIN'iyle ya da (yalnız QR ile giriyorsa) telefonundan (0 ise o şubede etkin kural kaydedilemez). */
        branches: branches.map((x) => ({ id: x.id, name: x.name, approverCount: approversAt(x).length })),
        approverCount: new Set(branches.flatMap(approversAt)).size,
        mergeUndoMinutes: MERGE_UNDO_MS / 60_000,
        roles: roles.filter((r) => !r.isOwner).map((r) => ({ id: r.id, name: r.name })),
      };
    });
  }

  createReason(access: Access, dto: CreateReasonDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      if (dto.kind === 'WASTE') {
        // POS-4b: zayi nedeni stok listesine eklenir.
        await ensureWasteReasons(tx, access.accountId, dto.businessId);
        const all = await tx.stockWasteReason.findMany({ where: { businessId: dto.businessId }, select: { name: true, archivedAt: true, sortOrder: true } });
        if (all.some((r) => !r.archivedAt && r.name.toLocaleLowerCase('tr-TR') === dto.name.toLocaleLowerCase('tr-TR'))) throw bad('POS_REASON_EXISTS', tmsg('Bu sebep zaten var.'));
        const w = await tx.stockWasteReason.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, sortOrder: Math.max(-1, ...all.map((r) => r.sortOrder)) + 1 } });
        await audit(tx, access, { action: 'stock.waste_reason_saved', entityType: 'STOCK_WASTE_REASON', entityId: w.id, meta: { name: w.name, created: true, from: 'POS' } });
        await this.notify(tx, dto.businessId);
        return { id: w.id };
      }
      if (dto.keepDefaults) await this.keepDefaults(tx, access, dto.businessId, dto.kind);
      const clash = await tx.posReason.findFirst({ where: { businessId: dto.businessId, kind: dto.kind, archivedAt: null, name: { equals: escapeLike(dto.name), mode: 'insensitive' } } });
      if (clash) throw bad('POS_REASON_EXISTS', tmsg('Bu sebep zaten var.'));
      const max = await tx.posReason.aggregate({ where: { businessId: dto.businessId, kind: dto.kind }, _max: { sortOrder: true } });
      const r = await tx.posReason.create({ data: { accountId: access.accountId, businessId: dto.businessId, kind: dto.kind, name: dto.name, needsNote: dto.needsNote ?? dto.name.toLocaleLowerCase('tr-TR') === 'diğer', sortOrder: (max._max.sortOrder ?? -1) + 1 } });
      await audit(tx, access, { action: 'pos.reason_saved', entityType: 'PosReason', entityId: r.id, meta: { kind: r.kind, name: r.name } });
      await this.notify(tx, dto.businessId);
      return { id: r.id };
    });
  }

  /** Açık sebebi olmayan türe hazır listeyi yazar; aynı adlı arşivdeki kayıt varsa o açılır. */
  private async keepDefaults(tx: Tx, access: Access, businessId: string, kind: ReasonKind) {
    // İki yönetici birlikte ilk sebebi eklerse hazır liste iki kez yazılmaz.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-reasons:' + businessId}, 0))`;
    const rows = await tx.posReason.findMany({ where: { businessId, kind } });
    if (rows.some((r) => !r.archivedAt)) return;
    for (const [sortOrder, { name, needsNote }] of defaultReasonOptions(kind).entries()) {
      const old = rows.find((r) => foldTr(r.name) === foldTr(name));
      if (old) await tx.posReason.update({ where: { id: old.id }, data: { archivedAt: null, sortOrder } });
      else await tx.posReason.create({ data: { accountId: access.accountId, businessId, kind, name, needsNote, sortOrder } });
    }
  }

  reasonSuggestions(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      this.assert(access, businessId);
      await this.business(tx, businessId);
      const { timezone } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
      return { days: REASON_DAYS, ...await readReasonSuggestions(tx, { accountId: access.accountId, businessId, timezone }) };
    }, { timeoutMs: 20_000 });
  }

  updateReason(access: Access, id: string, dto: UpdateReasonDto) {
    return this.db.run(access, async (tx) => {
      const r = await tx.posReason.findUnique({ where: { id } });
      if (!r) return this.updateWasteReason(tx, access, id, dto);
      this.assert(access, r.businessId);
      await tx.posReason.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.needsNote !== undefined ? { needsNote: dto.needsNote } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.archived !== undefined ? { archivedAt: dto.archived ? new Date() : null } : {}),
        },
      });
      await audit(tx, access, { action: dto.archived ? 'pos.reason_archived' : 'pos.reason_saved', entityType: 'PosReason', entityId: id, meta: { kind: r.kind, name: dto.name ?? r.name } });
      await this.notify(tx, r.businessId);
      return { ok: true };
    });
  }

  /** POS-4b: zayi nedeni stok listesindedir; POS panelinden de düzenlenir (ad, sıra, arşiv). */
  private async updateWasteReason(tx: Tx, access: Access, id: string, dto: UpdateReasonDto) {
    const w = await tx.stockWasteReason.findUnique({ where: { id } });
    if (!w) throw new NotFoundException('Sebep bulunamadı.');
    this.assert(access, w.businessId);
    const others = await tx.stockWasteReason.findMany({ where: { businessId: w.businessId, id: { not: id } }, select: { name: true, archivedAt: true } });
    const name = dto.name ?? w.name;
    const unarchiving = dto.archived === false || (dto.archived === undefined && !w.archivedAt);
    if (unarchiving && others.some((o) => !o.archivedAt && o.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) throw bad('POS_REASON_EXISTS', tmsg('Bu sebep zaten var.'));
    if (dto.archived && !others.some((o) => !o.archivedAt)) throw bad('POS_REASON_LAST', tmsg('En az bir zayi nedeni açık kalmalı.'));
    await tx.stockWasteReason.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.archived !== undefined ? { archivedAt: dto.archived ? new Date() : null } : {}),
      },
    });
    await audit(tx, access, { action: dto.archived ? 'stock.waste_reason_archived' : 'stock.waste_reason_saved', entityType: 'STOCK_WASTE_REASON', entityId: id, meta: { name, previousName: w.name, from: 'POS' } });
    await this.notify(tx, w.businessId);
    return { ok: true };
  }

  /** Türün hazır listesini işletmenin düzenlenebilir listesine kopyalar. */
  copyDefaults(access: Access, businessId: string, kind: ReasonKind) {
    return this.db.run(access, async (tx) => {
      this.assert(access, businessId);
      await this.business(tx, businessId);
      if (kind === 'WASTE') {
        // POS-4b: zayide stok listesi geçer; boşsa stok modülünün hazır listesi kurulur.
        if (await tx.stockWasteReason.count({ where: { businessId } })) throw bad('POS_REASON_EXISTS', tmsg('Zayi nedenleri stok listesinde zaten tanımlı (arşivdekiler geri alınabilir).'));
        await ensureWasteReasons(tx, access.accountId, businessId);
        await this.notify(tx, businessId);
        return { created: DEFAULT_WASTE_REASONS.length };
      }
      const existing = await tx.posReason.count({ where: { businessId, kind } });
      if (existing) throw bad('POS_REASON_EXISTS', tmsg('Bu türün listesi zaten tanımlı (arşivdekiler geri alınabilir).'));
      const names = defaultReasonOptions(kind);
      await tx.posReason.createMany({ data: names.map((o, i) => ({ accountId: access.accountId, businessId, kind, name: o.name, needsNote: o.needsNote, sortOrder: i })) });
      await audit(tx, access, { action: 'pos.reason_saved', entityType: 'Business', entityId: businessId, meta: { kind, copiedDefaults: names.length } });
      await this.notify(tx, businessId);
      return { created: names.length };
    });
  }

  createDiscount(access: Access, dto: CreateDiscountDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      if (dto.type === 'PERCENT' && dto.value > 10_000) throw bad('POS_DISCOUNT_INVALID', tmsg('Yüzde 100\'den büyük olamaz.'));
      await this.checkRoles(tx, access.accountId, dto.roleIds);
      const scope = await this.discountScope(tx, dto.businessId, dto, { type: dto.type, value: dto.value });
      const max = await tx.posDiscount.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      const d = await tx.posDiscount.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          name: dto.name,
          type: dto.type,
          value: dto.value,
          scope: dto.scope ?? 'ANY',
          sortOrder: (max._max.sortOrder ?? -1) + 1,
          // POS-4b
          maxAmount: dto.type === 'PERCENT' ? (dto.maxAmount ?? null) : null,
          noteRequired: dto.noteRequired ?? false,
          staffRequired: dto.staffRequired ?? false,
          referenceRequired: dto.referenceRequired ?? false,
          roleIds: [...new Set(dto.roleIds ?? [])],
          active: dto.active ?? true,
          ...scope,
        },
      });
      await audit(tx, access, { action: 'pos.discount_saved', entityType: 'PosDiscount', entityId: d.id, meta: { name: d.name, type: d.type, value: d.value } });
      await this.notify(tx, dto.businessId);
      return { id: d.id };
    });
  }

  updateDiscount(access: Access, id: string, dto: UpdateDiscountDto) {
    return this.db.run(access, async (tx) => {
      const d = await tx.posDiscount.findUnique({ where: { id } });
      if (!d) throw new NotFoundException('İndirim türü bulunamadı.');
      this.assert(access, d.businessId);
      const type = dto.type ?? d.type;
      const value = dto.value ?? d.value;
      if (type === 'PERCENT' && value > 10_000) throw bad('POS_DISCOUNT_INVALID', tmsg('Yüzde 100\'den büyük olamaz.'));
      await this.checkRoles(tx, access.accountId, dto.roleIds);
      const scope = await this.discountScope(tx, d.businessId, dto, { type, value }, d);
      const row = await tx.posDiscount.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          type,
          value,
          // POS-4b: en çok tutar yalnız yüzde türünde anlamlıdır.
          ...(dto.maxAmount !== undefined || type !== 'PERCENT' ? { maxAmount: type === 'PERCENT' ? (dto.maxAmount ?? null) : null } : {}),
          ...(dto.noteRequired !== undefined ? { noteRequired: dto.noteRequired } : {}),
          ...(dto.staffRequired !== undefined ? { staffRequired: dto.staffRequired } : {}),
          ...(dto.referenceRequired !== undefined ? { referenceRequired: dto.referenceRequired } : {}),
          ...(dto.roleIds !== undefined ? { roleIds: [...new Set(dto.roleIds)] } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.scope !== undefined ? { scope: dto.scope } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.archived !== undefined ? { archivedAt: dto.archived ? new Date() : null } : {}),
          ...scope,
        },
      });
      await audit(tx, access, { action: dto.archived ? 'pos.discount_archived' : 'pos.discount_saved', entityType: 'PosDiscount', entityId: id, meta: { name: row.name, ...changed(await this.discountAudit(tx, d), await this.discountAudit(tx, row)) } });
      await this.notify(tx, d.businessId);
      return { ok: true };
    });
  }

  /** İndirim türünün işlem kaydındaki hâli; değer türüne göre oran ya da tutardır. */
  private async discountAudit(tx: Tx, d: PosDiscount) {
    const roles = d.roleIds.length ? await tx.role.findMany({ where: { id: { in: d.roleIds } }, select: { name: true }, orderBy: { name: 'asc' } }) : [];
    const rates = categoryRatesOf(d.categoryRates);
    const categories = rates.length ? await tx.posMenuCategory.findMany({ where: { id: { in: rates.map((r) => r.categoryId) } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [];
    const branches = d.branchIds.length ? await tx.branch.findMany({ where: { id: { in: d.branchIds } }, select: { name: true }, orderBy: { name: 'asc' } }) : [];
    const rateOf = new Map(rates.map((r) => [r.categoryId, r.value]));
    return { branches: branches.map((b) => b.name), categoryRates: categories.map((c) => `${c.name} %${rateOf.get(c.id)! / 100}`), name: d.name, type: d.type, ...discountValue(d.type, d.value), maxAmount: d.maxAmount, scope: d.scope, noteRequired: d.noteRequired, staffRequired: d.staffRequired, referenceRequired: d.referenceRequired, roles: roles.map((r) => r.name), active: d.active, archived: !!d.archivedAt };
  }

  /** Kategori oranları, şubeler ve ad çevirisi: kayıttaki hâliyle birlikte denetlenir, yalnız gönderilenler yazılır. */
  private async discountScope(tx: Tx, businessId: string, dto: Pick<UpdateDiscountDto, 'branchIds' | 'categoryRates' | 'nameI18n'>, next: { type: string; value: number }, saved?: PosDiscount) {
    const before = categoryRatesOf(saved?.categoryRates);
    const rates: CategoryRate[] = dto.categoryRates?.map(({ categoryId, value }) => ({ categoryId, value })) ?? before;
    if (rates.length) {
      if (next.type !== 'PERCENT') throw bad('POS_DISCOUNT_INVALID', tmsg('Kategoriye göre oran yalnız yüzde indiriminde verilir.'));
      if (new Set(rates.map((r) => r.categoryId)).size !== rates.length) throw bad('POS_DISCOUNT_INVALID', tmsg('Aynı kategori bir kez seçilebilir.'));
    }
    if (!next.value && !rates.some((r) => r.value)) throw bad('POS_DISCOUNT_INVALID', tmsg('İndirim oranı ya da tutarı sıfır olamaz.'));
    // Kayıtlı kimlik sonradan silinmişse kaydı düzenlemeyi kilitlemez.
    const categoryIds = rates.map((r) => r.categoryId).filter((id) => !before.some((r) => r.categoryId === id));
    if (categoryIds.length && (await tx.posMenuCategory.count({ where: { businessId, id: { in: categoryIds } } })) !== categoryIds.length) throw bad('POS_CATEGORY_NOT_FOUND', tmsg('İndirimdeki kategori bu işletmede bulunamadı.'));
    const branchIds = dto.branchIds && [...new Set(dto.branchIds)];
    const added = branchIds?.filter((id) => !saved?.branchIds.includes(id)) ?? [];
    if (added.length && (await tx.branch.count({ where: { businessId, id: { in: added } } })) !== added.length) throw bad('POS_BRANCH_NOT_FOUND', tmsg('İndirimdeki şube bu işletmede bulunamadı.'));
    let names: Record<string, string> | null | undefined;
    try {
      if (dto.nameI18n !== undefined) names = mergeI18n(saved?.nameI18n, dto.nameI18n, 80) as Record<string, string> | null;
    } catch (e) {
      if (e instanceof I18nError) throw bad('POS_DISCOUNT_INVALID', e.message);
      throw e;
    }
    return {
      ...(branchIds ? { branchIds } : {}),
      ...(dto.categoryRates ? { categoryRates: rates as unknown as Prisma.InputJsonValue } : {}),
      ...(names !== undefined ? { nameI18n: names ?? Prisma.DbNull } : {}),
    };
  }

  /** Rol kısıtındaki roller hesapta olmalı (hesap sahibi rolü kısıtlanmaz; zaten her şeye erişir). */
  private async checkRoles(tx: Tx, accountId: string, roleIds: string[] | undefined) {
    if (!roleIds?.length) return;
    const ids = [...new Set(roleIds)];
    const n = await tx.role.count({ where: { accountId, id: { in: ids } } });
    if (n !== ids.length) throw bad('POS_ROLE_NOT_FOUND', tmsg('Rol bulunamadı.'));
  }

  putPolicy(access: Access, dto: PutPolicyDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      if (dto.serviceChargeType === 'PERCENT' && dto.serviceChargeValue > 10_000) throw bad('POS_POLICY_INVALID', tmsg('Servis ücreti yüzdesi 100\'den büyük olamaz.'));
      if (dto.serviceChargeType !== 'NONE' && dto.serviceChargeValue <= 0) throw bad('POS_POLICY_INVALID', tmsg('Servis ücretinin değerini girin.'));
      const data = {
        serviceChargeType: dto.serviceChargeType,
        serviceChargeValue: dto.serviceChargeType === 'NONE' ? 0 : dto.serviceChargeValue,
        serviceChargeAuto: dto.serviceChargeType === 'NONE' ? false : dto.serviceChargeAuto,
        serviceChargeOrderTypes: [...new Set(dto.serviceChargeOrderTypes)],
        allowedDiscountRates: [...new Set(dto.allowedDiscountRates)].sort((a, b) => a - b),
        onlyDefinedDiscounts: dto.onlyDefinedDiscounts,
        // POS-5: ödeme ayarları (verilmeyen alan değişmez).
        ...(dto.accountsEnabled !== undefined ? { accountsEnabled: dto.accountsEnabled } : {}),
        ...(dto.excludeAccountFromAvg !== undefined ? { excludeAccountFromAvg: dto.excludeAccountFromAvg } : {}),
        ...(dto.excludeTreatFromAvg !== undefined ? { excludeTreatFromAvg: dto.excludeTreatFromAvg } : {}),
        ...(dto.tipDistribution !== undefined ? { tipDistribution: dto.tipDistribution } : {}),
        ...(dto.branchStaffPoints !== undefined ? { branchStaffPoints: dto.branchStaffPoints } : {}),
        ...(dto.staffNoFreeExtras !== undefined ? { staffNoFreeExtras: dto.staffNoFreeExtras } : {}),
        updatedByName: await actorName(tx, access),
      };
      const old = await tx.posOpsPolicy.findUnique({ where: { businessId: dto.businessId } });
      await tx.posOpsPolicy.upsert({ where: { businessId: dto.businessId }, create: { accountId: access.accountId, businessId: dto.businessId, ...data }, update: data });
      await audit(tx, access, { action: 'pos.ops_policy_updated', entityType: 'Business', entityId: dto.businessId, meta: { ...data, updatedByName: undefined, ...changed(old && policyAudit(old), policyAudit({ ...old, ...data })) } });
      await this.notify(tx, dto.businessId);
      return { ok: true };
    });
  }

  /**
   * Onay kuralları. `branchId` verilirse şube kuralıdır (o işlem için işletme
   * kuralını ezer); `inherit: true` şube kuralını siler (işletme kuralına döner).
   * Etkin kural, o kapsamda onaylayabilecek kimse (satış ekranı PIN'i ya da yalnız QR ile giriş, POS_APPROVE
   * ve işlemin yetkisi) yoksa kaydedilmez: 422 APPROVER_REQUIRED.
   */
  putRules(access: Access, dto: PutRulesDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      const branchId = dto.branchId ?? null;
      const scope = await tx.branch.findMany({ where: { businessId: dto.businessId, archivedAt: null, ...(branchId ? { id: branchId } : {}) }, select: { id: true, businessId: true, name: true } });
      if (branchId && !scope.length) throw new NotFoundException('Şube bulunamadı.');
      if (!branchId && dto.rules.some((r) => r.inherit)) throw bad('POS_RULE_INVALID', tmsg('İşletme kuralına dönüş yalnız şube kuralında seçilir.'));
      const enabled = dto.rules.filter((r) => !r.inherit && r.enabled);
      if (enabled.length) {
        const approversOf = await approverPool(tx, access.accountId);
        const missing = enabled.filter((r) => !scope.some((b) => approversOf(b.id).some((m) => canApprove(m, b, ACTION_PERMISSION[r.action]))));
        if (missing.length) {
          throw new UnprocessableEntityException({
            statusCode: 422,
            code: 'APPROVER_REQUIRED',
            actions: missing.map((r) => r.action),
            ...(branchId ? { branchId } : {}),
            message: branchId
              ? tmsg("{branch} şubesinde {actions} için onay verebilecek kimse yok. Önce bir yöneticiye onay yetkisi ve satış ekranı PIN'i ya da yalnız QR ile giriş tanımlayın.", { branch: scope[0].name, actions: missing.map((r) => APPROVAL_ACTION_LABEL[r.action]).join(', ') })
              : tmsg("Bu işletmede {actions} için onay verebilecek kimse yok. Önce bir yöneticiye onay yetkisi ve satış ekranı PIN'i ya da yalnız QR ile giriş tanımlayın.", { actions: missing.map((r) => APPROVAL_ACTION_LABEL[r.action]).join(', ') }),
          });
        }
      }
      const by = await actorName(tx, access);
      const before = await secondApprovals(tx, dto.businessId);
      const switchTo = async (field: keyof typeof before, to: boolean | undefined, log: 'pos.refund_second_approval' | 'pos.payment_void_approval', text: { branch: string; owner?: string }) => {
        if (to === undefined) return;
        if (branchId) throw bad('POS_RULE_INVALID', text.branch);
        const from = before[field];
        if (from && !to && !access.isOwner) throw refundRuleOwnerOnly(text.owner);
        if (from === to) return;
        await tx.posOpsPolicy.upsert({ where: { businessId: dto.businessId }, create: { accountId: access.accountId, businessId: dto.businessId, [field]: to, updatedByName: by }, update: { [field]: to, updatedByName: by } });
        await audit(tx, access, { action: `${log}_${to ? 'on' : 'off'}`, entityType: 'Business', entityId: dto.businessId, meta: { from, to } });
      };
      await switchTo('refundSecondApproval', dto.refundSecondApproval, 'pos.refund_second_approval', { branch: tmsg('İadede ikinci onay işletme ayarıdır; şubeye özel seçilemez.') });
      await switchTo('paymentVoidApproval', dto.paymentVoidApproval, 'pos.payment_void_approval', {
        branch: tmsg('Ödeme silmede ikinci onay işletme ayarıdır; şubeye özel seçilemez.'),
        owner: tmsg('Ödeme silmede ikinci onayı yalnız hesap sahibi kapatabilir.'),
      });
      const refund = dto.rules.find((r) => r.action === 'REFUND');
      if (refund) {
        await assertRefundRuleKept(tx, access, dto.businessId, {
          rules: (rows) => [...rows.filter((r) => r.branchId !== branchId), ...(refund.inherit ? [] : [{ action: 'REFUND', branchId, enabled: refund.enabled, threshold: refund.threshold }])],
        });
      }
      const rows: ChangeRow[] = [];
      for (const r of dto.rules) {
        const existing = await tx.posApprovalRule.findFirst({ where: { businessId: dto.businessId, branchId, action: r.action } });
        // Şube kuralı kalkınca yeni değer boştur: işletme kuralı geçer.
        rows.push(...rowsOf({ item: APPROVAL_ACTION_LABEL[r.action], branchId }, existing && { enabled: existing.enabled, threshold: existing.threshold }, r.inherit ? { enabled: null, threshold: null } : { enabled: r.enabled, threshold: r.threshold }));
        if (r.inherit) {
          if (existing) await tx.posApprovalRule.delete({ where: { id: existing.id } });
          continue;
        }
        // Değişmeyen kuralın `updatedAt`'i kalır: eşik önerisi kuralın son değişmesinden beri sorulanlara bakar.
        if (existing && existing.enabled === r.enabled && existing.threshold === r.threshold) continue;
        if (existing) await tx.posApprovalRule.update({ where: { id: existing.id }, data: { enabled: r.enabled, threshold: r.threshold, updatedByName: by } });
        else await tx.posApprovalRule.create({ data: { accountId: access.accountId, businessId: dto.businessId, branchId, action: r.action, enabled: r.enabled, threshold: r.threshold, updatedByName: by } });
      }
      await audit(tx, access, { action: 'pos.approval_rules_updated', entityType: branchId ? 'Branch' : 'Business', entityId: branchId ?? dto.businessId, meta: { businessId: dto.businessId, branchId, rules: dto.rules.map((r) => ({ ...r })), ...changeRows(rows) } });
      await this.notify(tx, dto.businessId, branchId ?? undefined);
      return { ok: true };
    });
  }

  putLimits(access: Access, dto: PutLimitsDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      const roles = await tx.role.findMany({ where: { id: { in: dto.limits.map((l) => l.roleId) } }, select: { id: true, name: true, isOwner: true } });
      if (roles.length !== new Set(dto.limits.map((l) => l.roleId)).size) throw bad('POS_ROLE_NOT_FOUND', tmsg('Rol bulunamadı.'));
      if (roles.some((r) => r.isOwner)) throw bad('POS_ROLE_OWNER', tmsg('Hesap sahibine limit konamaz.'));
      const by = await actorName(tx, access);
      const old = new Map((await tx.posRoleLimit.findMany({ where: { businessId: dto.businessId } })).map((l) => [l.roleId, l]));
      const rows: ChangeRow[] = [];
      for (const l of dto.limits) {
        const data = {
          maxDiscountPercent: l.maxDiscountPercent ?? null,
          maxDiscountAmount: l.maxDiscountAmount ?? null,
          maxTreatDaily: l.maxTreatDaily ?? null,
          maxVoidCountDaily: l.maxVoidCountDaily ?? null,
          maxVoidAmountDaily: l.maxVoidAmountDaily ?? null,
          maxPriceDropPercent: l.maxPriceDropPercent ?? null,
          updatedByName: by,
        };
        rows.push(...rowsOf({ item: roles.find((r) => r.id === l.roleId)!.name }, old.get(l.roleId), { ...data, updatedByName: undefined }));
        await tx.posRoleLimit.upsert({ where: { businessId_roleId: { businessId: dto.businessId, roleId: l.roleId } }, create: { accountId: access.accountId, businessId: dto.businessId, roleId: l.roleId, ...data }, update: data });
      }
      await audit(tx, access, { action: 'pos.role_limits_updated', entityType: 'Business', entityId: dto.businessId, meta: { roles: dto.limits.length, ...changeRows(rows) } });
      await this.notify(tx, dto.businessId);
      return { ok: true };
    });
  }

  /** Tek kişinin limiti; öbür kişilerinkine dokunmaz. */
  putMemberLimit(access: Access, dto: PutMemberLimitDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      const { businessId, membershipId } = dto;
      const member = (await limitedStaff(tx, access.accountId, businessId)).find((m) => m.membershipId === membershipId);
      if (!member) throw bad('POS_LIMIT_MEMBER', tmsg('Bu kişiye limit konamaz: satış yapmıyor ya da işlemleri onaylayabiliyor.'));
      const old = await tx.posMemberLimit.findUnique({ where: { businessId_membershipId: { businessId, membershipId } } });
      const values = limitValues(dto);
      await saveMemberLimit(tx, { accountId: access.accountId, businessId, membershipId }, values, await actorName(tx, access));
      await audit(tx, access, { action: 'pos.member_limit_updated', entityType: 'Membership', entityId: membershipId, meta: { businessId, ...changeRows(rowsOf({ item: member.name }, limitValues(old), values)) } });
      await this.notify(tx, businessId);
      return { ok: true };
    });
  }

  /**
   * İşlem günlüğü: ikram, iptal, zayi, indirim, fiyat, servis ücreti, taşıma,
   * birleştirme ve onay kayıtları; şüpheli işaretleri ve personel özeti.
   * Varsayılan aralık son 7 gün, en çok 1000 olay.
   */
  log(access: Access, q: OpsLogQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await tx.branch.findMany({ where: { businessId: q.businessId, ...(q.branchId ? { id: q.branchId } : {}) }, select: { id: true, name: true, businessId: true } });
      const visible = readableBranches(access, PERM, q.businessId, branches, q.branchId, DENIED);
      await this.business(tx, q.businessId);
      const to = q.to ? new Date(q.to) : new Date();
      const from = q.from ? new Date(q.from) : new Date(to.getTime() - 7 * 86_400_000);
      if (to.getTime() - from.getTime() > 93 * 86_400_000) throw bad('POS_RANGE_TOO_LONG', tmsg('En çok 93 günlük aralık seçin.'));
      if (q.branchId && !branches.length) throw new NotFoundException('Şube bulunamadı.');
      const ids = visible.map((b) => b.id);
      const branchName = new Map(visible.map((b) => [b.id, b.name]));
      const costBranches = new Set(visible.filter((b) => seesCost(access, [b])).map((b) => b.id));
      const events = await tx.posTicketEvent.findMany({
        where: { type: { in: [...OPS_EVENT_TYPES] }, createdAt: { gte: from, lte: to }, ticket: { branchId: { in: ids } } },
        orderBy: { createdAt: 'desc' },
        take: 1000,
        include: { ticket: { select: { id: true, number: true, branchId: true, table: { select: { name: true } } } } },
      });
      const approvals = await tx.posApproval.findMany({ where: { branchId: { in: ids }, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: 'desc' }, take: 1000 });
      // Hatalı PIN satırında masa adı (adisyon masasından).
      const failedTicketIds = [...new Set(approvals.filter((a) => a.status === 'PIN_FAILED' && a.ticketId).map((a) => a.ticketId!))];
      const tableOfTicket = new Map((failedTicketIds.length ? await tx.posTicket.findMany({ where: { id: { in: failedTicketIds } }, select: { id: true, table: { select: { name: true } } } }) : []).map((t) => [t.id, t.table?.name ?? null]));
      const approvalOf = new Map(approvals.map((a) => [a.id, a]));
      // POS-4b: geri alınan işlemler (geri alma olayı aynı aralıkta).
      const undoneAt = new Map<string, Date>();
      for (const e of events) if (e.type === 'UNDO_REMOVE' || e.type === 'UNDO_MOVE') {
        const id = ((e.payload ?? {}) as { eventId?: string }).eventId;
        if (id) undoneAt.set(id, e.createdAt);
      }
      // Aynı gün aynı kişinin iptal/zayi sayısı.
      const biz = await tx.business.findUnique({ where: { id: q.businessId }, select: { timezone: true } });
      const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: biz?.timezone ?? 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
      const dayKey = (e: { membershipId: string | null; createdAt: Date }) => `${e.membershipId}|${dayFmt.format(e.createdAt)}`;
      const voidsPerDay = new Map<string, number>();
      for (const e of events) if ((e.type === 'VOID_LINE' || e.type === 'WASTE_LINE') && e.amount && !undoneAt.has(e.id)) voidsPerDay.set(dayKey(e), (voidsPerDay.get(dayKey(e)) ?? 0) + 1);
      const rows = events.map((e) => {
        const showCost = costBranches.has(e.ticket.branchId);
        const p = eventPayloadFor(e.type, (e.payload ?? {}) as Record<string, unknown>, showCost);
        const a = e.approvalId ? approvalOf.get(e.approvalId) : undefined;
        // Kurallar onay geçmişiyle ortak (approvals.ts `suspiciousFlags`).
        const flags: Flag[] = suspiciousFlags(e, voidsPerDay.get(dayKey(e)) ?? 0);
        return {
          id: e.id,
          at: e.createdAt,
          type: e.type,
          label: labelText(OPS_EVENT_LABEL[e.type as (typeof OPS_EVENT_TYPES)[number]]) ?? e.type,
          branchName: branchName.get(e.ticket.branchId) ?? null,
          ticketId: e.ticket.id,
          ticketNumber: e.ticket.number,
          tableName: e.ticket.table?.name ?? null,
          actorName: e.actorName,
          actorId: e.membershipId,
          amount: e.amount,
          reason: (p.reason as string | undefined) ?? null,
          note: (p.note as string | undefined) ?? null,
          /** İndirimin yapıldığı çalışan ve referans numarası. */
          staffName: (p.staff as { name: string } | undefined)?.name ?? null,
          reference: (p.reference as string | undefined) ?? null,
          detail: p,
          approverName: a?.approverName ?? null,
          approvalMethod: a?.method ?? null,
          approvalReasons: a?.reasons ?? [],
          flags: flags.map((f) => ({ key: f, label: labelText(SUSPICIOUS_LABEL[f]) })),
          // POS-4b: ikramın reçete maliyeti (kuruş; reçetesi yoksa boş ve "Reçete yok"). Stok değerini göremeyene hiç yazılmaz.
          ...(e.type === 'TREAT' && showCost ? { cost: typeof p.cost === 'number' ? p.cost : null, costNote: typeof p.cost === 'number' ? null : 'Reçete yok' } : {}),
          undoneAt: undoneAt.get(e.id) ?? null,
        };
      });
      const failed = approvals.filter((a) => a.status === 'PIN_FAILED').map((a) => ({
        id: a.id,
        at: a.createdAt,
        type: 'PIN_FAILED',
        label: 'Onay PIN\'i hatalı',
        branchName: branchName.get(a.branchId) ?? null,
        ticketId: a.ticketId,
        ticketNumber: a.ticketNumber,
        tableName: a.ticketId ? tableOfTicket.get(a.ticketId) ?? null : null,
        actorName: a.requestedByName,
        actorId: a.requestedByMembershipId,
        amount: null,
        reason: null,
        note: a.summary,
        detail: { approverName: a.approverName, action: a.action },
        approverName: a.approverName,
        approvalReasons: [],
        flags: [{ key: 'PIN_FAILED' as Flag, label: SUSPICIOUS_LABEL.PIN_FAILED }],
      }));
      const all = [...rows, ...failed].sort((x, y) => y.at.getTime() - x.at.getTime());
      const list = q.suspicious === 'true' ? all.filter((r) => r.flags.length) : all;
      // Personel özeti: işlem türüne göre adet ve tutar.
      const byStaff = new Map<string, { name: string; counts: Record<string, number>; amounts: Record<string, number>; approved: number; flagged: number }>();
      for (const r of all) {
        const key = r.actorId ?? r.actorName;
        const s = byStaff.get(key) ?? { name: r.actorName, counts: {}, amounts: {}, approved: 0, flagged: 0 };
        s.counts[r.type] = (s.counts[r.type] ?? 0) + 1;
        if (r.amount) s.amounts[r.type] = (s.amounts[r.type] ?? 0) + r.amount;
        if (r.approverName && r.type !== 'PIN_FAILED') s.approved += 1;
        if (r.flags.length) s.flagged += 1;
        byStaff.set(key, s);
      }
      return {
        from,
        to,
        events: list,
        truncated: events.length >= 1000,
        byStaff: [...byStaff.values()].sort((a, b) => b.flagged - a.flagged || a.name.localeCompare(b.name, 'tr')),
        flagLabels: SUSPICIOUS_LABEL,
        typeLabels: OPS_EVENT_LABEL,
      };
    });
  }

  // ---- Promosyonlar ----

  /** POS-4b: arşivdekiler yalnız `includeArchived` ile; her satırda durum, biçimli dönem, kullanım ve ciro etkisi. */
  promotions(access: Access, businessId: string, includeArchived = false) {
    return this.db.run(access, async (tx) => {
      this.assert(access, businessId);
      const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, timezone: true, archivedAt: true } });
      if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      return { business: { id: b.id, name: b.name, timezone: b.timezone }, promotions: await promotionRows(tx, businessId, b.timezone, { includeArchived }) };
    });
  }

  createPromotion(access: Access, dto: CreatePromotionDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      const tz = (await tx.business.findUnique({ where: { id: dto.businessId }, select: { timezone: true } }))!.timezone;
      const data = promoData(dto, tz);
      await checkPromoScope(tx, dto.businessId, dto);
      await assertCouponFree(tx, dto.businessId, data.couponCode, null);
      const p = await tx.posPromotion.create({ data: { accountId: access.accountId, businessId: dto.businessId, ...data, ...await promoApp(tx, { accountId: access.accountId, businessId: dto.businessId }, dto), updatedByName: await actorName(tx, access) } }).catch(couponClash);
      await audit(tx, access, { action: 'pos.promotion_saved', entityType: 'PosPromotion', entityId: p.id, meta: { name: p.name, effectType: p.effectType } });
      await this.notify(tx, dto.businessId);
      return { id: p.id };
    });
  }

  updatePromotion(access: Access, id: string, dto: UpdatePromotionDto) {
    return this.db.run(access, async (tx) => {
      const p = await tx.posPromotion.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Promosyon bulunamadı.');
      this.assert(access, p.businessId);
      const tz = (await tx.business.findUnique({ where: { id: p.businessId }, select: { timezone: true } }))!.timezone;
      const data = promoData(dto, tz);
      // Müşteri türünü ya da üyeyi bilmeyen eski ekran alanı göndermez; koşul sessizce kalkmaz.
      if (dto.customerTypeIds == null) data.customerTypeIds = p.customerTypeIds;
      if (dto.memberIds == null) data.memberIds = p.memberIds;
      await checkPromoScope(tx, p.businessId, dto);
      const archived = dto.archived !== undefined ? dto.archived : !!p.archivedAt;
      if (!archived) await assertCouponFree(tx, p.businessId, data.couponCode, id);
      const app = await promoApp(tx, p, dto);
      await tx.posPromotion.update({ where: { id }, data: { ...data, ...app, ...(dto.archived !== undefined ? { archivedAt: dto.archived ? (p.archivedAt ?? new Date()) : null } : {}), updatedByName: await actorName(tx, access) } }).catch(couponClash);
      await audit(tx, access, { action: dto.archived ? 'pos.promotion_archived' : 'pos.promotion_saved', entityType: 'PosPromotion', entityId: id, meta: { name: data.name, ...changed({ ...await promoAudit(tx, p), archived: !!p.archivedAt }, { ...await promoAudit(tx, { ...appOf(p), ...data, ...app }), archived }) } });
      await this.notify(tx, p.businessId);
      return { ok: true };
    });
  }

  // ---- Terminal ----

  /** Satış ekranının işlem verisi: sebepler, indirim türleri, kurallar, kişinin yetkileri. */
  terminalOps(ctx: StaffCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const branch = { id: ctx.branchId, businessId: ctx.businessId };
      const [policy, discounts, rules, limitedMethods] = await Promise.all([
        opsPolicy(tx, ctx.businessId),
        // POS-4b: yalnız etkin ve arşivsiz türler; kişinin rolüne kapalı olanlar `restricted` ile (seçilirse yerinde onaya düşer).
        tx.posDiscount.findMany({ where: { businessId: ctx.businessId, archivedAt: null, active: true, OR: [{ branchIds: { isEmpty: true } }, { branchIds: { has: ctx.branchId } }] }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.posApprovalRule.findMany({ where: { businessId: ctx.businessId, OR: [{ branchId: null }, { branchId: ctx.branchId }] } }),
        tx.posPaymentMethod.findMany({ where: { businessId: ctx.businessId, archivedAt: null, roleIds: { isEmpty: false } }, select: { id: true, roleIds: true } }),
      ]);
      const closedMethods = limitedMethods.filter((m) => methodRestricted(m, ctx.access)).map((m) => m.id);
      const reasons: Record<string, { id: string | null; name: string; needsNote: boolean }[]> = {};
      for (const k of REASON_KINDS) reasons[k] = (await reasonOptions(tx, ctx.businessId, k)).map((o) => ({ id: o.id, name: o.name, needsNote: o.needsNote }));
      // POS-5: ödeme düzeltme, motorda ödeme silmeyle aynı sebep listesini kullanır.
      reasons.PAYMENT_EDIT = reasons.PAYMENT_VOID ?? [];
      const { single } = await cashLimits(tx, ctx.businessId, ctx.branchId);
      const limit = await limitFor(tx, ctx);
      const remote = await tx.posRemotePolicy.findUnique({ where: { branchId: ctx.branchId } });
      const overrides = (remote?.settings as unknown as RemotePolicyDto | undefined)?.rules ?? [];
      const managers = (await pinHolders(tx, ctx.accountId))
        .filter(m => m.membershipId !== ctx.membershipId && m.access.coversBranch('POS_APPROVE', branch));
      const local = Object.fromEntries(Object.entries(ACTION_PERMISSION).map(([key, permission]) => [key,
        managers.filter(m => m.access.coversBranch(permission, branch)).map(m => ({ membershipId: m.membershipId, name: m.fullName }))]));
      const has = (p: string) => ctx.access.coversBranch(p, branch);
      const saved = await tx.posSettings.findUnique({ where: { businessId: ctx.businessId }, select: { offline: true, settings: true } });
      const offline = readOffline(saved?.offline);
      const at = new Date();
      const treats = await dailyUse(tx, ctx, DAILY_EVENT_TYPES.TREAT!, at);
      const voids = await dailyUse(tx, ctx, DAILY_EVENT_TYPES.LINE_VOID!, at);
      const others = await tx.posTerminal.findMany({ where: { branchId: ctx.branchId, revokedAt: null, id: { not: ctx.terminalId } }, select: { profile: { select: { role: true, archivedAt: true } } } });
      return {
        reasons,
        // Kesintide yapılabilen işlemler (docs/sozlesme/kesintide-masa-tasima.md); alan yoksa sunucu bilmiyor.
        offlineOps: {
          moveTable: offline.enabled && offline.moveTable,
          /** Garson değiştirme (docs/sozlesme/kesintide-garson-degistirme.md). */
          setWaiter: offline.enabled,
          /** İndirim, ikram, kalem iptali ve zayi (docs/sozlesme/kesintide-indirim-ve-iptal.md). */
          allowed: offline.enabled && offline.allowOps,
          // Tek satış kasası: ana kasa olmadan da masayı başka kasa dolduramaz.
          soleTerminal: !others.some(({ profile: p }) => canSell(p && !p.archivedAt && isRole(p.role) ? p.role : 'CASHIER')),
        },
        /** Kişinin bugünkü kullanımı; günlük sınırla aynı sayım. Kesintide kasa buna kendi kuyruğunu ekler. */
        usage: { day: new Intl.DateTimeFormat('en-CA', { timeZone: ctx.timezone }).format(treats.since), treatAmount: treats.amount, voidCount: voids.count, voidAmount: voids.amount },
        discountRateCap: true,
        discounts: discounts.map((d) => ({ id: d.id, name: d.name, type: d.type, value: d.value, scope: d.scope, maxAmount: d.maxAmount, noteRequired: d.noteRequired, staffRequired: d.staffRequired, referenceRequired: d.referenceRequired, categoryRates: categoryRatesOf(d.categoryRates), nameI18n: d.nameI18n, restricted: d.roleIds.length > 0 && !d.roleIds.includes(ctx.access.roleId) })),
        // POS-5: cari açık mı, personel puanı ayarları (ödeme ekranı).
        policy: { ...policy, ...(await pos5Policy(tx, ctx.businessId)) },
        // Nakit sınırı: yalnız belirlenmişse gelir. Ekran adisyondaki nakdi toplayıp ödemeden önce uyarır.
        ...(single ? { cashLimit: single } : {}),
        // Kişinin rolüne kapalı ödeme yöntemleri: yalnız varsa gelir, ekran bu düğmeleri göstermez.
        /** Kişinin rolüne gösterilmeyen ödeme düğmeleri (ad). */
        closedPayButtons: closedPayButtons(effectiveSettings({ business: saved?.settings }).values.payButtons, ctx.access),
        ...(closedMethods.length ? { restrictedPaymentMethodIds: closedMethods } : {}),
        /** Bağlantı yokken tutarı sunucuyla aynı kurallarla hesaplamak için. */
        autoPromotions: await autoPromotions(tx, ctx.businessId, ctx.branchId),
        local,
        // POS-4b: terminalin şubesine göre çözülmüş etkin kurallar (şube kuralı işletme kuralını ezer).
        rules: APPROVAL_ACTIONS.flatMap((a) => {
          const r = resolveRule(rules, a, ctx.branchId, overrides);
          return r?.enabled ? [{ action: a, threshold: r.threshold, scope: r.scope }] : [];
        }),
        limit: limit && limitValues(limit),
        /** Düğmeler hep görünür; yetkisi olmayan işlem onayla yapılır. Bu bayraklar "onay gerekir" ipucu içindir. */
        can: {
          treat: has('POS_TREAT'),
          void: has('POS_VOID'),
          cancelTicket: has('POS_TICKET_CANCEL'),
          // Hesap fişini yeniden yazdırma; yoksa satış ekranında "Son fişi bas" gizlenir.
          reprint: has('POS_REPRINT'),
          waste: has('POS_WASTE'),
          discount: has('POS_DISCOUNT'),
          priceOverride: has('POS_PRICE_OVERRIDE'),
          priceIncrease: has('POS_PRICE_INCREASE'),
          moveTable: has('POS_MOVE_TABLE'),
          mergeTable: has('POS_MERGE_TABLE'),
          /** Farklı bölümlerin adisyonlarını birleştirme; `mergeTable` ile birlikte gerekir. */
          mergeAreas: has('POS_MERGE_AREAS'),
          moveLines: has('POS_MOVE_LINES'),
          /** Yoksa yalnız kendi adisyonları görünür (bkz. `ticket-visibility.ts`). */
          viewAllTickets: has('POS_VIEW_ALL_TICKETS'),
          /** Yoksa geçmiş boş gelir; ikincisi yoksa yalnız açık kasada kapananlar (bkz. `closed-visibility.ts`). */
          viewClosedTickets: has('POS_VIEW_CLOSED_TICKETS'),
          viewPastTickets: has('POS_VIEW_PAST_TICKETS'),
          approve: has('POS_APPROVE'),
          // POS-5: ödeme işlemleri.
          takePayment: has('POS_TAKE_PAYMENT'),
          unpaid: has('POS_UNPAID'),
          paymentVoid: has('POS_PAYMENT_VOID'),
          paymentEdit: has('POS_PAYMENT_EDIT'),
          refund: has('POS_REFUND'),
          reopen: has('POS_REOPEN'),
          loyalty: has('POS_LOYALTY'),
          accountManage: has('POS_ACCOUNT_MANAGE'),
          /** Kasadan sadakat üyesi açma; alan yoksa sunucu eskidir. */
          addMember: has('LOYALTY_OPERATE'),
        },
        mergeUndoMinutes: MERGE_UNDO_MS / 60_000,
        // POS-4b: geri alma süreleri.
        undo: { removeSeconds: UNDO_REMOVE_MS / 1000, removeButtonSeconds: UNDO_REMOVE_BUTTON_SECONDS, moveMinutes: MOVE_UNDO_MS / 60_000 },
        /** Kişi başı servis ücretinde kişi sayısı sorulur. */
        serviceChargeNeedsGuestCount: policy.serviceChargeType === 'PER_GUEST',
      };
    });
  }

  /** İndirimin yapılabileceği kişiler: bu şubede çalışanlar. */
  discountStaff(ctx: StaffCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => ({ staff: await branchStaff(tx, ctx) }));
  }

  approvers(ctx: StaffCtx, action: string) {
    // "Alınmadı" kapatması ve başkasının çektiği kartın kaydı yalnız PIN denetiminden geçer; liste onun kabul edeceği kişilerdir.
    if (action === PAYMENT_ABANDONED || action === CHARGE_RECORD) {
      return this.db.run({ accountId: ctx.accountId }, async (tx) =>
        (await pinHolders(tx, ctx.accountId))
          .filter((m) => canApproveHere(m, ctx))
          .map((m) => ({ membershipId: m.membershipId, name: m.fullName }))
          .sort((a, b) => a.name.localeCompare(b.name, 'tr')),
      );
    }
    // POS-5: cari limit aşımını cari yetkilisi onaylar.
    const permission = action === 'ACCOUNT_LIMIT' ? 'POS_ACCOUNT_MANAGE' : ACTION_PERMISSION[action as keyof typeof ACTION_PERMISSION];
    if (!permission) throw bad('POS_COMMAND_INVALID', tmsg('Bilinmeyen işlem.'));
    return this.db.run({ accountId: ctx.accountId }, (tx) => approversFor(tx, ctx, permission));
  }
}

/** POS-5: işletmenin ödeme ayarları (cari, ortalamalar, bahşiş dağıtımı, personel puanı). */
async function pos5Policy(tx: Tx, businessId: string) {
  const p = await tx.posOpsPolicy.findUnique({ where: { businessId } });
  return {
    accountsEnabled: p?.accountsEnabled ?? false,
    excludeAccountFromAvg: p?.excludeAccountFromAvg ?? false,
    excludeTreatFromAvg: p?.excludeTreatFromAvg ?? false,
    tipDistribution: p?.tipDistribution ?? 'TAKER',
    branchStaffPoints: p?.branchStaffPoints ?? false,
    staffNoFreeExtras: p?.staffNoFreeExtras ?? false,
  };
}
