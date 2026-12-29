/**
 * POS-5 uçları: satış ekranında cari hesap ve personel puanı (terminal),
 * personel telefonu (`/me/staff-points`), panelde personel puanı ve cari /
 * personel / sadakat raporları (`/pos-admin/...`).
 */
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { PosAccountsService } from './accounts.service';
import { PosAuthService } from './pos-auth.service';
import { PosStaffAccountReportsService, reportFile, StaffAccountReport } from './pos5-reports.service';
import { requestLanguage } from '../i18n/language';
import { AuditService } from '../audit/audit.service';
import {
  ApplyCategoryDto,
  CollectDto, MatchAccountDto, ReverseCollectionDto,
  TopUpDto,
  CreatePosAccountDto,
  GrantPointsDto,
  MyStaffPointsQueryDto,
  PaymentReportQueryDto,
  PosAccountsQueryDto,
  PutStaffItemDto,
  PutWalletDto,
  StaffEligibleQueryDto,
  StaffItemsQueryDto,
  StaffLogsQueryDto,
  StaffPurchaseDto,
  WalletsQueryDto,
} from './pos5-extras.dto';
import { PosStaffPointsService } from './staff-points.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
type H = string | undefined;

/** Satış terminali: cihaz anahtarı + personel oturumu. */
@Controller('pos')
@Public()
export class PosPaymentExtrasTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly accounts: PosAccountsService,
    private readonly staff: PosStaffPointsService,
  ) {}

  // ---- Cari ----
  @Get('accounts/pick')
  async pick(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Query() q: PosAccountsQueryDto) {
    return this.accounts.pick(await this.auth.staff(a, s), q.q);
  }

  @Get('accounts')
  async accountList(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Query() q: PosAccountsQueryDto) {
    return this.accounts.list(await this.auth.staff(a, s), q.q, q.initial);
  }

  @Get('accounts/:id')
  async accountDetail(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.accounts.detail(await this.auth.staff(a, s), id);
  }

  @Post('accounts')
  @HttpCode(200)
  async createAccount(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Body() dto: CreatePosAccountDto) {
    return this.accounts.create(await this.auth.staff(a, s, { write: true }), dto);
  }

  @Post('accounts/:id/top-up')
  @HttpCode(200)
  async topUp(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: TopUpDto) {
    return this.accounts.topUp(await this.auth.staff(a, s, { write: true }), id, dto.amount);
  }

  @Get('balance-requests/:id')
  async topUpStatus(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.accounts.topUpStatus(await this.auth.staff(a, s), id);
  }

  /** Yanıtı kaybolan tahsilatın sonucu; yalnız okur. */
  @Get('accounts/requests/:id')
  async collectResult(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.accounts.collectResult(await this.auth.staff(a, s, { write: true }), id);
  }

  @Post('accounts/:id/collect')
  @HttpCode(200)
  async collect(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: CollectDto) {
    return this.accounts.collect(await this.auth.staff(a, s, { write: true }), id, dto);
  }

  /** Carinin adisyonları: kalan borç, vade ve eşleşmemiş tahsilat. */
  @Get('accounts/:id/open-tickets')
  async openTickets(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.accounts.openTickets(await this.auth.staff(a, s), id);
  }

  /** Eşleşmemiş tahsilatı ve avansı kişinin seçtiği adisyonlara bağlar; bakiye değişmez. */
  @Post('accounts/:id/match')
  @HttpCode(200)
  async match(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: MatchAccountDto) {
    return this.accounts.match(await this.auth.staff(a, s, { write: true }), id, dto);
  }

  @Post('accounts/:id/collections/:entryId/reverse')
  @HttpCode(200)
  async reverseCollection(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Param('entryId', new ParseUUIDPipe()) entryId: string, @Body() dto: ReverseCollectionDto) {
    return this.accounts.reverseCollection(await this.auth.staff(a, s, { write: true }), id, entryId, dto);
  }

  // ---- Sadakat (ödeme ekranı) ----
  @Get('tickets/:id/loyalty')
  async loyalty(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.accounts.loyalty(await this.auth.staff(a, s), id);
  }

  // ---- Personel puanı ----
  @Get('staff-points/eligible')
  async eligible(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Query() q: StaffEligibleQueryDto) {
    return this.staff.eligible(await this.auth.staff(a, s), q.ticketId);
  }

  @Post('tickets/:id/staff-purchase')
  @HttpCode(200)
  async createPurchase(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: StaffPurchaseDto) {
    return this.staff.createPurchase(await this.auth.staff(a, s, { write: true }), id, dto);
  }

  @Get('staff-purchases/:id')
  async purchase(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.staff.purchase(await this.auth.staff(a, s), id);
  }

  @Delete('staff-purchases/:id')
  async cancelPurchase(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.staff.cancel(await this.auth.staff(a, s, { write: true }), id);
  }

  @Post('staff-purchases/:id/complete')
  @HttpCode(200)
  async completePurchase(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.staff.complete(await this.auth.staff(a, s, { write: true }), id);
  }
}

