import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { PosCatalogService } from './catalog.service';
import { PosOptionsService } from './options.service';
import { PosPaymentMethodsService } from './payment-methods.service';
import {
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
  MenuQueryDto,
  OpenTicketDto,
  PairTerminalDto,
  PinLoginDto,
  ReorderDto,
  SetPinDto,
  StaffQueryDto,
  TerminalQueryDto,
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
  ) {}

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
  copyOptionGroup(@CurrentAccess() access: Access, @Id() id: string) {
    return this.options.copyGroup(access, id);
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
  copySetSlot(@CurrentAccess() access: Access, @Id() id: string) {
    return this.options.copySlot(access, id);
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
  pairingCode(@CurrentAccess() access: Access, @Id() id: string) {
    return this.terminals.pairingCode(access, id);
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
  setPin(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Body() dto: SetPinDto) {
    return this.staff.setPin(access, membershipId, dto.pin);
  }

  @Delete('staff/:membershipId/pin')
  @RequirePermission('POS_MANAGE')
  clearPin(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string) {
    return this.staff.clearPin(access, membershipId);
  }

  @Get('me/pin')
  @RequirePermission('POS_SELL')
  myPin(@CurrentAccess() access: Access) {
    return this.staff.myPin(access);
  }

  @Put('me/pin')
  @RequirePermission('POS_SELL')
  setMyPin(@CurrentAccess() access: Access, @Body() dto: SetPinDto) {
    return this.staff.setMyPin(access, dto.pin);
  }

  // ---- Katalog ----
  @Get('menu')
  @RequirePermission('POS_MANAGE')
  menu(@CurrentAccess() access: Access, @Query() q: MenuQueryDto) {
    return this.catalog.menu(access, q.businessId);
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
  ) {}

  @Post('terminal/pair')
  @HttpCode(200)
  @RateLimit(...LIMITS.kioskPair)
  pair(@Body() dto: PairTerminalDto) {
    return this.terminals.pair(dto.code);
  }

  /** Terminal bilgisi ve PIN ile girebilecek personel. */
  @Get('terminal')
  async terminal(@Headers('authorization') authorization: string | undefined) {
    const ctx = await this.auth.terminal(authorization);
    return {
      terminal: { id: ctx.terminalId, name: ctx.terminalName, branchName: ctx.branchName, businessName: ctx.businessName, timezone: ctx.timezone, currency: ctx.currency },
      staff: await this.staff.terminalStaff(ctx),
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
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await this.auth.staff(authorization, session);
    const pkg = await this.catalog.terminalPackage(ctx);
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
  async open(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: OpenTicketDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.tickets.open(ctx, dto);
  }

  @Get('tickets')
  async list(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Query() q: TicketListQueryDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.tickets.list(ctx, q);
  }

  @Get('tickets/:id')
  async get(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string) {
    const ctx = await this.auth.staff(authorization, session);
    return this.tickets.get(ctx, id);
  }

  @Post('tickets/:id/commands')
  @HttpCode(200)
  async command(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-pos-session') session: string | undefined,
    @Id() id: string,
    @Body() dto: TicketCommandDto,
  ) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.tickets.command(ctx, id, dto);
  }
}
