import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Header, Headers, HttpException,
  Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, UnauthorizedException,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { randomBytes, randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { audit } from '../audit/audit';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { RATE_LIMITER, RateLimit, type RateLimiter } from '../common/rate-limit';
import { openItems } from '../pos/open-items';
import { PrismaService, type Tx } from '../db/prisma.service';
import { coveredBranch, type FinBranch } from '../finance/finance-common';
import { branchBlocks } from '../modules/branch-policy';
import { moduleDisabled } from '../modules/errors';
import { mobileSummary, summaryCurrencies } from '../pos/mobile-report';
import { currencyCode } from '../sales/currency';
import { hashApiKey } from '../sales/sources.service';

const scopes = ['sales:read', 'products:read'] as const;
type Scope = typeof scopes[number];
type KeyInfo = {
  id: string; name: string; prefix: string; scopes: Scope[];
  createdAt: Date; expiresAt: Date; revokedAt: Date | null;
};

class IssueDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(2, 80) @Matches(/^[^\u0000-\u001f\u007f]+$/u) name!: string;
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(2) @ArrayUnique() @IsIn(scopes, { each: true }) scopes!: Scope[];
  @IsInt() @Min(1) @Max(365) expiresInDays!: number;
}

class ProductsQuery {
  @IsOptional() @IsUUID() after?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

function requireManager(access: Access) {
  if (!access.moduleEnabled('API_ACCESS')) throw moduleDisabled('API_ACCESS');
  if (!access.has('ACCOUNT_MANAGE') || !access.has('API_MANAGE')) throw new ForbiddenException('API anahtarlarını yönetme yetkiniz yok.');
}

async function authorizedSite(tx: Tx, access: Access, id: string, requested: readonly Scope[]) {
  requireManager(access);
  const site = await coveredBranch(tx, access, id, ['API_MANAGE'], { active: true });
  const disabled = (await branchBlocks(tx, access.accountId)).find(b => b.branchId === site.id)?.blocked;
  for (const key of ['API_ACCESS', 'SALES', 'POS'] as const) {
    if (!access.moduleEnabled(key) || disabled?.includes(key)) throw moduleDisabled(key);
  }
  for (const scope of requested) {
    const permission = scope === 'sales:read' ? 'SALES_VIEW' : 'POS_MANAGE';
    if (!access.coversBranch(permission, site)) throw new ForbiddenException('Bu şubede seçilen veri için yetkiniz yok.');
  }
  return site;
}

@Controller('open-api/branches/:branchId/keys')
@RequirePermission('API_MANAGE')
export class BranchKeysController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string) {
    requireManager(access);
    return this.db.run(access, async tx => {
      const items = await tx.$queryRaw<KeyInfo[]>`
        SELECT id, name, prefix, scopes, created_at AS "createdAt", expires_at AS "expiresAt", revoked_at AS "revokedAt"
        FROM open_api_keys WHERE account_id=${access.accountId}::uuid AND branch_id=${branchId}::uuid
        ORDER BY created_at DESC, id`;
      return { items };
    });
  }

  @Post()
  @RateLimit({ name: 'open-api-issue', by: ['user'], limit: 10, windowSec: 60 })
  @Header('Cache-Control', 'no-store')
  async issue(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() body: IssueDto) {
    return this.db.run(access, async tx => {
      const site = await authorizedSite(tx, access, branchId, body.scopes);
      const key = 'iko_' + randomBytes(32).toString('base64url');
      const [item] = await tx.$queryRaw<KeyInfo[]>`
        INSERT INTO open_api_keys (id, account_id, branch_id, membership_id, name, prefix, digest, scopes, expires_at)
        VALUES (${randomUUID()}::uuid, ${access.accountId}::uuid, ${site.id}::uuid, ${access.membershipId}::uuid,
          ${body.name}, ${key.slice(0,12)}, ${hashApiKey(key)}, ${body.scopes}::text[], now()+${body.expiresInDays}::int * interval '24 hours')
        RETURNING id, name, prefix, scopes, created_at AS "createdAt", expires_at AS "expiresAt", revoked_at AS "revokedAt"`;
      await audit(tx, access, { action: 'open_api.created', entityType: 'OpenApiKey', entityId: item.id,
        meta: { branchId: site.id, scopes: body.scopes, expiresAt: item.expiresAt.toISOString() } });
      return { key, item };
    });
  }

  // A branch pause must not prevent account administrators from revoking a credential.
  @Delete(':id')
  @Header('Cache-Control', 'no-store')
  async revoke(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Param('id', ParseUUIDPipe) id: string) {
    requireManager(access);
    return this.db.run(access, async tx => {
      const changed = await tx.$executeRaw`UPDATE open_api_keys SET revoked_at=clock_timestamp()
        WHERE account_id=${access.accountId}::uuid AND branch_id=${branchId}::uuid AND id=${id}::uuid AND revoked_at IS NULL`;
      if (!changed) throw new NotFoundException('Etkin anahtar bulunamadı.');
      await audit(tx, access, { action: 'open_api.revoked', entityType: 'OpenApiKey', entityId: id, meta: { branchId } });
      return { ok: true };
    });
  }
}

