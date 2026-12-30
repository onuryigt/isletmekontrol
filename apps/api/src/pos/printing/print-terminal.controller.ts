/**
 * POS-6 satış ekranı uçları (cihaz anahtarı + personel oturumu): yazdırma
 * durumu ve istekleri, para çekmecesi, tartı, cihaz komutları.
 * Panel ucu (POS_MANAGE): çekmece kaydı.
 */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { Access } from '../../access/access';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { PosAuthService } from '../pos-auth.service';
import { PosDeviceService } from './device.service';
import { DeviceCommandDto, DrawerLogQueryDto, DrawerOpenDto, DrawerPaymentDto } from './drawer.dto';
import { PosDrawerService } from './drawer.service';
import { LabelRequestDto, PrintRequestDto } from './print-terminal.dto';
import { PrintReviewDto, AdminRerouteDto } from './printers.dto';
import { PosLabelsService } from './labels.service';
import { PosPrintTerminalService } from './print-terminal.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos')
@Public()
export class PosPrintTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly print: PosPrintTerminalService,
    private readonly drawer: PosDrawerService,
    private readonly device: PosDeviceService,
    private readonly labels: PosLabelsService,
  ) {}

  /** Şubenin yazdırma özeti: bekleyen/hatalı sayıları, köprüler, yazıcı sağlığı, 3 parçalı gösterge. */
  @Get('print/status')
  async status(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return this.print.status(ctx);
  }

  /** Bağlantı yokken kasanın kendi basabilmesi için yazıcılar, yönlendirme, şablon ve ayarlar. */
  @Get('print/kit')
  async kit(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return this.print.kit(ctx);
  }

  /** İdempotent yazdırma isteği (`clientRequestId`): hesap fişi, ödeme fişi, deneme, mesaj, mutfak fişini yeniden bas. */
  @Post('print/requests')
  @HttpCode(200)
  async request(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: PrintRequestDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.print.request(ctx, dto);
  }

  /** Ürün etiketi, cihazın etiket yazıcısından (`status.labelPrinterId` boşsa 400). Aynı kimlik bir kez basar. */
  @Post('print/labels')
  @HttpCode(200)
  async label(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: LabelRequestDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.labels.printFromTerminal(ctx, dto);
  }

  @Get('print/requests/:clientRequestId')
  async getRequest(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id('clientRequestId') clientRequestId: string) {
    const ctx = await this.auth.staff(authorization, session);
    return this.print.getRequest(ctx, clientRequestId);
  }

  @Post('print/jobs/:id/retry')
  @HttpCode(200)
  async retry(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string, @Body() dto: PrintReviewDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.print.retry(ctx, id, dto?.expectedRevision);
  }

  @Post('print/jobs/:id/reroute')
  @HttpCode(200)
  async reroute(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string, @Body() dto: AdminRerouteDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.print.reroute(ctx, id, dto.printerId, dto.expectedRevision);
  }

  /** Çekmeceyi elle aç (POS_CASH_DRAWER; satışsız açılış kayıtlı). */
  @Post('drawer/open')
  @HttpCode(200)
  async openDrawer(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: DrawerOpenDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.drawer.openManual(ctx, dto);
  }

  /** Ödeme başarılı olunca: yöntemin `openDrawer` bayrağı açıksa çekmeceyi aç (neden SALE). */
  @Post('drawer/payment')
  @HttpCode(200)
  async drawerPayment(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: DrawerPaymentDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.drawer.openForPayment(ctx, dto.ticketId, dto.paymentMethodId, {
      clientRequestId: dto.clientRequestId,
      paymentId: dto.paymentId,
    });
  }

  /** Tartıdan ağırlık oku: `{ weightKg, stable, canAdd, warning }`. */
  @Post('scale/read')
  @HttpCode(200)
  async readScale(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return this.device.readScale(ctx);
  }

  /** Zil, sesli uyarı, müşteri ekranı komutu. */
  @Post('device/commands')
  @HttpCode(200)
  async command(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: DeviceCommandDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.device.command(ctx, dto);
  }
}

@Controller('pos')
export class PosDrawerAdminController {
  constructor(private readonly drawer: PosDrawerService) {}

  /** Çekmece açılış kaydı ve özeti (satışsız açılış sayısı X/Z için). */
  @Get('drawer/log')
  @RequirePermission('POS_MANAGE')
  log(@CurrentAccess() access: Access, @Query() q: DrawerLogQueryDto) {
    return this.drawer.log(access, q);
  }
}
