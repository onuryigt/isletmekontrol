/** Vardiya devir notu uçları. Sözleşme: docs/sozlesme/vardiya-devri.md */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsISO8601, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { HandoversService } from './handovers.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class HandoverItemDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(300) text!: string;
  @IsOptional() @IsBoolean() urgent?: boolean;
}

export class CreateHandoverDto {
  @IsUUID() branchId!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) note?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => HandoverItemDto) items?: HandoverItemDto[];
  @IsOptional() @IsUUID() clientRequestId?: string;
}

export class HandoverQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  /** Bu andan önce yazılanlar (sonraki sayfa). */
  @IsOptional() @IsISO8601({ strict: true }) before?: string;
}

class HandoverDoneDto {
  @IsBoolean() done!: boolean;
}

@RequirePermission('TASK_VIEW')
@Controller('shift-handovers')
export class HandoversController {
  constructor(private readonly service: HandoversService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: HandoverQueryDto) {
    return this.service.list(access, q);
  }

  /** Personel ana sayfasındaki sayaç. */
  @Get('summary')
  summary(@CurrentAccess() access: Access) {
    return this.service.summary(access);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateHandoverDto) {
    return this.service.create(access, dto);
  }

  @Post(':id/receive')
  @HttpCode(200)
  receive(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.receive(access, id);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  withdraw(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.withdraw(access, id);
  }

  @Post('items/:id/done')
  @HttpCode(200)
  done(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HandoverDoneDto) {
    return this.service.done(access, id, dto.done);
  }
}
