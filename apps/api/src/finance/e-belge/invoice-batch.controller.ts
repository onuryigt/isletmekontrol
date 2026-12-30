import { Body, CallHandler, Controller, ExecutionContext, Get, HttpCode, Injectable, NestInterceptor, Param, ParseUUIDPipe, PayloadTooLargeException, Post, Query, Res, Type, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Type as T } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import { Observable } from 'rxjs';

import { Access } from '../../access/access';
import { CurrentAccess } from '../../common/decorators';
import { maxDocumentBytes } from '../finance-document-storage';
import { BatchFile, InvoiceBatchService, MAX_BATCH_FILES, MAX_BATCH_ITEMS } from './invoice-batch.service';
import { tmsg } from '../../i18n/msg';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
const nullable = (_: unknown, v: unknown) => v !== null;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Çok dosya yükleme (alan adı `files`); boyut sınırı aşılırsa Türkçe 413. */
@Injectable()
export class BatchUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;
  constructor() {
    const Mixin = FilesInterceptor('files', MAX_BATCH_FILES, { limits: { fileSize: maxDocumentBytes(), files: MAX_BATCH_FILES, fields: 5, parts: MAX_BATCH_FILES + 5 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }
  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        const mb = Math.round(maxDocumentBytes() / 1024 / 1024);
        throw new PayloadTooLargeException({ statusCode: 413, code: 'DOCUMENT_TOO_LARGE', message: tmsg('Her belge en fazla {mb} MB olabilir; bir partide en çok {max} belge.', { mb, max: MAX_BATCH_FILES }) });
      }
      throw e;
    }
  }
}

export class BatchCreateQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  /** Okuyacak model (boşsa kendiliğinden seçilir). */
  @IsOptional() @IsString() @Length(1, 60) model?: string;
  /** 1: fatura formundan tek belge; sonucu form alır, alınmazsa bildirim gider. */
  @IsOptional() @IsIn(['1']) form?: string;
}

export class RereadDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 60) model?: string | null;
}

export class LinkReadDto {
  @IsUUID() invoiceId!: string;
}

export class BatchListQueryDto {
  @IsUUID() businessId!: string;
}

export class ReorderDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_BATCH_ITEMS) @IsUUID('all', { each: true }) itemIds!: string[];
}

export class DismissDto {
  @IsOptional() @IsBoolean() dismissed?: boolean;
}

export class ConfirmLineDto {
  @IsInt() @Min(0) @Max(199) index!: number;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockProductId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockUnitId?: string | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(100_000) multiplier?: number;
}

export class ItemQueryDto {
  /** Seçilen tedarikçi: kalem eşleşmeleri ona göre çözülür. */
  @IsOptional() @IsUUID() partyId?: string;
}

export class ConfirmItemDto {
  @IsUUID() branchId!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() partyId?: string | null;
  @IsOptional() @IsBoolean() createParty?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 40) documentNo?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY, { message: 'Tarih geçersiz.' }) documentDate?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockWarehouseId?: string | null;
  @IsOptional() @IsBoolean() acceptSuggestions?: boolean;
  /** Belge başka para birimindeyse kur (1 birim = ? işletme parası). */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(100_000) exchangeRate?: number;
  /** Para birimi farkı görüldü; tutarlar çevrilmeden aktarılır. */
  @IsOptional() @IsBoolean() acknowledgeCurrency?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @T(() => ConfirmLineDto) lines?: ConfirmLineDto[];
}

export class BatchWarehouseDto {
  @ValidateIf(nullable) @IsUUID() warehouseId!: string | null;
}

export class ItemWarehouseDto {
  @IsOptional() @ValidateIf(nullable) @IsUUID() warehouseId?: string | null;
  /** true: partinin varsayılan deposuna dön. */
  @IsOptional() @IsBoolean() inherit?: boolean;
}

export class ConfirmAllDto {
  @IsUUID() branchId!: string;
  @IsOptional() @IsBoolean() createParties?: boolean;
  @IsOptional() @IsBoolean() acceptSuggestions?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockWarehouseId?: string | null;
}

/** Toplu fatura okuma (Gider ve kasa modülü; izinler serviste). */
@Controller('finance/invoice-reader/batches')
export class InvoiceBatchController {
  constructor(private readonly svc: InvoiceBatchService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: BatchListQueryDto) {
    return this.svc.list(access, q.businessId);
  }

  @Post()
  @UseInterceptors(BatchUploadInterceptor)
  create(@CurrentAccess() access: Access, @Query() q: BatchCreateQueryDto, @UploadedFiles() files: BatchFile[] | undefined) {
    return this.svc.create(access, q.businessId, files, q.name, { model: q.model, form: q.form === '1' });
  }

  /** Kişinin formdan okutup kaydetmediği belgeler. */
  @Get('form-items')
  formPending(@CurrentAccess() access: Access, @Query() q: BatchListQueryDto) {
    return this.svc.formPending(access, q.businessId);
  }

  @Get('items/:id/form')
  formItem(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.formItem(access, id);
  }

  @Post('items/:id/seen')
  @HttpCode(200)
  formSeen(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.formSeen(access, id);
  }

  @Post('items/:id/link')
  @HttpCode(200)
  link(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LinkReadDto) {
    return this.svc.linkInvoice(access, id, dto.invoiceId);
  }

  @Get('items/:id')
  item(@CurrentAccess() access: Access, @Id() id: string, @Query() q: ItemQueryDto) {
    return this.svc.item(access, id, q.partyId);
  }

  @Get('items/:id/file')
  async file(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    const f = await this.svc.file(access, id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.name)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(f.data);
  }

  @Post('items/:id/reread')
  @HttpCode(200)
  reread(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RereadDto) {
    return this.svc.reread(access, id, dto.model);
  }

  @Post('items/:id/dismiss')
  @HttpCode(200)
  dismiss(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DismissDto) {
    return this.svc.dismiss(access, id, dto.dismissed !== false);
  }

  @Post('items/:id/warehouse')
  @HttpCode(200)
  itemWarehouse(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ItemWarehouseDto) {
    return this.svc.setItemWarehouse(access, id, dto.warehouseId ?? null, dto.inherit === true);
  }

  @Post('items/:id/confirm')
  @HttpCode(200)
  confirm(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ConfirmItemDto) {
    return this.svc.confirm(access, id, dto);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.detail(access, id);
  }

  @Post(':id/files')
  @HttpCode(200)
  @UseInterceptors(BatchUploadInterceptor)
  addFiles(@CurrentAccess() access: Access, @Id() id: string, @Query() q: RereadDto, @UploadedFiles() files: BatchFile[] | undefined) {
    return this.svc.addFiles(access, id, files, q.model);
  }

  @Post(':id/stop')
  @HttpCode(200)
  stop(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.stop(access, id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RereadDto) {
    return this.svc.resumeStopped(access, id, dto.model);
  }

  @Post(':id/warehouse')
  @HttpCode(200)
  batchWarehouse(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: BatchWarehouseDto) {
    return this.svc.setBatchWarehouse(access, id, dto.warehouseId);
  }

  @Post(':id/order')
  @HttpCode(200)
  reorder(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReorderDto) {
    return this.svc.reorder(access, id, dto.itemIds);
  }

  @Post(':id/confirm-all')
  @HttpCode(200)
  confirmAll(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ConfirmAllDto) {
    return this.svc.confirmAll(access, id, dto);
  }
}
