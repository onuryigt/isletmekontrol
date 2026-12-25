/**
 * Yapay zekâ yazma işlemleri günlüğü ve bağlantıda yazma izni (ai2).
 * Kişi kendi bağlantılarının işlemlerini görür; yapay zekâ yöneticisi
 * (AI_MANAGE) `all=true` ile hesabın tümünü.
 */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { DAY, DAY_MSG, WriteToolNames } from './ai.dto';
import { AiWriteActionsService } from './write-actions.service';
import { WRITE_KIND_LABEL } from './write-tools';
import { requestLanguage } from '../i18n/language';

const Id = () => Param('id', new ParseUUIDPipe());

export class WriteActionQueryDto {
  @IsOptional() @IsIn(['true', 'false']) all?: string;
  @IsOptional() @IsIn(['PENDING', 'APPLIED', 'REJECTED', 'UNDONE', 'FAILED']) status?: string;
  @IsOptional() @IsUUID() connectionId?: string;
  /** Önerinin tarihi (İstanbul günü), iki uç dahil. */
  @IsOptional() @Matches(DAY, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY, DAY_MSG) to?: string;
  @IsOptional() @IsIn(Object.keys(WRITE_KIND_LABEL)) kind?: string;
  /** Onaylayan ya da reddeden kişinin üyeliği. */
  @IsOptional() @IsUUID() decidedById?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class WriteToggleDto {
  @IsBoolean() enabled!: boolean;
  /** İzin verilen araçlar; verilmezse seçim değişmez. */
  @IsOptional() @WriteToolNames() tools?: string[];
}

export class WriteRejectDto {
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

@Controller('ai')
export class AiWriteActionsController {
  constructor(
    private readonly writes: AiWriteActionsService,
    private readonly audit: AuditService,
  ) {}

  @Get('write-actions')
  @RequirePermission('AI_USE')
  async list(@CurrentAccess() access: Access, @Query() q: WriteActionQueryDto) {
    return this.writes.list(access, q, await requestLanguage());
  }

  @Get('write-actions/export')
  @RequirePermission('AI_USE')
  async export(@CurrentAccess() access: Access, @Query() q: WriteActionQueryDto, @Res() res: Response) {
    const file = await this.writes.export(access, q, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'ai-write-actions', meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @Post('write-actions/:id/approve')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  approve(@CurrentAccess() access: Access, @Id() id: string) {
    return this.writes.approve(access, id);
  }

  @Post('write-actions/:id/reject')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  reject(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: WriteRejectDto) {
    return this.writes.reject(access, id, dto.reason);
  }

  @Post('write-actions/:id/undo')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  undo(@CurrentAccess() access: Access, @Id() id: string) {
    return this.writes.undo(access, id);
  }

  @Put('connections/:id/write')
  @RequirePermission('AI_USE')
  setWrite(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: WriteToggleDto) {
    return this.writes.setWrite(access, id, dto.enabled, dto.tools);
  }
}
