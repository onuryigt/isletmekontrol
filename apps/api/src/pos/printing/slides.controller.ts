/** POS-6: müşteri ekranı slaytları uçları (panel, POS_MANAGE; dosyalar oturumsuz). Bkz. slides.service.ts. */
import { Body, CallHandler, Controller, Delete, ExecutionContext, Get, Injectable, NestInterceptor, Param, ParseUUIDPipe, Patch, PayloadTooLargeException, Post, Put, Query, Res, Type, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Max, Min, ValidateIf } from 'class-validator';
import type { Response } from 'express';
import { Observable } from 'rxjs';

import { Access } from '../../access/access';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { MAX_SLIDE_VIDEO_BYTES, PosSlidesService, SLIDE_DURATION, SLIDE_SCREENS, type SlideScreen, type SlideUpload } from './slides.service';

const nullable = (_: unknown, v: unknown) => v !== null;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const num = ({ value }: { value: unknown }) => (typeof value === 'string' && value !== '' ? Number(value) : value);
const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Slayt dosyası (`multipart/form-data`, alan `file`); 25 MB üstü Türkçe 413. Görselin 2 MB sınırı serviste. */
@Injectable()
export class PosSlideUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: MAX_SLIDE_VIDEO_BYTES, files: 1, fields: 8, parts: 10 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Video en fazla 25 MB, görsel en fazla 2 MB olabilir.' });
      throw e;
    }
  }
}

class SlideFieldsDto {
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(80) title?: string | null;
  @IsOptional() @Transform(num) @IsInt() @Min(SLIDE_DURATION.min) @Max(SLIDE_DURATION.max) durationSec?: number;
  @IsOptional() @ValidateIf(nullable) @IsDateString() startsAt?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsDateString() endsAt?: string | null;
  /** Müşteri ekranı (PAY), kiosk (KIOSK), ikisi (BOTH) ya da QR menünün üstü (QR). */
  @IsOptional() @IsIn(SLIDE_SCREENS) screen?: SlideScreen;
}

export class SlideUploadQueryDto extends SlideFieldsDto {
  @IsUUID() businessId!: string;
}

export class CreateProductSlideDto extends SlideFieldsDto {
  @IsUUID() businessId!: string;
  @IsUUID() menuItemId!: string;
}

export class UpdateSlideDto extends SlideFieldsDto {
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @IsUUID() menuItemId?: string;
}

export class SlideListQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() archived?: boolean;
}

export class SlideOrderDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) ids!: string[];
}

@Controller('pos/slides')
export class PosSlidesController {
  constructor(private readonly slides: PosSlidesService) {}

  @Get()
  @RequirePermission('POS_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: SlideListQueryDto) {
    return this.slides.list(access, q.businessId, !!q.archived);
  }

  /** Ürün kartı slaytı (fiyat katalogdan, canlı). */
  @Post()
  @RequirePermission('POS_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreateProductSlideDto) {
    return this.slides.createProduct(access, dto);
  }

  /** Görsel/video slaytı: `multipart/form-data` (alan `file`); ayarlar sorgu dizgisinde. */
  @Post('upload')
  @RequirePermission('POS_MANAGE')
  @UseInterceptors(PosSlideUploadInterceptor)
  upload(@CurrentAccess() access: Access, @Query() q: SlideUploadQueryDto, @UploadedFile() file: SlideUpload | undefined) {
    return this.slides.upload(access, q, file);
  }

  @Put('order')
  @RequirePermission('POS_MANAGE')
  reorder(@CurrentAccess() access: Access, @Body() dto: SlideOrderDto) {
    return this.slides.reorder(access, dto.businessId, dto.ids);
  }

  @Patch(':id')
  @RequirePermission('POS_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateSlideDto) {
    return this.slides.update(access, id, dto);
  }

  @Delete(':id')
  @RequirePermission('POS_MANAGE')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.slides.remove(access, id);
  }
}

/** Slayt dosyaları: müşteri ekranı `<img>`/`<video>` ile oturumsuz okur. */
@Controller('pos/slides/files')
@Public()
export class PosSlideFilesController {
  constructor(private readonly slides: PosSlidesService) {}

  @Get(':accountId/:file')
  async file(@Param('accountId') accountId: string, @Param('file') file: string, @Res() res: Response) {
    const f = await this.slides.file(accountId, file);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    // Safari ilk iki baytı ayrıca ister. Akış ve Range desteğiyle tüm videoyu belleğe almayız.
    res.sendFile(f.path, { acceptRanges: true }, error => {
      if (!error || res.destroyed) return;
      if (res.headersSent) { res.destroy(); return; }
      res.setHeader('Cache-Control', 'no-store');
      if ('status' in error && error.status === 416) {
        res.setHeader('Content-Range', 'bytes */' + f.size);
        res.status(416).end();
      } else {
        res.status(404).end();
      }
    });
  }
}
