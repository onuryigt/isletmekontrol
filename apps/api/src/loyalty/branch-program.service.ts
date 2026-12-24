import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type LoyaltyBranchProgram, Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName, coveredBranch, type FinBranch } from '../finance/finance-common';
import { tmsg } from '../i18n/msg';
import { lockProgram, lockRules, ownProgram } from './loyalty-pool';
import { AUDITED_RULES } from './loyalty';
import { tierRow, type Tier, writeTiers } from './loyalty-tiers';
import type { ProgramRulesDto } from './loyalty.dto';
import { LoyaltyService, NO_OWN_PROGRAM, requireLoyalty } from './loyalty.service';

const MANAGE = ['LOYALTY_MANAGE'] as const;
/** Binlerce kartın hareketi tek işlemde taşınır. */
const MOVE = { timeoutMs: 60_000 };

export type PoolCount = { cards: number; balance: number };

const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });

/**
 * Şubenin kendi sadakat programı (isletme-162).
 *
 * Ayrılan şubeyle birlikte yalnız o şubede işlem görmüş kartlar, bütün bakiye
 * ve geçmişiyle taşınır. Başka şubede de kullanılmış kartın bakiyesi ortak
 * programda kalır. Hiçbir puan silinmez ya da iki kez yazılmaz: taşıma yeni
 * hareket açmaz, var olan hareketlerin programını değiştirir.
 */
@Injectable()
export class BranchProgramService {
  constructor(
    private readonly db: PrismaService,
    private readonly loyalty: LoyaltyService,
  ) {}

