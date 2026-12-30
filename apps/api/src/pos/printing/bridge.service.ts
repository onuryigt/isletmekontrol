/**
 * POS-6: cihaz köprüsü (docs/pos-6.md §4). Köprü şubede eşlenmiş bir
 * terminaldir (rol `PRINT_BRIDGE` ya da yerel kabuklu herhangi bir terminal)
 * ve cihaz anahtarıyla konuşur; personel oturumu istemez.
 *
 *  - `hello`: sürüm, platform ve yetenekler (`print[]`, drawer, bell, barcode,
 *    scale, customerDisplay, ecr[]). Yanıtta köprüye atanmış yazıcılar ve
 *    zaman aşımları.
 *  - canlı akış: `job`, `command`, `ping`; bağlanınca bekleyen işler itilir.
 *  - `jobs/:id/ack`: RECEIVED, sonra fiziksel baskıdan sonra PRINTED ya da FAILED + kod.
 *  - komutlar (`sendCommand`): DRAWER_OPEN, BELL, SCALE_READ, DISPLAY, BEEP;
 *    her komuta yanıt zorunlu (Kardo'nun Android kabuğu komutları sessizce
 *    düşürüyor, `K kod/E:31-32`). Bilinmeyen türe köprü `UNSUPPORTED` döner;
 *    5 sn'de yanıt gelmezse `TIMEOUT`.
 *  - olaylar: BELL_PRESS (masa zili → garson çağrısı), SCALE (son okuma), BARCODE.
 */
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../../db/prisma.service';
import { fakeWaiterBell } from '../kitchen/waiter-calls.service';
import type { TerminalCtx } from '../pos-auth.service';
import { BridgeConn, COMMAND_CAPABILITY, EMPTY_CAPABILITIES, parseCapabilities, PosBridgeRegistry } from './bridge-registry';
import { BridgeAckDto, BridgeCommandResultDto, BridgeEventDto, BridgeHelloDto } from './bridge.dto';
import { PRINT_TIMEOUT_MS, RECEIVE_TIMEOUT_MS } from './print-queue-machine';
import { BRIDGE_CONNECTIONS, PosPrintQueueService } from './print-queue.service';

export const COMMAND_TIMEOUT_MS = 5_000;
export const DEVICE_COMMAND_TYPES = ['DRAWER_OPEN', 'BELL', 'SCALE_READ', 'SCALE_SETUP', 'SCALE_PORTS', 'DISPLAY', 'BEEP'] as const;
export type DeviceCommandType = (typeof DEVICE_COMMAND_TYPES)[number];

// ---- Köprüden gelen olayların dinleyicileri (mutfak/garson çağrısı modülü kendini kaydeder) ----

export interface BridgeEventArgs {
  accountId: string;
  businessId: string;
  branchId: string;
  bridgeTerminalId: string;
  payload: Record<string, unknown>;
  at: Date;
}
type BridgeEventHandler = (a: BridgeEventArgs) => Promise<unknown> | unknown;
let bellPressHandler: BridgeEventHandler | null = null;
let barcodeHandler: BridgeEventHandler | null = null;

/**
 * Masadaki kablosuz zilin basılması (`BELL_PRESS`, payload `{ code | buttonId, ... }`).
 * Varsayılan: garson çağrısı modülünün `pressButton(accountId, branchId, code)`'u
 * (kitchen/waiter-calls.service.ts). Bu işlev onu değiştirir (test, başka modül);
 * null verilince varsayılana döner.
 */
export function setBellPressHandler(fn: BridgeEventHandler | null) {
  bellPressHandler = fn;
}

/** Köprüdeki barkod okuyucudan gelen okuma (`BARCODE`, payload `{ code, type? }`). */
export function setBarcodeHandler(fn: BridgeEventHandler | null) {
  barcodeHandler = fn;
}

