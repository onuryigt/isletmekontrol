import { BadRequestException, Body, Controller, Header, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsString, Length } from 'class-validator';
import { resolve4 } from 'node:dns/promises';
import { get, type RequestOptions } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { brotliDecompress, gunzip } from 'node:zlib';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { isDemoEnvironment } from '../../common/demo-egress';
import { RateLimit } from '../../common/rate-limit';
import { PrismaService } from '../../db/prisma.service';
import { adminScope } from '../delivery/settings';
import { imageUrls, menuSheets } from './link-images';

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

const inaccessible = () => new BadRequestException(isDemoEnvironment()
  ? 'Bu kurulumda menü bağlantısı okunamaz. Menünün fotoğrafını veya metnini ekleyin.'
  : 'Menü okunamadı. Giriş gerektirmeyen herkese açık HTTPS menü bağlantısı girin.');
const notFound = () => new BadRequestException('Sayfada ürün ve fiyat bilgisi bulunamadı. Menünün ekran görüntüsünü veya metnini ekleyin.');
const pageBytes = 6 * 1024 * 1024;
const imageBytes = 12 * 1024 * 1024;
/** Bütün görsellerin toplamı; sunucunun belleğini tek istek doldurmasın. */
const totalBytes = 80 * 1024 * 1024;
const isImage = (type: string) => /^image\/(?:jpe?g|png|webp|gif|avif)(?:;|$)/i.test(type);

type Reply = { type: string; body: Buffer; location?: string };

export function fetchMenu(options: RequestOptions, limit: number) {
  return new Promise<Reply>((resolve, reject) => {
    const req = get(options, res => {
      const type = res.headers['content-type'] ?? '';
      const fail = () => { res.destroy(); reject(inaccessible()); };
      if ([301, 302, 303, 307, 308].includes(res.statusCode ?? 0) && res.headers.location) {
        res.destroy();
        resolve({ type, body: Buffer.alloc(0), location: res.headers.location });
        return;
      }
      if (res.statusCode !== 200 || !(/^text\/html(?:;|$)/i.test(type) || isImage(type)) ||
          Number(res.headers['content-length']) > limit) return fail();
      let bytes = 0;
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > limit) return fail();
        chunks.push(chunk);
      });
      res.on('error', () => reject(inaccessible()));
      res.on('end', () => {
        if (!res.complete) return reject(inaccessible());
        const raw = Buffer.concat(chunks);
        const encoding = (res.headers['content-encoding'] ?? 'identity').toLowerCase();
        // Açılmış boy da sınırlıdır: küçük bir yanıt belleği dolduramaz.
        const opened = (err: Error | null, body: Buffer) => err ? reject(inaccessible()) : resolve({ type, body });
        if (encoding === 'identity') opened(null, raw);
        else if (encoding === 'gzip') gunzip(raw, { maxOutputLength: limit }, opened);
        else if (encoding === 'br') brotliDecompress(raw, { maxOutputLength: limit }, opened);
        else reject(inaccessible());
      });
    });
    req.on('error', () => reject(inaccessible()));
  });
}

