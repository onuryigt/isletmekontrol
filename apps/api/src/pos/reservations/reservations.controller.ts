/** Rezervasyon uçları: panel (`/pos/reservations/:branchId`) ve kasa (`/pos/terminal/reservations`). Oturtma adisyon açtığı için yalnız kasadadır. */
import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, type PipeTransform, Post, Put, Query } from '@nestjs/common';
import type { Access } from '../../access/access';
import { RateLimit } from '../../common/rate-limit';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { PosAuthService } from '../pos-auth.service';
import { CloseReservationDto, ConfirmReservationDto, CreateReservationDto, DayQueryDto, GuestCardDto, GuestLookupDto, ChangeRequestDto, OnlineRequestDto, QueueRequestDto, OnlineSlotsDto, PreorderDto, PreorderQuoteDto, ReservationPageDto, ReviewDto, SeatReservationDto, SuggestDto, UpdateReservationDto } from './reservations.dto';
import { OnlineReservationsService } from './online.service';
import { ReservationsService } from './reservations.service';

/** Büyük harfli kimlik de aynı kayıttır; şifre anahtarı ve olay adresi metinle kurulduğu için küçük harfe çevrilir. */
class LowerId implements PipeTransform<string, string> {
  transform(id: string) { return id.toLowerCase(); }
}
const Id = (name = 'id') => Param(name, new ParseUUIDPipe(), new LowerId());
type Head = Record<string, string | undefined>;

@Controller('pos/reservations/:branchId')
@RequirePermission('POS_RESERVATION')
export class ReservationsPanelController {
  constructor(private readonly r: ReservationsService, private readonly online: OnlineReservationsService) {}
  // İnternet sayfasının ayarı: `:id` yollarından önce durur.
  @Get('page')
  page(@CurrentAccess() a: Access, @Id('branchId') b: string) { return this.online.settings(a, b); }
  @Put('page') @RequirePermission('POS_MANAGE')
  savePage(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: ReservationPageDto) { return this.online.save(a, b, dto); }
  /** Son 90 günün sonucu: gelmeme sayılarını taşıdığı için geçmiş izni de ister. */
  @Get('results')
  results(@CurrentAccess() a: Access, @Id('branchId') b: string) { return this.r.panel(a, b, (tx, s) => this.r.results(tx, s, a)); }
  @Get()
  list(@CurrentAccess() a: Access, @Id('branchId') b: string, @Query() q: DayQueryDto) { return this.r.panel(a, b, (tx, s) => this.r.list(tx, s, q.day)); }
  @Post('suggest') @HttpCode(200)
  suggest(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: SuggestDto) { return this.r.panel(a, b, (tx, s) => this.r.suggest(tx, s, dto)); }
  @Post('guests/lookup') @HttpCode(200)
  lookup(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: GuestLookupDto) { return this.r.panel(a, b, (tx, s) => this.r.lookup(tx, s, dto.phone)); }
  @Get('guests/:id')
  guest(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) { return this.r.panel(a, b, (tx, s) => this.r.guest(tx, s, id)); }
  @Put('guests/:id')
  saveGuest(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: GuestCardDto) { return this.r.panel(a, b, (tx, s) => this.r.saveGuest(tx, s, id, dto)); }
  /** KVKK silme isteği: satış ekranını yöneten yapar. */
  @Delete('guests/:id') @RequirePermission('POS_MANAGE')
  erase(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) { return this.r.panel(a, b, (tx, s) => this.r.erase(tx, s, id), { permission: 'POS_MANAGE' }); }
  @Post()
  create(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: CreateReservationDto) { return this.r.panel(a, b, (tx, s) => this.r.create(tx, s, dto), { write: true }); }
  @Get(':id')
  get(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) { return this.r.panel(a, b, (tx, s) => this.r.get(tx, s, id)); }
  @Put(':id')
  update(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: UpdateReservationDto) { return this.r.panel(a, b, (tx, s) => this.r.update(tx, s, id, dto), { write: true }); }
  @Post(':id/confirm') @HttpCode(200)
  confirm(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: ConfirmReservationDto) { return this.r.panel(a, b, (tx, s) => this.r.confirm(tx, s, id, dto), { write: true }); }
  @Post(':id/cancel') @HttpCode(200)
  cancel(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: CloseReservationDto) { return this.r.panel(a, b, (tx, s) => this.r.close(tx, s, id, dto, 'CANCELLED'), { write: true }); }
  @Post(':id/reject') @HttpCode(200)
  reject(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: CloseReservationDto) { return this.r.panel(a, b, (tx, s) => this.r.close(tx, s, id, dto, 'REJECTED'), { write: true }); }
  @Post(':id/no-show') @HttpCode(200)
  noShow(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: CloseReservationDto) { return this.r.panel(a, b, (tx, s) => this.r.close(tx, s, id, dto, 'NO_SHOW'), { write: true }); }
}