/** Panel: carinin açık adisyonları ve kasaya girmeyen tahsilat (docs/sozlesme/cari-adisyon-secimi.md). */
@Controller('pos-admin/branches/:branchId/accounts')
@RequirePermission('POS_ACCOUNT_MANAGE')
export class PosAccountsPanelController {
  constructor(private readonly accounts: PosAccountsService) {}

  @Get('requests/:requestId')
  async result(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Id('requestId') requestId: string) {
    return this.accounts.collectResult(await this.accounts.panel(access, branchId), requestId);
  }

  @Get(':id/open-tickets')
  async openTickets(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Id() id: string) {
    return this.accounts.panelSheet(await this.accounts.panel(access, branchId), id);
  }

  @Post(':id/collect')
  @HttpCode(200)
  async collect(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Id() id: string, @Body() dto: CollectDto) {
    return this.accounts.collect(await this.accounts.panel(access, branchId), id, dto);
  }

  @Post(':id/match')
  @HttpCode(200)
  async match(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Id() id: string, @Body() dto: MatchAccountDto) {
    return this.accounts.match(await this.accounts.panel(access, branchId), id, dto);
  }

  @Post(':id/collections/:entryId/reverse')
  @HttpCode(200)
  async reverse(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Id() id: string, @Id('entryId') entryId: string, @Body() dto: ReverseCollectionDto) {
    return this.accounts.reverseCollection(await this.accounts.panel(access, branchId), id, entryId, dto);
  }
}

/** Personel telefonu (`/m/puanim`): panel oturumu (JWT). */
@Controller('me/staff-points')
export class MyStaffPointsController {
  constructor(private readonly staff: PosStaffPointsService) {}

  @Get()
  my(@CurrentAccess() access: Access, @Query() q: MyStaffPointsQueryDto) {
    return this.staff.my(access, q.businessId);
  }

  @Get('purchases/:token')
  purchase(@CurrentAccess() access: Access, @Param('token') token: string) {
    return this.staff.myPurchase(access, token);
  }

  @Post('purchases/:token/reject')
  @HttpCode(200)
  reject(@CurrentAccess() access: Access, @Param('token') token: string) {
    return this.staff.confirm(access, token, true);
  }

  @Post('purchases/:token/confirm')
  @HttpCode(200)
  confirm(@CurrentAccess() access: Access, @Param('token') token: string) {
    return this.staff.confirm(access, token);
  }
}

/** Panel: personel ürün puanları ve cüzdanlar (POS_MANAGE). */
@Controller('pos-admin/staff-points')
export class PosStaffPointsAdminController {
  constructor(private readonly staff: PosStaffPointsService) {}

  @Get('items')
  @RequirePermission('POS_MANAGE')
  items(@CurrentAccess() access: Access, @Query() q: StaffItemsQueryDto) {
    return this.staff.items(access, q);
  }

  @Put('items/:id')
  @RequirePermission('POS_MANAGE')
  putItem(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PutStaffItemDto) {
    return this.staff.putItem(access, id, dto);
  }

