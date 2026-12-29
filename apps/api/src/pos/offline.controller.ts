/**
 * POS-10a: çevrimdışı kuyruğun terminal uçları (docs/pos-cevrimdisi.md §7).
 * Kimlik diğer terminal uçlarıyla aynı: `Authorization: Bearer ipt_...` ve
 * `X-Pos-Session: pss_...` (işlemler oturumdaki personelin adına uygulanır).
 */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { Public } from '../common/decorators';
import { AbandonPaymentDto, CashDiffDto, QueueStatusDto, ReplayDto, SyncReportDto } from './offline.dto';
import { PosOfflineService } from './offline.service';
import { PosAuthService } from './pos-auth.service';

@Controller('pos')
@Public()
export class PosOfflineController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly offline: PosOfflineService,
  ) {}

  /** Kuyruğu sırayla uygular; her işlemin sonucu ayrı (`ok`, `duplicate`, `error`, `skipped`). */
  @Post('replay')
  @HttpCode(200)
  async replay(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: ReplayDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.offline.replay(ctx, dto);
  }

  /** Eşitleme raporu: kopma/dönüş, kuyruklanan/gönderilen/çakışan sayısı, test kipi. */
  @Post('terminal/sync-reports')
  async syncReport(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: SyncReportDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.offline.report(ctx, dto);
  }

  // ---- POS-10b ----

  /** İşlem bu anahtarla sunucuda uygulandı mı (yanıtı kaybolan ödeme yeniden denenmeden önce sorulur). */
  @Get('ops/:clientOpId')
  async opStatus(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Param('clientOpId', new ParseUUIDPipe()) clientOpId: string) {
    const ctx = await this.auth.staff(authorization, session);
    return this.offline.opStatus(ctx, clientOpId);
  }

  /** Sonucu bilinmeyen fişsiz iade ya da adisyonsuz zayiden vazgeçildi: yazılmadıysa kimliği kapanır, geç gelen istek yazılmaz. */
  @Post('ops/:clientOpId/close')
  @HttpCode(200)
  async close(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Param('clientOpId', new ParseUUIDPipe()) clientOpId: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.offline.closeOperation(ctx, clientOpId);
  }

  /** Yanıtı kaybolan ödeme alınmadı: kimliği kapatılır, geç gelen aynı ödeme işlenmez. */
  @Post('ops/:clientOpId/abandon')
  @HttpCode(200)
  async abandon(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Param('clientOpId', new ParseUUIDPipe()) clientOpId: string, @Body() dto: AbandonPaymentDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.offline.abandonPayment(ctx, clientOpId, dto);
  }

  /** Kuyruktaki nakit adisyona işlenemedi: kasa farkı (müşteriye iade ya da kasada fazla). */
  @Post('offline/cash-diffs')
  async cashDiff(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: CashDiffDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.offline.cashDiff(ctx, dto);
  }

  /** Terminalin kuyruk özeti (gün sonu uyarısı). */
  @Post('terminal/queue-status')
  @HttpCode(200)
  async queueStatus(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: QueueStatusDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.offline.queueStatus(ctx, dto);
  }
}
