/**
 * POS-6 panel: yazıcılar, yazdırma işleri ve köprüler (POS_MANAGE, şube kapsamında).
 */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrintReviewDto, TerminalPrintDto, AdminRerouteDto, BridgeQueryDto, BridgeScaleDto, CreatePrinterDto, MoveRoutesDto, PrinterOrderDto, PrinterQueryDto, PrintJobQueryDto, UpdatePrinterDto } from './printers.dto';
import { PosBridgeScaleService } from './bridge-scale.service';
import { PosPrintersService } from './printers.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos')
export class PosPrintersController {
  constructor(
    private readonly printers: PosPrintersService,
    private readonly scales: PosBridgeScaleService,
  ) {}

  @Get('printer-terminals')
  @RequirePermission('POS_MANAGE')
  terminals(@CurrentAccess() access: Access, @Query() q: PrinterQueryDto) {
    return this.printers.terminals(access, q.branchId);
  }

  @Put('printer-terminals/:id')
  @RequirePermission('POS_MANAGE')
  terminal(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: TerminalPrintDto) {
    return this.printers.saveTerminal(access, id, dto);
  }

  @Get('printers')
  @RequirePermission('POS_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: PrinterQueryDto) {
    return this.printers.list(access, q);
  }

  @Post('printers')
  @RequirePermission('POS_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreatePrinterDto) {
    return this.printers.create(access, dto);
  }

  @Put('printers/order')
  @RequirePermission('POS_MANAGE')
  order(@CurrentAccess() access: Access, @Body() dto: PrinterOrderDto) {
    return this.printers.order(access, dto);
  }

  @Patch('printers/:id')
  @RequirePermission('POS_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdatePrinterDto) {
    return this.printers.update(access, id, dto);
  }

  /** Arşivle: yanıtta bağlı yönlendirmeler ("yenisine taşı" için). */
  @Post('printers/:id/archive')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.printers.archive(access, id);
  }

  @Post('printers/:id/restore')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.printers.restore(access, id);
  }

  @Post('printers/:id/move-routes')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  moveRoutes(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: MoveRoutesDto) {
    return this.printers.moveRoutes(access, id, dto.toPrinterId);
  }

  @Post('printers/:id/default')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  setDefault(@CurrentAccess() access: Access, @Id() id: string) {
    return this.printers.setDefault(access, id);
  }

  /** Deneme çıktısı. */
  @Post('printers/:id/test')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  test(@CurrentAccess() access: Access, @Id() id: string) {
    return this.printers.test(access, id);
  }

  /** Yazdırma kuyruğu ekranı. */
  @Get('print-jobs')
  @RequirePermission('POS_MANAGE')
  jobs(@CurrentAccess() access: Access, @Query() q: PrintJobQueryDto) {
    return this.printers.jobs(access, q);
  }

  @Get('print-jobs/:id')
  @RequirePermission('POS_MANAGE')
  job(@CurrentAccess() access: Access, @Id() id: string) {
    return this.printers.job(access, id);
  }

  @Post('print-jobs/:id/retry')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  retry(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PrintReviewDto) {
    return this.printers.manual(access, id, { type: 'RETRY' }, dto?.expectedRevision);
  }

  @Post('print-jobs/:id/reroute')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  reroute(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: AdminRerouteDto) {
    return this.printers.manual(access, id, {
      type: 'REROUTE',
      printerId: dto.printerId,
    }, dto.expectedRevision);
  }

  @Post('print-jobs/:id/cancel')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  cancel(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PrintReviewDto) {
    return this.printers.manual(access, id, { type: 'CANCEL' }, dto?.expectedRevision);
  }

  /** Köprüler: yetenekler, sürüm, son görülme, çevrimiçi. */
  @Get('bridges')
  @RequirePermission('POS_MANAGE')
  bridges(@CurrentAccess() access: Access, @Query() q: BridgeQueryDto) {
    return this.printers.bridges(access, q.branchId);
  }

  /** Köprüye bağlı terazi: `:id` köprü terminalidir. */
  @Put('bridges/:id/scale')
  @RequirePermission('POS_MANAGE')
  saveScale(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: BridgeScaleDto) {
    return this.scales.save(access, id, dto);
  }

  @Post('bridges/:id/scale/read')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  readScale(@CurrentAccess() access: Access, @Id() id: string) {
    return this.scales.read(access, id);
  }

  @Post('bridges/:id/scale/scan')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  scanScale(@CurrentAccess() access: Access, @Id() id: string) {
    return this.scales.scan(access, id);
  }
}
