import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit, type AuditAction } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { switchOnModules } from '../billing/billing.service';
import { addFreePeriod, FREE_LIMITS } from '../billing/free-grants';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { isStandardModule, MODULES, STANDARD_MODULES } from '../modules/modules';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { GrantFreeDto, ReasonDto } from './dto';
import { platformAudit } from './platform-audit';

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
      const [items, branches] = await Promise.all([
        tx.accountFreeGrant.findMany({
          where: { accountId },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: 100,
          select: { id: true, module: true, amount: true, unit: true, startsAt: true, endsAt: true, reason: true, createdAt: true, revokedAt: true, branch: { select: { id: true, name: true } } },
        }),
        tx.branch.findMany({
          where: { accountId, archivedAt: null, business: { archivedAt: null } },
          select: { id: true, name: true, business: { select: { name: true } } },
          orderBy: { name: 'asc' },
        }),
      ]);
      await platformAudit(tx, actor.userId, { action: 'account.free_listed', accountId });
      return {
        items: items.map(({ module, ...g }) => ({ ...g, membership: module ?? 'STANDARD' })),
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
      // Ücretsiz süre eldeki hakkı yemez: süren deneme, ödenmiş dönem ya da önceki tanım bitince başlar.
      let start = now;
      if (open && !subscription) {
        const end = account.status === 'TRIAL' ? account.trialEndsAt : account.accessEndsAt;
        if (!end) throw new ConflictException('Bu hesapta bütün modüller zaten süresiz açık.');
        start = end;
      } else if (open && subscription && (!module || subscription.modules.includes(module)) && subscription.currentPeriodEnd > now) {
        start = subscription.currentPeriodEnd;
      }
      const earlier = await tx.accountFreeGrant.findMany({ where: { accountId, revokedAt: null, endsAt: { gt: now } } });
      const covers = (g: { branchId: string | null }) => !g.branchId || g.branchId === branchId;
      for (const g of earlier) if (g.module === module && covers(g) && g.endsAt > start) start = g.endsAt;
      // Ek modül tek başına hesabı açmaz.
      if (module && !(open && subscription) && !earlier.some((g) => !g.module && covers(g) && g.endsAt > start)) {
        throw new ConflictException('Bu tarihte hesabın aboneliği yok. Önce standart abonelik için ücretsiz süre tanımlayın.');
      }
      const endsAt = addFreePeriod(start, dto.amount, dto.unit);
      const row = await tx.accountFreeGrant.create({
        data: { accountId, branchId, module, amount: dto.amount, unit: dto.unit, startsAt: start, endsAt, reason: dto.reason, createdById: actor.userId },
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
      await this.refresh(tx, accountId);
      const meta = { membership: row.module ?? 'STANDARD', branchId: row.branchId, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() };
      await platformAudit(tx, actor.userId, { action: 'account.free_revoked', accountId, targetType: 'account', targetId: accountId, reason: dto.reason, meta });
      await this.tenantAudit(tx, accountId, 'platform.free_revoked', id, meta);
      return { ok: true };
    });
  }

  /** Hesap satırındaki bitiş anlarını geçerli tanımlardan yeniden yazar. */
  private async refresh(tx: Tx, accountId: string) {
    const rows = await tx.accountFreeGrant.findMany({ where: { accountId, revokedAt: null }, select: { module: true, endsAt: true } });
    const latest = (ends: Date[]) => (ends.length ? new Date(Math.max(...ends.map((d) => d.getTime()))) : null);
    await tx.account.update({
      where: { id: accountId },
      data: { freeAccessUntil: latest(rows.filter((r) => !r.module).map((r) => r.endsAt)), freeGrantsUntil: latest(rows.map((r) => r.endsAt)) },
    });
  }

  private tenantAudit(tx: Tx, accountId: string, action: AuditAction, entityId: string, meta: Record<string, unknown>) {
    return audit(tx, { accountId, userId: null }, { action, entityType: 'account', entityId, meta: { ...meta, platform: true } });
  }
}
