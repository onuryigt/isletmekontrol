import { BadRequestException, Body, Controller, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../common/decorators';
import { tmsg } from '../i18n/msg';
import { ApiData, ApiKeyContext, ApiKeyGuard, ApiReasonInterceptor } from './api-key.guard';
import { OrderWriteService } from './order-write.service';

type ApiRequest = Request & { apiKey: ApiKeyContext };
const TicketId = new ParseUUIDPipe({ exceptionFactory: () => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: tmsg('{alan} geçerli bir kimlik olmalı.', { alan: 'id' }) }) });

/** Dış programdan müşteri, paket siparişi ve adisyon (docs/sozlesme/dis-siparis.md). */
@Controller('v1')
@Public()
@UseGuards(ApiKeyGuard)
@UseInterceptors(ApiReasonInterceptor)
export class OrderWriteController {
  constructor(private readonly orders: OrderWriteService) {}

  @Post('customers')
  @ApiData('CUSTOMERS_WRITE')
  @HttpCode(200)
  customer(@Req() req: ApiRequest, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.customer(req.apiKey, body, requestId);
  }

  /** Numara gövdede gelir: adres ve istek kaydına düşmez. */
  @Post('customers/find')
  @ApiData('CUSTOMERS_WRITE')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  findCustomer(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.orders.findCustomer(req.apiKey, body);
  }

  @Post('orders')
  @ApiData('ORDERS_WRITE')
  @HttpCode(200)
  order(@Req() req: ApiRequest, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.order(req.apiKey, body, requestId);
  }

  @Get('tickets/options')
  @ApiData('TICKETS_WRITE')
  @Header('Cache-Control', 'no-store')
  options(@Req() req: ApiRequest, @Query() q: object) {
    return this.orders.options(req.apiKey, q);
  }

  @Get('tickets')
  @ApiData('TICKETS_WRITE')
  @Header('Cache-Control', 'no-store')
  openTickets(@Req() req: ApiRequest, @Query() q: object) {
    return this.orders.openTickets(req.apiKey, q);
  }

  @Get('tickets/:id')
  @ApiData('TICKETS_WRITE')
  @Header('Cache-Control', 'no-store')
  ticket(@Req() req: ApiRequest, @Param('id', TicketId) id: string) {
    return this.orders.ticket(req.apiKey, id);
  }

  @Post('tickets')
  @ApiData('TICKETS_WRITE')
  @HttpCode(200)
  open(@Req() req: ApiRequest, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.open(req.apiKey, body, requestId);
  }

  @Post('tickets/:id/items')
  @ApiData('TICKETS_WRITE')
  @HttpCode(200)
  addItems(@Req() req: ApiRequest, @Param('id', TicketId) id: string, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.addItems(req.apiKey, id, body, requestId);
  }

  @Post('tickets/:id/note')
  @ApiData('TICKETS_WRITE')
  @HttpCode(200)
  note(@Req() req: ApiRequest, @Param('id', TicketId) id: string, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.note(req.apiKey, id, body, requestId);
  }

  /** Adisyonu dış program çalışırken kasaya kapatır; süre kendiliğinden biter. */
  @Post('tickets/:id/lock')
  @ApiData('TICKETS_WRITE')
  @HttpCode(200)
  lock(@Req() req: ApiRequest, @Param('id', TicketId) id: string, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.hold(req.apiKey, id, body, requestId);
  }

  @Post('tickets/:id/unlock')
  @ApiData('TICKETS_WRITE')
  @HttpCode(200)
  unlock(@Req() req: ApiRequest, @Param('id', TicketId) id: string, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.release(req.apiKey, id, body, requestId);
  }

  /** Ödemesi alınmamış adisyonu iptal eder; ayrı izindir. */
  @Post('tickets/:id/cancel')
  @ApiData('TICKETS_CANCEL')
  @HttpCode(200)
  cancel(@Req() req: ApiRequest, @Param('id', TicketId) id: string, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.cancel(req.apiKey, id, body, requestId);
  }

  /** Kalanı alır ve adisyonu kapatır; ayrı izindir. */
  @Post('tickets/:id/close')
  @ApiData('TICKETS_PAY')
  @HttpCode(200)
  close(@Req() req: ApiRequest, @Param('id', TicketId) id: string, @Body() body: unknown, @Headers('idempotency-key') requestId?: string) {
    return this.orders.close(req.apiKey, id, body, requestId);
  }
}