  list(access: Access, businessId: string) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      await this.loyalty.assertBusiness(tx, access, businessId, MANAGE);
      const ids = await this.loyalty.managedBranchIds(tx, access, businessId);
      const [main, owns, branches, pools] = [
        await tx.loyaltyProgram.findUnique({ where: { businessId }, select: { type: true, name: true, active: true } }),
        await tx.loyaltyBranchProgram.findMany({ where: { businessId, endedAt: null, branchId: { in: ids } } }),
        await tx.branch.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, archivedAt: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
        await tx.loyaltyBranchWallet.groupBy({ by: ['branchId'], where: { branchId: { in: ids }, member: { deletedAt: null } }, _count: true, _sum: { balance: true } }),
      ];
      const ownOf = new Map(owns.map((o) => [o.branchId, o]));
      const poolOf = new Map(pools.map((p) => [p.branchId, { cards: p._count, balance: p._sum.balance ?? 0 }]));
      return {
        businessId, programType: main?.type ?? null, programName: main?.name ?? null, programActive: !!main?.active,
        canMove: access.coversBusiness('LOYALTY_MANAGE', businessId),
        items: branches.filter((b) => !b.archivedAt || ownOf.has(b.id)).map((b) => {
          const own = ownOf.get(b.id);
          return { branchId: b.id, branchName: b.name, archived: !!b.archivedAt, own: own ? { ...programView(own), ...(poolOf.get(b.id) ?? { cards: 0, balance: 0 }) } : null };
        }),
      };
    });
  }

  preview(access: Access, branchId: string) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const branch = await this.movable(tx, access, branchId);
      const own = await ownProgram(tx, branchId);
      const moving = own ? await this.walletCount(tx, branchId) : await this.count(tx, movingCards(access.accountId, branch));
      return {
        branchId, branchName: branch.name, action: own ? 'JOIN' as const : 'SPLIT' as const, moving,
        /** Bu şubede de kullanılmış, bakiyesi ortak programda kalacak kartlar. */
        staying: own ? null : await this.count(tx, stayingCards(access.accountId, branch)),
        blocked: (await this.blocker(tx, branch, !!own))?.getResponse() ?? null,
      };
    }, MOVE);
  }

  split(access: Access, branchId: string, confirm: PoolCount) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const branch = await this.movable(tx, access, branchId);
      const main = await this.lock(tx, access, branch);
      if (await ownProgram(tx, branchId)) throw conflict('LOYALTY_ALREADY_SPLIT', 'Bu şube zaten kendi sadakat programını kullanıyor.');
      const blocked = await this.blocker(tx, branch, false);
      if (blocked) throw blocked;
      // Kartlar kilitlenir, sonra yeniden okunur: arada başka şubede işlem gören kart taşınmaz.
      const locked = (await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT m.id ${movingCards(access.accountId, branch)} ORDER BY m.id FOR NO KEY UPDATE OF m`)).map((r) => r.id);
      const ids = (await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT m.id ${movingCards(access.accountId, branch)} AND m.id = ANY(${locked}::uuid[])`)).map((r) => r.id);
      const moved = await this.count(tx, Prisma.sql`FROM loyalty_members m WHERE m.account_id = ${access.accountId}::uuid AND m.id = ANY(${ids}::uuid[])`);
      this.confirmed(moved, confirm);
      const by = await actorName(tx, access);
      const { active, name, stampThreshold, stampReward, earnRateBp, minSpend, discountRateBp, discountCap, discountFrequency, expiryDays } = main;
      const startedAt = new Date();
      const own = await tx.loyaltyBranchProgram.create({ data: { startedAt, accountId: access.accountId, businessId: branch.businessId, branchId, active, name, stampThreshold, stampReward, earnRateBp, minSpend, discountRateBp, discountCap, discountFrequency, expiryDays, updatedById: access.membershipId, updatedByName: by } });
      // Kademeler de o günkü haliyle ayrılır; sonra iki program ayrı yönetilir. Kademe yoksa o da yazılır:
      // şubenin önceki ayrılığından kalan kademeler geri gelmez.
      const tiers = await tierRow(tx, branch.businessId, null);
      await writeTiers(tx, { accountId: access.accountId, businessId: branch.businessId, membershipId: access.membershipId, name: by }, branchId, { enabled: !!tiers?.enabled, resetMonths: tiers?.resetMonths ?? null, tiers: (tiers?.tiers ?? []) as unknown as Tier[] }, startedAt);
      if (ids.length) {
        await tx.$executeRaw`INSERT INTO loyalty_branch_wallets (id, account_id, member_id, branch_id, balance, earned_total, redeemed_total, last_activity_at)
          SELECT gen_random_uuid(), account_id, id, ${branchId}::uuid, balance, earned_total, redeemed_total, last_activity_at FROM loyalty_members WHERE account_id = ${access.accountId}::uuid AND id = ANY(${ids}::uuid[])
          ON CONFLICT (member_id, branch_id) DO UPDATE SET balance = loyalty_branch_wallets.balance + EXCLUDED.balance, earned_total = loyalty_branch_wallets.earned_total + EXCLUDED.earned_total, redeemed_total = loyalty_branch_wallets.redeemed_total + EXCLUDED.redeemed_total`;
        await tx.$executeRaw`UPDATE loyalty_members SET balance = 0, earned_total = 0, redeemed_total = 0, last_activity_at = NULL WHERE account_id = ${access.accountId}::uuid AND id = ANY(${ids}::uuid[])`;
        await this.relabel(tx, access.accountId, ids, null, branchId);
      }
      await audit(tx, access, { action: 'loyalty.branch_split', entityType: 'LOYALTY_BRANCH_PROGRAM', entityId: own.id, meta: { branchId, branchName: branch.name, ...moved } });
      return { branchId, program: programView(own), moved };
    }, MOVE);
  }

  join(access: Access, branchId: string, confirm: PoolCount) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const branch = await this.movable(tx, access, branchId);
      await this.lock(tx, access, branch);
      const own = await ownProgram(tx, branchId);
      if (!own) throw conflict('NO_OWN_PROGRAM', NO_OWN_PROGRAM);
      const blocked = await this.blocker(tx, branch, true);
      if (blocked) throw blocked;
      await tx.$queryRaw`SELECT m.id FROM loyalty_members m JOIN loyalty_branch_wallets w ON w.member_id = m.id AND w.account_id = m.account_id WHERE w.account_id = ${access.accountId}::uuid AND w.branch_id = ${branchId}::uuid ORDER BY m.id FOR NO KEY UPDATE OF m`;
      const moved = await this.walletCount(tx, branchId);
      this.confirmed(moved, confirm);
      const ids = (await tx.loyaltyBranchWallet.findMany({ where: { branchId }, select: { memberId: true } })).map((w) => w.memberId);
      await tx.$executeRaw`UPDATE loyalty_members m SET balance = m.balance + w.balance, earned_total = m.earned_total + w.earned_total, redeemed_total = m.redeemed_total + w.redeemed_total,
          last_activity_at = GREATEST(m.last_activity_at, w.last_activity_at)
        FROM loyalty_branch_wallets w WHERE m.account_id = ${access.accountId}::uuid AND w.account_id = m.account_id AND w.member_id = m.id AND w.branch_id = ${branchId}::uuid`;
      await tx.loyaltyBranchWallet.deleteMany({ where: { branchId } });
      await this.relabel(tx, access.accountId, ids, branchId, null);
      await tx.loyaltyBranchProgram.update({ where: { id: own.id }, data: { endedAt: new Date() } });
      await audit(tx, access, { action: 'loyalty.branch_joined', entityType: 'LOYALTY_BRANCH_PROGRAM', entityId: own.id, meta: { branchId, branchName: branch.name, ...moved } });
      return { branchId, moved };
    }, MOVE);
  }

  save(access: Access, branchId: string, dto: ProgramRulesDto) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const { businessId } = await coveredBranch(tx, access, branchId, MANAGE);
      await lockRules(tx, access.accountId, businessId);
      const own = await ownProgram(tx, branchId);
      if (!own) throw conflict('NO_OWN_PROGRAM', NO_OWN_PROGRAM);
      // Boş gelen alan aynen kalır; yalnız indirim tavanı ve kullanım süresi boş olabilir.
      const { stampReward, discountCap, expiryDays, ...rest } = dto;
      const rules = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null)) as typeof rest;
      const row = await tx.loyaltyBranchProgram.update({
        where: { id: own.id },
        data: { ...rules, discountCap, expiryDays, name: dto.name.trim(), stampReward: stampReward?.trim() || own.stampReward, updatedById: access.membershipId, updatedByName: await actorName(tx, access) },
      });
      await audit(tx, access, { action: 'loyalty.branch_program_saved', entityType: 'LOYALTY_BRANCH_PROGRAM', entityId: own.id, meta: { branchId, ...changed(own, row, AUDITED_RULES.filter((k) => k !== 'type')) } });
      return programView(row);
    });
  }

  /** Kart ve bakiye taşımak işletmenin bütün şubelerini etkiler: işletmenin tamamında yetki ister. */
  private async movable(tx: Tx, access: Access, branchId: string): Promise<FinBranch> {
    const branch = await coveredBranch(tx, access, branchId, MANAGE);
    if (!access.coversBusiness('LOYALTY_MANAGE', branch.businessId)) throw new ForbiddenException('Sadakat programını işletmenin tamamında sadakat yönetme yetkisi olan kişi değiştirir.');
    return branch;
  }

  /** Program satırı kilitlenir: taşıma, tür değişikliği ve bakiyeye yazan işlemler sıraya girer. */
  private async lock(tx: Tx, access: Access, branch: FinBranch) {
    await lockProgram(tx, access.accountId, branch.businessId);
    const main = await tx.loyaltyProgram.findUnique({ where: { businessId: branch.businessId } });
    if (!main) throw new NotFoundException('Sadakat programı bulunamadı.');
    return main;
  }

  private async blocker(tx: Tx, branch: FinBranch, joining: boolean) {
    const open = (await tx.posTicket.findMany({ where: { branchId: branch.id, status: 'OPEN' }, select: { id: true } })).map((t) => t.id);
    const paid = open.length ? await tx.posTicketPayment.groupBy({ by: ['ticketId'], where: { ticketId: { in: open }, kind: 'LOYALTY', status: { in: ['SUCCESS', 'PENDING'] } } }) : [];
    const tickets = paid.length;
    if (tickets) return conflict('LOYALTY_OPEN_TICKETS', tmsg('Şubede sadakat kullanılmış {n} açık adisyon var. Önce bunları kapatın ya da sadakat ödemesini geri alın.', { n: tickets }), { tickets });
    if (joining) return null;
    if (branch.archived) return new BadRequestException('Arşivlenmiş şubeye kayıt girilemez.');
    if (!(await tx.loyaltyProgram.count({ where: { businessId: branch.businessId } }))) return new NotFoundException('Sadakat programı bulunamadı.');
    const owns = await tx.loyaltyBranchProgram.findMany({ where: { businessId: branch.businessId, endedAt: null }, select: { branchId: true } });
    const others = await tx.branch.count({ where: { businessId: branch.businessId, archivedAt: null, id: { notIn: [branch.id, ...owns.map((o) => o.branchId)] } } });
    return others ? null : conflict('LOYALTY_LAST_BRANCH', 'Ortak programda en az bir şube kalmalı.');
  }

  private confirmed(now: PoolCount, confirm: PoolCount) {
    if (now.cards !== confirm.cards || now.balance !== confirm.balance) throw conflict('LOYALTY_MOVE_CHANGED', 'Etkilenen kart ya da bakiye değişti. Son hâlini görüp yeniden onaylayın.', { moving: now });
  }

  private async count(tx: Tx, from: Prisma.Sql): Promise<PoolCount> {
    const [row] = await tx.$queryRaw<{ cards: number; balance: number }[]>(Prisma.sql`SELECT count(*)::int AS cards, COALESCE(SUM(m.balance), 0)::float8 AS balance ${from}`);
    return row;
  }

  private async walletCount(tx: Tx, branchId: string): Promise<PoolCount> {
    const r = await tx.loyaltyBranchWallet.aggregate({ where: { branchId, member: { deletedAt: null } }, _count: true, _sum: { balance: true } });
    return { cards: r._count, balance: r._sum.balance ?? 0 };
  }

  private async relabel(tx: Tx, accountId: string, ids: string[], from: string | null, to: string | null) {
    const same = Prisma.sql`account_id = ${accountId}::uuid AND member_id = ANY(${ids}::uuid[]) AND program_branch_id IS NOT DISTINCT FROM ${from}::uuid`;
    await tx.$executeRaw(Prisma.sql`UPDATE loyalty_transactions SET program_branch_id = ${to}::uuid WHERE ${same}`);
    await tx.$executeRaw(Prisma.sql`UPDATE loyalty_adjust_requests SET program_branch_id = ${to}::uuid WHERE ${same}`);
  }
}