function decode({ type, body }: Reply) {
  const encoding = /charset=["']?(?:iso-8859-9|windows-1254)/i.test(type) ? 'windows-1254' : 'utf-8';
  try { return new TextDecoder(encoding, { fatal: true }).decode(body); }
  catch { throw inaccessible(); }
}

const ignore = new Set(['head', 'script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'nav', 'footer', 'form', 'canvas']);
const block = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr', 'br', 'p', 'article', 'section', 'div']);
/** "120 ₺", "₺120", "120,00 TL" ve satır sonundaki yalın fiyatlar. Telefon ve yıl tek başına menü sayılmaz. */
const priced = /(?:₺\s*\d|\d\s*(?:₺|TL\b))/gi;
const bare = /(?:^|\s)\d{2,4}(?:[.,]\d{2})?$/gm;

function plainText(root?: DefaultTreeAdapterTypes.Node): string {
  if (!root) return '';
  if ('value' in root) return root.value;
  return 'childNodes' in root ? root.childNodes.map(plainText).join(' ') : '';
}

export function readPage(html: string, base: string) {
  // No JS execution. Keep text untrusted in downstream prompts.
  const pending: { node: DefaultTreeAdapterTypes.Node; hidden: boolean; tab: string }[] = [{ node: parse(html), hidden: false, tab: '' }];
  const pieces: string[] = [];
  const elements: { el: DefaultTreeAdapterTypes.Element; tab: string }[] = [];
  const byId = new Map<string, DefaultTreeAdapterTypes.Element>();
  while (pending.length) {
    const { node, hidden: outer, tab: outerTab } = pending.pop()!;
    let hidden = outer;
    let tab = outerTab;
    if ('tagName' in node) {
      if (ignore.has(node.tagName)) continue;
      // Kategori sekmelerinden yalnız biri açıktır; kapalı sekmeler de menüdür. Diğer gizli yazı okunmaz,
      // gizli görsel ise alınır: kişi sayfaları göndermeden önce görür ve çıkarabilir.
      const panel = node.attrs.some(a => a.name === 'role' && a.value === 'tabpanel');
      if (panel) tab = node.attrs.find(a => a.name === 'aria-labelledby')?.value ?? '';
      const id = node.attrs.find(a => a.name === 'id')?.value;
      if (id && !byId.has(id)) byId.set(id, node);
      hidden ||= !panel && node.attrs.some(a => a.name === 'hidden' ||
        (a.name === 'aria-hidden' && a.value === 'true') ||
        (a.name === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(a.value)));
      elements.push({ el: node, tab });
      if (block.has(node.tagName)) pieces.push('\n');
    }
    if ('value' in node && !hidden) pieces.push(node.value.replace(/\s+/g, ' ').trim());
    if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push({ node: node.childNodes[i], hidden, tab });
    }
  }
  const text = pieces.join(' ').split('\n').map(line => line.replace(/ +/g, ' ').trim()).filter(Boolean).join('\n');
  const labelOf = (id: string) => plainText(byId.get(id)).replace(/\s+/g, ' ').trim().slice(0, 60);
  const images = imageUrls(elements.map(({ el, tab }) => ({ el, label: tab && labelOf(tab) })), base);
  const prices = Math.max(text.match(priced)?.length ?? 0, text.match(bare)?.length ?? 0);
  // Menüsü görsel olan sayfada da başlık, telefon ve adres yazısı bulunur; bunlar menü değildir.
  if (images.length && prices < 3) return { text: '', images };
  if (!/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(text) || !/\d/.test(text)) throw notFound();
  if (text.length > 30000) throw new BadRequestException('Menü çok uzun. Kategorileri ayrı ayrı aktarın.');
  return { text, images: [] };
}

type Resolver = (name: string) => Promise<string[]>;

/** Tek adres: her adımda (yönlendirme dahil) ad ve IP yeniden denetlenir. */
async function openLink(raw: string, limit: number, signal: AbortSignal, resolveHost: Resolver, download: typeof fetchMenu) {
  let url = raw;
  for (let hop = 0; hop < 5; hop++) {
    if (url.length > 2048 || !URL.canParse(url)) throw inaccessible();
    const u = new URL(url);
    const host = u.hostname;
    if (u.protocol !== 'https:' || u.port || u.username || u.password || isIP(host) ||
        !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host) || /\.(local|internal|localhost|onion)$/.test(host)) throw inaccessible();
    const addresses = await resolveHost(host);
    if (signal.aborted || !addresses.length || addresses.some(a => isIP(a) !== 4 || denied.check(a))) throw inaccessible();
    // Pin the validated IP, but keep TLS identity and Host tied to the original public DNS name.
    const reply = await download({
      hostname: addresses[0], family: 4, port: 443, path: u.pathname + u.search, servername: host, agent: false,
      rejectUnauthorized: true, checkServerIdentity: (_, cert) => checkServerIdentity(host, cert),
      signal, headers: {
        Host: host, Accept: 'text/html,image/jpeg,image/png,image/webp;q=0.9', 'Accept-Encoding': 'gzip, br',
        'Accept-Language': 'tr,en;q=0.5', 'User-Agent': 'Mozilla/5.0 (compatible; RoofPOS-Menu/1.0)',
      },
    }, limit);
    if (!reply.location) return { ...reply, url: u.href };
    if (!URL.canParse(reply.location, u)) throw inaccessible();
    url = new URL(reply.location, u).href;
  }
  throw inaccessible();
}

async function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>) {
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work(abort.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { abort.abort(); reject(inaccessible()); }, ms);
      }),
    ]);
  } catch (err) {
    if (err instanceof BadRequestException) throw err;
    throw inaccessible();
  } finally { clearTimeout(timer); }
}

export async function readMenuLink(raw: string, resolveHost: Resolver = resolve4, download = fetchMenu) {
  const page = await within(10_000, signal => openLink(raw, pageBytes, signal, resolveHost, download));
  let files: { bytes: Buffer | null; label: string }[];
  if (isImage(page.type)) files = [{ bytes: page.body, label: '' }];
  else {
    const { text, images } = readPage(decode(page), page.url);
    if (text) return { text, images: [], labels: [], missing: 0 };
    files = images.map(({ label }) => ({ bytes: null, label }));
    const until = Date.now() + 25_000;
    let next = 0;
    let total = 0;
    // Süre dolarsa inenlerle devam edilir; eksik sayısı kişiye söylenir.
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < images.length && total < totalBytes) {
        const i = next++;
        const left = until - Date.now();
        if (left <= 0) return;
        const file = await within(Math.min(left, 12_000), signal => openLink(images[i].url, imageBytes, signal, resolveHost, download)).catch(() => null);
        if (!file || !isImage(file.type)) continue;
        total += file.body.length;
        files[i].bytes = file.body;
      }
    }));
  }
  const result = await menuSheets(files);
  if (!result.images.length) throw notFound();
  return { text: '', ...result };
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
