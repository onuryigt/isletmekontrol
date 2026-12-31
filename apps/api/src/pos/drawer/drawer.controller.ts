import { Body, CallHandler, Controller, Delete, ExecutionContext, Get, Headers, HttpCode, Injectable, NestInterceptor, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { catchError } from 'rxjs';
import { Access } from '../../access/access';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { FinanceDocumentUploadInterceptor } from '../../finance/finance-document-upload.interceptor';
import { PosAuthService } from '../pos-auth.service';
import type { PosHeaders } from '../remote-approval.controller';
import { DayEnd, DrawerRules, ExpenseInput, FinishDay, Movement, Opening, ReopenDay, ReportFilter, ReportPrint, Resolution, SpotCount, SpotCountDecision, TillInput, TillUpdate } from './drawer.dto';
import { DrawerService } from './drawer.service';
import { refuse, tillRefusal } from './rules';
import { TillAdminService } from './till-admin.service';

const Id = () => Param('id', new ParseUUIDPipe());

// Ödeme, paket ve cari aynı veritabanı kuralından geçer.
@Injectable()
export class DrawerErrors implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(catchError(error => {
      const refusal = tillRefusal(error);
      if (refusal) refuse(refusal);
      throw error;
    }));
  }
}

@Public()
@Controller('pos')
export class DrawerController {
  constructor(private auth: PosAuthService, private service: DrawerService) {}
  private staff(h: PosHeaders) { return this.auth.staff(h.authorization, h['x-pos-session'], { write: true }); }

  @Get('drawers/status')
  async status(@Headers() h: PosHeaders) { return this.service.status(await this.staff(h)); }

  @Get('drawers/requests/:id')
  async request(@Headers() h: PosHeaders, @Id() id: string) { return this.service.requestResult(await this.staff(h), id); }

  @Get(['drawers','day-end'])
  async state(@Headers() h: PosHeaders, @Query('drawerId', new ParseUUIDPipe({ optional: true })) id?: string) { return this.service.state(await this.staff(h), id); }

  @Post('drawers/:id/open') @HttpCode(200)
  async open(@Headers() h: PosHeaders, @Id() id: string, @Body() b: Opening) { return this.service.open(await this.staff(h), id, b); }

  @Post('drawers/:id/movements') @HttpCode(200)
  async move(@Headers() h: PosHeaders, @Id() id: string, @Body() b: Movement) { return this.service.move(await this.staff(h), id, b); }

  @Post('drawers/:id/spot-counts') @HttpCode(200)
  async spotCount(@Headers() h: PosHeaders, @Id() id: string, @Body() b: SpotCount) { return this.service.spotCount(await this.staff(h), id, b); }

  @Post('drawers/spot-counts/:id/decision') @HttpCode(200)
  async decideCount(@Headers() h: PosHeaders, @Id() id: string, @Body() b: SpotCountDecision) { return this.service.decideCount(await this.staff(h), id, b); }

  @Post('drawers/:id/expenses') @HttpCode(200)
  async expense(@Headers() h: PosHeaders, @Id() id: string, @Body() b: ExpenseInput) { return this.service.expense(await this.staff(h), id, b); }

  @Post('drawer-expenses/:id/photo')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  async photo(@Headers() h: PosHeaders, @Id() id: string, @UploadedFile() file?: { buffer: Buffer }) {
    return this.service.photo(await this.staff(h), id, file);
  }

  @Get('reports/x')
  async x(@Headers() h: PosHeaders, @Query() q: ReportFilter) { return this.service.x(await this.staff(h), q); }

  @Post('reports/x/print') @HttpCode(200)
  async printX(@Headers() h: PosHeaders, @Body() b: ReportPrint) { return this.service.printX(await this.staff(h), b); }

  @Post('drawers/:id/close') @HttpCode(200)
  async close(@Headers() h: PosHeaders, @Id() id: string, @Body() b: DayEnd) { return this.service.close(await this.staff(h), b, id); }

  @Post('day-end') @HttpCode(200)
  async end(@Headers() h: PosHeaders, @Body() b: DayEnd) { return this.service.close(await this.staff(h), b); }

  @Post('day-end/finish') @HttpCode(200)
  async finish(@Headers() h: PosHeaders, @Body() b: FinishDay) { return this.service.finish(await this.staff(h), b); }

  @Post('day-end/reopen') @HttpCode(200)
  async reopen(@Headers() h: PosHeaders, @Body() b: ReopenDay) { return this.service.reopen(await this.staff(h), b); }
}

@Controller('pos-admin/drawers')
export class DrawerPanelController {
  constructor(private service: DrawerService, private tills: TillAdminService) {}

  @Get() @RequirePermission('POS_REPORTS_VIEW')
  dashboard(@CurrentAccess() a: Access, @Query('branchId', new ParseUUIDPipe({ optional: true })) id?: string) { return this.service.dashboard(a, id); }

  @Get(':id') @RequirePermission('POS_REPORTS_VIEW')
  panel(@CurrentAccess() a: Access, @Id() id: string, @Query() q: ReportFilter) { return this.service.panel(a, id, q); }

  @Get(':id/sessions/:sessionId/why') @RequirePermission('POS_REPORTS_VIEW')
  why(@CurrentAccess() a: Access, @Id() id: string, @Param('sessionId', new ParseUUIDPipe()) sessionId: string) { return this.service.why(a, id, sessionId); }

  @Post(':id/sessions/:sessionId/z') @HttpCode(200) @RequirePermission('POS_MANAGE')
  retryZ(@CurrentAccess() a: Access, @Id() id: string, @Param('sessionId', new ParseUUIDPipe()) sessionId: string) {
    return this.service.retryZ(a, id, sessionId);
  }

  @Post(':id/spot-counts/:countId/decision') @HttpCode(200) @RequirePermission('POS_APPROVE')
  decideCount(@CurrentAccess() a: Access, @Id() id: string, @Param('countId', new ParseUUIDPipe()) countId: string, @Body() b: SpotCountDecision) {
    return this.service.decideCountInPanel(a, id, countId, b);
  }

  @Get(':id/tills') @RequirePermission('POS_REPORTS_VIEW')
  listTills(@CurrentAccess() a: Access, @Id() id: string) { return this.tills.list(a, id); }

  @Post(':id/tills') @RequirePermission('POS_MANAGE')
  createTill(@CurrentAccess() a: Access, @Id() id: string, @Body() b: TillInput) { return this.tills.create(a, id, b); }

  @Patch(':id/tills/:tillId') @RequirePermission('POS_MANAGE')
  updateTill(@CurrentAccess() a: Access, @Id() id: string, @Param('tillId', new ParseUUIDPipe()) tillId: string, @Body() b: TillUpdate) { return this.tills.update(a, id, tillId, b); }

  @Delete(':id/tills/:tillId') @RequirePermission('POS_MANAGE')
  archiveTill(@CurrentAccess() a: Access, @Id() id: string, @Param('tillId', new ParseUUIDPipe()) tillId: string) { return this.tills.archive(a, id, tillId); }

  @Put(':id/rules') @RequirePermission('POS_MANAGE')
  rules(@CurrentAccess() a: Access, @Id() id: string, @Body() b: DrawerRules) { return this.service.rules(a, id, b); }

  @Post(':id/resolve') @RequirePermission('POS_MANAGE')
  resolve(@CurrentAccess() a: Access, @Id() id: string, @Body() b: Resolution) { return this.service.resolve(a, id, b); }
}