export interface SendCommandInput {
  accountId: string;
  branchId: string;
  type: DeviceCommandType;
  payload?: Record<string, unknown> | null;
  reason?: string | null;
  note?: string | null;
  ticketId?: string | null;
  paymentMethodId?: string | null;
  requestedByMembershipId?: string | null;
  requestedByName?: string | null;
  /** İsteyen terminal: kendi köprüsü (`bridgeTerminalId`) ya da kendisi köprüyse o kullanılır. */
  requestedTerminalId?: string | null;
  /** Panelden belirli bir köprüye: başka köprüye düşmez. */
  targetTerminalId?: string | null;
  clientRequestId?: string | null;
  timeoutMs?: number;
}

export type CommandView = {
  id: string;
  type: string;
  status: string;
  ok: boolean;
  errorCode: string | null;
  error: string | null;
  result: unknown;
  reason: string | null;
  bridgeTerminalId: string | null;
  createdAt: Date;
  respondedAt: Date | null;
  duplicate?: boolean;
};

const CAP_LABEL: Record<string, string> = {
  DRAWER_OPEN: 'para çekmecesi',
  BELL: 'zil',
  SCALE_READ: 'tartı',
  SCALE_SETUP: 'terazi kurulumu',
  SCALE_PORTS: 'terazi kurulumu',
  DISPLAY: 'müşteri ekranı',
  BEEP: 'sesli uyarı',
};

function commandView(c: Prisma.PosDeviceCommandGetPayload<object>, duplicate = false): CommandView {
  return {
    id: c.id,
    type: c.type,
    status: c.status,
    ok: c.status === 'OK',
    errorCode: c.errorCode,
    error: c.error,
    result: c.result ?? null,
    reason: c.reason,
    bridgeTerminalId: c.bridgeTerminalId,
    createdAt: c.createdAt,
    respondedAt: c.respondedAt,
    ...(duplicate ? { duplicate: true } : {}),
  };
}

@Injectable()
export class PosBridgeService {
  private readonly logger = new Logger('PosBridge');
  /** Komut yanıtı bekleme süresi (testte kısaltılabilir). */
  commandTimeoutMs = COMMAND_TIMEOUT_MS;

  constructor(
    private readonly db: PrismaService,
    private readonly registry: PosBridgeRegistry,
    private readonly queue: PosPrintQueueService,
  ) {}

  // ---------------------------------------------------------------- el sıkışma

