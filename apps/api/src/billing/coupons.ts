import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsString, IsUUID, Matches, Max, Min, ValidateIf } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { isStandardModule, MODULES, paidModules, MODULE_KEYS, type ModuleKey } from '../modules/modules';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from '../platform/decorators';
import { platformAudit } from '../platform/platform-audit';
import { periodMonths, type PricingConfig, type Quote, vatOf } from './pricing';

const codeFormat = /^[A-Za-z0-9_-]{4,40}$/;
const invalid = () => new BadRequestException('İndirim kodu geçersiz veya bu siparişe uygulanamıyor.');

type Offer = { percent: number; module: ModuleKey | null; branch_id: string | null };
type Coupon = {
  id: string; accountId: string | null; branchId: string | null; module: ModuleKey | null;
  code: string; percent: number; expiresAt: Date; disabledAt: Date | null; createdAt: Date;
};

/** Used both for preview and in the account-locked first payment transaction.
 * A quote never redeems a code. Recurring module/base rates remain unchanged. */
export async function applyCoupon(tx: Tx, accountId: string, code: string, q: Quote, pricing: PricingConfig): Promise<Quote & { discountKurus: number }> {
  if (!codeFormat.test(code)) throw invalid();
  if (await tx.subscription.findUnique({ where: { accountId }, select: { accountId: true } }) ||
      await tx.payment.findFirst({ where: { accountId, kind: 'NEW', status: 'SUCCEEDED' }, select: { id: true } })) {
    throw new BadRequestException('İndirim kodu yalnızca ilk abonelik ödemesinde kullanılabilir.');
  }
  const [offer] = await tx.$queryRaw<Offer[]>`
    SELECT percent,module,branch_id FROM billing_coupon_lookup(${code.toUpperCase()})
    WHERE app_current_account_id()=${accountId}::uuid`;
  if (!offer || (offer.branch_id && !offer.module)) throw invalid();
  let eligible = q.netKurus;
  if (offer.module) {
    const line = q.moduleLines.find(m => m.key === offer.module);
    if (!line) throw invalid();
    const monthly = offer.branch_id ? line.perBranchMonthlyKurus : line.monthlyNetKurus;
    eligible = monthly * periodMonths(pricing, q.period);
  }
  const discountKurus = Math.round(eligible * offer.percent / 100);
  if (!Number.isSafeInteger(discountKurus) || discountKurus < 1 || discountKurus >= q.netKurus) throw invalid();
  const netKurus = q.netKurus - discountKurus;
  const taxKurus = vatOf(pricing, netKurus);
  return { ...q, discountKurus, netKurus, taxKurus, totalKurus: netKurus + taxKurus };
}

class IssueCoupon {
  @IsString() @Matches(codeFormat) code!: string;
  @IsInt() @Min(1) @Max(99) percent!: number;
  @IsISO8601({ strict: true, strictSeparator: true }) @Matches(/T.*(?:Z|[+-]\d\d:\d\d)$/) expiresAt!: string;
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() allAccounts?: boolean;
  @ValidateIf((_, v) => v !== undefined) @IsUUID() branchId?: string;
  @ValidateIf((_, v) => v !== undefined) @IsIn(paidModules(MODULE_KEYS)) module?: ModuleKey;
}

@Controller('platform/accounts/:accountId/coupons')
@PlatformOnly('ADMIN')
export class PlatformCouponsController {
  constructor(private readonly db: PrismaService) {}

