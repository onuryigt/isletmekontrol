import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import * as ts from 'typescript';

import { loggedPath, MASK, maskUrls } from './adres-maskesi';
import { AppLogger, logLevelsFromEnv } from './app-logger';
import { ErrorReporter, scrub } from './error-reporter';
import { accessLogMiddleware } from './request-log';

const SRC = join(__dirname, '..');
const TOKEN = 'q9Zk3TtB-7hWc_Xr2LmP';

/** Kaynaktaki bütün uçlar: yol kalıbı ve oturumsuz (`@Public`) olup olmadığı. */
function routes(): { path: string; open: boolean }[] {
  const out: { path: string; open: boolean }[] = [];
  for (const file of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
    const text = readFileSync(join(SRC, file), 'utf8');
    if (!text.includes('@Controller(')) continue;
    const called = (node: ts.Node) =>
      (ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : []).flatMap((d) =>
        ts.isCallExpression(d.expression) ? [{ name: d.expression.expression.getText(), arg: d.expression.arguments[0] as ts.Expression | undefined }] : [],
      );
    // Adres sabitten gelirse (ör. `@Controller(BASE)`) adı yazılır; parametre taşıyan sabit yok.
    const paths = (arg?: ts.Expression): string[] =>
      !arg ? [''] : ts.isStringLiteralLike(arg) ? [arg.text] : ts.isArrayLiteralExpression(arg) ? arg.elements.flatMap((e) => paths(e)) : [arg.getText()];
    ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true).forEachChild((cls) => {
      if (!ts.isClassDeclaration(cls)) return;
      const own = called(cls);
      const base = own.find((d) => d.name === 'Controller');
      if (!base) return;
      for (const m of cls.members) {
        const marks = called(m);
        const open = [...own, ...marks].some((d) => d.name === 'Public');
        for (const d of marks.filter((x) => ['Get', 'Post', 'Put', 'Patch', 'Delete', 'All', 'Sse', 'Head'].includes(x.name)))
          for (const a of paths(base.arg)) for (const b of paths(d.arg)) out.push({ path: `/${[a, b].filter(Boolean).join('/')}`, open });
      }
    });
  }
  return out;
}