@Public()
@Controller('pos/terminal/reservations')
export class ReservationsTerminalController {
  constructor(private readonly r: ReservationsService, private readonly auth: PosAuthService) {}
  private staff(h: Head, write = true) { return this.auth.staff(h.authorization, h['x-pos-session'], { write }); }
  @Get()
  async list(@Headers() h: Head, @Query() q: DayQueryDto) { return this.r.terminal(await this.staff(h, false), (tx, s) => this.r.list(tx, s, q.day)); }
  @Post('suggest') @HttpCode(200)
  async suggest(@Headers() h: Head, @Body() dto: SuggestDto) { return this.r.terminal(await this.staff(h, false), (tx, s) => this.r.suggest(tx, s, dto)); }
  @Post('guests/lookup') @HttpCode(200)
  async lookup(@Headers() h: Head, @Body() dto: GuestLookupDto) { return this.r.terminal(await this.staff(h, false), (tx, s) => this.r.lookup(tx, s, dto.phone)); }
  @Get('guests/:id')
  async guest(@Headers() h: Head, @Id() id: string) { return this.r.terminal(await this.staff(h, false), (tx, s) => this.r.guest(tx, s, id)); }
  @Put('guests/:id')
  async saveGuest(@Headers() h: Head, @Id() id: string, @Body() dto: GuestCardDto) { return this.r.terminal(await this.staff(h), (tx, s) => this.r.saveGuest(tx, s, id, dto)); }
  @Post()
  async create(@Headers() h: Head, @Body() dto: CreateReservationDto) { return this.r.terminal(await this.staff(h), (tx, s) => this.r.create(tx, s, dto), true); }
  @Get(':id')
  async get(@Headers() h: Head, @Id() id: string) { return this.r.terminal(await this.staff(h, false), (tx, s) => this.r.get(tx, s, id)); }
  @Put(':id')
  async update(@Headers() h: Head, @Id() id: string, @Body() dto: UpdateReservationDto) { return this.r.terminal(await this.staff(h), (tx, s) => this.r.update(tx, s, id, dto), true); }
  @Post(':id/confirm') @HttpCode(200)
  async confirm(@Headers() h: Head, @Id() id: string, @Body() dto: ConfirmReservationDto) { return this.r.terminal(await this.staff(h), (tx, s) => this.r.confirm(tx, s, id, dto), true); }
  @Post(':id/cancel') @HttpCode(200)
  async cancel(@Headers() h: Head, @Id() id: string, @Body() dto: CloseReservationDto) { return this.r.terminal(await this.staff(h), (tx, s) => this.r.close(tx, s, id, dto, 'CANCELLED'), true); }
  @Post(':id/reject') @HttpCode(200)
  async reject(@Headers() h: Head, @Id() id: string, @Body() dto: CloseReservationDto) { return this.r.terminal(await this.staff(h), (tx, s) => this.r.close(tx, s, id, dto, 'REJECTED'), true); }
  @Post(':id/no-show') @HttpCode(200)
  async noShow(@Headers() h: Head, @Id() id: string, @Body() dto: CloseReservationDto) { return this.r.terminal(await this.staff(h), (tx, s) => this.r.close(tx, s, id, dto, 'NO_SHOW'), true); }
  @Post(':id/seat') @HttpCode(200)
  async seat(@Headers() h: Head, @Id() id: string, @Body() dto: SeatReservationDto) { return this.r.seat(await this.staff(h), id, dto); }
}

