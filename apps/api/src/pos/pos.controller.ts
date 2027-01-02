import { Body, ConflictException, Controller, Delete, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { requireVersion } from './remote-policy';
import type { Request, Response } from 'express';

import { DatabaseBusy } from '../db/pool';
import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { CHANNELS } from './delivery/delivery.dto';
import { PosCatalogService } from './catalog.service';
import { PosOptionsService } from './options.service';
import { PosPaymentMethodsService } from './payment-methods.service';
import {
  AttachDeviceDto,
  DeviceProofDto,
  BranchPriceDto,
  CreateNotePresetDto,
  CreateOptionGroupDto,
  CreateSlotDto,
  ItemOptionGroupsDto,
  ItemSetSlotsDto,
  UpdateNotePresetDto,
  UpdateOptionGroupDto,
  UpdateSlotDto,
  StockOptionToItemsDto,
  CreateCategoryDto,
  CreateItemDto,
  CreatePaymentMethodDto,
  CreateTerminalDto,
  ImportItemsDto,
  CatalogQueryDto, MenuQueryDto,
  OpenTicketDto,
  LooseRefundDto, WasteEntryDto,
  WasteUndoDto,
  PairTerminalDto,
  RenewPairingDto,
  PinLoginDto,
  ReorderDto,
  SetPinDto,
  QrOnlyDto,
  SetStaffPinDto,
  StaffQueryDto,
  TerminalQueryDto,
  RefundPreviewDto,
  TicketCommandDto,
  TicketListQueryDto,
  UpdateCategoryDto,
  UpdateItemDto,
  UpdatePaymentMethodDto,
  UpdateTerminalDto,
} from './pos.dto';
import { PosAuthService } from './pos-auth.service';
import { PosStaffService } from './staff.service';
import { PosTerminalsService } from './terminals.service';
import { PosTicketsService } from './tickets.service';
import { PosEventsService } from './events.service';
import { PosFloorAdminService } from './floor-admin.service';
import { PosFloorTerminalService } from './floor-terminal.service';
import { PosProfilesService } from './profiles.service';
import { CopyNameDto } from './pos.dto';
import { AreaOrderDto, BulkTablesDto, BusinessSettingsQueryDto, CreateAreaDto, CreateProfileDto, FloorPlanQueryDto, LockDto, PutSettingsDto, SaveLayoutDto, StockOutDto, UpdateAreaDto, UpdateProfileDto } from './pos3.dto';
import { StockOutsQueryDto, TableOrderDto, UpdateTableDto } from './pos3.dto';
import { PosStockOutAdminService } from './stock-out-admin.service';

/** SSE: canlılık sinyali ve oturumun yeniden denetlenme aralığı. */
export const STREAM_PING_MS = 15_000;
const STREAM_RECHECK_MS = 5 * 60_000;

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * Satış ekranı yönetimi (POS-1): terminaller, personel PIN'leri, satış
 * kataloğu ve ödeme yöntemleri. POS modülü kapalıyken 403 MODULE_DISABLED.
 */
@Controller('pos')
export class PosAdminController {
  constructor(
    private readonly terminals: PosTerminalsService,
    private readonly staff: PosStaffService,
    private readonly catalog: PosCatalogService,
    private readonly methods: PosPaymentMethodsService,
    private readonly options: PosOptionsService,
    private readonly floorAdmin: PosFloorAdminService,
    private readonly profiles: PosProfilesService,
    private readonly stockOutAdmin: PosStockOutAdminService,
  ) {}

  // ---- POS-3 geriye dönük (D3-1, D3-8): masa sırası, masa arşivi, panelde tükendi listesi ----
  @Put('areas/:id/tables/order')
  @RequirePermission('POS_MANAGE')
  reorderTables(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: TableOrderDto) {
    return this.floorAdmin.reorderTables(access, id, dto);
  }

  @Patch('tables/:id')
  @RequirePermission('POS_MANAGE')
  updateTable(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateTableDto) {
    return this.floorAdmin.updateTable(access, id, dto);
  }

  @Get('branch-stock-outs')
  @RequirePermission('POS_MANAGE')
  branchStockOuts(@CurrentAccess() access: Access, @Query() q: StockOutsQueryDto) {
    return this.stockOutAdmin.list(access, q.branchId);
  }

  @Delete('branch-stock-outs/:id')
  @RequirePermission('POS_MANAGE')
  removeBranchStockOut(@CurrentAccess() access: Access, @Id() id: string) {
    return this.stockOutAdmin.remove(access, id);
  }

  // ---- POS-3: salon (bölümler, masa yerleşimi) ----
  @Get('floor-plan')
  @RequirePermission('POS_MANAGE')
  floorPlan(@CurrentAccess() access: Access, @Query() q: FloorPlanQueryDto) {
    return this.floorAdmin.plan(access, q.branchId, q.archived, q.archivedTables);
  }

  @Post('areas')
  @RequirePermission('POS_MANAGE')
  createArea(@CurrentAccess() access: Access, @Body() dto: CreateAreaDto) {
    return this.floorAdmin.createArea(access, dto);
  }

  @Put('areas/order')
  @RequirePermission('POS_MANAGE')
  reorderAreas(@CurrentAccess() access: Access, @Body() dto: AreaOrderDto) {
    return this.floorAdmin.reorderAreas(access, dto);
  }

  @Patch('areas/:id')
  @RequirePermission('POS_MANAGE')
  updateArea(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateAreaDto) {
    return this.floorAdmin.updateArea(access, id, dto);
  }

  @Put('areas/:id/layout')
  @RequirePermission('POS_MANAGE')
  saveLayout(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveLayoutDto) {
    return this.floorAdmin.saveLayout(access, id, dto);
  }

  @Post('areas/:id/tables')
  @RequirePermission('POS_MANAGE')
  bulkTables(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: BulkTablesDto) {
    return this.floorAdmin.bulkTables(access, id, dto);
  }

  // ---- POS-3: ayarlar ve terminal profilleri ----
  @Get('settings')
  @RequirePermission('POS_MANAGE')
  settings(@CurrentAccess() access: Access, @Query() q: BusinessSettingsQueryDto) {
    return this.profiles.get(access, q.businessId);
  }

  @Put('settings')
  @RequirePermission('POS_MANAGE')
  putSettings(@CurrentAccess() access: Access, @Body() dto: PutSettingsDto) {
    return this.profiles.put(access, dto);
  }

  @Post('terminal-profiles')
  @RequirePermission('POS_MANAGE')
  createProfile(@CurrentAccess() access: Access, @Body() dto: CreateProfileDto) {
    return this.profiles.create(access, dto);
  }

  @Patch('terminal-profiles/:id')
  @RequirePermission('POS_MANAGE')
  updateProfile(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateProfileDto) {
    return this.profiles.update(access, id, dto);
  }

  // ---- POS-2: seçim grupları ----
  @Get('option-groups')
  @RequirePermission('POS_MANAGE')
  optionGroups(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.options.groups(access, q.businessId);
  }

  @Get('option-groups/stock-options')
  @RequirePermission('POS_MANAGE')
  stockOptions(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.options.stockOptions(access, q.businessId);
  }

  @Post('option-groups')
  @RequirePermission('POS_MANAGE')
  createOptionGroup(@CurrentAccess() access: Access, @Body() dto: CreateOptionGroupDto) {
    return this.options.createGroup(access, dto);
  }

  /** POS-2b: stok kartından ürünlere seçenek olarak ekle. */
  @Post('option-groups/from-stock')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  addStockOption(@CurrentAccess() access: Access, @Body() dto: StockOptionToItemsDto) {
    return this.options.addStockOption(access, dto);
  }

  @Put('option-groups/order')
  @RequirePermission('POS_MANAGE')
  reorderOptionGroups(@CurrentAccess() access: Access, @Body() dto: ReorderDto) {
    return this.options.reorderGroups(access, dto);
  }

  @Patch('option-groups/:id')
  @RequirePermission('POS_MANAGE')
  updateOptionGroup(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateOptionGroupDto) {
    return this.options.updateGroup(access, id, dto);
  }

  @Post('option-groups/:id/copy')
  @RequirePermission('POS_MANAGE')
  copyOptionGroup(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CopyNameDto) {
    return this.options.copyGroup(access, id, dto);
  }

  @Put('menu/items/:id/option-groups')
  @RequirePermission('POS_MANAGE')
  itemOptionGroups(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ItemOptionGroupsDto) {
    return this.options.setItemGroups(access, id, dto);
  }

  // ---- POS-2: set menü bölümleri ----
  @Get('set-slots')
  @RequirePermission('POS_MANAGE')
  setSlots(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.options.slots(access, q.businessId);
  }

  @Post('set-slots')
  @RequirePermission('POS_MANAGE')
  createSetSlot(@CurrentAccess() access: Access, @Body() dto: CreateSlotDto) {
    return this.options.createSlot(access, dto);
  }

  @Put('set-slots/order')
  @RequirePermission('POS_MANAGE')
  reorderSetSlots(@CurrentAccess() access: Access, @Body() dto: ReorderDto) {
    return this.options.reorderSlots(access, dto);
  }

  @Patch('set-slots/:id')
  @RequirePermission('POS_MANAGE')
  updateSetSlot(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateSlotDto) {
    return this.options.updateSlot(access, id, dto);
  }

  @Post('set-slots/:id/copy')
  @RequirePermission('POS_MANAGE')
  copySetSlot(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CopyNameDto) {
    return this.options.copySlot(access, id, dto);
  }

  @Put('menu/items/:id/set-slots')
  @RequirePermission('POS_MANAGE')
  itemSetSlots(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ItemSetSlotsDto) {
    return this.options.setItemSlots(access, id, dto);
  }

  // ---- POS-2: hazır notlar ----
  @Get('note-presets')
  @RequirePermission('POS_MANAGE')
  notePresets(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.options.notes(access, q.businessId);
  }

  @Get('note-presets/suggestions')
  @RequirePermission('POS_MANAGE')
  noteSuggestions(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.options.noteSuggestions(access, q.businessId);
  }

  @Post('note-presets')
  @RequirePermission('POS_MANAGE')
  createNotePreset(@CurrentAccess() access: Access, @Body() dto: CreateNotePresetDto) {
    return this.options.createNote(access, dto);
  }

  @Put('note-presets/order')
  @RequirePermission('POS_MANAGE')
  reorderNotePresets(@CurrentAccess() access: Access, @Body() dto: ReorderDto) {
    return this.options.reorderNotes(access, dto);
  }

  @Patch('note-presets/:id')
  @RequirePermission('POS_MANAGE')
  updateNotePreset(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateNotePresetDto) {
    return this.options.updateNote(access, id, dto);
  }

  // ---- Terminaller ----
  @Get('terminals')
  @RequirePermission('POS_MANAGE')
  listTerminals(@CurrentAccess() access: Access, @Query() q: TerminalQueryDto) {
    return this.terminals.list(access, q.branchId);
  }

  @Post('terminals/attach')
  @RequirePermission('POS_MANAGE')
  @RateLimit(...LIMITS.kioskPair)
  attachDevice(@CurrentAccess() access: Access, @Body() dto: AttachDeviceDto) {
    return this.terminals.attachDevice(access, dto);
  }

  @Post('terminals')
  @RequirePermission('POS_MANAGE')
  createTerminal(@CurrentAccess() access: Access, @Body() dto: CreateTerminalDto) {
    return this.terminals.create(access, dto);
  }

  /** Paneldeki bu tarayıcıyı terminal yapar (eşleme kodu yazmadan). */
  @Post('terminals/pair-here')
  @RequirePermission('POS_MANAGE')
  pairHere(@CurrentAccess() access: Access, @Body() dto: CreateTerminalDto) {
    return this.terminals.pairHere(access, dto);
  }

  @Patch('terminals/:id')
  @RequirePermission('POS_MANAGE')
  updateTerminal(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateTerminalDto) {
    return this.terminals.update(access, id, dto);
  }

  @Post('terminals/:id/pairing-code')
  @RequirePermission('POS_MANAGE')
  pairingCode(@CurrentAccess() access: Access, @Id() id: string, @Body() expected: RenewPairingDto) {
    return this.terminals.pairingCode(access, id, expected);
  }

  @Delete('terminals/:id')
  @RequirePermission('POS_MANAGE')
  revokeTerminal(@CurrentAccess() access: Access, @Id() id: string) {
    return this.terminals.revoke(access, id);
  }

  // ---- Personel PIN'leri ----
  @Get('staff')
  @RequirePermission('POS_MANAGE')
  listStaff(@CurrentAccess() access: Access, @Query() q: StaffQueryDto) {
    return this.staff.list(access, q.branchId);
  }

  @Put('staff/:membershipId/pin')
  @RequirePermission('POS_MANAGE')
  @RateLimit(...LIMITS.staffPinSet)
  @Header('Cache-Control', 'no-store')
  setPin(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Body() dto: SetStaffPinDto) {
    return this.staff.setPin(access, membershipId, dto);
  }

  @Delete('staff/:membershipId/pin')
  @RequirePermission('POS_MANAGE')
  clearPin(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string) {
    return this.staff.clearPin(access, membershipId);
  }

  @Put('staff/:membershipId/qr-only')
  @RequirePermission('POS_MANAGE')
  setQrOnly(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Body() dto: QrOnlyDto) {
    return this.staff.setQrOnly(access, membershipId, dto.enabled);
  }

  @Get('me/pin')
  @RequirePermission('POS_SELL')
  myPin(@CurrentAccess() access: Access) {
    return this.staff.myPin(access);
  }

  @Put('me/pin')
  @RequirePermission('POS_SELL')
  @RateLimit(...LIMITS.staffPinSet)
  setMyPin(@CurrentAccess() access: Access, @Body() dto: SetPinDto) {
    return this.staff.setMyPin(access, dto.pin);
  }

  // ---- Katalog ----
  @Get('menu')
  @RequirePermission('POS_MANAGE')
  menu(@CurrentAccess() access: Access, @Query() q: CatalogQueryDto) {
    return this.catalog.menu(access, q.businessId, q.tagId);
  }

  @Post('menu/publish')
  @RequirePermission('POS_MANAGE')
  publishMenu(@CurrentAccess() access: Access, @Body() dto: MenuQueryDto) {
    return this.catalog.publish(access, dto.businessId);
  }

  @Get('menu/link-options')
  @RequirePermission('POS_MANAGE')
  linkOptions(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.catalog.linkOptions(access, q.businessId);
  }

  @Post('menu/categories')
  @RequirePermission('POS_MANAGE')
  createCategory(@CurrentAccess() access: Access, @Body() dto: CreateCategoryDto) {
    return this.catalog.createCategory(access, dto);
  }

  @Put('menu/categories/order')
  @RequirePermission('POS_MANAGE')
  reorderCategories(@CurrentAccess() access: Access, @Body() dto: ReorderDto) {
    return this.catalog.reorderCategories(access, dto);
  }

  @Patch('menu/categories/:id')
  @RequirePermission('POS_MANAGE')
  updateCategory(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateCategoryDto) {
    return this.catalog.updateCategory(access, id, dto);
  }

  @Post('menu/items')
  @RequirePermission('POS_MANAGE')
  createItem(@CurrentAccess() access: Access, @Body() dto: CreateItemDto) {
    return this.catalog.createItem(access, dto);
  }

  @Post('menu/import')
  @RequirePermission('POS_MANAGE')
  importItems(@CurrentAccess() access: Access, @Body() dto: ImportItemsDto) {
    return this.catalog.importItems(access, dto);
  }

  @Put('menu/items/order')
  @RequirePermission('POS_MANAGE')
  reorderItems(@CurrentAccess() access: Access, @Body() dto: ReorderDto) {
    return this.catalog.reorderItems(access, dto);
  }

  @Patch('menu/items/:id')
  @RequirePermission('POS_MANAGE')
  updateItem(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateItemDto) {
    return this.catalog.updateItem(access, id, dto);
  }

  @Put('menu/items/:id/branches/:branchId')
  @RequirePermission('POS_MANAGE')
  branchPrice(@CurrentAccess() access: Access, @Id() id: string, @Id('branchId') branchId: string, @Body() dto: BranchPriceDto) {
    return this.catalog.setBranchPrice(access, id, branchId, dto);
  }

  // ---- Ödeme yöntemleri ----
  @Get('payment-methods')
  @RequirePermission('POS_MANAGE')
  paymentMethods(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.methods.list(access, q.businessId);
  }

  @Get('payment-methods/usage')
  @RequirePermission('POS_MANAGE')
  paymentMethodUsage(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.methods.usage(access, q.businessId);
  }

  @Post('payment-methods')
  @RequirePermission('POS_MANAGE')
  createPaymentMethod(@CurrentAccess() access: Access, @Body() dto: CreatePaymentMethodDto) {
    return this.methods.create(access, dto);
  }

  @Patch('payment-methods/:id')
  @RequirePermission('POS_MANAGE')
  updatePaymentMethod(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdatePaymentMethodDto) {
    return this.methods.update(access, id, dto);
  }
}

/**
 * Satış terminali (POS-1): kişi oturumu yok. `Authorization: Bearer ipt_...`
 * cihaz anahtarı, personel uçlarında ayrıca `X-Pos-Session: pss_...`.
 */
@Controller('pos')
@Public()
export class PosTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly terminals: PosTerminalsService,
    private readonly staff: PosStaffService,
    private readonly catalog: PosCatalogService,
    private readonly tickets: PosTicketsService,
    private readonly floor: PosFloorTerminalService,
    private readonly events: PosEventsService,
  ) {}

  @Post('terminal/device-code')
  @RateLimit(...LIMITS.kioskPair)
  deviceCode() {
    return this.terminals.deviceCode();
  }

  @Post('terminal/device-target')
  @HttpCode(200)
  @RateLimit(...LIMITS.kioskPair)
  deviceTarget(@Body() dto: DeviceProofDto) {
    return this.terminals.deviceTarget(dto.proof);
  }

  @Post('terminal/device-pair')
  @HttpCode(200)
  @RateLimit(...LIMITS.kioskPair)
  devicePair(@Body() dto: DeviceProofDto) {
    return this.terminals.devicePair(dto.proof);
  }

  @Post('terminal/pair')
  @HttpCode(200)
  @RateLimit(...LIMITS.kioskPair)
  pair(@Body() dto: PairTerminalDto) {
    return this.terminals.pair(dto.code);
  }

  /** Terminal bilgisi ve PIN ile girebilecek personel. */
  @Get('terminal')
  async terminal(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-pos-account-id') expectedAccountId?: string,
  ) {
    const ctx = await this.auth.terminal(authorization);
    // The device credential remains authoritative. A panel may only narrow the
    // expected context, never select a different tenant or transfer the device.
    if (expectedAccountId !== undefined && expectedAccountId.toLowerCase() !== ctx.accountId) {
      throw new ConflictException({
        statusCode: 409, code: 'POS_ACCOUNT_MISMATCH',
        message: 'Bu cihaz farklı bir hesaba eşlenmiş. Panelde seçili hesabı kontrol edin.',
      });
    }
    return {
      terminal: { id: ctx.terminalId, accountId: ctx.accountId, businessId: ctx.businessId, name: ctx.terminalName, branchName: ctx.branchName, businessName: ctx.businessName, timezone: ctx.timezone, currency: ctx.currency },
      minimumVersion: Number(process.env.POS_MIN_CLIENT_VERSION || 1),
      staff: await this.staff.terminalStaff(ctx),
      // POS-3: rol ve geçerli ayar (PIN ekranı rolü, hareketsizlik süresini bilsin).
      settings: await this.floor.settings(ctx),
    };
  }

  @Post('session')
  @HttpCode(200)
  @RateLimit({ name: 'pos-pin', limit: 120, windowSec: 15 * 60, by: ['ip'] })
  async login(@Headers('authorization') authorization: string | undefined, @Body() dto: PinLoginDto) {
    const ctx = await this.auth.terminal(authorization);
    return this.staff.login(ctx, dto.membershipId, dto.pin);
  }

  /** Oturum hâlâ geçerli mi (terminal açılışında). */
  @Get('session')
  async session(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return { staff: { membershipId: ctx.membershipId, name: ctx.staffName }, terminal: { id: ctx.terminalId, name: ctx.terminalName, branchName: ctx.branchName } };
  }

  /** Satış paketi: kategoriler, ürünler (şube fiyatıyla), ödeme yöntemleri. `If-None-Match` ile 304. */
  @Get('menu/terminal')
  async menu(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-pos-session') session: string | undefined,
    @Query('channel') channel: string,
    @Query('areaPrices') areaPrices: string | undefined,
    @Query('typePrices') typePrices: string | undefined,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await this.auth.staff(authorization, session);
    const priceScopes = [...(areaPrices === '1' ? (['AREA'] as const) : []), ...(typePrices === '1' ? (['TYPE'] as const) : [])];
    const pkg = await this.catalog.terminalPackage(ctx, CHANNELS.includes(channel) ? channel : 'TAKEAWAY', { priceScopes });
    res.setHeader('ETag', pkg.etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (ifNoneMatch && ifNoneMatch === pkg.etag) {
      res.status(304);
      return undefined;
    }
    return pkg.body;
  }

  @Post('tickets')
  @HttpCode(200)
  async open(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: OpenTicketDto, @Headers('x-pos-version') version?: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    requireVersion(version);
    return this.tickets.open(ctx, dto);
  }

  @Get('tickets')
  async list(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Query() q: TicketListQueryDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.tickets.list(ctx, q);
  }

  @Get('tickets/count')
  async count(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Query() q: TicketListQueryDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.tickets.count(ctx, q);
  }

  @Get('tickets/:id')
  async get(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string, @Query('offline') offline?: string) {
    const ctx = await this.auth.staff(authorization, session);
    // Kesinti kuyruğu adisyonun son halini okumadan bekleyen işlemi gönderemez.
    if (offline !== '1') await this.tickets.visible(ctx, [id]);
    return this.tickets.get(ctx, id);
  }

  /** Adisyondaki müşterinin bu şubede hep aldığı ürünler (yazmaz). */
  @Get('tickets/:id/usual')
  async usual(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string) {
    const ctx = await this.auth.staff(authorization, session);
    await this.tickets.visible(ctx, [id]);
    return this.tickets.usual(ctx, id);
  }

  /** Adisyondaki üyenin doğum günü bugün mü (yazmaz). */
  @Get('tickets/:id/occasion')
  async occasion(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string) {
    const ctx = await this.auth.staff(authorization, session);
    await this.tickets.visible(ctx, [id]);
    return this.tickets.occasion(ctx, id);
  }

  /** İadeden önce: tutar, servis payı ve ödeme türlerine dağılım (yazmaz). */
  @Post('tickets/:id/refund-preview')
  @HttpCode(200)
  async refundPreview(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string, @Body() dto: RefundPreviewDto) {
    const ctx = await this.auth.staff(authorization, session);
    await this.tickets.visible(ctx, [id]);
    return this.tickets.refundPreview(ctx, id, dto);
  }

  @Post('tickets/:id/commands')
  @HttpCode(200)
  async command(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-pos-session') session: string | undefined,
    @Id() id: string,
    @Body() dto: TicketCommandDto,
    @Headers('x-pos-version') version?: string,
  ) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    requireVersion(version);
    // Kuyrukta tek kalan işlem toplu uçtan değil buradan gelir; aynı kural geçerlidir.
    if (!dto.offline) await this.tickets.visible(ctx, [id, dto.targetTicketId], dto.clientOpId);
    return this.tickets.command(ctx, id, dto);
  }

  /** Adisyon açmadan zayi. */
  @Post('waste')
  @HttpCode(200)
  async waste(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: WasteEntryDto, @Headers('x-pos-version') version?: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    requireVersion(version);
    return this.tickets.waste(ctx, dto);
  }

  /** Asıl adisyonu bulunamayan satışın iadesi. */
  @Post('loose-refunds')
  @HttpCode(200)
  async looseRefund(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: LooseRefundDto, @Headers('x-pos-version') version?: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    requireVersion(version);
    return this.tickets.looseRefund(ctx, dto);
  }

  @Post('waste/:id/undo')
  @HttpCode(200)
  async wasteUndo(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string, @Body() dto: WasteUndoDto, @Headers('x-pos-version') version?: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    requireVersion(version);
    return this.tickets.undoWaste(ctx, id, dto);
  }

  // ---- POS-5: bekleyen terminal ödemeleri ----

  /** Bekleyen ödemeyi yokla ("Kontrol et"; banka QR'da 60 sn zaman aşımı). */
  @Post('tickets/:id/payments/:paymentId/check')
  @HttpCode(200)
  async checkPayment(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string, @Id('paymentId') paymentId: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    await this.tickets.visible(ctx, [id]);
    return this.tickets.checkPayment(ctx, id, paymentId);
  }

  /** Bekleyen ödemeyi iptal et (ödeme başarısız olur). */
  @Post('tickets/:id/payments/:paymentId/cancel')
  @HttpCode(200)
  async cancelPayment(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string, @Id('paymentId') paymentId: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    await this.tickets.visible(ctx, [id]);
    return this.tickets.cancelPayment(ctx, id, paymentId);
  }

  /** Şubenin bekleyen ödemeleri. */
  @Get('payments/pending')
  async pendingPayments(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return this.tickets.pendingPayments(ctx);
  }

  // ---- POS-3: salon, kilit, tükendi, ayar, canlı akış ----

  /** Terminalin geçerli rolü ve ayarı (işletme → profil → terminal). */
  @Get('terminal/settings')
  async terminalSettings(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    const branch = { id: ctx.branchId, businessId: ctx.businessId };
    return {
      ...(await this.floor.settings(ctx)),
      // Giriş yapan personelin satış ekranındaki ek yetkileri (düğmeler buna göre görünür; sunucu yine denetler).
      can: {
        assistant: ctx.access.coversBranch('AI_USE', branch),
        takeover: ctx.access.coversBranch('POS_TABLE_TAKEOVER', branch),
        stockOut: ctx.access.coversBranch('POS_STOCK_OUT', branch),
        assignWaiter: ctx.access.coversBranch('POS_ASSIGN_WAITER', branch),
        // Rezervasyon listesi ve misafiri oturtma (oturtma adisyon açar).
        reservation: ctx.access.coversBranch('POS_RESERVATION', branch) && ctx.access.coversBranch('POS_SELL', branch),
        // D1-3: ⋮ menüde "Terminal ayarları" (panel) yalnız yöneticiye.
        manage: ctx.access.coversBranch('POS_MANAGE', branch),
      },
    };
  }

  @Get('floor')
  async floorView(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return this.floor.floor(ctx);
  }

  @Post('tables/:id/clean')
  @HttpCode(200)
  async clean(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.floor.cleanTable(ctx, id);
  }

  /** Düzenleme kirası al/yenile; `takeover` ile devral. */
  @Post('tickets/:id/lock')
  @HttpCode(200)
  async lock(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string, @Body() dto: LockDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    await this.tickets.visible(ctx, [id]);
    return this.tickets.lock(ctx, id, !!dto.takeover);
  }

  @Post('tickets/:id/unlock')
  @HttpCode(200)
  async unlock(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string) {
    const ctx = await this.auth.staff(authorization, session);
    return this.tickets.unlock(ctx, id);
  }

  @Get('stock-outs')
  async stockOuts(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return this.floor.stockOuts(ctx);
  }

  @Put('stock-outs')
  async stockOut(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: StockOutDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.floor.stockOut(ctx, dto);
  }

  /**
   * Canlı akış (Server-Sent Events, şube başına). Olaylar yalnız neyin
   * değiştiğini söyler (`ticket`, `floor`, `menu`, `settings`, `takeover`);
   * terminal ilgili özeti yeniden okur. 15 sn'de bir `ping` (sunucu saatiyle);
   * oturum 5 dk'da bir yeniden denetlenir, düşerse `session` olayıyla kapanır.
   * Başlık taşımak için istemci EventSource yerine fetch akışı kullanır.
   */
  @Get('stream')
  async stream(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Req() req: Request, @Res() res: Response) {
    const ctx = await this.auth.staff(authorization, session);
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    let closed = false;
    const send = (type: string, data: unknown, id?: number) => {
      if (closed) return;
      res.write(`${id !== undefined ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    res.write('retry: 3000\n\n');
    send('hello', { serverNow: new Date().toISOString(), terminalId: ctx.terminalId, branchId: ctx.branchId });
    const unsubscribe = this.events.subscribe(ctx.branchId, (e) => {
      if (e.type === 'approval' && e.terminalId !== ctx.terminalId) return;
      // Devralma bildirimi yalnız kirayı kaybeden terminale.
      if (e.type === 'takeover' && e.terminalId !== ctx.terminalId) return;
      send(e.type, e, e.seq);
    });
    const ping = setInterval(() => send('ping', { serverNow: new Date().toISOString() }), STREAM_PING_MS);
    const recheck = setInterval(() => {
      this.auth.staff(authorization, session).catch((err: unknown) => {
        // Yoğunlukta denetlenemedi: oturum düşmüş sayılmaz, sonraki turda yeniden denetlenir.
        if (err instanceof DatabaseBusy) return;
        const body = (err as { getResponse?: () => unknown }).getResponse?.() ?? {};
        send('session', body);
        end();
      });
    }, STREAM_RECHECK_MS);
    const end = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      clearInterval(recheck);
      unsubscribe();
      res.end();
    };
    req.on('close', end);
  }
}
