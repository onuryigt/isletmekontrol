/**
 * POS-10a: çevrimdışı kuyruğun terminal uçları (docs/pos-cevrimdisi.md §7).
 * Kimlik diğer terminal uçlarıyla aynı: `Authorization: Bearer ipt_...` ve
 * `X-Pos-Session: pss_...` (işlemler oturumdaki personelin adına uygulanır).
 */
import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';

import { Public } from '../common/decorators';
import { ReplayDto, SyncReportDto } from './offline.dto';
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
}
