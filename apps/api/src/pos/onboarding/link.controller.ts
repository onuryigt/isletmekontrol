import { BadRequestException, Body, Controller, Header, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsString, Length } from 'class-validator';
import { resolve4 } from 'node:dns/promises';
import { get, type RequestOptions } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { RateLimit } from '../../common/rate-limit';
import { PrismaService } from '../../db/prisma.service';
import { adminScope } from '../delivery/settings';

const denied = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24',
  '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/4', '240.0.0.0/4', '168.63.129.16/32',
]) {
  const [ip, bits] = cidr.split('/');
  denied.addSubnet(ip, Number(bits));
}

const inaccessible = () => new BadRequestException('Menü okunamadı. Giriş veya yönlendirme gerektirmeyen herkese açık HTTPS menü bağlantısı girin.');
const maxBytes = 512 * 1024;

export function fetchMenuHtml(options: RequestOptions) {
  return new Promise<string>((resolve, reject) => {
    const req = get(options, res => {
      const type = res.headers['content-type'] ?? '';
      if (res.statusCode !== 200 || !/^text\/html(?:;|$)/i.test(type) ||
          (res.headers['content-encoding'] ?? 'identity') !== 'identity' || Number(res.headers['content-length']) > maxBytes) {
        res.destroy();
        reject(inaccessible());
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          res.destroy();
          reject(inaccessible());
          return;
        }
        chunks.push(chunk);
      });
      res.on('error', () => reject(inaccessible()));
      res.on('end', () => {
        if (!res.complete) return reject(inaccessible());
        const encoding = /charset=["']?(?:iso-8859-9|windows-1254)/i.test(type) ? 'windows-1254' : 'utf-8';
        try { resolve(new TextDecoder(encoding, { fatal: true }).decode(Buffer.concat(chunks))); }
        catch { reject(inaccessible()); }
      });
    });
    req.on('error', () => reject(inaccessible()));
  });
}

const ignore = new Set(['head', 'script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'nav', 'footer', 'form', 'canvas']);
const block = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr', 'br', 'p', 'article', 'section', 'div']);
export function menuText(html: string) {
  // No JS execution or subresource requests. Keep text untrusted in downstream prompts.
  const pending: DefaultTreeAdapterTypes.Node[] = [parse(html)];
  const pieces: string[] = [];
  while (pending.length) {
    const node = pending.pop()!;
    if ('tagName' in node) {
      if (ignore.has(node.tagName) || node.attrs.some(a => a.name === 'hidden' ||
          (a.name === 'aria-hidden' && a.value === 'true') ||
          (a.name === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(a.value)))) continue;
      if (block.has(node.tagName)) pieces.push('\n');
    }
    if ('value' in node) pieces.push(node.value.replace(/\s+/g, ' ').trim());
    if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
    }
  }
  const text = pieces.join(' ').split('\n').map(line => line.replace(/ +/g, ' ').trim()).filter(Boolean).join('\n');
  if (!/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(text) || !/\d/.test(text)) {
    throw new BadRequestException('Sayfada ürün ve fiyat bilgisi bulunamadı. Menü metnini veya dosyasını kullanın.');
  }
  if (text.length > 30000) throw new BadRequestException('Menü çok uzun. Kategorileri ayrı ayrı aktarın.');
  return { text };
}

export async function readMenuLink(raw: string, resolveHost: (name: string) => Promise<string[]> = resolve4, download = fetchMenuHtml) {
  if (raw.length > 2048 || !URL.canParse(raw)) throw inaccessible();
  const u = new URL(raw);
  const host = u.hostname;
  if (u.protocol !== 'https:' || u.port || u.username || u.password || isIP(host) ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(host) || /\.(local|internal|localhost|onion)$/.test(host)) throw inaccessible();

  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const run = async () => {
      const addresses = await resolveHost(host);
      if (abort.signal.aborted || !addresses.length || addresses.some(a => isIP(a) !== 4 || denied.check(a))) throw inaccessible();
      // Pin the validated IP, but keep TLS identity and Host tied to the original public DNS name.
      return download({
        hostname: addresses[0], family: 4, port: 443, path: u.pathname + u.search, servername: host, agent: false,
        rejectUnauthorized: true, checkServerIdentity: (_, cert) => checkServerIdentity(host, cert),
        signal: abort.signal, headers: { Host: host, Accept: 'text/html', 'Accept-Encoding': 'identity' },
      });
    };
    const html = await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { abort.abort(); reject(inaccessible()); }, 6000);
      }),
    ]);
    return menuText(html);
  } catch (err) {
    if (err instanceof BadRequestException) throw err;
    throw inaccessible();
  } finally { clearTimeout(timer); }
}

class LinkDto {
  @IsString() @Length(1, 2048) url!: string;
}

@Controller('pos/onboarding/:branchId')
@RequirePermission('POS_MANAGE')
export class OnboardingLinkController {
  constructor(private db: PrismaService) {}
  @Post('link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'menu-link', limit: 6, windowSec: 60, by: ['user'] })
  async link(@CurrentAccess() access: Access, @Param('branchId', new ParseUUIDPipe()) id: string, @Body() body: LinkDto) {
    await this.db.run(access, tx => adminScope(tx, access, id));
    return readMenuLink(body.url);
  }
}
