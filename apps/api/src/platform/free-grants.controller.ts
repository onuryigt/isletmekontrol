import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit, type AuditAction } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { switchOnModules } from '../billing/billing.service';
import { addFreePeriod, FREE_LIMITS, type FreeUnit } from '../billing/free-grants';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { isStandardModule, MODULES, STANDARD_MODULES } from '../modules/modules';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { GrantFreeDto, ReasonDto } from './dto';
import { platformAudit } from './platform-audit';

/**
 * Üyeliğin deneme ya da ödemeyle elde olduğu son an; elde değilse `now`. Süresiz açık hesapta null.
 */
function paidUntil(
  account: Parameters<typeof effectiveAccountState>[0],
  subscription: { modules: string[]; currentPeriodEnd: Date } | null,
  module: string | null,
  now: Date,
): Date | null {
  if (effectiveAccountState({ ...account, freeAccessUntil: null }, now).status === 'READ_ONLY') return now;
  if (!subscription) return (account.status === 'TRIAL' ? account.trialEndsAt : account.accessEndsAt) ?? null;
  return (!module || subscription.modules.includes(module)) && subscription.currentPeriodEnd > now ? subscription.currentPeriodEnd : now;
}

/** Ücretsiz süre eldeki hakkı yemez: ödenmiş dönem ve aynı şubeyi kapsayan önceki tanımlar bitince başlar. */
function freeStart(paid: Date, earlier: readonly { branchId: string | null; endsAt: Date }[], branchId: string | null): Date {
  return earlier.reduce((start, g) => ((!g.branchId || g.branchId === branchId) && g.endsAt > start ? g.endsAt : start), paid);
}

/** HQ: istenen hesaba ya da şubeye, istenen üyeliğe ücretsiz gün, ay, yıl (bkz. billing/free-grants.ts). */
@Controller('platform/accounts/:accountId/free-grants')
@PlatformOnly('ADMIN')
export class PlatformFreeGrantsController {
  constructor(private readonly db: PrismaService) {}

