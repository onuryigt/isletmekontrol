import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsObject, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService } from '../../db/prisma.service';
import { importCustomers, SOURCES } from './legacy';
import { adminScope } from './settings';

class LegacyRowDto {
  @IsString() @MaxLength(80) name!: string;
  @IsString() @MaxLength(24) phone!: string;
  @IsOptional() @IsString() @MaxLength(35) kind?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(60) label?: string;
  @IsOptional() @IsString() @MaxLength(24) contact?: string;
  @IsOptional() @IsString() @MaxLength(140) note?: string;
  @IsOptional() @IsString() @MaxLength(120) location?: string;
}

export class LegacyPreviewDto {
  @IsIn(SOURCES) source!: typeof SOURCES[number];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => LegacyRowDto) rows!: LegacyRowDto[];
}
class LegacyCommitDto extends LegacyPreviewDto {
  @IsString() @MaxLength(512) token!: string;
}

@Controller('pos/delivery/:branchId/legacy')
@RequirePermission('POS_MANAGE')
export class LegacyCustomersController {
  constructor(private db: PrismaService) {}

  @Post('preview')
  preview(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) id: string, @Body() dto: LegacyPreviewDto) {
    return this.db.run(access, async tx =>
      importCustomers(tx, await adminScope(tx, access, id), access.userId, dto));
  }

  @Post('commit')
  commit(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) id: string, @Body() dto: LegacyCommitDto) {
    return this.db.run(access, async tx =>
      importCustomers(tx, await adminScope(tx, access, id), access.userId, dto, dto.token), { timeoutMs: 30000 });
  }
}