const invalid = () => new UnauthorizedException('API anahtarı geçersiz veya süresi dolmuş.');

@Controller('external/v1')
@Public()
@RateLimit({ name: 'external-read-ip', by: ['ip'], limit: 120, windowSec: 60 })
export class ExternalReadController {
  constructor(private readonly db: PrismaService, private readonly accessService: AccessService,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter) {}

  private async read<T>(authorization: string | undefined, scope: Scope, query: (tx: Tx, site: FinBranch, accountId: string) => Promise<T>) {
    const key = /^Bearer (iko_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1];
    if (!key) throw invalid();
    const digest = hashApiKey(key);
    const [hit] = await this.db.run({}, tx => tx.$queryRaw<{id:string; account_id:string; user_id:string}[]>`
      SELECT id, account_id, user_id FROM open_api_resolve(${digest})`);
    if (!hit) throw invalid();
    const rate = this.limiter.hit('external-read:' + hit.id, 60, 60_000);
    if (!rate.allowed) throw new HttpException({ message: 'İstek sınırı aşıldı.', retryAfterSec: rate.retryAfterSec }, 429);
    const issuer = await this.accessService.load(hit.user_id, hit.account_id);
    if (!issuer.ok || !['TRIAL','ACTIVE'].includes(issuer.accountStatus)) throw invalid();
    const { access } = issuer;
    const accountId = hit.account_id;
    return this.db.run({ accountId }, async tx => {
      const [entry] = await tx.$queryRaw<{branch_id:string; scopes:Scope[]}[]>`
        SELECT branch_id, scopes FROM open_api_keys WHERE account_id=${accountId}::uuid AND id=${hit.id}::uuid
          AND membership_id=${access.membershipId}::uuid AND digest=${digest} AND revoked_at IS NULL AND expires_at>clock_timestamp()
          FOR SHARE`;
      if (!entry) throw invalid();
      if (!entry.scopes.includes(scope)) throw new ForbiddenException('Bu anahtar istenen kapsamı içermiyor.');
      const site = await authorizedSite(tx, access, entry.branch_id, [scope]);
      const business = await tx.business.findUniqueOrThrow({ where: { id: site.businessId, accountId }, select: { currency: true } });
      const payload = await query(tx, site, accountId);
      await audit(tx, { accountId }, { action: 'open_api.read', entityType: 'OpenApiKey', entityId: hit.id,
        meta: { branchId: site.id, scope } });
      return { branchId: site.id, currency: business.currency, ...payload };
    });
  }

  @Get('summary')
  @Header('Cache-Control', 'no-store')
  summary(@Headers('authorization') auth: string | undefined, @Query() query: Record<string, unknown>) {
    if (Object.keys(query).length) throw new BadRequestException('Günlük özet parametre kabul etmez.');
    return this.read(auth, 'sales:read', async (tx, site, accountId) => {
      const now = new Date();
      const { localFrom, localTo, revenue, receipts } = await mobileSummary(tx, accountId, site, now);
      // Birim satışın saklanan kodudur; satış yoksa işletme ayarı kalır. Gün içinde
      // değişmişse farklı birimler toplanmaz.
      const currencies = [...new Set((await summaryCurrencies(tx, accountId, site, now)).map(currencyCode))].sort();
      if (currencies.length > 1) return { localFrom, localTo, currency: null, currencies, revenue: null, receipts };
      return { localFrom, localTo, revenue, receipts, ...(currencies.length ? { currency: currencies[0] } : {}) };
    });
  }

  @Get('products')
  @Header('Cache-Control', 'no-store')
  products(@Headers('authorization') auth: string | undefined, @Query() q: ProductsQuery) {
    return this.read(auth, 'products:read', async (tx, site, accountId) => {
      const limit = q.limit ?? 50;
      const rows = await openItems((after, take) => tx.posMenuItem.findMany({
        where: { accountId, businessId: site.businessId, active: true, archivedAt: null, ...(after ? { id: { gt: after } } : {}) },
        select: { id: true, name: true, openPrice: true, price: true, menuCategory: { select: { name: true } },
          prices: { where: { branchId: site.id }, select: { price: true, available: true }, take: 1 } },
        orderBy: { id: 'asc' }, take,
      }), q.after, limit + 1);
      const items = rows.slice(0, limit).map(row => ({
        id: row.id, name: row.name, category: row.menuCategory?.name ?? null,
        price: row.openPrice ? null : row.prices[0]?.price ?? row.price,
      }));
      return { items, nextCursor: rows.length > limit ? items[limit - 1].id : null };
    });
  }
}