  async hello(ctx: TerminalCtx, dto: BridgeHelloDto) {
    const capabilities = parseCapabilities(dto.capabilities);
    const now = new Date();
    const { bridge, printers } = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const bridge = await tx.posBridge.upsert({
        where: { terminalId: ctx.terminalId },
        create: {
          accountId: ctx.accountId,
          branchId: ctx.branchId,
          terminalId: ctx.terminalId,
          version: dto.version ?? null,
          platform: dto.platform ?? null,
          capabilities: capabilities as unknown as Prisma.InputJsonValue,
          lastHelloAt: now,
          lastSeenAt: now,
        },
        update: {
          branchId: ctx.branchId,
          version: dto.version ?? null,
          platform: dto.platform ?? null,
          capabilities: capabilities as unknown as Prisma.InputJsonValue,
          lastHelloAt: now,
          lastSeenAt: now,
          lastError: null,
        },
      });
      const printers = await tx.posPrinter.findMany({
        where: {
          branchId: ctx.branchId,
          archivedAt: null,
          kind: { not: 'KDS' },
          connection: { in: BRIDGE_CONNECTIONS },
          OR: [{ bridgeTerminalId: null }, { bridgeTerminalId: ctx.terminalId }],
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return { bridge, printers };
    });
    const conn = this.registry.upsert({
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      terminalId: ctx.terminalId,
      terminalName: ctx.terminalName,
      pairedAtMs: ctx.pairedAt?.getTime(),
      bridgeId: bridge.id,
      version: dto.version ?? null,
      platform: dto.platform ?? null,
      capabilities,
    });
    return {
      bridgeId: bridge.id,
      terminalId: ctx.terminalId,
      printers: printers.map((p) => ({
        id: p.id,
        name: p.name,
        connection: p.connection,
        host: p.host,
        port: p.port,
        usbName: p.usbName,
        columns: p.columns,
        deviceType: p.deviceType,
        assigned: p.bridgeTerminalId === ctx.terminalId,
        /** Köprü bu yazıcıyı bildirdi mi (bildirmediyse iş gönderilmez). */
        matched: this.registry.canPrint(conn, p),
      })),
      /** Panelden seçilen terazi; null: panelde seçim yok. */
      scale: bridge.scaleConfig ?? null,
      receiveTimeoutMs: RECEIVE_TIMEOUT_MS,
      printTimeoutMs: PRINT_TIMEOUT_MS,
      commandTimeoutMs: this.commandTimeoutMs,
    };
  }

  /** Kayıtta yoksa (sunucu yeniden başladı) son el sıkışmadan kurulur. */
  async connFor(ctx: TerminalCtx): Promise<BridgeConn> {
    const live = this.registry.get(ctx.terminalId);
    if (live && live.accountId === ctx.accountId && live.pairedAtMs === ctx.pairedAt?.getTime()) {
      this.registry.touch(ctx.terminalId);
      return live;
    }
    const row = await this.db.run({ accountId: ctx.accountId }, (tx) => tx.posBridge.findUnique({ where: { terminalId: ctx.terminalId } }));
    if (!row || !ctx.pairedAt || row.lastHelloAt < ctx.pairedAt)
      throw new BadRequestException({
        statusCode: 400,
        code: 'POS_BRIDGE_HELLO_REQUIRED',
        message: 'Önce köprü el sıkışması (hello) gerekli.',
      });
    return this.registry.upsert({
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      terminalId: ctx.terminalId,
      terminalName: ctx.terminalName,
      pairedAtMs: ctx.pairedAt?.getTime(),
      bridgeId: row.id,
      version: row.version,
      platform: row.platform,
      capabilities: parseCapabilities(row.capabilities ?? EMPTY_CAPABILITIES),
    });
  }

  async seen(ctx: TerminalCtx, error?: string | null) {
    await this.db
      .run({ accountId: ctx.accountId }, (tx) =>
        tx.posBridge.updateMany({
          where: { terminalId: ctx.terminalId },
          data: {
            lastSeenAt: new Date(),
            ...(error !== undefined ? { lastError: error } : {}),
          },
        }),
      )
      .catch(() => undefined);
  }

  // ---------------------------------------------------------------- işler

  async jobs(ctx: TerminalCtx) {
    await this.connFor(ctx);
    await this.seen(ctx);
    return {
      jobs: await this.queue.pullForBridge(ctx.accountId, ctx.branchId, ctx.terminalId, ctx.pairedAt),
    };
  }

  async ack(ctx: TerminalCtx, jobId: string, dto: BridgeAckDto) {
    await this.connFor(ctx);
    const res = await this.queue.ack(
      ctx.accountId,
      jobId,
      {
        attempt: dto.attempt,
        status: dto.status,
        errorCode: dto.errorCode ?? null,
        error: dto.error ?? null,
      },
      new Date(),
      (job) => {
        if (job.branchId !== ctx.branchId)
          throw new NotFoundException({
            statusCode: 404,
            code: 'POS_PRINT_JOB_NOT_FOUND',
            message: 'Yazdırma işi bulunamadı.',
          });
        // A late PRINTED is valid only from the bridge that received this
        // attempt. Rerouting can clear bridgeTerminalId before the next send.
        const dispatch = Array.isArray(job.history) && job.history.find(item =>
          item && typeof item === 'object' && !Array.isArray(item) &&
          item.status === 'DISPATCHED' && item.attempt === dto.attempt);
        const assigned = dispatch && typeof dispatch === 'object' && !Array.isArray(dispatch)
          ? dispatch.bridgeTerminalId : job.bridgeTerminalId;
        if (assigned !== ctx.terminalId || !ctx.pairedAt || !job.dispatchedAt || job.dispatchedAt < ctx.pairedAt) {
          throw new ForbiddenException({
            statusCode: 403,
            code: 'POS_BRIDGE_NOT_ASSIGNED',
            message: 'Bu iş başka köprüye gönderildi.',
          });
        }
      },
    );
    await this.seen(ctx);
    return {
      id: jobId,
      ok: true,
      applied: res.applied,
      ignored: res.ignored ?? null,
      status: res.job.status,
      attempt: res.job.attempts,
    };
  }

  // ---------------------------------------------------------------- komutlar

  /**
   * Köprüye tipli komut: kayıt açılır, canlı akışla gönderilir, yanıt
   * beklenir (varsayılan 5 sn). Köprü yoksa NO_BRIDGE, yetenek yoksa
   * UNSUPPORTED hemen döner. `clientRequestId` ile idempotent.
   * İşlem (transaction) içinde çağrılmaz: yanıt beklerken işlem açık kalmasın.
   */
  async sendCommand(input: SendCommandInput): Promise<CommandView> {
    const now = new Date();
    const prep = await this.db.run({ accountId: input.accountId }, async (tx) => {
      if (input.clientRequestId) {
        const hit = await tx.posDeviceCommand.findFirst({
          where: { clientRequestId: input.clientRequestId },
        });
        if (hit) return { existing: hit };
      }
      // Hedef köprü: isteyen terminalin köprüsü; o yoksa terminalin kendisi; o da değilse şubedeki uygun köprü.
      let preferred: string | null = input.targetTerminalId ?? null;
      if (!preferred && input.requestedTerminalId) {
        const t = await tx.posTerminal.findUnique({
          where: { id: input.requestedTerminalId },
          select: { bridgeTerminalId: true },
        });
        preferred = t?.bridgeTerminalId ?? (this.registry.get(input.requestedTerminalId) ? input.requestedTerminalId : null);
      }
      const cap = COMMAND_CAPABILITY[input.type];
      const online = this.registry.forBranch(input.branchId, now.getTime()).filter((c) => this.registry.isStreaming(c));
      const active = online.length ? await tx.posTerminal.findMany({
        where: { accountId: input.accountId, branchId: input.branchId, id: { in: online.map(c => c.terminalId) },
          tokenHash: { not: null }, revokedAt: null, pairedAt: { not: null } },
        select: { id: true, pairedAt: true },
      }) : [];
      const pool = online.filter(c => (!preferred || preferred === c.terminalId)
        && active.some(t => t.id === c.terminalId && t.pairedAt?.getTime() === c.pairedAtMs));
      const able = pool.filter((c) => (cap ? c.capabilities[cap] === true : true));
      // Eşleme yokken çok kasalı şubede bağlantı sırası çekmeceyi belirlememeli.
      const ambiguousDrawer = input.type === 'DRAWER_OPEN' && able.length > 1;
      const target = ambiguousDrawer ? null : able[0] ?? null;
      let status = 'PENDING';
      let errorCode: string | null = null;
      let error: string | null = null;
      if (!pool.length) {
        status = 'NO_BRIDGE';
        errorCode = 'NO_BRIDGE';
        error = preferred ? 'Bu terminalin köprüsü bağlı değil.' : 'Şubede bağlı köprü yok.';
      } else if (ambiguousDrawer) {
        status = 'FAILED';
        errorCode = 'AMBIGUOUS_DRAWER';
        error = 'Birden fazla para çekmecesi bağlı. Terminal ayarlarından kullanılacak kasa köprüsünü seçin.';
      } else if (!target) {
        status = 'UNSUPPORTED';
        errorCode = 'UNSUPPORTED';
        error = `Köprü ${CAP_LABEL[input.type] ?? input.type} bildirmedi.`;
      }
      const id = randomUUID();
      await tx.posDeviceCommand.createMany({
        data: [
          {
            id,
            accountId: input.accountId,
            branchId: input.branchId,
            bridgeTerminalId: target?.terminalId ?? null,
            type: input.type,
            payload: (input.payload ?? undefined) as Prisma.InputJsonValue | undefined,
            status,
            errorCode,
            error,
            reason: input.reason ?? null,
            note: input.note ?? null,
            ticketId: input.ticketId ?? null,
            paymentMethodId: input.paymentMethodId ?? null,
            requestedByMembershipId: input.requestedByMembershipId ?? null,
            requestedByName: input.requestedByName ?? null,
            requestedTerminalId: input.requestedTerminalId ?? null,
            clientRequestId: input.clientRequestId ?? null,
            respondedAt: status === 'PENDING' ? null : now,
          },
        ],
        skipDuplicates: true,
      });
      const row = await tx.posDeviceCommand.findUnique({ where: { id } });
      if (!row && input.clientRequestId)
        return {
          existing: await tx.posDeviceCommand.findFirstOrThrow({
            where: { clientRequestId: input.clientRequestId },
          }),
        };
      return { row: row!, target };
    });
    if ('existing' in prep && prep.existing) {
      if (prep.existing.branchId !== input.branchId || prep.existing.type !== input.type) {
        throw new BadRequestException('İstek anahtarı bu şube ve komuta ait değil.');
      }
      return commandView(prep.existing, true);
    }
    const { row, target } = prep as {
      row: Prisma.PosDeviceCommandGetPayload<object>;
      target: BridgeConn | null;
    };
    if (!target || row.status !== 'PENDING') return commandView(row);

    const waiting = this.registry.waitCommand(row.id, input.timeoutMs ?? this.commandTimeoutMs);
    const pushed = this.registry.push(target.terminalId, 'command', {
      id: row.id,
      type: row.type,
      payload: row.payload ?? {},
    }, target.pairedAtMs);
    if (!pushed) {
      this.registry.resolveCommand(row.id, {
        ok: false,
        errorCode: 'NO_BRIDGE',
        error: 'Köprü bağlantısı koptu.',
      });
    } else {
      await this.db.run({ accountId: input.accountId }, (tx) =>
        tx.posDeviceCommand.updateMany({
          where: { id: row.id, status: 'PENDING' },
          data: { status: 'SENT', sentAt: new Date() },
        }),
      );
    }
    const answer = await waiting;
    const final = await this.db.run({ accountId: input.accountId }, async (tx) => {
      if (!answer) {
        await tx.posDeviceCommand.updateMany({
          where: { id: row.id, status: { in: ['PENDING', 'SENT'] } },
          data: {
            status: 'TIMEOUT',
            errorCode: 'TIMEOUT',
            error: 'Köprü 5 sn içinde yanıt vermedi.',
            respondedAt: new Date(),
          },
        });
      } else if (!pushed) {
        await tx.posDeviceCommand.updateMany({
          where: { id: row.id },
          data: {
            status: 'NO_BRIDGE',
            errorCode: 'NO_BRIDGE',
            error: answer.error ?? null,
            respondedAt: new Date(),
          },
        });
      }
      return tx.posDeviceCommand.findUniqueOrThrow({ where: { id: row.id } });
    });
    return commandView(final);
  }

  async commandResult(ctx: TerminalCtx, id: string, dto: BridgeCommandResultDto) {
    await this.connFor(ctx);
    const status = dto.ok ? 'OK' : dto.errorCode === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'FAILED';
    const errorCode = dto.ok ? null : (dto.errorCode ?? 'DRIVER_ERROR').slice(0, 40);
    const now = new Date();
    const row = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const c = await tx.posDeviceCommand.findUnique({ where: { id } });
      if (!c || c.branchId !== ctx.branchId)
        throw new NotFoundException({
          statusCode: 404,
          code: 'POS_DEVICE_COMMAND_NOT_FOUND',
          message: 'Komut bulunamadı.',
        });
      if (c.bridgeTerminalId && c.bridgeTerminalId !== ctx.terminalId)
        throw new ForbiddenException({
          statusCode: 403,
          code: 'POS_BRIDGE_NOT_ASSIGNED',
          message: 'Bu komut başka köprüye gönderildi.',
        });
      const result = (dto.data ?? null) as Prisma.InputJsonValue | null;
      if (c.status === 'PENDING' || c.status === 'SENT') {
        return tx.posDeviceCommand.update({
          where: { id },
          data: {
            status,
            errorCode,
            error: dto.error ?? null,
            result: result ?? Prisma.JsonNull,
            respondedAt: now,
          },
        });
      }
      // Geç gelen yanıt (zaman aşımından sonra): durumu değiştirmez, sonucu saklar.
      if (!c.result)
        return tx.posDeviceCommand.update({
          where: { id },
          data: {
            result: {
              late: true,
              ok: dto.ok,
              errorCode,
              data: result,
            } as Prisma.InputJsonValue,
          },
        });
      return c;
    });
    this.registry.resolveCommand(id, {
      ok: dto.ok,
      errorCode,
      error: dto.error ?? null,
      data: dto.data,
    });
    await this.seen(ctx);
    return { id, ok: true, status: row.status };
  }

  // ---------------------------------------------------------------- olaylar

  async event(ctx: TerminalCtx, dto: BridgeEventDto) {
    const conn = await this.connFor(ctx);
    await this.seen(ctx);
    const payload = dto.payload ?? {};
    const args: BridgeEventArgs = {
      accountId: ctx.accountId,
      businessId: ctx.businessId,
      branchId: ctx.branchId,
      bridgeTerminalId: ctx.terminalId,
      payload,
      at: new Date(),
    };
    switch (dto.type) {
      case 'BELL_PRESS': {
        const code = String(payload.code ?? payload.buttonId ?? '').trim().slice(0, 100);
        if (!code && !bellPressHandler) return { type: dto.type, ok: false, errorCode: 'BAD_READING', error: 'Zil kodu boş.' };
        try {
          const data = bellPressHandler ? await bellPressHandler(args) : await fakeWaiterBell.press(ctx.accountId, ctx.branchId, code);
          if (data === null) return { type: dto.type, ok: false, errorCode: 'UNKNOWN_BUTTON', error: `Tanımsız zil: ${code}.` };
          return { type: dto.type, ok: true, data: data ?? null };
        } catch (e) {
          const body = (e as { getResponse?: () => unknown }).getResponse?.() as { code?: string; message?: string } | undefined;
          if (!body) return { type: dto.type, ok: false, errorCode: 'UNSUPPORTED', error: 'Masa zili bu sunucuda tanımlı değil.' };
          return { type: dto.type, ok: false, errorCode: body.code ?? 'DRIVER_ERROR', error: body.message ?? (e as Error).message };
        }
      }
      case 'SCALE': {
        const weightKg = Number(payload.weightKg);
        if (!Number.isFinite(weightKg) || weightKg < 0 || weightKg > 1000)
          return {
            type: dto.type,
            ok: false,
            errorCode: 'BAD_READING',
            error: 'Geçersiz tartı okuması.',
          };
        this.registry.lastScale.set(conn.terminalId, {
          weightKg,
          stable: payload.stable === true,
          at: args.at.toISOString(),
          bridgeTerminalId: conn.terminalId,
        });
        return { type: dto.type, ok: true };
      }
      case 'BARCODE': {
        const code = typeof payload.code === 'string' ? payload.code.trim().slice(0, 100) : '';
        if (!code)
          return {
            type: dto.type,
            ok: false,
            errorCode: 'BAD_READING',
            error: 'Barkod boş.',
          };
        if (!barcodeHandler) return { type: dto.type, ok: true, forwarded: false };
        await barcodeHandler({ ...args, payload: { ...payload, code } });
        return { type: dto.type, ok: true, forwarded: true };
      }
      default:
        return {
          type: dto.type,
          ok: false,
          errorCode: 'UNSUPPORTED',
          error: `Bilinmeyen olay türü: ${dto.type}.`,
        };
    }
  }

  /** Köprünün canlı akışı açıldı/kapandı. */
  async connected(ctx: TerminalCtx) {
    await this.seen(ctx, null);
    try {
      await this.queue.onBridgeConnected(ctx.accountId, ctx.branchId, ctx.terminalId, ctx.pairedAt);
    } catch (e) {
      this.logger.error(`Köprü bağlanınca bekleyen işler gönderilemedi: ${(e as Error).message}`);
    }
  }
}
