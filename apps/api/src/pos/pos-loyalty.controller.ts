import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Put, Query, Res } from '@nestjs/common';
import { type LoyaltyTxKind, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import QRCode from 'qrcode';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../finance/finance-common';
import { LoyaltyBusinessQueryDto, SaveProgramDto } from '../loyalty/loyalty.dto';
import { appUrl } from '../mail/mail';
import { isModuleEnabled } from '../modules/module-state';
import { activePaymentMethods } from './payment-methods.service';
import { joinToken } from './loyalty-join.controller';
import { productRules } from './loyalty-products';
import { CARD_SORTS, type CardSort, cardOrder, cardsCsv, hasRange, productTotals, rangeOf } from './loyalty-records';

class ProductDto {
  @IsUUID() itemId!: string;
  @IsInt() @Min(1) @Max(1_000_000) points!: number;
}

class SetupDto extends SaveProgramDto {
  @IsBoolean() productMode!: boolean;
  @IsBoolean() qrTopUp!: boolean;
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => ProductDto) earn!: ProductDto[];
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => ProductDto) rewards!: ProductDto[];
  @IsArray() @ArrayUnique() @ArrayMaxSize(200) @IsUUID('all', { each: true }) excluded!: string[];
  @IsIn(['Kahve', 'Latte', 'Espresso', 'Nane', 'Gece Yarısı', 'Viva Magenta', 'Cloud Dancer']) theme!: string;
  @IsIn(['Kahve', 'Pizza', 'Lahmacun', 'Şarap', 'Restoran', 'Kapaklı Bardak']) icon!: string;
  @IsString() @MaxLength(120) location!: string;
  @IsBoolean() verifyEmail!: boolean;
  @IsString() @MaxLength(22000) appleLogo!: string;
  @IsString() @MaxLength(22000) samsungLogo!: string;
  @IsString() @MaxLength(7) samsungColor!: string;
}

class CardDto extends LoyaltyBusinessQueryDto {
  @IsUUID() memberId!: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string | null;
  @IsBoolean() consent!: boolean;
}

class RecordsDto extends LoyaltyBusinessQueryDto {
  @IsIn(['tickets', 'history', 'cards', 'products']) view!: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['PENDING', 'REJECTED', 'SUCCESS', 'REVERSED']) status?: string;
  @IsOptional() @IsIn(['active', 'archived', 'all']) cardState?: string;
  @IsOptional() @IsIn(['yes', 'no']) verified?: string;
  @IsOptional() @IsIn(['yes', 'no']) consent?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000000) offset?: number;
  /** Kayıt listelerinde tarih aralığı (ISO anı; kartlarda kayıt tarihi). */
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  /** Hareketlerde tür. */
  @IsOptional() @IsIn(['EARN', 'REDEEM', 'ADJUST', 'EXPIRE']) kind?: string;
  @IsOptional() @IsIn(CARD_SORTS) sort?: CardSort;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  /** Ürün raporunda menü kategorisi. */
  @IsOptional() @IsUUID() categoryId?: string;
}

@Controller('pos-admin/loyalty')
@RequirePermission('LOYALTY_MANAGE')
export class PosLoyaltyController {
  constructor(private readonly db: PrismaService) {}

  private run<T>(access: Access, businessId: string, work: (tx: Tx) => Promise<T>) {
    if (!access.coversBusiness('LOYALTY_MANAGE', businessId)) throw new ForbiddenException('İşletmenin sadakat yetkisi gerekli.');
    return this.db.run(access, async (tx) => {
      if (!await isModuleEnabled(tx, 'POS') || !await isModuleEnabled(tx, 'LOYALTY')) throw new ForbiddenException('Satış ekranı ve sadakat açık olmalı.');
      if (!await tx.business.findFirst({ where: { id: businessId, archivedAt: null } })) throw new NotFoundException('İşletme bulunamadı.');
      return work(tx);
    });
  }

