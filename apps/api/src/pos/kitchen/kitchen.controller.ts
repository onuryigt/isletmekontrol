/**
 * POS-6 mutfak uçları.
 *
 * Panel (POS_MANAGE): istasyonlar, yönlendirme, numaratör ekranları, zil
 * düğmeleri; raporlar (POS_MANAGE ya da SALES_VIEW).
 * Terminal (cihaz anahtarı): KDS (rolü "Mutfak ekranı" olan terminal,
 * personel oturumu istemez); personel oturumlu uçlar: adisyonun mutfak
 * özeti, garson çağrısı, terminal olay akışı.
 * Oturumsuz: numaratör TV ekranı (gizli anahtarla).
 */
import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AccountFileStorage, LOGO_MAX_BYTES, sendStoredFile, singleFileUpload } from '../../account/account-files';
import { detectImage } from '../../workforce/task-photo-storage';
import QRCode from 'qrcode';
import type { Request, Response } from 'express';

import { Access } from '../../access/access';
import { AuditService } from '../../audit/audit.service';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { DatabaseBusy } from '../../db/pool';
import { PrismaService } from '../../db/prisma.service';
import { requestLanguage } from '../../i18n/language';
import { XLSX_MIME } from '../../stock/stock-products.service';
import { PosAuthService } from '../pos-auth.service';
import { terminalSettings } from '../profiles.service';
import { receivesCalls } from '../call-receivers';
import { PosBoardsService } from './boards.service';
import { PosKdsService } from './kds.service';
import { kitchenReportXlsx } from './kitchen-report';
import { PosKitchenEventsService, type KitchenEvent } from './kitchen-events.service';
import {
  BoardQueryDto,
  BusinessQueryDto,
  CallButtonQueryDto,
  CreateBoardDto,
  CreateCallButtonDto,
  CreateStationDto,
  CreateWaiterCallDto,
  KdsBulkDto,
  KdsStateQueryDto,
  KdsStatusDto,
  KitchenReportExportQueryDto,
  KitchenReportQueryDto,
  PutRoutesDto,
  SeedStationsDto,
  StationQueryDto,
  UpdateBoardDto,
  UpdateCallButtonDto,
  UpdateStationDto,
  WaiterCallQueryDto,
  WaiterCallReportQueryDto,
} from './kitchen.dto';
import { PosStationsService } from './stations.service';
import { PosWaiterCallsService } from './waiter-calls.service';

/** SSE canlılık sinyali. */
export const KITCHEN_PING_MS = 15_000;
/**
 * KDS: Kardo'daki gibi sinyal 8 sn'den eskiyse istemci "bağlantı yok" der ve
 * 6 sn'de bir `state?since=` ile yoklar; bu yüzden KDS akışında sinyal 4 sn'de bir.
 */
