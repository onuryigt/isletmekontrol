import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { StockLotsService, UploadedDoc } from './stock-lots.service';
import { AddRecallLotsDto, CloseRecallDto, CreateRecallTaskDto, LotBlockQueryDto, LotLeftoverQueryDto, LotQueryDto, OpenRecallDto, QuarantineLotDto, RecallCountDto, RecallQueryDto, ReleaseLotDto, UpdateRecallDto, UpdateRecallTaskDto } from './stock-lots.dto';
import { RecallDocUploadInterceptor } from './stock-recall-docs-storage';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Partiler, son kullanma takibi ve parti geri çağırma (izin denetimi serviste). */
@Controller('stock')
export class StockLotsController {
  constructor(private readonly lots: StockLotsService) {}

  @Get('lots')
  list(@CurrentAccess() access: Access, @Query() q: LotQueryDto) {
    return this.lots.list(access, q);
  }

  /** Satış ekranında parti engeliyle kapalı ürünler. */
  @Get('lot-blocks')
  lotBlocks(@CurrentAccess() access: Access, @Query() q: LotBlockQueryDto) {
    return this.lots.lotBlocks(access, q);
  }

  /** Bugünkü kullanım hızıyla son gününe kadar bitmeyecek partiler. */
  @Get('lots/leftover')
  leftover(@CurrentAccess() access: Access, @Query() q: LotLeftoverQueryDto) {
    return this.lots.leftover(access, q);
  }

  @Get('lots/:id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.lots.detail(access, id);
  }

  @Post('lots/:id/quarantine')
  @HttpCode(200)
  quarantine(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: QuarantineLotDto) {
    return this.lots.quarantine(access, id, dto);
  }

  @Post('lots/:id/release')
  @HttpCode(200)
  release(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReleaseLotDto) {
    return this.lots.release(access, id, dto);
  }

  @Get('recalls')
  recalls(@CurrentAccess() access: Access, @Query() q: RecallQueryDto) {
    return this.lots.recalls(access, q);
  }

  @Post('recalls')
  open(@CurrentAccess() access: Access, @Body() dto: OpenRecallDto) {
    return this.lots.open(access, dto);
  }

  @Get('recalls/:id')
  recall(@CurrentAccess() access: Access, @Id() id: string) {
    return this.lots.recallDetail(access, id);
  }

  @Post('recalls/:id/close')
  close(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CloseRecallDto) {
    return this.lots.close(access, id, dto);
  }

  /** Bildirim günleri, tutanak numarası, fotoğraf isteği. */
  @Patch('recalls/:id')
  updateRecall(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateRecallDto) {
    return this.lots.updateRecall(access, id, dto);
  }

  /** Geri çağrılan malzemeden üretilen partileri de kullanımdan çeker. */
  @Post('recalls/:id/lots')
  @HttpCode(200)
  addLots(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: AddRecallLotsDto) {
    return this.lots.addLots(access, id, dto);
  }

  @Post('recalls/:id/tasks')
  addTask(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreateRecallTaskDto) {
    return this.lots.addTask(access, id, dto);
  }

  @Patch('recalls/:id/tasks/:taskId')
  updateTask(@CurrentAccess() access: Access, @Id() id: string, @Id('taskId') taskId: string, @Body() dto: UpdateRecallTaskDto) {
    return this.lots.updateTask(access, id, taskId, dto);
  }

  @Delete('recalls/:id/tasks/:taskId')
  removeTask(@CurrentAccess() access: Access, @Id() id: string, @Id('taskId') taskId: string) {
    return this.lots.removeTask(access, id, taskId);
  }

  /** Geri çağırma belgesi (`multipart/form-data`, alan adı `file`; PDF, JPEG, PNG, WebP; en çok 10 MB). */
  @Post('recalls/:id/documents')
  @UseInterceptors(RecallDocUploadInterceptor)
  addDocument(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedDoc | undefined) {
    return this.lots.addDocument(access, id, file);
  }

  @Get('recalls/:id/documents/:docId')
  async document(@CurrentAccess() access: Access, @Id() id: string, @Id('docId') docId: string, @Res() res: Response) {
    const file = await this.lots.document(access, id, docId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="belge"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.end(file.data);
  }

  @Delete('recalls/:id/documents/:docId')
  @HttpCode(204)
  async removeDocument(@CurrentAccess() access: Access, @Id() id: string, @Id('docId') docId: string) {
    await this.lots.removeDocument(access, id, docId);
  }

  /** Gelen geri çağırmada depo sayımı (şube kalan miktarı girer). */
  @Post('recalls/:id/counts')
  @HttpCode(200)
  count(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RecallCountDto) {
    return this.lots.count(access, id, dto);
  }

  /** Sayım onayı (dört göz; fark partiye sayım düzeltmesi olarak yazılır). */
  @Post('recalls/:id/counts/:countId/confirm')
  @HttpCode(200)
  confirmCount(@CurrentAccess() access: Access, @Id() id: string, @Id('countId') countId: string) {
    return this.lots.confirmCount(access, id, countId);
  }
}