  @Get()
  setup(@CurrentAccess() access: Access, @Query() { businessId }: LoyaltyBusinessQueryDto) {
    return this.run(access, businessId, async (tx) => {
      const policy = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { loyaltyRules: true, qrTopUp: true } });
      const items = await tx.posMenuItem.findMany({
        where: { businessId, archivedAt: null, active: true },
        select: { id: true, name: true, price: true, menuCategoryId: true, menuCategory: { select: { name: true } } },
        orderBy: { name: 'asc' },
      });
      const methods = await tx.posPaymentMethod.findMany({ where: { businessId, archivedAt: null, kind: { not: 'LOYALTY' } }, select: { id: true, name: true, loyaltyAllowed: true }, orderBy: { sortOrder: 'asc' } });
      const members = await tx.loyaltyMember.aggregate({ where: { businessId, deletedAt: null, archivedAt: null }, _count: true, _sum: { balance: true } });
      const joinUrl = appUrl() + '/sadakat/katil#' + joinToken(access.accountId, businessId);
      const qr = await QRCode.toDataURL(joinUrl, { margin: 2, width: 420 });
      return { rules: policy?.loyaltyRules, qrTopUp: !!policy?.qrTopUp, items, methods, qr, joinUrl, count: members._count, balance: members._sum.balance ?? 0, canEdit: access.coversBusiness('POS_MANAGE', businessId) };
    });
  }

  @Put()
  save(@CurrentAccess() access: Access, @Body() dto: SetupDto) {
    const { businessId, productMode, earn, rewards, excluded, qrTopUp, theme, icon, location, verifyEmail, appleLogo, samsungLogo, samsungColor } = dto;
    if (!access.coversBusiness('POS_MANAGE', businessId)) throw new ForbiddenException('Satış ekranı yönetme yetkisi gerekli.');
    for (const logo of [appleLogo, samsungLogo]) {
      if (logo.startsWith('data:') ? !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(logo) : logo.length > 40) {
        throw new BadRequestException('Logo için küçük bir PNG veya en çok 40 karakter metin kullanın.');
      }
    }
    if (!dto.name.trim() || !/^#[0-9a-f]{6}$/i.test(samsungColor)) throw new BadRequestException('Program adını ve kart rengini kontrol edin.');
    if (productMode && (dto.type !== 'POINTS' || !earn.length || !rewards.length)) throw new BadRequestException('Kazanım ve ödül için ürün seçin.');
    for (const list of [earn, rewards]) {
      if (list.some((r) => !r) || new Set(list.map((r) => r.itemId)).size !== list.length) throw new BadRequestException('Ürünler tekil olmalı.');
    }
    return this.run(access, businessId, async (tx) => {
      const { accountId } = access;
      await tx.$queryRawUnsafe('SELECT id FROM businesses WHERE account_id=$1::uuid AND id=$2::uuid FOR UPDATE', accountId, businessId);
      const ids = [...new Set([...earn, ...rewards].map((r) => r.itemId))];
      if (ids.length !== await tx.posMenuItem.count({ where: { businessId, archivedAt: null, active: true, id: { in: ids } } })) throw new NotFoundException('Ürün listesi değişti. Yenileyin.');
      const current = await tx.loyaltyProgram.findUnique({ where: { businessId } });
      const wasProduct = current?.type === 'POINTS' && !!await productRules(tx, businessId);
      if (current && (current.type !== dto.type || wasProduct !== productMode) && await tx.loyaltyMember.count({ where: { businessId, balance: { not: 0 }, deletedAt: null } })) throw new ConflictException('Bakiyeli üyeler varken program birimi değiştirilemez.');
      const by = await actorName(tx, access);
      const fields = {
        name: dto.name.trim(), type: dto.type, active: dto.active, updatedById: access.membershipId, updatedByName: by,
        stampThreshold: dto.stampThreshold ?? undefined, earnRateBp: dto.earnRateBp ?? undefined,
        discountRateBp: dto.discountRateBp ?? undefined, codeFormat: dto.codeFormat ?? undefined, cardTitle: dto.cardTitle,
      };
      const row = await tx.loyaltyProgram.upsert({ where: { businessId }, create: { businessId, accountId, ...fields }, update: fields });
      const loyaltyRules = { productMode, earn, rewards, theme, icon, location, verifyEmail, appleLogo, samsungLogo, samsungColor } as unknown as Prisma.InputJsonValue;
      await tx.posOpsPolicy.upsert({ where: { businessId }, create: { businessId, accountId, loyaltyRules, qrTopUp }, update: { loyaltyRules, qrTopUp } });
      const methods = await activePaymentMethods(tx, accountId, businessId);
      if (excluded.some((id) => !methods.some((m) => m.id === id && m.kind !== 'LOYALTY'))) throw new NotFoundException('Ödeme yöntemi bulunamadı.');
      for (const method of methods) {
        const loyaltyAllowed = !excluded.includes(method.id);
        if (method.loyaltyAllowed !== loyaltyAllowed) await tx.posPaymentMethod.update({ where: { id: method.id }, data: { loyaltyAllowed } });
      }
      if (dto.active && !methods.some((m) => m.kind === 'LOYALTY')) {
        await tx.posPaymentMethod.create({ data: { accountId, businessId, name: 'Sadakat ödemesi', kind: 'LOYALTY', sortOrder: methods.length } });
      }
      await audit(tx, access, { action: 'loyalty.program_saved', entityType: 'LOYALTY_PROGRAM', entityId: row.id, meta: { productMode, earn: ids.length, rewards: rewards.length, excluded, qrTopUp } });
      return { saved: true };
    });
  }

  @Put('wallet')
  wallet(@CurrentAccess() access: Access, @Body() dto: CardDto) {
    return this.run(access, dto.businessId, async (tx) => {
      const key = { accountId: access.accountId, memberId: dto.memberId };
      await tx.$queryRawUnsafe('SELECT id FROM loyalty_members WHERE account_id=$1::uuid AND id=$2::uuid FOR UPDATE', access.accountId, dto.memberId);
      const member = await tx.loyaltyMember.findFirst({ where: { id: dto.memberId, businessId: dto.businessId, deletedAt: null, archivedAt: null }, select: { posWallet: true } });
      if (!member) throw new NotFoundException('Üye bulunamadı.');
      if (dto.consent && !dto.email) throw new BadRequestException('Kampanya izni için e-posta gerekli.');
      const email = dto.email?.toLowerCase() ?? null;
      const same = email === member.posWallet?.email;
      const data = { email, consentAt: dto.consent ? (same && member.posWallet?.consentAt) || new Date() : null, verifiedAt: same ? member.posWallet?.verifiedAt : null };
      await tx.posMemberWallet.upsert({ where: { accountId_memberId: key }, create: { ...key, ...data }, update: data });
      await audit(tx, access, { action: 'loyalty.member_updated', entityType: 'LOYALTY_MEMBER', entityId: dto.memberId, meta: { campaignConsent: dto.consent } });
      return { saved: true };
    });
  }

  /** Kart listesi ve dışa aktarma aynı süzgeci kullanır. */
  private cardWhere(dto: RecordsDto): Prisma.LoyaltyMemberWhereInput {
    const { consent, verified } = dto;
    const range = rangeOf(dto.from, dto.to);
    return {
      ...this.search(dto),
      ...(dto.cardState === 'all' ? {} : { archivedAt: dto.cardState === 'archived' ? { not: null } : null }),
      ...(hasRange(range) ? { createdAt: range } : {}),
      AND: [
        ...(consent ? [consent === 'yes' ? { posWallet: { consentAt: { not: null } } } : { OR: [{ posWallet: null }, { posWallet: { consentAt: null } }] }] : []),
        ...(verified ? [verified === 'yes' ? { posWallet: { verifiedAt: { not: null } } } : { OR: [{ posWallet: null }, { posWallet: { verifiedAt: null } }] }] : []),
      ],
    };
  }

  private search(dto: RecordsDto): Prisma.LoyaltyMemberWhereInput {
    const term = dto.q?.trim() ?? '';
    const contains = { contains: term, mode: 'insensitive' as const };
    return {
      businessId: dto.businessId, deletedAt: null,
      ...(term ? { OR: [{ name: contains }, { phone: { contains: term.replace(/\s/g, '') } }, { code: contains }, { posWallet: { email: contains, consentAt: { not: null } } }] } : {}),
    };
  }

  @Get('records/export')
  async exportCards(@CurrentAccess() access: Access, @Query() dto: RecordsDto, @Res({ passthrough: true }) res: Response) {
    const csv = await this.run(access, dto.businessId, async (tx) => {
      const rows = await tx.loyaltyMember.findMany({
        where: this.cardWhere(dto), orderBy: cardOrder(dto.sort, dto.dir), take: 20_000,
        select: { name: true, phone: true, code: true, balance: true, visitCount: true, earnedTotal: true, redeemedTotal: true, lastVisitAt: true, createdAt: true, archivedAt: true, posWallet: { select: { email: true, verifiedAt: true, consentAt: true } } },
      });
      await audit(tx, access, { action: 'report.exported', entityType: 'REPORT', entityId: 'loyalty-cards', meta: { businessId: dto.businessId, rows: rows.length } });
      return cardsCsv(rows);
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sadakat-kartlari.csv"');
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Get('records')
  records(@CurrentAccess() access: Access, @Query() dto: RecordsDto) {
    const { businessId, view, status } = dto;
    const term = dto.q?.trim() ?? '';
    const page = { take: 51, skip: dto.offset ?? 0 };
    const range = rangeOf(dto.from, dto.to);
    const when = hasRange(range) ? { createdAt: range } : {};
    return this.run(access, businessId, async (tx) => {
      const search = this.search(dto);
      if (view === 'products') {
        if (dto.categoryId && !await tx.posMenuCategory.findFirst({ where: { id: dto.categoryId, businessId } })) throw new NotFoundException('Kategori bulunamadı.');
        const categories = await tx.posMenuCategory.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
        return { ...await productTotals(tx, access.accountId, businessId, range, dto.categoryId), categories };
      }
      if (view === 'cards') {
        const cards = await tx.loyaltyMember.findMany({
          where: this.cardWhere(dto),
          select: { id: true, name: true, code: true, balance: true, visitCount: true, lastVisitAt: true, createdAt: true, archivedAt: true, posWallet: { select: { email: true, verifiedAt: true, consentAt: true } } },
          orderBy: cardOrder(dto.sort, dto.dir), ...page,
        });
        return { items: cards };
      }
      if (view === 'history') {
        if (status === 'REJECTED') {
          if (dto.kind && dto.kind !== 'REDEEM') return { items: [] };
          const rejected = await tx.posLoyaltyRejection.findMany({
            where: { member: search, ...when }, select: { clientOpId: true, createdAt: true, member: { select: { name: true } } },
            orderBy: [{ createdAt: 'desc' }, { clientOpId: 'desc' }], ...page,
          });
          return { items: rejected.map((r) => ({ id: r.clientOpId, name: r.member.name, createdAt: r.createdAt, status, kind: 'REDEEM', amount: null, points: 0 })) };
        }
        const pending = await tx.posTicketPayment.findMany({ where: { kind: 'LOYALTY', status: 'SUCCESS', ticket: { businessId, status: 'OPEN' } }, select: { loyaltyTxId: true } });
        const ids = pending.flatMap((p) => p.loyaltyTxId ? [p.loyaltyTxId] : []);
        const rows = await tx.loyaltyTransaction.findMany({
          where: { businessId, member: search, ...when, ...(dto.kind ? { kind: dto.kind as LoyaltyTxKind } : {}),
            ...(status === 'REVERSED' ? { reversedAt: { not: null } } : status === 'PENDING' ? { id: { in: ids } } : status === 'SUCCESS' ? { reversedAt: null, id: { notIn: ids } } : {}) },
          select: { id: true, member: { select: { name: true } }, kind: true, amount: true, points: true, createdAt: true, reversedAt: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...page,
        });
        return { items: rows.map((r) => ({ ...r, name: r.member.name, status: r.reversedAt ? 'REVERSED' : ids.includes(r.id) ? 'PENDING' : 'SUCCESS' })) };
      }
      // Kayıt tarihinden önceki fişler veya aynı telefonu sonradan alan bir
      // müşteri eşleşmesin. Eski fişlerde üye, ödeme ya da kazanımdan bulunur.
      const number = /^#?\d{1,9}$/.test(term) ? Number(term.replace('#', '')) : -1;
      const items = await tx.$queryRaw<{ id: string; number: number; name: string; createdAt: Date; total: number; status: string; refundedTotal: number; mode: string | null; points: number | null; amount: number }[]>(Prisma.sql`
        SELECT t.id, t.number, t.opened_at AS "createdAt", t.total, t.status::text AS status,
               t.refunded_total AS "refundedTotal", m.name, t.loyalty_snapshot->>'mode' AS mode,
               COALESCE((t.loyalty_snapshot->>'points')::int, e.points) AS points,
               COALESCE(pay.amount, 0)::int AS amount
        FROM pos_tickets t
        LEFT JOIN LATERAL (
          SELECT sum(p.amount - p.refunded_amount) AS amount, min(p.loyalty_member_id::text)::uuid AS member_id
          FROM pos_ticket_payments p WHERE p.account_id=t.account_id AND p.ticket_id=t.id
            AND p.kind='LOYALTY' AND p.status='SUCCESS'
        ) pay ON true
        LEFT JOIN loyalty_transactions e ON e.account_id=t.account_id AND e.business_id=t.business_id
          AND e.sale_id=t.sale_id AND e.kind='EARN' AND e.reversed_at IS NULL
        JOIN loyalty_members m ON m.account_id=t.account_id AND m.business_id=t.business_id AND m.deleted_at IS NULL
          AND m.id=COALESCE((t.loyalty_snapshot->>'memberId')::uuid, pay.member_id, e.member_id)
        WHERE t.account_id=${access.accountId}::uuid AND t.business_id=${businessId}::uuid
          AND (t.number=${number} OR strpos(lower(m.name), lower(${term})) > 0)
          ${range.gte ? Prisma.sql`AND t.opened_at >= ${range.gte}` : Prisma.empty}
          ${range.lt ? Prisma.sql`AND t.opened_at < ${range.lt}` : Prisma.empty}
        ORDER BY t.opened_at DESC, t.id DESC LIMIT ${page.take} OFFSET ${page.skip}
      `);
      return { items };
    });
  }
}