  @Post('apply-category')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  applyCategory(@CurrentAccess() access: Access, @Body() dto: ApplyCategoryDto) {
    return this.staff.applyCategory(access, dto);
  }

  @Get('logs')
  @RequirePermission('POS_MANAGE')
  logs(@CurrentAccess() access: Access, @Query() q: StaffLogsQueryDto) {
    return this.staff.logs(access, q.businessId, q.menuItemId);
  }

  @Get('wallets')
  @RequirePermission('POS_MANAGE')
  wallets(@CurrentAccess() access: Access, @Query() q: WalletsQueryDto) {
    return this.staff.wallets(access, q.businessId);
  }

  @Put('wallets/:membershipId')
  @RequirePermission('POS_MANAGE')
  putWallet(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Body() dto: PutWalletDto) {
    return this.staff.putWallet(access, membershipId, dto);
  }

  @Post('wallets/:membershipId/grant')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  grant(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Body() dto: GrantPointsDto) {
    return this.staff.grant(access, membershipId, dto);
  }
}

/** Panel raporları (SALES_VIEW); `format=csv|xlsx` ile dosya. `pos-admin/reports/:report` genel ucundan önce kaydedilir. */
@Controller('pos-admin/reports')
export class PosStaffAccountReportsController {
  constructor(
    private readonly reports: PosStaffAccountReportsService,
    private readonly audit: AuditService,
  ) {}

  private async out(access: Access, report: StaffAccountReport, q: PaymentReportQueryDto, res: Response, data: unknown) {
    if (!q.format) return data;
    const file = reportFile(report, data, q.format, { businessId: q.businessId, from: q.from ?? null, to: q.to ?? null }, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: `pos-${report}`, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return Buffer.isBuffer(file.body) ? new StreamableFile(file.body, { type: file.mime, length: file.body.length }) : file.body;
  }

  @Get('point-sales')
  @RequirePermission('SALES_VIEW')
  async pointSales(@CurrentAccess() access: Access, @Query() q: PaymentReportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.out(access, 'point-sales', q, res, await this.reports.pointSales(access, q));
  }

  /** t-rapor2: sadakat puanıyla alınan ürünler (ürün × adet × puan). */
  @Get('loyalty-point-sales')
  @RequirePermission('SALES_VIEW')
  async loyaltyPointSales(@CurrentAccess() access: Access, @Query() q: PaymentReportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.out(access, 'loyalty-point-sales', q, res, await this.reports.loyaltyPointSales(access, q));
  }

  @Get('staff-consumption')
  @RequirePermission('SALES_VIEW')
  async staffConsumption(@CurrentAccess() access: Access, @Query() q: PaymentReportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.out(access, 'staff-consumption', q, res, await this.reports.staffConsumption(access, q));
  }

  @Get('loyalty-cards')
  @RequirePermission('LOYALTY_MANAGE')
  async loyaltyCards(@CurrentAccess() access: Access, @Query() q: PaymentReportQueryDto) {
    return this.reports.loyaltyCards(access, q);
  }

  @Get('loyalty-activity')
  @RequirePermission('LOYALTY_MANAGE')
  async loyaltyActivity(@CurrentAccess() access: Access, @Query() q: PaymentReportQueryDto) {
    return this.reports.loyaltyActivity(access, q);
  }

  @Get('loyalty-tickets')
  @RequirePermission('SALES_VIEW')
  async loyaltyTickets(@CurrentAccess() access: Access, @Query() q: PaymentReportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.out(access, 'loyalty-tickets', q, res, await this.reports.loyaltyTickets(access, q));
  }

  @Get('loyalty-products')
  @RequirePermission('SALES_VIEW')
  async loyaltyProducts(@CurrentAccess() access: Access, @Query() q: PaymentReportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.out(access, 'loyalty-products', q, res, await this.reports.loyaltyProducts(access, q));
  }

  @Get('accounts')
  @RequirePermission('SALES_VIEW')
  async accounts(@CurrentAccess() access: Access, @Query() q: PaymentReportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.out(access, 'accounts', q, res, await this.reports.accounts(access, q));
  }
}