  private run<T>(actor: PlatformActor, accountId: string, work: (tx: Tx) => Promise<T>) {
    return this.db.run({ userId: actor.userId, accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
      return work(tx);
    });
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentPlatformAdmin() actor: PlatformActor, @Param('accountId', ParseUUIDPipe) accountId: string) {
    return this.db.run({ userId: actor.userId, accountId }, async (tx) => {
      if (!(await tx.account.findUnique({ where: { id: accountId }, select: { id: true } }))) throw new NotFoundException('Hesap bulunamadı.');
      const now = new Date();
      const order = { orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: {
        id: true, module: true, amount: true, unit: true, startsAt: true, endsAt: true, reason: true, createdAt: true, revokedAt: true,
        branch: { select: { id: true, name: true, business: { select: { name: true } } } },
      } } satisfies Prisma.AccountFreeGrantFindManyArgs;
      const [live, past, branches] = await Promise.all([
        // Kaldırılabilen tanımların hepsi görünür; yalnız geçmiş kısaltılır.
        tx.accountFreeGrant.findMany({ where: { accountId, revokedAt: null, endsAt: { gt: now } }, ...order }),
        tx.accountFreeGrant.findMany({ where: { accountId, OR: [{ revokedAt: { not: null } }, { endsAt: { lte: now } }] }, take: 100, ...order }),
        tx.branch.findMany({
          where: { accountId, archivedAt: null, business: { archivedAt: null } },
          select: { id: true, name: true, business: { select: { name: true } } },
          orderBy: { name: 'asc' },
        }),
      ]);
      await platformAudit(tx, actor.userId, { action: 'account.free_listed', accountId });
      return {
        items: [...live, ...past].map(({ module, branch, ...g }) => ({
          ...g, membership: module ?? 'STANDARD', branch: branch && { id: branch.id, name: branch.name, businessName: branch.business.name },
        })),
        branches: branches.map((b) => ({ id: b.id, name: b.name, businessName: b.business.name })),
        memberships: [
          { key: 'STANDARD', label: 'Standart abonelik' },
          ...MODULES.filter((m) => !isStandardModule(m.key)).map(({ key, label }) => ({ key, label })),
        ],
      };
    });
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'free-grant', limit: 30, windowSec: 60, by: ['user'] })
  grant(@CurrentPlatformAdmin() actor: PlatformActor, @Param('accountId', ParseUUIDPipe) accountId: string, @Body() dto: GrantFreeDto) {
    if (dto.amount > FREE_LIMITS[dto.unit]) throw new BadRequestException('Bir seferde en çok 10 yıl tanımlanabilir.');
    const now = new Date();
    const module = dto.membership === 'STANDARD' ? null : dto.membership;
    const branchId = dto.branchId ?? null;
    return this.run(actor, accountId, async (tx) => {
      const same = await tx.accountFreeGrant.findFirst({ where: { id: dto.id, accountId } });
      if (same) {
        if (same.module !== module || same.branchId !== branchId || same.amount !== dto.amount || same.unit !== dto.unit || same.revokedAt) {
          throw new ConflictException('Bu onay başka bir tanımda kullanıldı. Listeyi yenileyip yeniden deneyin.');
        }
        return { id: same.id, startsAt: same.startsAt, endsAt: same.endsAt };
      }
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) throw new NotFoundException('Hesap bulunamadı.');
      if (branchId && !(await tx.branch.findFirst({ where: { id: branchId, accountId, archivedAt: null, business: { archivedAt: null } }, select: { id: true } }))) {
        throw new BadRequestException('Bu hesapta etkin bir şube seçin.');
      }
      const subscription = await tx.subscription.findUnique({ where: { accountId }, select: { modules: true, currentPeriodEnd: true } });
      const base = effectiveAccountState({ ...account, freeAccessUntil: null }, now);
      if (base.reason === 'MANUAL' || base.reason === 'CLOSING') {
        throw new ConflictException('Hesap askıda, elle salt okunur ya da kapatılıyor. Önce hesabı açın.');
      }
      const open = base.status !== 'READ_ONLY';
      const paid = paidUntil(account, subscription, module, now);
      if (!paid) throw new ConflictException('Bu hesapta bütün modüller zaten süresiz açık.');
      const earlier = await tx.accountFreeGrant.findMany({ where: { accountId, revokedAt: null, endsAt: { gt: now } } });
      const start = freeStart(paid, earlier.filter((g) => g.module === module), branchId);
      // Ek modül tek başına hesabı açmaz.
      if (module && !(open && subscription) && !earlier.some((g) => !g.module && (!g.branchId || g.branchId === branchId) && g.endsAt > start)) {
        throw new ConflictException('Bu tarihte hesabın aboneliği yok. Önce standart abonelik için ücretsiz süre tanımlayın.');
      }
      const endsAt = addFreePeriod(start, dto.amount, dto.unit);
      const row = await tx.accountFreeGrant.create({
        data: { id: dto.id, accountId, branchId, module, amount: dto.amount, unit: dto.unit, startsAt: start, endsAt, reason: dto.reason, createdById: actor.userId },
        select: { id: true, startsAt: true, endsAt: true },
      });
      await this.refresh(tx, accountId);
      await switchOnModules(tx, accountId, module ? [module] : STANDARD_MODULES, null);
      const meta = { membership: dto.membership, branchId, amount: dto.amount, unit: dto.unit, startsAt: start.toISOString(), endsAt: endsAt.toISOString() };
      await platformAudit(tx, actor.userId, { action: 'account.free_granted', accountId, targetType: 'account', targetId: accountId, reason: dto.reason, meta });
      await this.tenantAudit(tx, accountId, 'platform.free_granted', row.id, meta);
      return row;
    });
  }

  @Delete(':id')
  @Header('Cache-Control', 'no-store')
  revoke(
    @CurrentPlatformAdmin() actor: PlatformActor,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    const now = new Date();
    return this.run(actor, accountId, async (tx) => {
      const row = await tx.accountFreeGrant.findFirst({ where: { id, accountId, revokedAt: null, endsAt: { gt: now } } });
      if (!row) throw new NotFoundException('Süren bir ücretsiz tanım bulunamadı.');
      await tx.accountFreeGrant.update({ where: { id }, data: { revokedAt: now } });
      const moved = await this.pullForward(tx, accountId, row.module, now);
      await this.refresh(tx, accountId);
      const meta = { ...(moved.length ? { moved } : {}), membership: row.module ?? 'STANDARD', branchId: row.branchId, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() };
      await platformAudit(tx, actor.userId, { action: 'account.free_revoked', accountId, targetType: 'account', targetId: accountId, reason: dto.reason, meta });
      await this.tenantAudit(tx, accountId, 'platform.free_revoked', id, meta);
      return { ok: true };
    });
  }

  /** Kaldırılan tanımın arkasında bekleyenler boşluk kalmasın diye öne gelir; süreleri değişmez, hiçbiri geriye atılmaz. */
  private async pullForward(tx: Tx, accountId: string, module: string | null, now: Date) {
    const account = await tx.account.findUniqueOrThrow({ where: { id: accountId } });
    const subscription = await tx.subscription.findUnique({ where: { accountId }, select: { modules: true, currentPeriodEnd: true } });
    const { reason } = effectiveAccountState({ ...account, freeAccessUntil: null }, now);
    const paid = paidUntil(account, subscription, module, now);
    // Askıdaki ya da kapanan hesapta ödenmiş gün hâlâ duruyor olabilir; bekleyen süre ona karıştırılmaz.
    if (!paid || reason === 'MANUAL' || reason === 'CLOSING') return [];
    const grants = await tx.accountFreeGrant.findMany({ where: { accountId, module, revokedAt: null, endsAt: { gt: now } }, orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }] });
    const settled: typeof grants = [];
    const moved: { id: string; startsAt: string; endsAt: string }[] = [];
    for (const g of grants) {
      const startsAt = freeStart(paid, settled, g.branchId);
      if (g.startsAt <= now || startsAt >= g.startsAt) {
        settled.push(g);
        continue;
      }
      const endsAt = addFreePeriod(startsAt, g.amount, g.unit as FreeUnit);
      await tx.accountFreeGrant.update({ where: { id: g.id }, data: { startsAt, endsAt } });
      settled.push({ ...g, startsAt, endsAt });
      moved.push({ id: g.id, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() });
    }
    return moved;
  }

  /** Hesap satırındaki başlangıç ve bitiş anlarını geçerli tanımlardan yeniden yazar. */
  private async refresh(tx: Tx, accountId: string) {
    const rows = await tx.accountFreeGrant.findMany({ where: { accountId, revokedAt: null }, select: { module: true, startsAt: true, endsAt: true } });
    const now = new Date();
    const standard = rows.filter((r) => !r.module);
    const waiting = standard.filter((r) => r.endsAt > now).map((r) => r.startsAt.getTime());
    const latest = (ends: Date[]) => (ends.length ? new Date(Math.max(...ends.map((d) => d.getTime()))) : null);
    await tx.account.update({
      where: { id: accountId },
      data: {
        freeAccessFrom: waiting.length ? new Date(Math.min(...waiting)) : null,
        freeAccessUntil: latest(standard.map((r) => r.endsAt)),
        freeGrantsUntil: latest(rows.map((r) => r.endsAt)),
      },
    });
  }

  private tenantAudit(tx: Tx, accountId: string, action: AuditAction, entityId: string, meta: Record<string, unknown>) {
    return audit(tx, { accountId, userId: null }, { action, entityType: 'account', entityId, meta: { ...meta, platform: true } });
  }
}