const move = (branch: FinBranch, op: '=' | '<>') => Prisma.sql`EXISTS (SELECT 1 FROM loyalty_transactions x WHERE x.account_id = m.account_id AND x.member_id = m.id AND x.program_branch_id IS NULL AND x.branch_id ${Prisma.raw(op)} ${branch.id}::uuid)`;
const cards = (accountId: string, branch: FinBranch) => Prisma.sql`FROM loyalty_members m WHERE m.account_id = ${accountId}::uuid AND m.business_id = ${branch.businessId}::uuid AND m.deleted_at IS NULL`;

/** Yalnız bu şubede işlem görmüş (ya da burada açılıp hiç kullanılmamış) kartlar. */
const movingCards = (accountId: string, branch: FinBranch) => Prisma.sql`${cards(accountId, branch)} AND (${move(branch, '=')} OR m.branch_id = ${branch.id}::uuid) AND NOT ${move(branch, '<>')}`;
/** Bu şubede de, başka şubede de işlem görmüş kartlar. */
const stayingCards = (accountId: string, branch: FinBranch) => Prisma.sql`${cards(accountId, branch)} AND ${move(branch, '=')} AND ${move(branch, '<>')}`;

const programView = (p: LoyaltyBranchProgram) => ({
  name: p.name, active: p.active, stampThreshold: p.stampThreshold, stampReward: p.stampReward, earnRateBp: p.earnRateBp, minSpend: p.minSpend,
  discountRateBp: p.discountRateBp, discountCap: p.discountCap, discountFrequency: p.discountFrequency, expiryDays: p.expiryDays,
  startedAt: p.startedAt.toISOString(), updatedByName: p.updatedByName, updatedAt: p.updatedAt.toISOString(),
});
