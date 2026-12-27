import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';

import { Tx } from '../db/prisma.service';
import { isModuleEnabled } from '../modules/module-state';
import { registerSalesHook } from '../sales/sales-hooks';
import { applyTx, reverseTx } from './loyalty.service';
import { earnFor, ProgramType, qualifies } from './loyalty';
import { saleEligible, scopeAt } from './loyalty-scope';
import { overlayProgram } from './loyalty-pool';
import { type EarnRule, earnRuleOf, withRule, withTier } from './loyalty-tiers';

const SALE_ACTOR = 'Kasa (satış)';
const CHUNK = 500;

/**
 * Üyeyle ilgisi olan satışların programını tutar (bkz. `holdProgram`). Üyesiz
 * satış hiçbir şey beklemez; ilgili satış yoksa false döner.
 */
async function holdSales(tx: Tx, accountId: string, saleIds: string[]): Promise<boolean> {
  const held = await tx.$queryRaw<unknown[]>(Prisma.sql`
    SELECT p.id FROM loyalty_programs p WHERE p.account_id = ${accountId}::uuid AND p.business_id IN (
      SELECT s.business_id FROM sales s WHERE s.account_id = ${accountId}::uuid AND s.id = ANY(${saleIds}::uuid[])
        AND (s.customer_ref IS NOT NULL OR EXISTS (SELECT 1 FROM loyalty_transactions x WHERE x.sale_id = s.id)))
    ORDER BY p.id FOR KEY SHARE`);
  return held.length > 0;
}

/**
 * Kazanımı bir kez yazılmış satışın üyesi, telefonu sonra başkasına geçse de değişmez: iade ya da yeniden açma eski
 * sahibinin puanını yeni sahibine taşımaz. Yeniden açılan adisyonda müşteri yeniden seçildiyse ya da başka üye kendi
 * puanıyla ödediyse o geçerlidir. Sıra olayların adisyon sürümünden okunur: kesintide yapılan işlemin kayıt saati
 * eşitleme anıdır, cihazdaki kapanıştan sonra görünür. Satış → üye kimliği.
 */
async function firstEarners(tx: Tx, sales: { id: string; businessId: string; customerRef: string | null }[]): Promise<Map<string, string>> {
  const byPhone = sales.filter((s) => s.customerRef?.startsWith('p:'));
  if (!byPhone.length) return new Map();
  const rows = await tx.$queryRaw<{ saleId: string; memberId: string }[]>(Prisma.sql`
    SELECT s.id AS "saleId", e.member_id AS "memberId" FROM sales s
      LEFT JOIN pos_tickets t ON t.sale_id = s.id
      JOIN LATERAL (
        SELECT COALESCE((t.loyalty_snapshot->>'memberId')::uuid, x.member_id) AS member_id FROM loyalty_transactions x
        WHERE x.sale_id = s.id AND x.kind = 'EARN' ORDER BY x.reversed_at DESC NULLS FIRST, x.id LIMIT 1
      ) e ON true
    WHERE s.id = ANY(${byPhone.map((s) => s.id)}::uuid[])
      AND EXISTS (SELECT 1 FROM loyalty_member_phones o WHERE o.member_id = e.member_id AND o.business_id = s.business_id AND 'p:' || o.phone_hash = s.customer_ref)
      -- Kapanışta dondurulan üye varsa seçim zaten onundur; yeniden açma onu siler.
      AND (t.loyalty_snapshot IS NOT NULL OR (
        NOT EXISTS (SELECT 1 FROM pos_ticket_events v WHERE v.ticket_id = t.id
          AND v.version_after > (SELECT max(r.version_after) FROM pos_ticket_events r WHERE r.ticket_id = t.id AND r.type = 'REOPEN')
          AND (v.type = 'SET_CUSTOMER' OR (v.type = 'RESERVATION' AND v.payload->>'customer' = 'true')))
        AND NOT EXISTS (SELECT 1 FROM pos_ticket_payments y WHERE y.ticket_id = t.id AND y.kind = 'LOYALTY' AND y.status = 'SUCCESS' AND y.loyalty_member_id <> e.member_id)))`);
  return new Map(rows.map((r) => [r.saleId, r.memberId]));
}

/**
 * Kasadan gelen fişte müşteri alanı (telefon ya da kart kodu) doluysa
 * sadakat puanı kendiliğinden yazılır (55. aşama). Fiş değişirse kazanım
 * yeniden hesaplanır; fiş iptal edilir ya da içe aktarma geri alınırsa
 * kazanım geri alınır (kayıt durur, bakiyeye sayılmaz). Modül kapalıysa ya
 * da program etkin değilse hiçbir şey yazılmaz.
 */