/** Misafirin oturumsuz sayfası: adres imzalıdır, yanıt personelin ya da başka misafirin bilgisini taşımaz. */
@Public()
@Controller('public/rezervasyon')
@RateLimit({ name: 'rezervasyon-sayfasi', limit: 120, windowSec: 60, by: ['ip'] })
export class OnlineReservationsController {
  constructor(private readonly online: OnlineReservationsService) {}
  // Sıradakilerin hepsi mekânın aynı ağından sorabilir; kalabalık kapıda da sayfalar yenilenir.
  @Get('istek/:ref')
  @RateLimit({ name: 'rezervasyon-durum', limit: 900, windowSec: 60, by: ['ip'] })
  mine(@Param('ref') ref: string) { return this.online.mine(ref); }
  @Get('istek/:ref/takvim.ics')
  @Header('Content-Type', 'text/calendar; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="rezervasyon.ics"') @Header('Cache-Control', 'no-store')
  calendar(@Param('ref') ref: string) { return this.online.calendarFile(ref); }
  @Post('istek/:ref/cancel') @HttpCode(200)
  @RateLimit({ name: 'rezervasyon-iptal', limit: 60, windowSec: 60, by: ['ip'] })
  cancel(@Param('ref') ref: string) { return this.online.cancel(ref); }
  @Get('istek/:ref/slots')
  freeFor(@Param('ref') ref: string, @Query() q: OnlineSlotsDto) { return this.online.slotsFor(ref, q); }
  @Post('istek/:ref/change') @HttpCode(200)
  @RateLimit({ name: 'rezervasyon-degisiklik', limit: 20, windowSec: 600, by: ['ip'] })
  change(@Param('ref') ref: string, @Body() dto: ChangeRequestDto) { return this.online.change(ref, dto); }
  @Post('istek/:ref/review') @HttpCode(200)
  @RateLimit({ name: 'rezervasyon-yorum', limit: 20, windowSec: 600, by: ['ip'] })
  review(@Param('ref') ref: string, @Body() dto: ReviewDto) { return this.online.review(ref, dto); }
  @Get('istek/:ref/menu')
  preorderMenu(@Param('ref') ref: string) { return this.online.preorderMenu(ref); }
  @Post('istek/:ref/on-siparis/hesap') @HttpCode(200)
  preorderQuote(@Param('ref') ref: string, @Body() dto: PreorderQuoteDto) { return this.online.preorderQuote(ref, dto.lines); }
  @Post('istek/:ref/on-siparis') @HttpCode(200)
  @RateLimit({ name: 'rezervasyon-on-siparis', limit: 60, windowSec: 600, by: ['ip'] })
  preorder(@Param('ref') ref: string, @Body() dto: PreorderDto) { return this.online.preorderSave(ref, dto.lines); }
  @Get('sira/:token')
  queue(@Param('token') token: string) { return this.online.queuePage(token); }
  @Post('sira/:token')
  @RateLimit({ name: 'rezervasyon-sira', limit: 60, windowSec: 600, by: ['ip'] }, { name: 'rezervasyon-sira-tel', limit: 6, windowSec: 3600, by: ['phone'] })
  join(@Param('token') token: string, @Body() dto: QueueRequestDto) { return this.online.join(token, dto); }
  @Get(':token')
  page(@Param('token') token: string) { return this.online.page(token); }
  @Get(':token/slots')
  slots(@Param('token') token: string, @Query() q: OnlineSlotsDto) { return this.online.slots(token, q); }
  @Post(':token')
  @RateLimit({ name: 'rezervasyon-istek', limit: 20, windowSec: 600, by: ['ip'] }, { name: 'rezervasyon-istek-tel', limit: 6, windowSec: 3600, by: ['phone'] })
  ask(@Param('token') token: string, @Body() dto: OnlineRequestDto) { return this.online.ask(token, dto); }
}
