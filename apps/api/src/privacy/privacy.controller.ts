import { Body, Controller, Delete, Get, HttpCode, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { AllowWhenReadOnly, CurrentAccess, CurrentUserId, OwnerOnly, UserOnly } from '../common/decorators';
import { parseDay } from '../workforce/dates';
import { AuditQueryDto } from '../reports/reports.dto';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { CloseAccountDto, DeleteMeDto } from './privacy.dto';
import { PrivacyService } from './privacy.service';

const stamp = (d: Date) => d.toISOString().slice(0, 10);

function attachment(res: Response, filename: string) {
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
}

/** Kişinin kendisiyle ilgili uçlar: hesap seçmeden çalışır. */
@Controller('me')
export class MePrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @UserOnly()
  @Get('export')
  async export(@CurrentUserId() userId: string, @Res({ passthrough: true }) res: Response) {
    const now = new Date();
    attachment(res, `kisisel-verilerim_${stamp(now)}.json`);
    return this.privacy.exportMe(userId, now);
  }

  @UserOnly()
  @RateLimit(...LIMITS.passwordConfirm)
  @Post('delete')
  @HttpCode(200)
  remove(@CurrentUserId() userId: string, @Body() dto: DeleteMeDto) {
    return this.privacy.deleteMe(userId, dto);
  }
}

/** Hesap sahibinin KVKK uçları. */
@Controller('account')
@OwnerOnly()
export class AccountPrivacyController {
  constructor(
    private readonly privacy: PrivacyService,
    private readonly audit: AuditService,
  ) {}

  @Get('export')
  @AllowWhenReadOnly()
  async export(@CurrentAccess() access: Access, @Res({ passthrough: true }) res: Response) {
    const now = new Date();
    attachment(res, `hesap-verisi_${stamp(now)}.json`);
    return this.privacy.exportAccount(access, now);
  }

  @Get('closure')
  closure(@CurrentAccess() access: Access) {
    return this.privacy.closureStatus(access);
  }

  @RateLimit(...LIMITS.passwordConfirm)
  @Post('closure')
  @AllowWhenReadOnly()
  @HttpCode(200)
  close(@CurrentAccess() access: Access, @Body() dto: CloseAccountDto) {
    return this.privacy.requestClosure(access, dto);
  }

  @Post('closure/cancel')
  @AllowWhenReadOnly()
  @HttpCode(200)
  cancel(@CurrentAccess() access: Access) {
    return this.privacy.cancelClosure(access);
  }

  @Get('audit-logs')
  auditLogs(@CurrentAccess() access: Access, @Query() q: AuditQueryDto) {
    const from = q.from ? parseDay(q.from) : null;
    const to = q.to ? parseDay(q.to) : null;
    return this.audit.list(access, {
      action: q.action,
      actorUserId: q.actorUserId,
      from: from ?? undefined,
      to: to ? new Date(to.getTime() + 86_400_000) : undefined,
      before: q.before,
      limit: q.limit,
    });
  }
}