export const KDS_PING_MS = 4_000;
export const KDS_STALE_MS = 8_000;
export const KDS_POLL_MS = 6_000;
const RECHECK_MS = 60_000;
/** Numaratör: hazır numaraların süresi dolunca düşmesi için periyodik tazeleme. */
const BOARD_REFRESH_MS = 30_000;
const BOARD_DEBOUNCE_MS = 150;

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** SSE yanıtını açar; `send` ve `end` döner. */
function openSse(req: Request, res: Response, onEnd: () => void, pingMs = KITCHEN_PING_MS) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  let closed = false;
  const timers: NodeJS.Timeout[] = [];
  const send = (type: string, data: unknown, id?: number) => {
    if (closed) return;
    res.write(`${id !== undefined ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const end = () => {
    if (closed) return;
    closed = true;
    timers.forEach((t) => clearInterval(t));
    onEnd();
    res.end();
  };
  res.write('retry: 3000\n\n');
  timers.push(setInterval(() => send('ping', { serverNow: new Date().toISOString() }), pingMs));
  req.on('close', end);
  return { send, end, every: (ms: number, fn: () => void) => timers.push(setInterval(fn, ms)), closed: () => closed };
}

const errBody = (err: unknown) => (err as { getResponse?: () => unknown }).getResponse?.() ?? { message: 'Bağlantı kapandı.' };

@Controller('pos')
export class PosKitchenAdminController {
  constructor(
    private readonly stations: PosStationsService,
    private readonly boards: PosBoardsService,
    private readonly calls: PosWaiterCallsService,
    private readonly kds: PosKdsService,
    private readonly audit: AuditService,
  ) {}

  // ---- İstasyonlar ----
  @Get('stations')
  @RequirePermission('POS_MANAGE')
  listStations(@CurrentAccess() access: Access, @Query() q: StationQueryDto) {
    return this.stations.list(access, q);
  }

  @Get('stations/suggestions')
  @RequirePermission('POS_MANAGE')
  suggestions(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.stations.suggestions(access, q.businessId);
  }

  @Post('stations')
  @RequirePermission('POS_MANAGE')
  createStation(@CurrentAccess() access: Access, @Body() dto: CreateStationDto) {
    return this.stations.create(access, dto);
  }

  @Post('stations/seed-defaults')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  seed(@CurrentAccess() access: Access, @Body() dto: SeedStationsDto) {
    return this.stations.seed(access, dto);
  }

  @Patch('stations/:id')
  @RequirePermission('POS_MANAGE')
  updateStation(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateStationDto) {
    return this.stations.update(access, id, dto);
  }

  @Post('stations/:id/archive')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  archiveStation(@CurrentAccess() access: Access, @Id() id: string) {
    return this.stations.update(access, id, { archived: true });
  }

  @Post('stations/:id/restore')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  restoreStation(@CurrentAccess() access: Access, @Id() id: string) {
    return this.stations.update(access, id, { archived: false });
  }

  // ---- Yönlendirme ----
  @Get('routes')
  @RequirePermission('POS_MANAGE')
  routes(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.stations.routes(access, q.businessId);
  }

  @Put('routes')
  @RequirePermission('POS_MANAGE')
  putRoutes(@CurrentAccess() access: Access, @Body() dto: PutRoutesDto) {
    return this.stations.putRoutes(access, dto);
  }

  // ---- Numaratör ----
  @Get('order-boards')
  @RequirePermission('POS_MANAGE')
  listBoards(@CurrentAccess() access: Access, @Query() q: BoardQueryDto) {
    return this.boards.list(access, q);
  }

  @Post('order-boards')
  @RequirePermission('POS_MANAGE')
  async createBoard(@CurrentAccess() access: Access, @Body() dto: CreateBoardDto, @Headers('origin') origin?: string) {
    const board = await this.boards.create(access, dto);
    return { ...board, qr: await QRCode.toDataURL((origin ?? '').slice(0, 512) + board.path) };
  }

  @Patch('order-boards/:id')
  @RequirePermission('POS_MANAGE')
  updateBoard(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateBoardDto) {
    return this.boards.update(access, id, dto);
  }

  @Post('order-boards/:id/link')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  async boardLink(@CurrentAccess() access: Access, @Id() id: string, @Headers('origin') origin?: string) {
    const board = await this.boards.link(access, id);
    return { ...board, qr: await QRCode.toDataURL((origin ?? '').slice(0, 512) + board.path) };
  }

  @Post('order-boards/:id/rotate-key')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  async rotateBoard(@CurrentAccess() access: Access, @Id() id: string, @Headers('origin') origin?: string) {
    const board = await this.boards.rotate(access, id);
    return { ...board, qr: await QRCode.toDataURL((origin ?? '').slice(0, 512) + board.path) };
  }

  // ---- Pano logosu (k-cihaz): panoya özel logo; yoksa TV işletme logosunu gösterir. ----
  @Inject(AccountFileStorage) private readonly boardLogoFiles!: AccountFileStorage;

  @Get('order-boards/:id/logo')
  @RequirePermission('POS_MANAGE')
  async boardLogo(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    const hit = await this.boards.ownLogo(access, id);
    if (!hit) return res.status(204).end();
    const data = await this.boardLogoFiles.read(hit.fileKey).catch(() => null);
    if (!data) return res.status(204).end();
    sendStoredFile(res, { data, mime: hit.mime, name: 'logo' }, 'private, max-age=60');
  }

  @Post('order-boards/:id/logo')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  @UseInterceptors(singleFileUpload(LOGO_MAX_BYTES))
  async uploadBoardLogo(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file?: { buffer: Buffer; size: number }) {
    if (!file?.buffer?.length) throw new BadRequestException('Logo dosyası seçin.');
    if (file.size > LOGO_MAX_BYTES) throw new BadRequestException('Logo en fazla 1 MB olabilir.');
    const kind = detectImage(file.buffer);
    if (!kind) throw new BadRequestException('Logo PNG, JPEG ya da WebP olmalı.');
    await this.boards.ownLogo(access, id); // Yetki ve pano denetimi dosya yazılmadan önce.
    const fileKey = AccountFileStorage.logoKey(access.accountId, id, randomUUID(), kind.ext);
    await this.boardLogoFiles.save(fileKey, file.buffer);
    try {
      const { oldKey, ...rest } = await this.boards.setLogo(access, id, { fileKey, mime: kind.mime });
      await this.boardLogoFiles.remove(oldKey);
      return rest;
    } catch (e) {
      await this.boardLogoFiles.remove(fileKey);
      throw e;
    }
  }

  @Delete('order-boards/:id/logo')
  @RequirePermission('POS_MANAGE')
  async removeBoardLogo(@CurrentAccess() access: Access, @Id() id: string) {
    const { oldKey, ...rest } = await this.boards.setLogo(access, id, null);
    await this.boardLogoFiles.remove(oldKey);
    return rest;
  }

  // ---- Zil düğmeleri ----
  @Get('call-buttons')
  @RequirePermission('POS_MANAGE')
  buttons(@CurrentAccess() access: Access, @Query() q: CallButtonQueryDto) {
    return this.calls.buttons(access, q);
  }

  @Post('call-buttons')
  @RequirePermission('POS_MANAGE')
  createButton(@CurrentAccess() access: Access, @Body() dto: CreateCallButtonDto) {
    return this.calls.createButton(access, dto);
  }

  @Patch('call-buttons/:id')
  @RequirePermission('POS_MANAGE')
  updateButton(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateCallButtonDto) {
    return this.calls.updateButton(access, id, dto);
  }

  // ---- Raporlar (POS_MANAGE ya da SALES_VIEW; kapsam serviste) ----
  @Get('kitchen/report')
  kitchenReport(@CurrentAccess() access: Access, @Query() q: KitchenReportQueryDto) {
    return this.kds.report(access, q);
  }

  @Get('kitchen/report/export')
  async kitchenReportExport(@CurrentAccess() access: Access, @Query() q: KitchenReportExportQueryDto, @Res() res: Response) {
    const range = { branchId: q.branchId, from: q.from, to: q.to };
    const prep = await this.kds.report(access, range);
    const calls = await this.calls.report(access, range);
    const body = kitchenReportXlsx(prep, calls, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'kitchen', meta: { ...range, format: 'xlsx', rows: prep.products.length } });
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="mutfak-raporu-${q.from}-${q.to}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  }

  @Get('waiter-calls/report')
  callReport(@CurrentAccess() access: Access, @Query() q: WaiterCallReportQueryDto) {
    return this.calls.report(access, q);
  }
}

@Controller('pos')
@Public()
export class PosKitchenTerminalController {
  constructor(
    private readonly db: PrismaService,
    private readonly auth: PosAuthService,
    private readonly kds: PosKdsService,
    private readonly calls: PosWaiterCallsService,
    private readonly events: PosKitchenEventsService,
  ) {}

  // ---- KDS (cihaz anahtarı, rol "Mutfak ekranı") ----
  @Get('kds/state')
  async kdsState(@Headers('authorization') authorization: string | undefined, @Query() q: KdsStateQueryDto) {
    const ctx = await this.kds.kdsCtx(authorization);
    return this.kds.state(ctx, q);
  }

  @Post('kds/items/:id/status')
  @HttpCode(200)
  async kdsStatus(@Headers('authorization') authorization: string | undefined, @Id() id: string, @Body() dto: KdsStatusDto) {
    const ctx = await this.kds.kdsCtx(authorization, true);
    return this.kds.setStatus(ctx, id, dto);
  }

  @Post('kds/bulk')
  @HttpCode(200)
  async kdsBulk(@Headers('authorization') authorization: string | undefined, @Body() dto: KdsBulkDto) {
    const ctx = await this.kds.kdsCtx(authorization, true);
    return this.kds.bulk(ctx, dto);
  }

  @Post('kds/orders/:id/recall')
  @HttpCode(200)
  async kdsRecall(@Headers('authorization') authorization: string | undefined, @Id() id: string) {
    const ctx = await this.kds.kdsCtx(authorization, true);
    return this.kds.recall(ctx, id);
  }

  /**
   * KDS canlı akışı: `hello` (sunucu saati, sinyal/yoklama süreleri),
   * `kitchen` (seq'li; istemci `state?since=` ile tazeler), 4 sn'de bir `ping`. Terminal kaldırılır ya
   * da rolü değişirse `session` olayıyla kapanır.
   */
  @Get('kds/stream')
  async kdsStream(@Headers('authorization') authorization: string | undefined, @Req() req: Request, @Res() res: Response) {
    const ctx = await this.kds.kdsCtx(authorization);
    let unsubscribe = () => {};
    const sse = openSse(req, res, () => unsubscribe(), KDS_PING_MS);
    sse.send('hello', { serverNow: new Date().toISOString(), terminalId: ctx.terminalId, branchId: ctx.branchId, pingMs: KDS_PING_MS, staleMs: KDS_STALE_MS, pollMs: KDS_POLL_MS });
    unsubscribe = this.events.subscribe(ctx.branchId, (e) => {
      if (e.type === 'kitchen') sse.send('kitchen', e, e.seq);
    });
    sse.every(5 * RECHECK_MS, () => {
      this.kds.kdsCtx(authorization).catch((err: unknown) => {
        // Yoğunlukta denetlenemedi: oturum düşmüş sayılmaz, sonraki turda yeniden denetlenir.
        if (err instanceof DatabaseBusy) return;
        sse.send('session', errBody(err));
        sse.end();
      });
    });
  }

  // ---- Garson terminali (personel oturumu) ----

  /** Adisyonun mutfak özeti: kalem durumu, marşlar, zil numarası, yazdırma rozeti. */
  @Get('kitchen/tickets/:id')
  async ticketKitchen(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string) {
    const ctx = await this.auth.staff(authorization, session);
    return this.kds.ticketKitchen(ctx, id);
  }

  @Post('waiter-calls')
  @HttpCode(200)
  async createCall(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: CreateWaiterCallDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.calls.create(ctx, dto);
  }

  @Get('waiter-calls')
  async listCalls(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Query() q: WaiterCallQueryDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.calls.list(ctx, q.status);
  }

  @Post('waiter-calls/:id/ack')
  @HttpCode(200)
  async ackCall(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.calls.ack(ctx, id);
  }

  @Post('waiter-calls/:id/done')
  @HttpCode(200)
  async doneCall(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Id() id: string) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.calls.done(ctx, id);
  }

  /**
   * Terminalin kendi olay akışı: `waiter_call` (yalnız "garson çağrısı alır"
   * açık terminale), `course_ready` (yalnız satış/garson terminaline; KDS ve
   * müşteri ekranına gitmez), `print_failed` (satış terminallerine), `kitchen`
   * (adisyon rozetleri için kısa özet). Ayar 1 dk'da bir yeniden okunur.
   */
  @Get('terminal-events/stream')
  async terminalStream(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Req() req: Request, @Res() res: Response) {
    const ctx = await this.auth.staff(authorization, session);
    const read = () => this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const own = await terminalSettings(tx, ctx.terminalId);
      return { ...own, receives: await receivesCalls(tx, ctx.branchId, ctx.terminalId) };
    });
    let cfg = await read();
    let unsubscribe = () => {};
    const sse = openSse(req, res, () => unsubscribe());
    const prefs = () => ({ role: cfg.role, waiterCalls: cfg.receives, waiterCallBell: !!cfg.settings.waiterCallBell });
    sse.send('hello', { serverNow: new Date().toISOString(), terminalId: ctx.terminalId, branchId: ctx.branchId, ...prefs() });
    const waiterDevice = () => cfg.role !== 'KDS' && cfg.role !== 'CUSTOMER_DISPLAY';
    unsubscribe = this.events.subscribe(ctx.branchId, (e: KitchenEvent) => {
      if (e.type === 'barcode' && (!waiterDevice() || (cfg.bridge?.id ?? ctx.terminalId) !== e.data?.bridgeTerminalId)) return;
      if (e.type === 'waiter_call') {
        const { terminalIds, ...event } = e;
        if (terminalIds?.includes(ctx.terminalId)) sse.send(e.type, event, e.seq);
        return;
      }
      if (e.type === 'course_ready' && !waiterDevice()) return;
      if (e.type === 'print_failed' && !waiterDevice()) return;
      if (e.type === 'kitchen') return sse.send('kitchen', { type: e.type, seq: e.seq, at: e.at, ticketId: e.ticketId, reason: e.reason }, e.seq);
      sse.send(e.type, e, e.seq);
    });
    sse.every(RECHECK_MS, () => {
      this.auth
        .staff(authorization, session)
        .then(read)
        .then((next) => {
          const changed = JSON.stringify(prefs()) !== JSON.stringify({ role: next.role, waiterCalls: next.receives, waiterCallBell: !!next.settings.waiterCallBell });
          cfg = next;
          if (changed) sse.send('settings', prefs());
        })
        .catch((err: unknown) => {
          if (err instanceof DatabaseBusy) return;
          sse.send('session', errBody(err));
          sse.end();
        });
    });
  }
}

/** Numaratör TV ekranı: gizli anahtarla, oturumsuz. */
@Controller('pos/board')
@Public()
export class PosBoardController {
  constructor(
    private readonly boards: PosBoardsService,
    private readonly events: PosKitchenEventsService,
  ) {}

  @Get(':key')
  async screen(@Param('key') key: string) {
    const { accountId: _a, branchId: _b, ...screen } = await this.boards.screen(key);
    return screen;
  }

  @Inject(AccountFileStorage) private readonly logoFiles!: AccountFileStorage;

  /** İşletme logosu ("logo göster" açıksa); yoksa 204. */
  @Get(':key/logo')
  async logo(@Param('key') key: string, @Res() res: Response) {
    const hit = await this.boards.logoKey(key);
    res.setHeader('Cache-Control', 'private, max-age=300');
    if (!hit) return res.status(204).end();
    const data = await this.logoFiles.read(hit.fileKey).catch(() => null);
    if (!data) return res.status(503).end(); // Geçici okuma hatası.
    const image = data.length <= LOGO_MAX_BYTES && detectImage(data);
    if (!image || image.mime !== hit.mime) return res.status(204).end();
    sendStoredFile(res, { data, mime: image.mime, name: `logo.${image.ext}` });
  }

  /**
   * Canlı akış: `board` (tam sütunlar) mutfakta her değişiklikte (150 ms
   * birleştirmeyle) ve 30 sn'de bir; `ping` 15 sn'de bir. Pano kapanır ya da
   * anahtar yenilenirse `gone` olayıyla (kodla) kapanır.
   */
  @Get(':key/stream')
  async stream(@Param('key') key: string, @Req() req: Request, @Res() res: Response) {
    const first = await this.boards.screen(key);
    let unsubscribe = () => {};
    const sse = openSse(req, res, () => unsubscribe());
    const { accountId: _a, branchId, ...body } = first;
    sse.send('hello', { serverNow: new Date().toISOString(), pingMs: KITCHEN_PING_MS });
    sse.send('board', body);
    let timer: NodeJS.Timeout | null = null;
    const refresh = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (sse.closed()) return;
        this.boards
          .screen(key)
          .then(({ accountId: _x, branchId: _y, ...b }) => sse.send('board', b))
          .catch((err: unknown) => {
            if (err instanceof DatabaseBusy) return;
            sse.send('gone', errBody(err));
            sse.end();
          });
      }, BOARD_DEBOUNCE_MS);
    };
    unsubscribe = this.events.subscribe(branchId, (e) => {
      if (e.type === 'kitchen') refresh();
    });
    sse.every(BOARD_REFRESH_MS, refresh);
    req.on('close', () => timer && clearTimeout(timer));
  }
}
