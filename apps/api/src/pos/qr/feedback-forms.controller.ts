import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { adminScope, BranchScope } from '../delivery/settings';
import { archiveForm, formDetail, formReport, listForms, saveForm, setFormActive } from './feedback-forms';
import { FeedbackFormDto, FeedbackSeenDto, FormActiveDto } from './feedback-forms.dto';
import { markSeen, seenFilter, signalFeedback } from './feedback-seen';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** qr2: QR geri bildirim formları. POS modülü ve şubeyi kapsayan POS_MANAGE izni gerekir. */
@Controller('pos/delivery/:branchId/feedback-forms')
@RequirePermission('POS_MANAGE')
export class QrFeedbackFormsController {
  constructor(private db: PrismaService) { }
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => fn(tx, await adminScope(tx, access, id)));
  }
  @Get()
  list(@CurrentAccess() a: Access, @Id('branchId') b: string) { return this.run(a, b, listForms); }
  @Post()
  create(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: FeedbackFormDto) {
    return this.run(a, b, (tx, s) => saveForm(tx, s, a, dto));
  }
  @Get(':id')
  detail(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) { return this.run(a, b, (tx, s) => formDetail(tx, s, id)); }
  @Get(':id/report')
  report(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Query('from') from?: string, @Query('to') to?: string, @Query('seen') seen?: string) {
    return this.run(a, b, (tx, s) => formReport(tx, s, id, from || undefined, to || undefined, seenFilter(seen)));
  }
  @Post(':id')
  @HttpCode(200)
  update(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: FeedbackFormDto) {
    return this.run(a, b, (tx, s) => saveForm(tx, s, a, dto, id));
  }
  @Post(':id/active')
  @HttpCode(200)
  active(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: FormActiveDto) {
    return this.run(a, b, (tx, s) => setFormActive(tx, s, a, id, dto.active));
  }
  @Post(':id/archive')
  @HttpCode(200)
  archive(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) {
    return this.run(a, b, (tx, s) => archiveForm(tx, s, a, id));
  }
}

/** Görüşü görüldü yapar; hem sabit hem özel formun görüşleri için. */
@Controller('pos/delivery/:branchId/feedback')
@RequirePermission('POS_MANAGE')
export class QrFeedbackController {
  constructor(private db: PrismaService, private notifications: NotificationsService) { }
  @Post('seen')
  @HttpCode(200)
  seen(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: FeedbackSeenDto) {
    return this.db.run(a, async tx => {
      const s = await adminScope(tx, a, b);
      const result = await markSeen(tx, s, a, dto);
      if (result.updated) await signalFeedback(tx, this.notifications, s);
      return result;
    });
  }
}
