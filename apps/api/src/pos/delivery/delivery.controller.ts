import { RefundQueryDto, prepareRefunds, compareRefunds } from './marketplace-refunds';
import { settlement, SettlementDto } from './settlement';
import { HistoryDto, prepareHistory, compareHistory } from './marketplace-history';
import { reconcile, StatementDto } from './reconcile';
import { fixPayment, historyDetail, historyXlsx, orderHistory, PaymentFixDto } from './order-history';
import { detectImage } from '../../workforce/task-photo-storage';
import { imageKeyFor, imageUrlOf, saveImage } from '../catalog-extras';
import { PosItemImageInterceptor } from '../catalog-tools.controller';
import type { ImageUpload } from '../catalog-tools.service';
import { HttpCode, BadGatewayException, BadRequestException, UnauthorizedException, UploadedFile, UseInterceptors, Body, Controller, Delete, ForbiddenException, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Access } from '../../access/access';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { requestLanguage } from '../../i18n/language';
import { sealConnectionSecret } from '../../pos-hub/secret';
import { PosAuthService, StaffCtx } from '../pos-auth.service';
import { terminalSettings } from '../profiles.service';
import { receivesCalls } from '../call-receivers';
import { seenFilter } from '../qr/feedback-seen';
import { menuLinks, menuPdf, menuSvg, menuSvgZip } from '../qr/menu';
import { audit } from '../../audit/audit';
import { changeRows, rowsOf } from '../../audit/changes';
import { QrService, serviceCall } from '../qr/qr.service';
import { canSell } from '../settings';
import { actorName } from '../../finance/finance-common';
import { orderTypesOf } from '../qr/kiosk-settings';
import { CommissionDto, commissionOn, commissionView, OWN_CHANNEL, ownChannelView, setCommission } from './commission';
import { customers, exportAddresses, phoneOf, removeAddress, saveCustomers } from './customers';
import { ActionDto, BranchDto, CustomerDto, DecisionDto, ImportDto, MenuDto, OrderDto, PhoneDto, PlatformDto, PrepTimeDto, PriceDto, PROVIDERS, PullDto, RegisterDto, SearchDto, ShiftCloseDto, ShiftDto, SwitchDto, UpdateCustomerDto, ZoneDto, ZoneQuoteDto } from './delivery.dto';
import { customerCost, customerDetail, pageSizeOf, updateCustomer } from './customer-card';
import { listTypes } from './customer-types';
import { courierLimitAdvice } from './courier-limit';
import { courierReport } from './courier-report';
import { deliveryDelays } from './delivery-delays';
import { listZones, quoteZone, removeZone, saveZone } from './zones';
import { connectionId, DeliveryDrivers } from './drivers';
import { manager, OrdersService, type PollResult } from './orders.service';
import { board, channelProfit, closeOlderCalls, deliveryChannelCsv, inbox, panel, qrReport, reportItems, reportMenu, tables } from './reports';
import { PlatformBulkDto, platformsBulk, platformsOverview } from './platforms-overview';
import { ChannelRequestQueryDto, listChannelRequests } from './channel-requests';
import { listMappings, MappingQueryDto, MappingSetDto, MappingSuggestDto, setMappings, suggestMappings } from './platform-mapping';
import { qrReportFile } from './qr-report-export';
import { BusyDto, setBusy } from './busy';
import { adminScope, BranchScope, change, setPrepTime, settings, switchChannel } from './settings';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
const pageOf = (page: string) => /^\d{1,6}$/.test(page) ? Number(page) : 0;

