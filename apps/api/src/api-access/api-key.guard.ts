/**
 * Veri API'si anahtarı (52. aşama): `/v1/...` uçları oturumla değil hesap
 * düzeyindeki anahtarla çağrılır.
 *
 *   Authorization: Bearer ika_..., ikr_... veya ikpos_...
 *
 * Anahtar veritabanında yalnızca SHA-256 özetiyle durur; özet, hesap
 * bağlamı olmadan çalışan dar bir SECURITY DEFINER fonksiyonuyla çözülür,
 * sonraki her şey o hesabın bağlamında (RLS) yapılır.
 *
 * Her istek (kabul ya da ret) anahtarın istek kaydına yol, durum, süre ve
 * ret nedeniyle yazılır; gövde saklanmaz. Günlük sayaçlar ayrı tabloda
 * süresiz tutulur, satır ayrıntısı 90 gün.
 */
import { operatingSettings } from '../platform/operating-settings';
import {
  CallHandler,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NestInterceptor,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { catchError, Observable, throwError } from 'rxjs';

import { effectiveAccountState } from '../billing/account-state';
import { MemoryRateLimiter, NoopRateLimiter, RateLimiter } from '../common/rate-limit';
import { PrismaService, Tx } from '../db/prisma.service';
import { isModuleEnabled } from '../modules/module-state';
import { loggedPath } from '../observability/adres-maskesi';
import { describeError } from '../pos-hub/source-events';
import { hashApiKey } from '../sales/sources.service';
import { type ApiDataGroup, EXPLICIT_DATA_GROUPS } from './api-access.dto';

export const DATA_API_KEY_PREFIX = 'ika_';
// Eski sunucular tanımadıkları kapsamı READ sayıyordu. Ayrı ön ek sayesinde
// kademeli dağıtımda veya sürüm geri alındığında bu anahtarları reddederler.
export const POS_READ_PREFIX = 'ikpos_';
// Veri grubu ayrı verilen anahtarlar: aynı nedenle, grubu tanımayan eski sunucu bunları reddeder.
export const GROUPED_KEY_PREFIX = 'ikr_';
const KEY_PREFIXES = [DATA_API_KEY_PREFIX, POS_READ_PREFIX, GROUPED_KEY_PREFIX];
export const POS_READ_ROUTE = Symbol('POS_READ_ROUTE');
export const API_RATE_LIMITER = Symbol('API_RATE_LIMITER');

const DATA_GROUP = Symbol('API_DATA_GROUP');
/**
 * Ucun verdiği veri grubu; `ANY` her anahtara açıktır. İşaretsiz uç, grubu ayrı verilen
 * anahtara kapalıdır: yeni uç eklenince bu anahtarların kapsamı kendiliğinden genişlemez.
 * Katalog grupları, grubu boş (ayrım gelmeden önceki) anahtara da kapalıdır.
 */
export const ApiData = (group: ApiDataGroup | 'ANY') => SetMetadata(DATA_GROUP, group);

export const keyPrefixFor = (scope: string, grouped: boolean) => (scope === 'POS_READ' ? POS_READ_PREFIX : grouped ? GROUPED_KEY_PREFIX : DATA_API_KEY_PREFIX);

export function newDataApiKey(prefix = DATA_API_KEY_PREFIX): string {
  return prefix + randomBytes(32).toString('base64url');
}

/** Dakikada en çok istek (anahtar başına). `API_RATE_LIMIT_PER_MIN=0` sınırı kapatır. */
export function apiRateLimitPerMinute(env?: NodeJS.ProcessEnv): number {
  const value = operatingSettings()?.apiPerMinute;
  if (env === undefined && value !== undefined) return value;
  env ??= process.env;
  const n = Number(env.API_RATE_LIMIT_PER_MIN ?? 120);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 120;
}

export function apiRateLimiterFromEnv(env: NodeJS.ProcessEnv = process.env): RateLimiter {
  return apiRateLimitPerMinute(env) === 0 ? new NoopRateLimiter() : new MemoryRateLimiter();
}

export interface ApiKeyContext {
  keyId: string;
  /** Yenileme zincirinin ilk anahtarı; yenilenmemişse kendisi. Yalnız tekrar koruması ve sayaç içindir, yetki vermez. */
  rootKeyId: string;
  accountId: string;
  prefix: string;
  scope: 'READ' | 'READ_WRITE' | 'POS_READ';
  /** Boş: bütün şubeler. */
  branchIds: string[];
  /** Boş: katalog dışında bütün veri grupları. */
  dataGroups: string[];
  /** Hesap salt okunur (deneme ya da abonelik bitmiş): okuma serbest, yazma kapalı. */
  readOnly: boolean;
}

interface ResolvedRow {
  key_id: string;
  account_id: string;
  scope: string;
  branch_ids: string[] | null;
  prefix: string;
  expires_at: Date | null;
  revoked_at: Date | null;
}

type ApiRequest = Request & { apiKey?: ApiKeyContext };

const deny = (status: number, code: string, message: string) => new HttpException({ statusCode: status, code, message }, status);

async function rootOf(tx: Tx, accountId: string, keyId: string): Promise<string> {
  const [root] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    WITH RECURSIVE chain AS (
      SELECT id, rotated_from_id FROM api_keys WHERE account_id = ${accountId}::uuid AND id = ${keyId}::uuid
      UNION SELECT k.id, k.rotated_from_id FROM api_keys k JOIN chain c ON k.id = c.rotated_from_id WHERE k.account_id = ${accountId}::uuid
    )
    SELECT id FROM chain WHERE rotated_from_id IS NULL`);
  return root?.id ?? keyId;
}

/** İstanbul saatine göre gün (günlük sayaç için). */
export function usageDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** İstanbul'da gün bitimine kalan saniye (günlük tavanın Retry-After değeri). */
export function secondsToIstanbulMidnight(now = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const elapsed = n('hour') * 3600 + n('minute') * 60 + n('second');
  return Math.max(1, 86_400 - elapsed);
}

/** İstek kaydını ve günlük sayacı yazar; yanıt gittikten sonra çalışır. */
@Injectable()
export class ApiUsageRecorder {
  private readonly logger = new Logger('ApiAccess');
  private readonly pending = new Set<Promise<void>>();

  constructor(private readonly db: PrismaService) {}

  record(key: { keyId: string; accountId: string }, r: { method: string; path: string; status: number; durationMs: number; reason: string | null; watched?: string | null }) {
    const isWrite = r.method !== 'GET' && r.method !== 'HEAD';
    const ok = r.status < 400;
    const day = usageDay();
    const p = this.db
      .run({ accountId: key.accountId }, async (tx) => {
        await tx.apiRequestLog.create({
          data: {
            accountId: key.accountId,
            keyId: key.keyId,
            method: r.method,
            path: r.path.slice(0, 300),
            status: r.status,
            durationMs: Math.max(0, Math.round(r.durationMs)),
            reason: ok ? (r.watched ?? null) : (r.reason ?? 'ERROR').slice(0, 40),
            isWrite,
          },
        });
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO api_usage_daily (id, account_id, key_id, day, requests, rejected, writes)
          VALUES (${randomUUID()}::uuid, ${key.accountId}::uuid, ${key.keyId}::uuid, ${day}::date, 1, ${ok ? 0 : 1}, ${isWrite && ok ? 1 : 0})
          ON CONFLICT (key_id, day) DO UPDATE SET
            requests = api_usage_daily.requests + 1,
            rejected = api_usage_daily.rejected + EXCLUDED.rejected,
            writes = api_usage_daily.writes + EXCLUDED.writes`);
        await tx.$executeRaw(Prisma.sql`
          UPDATE api_keys SET last_used_at = now()
          WHERE id = ${key.keyId}::uuid AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`);
      })
      .catch((e: Error) => this.logger.warn(`API istek kaydı yazılamadı: ${e.message}`))
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  /** Bekleyen kayıtların bitmesini bekler (testler ve kapanış için). */
  async flush() {
    while (this.pending.size) await Promise.all([...this.pending]);
  }
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly db: PrismaService,
    private readonly recorder: ApiUsageRecorder,
    @Inject(API_RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const http = ctx.switchToHttp();
    const req = http.getRequest<ApiRequest>();
    const res = http.getResponse<Response>();
    const started = Date.now();
    const raw = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? null;
    if (!raw || !KEY_PREFIXES.some((p) => raw.startsWith(p)) || raw.length > 200) {
      throw new UnauthorizedException({ statusCode: 401, code: 'KEY_INVALID', message: 'Geçersiz API anahtarı. Authorization: Bearer başlığı gerekli.' });
    }
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<ResolvedRow[]>(Prisma.sql`SELECT key_id, account_id, scope, branch_ids, prefix, expires_at, revoked_at FROM api_key_resolve(${hashApiKey(raw)})`),
    );
    const row = rows[0];
    if (!row) throw new UnauthorizedException({ statusCode: 401, code: 'KEY_INVALID', message: 'Geçersiz API anahtarı.' });

    // Bundan sonra her yanıt (ret dahil) anahtarın kaydına düşer.
    res.locals.apiReason = null;
    res.locals.apiWatched = null;
    res.on('finish', () => {
      this.recorder.record(
        { keyId: row.key_id, accountId: row.account_id },
        { method: req.method, path: loggedPath(req.originalUrl ?? req.url), status: res.statusCode, durationMs: Date.now() - started, reason: res.locals.apiReason ?? null, watched: res.locals.apiWatched ?? null },
      );
    });
    const fail = (status: number, code: string, message: string) => {
      res.locals.apiReason = code;
      return deny(status, code, message);
    };

    if (row.revoked_at) throw fail(401, 'KEY_REVOKED', 'Bu API anahtarı iptal edilmiş.');
    if (row.expires_at && row.expires_at.getTime() <= Date.now()) throw fail(401, 'KEY_EXPIRED', 'Bu API anahtarının süresi dolmuş.');

    const state = await this.db.run({ accountId: row.account_id }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: row.account_id } });
      if (!account) return null;
      const key = await tx.apiKey.findUnique({ where: { id: row.key_id }, select: { dailyLimit: true, monitorUntil: true, dataGroups: true, rotatedFromId: true } });
      let usedToday = 0;
      if (key?.dailyLimit) {
        const u = await tx.apiUsageDaily.findUnique({ where: { keyId_day: { keyId: row.key_id, day: new Date(`${usageDay()}T00:00:00Z`) } } });
        usedToday = u ? u.requests - u.rejected : 0;
      }
      return {
        status: effectiveAccountState(account).status,
        module: await isModuleEnabled(tx, 'API_ACCESS'),
        dailyLimit: key?.dailyLimit ?? null,
        monitoring: !!key?.monitorUntil && key.monitorUntil.getTime() > Date.now(),
        dataGroups: key?.dataGroups ?? [],
        rootKeyId: key?.rotatedFromId ? await rootOf(tx, row.account_id, row.key_id) : row.key_id,
        usedToday,
      };
    });
    if (!state) throw fail(401, 'KEY_INVALID', 'Geçersiz API anahtarı.');
    if (state.status === 'SUSPENDED') throw fail(403, 'ACCOUNT_SUSPENDED', 'Hesap askıya alınmış; API kapalı.');
    if (!state.module) throw fail(403, 'MODULE_DISABLED', "Veri API'si modülü kapalı. Hesap sahibi Ayarlar > Modüller'den açabilir.");

    const limit = apiRateLimitPerMinute();
    if (limit > 0) {
      const hit = this.limiter.hit(`api-key:${row.key_id}`, limit, 60_000);
      if (!hit.allowed) {
        res.setHeader('Retry-After', String(hit.retryAfterSec));
        throw fail(429, 'RATE_LIMIT', `Dakikada en çok ${limit} istek gönderilebilir. ${hit.retryAfterSec} saniye sonra yeniden deneyin.`);
      }
    }

    const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
    // İzleme kipi: yalnız okuma isteğinde günlük tavanı ve kapalı veri grubunu geçirir, nedeni kayda yazar.
    // Yazma, ayrıca izin isteyen veri, şube, iptal, süre ve dakikalık sınır her zaman engellenir.
    const watch = (code: string) => {
      if (!state.monitoring || isWrite) return false;
      res.locals.apiWatched = code;
      return true;
    };

    // Hesap sahibinin anahtara koyduğu günlük tavan: kabul edilen istek sayısı
    // (İstanbul günü) tavana ulaşınca gün bitene kadar 429.
    if (state.dailyLimit !== null && state.usedToday >= state.dailyLimit && !watch('DAILY_LIMIT')) {
      const retry = secondsToIstanbulMidnight();
      res.setHeader('Retry-After', String(retry));
      throw fail(429, 'DAILY_LIMIT', `Bu anahtarın günlük ${state.dailyLimit} istek tavanı doldu. Sayaç gece yarısı (İstanbul saati) sıfırlanır.`);
    }

    // Anahtarların kapsamı yeni uç eklendiğinde kendiliğinden genişlemez.
    const posRoute = Reflect.getMetadata(POS_READ_ROUTE, ctx.getClass()) === true;
    if (posRoute ? row.scope !== 'POS_READ' : row.scope !== 'READ' && row.scope !== 'READ_WRITE') {
      throw fail(403, 'SCOPE', 'Anahtar bu veri grubuna erişemez.');
    }
    if (posRoute && !row.branch_ids?.length) throw fail(403, 'BRANCH_SCOPE', 'Şube yetkisi gerekli.');
    const group = Reflect.getMetadata(DATA_GROUP, ctx.getHandler()) as string | undefined;
    if (state.dataGroups.length || (group && EXPLICIT_DATA_GROUPS.includes(group))) {
      const granted = !!group && (state.dataGroups.includes(group) || (group === 'CATALOG' && state.dataGroups.includes('CATALOG_WRITE')));
      const open = group === 'ANY' || granted || (!!group && !EXPLICIT_DATA_GROUPS.includes(group) && watch('SCOPE'));
      if (!open) throw fail(403, 'SCOPE', 'Anahtar bu veri grubuna erişemez.');
    }
    if (isWrite && row.scope !== 'READ_WRITE') throw fail(403, 'SCOPE', 'Bu anahtar yalnızca okuma yetkili; yazma için "okuma ve yazma" anahtarı gerekli.');
    const readOnly = state.status !== 'TRIAL' && state.status !== 'ACTIVE';
    if (isWrite && readOnly) throw fail(403, 'ACCOUNT_READ_ONLY', 'Hesap salt okunur; API ile kayıt yazılamaz.');

    req.apiKey = {
      keyId: row.key_id,
      rootKeyId: state.rootKeyId,
      accountId: row.account_id,
      prefix: row.prefix,
      scope: posRoute ? 'POS_READ' : row.scope === 'READ_WRITE' ? 'READ_WRITE' : 'READ',
      branchIds: row.branch_ids ?? [],
      dataGroups: state.dataGroups,
      readOnly,
    };
    return true;
  }
}

/** Uçtan dönen hatanın kodunu istek kaydına not eder. */
@Injectable()
export class ApiReasonInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = ctx.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      catchError((e: unknown) => {
        res.locals.apiReason = e instanceof HttpException ? describeError(e).code : 'SERVER_ERROR';
        return throwError(() => e);
      }),
    );
  }
}

/** Uçlarda: anahtarın şube kapsamı. */
export function assertBranchInScope(key: ApiKeyContext, branchId: string) {
  if (key.branchIds.length && !key.branchIds.includes(branchId)) {
    throw new ForbiddenException({ statusCode: 403, code: 'BRANCH_SCOPE', message: 'Bu anahtar bu şubenin verisine erişemez.' });
  }
}