  private run<T>(actor: PlatformActor, accountId: string, work: (tx: Tx) => Promise<T>) {
    return this.db.run({ userId: actor.userId, accountId }, async tx => {
      if (!await tx.account.findUnique({ where: { id: accountId }, select: { id: true } })) throw new NotFoundException('Hesap bulunamadı.');
      return work(tx);
    });
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentPlatformAdmin() actor: PlatformActor, @Param('accountId', ParseUUIDPipe) accountId: string) {
    return this.run(actor, accountId, async tx => {
      const items = await tx.$queryRaw<Coupon[]>`
        SELECT id,account_id AS "accountId",branch_id AS "branchId",module,code,percent,
               expires_at AS "expiresAt",created_at AS "createdAt",disabled_at AS "disabledAt"
        FROM billing_coupons WHERE account_id IS NULL OR account_id=${accountId}::uuid ORDER BY created_at DESC,id`;
      const branches = await tx.branch.findMany({
        where: { accountId, archivedAt: null, business: { archivedAt: null } },
        select: { id: true, name: true, business: { select: { name: true } } }, orderBy: { name: 'asc' },
      });
      await platformAudit(tx, actor.userId, { action: 'coupon.listed', accountId });
      return { items, branches: branches.map(b => ({ id: b.id, name: b.name, businessName: b.business.name })),
        modules: MODULES.filter(m => !isStandardModule(m.key)).map(({ key, label }) => ({ key, label })) };
    });
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'coupon-create', limit: 30, windowSec: 60, by: ['user'] })
  create(@CurrentPlatformAdmin() actor: PlatformActor, @Param('accountId', ParseUUIDPipe) accountId: string, @Body() body: IssueCoupon) {
    const expires = new Date(body.expiresAt);
    if (!Number.isFinite(expires.getTime()) || expires.getTime() <= Date.now()) throw new BadRequestException('Gelecekte bir bitiş zamanı seçin.');
    if (body.branchId && (body.allAccounts || !body.module)) throw new BadRequestException('Şube indirimi için tek hesap ve bir modül seçin.');
    return this.run(actor, accountId, async tx => {
      if (body.branchId && !await tx.branch.findFirst({
        where: { id: body.branchId, accountId, archivedAt: null, business: { archivedAt: null } }, select: { id: true },
      })) throw new BadRequestException('Bu hesapta etkin bir şube seçin.');
      const target = body.allAccounts ? null : accountId;
      const [item] = await tx.$queryRaw<Coupon[]>`
        INSERT INTO billing_coupons(id,account_id,branch_id,module,code,percent,expires_at)
        SELECT ${randomUUID()}::uuid,${target}::uuid,${body.branchId ?? null}::uuid,${body.module ?? null}::text,
          ${body.code.toUpperCase()},${body.percent}::int,${expires}::timestamptz
        WHERE ${expires}::timestamptz > clock_timestamp()
        ON CONFLICT(code) DO NOTHING
        RETURNING id,account_id AS "accountId",branch_id AS "branchId",module,code,percent,
                  expires_at AS "expiresAt",created_at AS "createdAt",disabled_at AS "disabledAt"`;
      if (!item) throw new ConflictException('Kod zaten kullanılıyor veya bitiş zamanı geçti.');
      await platformAudit(tx, actor.userId, { action: 'coupon.created', accountId: target, targetType: 'coupon', targetId: item.id,
        meta: { allAccounts: !target, branchId: item.branchId, module: item.module, percent: item.percent, expiresAt: expires.toISOString() } });
      return { item };
    });
  }

  @Delete(':id')
  @Header('Cache-Control', 'no-store')
  disable(@CurrentPlatformAdmin() actor: PlatformActor, @Param('accountId', ParseUUIDPipe) accountId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(actor, accountId, async tx => {
      const [row] = await tx.$queryRaw<{ account_id: string | null }[]>`
        UPDATE billing_coupons SET disabled_at=clock_timestamp()
        WHERE id=${id}::uuid AND (account_id IS NULL OR account_id=${accountId}::uuid) AND disabled_at IS NULL
        RETURNING account_id`;
      if (!row) throw new NotFoundException('Etkin kod bulunamadı.');
      await platformAudit(tx, actor.userId, { action: 'coupon.disabled', accountId: row.account_id, targetType: 'coupon', targetId: id,
        meta: { allAccounts: row.account_id === null } });
      return { ok: true };
    });
  }
}
