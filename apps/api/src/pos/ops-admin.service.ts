/**
 * POS-4: işlem kuralları (panel, POS_MANAGE işletme kapsamında) ve satış
 * ekranının işlem verisi (terminal). Panel: sebep listeleri, indirim türleri,
 * servis ücreti ve izinli indirim oranları, onay kuralları, rol limitleri,
 * işlem günlüğü ("şüpheli işlemler"). Terminal: sebepler, indirim türleri,
 * kurallar ve giriş yapan kişinin işlem yetkileri; onaylayabilecek kişiler.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName, ensureWasteReasons } from '../stock/stock-common';
import { DEFAULT_WASTE_REASONS } from '../stock/stock';
import { PosEventsService } from './events.service';
import { ACTION_PERMISSION, APPROVAL_ACTION_LABEL, APPROVAL_ACTIONS, ApprovalAction, defaultReasonOptions, MERGE_UNDO_MS, MOVE_UNDO_MS, REASON_KIND_LABEL, REASON_KINDS, ReasonKind, UNDO_REMOVE_BUTTON_SECONDS, UNDO_REMOVE_MS } from './ops-policy';
import { CreateDiscountDto, CreatePromotionDto, HHMM, PromotionDto, UpdatePromotionDto, CreateReasonDto, OpsLogQueryDto, PutLimitsDto, PutPolicyDto, PutRulesDto, UpdateDiscountDto, UpdateReasonDto } from './ops.dto';
import type { StaffCtx } from './pos-auth.service';
import { approversFor, opsPolicy, reasonOptions } from './ticket-ops';
import { activeAt } from './promotions';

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

@Injectable()
export class PosOpsService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış ekranı işlem kurallarını yönetme yetkiniz yok.');
  }

  private async business(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  /** Kurallar değişti: işletmenin terminalleri işlem verisini yeniden okur. */
  private async notify(tx: Tx, businessId: string) {
    const ids = (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
    if (ids.length) this.events.publish(ids, { type: 'settings' });
  }

  // ---- Panel ----

  get(access: Access, businessId: string, includeArchived = true) {
    return this.db.run(access, async (tx) => {
      this.assert(access, businessId);
      const b = await this.business(tx, businessId);
      await ensureWasteReasons(tx, access.accountId, businessId);
      const since = new Date(Date.now() - 30 * 86_400_000);
      const [policy, reasons, wasteReasons, discounts, rules, limits, roles, usage] = await Promise.all([
        opsPolicy(tx, businessId),
        tx.posReason.findMany({ where: { businessId, kind: { not: 'WASTE' } }, orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.stockWasteReason.findMany({ where: { businessId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
        tx.posDiscount.findMany({ where: { businessId, ...(includeArchived ? {} : { archivedAt: null }) }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.posApprovalRule.findMany({ where: { businessId } }),
        tx.posRoleLimit.findMany({ where: { businessId } }),
        tx.role.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, isOwner: true, permissions: { select: { permission: true } } } }),
        // POS-4b: indirim türlerinin son 30 gündeki kullanımı (uygulama sayısı ve indirim tutarı).
        tx.$queryRaw<{ id: string; n: number; amount: number }[]>(Prisma.sql`
          SELECT e.payload->>'discountId' AS id, count(*)::int AS n, COALESCE(sum(e.amount), 0)::int AS amount
          FROM pos_ticket_events e JOIN pos_tickets t ON t.id = e.ticket_id
          WHERE t.business_id = ${businessId}::uuid AND e.type = 'DISCOUNT' AND e.created_at >= ${since} AND e.payload ? 'discountId'
          GROUP BY 1`),
      ]);
      const usageOf = new Map(usage.map((u) => [u.id, u]));
      const ruleOf = new Map(rules.map((r) => [r.action, r]));
      const limitOf = new Map(limits.map((l) => [l.roleId, l]));
      const policyRow = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { updatedByName: true, updatedAt: true } });
      return {
        business: { id: b.id, name: b.name },
        policy: { ...policy, updatedByName: policyRow?.updatedByName ?? null, updatedAt: policyRow?.updatedAt ?? null },
        reasonKinds: REASON_KINDS.map((k) => ({ key: k, label: REASON_KIND_LABEL[k] })),
        reasons: [
          ...reasons.map((r) => ({ id: r.id, kind: r.kind, name: r.name, needsNote: r.needsNote, sortOrder: r.sortOrder, archived: !!r.archivedAt, source: 'POS' as const })),
          // POS-4b: zayi nedenleri stoktan (aynı liste; stok ekranından da düzenlenir).
          ...wasteReasons.map((r) => ({ id: r.id, kind: 'WASTE', name: r.name, needsNote: wasteNeedsNote(r), sortOrder: r.sortOrder, archived: !!r.archivedAt, source: 'STOCK' as const, builtin: !!r.systemKey })),
        ],
        /** POS-4b: sebep türünün listesi nerede tutuluyor (WASTE: stok zayi nedenleri). */
        reasonSources: REASON_SOURCES,
        /** Kendi listesi olmayan türde terminalde geçen hazır liste. */
        defaultReasons: Object.fromEntries(REASON_KINDS.map((k) => [k, k === 'WASTE' ? DEFAULT_WASTE_REASONS.map((r) => r.name) : defaultReasonOptions(k).map((o) => o.name)])),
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
          roleIds: d.roleIds,
          active: d.active,
          /** Son 30 gün: kaç kez uygulandı ve toplam indirim. */
          usage: { count: usageOf.get(d.id)?.n ?? 0, amount: usageOf.get(d.id)?.amount ?? 0 },
        })),
        rules: APPROVAL_ACTIONS.map((a) => {
          const r = ruleOf.get(a);
          return { action: a, label: APPROVAL_ACTION_LABEL[a], enabled: r?.enabled ?? false, threshold: r?.threshold ?? 0, permission: ACTION_PERMISSION[a], laterStage: a === 'PAYMENT_DELETE' || a === 'REFUND' ? 'POS-5' : null, updatedByName: r?.updatedByName ?? null, updatedAt: r?.updatedAt ?? null };
        }),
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
        if (all.some((r) => !r.archivedAt && r.name.toLocaleLowerCase('tr-TR') === dto.name.toLocaleLowerCase('tr-TR'))) throw bad('POS_REASON_EXISTS', 'Bu sebep zaten var.');
        const w = await tx.stockWasteReason.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, sortOrder: Math.max(-1, ...all.map((r) => r.sortOrder)) + 1 } });
        await audit(tx, access, { action: 'stock.waste_reason_saved', entityType: 'STOCK_WASTE_REASON', entityId: w.id, meta: { name: w.name, created: true, from: 'POS' } });
        await this.notify(tx, dto.businessId);
        return { id: w.id };
      }
      const clash = await tx.posReason.findFirst({ where: { businessId: dto.businessId, kind: dto.kind, archivedAt: null, name: { equals: dto.name, mode: 'insensitive' } } });
      if (clash) throw bad('POS_REASON_EXISTS', 'Bu sebep zaten var.');
      const max = await tx.posReason.aggregate({ where: { businessId: dto.businessId, kind: dto.kind }, _max: { sortOrder: true } });
      const r = await tx.posReason.create({ data: { accountId: access.accountId, businessId: dto.businessId, kind: dto.kind, name: dto.name, needsNote: dto.needsNote ?? dto.name.toLocaleLowerCase('tr-TR') === 'diğer', sortOrder: (max._max.sortOrder ?? -1) + 1 } });
      await audit(tx, access, { action: 'pos.reason_saved', entityType: 'PosReason', entityId: r.id, meta: { kind: r.kind, name: r.name } });
      await this.notify(tx, dto.businessId);
      return { id: r.id };
    });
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
    if (unarchiving && others.some((o) => !o.archivedAt && o.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) throw bad('POS_REASON_EXISTS', 'Bu sebep zaten var.');
    if (dto.archived && !others.some((o) => !o.archivedAt)) throw bad('POS_REASON_LAST', 'En az bir zayi nedeni açık kalmalı.');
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
        if (await tx.stockWasteReason.count({ where: { businessId } })) throw bad('POS_REASON_EXISTS', 'Zayi nedenleri stok listesinde zaten tanımlı (arşivdekiler geri alınabilir).');
        await ensureWasteReasons(tx, access.accountId, businessId);
        await this.notify(tx, businessId);
        return { created: DEFAULT_WASTE_REASONS.length };
      }
      const existing = await tx.posReason.count({ where: { businessId, kind } });
      if (existing) throw bad('POS_REASON_EXISTS', 'Bu türün listesi zaten tanımlı (arşivdekiler geri alınabilir).');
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
      if (dto.type === 'PERCENT' && dto.value > 10_000) throw bad('POS_DISCOUNT_INVALID', 'Yüzde 100\'den büyük olamaz.');
      await this.checkRoles(tx, dto.roleIds);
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
          roleIds: [...new Set(dto.roleIds ?? [])],
          active: dto.active ?? true,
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
      if (type === 'PERCENT' && value > 10_000) throw bad('POS_DISCOUNT_INVALID', 'Yüzde 100\'den büyük olamaz.');
      await this.checkRoles(tx, dto.roleIds);
      await tx.posDiscount.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          type,
          value,
          // POS-4b: en çok tutar yalnız yüzde türünde anlamlıdır.
          ...(dto.maxAmount !== undefined || type !== 'PERCENT' ? { maxAmount: type === 'PERCENT' ? (dto.maxAmount ?? null) : null } : {}),
          ...(dto.noteRequired !== undefined ? { noteRequired: dto.noteRequired } : {}),
          ...(dto.roleIds !== undefined ? { roleIds: [...new Set(dto.roleIds)] } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.scope !== undefined ? { scope: dto.scope } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.archived !== undefined ? { archivedAt: dto.archived ? new Date() : null } : {}),
        },
      });
      await audit(tx, access, { action: dto.archived ? 'pos.discount_archived' : 'pos.discount_saved', entityType: 'PosDiscount', entityId: id, meta: { name: dto.name ?? d.name } });
      await this.notify(tx, d.businessId);
      return { ok: true };
    });
  }

  /** Rol kısıtındaki roller hesapta olmalı (hesap sahibi rolü kısıtlanmaz; zaten her şeye erişir). */
  private async checkRoles(tx: Tx, roleIds: string[] | undefined) {
    if (!roleIds?.length) return;
    const ids = [...new Set(roleIds)];
    const n = await tx.role.count({ where: { id: { in: ids } } });
    if (n !== ids.length) throw bad('POS_ROLE_NOT_FOUND', 'Rol bulunamadı.');
  }

  putPolicy(access: Access, dto: PutPolicyDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      if (dto.serviceChargeType === 'PERCENT' && dto.serviceChargeValue > 10_000) throw bad('POS_POLICY_INVALID', 'Servis ücreti yüzdesi 100\'den büyük olamaz.');
      if (dto.serviceChargeType !== 'NONE' && dto.serviceChargeValue <= 0) throw bad('POS_POLICY_INVALID', 'Servis ücretinin değerini girin.');
      const data = {
        serviceChargeType: dto.serviceChargeType,
        serviceChargeValue: dto.serviceChargeType === 'NONE' ? 0 : dto.serviceChargeValue,
        serviceChargeAuto: dto.serviceChargeType === 'NONE' ? false : dto.serviceChargeAuto,
        serviceChargeOrderTypes: [...new Set(dto.serviceChargeOrderTypes)],
        allowedDiscountRates: [...new Set(dto.allowedDiscountRates)].sort((a, b) => a - b),
        onlyDefinedDiscounts: dto.onlyDefinedDiscounts,
        updatedByName: await actorName(tx, access),
      };
      await tx.posOpsPolicy.upsert({ where: { businessId: dto.businessId }, create: { accountId: access.accountId, businessId: dto.businessId, ...data }, update: data });
      await audit(tx, access, { action: 'pos.ops_policy_updated', entityType: 'Business', entityId: dto.businessId, meta: { ...data, updatedByName: undefined } });
      await this.notify(tx, dto.businessId);
      return { ok: true };
    });
  }

  putRules(access: Access, dto: PutRulesDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      const by = await actorName(tx, access);
      for (const r of dto.rules) {
        await tx.posApprovalRule.upsert({
          where: { businessId_action: { businessId: dto.businessId, action: r.action } },
          create: { accountId: access.accountId, businessId: dto.businessId, action: r.action, enabled: r.enabled, threshold: r.threshold, updatedByName: by },
          update: { enabled: r.enabled, threshold: r.threshold, updatedByName: by },
        });
      }
      await audit(tx, access, { action: 'pos.approval_rules_updated', entityType: 'Business', entityId: dto.businessId, meta: { rules: dto.rules.map((r) => ({ ...r })) } });
      await this.notify(tx, dto.businessId);
      return { ok: true };
    });
  }

  putLimits(access: Access, dto: PutLimitsDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      const roles = await tx.role.findMany({ where: { id: { in: dto.limits.map((l) => l.roleId) } }, select: { id: true, isOwner: true } });
      if (roles.length !== new Set(dto.limits.map((l) => l.roleId)).size) throw bad('POS_ROLE_NOT_FOUND', 'Rol bulunamadı.');
      if (roles.some((r) => r.isOwner)) throw bad('POS_ROLE_OWNER', 'Hesap sahibine limit konamaz.');
      const by = await actorName(tx, access);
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
        await tx.posRoleLimit.upsert({ where: { businessId_roleId: { businessId: dto.businessId, roleId: l.roleId } }, create: { accountId: access.accountId, businessId: dto.businessId, roleId: l.roleId, ...data }, update: data });
      }
      await audit(tx, access, { action: 'pos.role_limits_updated', entityType: 'Business', entityId: dto.businessId, meta: { roles: dto.limits.length } });
      await this.notify(tx, dto.businessId);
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
      this.assert(access, q.businessId);
      await this.business(tx, q.businessId);
      const to = q.to ? new Date(q.to) : new Date();
      const from = q.from ? new Date(q.from) : new Date(to.getTime() - 7 * 86_400_000);
      if (to.getTime() - from.getTime() > 93 * 86_400_000) throw bad('POS_RANGE_TOO_LONG', 'En çok 93 günlük aralık seçin.');
      const branches = await tx.branch.findMany({ where: { businessId: q.businessId, ...(q.branchId ? { id: q.branchId } : {}) }, select: { id: true, name: true, businessId: true } });
      const visible = branches.filter((b) => access.coversBranch(PERM, b));
      const ids = visible.map((b) => b.id);
      const branchName = new Map(visible.map((b) => [b.id, b.name]));
      const events = await tx.posTicketEvent.findMany({
        where: { type: { in: [...OPS_EVENT_TYPES] }, createdAt: { gte: from, lte: to }, ticket: { branchId: { in: ids } } },
        orderBy: { createdAt: 'desc' },
        take: 1000,
        include: { ticket: { select: { id: true, number: true, branchId: true, table: { select: { name: true } } } } },
      });
      const approvals = await tx.posApproval.findMany({ where: { branchId: { in: ids }, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: 'desc' }, take: 1000 });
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
      for (const e of events) if ((e.type === 'VOID_LINE' || e.type === 'WASTE_LINE') && e.amount) voidsPerDay.set(dayKey(e), (voidsPerDay.get(dayKey(e)) ?? 0) + 1);
      const rows = events.map((e) => {
        const p = (e.payload ?? {}) as Record<string, unknown>;
        const a = e.approvalId ? approvalOf.get(e.approvalId) : undefined;
        const flags: Flag[] = [];
        if (e.type === 'CANCEL_TICKET' && e.amount) flags.push('CANCEL_SENT');
        if (e.type === 'DISCOUNT' && typeof p.percent === 'number' && p.percent >= 30) flags.push('LARGE_DISCOUNT');
        const drops = Array.isArray(p.lines) ? (p.lines as { from: number; to: number }[]) : typeof p.from === 'number' && typeof p.to === 'number' ? [{ from: p.from, to: p.to }] : [];
        if (e.type === 'PRICE_OVERRIDE' && drops.some((d) => d.from > 0 && (d.from - d.to) * 100 >= 30 * d.from)) flags.push('PRICE_DROP');
        if ((e.type === 'VOID_LINE' || e.type === 'WASTE_LINE') && (voidsPerDay.get(dayKey(e)) ?? 0) >= 5) flags.push('REPEATED_VOID');
        return {
          id: e.id,
          at: e.createdAt,
          type: e.type,
          label: OPS_EVENT_LABEL[e.type as (typeof OPS_EVENT_TYPES)[number]] ?? e.type,
          branchName: branchName.get(e.ticket.branchId) ?? null,
          ticketId: e.ticket.id,
          ticketNumber: e.ticket.number,
          tableName: e.ticket.table?.name ?? null,
          actorName: e.actorName,
          actorId: e.membershipId,
          amount: e.amount,
          reason: (p.reason as string | undefined) ?? null,
          note: (p.note as string | undefined) ?? null,
          detail: p,
          approverName: a?.approverName ?? null,
          approvalReasons: a?.reasons ?? [],
          flags: flags.map((f) => ({ key: f, label: SUSPICIOUS_LABEL[f] })),
          // POS-4b: ikramın reçete maliyeti (kuruş; reçetesi yoksa boş ve "Reçete yok").
          ...(e.type === 'TREAT' ? { cost: typeof p.cost === 'number' ? p.cost : null, costNote: typeof p.cost === 'number' ? null : 'Reçete yok' } : {}),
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
        tableName: null,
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

  private promoData(dto: PromotionDto) {
    if (dto.dailyStart && !HHMM.test(dto.dailyStart)) throw bad('POS_PROMO_INVALID', 'Başlangıç saati SS:DD olmalı.');
    if (dto.dailyEnd && !HHMM.test(dto.dailyEnd)) throw bad('POS_PROMO_INVALID', 'Bitiş saati SS:DD olmalı.');
    if (!!dto.dailyStart !== !!dto.dailyEnd) throw bad('POS_PROMO_INVALID', 'Günlük saat aralığının iki ucunu da girin (ya da ikisini de boş bırakın).');
    if (dto.dailyStart && dto.dailyStart === dto.dailyEnd) throw bad('POS_PROMO_INVALID', 'Günlük saat aralığının başı ve sonu aynı olamaz.');
    if (dto.startsAt && dto.endsAt && new Date(dto.startsAt) >= new Date(dto.endsAt)) throw bad('POS_PROMO_INVALID', 'Bitiş tarihi başlangıçtan sonra olmalı.');
    const value = dto.effectValue ?? 0;
    if (dto.effectType === 'PERCENT' && (value < 1 || value > 10_000)) throw bad('POS_PROMO_INVALID', 'Yüzde 0 ile 100 arasında olmalı.');
    if ((dto.effectType === 'AMOUNT' || dto.effectType === 'FIXED_PRICE') && value < (dto.effectType === 'AMOUNT' ? 1 : 0)) throw bad('POS_PROMO_INVALID', 'Tutarı girin.');
    if (dto.effectType === 'BUY_X_PAY_Y' && (!dto.buyQty || !dto.payQty || dto.payQty >= dto.buyQty)) throw bad('POS_PROMO_INVALID', '"X al Y öde"de Y, X\'ten küçük olmalı.');
    if (dto.effectType !== 'PERCENT' && dto.effectType !== 'AMOUNT' && dto.scope === 'TICKET') throw bad('POS_PROMO_INVALID', 'Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.');
    return {
      name: dto.name,
      description: dto.description ?? null,
      active: dto.active ?? true,
      priority: dto.priority ?? 0,
      stackable: dto.stackable ?? false,
      itemIds: dto.itemIds ?? [],
      categoryIds: dto.categoryIds ?? [],
      triggerItemIds: dto.triggerItemIds ?? [],
      triggerCategoryIds: dto.triggerCategoryIds ?? [],
      triggerQty: dto.triggerQty ?? 1,
      minSubtotal: dto.minSubtotal ?? null,
      orderTypes: dto.orderTypes ?? [],
      branchIds: dto.branchIds ?? [],
      requireCustomer: dto.requireCustomer ?? false,
      startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
      endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
      weekdays: [...new Set(dto.weekdays ?? [])].sort(),
      dailyStart: dto.dailyStart ?? null,
      dailyEnd: dto.dailyEnd ?? null,
      effectType: dto.effectType,
      effectValue: dto.effectType === 'BUY_X_PAY_Y' ? 0 : value,
      buyQty: dto.effectType === 'BUY_X_PAY_Y' ? dto.buyQty! : null,
      payQty: dto.effectType === 'BUY_X_PAY_Y' ? dto.payQty! : null,
      scope: dto.scope ?? 'LINE',
    };
  }

  promotions(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      this.assert(access, businessId);
      const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, timezone: true, archivedAt: true } });
      if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      const rows = await tx.posPromotion.findMany({ where: { businessId }, orderBy: [{ archivedAt: 'asc' }, { priority: 'desc' }, { name: 'asc' }] });
      const now = new Date();
      return {
        business: { id: b.id, name: b.name, timezone: b.timezone },
        promotions: rows.map(({ accountId: _a, businessId: _b, archivedAt, ...p }) => ({ ...p, archived: !!archivedAt, activeNow: p.active && !archivedAt && activeAt(p, now, b.timezone) })),
      };
    });
  }

  createPromotion(access: Access, dto: CreatePromotionDto) {
    return this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      const data = this.promoData(dto);
      const p = await tx.posPromotion.create({ data: { accountId: access.accountId, businessId: dto.businessId, ...data, updatedByName: await actorName(tx, access) } });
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
      const data = this.promoData(dto);
      await tx.posPromotion.update({ where: { id }, data: { ...data, ...(dto.archived !== undefined ? { archivedAt: dto.archived ? new Date() : null } : {}), updatedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: dto.archived ? 'pos.promotion_archived' : 'pos.promotion_saved', entityType: 'PosPromotion', entityId: id, meta: { name: data.name } });
      await this.notify(tx, p.businessId);
      return { ok: true };
    });
  }

  // ---- Terminal ----

  /** Satış ekranının işlem verisi: sebepler, indirim türleri, kurallar, kişinin yetkileri. */
  terminalOps(ctx: StaffCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const branch = { id: ctx.branchId, businessId: ctx.businessId };
      const [policy, discounts, rules] = await Promise.all([
        opsPolicy(tx, ctx.businessId),
        // POS-4b: yalnız etkin, arşivsiz ve kişinin rolüne açık türler.
        tx.posDiscount.findMany({ where: { businessId: ctx.businessId, archivedAt: null, active: true, OR: [{ roleIds: { isEmpty: true } }, { roleIds: { has: ctx.access.roleId } }] }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.posApprovalRule.findMany({ where: { businessId: ctx.businessId, enabled: true } }),
      ]);
      const reasons: Record<string, { id: string | null; name: string; needsNote: boolean }[]> = {};
      for (const k of REASON_KINDS) reasons[k] = (await reasonOptions(tx, ctx.businessId, k)).map((o) => ({ id: o.id, name: o.name, needsNote: o.needsNote }));
      const limit = await tx.posRoleLimit.findUnique({ where: { businessId_roleId: { businessId: ctx.businessId, roleId: ctx.access.roleId } } });
      const has = (p: string) => ctx.access.coversBranch(p, branch);
      return {
        reasons,
        discounts: discounts.map((d) => ({ id: d.id, name: d.name, type: d.type, value: d.value, scope: d.scope, maxAmount: d.maxAmount, noteRequired: d.noteRequired })),
        policy,
        rules: rules.map((r) => ({ action: r.action as ApprovalAction, threshold: r.threshold })),
        limit: limit
          ? {
              maxDiscountPercent: limit.maxDiscountPercent,
              maxDiscountAmount: limit.maxDiscountAmount,
              maxTreatDaily: limit.maxTreatDaily,
              maxVoidCountDaily: limit.maxVoidCountDaily,
              maxVoidAmountDaily: limit.maxVoidAmountDaily,
              maxPriceDropPercent: limit.maxPriceDropPercent,
            }
          : null,
        /** Düğmeler hep görünür; yetkisi olmayan işlem onayla yapılır. Bu bayraklar "onay gerekir" ipucu içindir. */
        can: {
          treat: has('POS_TREAT'),
          void: has('POS_VOID'),
          waste: has('POS_WASTE'),
          discount: has('POS_DISCOUNT'),
          priceOverride: has('POS_PRICE_OVERRIDE'),
          priceIncrease: has('POS_PRICE_INCREASE'),
          moveTable: has('POS_MOVE_TABLE'),
          mergeTable: has('POS_MERGE_TABLE'),
          moveLines: has('POS_MOVE_LINES'),
          approve: has('POS_APPROVE'),
        },
        mergeUndoMinutes: MERGE_UNDO_MS / 60_000,
        // POS-4b: geri alma süreleri.
        undo: { removeSeconds: UNDO_REMOVE_MS / 1000, removeButtonSeconds: UNDO_REMOVE_BUTTON_SECONDS, moveMinutes: MOVE_UNDO_MS / 60_000 },
        /** Kişi başı servis ücretinde kişi sayısı sorulur. */
        serviceChargeNeedsGuestCount: policy.serviceChargeType === 'PER_GUEST',
      };
    });
  }

  approvers(ctx: StaffCtx, action: string) {
    const permission = ACTION_PERMISSION[action as keyof typeof ACTION_PERMISSION];
    if (!permission) throw bad('POS_COMMAND_INVALID', 'Bilinmeyen işlem.');
    return this.db.run({ accountId: ctx.accountId }, (tx) => approversFor(tx, ctx, permission));
  }
}
