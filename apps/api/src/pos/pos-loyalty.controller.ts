import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Logger, NotFoundException, Param, ParseUUIDPipe, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { type LoyaltyTxKind, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import QRCode from 'qrcode';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../finance/finance-common';
import { LoyaltyBusinessQueryDto, SaveProgramDto } from '../loyalty/loyalty.dto';
import { loyaltyProducts, saveScope } from '../loyalty/loyalty-scope';
import { branchBalances, lockRules, unitLocked, walletTotals } from '../loyalty/loyalty-pool';
import { UNIT_BRANCH } from '../loyalty/loyalty.service';
import { AUDITED_RULES } from '../loyalty/loyalty';
import { pauseTiers } from '../loyalty/loyalty-tiers';
import { memberOfRef, REF_MEMBER_ID } from '../loyalty/sale-member';
import { txDetails, type TxItem } from '../loyalty/tx-details';
import { sourceWhere, TX_SOURCES, type TxSource } from '../loyalty/tx-source';
import { appUrl, MAIL_SENDER, MailSender } from '../mail/mail';
import { isModuleEnabled } from '../modules/module-state';
import { activePaymentMethods, ensurePaymentMethods } from './payment-methods.service';
import { joinToken } from './loyalty-join.controller';
import { cardBranches, checkCardBranch } from './loyalty-location';
import { productRules } from './loyalty-products';
import { campaignReady, prepareVerification, runLoyalty, verificationMail, verifyEmailRequired } from './loyalty-control';
import { requestLanguage } from '../i18n/language';
import { CARD_SORTS, type CardSort, cardOrder, cardsFile, discountSplit, hasRange, historyFile, PRODUCT_DISCOUNT, productsFile, productTotals, rangeOf, ticketsFile } from './loyalty-records';
import { escapeLike, trContains, trMatch } from '../db/tr-search';

/** Kart temaları (web `POS_LOYALTY_COLORS` ile aynı adlar). */
export const LOYALTY_THEMES = [
  'Kahve', 'Latte', 'Espresso', 'Nane', 'Gece Yarısı', 'Viva Magenta', 'Cloud Dancer',
  'Zeytin', 'Kiremit', 'Lavanta', 'Okyanus', 'Kömür',
] as const;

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
  @IsIn(LOYALTY_THEMES) theme!: string;
  @IsIn(['Kahve', 'Pizza', 'Lahmacun', 'Şarap', 'Restoran', 'Kapaklı Bardak']) icon!: string;
  @IsString() @MaxLength(120) location!: string;
  /** u-sadakat-qr 15: kartta harita bağlantısı verilecek şube (boş: bağlantı yok). */
  @IsOptional() @IsUUID() locationBranchId?: string | null;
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
  /** u-sadakat-qr 17: adisyon ve hareketlerde tek üye. */
  @IsOptional() @IsUUID() memberId?: string;
  /** u-sadakat-qr 17: yalnız üyeli olup puan yazılmamış kapalı adisyonlar. */
  @IsOptional() @IsIn(['yes']) missing?: string;
  /** Şube: hareket ve adisyonun yapıldığı, kartın açıldığı şube. */
  @IsOptional() @IsUUID() branchId?: string;
  /** Hareketin kaynağı (hediye, satış, elle düzeltme…). */
  @IsOptional() @IsIn(TX_SOURCES) source?: TxSource;
}

class ExportDto extends RecordsDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

const EXPORT_ROWS = 20_000;
type Page = { take: number; skip: number };

@Controller('pos-admin/loyalty')
@RequirePermission('LOYALTY_MANAGE')
export class PosLoyaltyController {
  private readonly logger = new Logger('PosLoyalty');
  constructor(private readonly db: PrismaService, @Inject(MAIL_SENDER) private readonly mail: MailSender) {}

