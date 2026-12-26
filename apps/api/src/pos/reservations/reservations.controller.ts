/** Rezervasyon defteri: satış terminali ve panel (docs/sozlesme/rezervasyon.md). */
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../../access/access';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { PosAuthService } from '../pos-auth.service';
import { BlockedGuestsQueryDto, BlockGuestDto, PanelReservationListDto, PanelSaveReservationDto, ReservationListDto, ReservationStatusDto, SaveReservationDto, SeatReservationDto, UpdateReservationDto } from './reservations.dto';
import { ReservationsService } from './reservations.service';

type H = string | undefined;
const Id = () => Param('id', new ParseUUIDPipe());

@Controller('pos/reservations')
@Public()
export class ReservationsTerminalController {
  constructor(private readonly auth: PosAuthService, private readonly service: ReservationsService) {}

  @Get()
  async list(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Query() q: ReservationListDto) {
    return this.service.list(await this.auth.staff(a, s), q);
  }

  @Post()
  async create(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Body() dto: SaveReservationDto) {
    return this.service.create(await this.auth.staff(a, s, { write: true }), dto);
  }

  @Put(':id')
  async update(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: UpdateReservationDto) {
    return this.service.update(await this.auth.staff(a, s, { write: true }), id, dto);
  }

  @Post(':id/status') @HttpCode(200)
  async status(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: ReservationStatusDto) {
    return this.service.status(await this.auth.staff(a, s, { write: true }), id, dto);
  }

  @Post(':id/seat') @HttpCode(200)
  async seat(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: SeatReservationDto) {
    return this.service.seat(await this.auth.staff(a, s, { write: true }), id, dto);
  }
}

@Controller('pos-admin')
export class ReservationsPanelController {
  constructor(private readonly service: ReservationsService) {}

  @Get('reservations') @RequirePermission('POS_MANAGE')
  async list(@CurrentAccess() a: Access, @Query() q: PanelReservationListDto) {
    return this.service.list(await this.service.panel(a, { branchId: q.branchId }), q);
  }

  @Post('reservations') @RequirePermission('POS_MANAGE')
  async create(@CurrentAccess() a: Access, @Body() dto: PanelSaveReservationDto) {
    return this.service.create(await this.service.panel(a, { branchId: dto.branchId }), dto);
  }

  @Put('reservations/:id') @RequirePermission('POS_MANAGE')
  async update(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: UpdateReservationDto) {
    return this.service.update(await this.service.panel(a, { reservationId: id }), id, dto);
  }

  @Post('reservations/:id/status') @HttpCode(200) @RequirePermission('POS_MANAGE')
  async status(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: ReservationStatusDto) {
    return this.service.status(await this.service.panel(a, { reservationId: id }), id, dto);
  }

  @Get('blocked-guests') @RequirePermission('POS_MANAGE')
  blocked(@CurrentAccess() a: Access, @Query() q: BlockedGuestsQueryDto) { return this.service.blocked(a, q.businessId); }

  @Post('blocked-guests') @RequirePermission('POS_MANAGE')
  block(@CurrentAccess() a: Access, @Body() dto: BlockGuestDto) { return this.service.block(a, dto); }

  @Delete('blocked-guests/:id') @RequirePermission('POS_MANAGE')
  unblock(@CurrentAccess() a: Access, @Id() id: string) { return this.service.unblock(a, id); }
}