/** Bütün şubelerin yemek platformları; şube seçmeden. */
@Controller('pos/delivery-platforms')
@RequirePermission('POS_MANAGE')
export class DeliveryPlatformsController {
  constructor(private db: PrismaService, private drivers: DeliveryDrivers) { }
  @Get()
  list(@CurrentAccess() a: Access) { return this.db.run(a, tx => platformsOverview(tx, a)); }
  @Get('requests')
  requests(@CurrentAccess() a: Access, @Query() q: ChannelRequestQueryDto) { return this.db.run(a, tx => listChannelRequests(tx, a, q)); }
  @Post()
  @HttpCode(200)
  change(@CurrentAccess() a: Access, @Body() dto: PlatformBulkDto) { return platformsBulk(this.db, a, dto, this.drivers); }
}

@Controller('pos/delivery/:branchId')
@RequirePermission('POS_MANAGE')
export class DeliveryAdminController {
  constructor(private db: PrismaService, private drivers: DeliveryDrivers) { }
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => fn(tx, await adminScope(tx, access, id)), { timeoutMs: 30000 });
  }
  @Get()
  get(@CurrentAccess() a: Access, @Id('branchId') id: string) { return this.run(a, id, panel); }
  @Get('orders')
  list(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query('filter') filter: string, @Query('page') page: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.run(a, id, async (tx, s) => channelProfit(a, s, await board(tx, s, this.drivers, filter, pageOf(page), undefined, false, from, to)));
  }
  @Get('orders/export')
  async exportOrders(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    const lang = await requestLanguage();
    const result = await this.run(a, id, async (tx, s) => {
      const data = channelProfit(a, s, await board(tx, s, this.drivers, 'ALL', 0, undefined, false, from, to));
      const range = 'reportRange' in data && data.reportRange ? data.reportRange : { from: from ?? '', to: to ?? '' };
      return deliveryChannelCsv('channels' in data ? data.channels ?? [] : [], range.from, range.to, lang);
    });
    return new StreamableFile(Buffer.from(result.body, 'utf8'), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="${result.filename}"` });
  }
  @Get('history')
  orderHistory(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query() q: Record<string, unknown>) { return this.run(a, id, (tx, s) => orderHistory(tx, s, a, q)); }
  @Get('history/export')
  async historyExport(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query() q: Record<string, unknown>) {
    const lang = await requestLanguage();
    const r = await this.run(a, id, (tx, s) => historyXlsx(tx, s, q, lang));
    return new StreamableFile(r.file, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', disposition: `attachment; filename="${r.filename}"` });
  }
  @Get('history/:id')
  historyDetail(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string) { return this.run(a, branch, (tx, s) => historyDetail(tx, s, a, id)); }
  @Post('history/:id/payment')
  @HttpCode(200)
  fixPayment(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string, @Body() dto: PaymentFixDto) { return this.run(a, branch, (tx, s) => fixPayment(tx, s, a, id, dto)); }
  @Get('report')
  report(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query('from') from?: string, @Query('to') to?: string, @Query('items') items?: string, @Query('seen') seen?: string, @Query('menu') menu?: string) {
    return this.run(a, id, (tx, s) => qrReport(tx, s, from || undefined, to || undefined, reportItems(items), seenFilter(seen), reportMenu(menu)));
  }
  /** Raporun tablosu Excel ya da CSV olarak; sayılar `report` yanıtıyla aynıdır. */
  @Get('report/export')
  async exportReport(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query('from') from?: string, @Query('to') to?: string, @Query('items') items?: string, @Query('format') format?: string, @Query('table') table?: string, @Query('menu') menu?: string) {
    const lang = await requestLanguage();
    const file = await this.run(a, id, async (tx, s) => qrReportFile(await qrReport(tx, s, from || undefined, to || undefined, reportItems(items), undefined, reportMenu(menu)), lang, format || undefined, table || undefined));
    return new StreamableFile(file.body, { type: file.mime, disposition: `attachment; filename="${file.filename}"` });
  }
  @Post('image')
  @UseInterceptors(PosItemImageInterceptor)
  async image(@CurrentAccess() a: Access, @Id('branchId') id: string, @UploadedFile() file?: ImageUpload) {
    await this.run(a, id, async () => true);
    const image = file?.buffer && detectImage(file.buffer);
    if (!file || !image) throw new BadRequestException('JPEG, PNG veya WebP görseli seçin.');
    const key = imageKeyFor(a.accountId, randomUUID(), image.ext);
    await saveImage(key, file.buffer);
    return { url: imageUrlOf(key) };
  }
  @Get('codes')
  async codes(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query('card') card?: string, @Query('format') format?: string) {
    // u-sadakat-qr 22: pdf (varsayılan), tek masa için svg, bütün masalar için svg'lerden zip.
    const kind = format ?? 'pdf';
    if (!['pdf', 'svg', 'zip'].includes(kind)) throw new BadRequestException('Biçim pdf, svg ya da zip olmalı.');
    if (kind === 'svg' && !card) throw new BadRequestException('SVG tek masa için indirilir; bütün masalar için zip seçin.');
    if (kind === 'zip' && card) throw new BadRequestException('Zip bütün masalar içindir.');
    const cards = await this.run(a, id, async (tx, s) => menuLinks(s, await tables(tx, s)));
    const selected = card ? cards.filter(c => (c.id ?? 'branch') === card) : cards;
    if (!selected.length) throw new NotFoundException('Masa bulunamadı.');
    if (kind === 'svg') return new StreamableFile(Buffer.from(await menuSvg(selected[0]), 'utf8'), { type: 'image/svg+xml; charset=utf-8', disposition: 'attachment; filename="menu-kodu.svg"' });
    if (kind === 'zip') return new StreamableFile(await menuSvgZip(selected), { type: 'application/zip', disposition: 'attachment; filename="masa-kodlari-svg.zip"' });
    return new StreamableFile(await menuPdf(selected), { type: 'application/pdf', disposition: card ? 'attachment; filename="menu-kodu.pdf"' : 'attachment; filename="masa-kodlari.pdf"' });
  }
  @Post('settlement/:platform')
  @HttpCode(200)
  compareSettlement(@CurrentAccess() a: Access, @Id('branchId') id: string, @Param('platform') platform: string, @Body() dto: SettlementDto) {
    return this.run(a, id, (tx, s) => settlement(tx, s, platform, dto));
  }
  @Post('refunds/:platform')
  @HttpCode(200)
  async refunds(@CurrentAccess() a: Access, @Id('branchId') id: string, @Param('platform') platform: string, @Body() dto: RefundQueryDto) {
    const request = await this.run(a, id, (tx, s) => prepareRefunds(tx, s, platform, dto));
    const provider = this.drivers.platform(request.scope, request.config);
    if (!provider.refunds) throw new BadRequestException('Kanalda iade sorgusu desteklenmiyor.');
    const rows = await provider.refunds(request.externalId);
    return this.run(a, id, (tx, s) => compareRefunds(tx, s, dto, request, rows));
  }
  @Post('history/:platform')
  @HttpCode(200)
  async history(@CurrentAccess() a: Access, @Id('branchId') id: string, @Param('platform') platform: string, @Body() dto: HistoryDto) {
    const request = await this.run(a, id, (tx, s) => prepareHistory(tx, s, platform, dto));
    const provider = this.drivers.platform(request.scope, request.config);
    if (!provider.history) throw new BadRequestException('Kanalda geçmiş sorgusu desteklenmiyor.');
    const rows = await provider.history(request.from.toISOString(), request.until.toISOString());
    return this.run(a, id, (tx, s) => compareHistory(tx, s, dto, request, rows));
  }
  @Post('reconcile/:platform')
  @HttpCode(200)
  compare(@CurrentAccess() a: Access, @Id('branchId') id: string, @Param('platform') platform: string, @Body() dto: StatementDto) {
    return this.run(a, id, (tx, s) => reconcile(tx, s, platform, dto));
  }
  @Get('zones')
  zones(@CurrentAccess() a: Access, @Id('branchId') id: string) { return this.run(a, id, listZones); }
  @Post('zones')
  addZone(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: ZoneDto) { return this.run(a, id, (tx, s) => saveZone(tx, s, a, dto)); }
  @Put('zones/:id')
  editZone(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string, @Body() dto: ZoneDto) { return this.run(a, branch, (tx, s) => saveZone(tx, s, a, dto, id)); }
  @Delete('zones/:id')
  dropZone(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string) { return this.run(a, branch, (tx, s) => removeZone(tx, s, a, id)); }
  @Get('courier-deliveries')
  courierDeliveries(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query('courier') courier?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('page') page = '') {
    return this.run(a, id, (tx, s) => courierReport(tx, s, a, { courier: courier || undefined, from, to, page: pageOf(page) }));
  }
  @Get('courier-deliveries/delays')
  courierDelays(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query('courier') courier?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.run(a, id, (tx, s) => deliveryDelays(tx, s, a, { courier: courier || undefined, from, to }));
  }
  /** Kurye başına paket sınırı için son 90 günün turları. */
  @Get('courier-deliveries/limit')
  courierLimit(@CurrentAccess() a: Access, @Id('branchId') id: string) { return this.run(a, id, (tx, s) => courierLimitAdvice(tx, s)); }
  @Post('settings')
  branch(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: BranchDto) { return this.run(a, id, (tx, s) => change(tx, s, dto, this.drivers)); }
  @Post('platform')
  platform(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: PlatformDto) { return this.run(a, id, (tx, s) => change(tx, s, dto, this.drivers, a)); }
  /** Oranı verilen günden başlatır; geçmiş siparişin yazılmış oranı değişmez. */
  @Post('commission')
  @HttpCode(200)
  commission(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: CommissionDto) {
    return this.run(a, id, async (tx, s) => {
      const { platforms } = await settings(tx, s, true);
      const own = dto.platform.startsWith(OWN_CHANNEL) ? dto.platform.slice(OWN_CHANNEL.length) : null;
      const ownChannel = async () => (await ownChannelView(tx, s, await orderTypesOf(tx, s.businessId))).find((c) => c.name === own)?.commission;
      if (own !== null && !(await ownChannel())) throw new BadRequestException('Satış kanalı satış ayarlarındaki sipariş türlerinde yok. Sayfayı yenileyin.');
      const old = await commissionOn(tx, s, platforms[dto.platform], dto);
      const filled = await setCommission(tx, s, platforms[dto.platform], await actorName(tx, a), dto);
      await audit(tx, a, { action: 'pos.channel_commission', entityType: 'Branch', entityId: s.branchId, meta: { platform: dto.platform, from: dto.from ?? null, rateBp: dto.rateBp ?? null, filled, ...changeRows(rowsOf({ channel: own ?? dto.platform }, { rateBp: old }, { rateBp: dto.rateBp ?? null })) } });
      return { platform: dto.platform, ...(own === null ? (await commissionView(tx, s, platforms)).get(dto.platform)! : (await ownChannel())!), filled };
    });
  }
  @Post('prices')
  prices(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: PriceDto) { return this.run(a, id, (tx, s) => change(tx, s, dto, this.drivers, a)); }
  @Post('menu')
  menu(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: MenuDto) {
    return this.run(a, id, async (tx, s) => {
      const result = await change(tx, s, dto, this.drivers);
      // qr2: QR menü ayarı denetim kaydına (ad zorunluluğu ve saatli ürün sayısı).
      await audit(tx, a, { action: 'pos.qr_menu_settings', entityType: 'Branch', entityId: s.branchId, meta: {
        published: dto.published, orders: dto.orders, requireName: !!dto.requireName, timedItems: dto.products.filter(p => p.from || p.days?.length).length,
      } });
      return result;
    });
  }
  @Get('mappings/:platform')
  mappings(@CurrentAccess() a: Access, @Id('branchId') id: string, @Param('platform') platform: string, @Query() q: MappingQueryDto) {
    return this.run(a, id, (tx, s) => listMappings(tx, s, platform, q));
  }
  @Put('mappings/:platform')
  setMappings(@CurrentAccess() a: Access, @Id('branchId') id: string, @Param('platform') platform: string, @Body() dto: MappingSetDto) {
    return this.run(a, id, (tx, s) => setMappings(tx, s, a, platform, dto));
  }
  @Post('mappings/:platform/suggest')
  @HttpCode(200)
  suggestMappings(@CurrentAccess() a: Access, @Id('branchId') id: string, @Param('platform') platform: string, @Body() dto: MappingSuggestDto) {
    return this.run(a, id, (tx, s) => suggestMappings(tx, s, platform, dto));
  }
  @Post('test/:platform')
  test(@CurrentAccess() a: Access, @Id('branchId') id: string, @Param('platform') platform: string) {
    return this.run(a, id, async (tx, s) => {
      const c = (await settings(tx, s)).platforms[platform];
      if (!PROVIDERS.includes(platform) || !c) throw new NotFoundException('Önce bağlantıyı kaydedin.');
      return { ok: await this.drivers.provider(s, c).test() };
    });
  }
  @Post('customers')
  search(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: SearchDto) { return this.run(a, id, (tx, s) => customers(tx, s, dto.query)); }
  @Post('import')
  importRows(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: ImportDto) { return this.run(a, id, (tx, s) => saveCustomers(tx, s, dto.rows, a, true)); }
  @Get('customer-types')
  types(@CurrentAccess() a: Access, @Id('branchId') id: string) { return this.run(a, id, listTypes); }
  @Get('customers/:id')
  customer(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string, @Query('page') page = '', @Query('pageSize') size?: string) {
    return this.run(a, branch, (tx, s) => customerDetail(tx, s, id, true, pageOf(page), pageSizeOf(size)));
  }
  /** Tahmini maliyet ayrı istektir: hesabı uzun sürse de kart beklemez. */
  @Get('customers/:id/cost')
  customerCost(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string) { return this.run(a, branch, (tx, s) => customerCost(tx, a, s, id)); }
  @Put('customers/:id')
  editCustomer(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string, @Body() dto: UpdateCustomerDto) {
    return this.run(a, branch, (tx, s) => updateCustomer(tx, s, a, id, dto, { link: true, bill: true }));
  }
  @Post('address/:id/remove')
  remove(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string) { return this.run(a, branch, (tx, s) => removeAddress(tx, s, id)); }
  @Get('export')
  async export(@CurrentAccess() a: Access, @Id('branchId') id: string) {
    const lang = await requestLanguage();
    return new StreamableFile(await this.run(a, id, (tx, s) => exportAddresses(tx, s, lang)), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', disposition: 'attachment; filename="adresler.xlsx"' });
  }
}

type Head = Record<string, string>;
const mayBill = (c: StaffCtx) => ['POS_TAKE_PAYMENT', 'POS_MANAGE'].some(p => c.access.coversBranch(p, { id: c.branchId, businessId: c.businessId }));
@Controller('pos/terminal/delivery')
@Public()
export class DeliveryTerminalController {
  constructor(private db: PrismaService, private auth: PosAuthService, private drivers: DeliveryDrivers, private orders: OrdersService, private qr: QrService) { }
  private async run<T>(h: Head, fn: (tx: Tx, ctx: StaffCtx) => Promise<T>, write = true, watch = false) {
    const ctx = await this.auth.staff(h.authorization, h['x-pos-session'], { write });
    return this.db.run({ accountId: ctx.accountId }, async tx => {
      const terminal = await terminalSettings(tx, ctx.terminalId);
      if (watch && !terminal.settings.marketplaceWatch) throw new ForbiddenException('Bu terminalde platform takibi kapalı.');
      if (!canSell(terminal.role)) throw new ForbiddenException('Bu terminal satış yapamaz.');
      return fn(tx, ctx);
    }, { timeoutMs: 20000 });
  }
  @Get()
  list(@Headers() h: Head, @Query('mine') mine: string, @Query('filter') filter: string, @Query('page') page: string) {
    return this.run(h, (tx, c) => board(tx, c, this.drivers, filter, pageOf(page), c, mine === '1'), false);
  }
  @Get('zones')
  zones(@Headers() h: Head) { return this.run(h, listZones, false); }
  /** Yalnız hesaplar: sipariş gönderilmeden bölgeyi, alt sınırı ve ücreti gösterir. */
  @Post('quote')
  @HttpCode(200)
  quote(@Headers() h: Head, @Body() dto: ZoneQuoteDto) { return this.run(h, (tx, c) => quoteZone(tx, c, dto), false); }
  @Get('inbox')
  inbox(@Headers() h: Head) { return this.run(h, inbox, false); }
  @Post('orders')
  create(@Headers() h: Head, @Body() dto: OrderDto) { return this.run(h, (tx, c) => this.orders.create(tx, c, dto, undefined, { staffForm: true })); }
  @Post('watch/:platform')
  watch(@Headers() h: Head, @Param('platform') platform: string) {
    return this.receive(h, platform, true);
  }
  @Post('sync/:platform')
  async sync(@Headers() h: Head, @Param('platform') platform: string) {
    return this.receive(h, platform, false);
  }
  private async receive(h: Head, platform: string, watch: boolean) {
    const result = await this.run<PollResult>(h, (tx, c) =>
      watch ? this.orders.watch(tx, c, platform) : this.orders.sync(tx, c, platform), true, watch);
    if (result.skipped) return result;
    const { imported, duplicates, approvalId, cancellations } = result;
    if (approvalId) {
      try {
        await this.run(h, (tx, c) => this.orders.approveImported(tx, c, platform, approvalId), true, watch);
      } catch (error) {
        if (error instanceof ForbiddenException || error instanceof UnauthorizedException) throw error;
        throw new BadGatewayException({ statusCode: 502, code: 'BRIDGE_APPROVAL_UNCERTAIN',
          message: 'Sipariş kaydedildi. Otomatik kabul doğrulanamadı. İşlem yapmadan önce platformu kontrol edin.' });
      }
    }
    return { imported, duplicates, ...(cancellations ? {cancellations} : {}) };
  }
  @Post('pull')
  pull(@Headers() h: Head, @Body() dto: PullDto) { return this.run(h, (tx, c) => this.orders.create(tx, c, dto)); }
  @Post('switch')
  toggle(@Headers() h: Head, @Body() dto: SwitchDto) {
    return this.run(h, async (tx, c) => {
      if (!manager(c)) throw new ForbiddenException('Platformu yönetme yetkiniz yok.');
      await switchChannel(tx, c, { accountId: c.accountId, userId: c.userId }, dto.platform, dto.enabled, this.drivers);
      return { ok: true };
    });
  }
  /** Yoğunken hazırlama süresini kasadan uzatır; sonraki onaylarda geçer. */
  @Post('prep-time')
  @HttpCode(200)
  prepTime(@Headers() h: Head, @Body() dto: PrepTimeDto) {
    return this.run(h, async (tx, c) => {
      if (!manager(c)) throw new ForbiddenException('Platformu yönetme yetkiniz yok.');
      await setPrepTime(tx, c, { accountId: c.accountId, userId: c.userId }, dto.platform, dto.minutes);
      return { ok: true };
    });
  }
  /** Mutfak yoğunken süreleri uzatır ya da müşterinin kendi verdiği siparişi durdurur; kendiliğinden biter. */
  @Post('busy')
  @HttpCode(200)
  busy(@Headers() h: Head, @Body() dto: BusyDto) {
    return this.run(h, async (tx, c) => {
      if (!manager(c)) throw new ForbiddenException('Yoğun durumunu yalnız yönetici değiştirebilir.');
      await setBusy(tx, c, { accountId: c.accountId, userId: c.userId }, dto);
      return { ok: true };
    });
  }
  @Post('orders/:id')
  action(@Headers() h: Head, @Id() id: string, @Body() dto: ActionDto) {
    return this.run(h, async (tx, c) => this.orders.actTogether(tx, c, id, dto, await this.orders.checkPin(c, id, dto)));
  }
  @Post('shift/open')
  start(@Headers() h: Head, @Body() dto: ShiftDto) { return this.run(h, (tx, c) => this.orders.shift(tx, c, dto.membershipId, false)); }
  @Post('shift/close')
  end(@Headers() h: Head, @Body() dto: ShiftCloseDto) { return this.run(h, (tx, c) => this.orders.shift(tx, c, dto.membershipId, true, dto)); }
  @Post('customers')
  search(@Headers() h: Head, @Body() dto: SearchDto) { return this.run(h, (tx, c) => customers(tx, c, dto.query), false); }
  @Post('customer')
  save(@Headers() h: Head, @Body() dto: CustomerDto) { return this.run(h, (tx, c) => saveCustomers(tx, c, [dto], c, manager(c))); }
  @Get('customer-types')
  types(@Headers() h: Head) { return this.run(h, listTypes, false); }
  @Get('customers/:id')
  customer(@Headers() h: Head, @Id() id: string, @Query('page') page = '', @Query('pageSize') size?: string) {
    return this.run(h, (tx, c) => customerDetail(tx, c, id, mayBill(c), pageOf(page), pageSizeOf(size)), false);
  }
  @Put('customers/:id')
  editCustomer(@Headers() h: Head, @Id() id: string, @Body() dto: UpdateCustomerDto) {
    return this.run(h, (tx, c) => updateCustomer(tx, c, c, id, dto, { link: manager(c), bill: mayBill(c) }));
  }
  @Post('address/:id/remove')
  remove(@Headers() h: Head, @Id() id: string) { return this.run(h, (tx, c) => removeAddress(tx, c, id)); }
  @Post('push')
  push(@Headers() h: Head, @Body() dto: RegisterDto) { return this.run(h, (_tx, c) => this.drivers.push.register(c, c.terminalId, dto.token)); }
  @Post('incoming')
  incoming(@Headers() h: Head, @Body() dto: PhoneDto) {
    return this.run(h, async (tx, c) => {
      if (!(await settings(tx, c)).branch.phone) throw new ForbiddenException('Telefon siparişi kapalı.');
      const id = randomUUID();
      const phoneCipher = sealConnectionSecret(connectionId(c, id), phoneOf(await this.drivers.caller.incomingCall(dto.phone)));
      await tx.posServiceCall.create({ data: { id, accountId: c.accountId, branchId: c.branchId, kind: 'PHONE', phoneCipher } });
      await this.drivers.notify(tx, c, 'PHONE', id);
      return { id };
    });
  }
  @Post('bell/:id')
  bell(@Headers() h: Head, @Id() id: string) {
    return this.run(h, async (tx, c) => serviceCall(tx, c, await this.drivers.bell.ring(id), 'BELL', this.drivers));
  }
  @Post('answer/:id')
  answer(@Headers() h: Head, @Id() id: string) {
    return this.run(h, async (tx, c) => {
      const receives = await receivesCalls(tx, c.branchId, c.terminalId);
      const hit = await tx.posServiceCall.updateMany({ where: { branchId: c.branchId, id, answeredAt: null, ...(!receives ? { kind: 'PHONE' } : {}) }, data: { answeredAt: new Date() } });
      if (!hit.count) throw new NotFoundException('Açık çağrı bulunamadı.');
      await closeOlderCalls(tx, c, id);
      return { ok: true };
    });
  }
  @Post('qr/:id')
  decide(@Headers() h: Head, @Id() id: string, @Body() dto: DecisionDto) { return this.run(h, (tx, c) => this.qr.decide(tx, c, id, dto.approve)); }
}
