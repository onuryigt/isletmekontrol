/**
 * Olayın alıcıya gönderimi: imza, adres denetimi ve tek HTTPS isteği.
 *
 * Alan adı her denemede yeniden çözülür ve yalnız herkese açık çıkan adrese, o adresin
 * kendisine bağlanılır; ad sonradan iç ağa çevrilse de istek oraya gidemez. Yönlendirme
 * izlenmez. Alıcının yanıt gövdesi okunmaz ve saklanmaz.
 */
import { BadRequestException, Injectable } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';

import { isDemoEnvironment } from '../common/demo-egress';
import { publicAddress, validHostname } from '../platform/public-address';

export const WEBHOOK_TIMEOUT_MS = 10_000;
export const WEBHOOK_SECRET_PREFIX = 'whsec_';

export type WebhookError = 'ADDRESS' | 'TIMEOUT' | 'CONNECTION' | 'TLS' | 'REDIRECT' | 'HTTP_STATUS' | 'SECRET' | 'OUTBOUND_CLOSED';
export interface SendResult {
  ok: boolean;
  /** Alıcının HTTP durumu; bağlantı kurulamadıysa null. */
  status: number | null;
  error: WebhookError | null;
  durationMs: number;
}

export const newWebhookSecret = () => WEBHOOK_SECRET_PREFIX + randomBytes(32).toString('base64url');

/** `t=<saniye>,v1=<özet>[,v1=<eski anahtarla özet>]`; özet `<saniye>.<gövde>` üstünden HMAC-SHA256'dır. */
export function signatureHeader(secrets: string[], body: string, at: Date): string {
  const t = Math.floor(at.getTime() / 1000);
  return [`t=${t}`, ...secrets.map((s) => `v1=${createHmac('sha256', s).update(`${t}.${body}`).digest('hex')}`)].join(',');
}

/** Kaydedilecek adres: HTTPS, herkese açık alan adı, 443 ya da 8443. IP adresi ve iç ağ adları alınmaz. */
export function webhookUrl(value: string): string {
  const url = URL.canParse(value.trim()) ? new URL(value.trim()) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || !['', '8443'].includes(url.port) || !validHostname(url.hostname) || url.href.length > 500) {
    throw new BadRequestException({ statusCode: 400, code: 'WEBHOOK_URL', message: 'Adres https:// ile başlayan, herkese açık bir alan adı olmalı. IP adresi, iç ağ adı, kullanıcı adı ve 443 ile 8443 dışında bağlantı noktası kabul edilmez.' });
  }
  return url.href;
}

const failureOf = (e: unknown): WebhookError => {
  const err = e as { name?: string; code?: unknown };
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || err?.code === 'ETIMEDOUT') return 'TIMEOUT';
  if (typeof err?.code === 'string' && /CERT|TLS|SSL|SIGNATURE|EPROTO/.test(err.code)) return 'TLS';
  return 'CONNECTION';
};

export interface Target {
  address: string;
  family: 4 | 6;
  port: number;
  secure: boolean;
}

@Injectable()
export class WebhookTransport {
  /** Deneme kurulumunda dışarı gönderim kapalıdır. */
  get outboundOpen() {
    return !isDemoEnvironment();
  }

  protected async target(url: URL): Promise<Target> {
    return { ...(await publicAddress(url.hostname)), port: Number(url.port || 443), secure: true };
  }

  async post(address: string, body: string, headers: Record<string, string>): Promise<SendResult> {
    const started = Date.now();
    const done = (status: number | null, error: WebhookError | null): SendResult => ({ ok: !error, status, error, durationMs: Date.now() - started });
    if (!this.outboundOpen) return done(null, 'OUTBOUND_CLOSED');
    const url = new URL(address);
    let to: Target;
    try {
      to = await this.target(url);
    } catch {
      return done(null, 'ADDRESS');
    }
    return new Promise((resolve) => {
      const req = (to.secure ? https : http).request(
        {
          method: 'POST', hostname: to.address, family: to.family, port: to.port, path: url.pathname + url.search, agent: false,
          signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
          ...(to.secure ? { servername: url.hostname, rejectUnauthorized: true, minVersion: 'TLSv1.2' as const } : {}),
          headers: { ...headers, Host: url.host, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(Buffer.byteLength(body)), 'User-Agent': 'RoofPOS-Webhook/1' },
        },
        (res) => {
          res.on('error', () => undefined);
          res.destroy();
          const status = res.statusCode ?? 0;
          resolve(done(status, status >= 200 && status < 300 ? null : status >= 300 && status < 400 ? 'REDIRECT' : 'HTTP_STATUS'));
        },
      );
      req.on('error', (e) => resolve(done(null, failureOf(e))));
      req.end(body);
    });
  }
}