describe('adresteki gizli değerler', () => {
  const all = routes();
  const unique = (list: string[]) => [...new Set(list)].sort();

  it('yolunda anahtar taşıyan uçlar maskelenir; liste sabittir', () => {
    expect(all.length).toBeGreaterThan(1500);
    const masked = all.filter(({ path }) => loggedPath(path.replace(/:\w+/g, 'x')).includes(MASK));
    expect(unique(masked.map((r) => r.path))).toEqual([
      '/downloads/file/:token',
      '/me/staff-points/purchases/:token',
      '/me/staff-points/purchases/:token/confirm',
      '/me/staff-points/purchases/:token/reject',
      '/pos/board/:key',
      '/pos/board/:key/logo',
      '/pos/board/:key/stream',
      '/public/itiraz/:token',
      '/public/itiraz/:token/answer',
      '/public/mutabakat/:token',
      '/public/mutabakat/:token/answer',
      '/public/mutabakat/:token/pdf',
      '/public/rezervasyon/istek/:ref',
      '/public/rezervasyon/istek/:ref/cancel',
      '/public/rezervasyon/istek/:ref/change',
      '/public/rezervasyon/istek/:ref/menu',
      '/public/rezervasyon/istek/:ref/on-siparis',
      '/public/rezervasyon/istek/:ref/on-siparis/hesap',
      '/public/rezervasyon/istek/:ref/review',
      '/public/rezervasyon/istek/:ref/slots',
      '/public/rezervasyon/istek/:ref/takvim.ics',
    ]);
  });

  it('anahtar gibi duran ama maskelenmeyen yol parçaları tek tek onaylıdır', () => {
    // Yeni bir uç burada görünürse: değer gizliyse SECRET_PREFIXES'e, değilse bu listeye yazılır.
    const suspicious = all.filter(({ path, open }) => /:\w*(token|key|code|secret|sig|hash|link|davet|anahtar)\b/i.test(path) || (open && /:\w*(slug|file|ref)\b/i.test(path)));
    const plain = suspicious.filter(({ path }) => !loggedPath(path.replace(/:\w+/g, 'x')).includes(MASK));
    expect(unique(plain.map((r) => r.path))).toEqual([
      '/guides/progress/:key',
      '/mobile-app/files/:accountId/:file',
      '/modules/:key',
      '/modules/branches/:branchId/market/installations/:key',
      '/modules/franchise/:key',
      '/platform/accounts/:accountId/franchise/:key',
      '/platform/product-rollout/:key',
      '/platform/product-studio/:key',
      '/platform/product-studio/:key/publish',
      '/platform/product-studio/:key/restore',
      '/platform/product-studio/:key/test',
      '/pos/fiscal/:branch/device/:id/cloud-key/:key',
      '/pos/images/:accountId/:file',
      '/pos/qr/m/:slug',
      '/pos/slides/files/:accountId/:file',
      // İşletmenin herkese verdiği rezervasyon sayfası.
      '/public/rezervasyon/:token',
      '/public/rezervasyon/:token/slots',
      '/public/rezervasyon/sira/:token',
      '/release-notes/covers/:file',
    ]);
  });

  it.each([
    ['/downloads/file/YWJj.c2ln?x=1', `/downloads/file/${MASK}`],
    [`/api/pos/board/${TOKEN}/stream`, `/api/pos/board/${MASK}/stream`],
    [`/PUBLIC/Mutabakat/${TOKEN}/answer`, `/PUBLIC/Mutabakat/${MASK}/answer`],
    [`/invitations/preview?token=${TOKEN}`, '/invitations/preview'],
    // Yanlış ya da eski adresle gelen rastgele değer de yazılmaz.
    ['/eski/baglanti/q9Zk3TtB7hWcXr2LmPq9Zk3TtB7hWcXr2LmP', `/eski/baglanti/${MASK}`],
    ['/eski/9f86d081884c7d659a2feaa0c55ad015', `/eski/${MASK}`],
  ])('%s', (url, expected) => expect(loggedPath(url)).toBe(expected));

  it('olağan adresler okunur kalır', () => {
    for (const path of ['/health', '/pos/tickets/0b9f2c1e-6a5d-4c3b-9e8f-7a6b5c4d3e2f/commands', '/modules/FRANCHISE_OFFICE', '/release-notes/2026-12-kasa-hizli-odeme', '/pos/menu/barcodes/generate',
      '/pos/images/0b9f2c1e-6a5d-4c3b-9e8f-7a6b5c4d3e2f/1c9f2c1e-6a5d-4c3b-9e8f-7a6b5c4d3e2f.webp'])
      expect(loggedPath(path)).toBe(path);
    expect(maskUrls('Kasa kapandı; 12/11 fiş = 40 TL')).toBe('Kasa kapandı; 12/11 fiş = 40 TL');
  });

  it('metin içindeki bağlantılar', () => {
    for (const [text, expected] of [
      [`GET https://ornek.test/api/invitations/preview?token=${TOKEN}&x=1 olmadı`, `GET https://ornek.test/api/invitations/preview?token=${MASK}&x=1 olmadı`],
      [`https://ornek.test/davet#${TOKEN}`, `https://ornek.test/davet#${MASK}`],
      [`https://ornek.test/sifre-yenile#${TOKEN}.`, `https://ornek.test/sifre-yenile#${MASK}`],
      // `#` sonrası anahtar taşıyan öteki sayfalar: e-posta doğrulama ve değiştirme, sipariş takibi, sadakat, karekod menü, SMS onayı.
      ...['eposta-dogrula', 'eposta-degistir', 'siparis-takip', 'sadakat/katil', 'sadakat/eposta', 'menu'].map((page) => [`https://ornek.test/${page}#${TOKEN}`, `https://ornek.test/${page}#${MASK}`]),
      ['https://ornek.test/onay?id=1#sms=1a2b3c4d5e', `https://ornek.test/onay?id=1#sms=${MASK}`],
      ['https://ornek.test/panel#faturalar', 'https://ornek.test/panel#faturalar'],
      [`"/mutabakat/${TOKEN}"`, `"/mutabakat/${MASK}"`],
      [`/goruntule?k=${TOKEN}`, `/goruntule?k=${MASK}`],
    ]) {
      expect(maskUrls(text)).toBe(expected);
      expect(scrub(text)).toBe(expected);
    }
  });

  it('kötü niyetli uzun adres günlüğü yavaşlatmaz', () => {
    for (const part of ['/', '/a', '?', '&token', '/pos/board/', '/aA1', '#a/', '/ab-']) {
      const at = Date.now();
      maskUrls(part.repeat(200_000 / part.length) + '!');
      maskUrls('/' + part.slice(1).repeat(200_000 / part.length) + '!');
      expect(Date.now() - at).toBeLessThan(1000);
    }
  });

  it('erişim kaydı ve hata takibi olayı', () => {
    const lines: string[] = [];
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    const req = { method: 'GET', originalUrl: `/downloads/file/${TOKEN}?a=1` };
    accessLogMiddleware({ log: (l: string) => lines.push(l), warn: (l: string) => lines.push(l) } as unknown as Logger)(req as Request, res as unknown as Response, () => undefined);
    res.emit('finish');
    expect(lines).toEqual([expect.stringMatching(/^GET \/downloads\/file\/\[gizli\] 200 /)]);
    const event = new ErrorReporter({ dsn: 'https://a@ornek.test/1' }).buildEvent({
      error: new Error(`Cannot GET /pos/board/${TOKEN}`),
      request: { method: 'GET', path: `/pos/board/${TOKEN}` },
    });
    expect(JSON.stringify(event)).not.toContain(TOKEN);
  });

  it.each([true, false])('uygulama günlüğü (json: %s) iletide ve yığın izinde maskeler; geliştirme postası okunur', (json) => {
    const out: string[] = [];
    const write = (c: unknown) => (out.push(String(c)), true);
    const spies = [jest.spyOn(process.stdout, 'write').mockImplementation(write), jest.spyOn(process.stderr, 'write').mockImplementation(write)];
    try {
      const logger = new AppLogger(null, { json, logLevels: logLevelsFromEnv('log') });
      const err = new Error(`istek /public/itiraz/${TOKEN} yarıda kaldı`);
      logger.error(err.message, err.stack, 'ExceptionsHandler');
      logger.error(err);
      logger.warn(`bağlantı https://ornek.test/davet#${TOKEN}`, 'Deneme');
      expect(out.join('')).not.toContain(TOKEN);
      expect(out.join('')).toContain(MASK);
      logger.log(`https://ornek.test/davet#${TOKEN}`, 'Mail');
      expect(out.join('')).toContain(TOKEN);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});
