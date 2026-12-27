/**
 * Basit istek sınırı (kaba kuvvet ve kötüye kullanım için).
 *
 * Uçlar `@RateLimit(...)` ile işaretlenir; her kural bir anahtar (IP,
 * e-posta, kullanıcı) ve bir zaman penceresi başına en fazla deneme sayısı
 * verir. Varsayılan sayaç bellekte tutulur: tek sunucu için yeterli. Birden
 * fazla sunucu çalışınca `RateLimiter` arayüzünü paylaşılan bir depoyla
 * (ör. Redis) uygulayan bir sınıf bağlanmalı.
 *
 * `RATE_LIMIT_ENABLED=false` ile kapatılır (yalnızca geliştirme için).
 */
import { CanActivate, ExecutionContext, HttpException, HttpStatus, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { tmsg } from '../i18n/msg';

export const RATE_LIMIT_KEY = 'rateLimit:rules';
export const RATE_LIMITER = Symbol('RATE_LIMITER');

export type RateKey = 'ip' | 'email' | 'user' | 'phone';

export interface RateRule {
  /** Sayaç adı: aynı adı kullanan uçlar aynı sayacı paylaşır. */
  name: string;
  limit: number;
  windowSec: number;
  by: RateKey[];
}

export const RateLimit = (...rules: RateRule[]) => SetMetadata(RATE_LIMIT_KEY, rules);

export interface RateLimiter {
  remaining?(key: string, limit: number, now?: number): number;
  /** Bir deneme sayar. İzin yoksa kaç saniye sonra yeniden denenebileceğini döner. */
  hit(key: string, limit: number, windowMs: number, now?: number): { allowed: boolean; retryAfterSec: number };
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  hit(key: string, limit: number, windowMs: number, now = Date.now()) {
    let b = this.buckets.get(key);
    if (!b || b.resetAt <= now) {
      if (this.buckets.size > 50_000) this.sweep(now);
      b = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, b);
    }
    b.count += 1;
    if (b.count > limit) return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
    return { allowed: true, retryAfterSec: 0 };
  }

  /** Kalan hakkı okurken pencere açılmaz ve sayaç ilerlemez. */
  remaining(key: string, limit: number, now = Date.now()) {
    const b = this.buckets.get(key);
    return b && now < b.resetAt ? Math.max(0, limit - b.count) : limit;
  }

  private sweep(now: number) {
    for (const [k, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(k);
  }
}

export class NoopRateLimiter implements RateLimiter {
  hit() {
    return { allowed: true, retryAfterSec: 0 };
  }
}

export function rateLimiterFromEnv(env: NodeJS.ProcessEnv = process.env): RateLimiter {
  return env.RATE_LIMIT_ENABLED === 'false' ? new NoopRateLimiter() : new MemoryRateLimiter();
}

/** Kişisel veri sayaç anahtarında açık durmasın. */
const digest = (v: string) => createHash('sha256').update(v).digest('hex').slice(0, 24);

type Req = { ip?: string; body?: Record<string, unknown>; userId?: string };

/** Bir kural için sayaç anahtarı. Gerekli parça yoksa (ör. e-posta gönderilmemiş) kural atlanır. */
export function ruleKey(rule: RateRule, req: Req): string | null {
  const parts: string[] = [rule.name];
  for (const k of rule.by) {
    if (k === 'ip') parts.push(`ip:${req.ip ?? 'unknown'}`);
    if (k === 'email') {
      const e = req.body?.email;
      if (typeof e !== 'string' || !e.trim()) return null;
      parts.push(`e:${digest(e.trim().toLocaleLowerCase('tr'))}`);
    }
    if (k === 'phone') {
      const p = req.body?.phone;
      if (typeof p !== 'string' || !p.trim()) return null;
      // Aynı numaranın farklı yazımları aynı sayacı kullanır.
      let d = p.replace(/\D/g, '');
      if (d.startsWith('00')) d = d.slice(2);
      if (d.length === 11 && d.startsWith('0')) d = `90${d.slice(1)}`;
      else if (d.length === 10 && d.startsWith('5')) d = `90${d}`;
      parts.push(`p:${digest(d)}`);
    }
    if (k === 'user') {
      if (!req.userId) return null;
      parts.push(`u:${req.userId}`);
    }
  }
  return parts.join('|');
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const rules = this.reflector.getAllAndOverride<RateRule[] | undefined>(RATE_LIMIT_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!rules?.length) return true;
    const http = ctx.switchToHttp();
    const req = http.getRequest<Req>();
    let wait = 0;
    for (const rule of rules) {
      const key = ruleKey(rule, req);
      if (!key) continue;
      const r = this.limiter.hit(key, rule.limit, rule.windowSec * 1000);
      if (!r.allowed) wait = Math.max(wait, r.retryAfterSec);
    }
    if (wait > 0) {
      http.getResponse<{ setHeader: (k: string, v: string) => void }>().setHeader('Retry-After', String(wait));
      const minutes = Math.ceil(wait / 60);
      throw new HttpException(
        { statusCode: 429, message: tmsg('Çok fazla deneme yapıldı. {dakika} dakika sonra yeniden deneyin.', { dakika: minutes }), retryAfterSec: wait },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}

const MIN = 60;
const HOUR = 3600;

/** Uçların kuralları tek yerde. */
export const LIMITS = {
  signup: [{ name: 'signup', limit: 10, windowSec: HOUR, by: ['ip'] }],
  login: [
    { name: 'login-ip', limit: 50, windowSec: 15 * MIN, by: ['ip'] },
    { name: 'login', limit: 10, windowSec: 15 * MIN, by: ['ip', 'email'] },
  ],
  passwordForgot: [
    { name: 'forgot-ip', limit: 20, windowSec: HOUR, by: ['ip'] },
    { name: 'forgot', limit: 5, windowSec: HOUR, by: ['ip', 'email'] },
  ],
  passwordResetCheck: [{ name: 'reset-check', limit: 30, windowSec: 15 * MIN, by: ['ip'] }],
  passwordReset: [{ name: 'reset', limit: 10, windowSec: 15 * MIN, by: ['ip'] }],
  /** u-merkez G10: giriş ikinci adımı; asıl hatalı kod sınırı serviste (kişi başına 15 dk'da 5). */
  loginTwoFactor: [{ name: 'login-2fa', limit: 30, windowSec: 15 * MIN, by: ['ip'] }],
  /** Oturum yenileme: web en sık 5 dakikada bir ister; birden çok sekme için pay bırakır. */
  sessionRenew: [{ name: 'session-renew', limit: 60, windowSec: 15 * MIN, by: ['ip', 'user'] }],
  /** Asıl gönderim sınırı serviste (60 sn ara, saatte 5); bu kaba kuvvete karşı. */
  emailVerificationSend: [{ name: 'verify-send', limit: 10, windowSec: HOUR, by: ['ip', 'user'] }],
  emailVerificationCode: [{ name: 'verify-code', limit: 20, windowSec: 15 * MIN, by: ['ip', 'user'] }],
  emailVerificationLink: [{ name: 'verify-link', limit: 20, windowSec: 15 * MIN, by: ['ip'] }],
  invitationPreview: [{ name: 'invite-preview', limit: 30, windowSec: 15 * MIN, by: ['ip'] }],
  invitationAccept: [{ name: 'invite-accept', limit: 10, windowSec: 15 * MIN, by: ['ip'] }],
  /** Telefona bağlama: üretme kişi başına, kullanma ağ başına; parola denemesini ayrıca bağlantının kendisi sınırlar. */
  phoneLinkCreate: [{ name: 'phone-link-create', limit: 60, windowSec: HOUR, by: ['user'] }],
  phoneLinkUse: [{ name: 'phone-link-use', limit: 20, windowSec: 15 * MIN, by: ['ip'] }],
  /** Personelin gözünden görmeyi başlatma. */
  memberView: [{ name: 'member-view', limit: 60, windowSec: HOUR, by: ['user'] }],
  /** Parola soran hassas işlemler (hesap kapatma, kişisel hesabı silme). */
  passwordConfirm: [{ name: 'password-confirm', limit: 5, windowSec: 15 * MIN, by: ['ip', 'user'] }],
  /** Kasa bağlantısı: kasa programları sık gönderir, sınır kötüye kullanıma karşı. */
  salesPush: [{ name: 'sales-push', limit: 600, windowSec: 15 * MIN, by: ['ip'] }],
  /** SMS doğrulama kodu: asıl sınır serviste (numara, IP, kişi, günlük toplam); bu kaba kuvvete karşı. */
  phoneCodeSend: [
    { name: 'phone-code-ip', limit: 10, windowSec: HOUR, by: ['ip'] },
    { name: 'phone-code', limit: 5, windowSec: HOUR, by: ['ip', 'phone'] },
  ],
  myPhoneCodeSend: [{ name: 'my-phone-code', limit: 10, windowSec: HOUR, by: ['ip', 'user'] }],
  /** Telefon değişikliği (kod denemesi dahil). */
  phoneChange: [{ name: 'phone-change', limit: 10, windowSec: 15 * MIN, by: ['ip', 'user'] }],
  /** Platform yöneticisinin 2FA kodu ve parola onayı: kaba kuvvete karşı. */
  platformCode: [{ name: 'platform-code', limit: 10, windowSec: 15 * MIN, by: ['ip', 'user'] }],
  /** Kiosk eşleştirme kodu (8 karakter): kaba kuvvete karşı sıkı. */
  kioskPair: [{ name: 'kiosk-pair', limit: 20, windowSec: 15 * MIN, by: ['ip'] }],
  /** Kiosk her 20 sn'de yeni QR ister; aynı ağda birden çok kiosk olabilir. */
  kioskQr: [{ name: 'kiosk-qr', limit: 900, windowSec: 15 * MIN, by: ['ip'] }],
  /** Kasa personeli ekleme: yanıt, PIN'in şubede kullanıldığını söyler; deneme sayısı sınırlı kalsın. */
  tillStaffCreate: [{ name: 'till-staff-create', limit: 60, windowSec: HOUR, by: ['user'] }],
  /** PIN verme (yönetici ve kişinin kendisi): her istek şubedeki PIN'lerle tek tek karşılaştırma yapar. */
  staffPinSet: [{ name: 'staff-pin-set', limit: 120, windowSec: HOUR, by: ['user'] }],
  /** Personelin QR okutması: şubede herkes aynı ağdan gelir, sınır kişi başına. */
  qrScan: [{ name: 'qr-scan', limit: 30, windowSec: 15 * MIN, by: ['ip', 'user'] }],
} satisfies Record<string, RateRule[]>;
