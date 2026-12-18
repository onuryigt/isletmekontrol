import { BadRequestException } from '@nestjs/common';
import https from 'node:https';
import { publicAddress, validHostname } from './public-address';

// Validate the raw string before URL canonicalization can remove credentials,
// dot segments, empty query strings or other ambiguous URL components.
export function normalizeBaseUrl(raw: string): string {
  const parts = typeof raw === 'string' && raw.length <= 512 &&
    /^https:\/\/([a-z0-9.-]+)(?::443)?((?:\/[a-z0-9_~-][a-z0-9_.~-]*)*)\/?$/i.exec(raw);
  if (!parts || !validHostname(parts[1]) || /(?:sk-|AIza|AQ\.)[a-z0-9_-]{15,}/i.test(raw)) {
    throw new BadRequestException('Genel ağdan erişilebilen, anahtar içermeyen bir HTTPS adresi girin.');
  }
  return 'https://' + parts[1].toLowerCase() + parts[2];
}

type Result = { status: number; data: unknown };

export async function compatibleRequest(baseUrl: string, key: string, path: string, body?: unknown): Promise<Result> {
  const post = body !== undefined;
  const modelPath = /^\/models\/[a-z0-9](?:[a-z0-9_.:-]|%3a)*(?:(?:\/|%2f)[a-z0-9](?:[a-z0-9_.:-]|%3a)*)*$/i;
  if (post ? path !== '/chat/completions' : !modelPath.test(path) || path.length > 256)
    throw new BadRequestException('Model yolu geçersiz.');
  const url = new URL(normalizeBaseUrl(baseUrl) + path);
  if (!/^[!-~]{1,512}$/.test(key) || url.href.includes(key))
    throw new BadRequestException('Anahtarı kontrol edin.');
  try {
    const started = Date.now();
    const { address, family } = await publicAddress(url.hostname);
    const remaining = (post ? 75000 : 6000) - (Date.now() - started);
    if (remaining <= 0) throw new Error();
    const payload = post ? JSON.stringify(body) : undefined;
    return await new Promise<Result>((resolve, reject) => {
      // Connect directly to the checked IP. The original hostname remains the
      // TLS certificate identity and HTTP authority. Never follow redirects.
      const req = https.request({
        hostname: address, family, port: 443, agent: false, servername: url.hostname,
        rejectUnauthorized: true, minVersion: 'TLSv1.2', signal: AbortSignal.timeout(remaining),
        method: post ? 'POST' : 'GET', path: url.pathname,
        headers: {
          Host: url.hostname, Accept: 'application/json', Authorization: 'Bearer ' + key,
          ...(payload !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      }, res => {
        res.on('error', reject);
        res.on('aborted', () => reject(new Error()));
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          resolve({ status, data: null });
          res.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        const limit = post ? 2 * 1024 * 1024 : 128 * 1024;
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) {
            resolve({ status, data: null });
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          let data: unknown = null;
          try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* invalid response */ }
          resolve({ status, data });
        });
      });
      req.on('error', reject);
      req.end(payload);
    });
  } catch {
    throw new Error('Yapay zekâ sağlayıcısına bağlanılamadı.');
  }
}
