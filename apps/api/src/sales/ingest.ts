/**
 * Kasa bağlantısı (push) ucu: kasa programı ya da aracı yazılım, şube için
 * üretilmiş anahtarla satışları gönderir. Marka bağımsızdır; gönderilen
 * biçim `PushSalesDto`'dur.
 *
 *   POST /integrations/sales      Authorization: Bearer ikp_...
 *   GET  /integrations/sales/me   anahtarın bağlı olduğu şube (bağlantı testi)
 *
 * Anahtar veritabanında yalnızca SHA-256 özetiyle durur. Özet, hesap
 * bağlamı olmadan çalışabilen dar bir SECURITY DEFINER fonksiyonuyla
 * çözülür; sonraki bütün işler o hesabın bağlamında, RLS altında yapılır.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Post, Req, UnauthorizedException } from '@nestjs/common';
import { Prisma, SaleStatus, SaleType } from '@prisma/client';
import type { Request } from 'express';

import { effectiveAccountState } from '../billing/account-state';
import { Public } from '../common/decorators';
import { moduleDisabled } from '../modules/errors';
import { isModuleEnabled } from '../modules/module-state';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { PrismaService } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PushSaleDto, PushSalesDto, PushZReportsDto } from './dto';
import { addDays } from '../common/clock';
import { upsertDayClose } from '../pos-hub/pos-hub.service';
import { NormalizedSale, paymentMethodOf } from './normalized';
import { notifySuspicious } from './sale-alerts.service';
import { upsert } from './sales-writer';
import { API_KEY_PREFIX, hashApiKey } from './sources.service';

interface ResolvedKey {
  key_id: string;
  account_id: string;
  branch_id: string;
  source_id: string;
}

const LAST_USED_EVERY_MS = 5 * 60_000;
const PUSH_TIMEOUT_MS = 60_000;

/** TL → kuruş. */
export const kurus = (tl: number) => Math.round(tl * 100);

/** Gönderilen fişi ortak biçime çevirir. Tutarlar pozitif saklanır; iade türüyle ayrılır. */
export function normalizePush(s: PushSaleDto, branchId: string): NormalizedSale {
  const negative = s.total < 0;
  const type: SaleType = s.type ?? (negative ? 'RETURN' : 'SALE');
  const status: SaleStatus = s.status ?? 'COMPLETED';
  return {
    externalId: s.externalId.trim(),
    receiptNo: s.receiptNo?.trim() || null,
    branchId,
    soldAt: new Date(s.soldAt),
    type,
    status,
    total: Math.abs(kurus(s.total)),
    discountTotal: kurus(s.discountTotal ?? 0),
    taxTotal: s.taxTotal === undefined ? null : kurus(s.taxTotal),
    items: (s.items ?? []).map((i) => {
      const unitPrice = Math.abs(kurus(i.unitPrice));
      const quantity = Math.abs(i.quantity);
      const total = i.total === undefined ? Math.round(unitPrice * quantity) : Math.abs(kurus(i.total));
      return {
        name: i.name.trim(),
        category: i.category?.trim() || null,
        productCode: i.code?.trim() || null,
        quantity,
        unitPrice,
        total,
        taxLabel: i.taxLabel?.trim() || null,
        taxRateBp: i.taxRate === undefined ? null : Math.round(i.taxRate * 100),
        staffId: i.staff?.id?.trim() || null,
        staffName: i.staff?.name?.trim() || null,
      };
    }),
    payments: (s.payments ?? []).map((p) => ({ method: paymentMethodOf(p.method), label: p.method.trim().slice(0, 60), amount: Math.abs(kurus(p.amount)) })),
    staffId: s.staff?.id?.trim() || null,
    staffName: s.staff?.name?.trim() || null,
  };
}

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return null;
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

