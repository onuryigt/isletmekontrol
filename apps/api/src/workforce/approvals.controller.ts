/** 41. aşama uçları: gün içi talepler ve birleşik onay kutusu. */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ApprovalsService } from './approvals.service';
import { OperationalRequestsService } from './operational-requests.service';
import {
  ApprovalQueryDto,
  BulkApprovalDto,
  CreateOperationalRequestDto,
  DecideApprovalDto,
  DecideOperationalRequestDto,
  OperationalRequestQueryDto,
} from './phase41.dto';

const Id = () => Param('id', ParseUUIDPipe);

@Controller('operational-requests')
export class OperationalRequestsController {
  constructor(private readonly service: OperationalRequestsService) {}

  @RequirePermission('ATTENDANCE_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: OperationalRequestQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Get('mine')
  mine(@CurrentAccess() access: Access) {
    return this.service.mine(access);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateOperationalRequestDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post(':id/decide')
  @HttpCode(200)
  decide(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecideOperationalRequestDto) {
    return this.service.decide(access, id, dto);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.cancel(access, id);
  }
}

/**
 * Birleşik onay kutusu. Uçlarda tek bir izin aranmaz: her sekme kendi iznini
 * (izin onayı, vardiya yönetimi, mesai yönetimi) serviste denetler; hiçbirine
 * sahip olmayan kişi boş sayaç görür ve karar veremez.
 */
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly service: ApprovalsService) {}

  @Get('summary')
  summary(@CurrentAccess() access: Access) {
    return this.service.summary(access);
  }

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ApprovalQueryDto) {
    return this.service.list(access, q.tab);
  }

  @Post('decide')
  @HttpCode(200)
  decide(@CurrentAccess() access: Access, @Body() dto: DecideApprovalDto) {
    return this.service.decide(access, dto);
  }

  @Post('bulk')
  @HttpCode(200)
  bulk(@CurrentAccess() access: Access, @Body() dto: BulkApprovalDto) {
    return this.service.bulk(access, dto);
  }
}

export const APPROVAL_CONTROLLERS = [OperationalRequestsController, ApprovalsController];