@Injectable()
export class LoyaltySalesService implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;

  onModuleInit() {
    this.unregister = registerSalesHook({
      afterWrite: (tx, accountId, saleIds) => this.onSalesWritten(tx, accountId, saleIds),
      beforeDelete: (tx, accountId, saleIds) => this.onSalesDeleted(tx, accountId, saleIds),
    });
  }

  onModuleDestroy() {
    this.unregister?.();
  }

  async onSalesWritten(tx: Tx, accountId: string, saleIds: string[]) {
    for (let i = 0; i < saleIds.length; i += CHUNK) {
      const ids = saleIds.slice(i, i + CHUNK);
      if (!(await holdSales(tx, accountId, ids))) continue;
      const programs = await tx.loyaltyProgram.findMany();
      const owns = new Map((await tx.loyaltyBranchProgram.findMany({ where: { endedAt: null } })).map((p) => [p.branchId, p]));
      const anyActive = programs.some((p) => p.active) || [...owns.values()].some((p) => p.active);
      const existing = await tx.loyaltyTransaction.findMany({ where: { saleId: { in: ids }, kind: 'EARN', reversedAt: null } });
      if (!anyActive && !existing.length) continue;
      if (!(await isModuleEnabled(tx, 'LOYALTY'))) return;
      const programOf = new Map(programs.map((p) => [p.businessId, p]));
      const sales = await tx.sale.findMany({
        where: { id: { in: ids } },
        select: { id: true, businessId: true, branchId: true, type: true, status: true, total: true, customerRef: true, soldAt: true, openedAt: true, externalId: true, source: { select: { kind: true } } },
        // Kademe önceki alışverişlere bakar: aynı partideki satışlar yapılış sırasıyla işlenir.
        orderBy: [{ soldAt: 'asc' }, { id: 'asc' }],
      });
      // Kapanmış adisyonun kazanımı kapanıştaki kuralla donar; satış yeniden yazılınca bugünkü oranla değişmez.
      const ticketIds = sales.filter((s) => s.source.kind === 'POS' && s.type === 'SALE' && s.customerRef && isUUID(s.externalId)).map((s) => s.externalId);
      const tickets = ticketIds.length ? await tx.posTicket.findMany({ where: { id: { in: ticketIds }, status: 'PAID' }, select: { id: true, loyaltySnapshot: true } }) : [];
      const frozenOf = new Map(tickets.map((t) => [t.id, t.loyaltySnapshot as { mode: string; memberId: string; points: number } | null]));
      const phoneRefs = sales.filter((s) => s.customerRef?.startsWith('p:')).map((s) => (s.customerRef as string).slice(2));
      const codeRefs = sales.filter((s) => s.customerRef?.startsWith('c:')).map((s) => (s.customerRef as string).slice(2));
      const earners = await firstEarners(tx, sales);
      const members = phoneRefs.length || codeRefs.length
        ? await tx.loyaltyMember.findMany({
            where: { deletedAt: null, archivedAt: null, frozenAt: null, OR: [{ phoneHash: { in: phoneRefs } }, { code: { in: codeRefs } }, { id: { in: [...earners.values()] } }] },
          })
        : [];
      const memberOf = ({ id, businessId, customerRef: ref }: { id: string; businessId: string; customerRef: string | null }) => {
        if (!ref) return undefined;
        const earner = earners.get(id);
        if (earner) return members.find((m) => m.id === earner);
        const v = ref.slice(2);
        return members.find((m) => m.businessId === businessId && (ref.startsWith('p:') ? m.phoneHash === v : m.code === v));
      };
      const existingOf = new Map(existing.map((t) => [t.saleId as string, t]));
      for (const s of sales) {
        const cur = existingOf.get(s.id);
        const found = s.status === 'COMPLETED' && s.type === 'SALE' ? memberOf(s) : undefined;
        // Kendi programı olan şubenin satışı yalnız o programa yazılır. Yazılmış kazanım, yazıldığı programda kalır.
        const pool = cur && cur.memberId === found?.id ? cur.programBranchId : owns.has(s.branchId) ? s.branchId : null;
        const main = programOf.get(s.businessId);
        const effective = main && overlayProgram(main, (pool && owns.get(pool)) || null);
        const program = effective?.active ? effective : undefined;
        const member = program && found ? { ...found, programBranchId: pool } : undefined;
        // Yazılmış kazanım, yazıldığı andaki oranla yeniden hesaplanır; yenisi satış anındaki kademeyle.
        const tiered = !program || !member ? null
          : cur?.earnRule && cur.memberId === member.id && program.type === 'POINTS' ? withRule(program, cur.earnRule as EarnRule)
            : await withTier(tx, program, member.id, s.soldAt);
        const rules = tiered ? { ...tiered, type: tiered.type as ProgramType } : null;
        let wanted = member && rules && qualifies(rules, s.total) ? { member, points: earnFor(rules, s.total) } : null;
        const frozen = frozenOf.get(s.externalId);
        if (wanted && frozen && ['PRODUCT', 'SCOPED'].includes(frozen.mode) && frozen.memberId === wanted.member.id) wanted = { ...wanted, points: frozen.points };
        else if (wanted && rules && rules.type !== 'DISCOUNT' && s.source.kind !== 'POS') {
          // Satış ekranının adisyonu kendi kalemleriyle hesaplanır (`settleProductEarn`); burada yalnız başka kasanın fişi.
          const { earn } = await scopeAt(tx, s.businessId, s.openedAt ?? s.soldAt);
          if (earn) wanted = { ...wanted, points: earnFor(rules, await saleEligible(tx, s, earn)) };
        }
        if (cur && wanted && cur.memberId === wanted.member.id && cur.points === wanted.points && cur.amount === s.total) continue;
        if (cur) await reverseTx(tx, cur);
        if (wanted) {
          await applyTx(tx, wanted.member, { kind: 'EARN', points: wanted.points, amount: s.total, branchId: s.branchId, saleId: s.id, createdByName: SALE_ACTOR, at: s.soldAt, earnRule: tiered && earnRuleOf(tiered) });
        }
      }
    }
  }

  async onSalesDeleted(tx: Tx, accountId: string, saleIds: string[]) {
    for (let i = 0; i < saleIds.length; i += CHUNK) {
      const ids = saleIds.slice(i, i + CHUNK);
      if (!(await holdSales(tx, accountId, ids))) continue;
      const existing = await tx.loyaltyTransaction.findMany({ where: { saleId: { in: ids }, kind: 'EARN', reversedAt: null } });
      for (const t of existing) await reverseTx(tx, t);
    }
  }
}