  private run<T>(access: Access, businessId: string, work: (tx: Tx) => Promise<T>, timeoutMs?: number) {
    return runLoyalty(this.db, access, businessId, work, timeoutMs);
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
      await ensurePaymentMethods(tx, access.accountId, businessId);
      const methods = await tx.posPaymentMethod.findMany({ where: { businessId, archivedAt: null, kind: { not: 'LOYALTY' } }, select: { id: true, name: true, loyaltyAllowed: true }, orderBy: { sortOrder: 'asc' } });
      const members = await tx.loyaltyMember.aggregate({ where: { businessId, deletedAt: null, archivedAt: null }, _count: true, _sum: { balance: true } });
      // Kaydetmeden önce uyarı: bakiyeli üye varken program birimi değiştirilemez.
      const wallets = await walletTotals(tx, businessId);
      const inBranches = [...wallets.values()].reduce((a, b) => a + b, 0);
      const withBalance = await tx.loyaltyMember.count({ where: { businessId, deletedAt: null, OR: [{ balance: { not: 0 } }, { branchWallets: { some: { balance: { not: 0 } } } }] } });
      const joinUrl = appUrl() + '/sadakat/katil#' + joinToken(access.accountId, businessId);
      const qr = await QRCode.toDataURL(joinUrl, { margin: 2, width: 420 });
      const branches = await cardBranches(tx, businessId);
      const program = await tx.loyaltyProgram.findUnique({ where: { businessId }, select: { type: true } });
      const categories = await tx.posMenuCategory.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, parentId: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
      return { products: await loyaltyProducts(tx, businessId, program?.type ?? 'STAMP'), categories, rules: policy?.loyaltyRules, qrTopUp: !!policy?.qrTopUp, items, methods, qr, joinUrl, count: members._count, balance: (members._sum.balance ?? 0) + inBranches, withBalance, canEdit: access.coversBusiness('POS_MANAGE', businessId), branches, recordFilters: ['branchId', 'source'] };
    });
  }

  @Put()
  save(@CurrentAccess() access: Access, @Body() dto: SetupDto) {
    const { businessId, productMode, earn, rewards, excluded, qrTopUp, theme, icon, location, verifyEmail, appleLogo, samsungLogo, samsungColor } = dto;
    const locationBranchId = dto.locationBranchId ?? null;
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
      // Şube ayırmayla aynı sıra: önce program, sonra işletme.
      await lockRules(tx, accountId, businessId);
      await tx.$queryRawUnsafe('SELECT id FROM businesses WHERE account_id=$1::uuid AND id=$2::uuid FOR UPDATE', accountId, businessId);
      const ids = [...new Set([...earn, ...rewards].map((r) => r.itemId))];
      if (ids.length !== await tx.posMenuItem.count({ where: { businessId, archivedAt: null, active: true, id: { in: ids } } })) throw new NotFoundException('Ürün listesi değişti. Yenileyin.');
      const current = await tx.loyaltyProgram.findUnique({ where: { businessId } });
      const wasProduct = current?.type === 'POINTS' && !!await productRules(tx, businessId);
      const locked = current && (current.type !== dto.type || wasProduct !== productMode) ? await unitLocked(tx, businessId) : null;
      if (locked === 'BRANCH') throw new ConflictException(UNIT_BRANCH);
      if (locked) throw new ConflictException('Bakiyeli üyeler varken program birimi değiştirilemez.');
      const by = await actorName(tx, access);
      const fields = {
        name: dto.name.trim(), type: dto.type, active: dto.active, updatedById: access.membershipId, updatedByName: by,
        stampThreshold: dto.stampThreshold ?? undefined, earnRateBp: dto.earnRateBp ?? undefined,
        discountRateBp: dto.discountRateBp ?? undefined, codeFormat: dto.codeFormat ?? undefined, cardTitle: dto.cardTitle,
      };
      const row = await tx.loyaltyProgram.upsert({ where: { businessId }, create: { businessId, accountId, ...fields }, update: fields });
      if (current && current.type !== dto.type) await pauseTiers(tx, { accountId, businessId, membershipId: access.membershipId, name: by });
      const scope = await saveScope(tx, { accountId, businessId, membershipId: access.membershipId, name: by }, dto);
      if (locationBranchId && !await checkCardBranch(tx, businessId, locationBranchId)) throw new BadRequestException('Seçilen şubenin adresi ya da konumu yok; harita bağlantısı üretilemez. Şube ayarlarından adres girin.');
      const loyaltyRules = { productMode, earn, rewards, theme, icon, location, locationBranchId, verifyEmail, appleLogo, samsungLogo, samsungColor } as unknown as Prisma.InputJsonValue;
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
      await audit(tx, access, { action: 'loyalty.program_saved', entityType: 'LOYALTY_PROGRAM', entityId: row.id, meta: { earnScope: scope.earn, rewardScope: scope.reward, productMode, earn: ids.length, rewards: rewards.length, excluded, qrTopUp, ...(current ? changed(current, row, AUDITED_RULES) : {}) } });
      return { saved: true };
    });
  }

  @Put('wallet')
  async wallet(@CurrentAccess() access: Access, @Body() dto: CardDto) {
    const result = await this.run(access, dto.businessId, async (tx) => {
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
      // Doğrulama zorunluysa yeni adrese bağlantı hemen gider; doğrulanana kadar kampanya iletisi gitmez.
      const required = await verifyEmailRequired(tx, dto.businessId);
      const verification = email && required && !(same && member.posWallet?.verifiedAt) ? await prepareVerification(tx, access, dto.businessId, dto.memberId) : null;
      return { verification, required };
    });
    let status: string = result.verification?.status ?? (result.required ? 'none' : 'not_required');
    if (result.verification?.status === 'send') {
      try {
        await this.mail.send(verificationMail(result.verification));
        status = 'sent';
      } catch {
        this.logger.warn('Sadakat e-posta doğrulama iletisi gönderilemedi.');
        status = 'failed';
      }
    }
    return { saved: true, verification: status };
  }

  /** Kart listesi ve dışa aktarma aynı süzgeci kullanır. */
  private cardWhere(dto: RecordsDto, verifyEmail: boolean): Prisma.LoyaltyMemberWhereInput {
    const { consent, verified } = dto;
    const range = rangeOf(dto.from, dto.to);
    return {
      ...this.search(dto, verifyEmail),
      ...(dto.cardState === 'all' ? {} : { archivedAt: dto.cardState === 'archived' ? { not: null } : null }),
      ...(hasRange(range) ? { createdAt: range } : {}),
      AND: [
        ...(consent ? [consent === 'yes' ? { posWallet: { consentAt: { not: null } } } : { OR: [{ posWallet: null }, { posWallet: { consentAt: null } }] }] : []),
        ...(verified ? [verified === 'yes' ? { posWallet: { verifiedAt: { not: null } } } : { OR: [{ posWallet: null }, { posWallet: { verifiedAt: null } }] }] : []),
      ],
    };
  }

  /** E-postayla arama yalnız kampanyaya açık (izinli ve gerekiyorsa doğrulanmış) adreslerde. */
  private search(dto: RecordsDto, verifyEmail = false): Prisma.LoyaltyMemberWhereInput {
    const term = dto.q?.trim() ?? '';
    const wallet = { ...trContains('email', term), consentAt: { not: null }, ...(verifyEmail ? { verifiedAt: { not: null } } : {}) };
    return {
      businessId: dto.businessId, deletedAt: null, ...(dto.view === 'cards' && dto.branchId ? { branchId: dto.branchId } : {}), ...(dto.memberId ? { id: dto.memberId } : {}),
      ...(term ? { OR: [trContains('name', term), { phone: { contains: escapeLike(term.replace(/\s/g, '')) } }, trContains('code', term), { posWallet: wallet }] } : {}),
    };
  }

  /** Kartlar, sadakat adisyonları ve hareketler: aynı süzgeçle CSV ya da gerçek Excel (XLSX). */
  @Get('records/export')
  async exportRecords(@CurrentAccess() access: Access, @Query() dto: ExportDto, @Res({ passthrough: true }) res: Response) {
    const format = dto.format ?? 'csv';
    const lang = await requestLanguage();
    const file = await this.run(access, dto.businessId, async (tx) => {
      await this.checkFilters(tx, dto);
      const page = { take: EXPORT_ROWS, skip: 0 };
      const zone = (await tx.business.findUnique({ where: { id: dto.businessId }, select: { timezone: true } }))?.timezone;
      let out: { body: Buffer | string; rows: number };
      if (dto.view === 'cards') {
        const verifyEmail = await verifyEmailRequired(tx, dto.businessId);
        const rows = await tx.loyaltyMember.findMany({
          where: this.cardWhere(dto, verifyEmail), orderBy: cardOrder(dto.sort, dto.dir), take: EXPORT_ROWS,
          select: { id: true, name: true, phone: true, code: true, balance: true, visitCount: true, earnedTotal: true, redeemedTotal: true, lastVisitAt: true, createdAt: true, archivedAt: true, frozenAt: true, posWallet: { select: { email: true, verifiedAt: true, consentAt: true } } },
        });
        const own = await walletTotals(tx, dto.businessId);
        out = { body: cardsFile(rows.map((r) => ({ ...r, balance: r.balance + (own.get(r.id) ?? 0) })), format, verifyEmail, lang, zone), rows: rows.length };
      } else if (dto.view === 'products') {
        const { items } = await productTotals(tx, access.accountId, dto.businessId, rangeOf(dto.from, dto.to), dto.categoryId, dto.branchId, EXPORT_ROWS);
        out = { body: productsFile(items, format, lang), rows: items.length };
      } else if (dto.view === 'history') {
        const rows = await this.history(tx, dto, page, false);
        out = { body: historyFile(rows, format, lang, zone), rows: rows.length };
      } else {
        const rows = await this.tickets(tx, access, dto, page);
        out = { body: ticketsFile(rows, format, lang, zone), rows: rows.length };
      }
      await audit(tx, access, { action: 'report.exported', entityType: 'REPORT', entityId: 'loyalty-' + dto.view, meta: { businessId: dto.businessId, branchId: dto.branchId ?? null, rows: out.rows, format } });
      return out;
    }, 30_000);
    const name = { cards: 'sadakat-kartlari', tickets: 'sadakat-adisyonlari', history: 'sadakat-hareketleri', products: 'sadakat-urunleri' }[dto.view as 'cards'] + '.' + format;
    res.setHeader('Content-Type', format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Rows', String(file.rows));
    return format === 'xlsx' ? new StreamableFile(file.body as Buffer) : file.body;
  }

  @Get('records')
  records(@CurrentAccess() access: Access, @Query() dto: RecordsDto) {
    const { businessId, view } = dto;
    const page = { take: 51, skip: dto.offset ?? 0 };
    const range = rangeOf(dto.from, dto.to);
    return this.run(access, businessId, async (tx) => {
      await this.checkFilters(tx, dto);
      if (view === 'products') {
        const categories = await tx.posMenuCategory.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
        return { ...await productTotals(tx, access.accountId, businessId, range, dto.categoryId, dto.branchId), categories };
      }
      if (view === 'cards') {
        const verifyEmail = await verifyEmailRequired(tx, businessId);
        const cards = await tx.loyaltyMember.findMany({
          where: this.cardWhere(dto, verifyEmail),
          select: { id: true, name: true, code: true, balance: true, visitCount: true, lastVisitAt: true, createdAt: true, archivedAt: true, frozenAt: true, frozenReason: true, posWallet: { select: { email: true, verifiedAt: true, consentAt: true } } },
          orderBy: cardOrder(dto.sort, dto.dir), ...page,
        });
        const own = await branchBalances(tx, businessId, cards.map((c) => c.id));
        return { verifyEmail, items: cards.map((c) => ({ ...c, branchBalances: own.get(c.id) ?? [], campaignReady: campaignReady(c.posWallet, verifyEmail) })) };
      }
      if (view === 'history') return { items: await this.history(tx, dto, page) };
      return { items: await this.tickets(tx, access, dto, page) };
    });
  }

  /** Başka işletmenin şubesi yetki dışıdır (403); kategori bu işletmede yoksa 404. */
  private async checkFilters(tx: Tx, dto: RecordsDto) {
    const { businessId } = dto;
    if (dto.branchId && !await tx.branch.findFirst({ where: { id: dto.branchId, businessId }, select: { id: true } })) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
    if (dto.view === 'products' && dto.categoryId && !await tx.posMenuCategory.findFirst({ where: { id: dto.categoryId, businessId } })) throw new NotFoundException('Kategori bulunamadı.');
  }

  private async branchNames(tx: Tx, businessId: string) {
    return new Map((await tx.branch.findMany({ where: { businessId }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
  }

  /**
   * Tek adisyonun sadakat dökümü: ürüne verilen ödül ile adisyonun geneline
   * uygulanan indirim ayrı satırdır (toplamları `amount`e eşittir), puan
   * hareketleri ayrı listededir.
   */
  @Get('records/tickets/:id')
  ticket(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Query() { businessId }: LoyaltyBusinessQueryDto) {
    return this.run(access, businessId, async (tx) => {
      const t = await tx.posTicket.findFirst({
        where: { id, businessId },
        select: {
          id: true, number: true, status: true, openedAt: true, closedAt: true, total: true, refundedTotal: true, saleId: true, branch: { select: { id: true, name: true } },
          lines: { where: { removedAt: null, parentLineId: null }, select: { name: true, quantity: true, total: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          payments: { where: { kind: 'LOYALTY' }, select: { id: true, status: true, amount: true, refundedAmount: true, allocation: true, loyaltyTxId: true, loyaltyMemberId: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        },
      });
      // Üye, listedeki satırla aynı kuralla bulunur. Üyesi olmayan adisyon sadakat kaydı değildir; satışı burada açılmaz.
      const [row] = t ? await this.tickets(tx, access, { businessId, view: 'tickets' }, { take: 1, skip: 0 }, id) : [];
      if (!t || !row) throw new NotFoundException('Adisyon bulunamadı.');
      const discounts = t.payments.filter((p) => p.status === 'SUCCESS' && p.amount > 0).flatMap((p) => discountSplit(p).map((d) => ({ paymentId: p.id, createdAt: p.createdAt, ...d })));
      const refunds = await tx.posRefund.findMany({ where: { ticketId: t.id }, select: { seq: true } });
      const sources = await tx.salesSource.findMany({ where: { branchId: t.branch.id, kind: 'POS' }, select: { id: true } });
      const sales = await tx.sale.findMany({ where: { accountId: access.accountId, sourceId: { in: sources.map((s) => s.id) }, externalId: { in: [t.id, ...refunds.map((r) => `${t.id}:refund:${r.seq}`)] } }, select: { id: true } });
      const rows = await tx.loyaltyTransaction.findMany({
        where: { businessId, OR: [
          { saleId: { in: sales.map((s) => s.id) } },
          { id: { in: t.payments.flatMap((p) => (p.loyaltyTxId ? [p.loyaltyTxId] : [])) } },
          ...t.payments.map((p) => ({ kind: 'ADJUST' as const, memberId: p.loyaltyMemberId ?? undefined, note: { endsWith: `· ödeme ${p.id}` } })),
        ] },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const details = await txDetails(tx, rows, { items: false });
      const sum = (type: string) => discounts.filter((d) => d.type === type).reduce((n, d) => n + d.net, 0);
      return {
        id: t.id, number: t.number, status: t.status, createdAt: t.openedAt, closedAt: t.closedAt, branchId: t.branch.id, branchName: t.branch.name,
        memberId: row.memberId, name: row.name, total: t.total, refundedTotal: t.refundedTotal,
        amount: discounts.reduce((n, d) => n + d.net, 0), productDiscount: sum('PRODUCT'), ticketDiscount: sum('TICKET'),
        items: t.lines.map((l) => ({ name: l.name, quantity: Number(l.quantity), total: l.total })),
        discounts,
        movements: rows.map((r) => ({ id: r.id, kind: r.kind, source: details.get(r.id)!.source, points: r.points, amount: r.amount, reversed: !!r.reversedAt, createdAt: r.createdAt })),
      };
    });
  }

  private async history(tx: Tx, dto: RecordsDto, page: Page, items = true) {
    const { businessId, status, branchId } = dto;
    const branches = await this.branchNames(tx, businessId);
    const range = rangeOf(dto.from, dto.to);
    const when = hasRange(range) ? { createdAt: range } : {};
    const search = this.search(dto);
    if (status === 'REJECTED') {
      if ((dto.kind && dto.kind !== 'REDEEM') || (dto.source && dto.source !== 'SALE')) return [];
      const rejected = await tx.posLoyaltyRejection.findMany({
        where: { member: search, ...when, ...(branchId ? { branchId } : {}) }, select: { clientOpId: true, createdAt: true, branchId: true, member: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: 'desc' }, { clientOpId: 'desc' }], ...page,
      });
      return rejected.map((r) => ({ id: r.clientOpId, memberId: r.member.id, name: r.member.name, createdAt: r.createdAt, status: 'REJECTED', kind: 'REDEEM', amount: null as number | null, points: 0, correction: null as string | null,
        source: 'SALE' as TxSource, branchId: r.branchId, branchName: branches.get(r.branchId ?? '') ?? null, ticketId: null as string | null, ticketNumber: null as number | null, items: [] as TxItem[] }));
    }
    const pending = await tx.posTicketPayment.findMany({ where: { kind: 'LOYALTY', status: 'SUCCESS', ticket: { businessId, status: 'OPEN' } }, select: { loyaltyTxId: true } });
    const ids = pending.flatMap((p) => p.loyaltyTxId ? [p.loyaltyTxId] : []);
    const rows = await tx.loyaltyTransaction.findMany({
      where: { businessId, member: search, ...when, ...(dto.kind ? { kind: dto.kind as LoyaltyTxKind } : {}), ...(branchId ? { branchId } : {}), ...(dto.source ? { AND: [sourceWhere(dto.source)] } : {}),
        ...(status === 'REVERSED' ? { reversedAt: { not: null } } : status === 'PENDING' ? { id: { in: ids } } : status === 'SUCCESS' ? { reversedAt: null, id: { notIn: ids } } : {}) },
      select: { id: true, memberId: true, member: { select: { name: true } }, kind: true, amount: true, points: true, createdAt: true, reversedAt: true, branchId: true, saleId: true, source: true, note: true, createdById: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...page,
    });
    // u-sadakat-qr 18: satırdan açılmış (bekleyen ya da onaylı) düzeltme talebi.
    const corrections = rows.length ? await tx.loyaltyAdjustRequest.findMany({
      where: { businessId, sourceTransactionId: { in: rows.map((r) => r.id) }, status: { in: ['PENDING', 'APPROVED'] } }, select: { sourceTransactionId: true, status: true },
    }) : [];
    const correction = new Map(corrections.map((c) => [c.sourceTransactionId, c.status]));
    const details = await txDetails(tx, rows, { items });
    return rows.map((r) => ({ id: r.id, memberId: r.memberId, name: r.member.name, kind: r.kind as string, amount: r.amount, points: r.points, createdAt: r.createdAt,
      status: r.reversedAt ? 'REVERSED' : ids.includes(r.id) ? 'PENDING' : 'SUCCESS', correction: correction.get(r.id) ?? null,
      branchId: r.branchId, branchName: branches.get(r.branchId ?? '') ?? null, ...details.get(r.id)! }));
  }

  private async tickets(tx: Tx, access: Access, dto: RecordsDto, page: Page, id?: string) {
    const { businessId } = dto;
    const term = dto.q?.trim() ?? '';
    const range = rangeOf(dto.from, dto.to);
      // Kayıt tarihinden önceki fişler veya aynı telefonu sonradan alan bir
      // müşteri eşleşmesin. Eski fişlerde üye, ödeme ya da kazanımdan bulunur.
      const number = /^#?\d{1,9}$/.test(term) ? Number(term.replace('#', '')) : -1;
      // u-sadakat-qr 17: müşterisi üye olan (kart kodu ya da telefon) ama kazanım yazılmamış kapalı
      // adisyon da listelenir ve işaretlenir. Kayıttan önce açılan adisyon üyeye bağlanmaz.
      const items = await tx.$queryRaw<{ id: string; number: number; memberId: string; name: string; createdAt: Date; total: number; status: string; refundedTotal: number; mode: string | null; points: number | null; amount: number; productDiscount: number; ticketDiscount: number; branchId: string; branchName: string; missingPoints: boolean }[]>(Prisma.sql`
        SELECT * FROM (
        SELECT t.id, t.number, t.opened_at AS "createdAt", t.total, t.status::text AS status,
               t.refunded_total AS "refundedTotal", m.id AS "memberId", m.name, t.loyalty_snapshot->>'mode' AS mode,
               COALESCE((t.loyalty_snapshot->>'points')::int, e.points) AS points,
               COALESCE(pay.amount, 0)::float8 AS amount, COALESCE(pay.product, 0)::float8 AS "productDiscount",
               (COALESCE(pay.amount, 0) - COALESCE(pay.product, 0))::float8 AS "ticketDiscount", t.branch_id AS "branchId", br.name AS "branchName",
               (t.status = 'PAID' AND e.id IS NULL AND pay.member_id IS NULL AND t.loyalty_snapshot IS NULL
                 AND t.total > 0 AND prog.type IS DISTINCT FROM 'DISCOUNT') AS "missingPoints"
        FROM pos_tickets t
        JOIN branches br ON br.id = t.branch_id
        LEFT JOIN LATERAL (
          SELECT sum(p.amount - p.refunded_amount) AS amount, sum(${PRODUCT_DISCOUNT}) AS product, min(p.loyalty_member_id::text)::uuid AS member_id
          FROM pos_ticket_payments p WHERE p.account_id=t.account_id AND p.ticket_id=t.id
            AND p.kind='LOYALTY' AND p.status='SUCCESS'
        ) pay ON true
        LEFT JOIN loyalty_transactions e ON e.account_id=t.account_id AND e.business_id=t.business_id
          AND e.sale_id=t.sale_id AND e.kind='EARN' AND e.reversed_at IS NULL
        ${memberOfRef(Prisma.sql`t`, Prisma.sql`t.customer_ref`, Prisma.sql`t.opened_at`)}
        LEFT JOIN loyalty_programs prog ON prog.account_id=t.account_id AND prog.business_id=t.business_id
        JOIN loyalty_members m ON m.account_id=t.account_id AND m.business_id=t.business_id AND m.deleted_at IS NULL
          AND m.id=COALESCE((t.loyalty_snapshot->>'memberId')::uuid, pay.member_id, e.member_id, ${REF_MEMBER_ID})
        WHERE t.account_id=${access.accountId}::uuid AND t.business_id=${businessId}::uuid
          AND (t.number=${number} OR ${trMatch(Prisma.sql`m.name`, term)})
          ${id ? Prisma.sql`AND t.id=${id}::uuid` : Prisma.empty}
          ${dto.branchId ? Prisma.sql`AND t.branch_id=${dto.branchId}::uuid` : Prisma.empty}
          ${dto.memberId ? Prisma.sql`AND m.id=${dto.memberId}::uuid` : Prisma.empty}
          ${range.gte ? Prisma.sql`AND t.opened_at >= ${range.gte}` : Prisma.empty}
          ${range.lt ? Prisma.sql`AND t.opened_at < ${range.lt}` : Prisma.empty}
        ) x
        ${dto.missing === 'yes' ? Prisma.sql`WHERE x."missingPoints"` : Prisma.empty}
        ORDER BY x."createdAt" DESC, x.id DESC LIMIT ${page.take} OFFSET ${page.skip}
      `);
      return items;
  }
}