@Injectable()
export class SalesIngestService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Anahtarı çözer; geçersizse 401. */
  async resolve(rawKey: string | null): Promise<ResolvedKey> {
    if (!rawKey || !rawKey.startsWith(API_KEY_PREFIX) || rawKey.length > 200) throw new UnauthorizedException('Geçersiz kasa anahtarı.');
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<ResolvedKey[]>(Prisma.sql`SELECT key_id, account_id, branch_id, source_id FROM sales_api_key_resolve(${hashApiKey(rawKey)})`),
    );
    if (!rows[0]) throw new UnauthorizedException('Geçersiz ya da iptal edilmiş kasa anahtarı.');
    return rows[0];
  }

  async me(rawKey: string | null) {
    const key = await this.resolve(rawKey);
    return this.db.run({ accountId: key.account_id }, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: key.branch_id }, select: { id: true, name: true, timezone: true, business: { select: { id: true, name: true, timezone: true } } } });
      if (!branch) throw new UnauthorizedException('Geçersiz kasa anahtarı.');
      return {
        branch: { id: branch.id, name: branch.name, timezone: branch.timezone ?? branch.business.timezone },
        business: { id: branch.business.id, name: branch.business.name },
      };
    });
  }

  async push(rawKey: string | null, dto: PushSalesDto) {
    const key = await this.resolve(rawKey);
    return this.db.run(
      { accountId: key.account_id },
      async (tx) => {
        const account = await tx.account.findUnique({ where: { id: key.account_id } });
        if (!account) throw new UnauthorizedException('Geçersiz kasa anahtarı.');
        const state = effectiveAccountState(account);
        if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') {
          throw new ForbiddenException({ statusCode: 403, code: 'ACCOUNT_READ_ONLY', message: 'Hesap salt okunur; satış kabul edilmiyor.' });
        }
        if (!(await isModuleEnabled(tx, 'SALES'))) throw moduleDisabled('SALES');
        const branch = await tx.branch.findUnique({ where: { id: key.branch_id }, select: { businessId: true, archivedAt: true, business: { select: { currency: true } } } });
        if (!branch || branch.archivedAt) throw new ForbiddenException('Şube kapatılmış; satış kabul edilmiyor.');
        const sales = dto.sales.map((s) => normalizePush(s, key.branch_id));
        const { watch, ...result } = await upsert(tx, { accountId: key.account_id, businessId: branch.businessId, sourceId: key.source_id, currency: branch.business.currency }, sales);
        await notifySuspicious(tx, this.notifications, key.account_id, watch);
        const k = await tx.salesApiKey.findUnique({ where: { id: key.key_id }, select: { lastUsedAt: true } });
        if (!k?.lastUsedAt || Date.now() - k.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
          await tx.salesApiKey.update({ where: { id: key.key_id }, data: { lastUsedAt: new Date() } });
        }
        return { received: dto.sales.length, ...result };
      },
      { timeoutMs: PUSH_TIMEOUT_MS },
    );
  }

  /** Kasanın gün sonu (Z) raporları: aynı gün ve Z no tekrar gelirse güncellenir. */
  async pushZReports(rawKey: string | null, dto: PushZReportsDto) {
    const key = await this.resolve(rawKey);
    return this.db.run({ accountId: key.account_id }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: key.account_id } });
      if (!account) throw new UnauthorizedException('Geçersiz kasa anahtarı.');
      const state = effectiveAccountState(account);
      if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') {
        throw new ForbiddenException({ statusCode: 403, code: 'ACCOUNT_READ_ONLY', message: 'Hesap salt okunur; rapor kabul edilmiyor.' });
      }
      if (!(await isModuleEnabled(tx, 'SALES'))) throw moduleDisabled('SALES');
      if (!(await isModuleEnabled(tx, 'POS_HUB'))) throw moduleDisabled('POS_HUB');
      const branch = await tx.branch.findUnique({ where: { id: key.branch_id }, select: { businessId: true, archivedAt: true } });
      if (!branch || branch.archivedAt) throw new ForbiddenException('Şube kapatılmış; rapor kabul edilmiyor.');
      const today = new Date().toISOString().slice(0, 10);
      let saved = 0;
      for (const z of dto.zReports) {
        const d = new Date(`${z.businessDate}T00:00:00.000Z`);
        if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== z.businessDate || z.businessDate > addDays(today, 1)) {
          throw new BadRequestException(`Geçersiz gün: ${z.businessDate}`);
        }
        await upsertDayClose(tx, {
          accountId: key.account_id,
          businessId: branch.businessId,
          branchId: key.branch_id,
          sourceId: key.source_id,
          businessDate: z.businessDate,
          zNo: z.zNo?.trim() || null,
          total: Math.round(z.total * 100),
          receiptCount: z.receiptCount ?? null,
          cashTotal: z.cashTotal === undefined ? null : Math.round(z.cashTotal * 100),
          cardTotal: z.cardTotal === undefined ? null : Math.round(z.cardTotal * 100),
          origin: 'PUSH',
        });
        saved++;
      }
      return { received: dto.zReports.length, saved };
    });
  }
}

@Controller('integrations/sales')
@Public()
export class SalesIngestController {
  constructor(private readonly ingest: SalesIngestService) {}

  @Get('me')
  @RateLimit(...LIMITS.salesPush)
  me(@Req() req: Request) {
    return this.ingest.me(bearer(req));
  }

  @Post()
  @HttpCode(200)
  @RateLimit(...LIMITS.salesPush)
  push(@Req() req: Request, @Body() dto: PushSalesDto) {
    return this.ingest.push(bearer(req), dto);
  }

  /** Gün sonu (Z) raporları — kasa bağlantı merkezi modülü açıksa. */
  @Post('z-reports')
  @HttpCode(200)
  @RateLimit(...LIMITS.salesPush)
  pushZ(@Req() req: Request, @Body() dto: PushZReportsDto) {
    return this.ingest.pushZReports(bearer(req), dto);
  }
}
