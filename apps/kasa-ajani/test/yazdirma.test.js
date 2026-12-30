import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, before, describe, it } from 'node:test';

import { normalizeConfig } from '../src/config.js';
import { barcode, cmd, encodeCp857, encodeDocument, ean13Check, qr, renderText, wrap } from '../src/yazdirma/escpos.js';
import { AckOutbox, PrintedSet, PrintQueue } from '../src/yazdirma/kuyruk.js';
import { PrintError } from '../src/yazdirma/hata.js';
import { Bridge } from '../src/yazdirma/kopru.js';
import { openStream, SseParser } from '../src/yazdirma/sse.js';
import { createAgDriver, readStatus } from '../src/yazdirma/suruculer/ag.js';
import { resolvePrinter } from '../src/yazdirma/suruculer/index.js';
import { createUsbDriver } from '../src/yazdirma/suruculer/usb.js';
import { parseScaleLine, createScale } from '../src/yazdirma/tarti.js';
import { bridgeConfig as printerSetupConfig, describePrinters, findPrinters, parsePrinters } from '../src/yazdirma/yazici-bul.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'kasa-kopru-'));
const hex = (b) => Buffer.from(b).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 3000, label = 'koşul') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(10);
  }
  throw new Error(`${label} ${ms} ms içinde sağlanmadı`);
}

/** Sahte ağ yazıcısı: gelen baytları bağlantı başına kaydeder. */
function fakePrinter({ status = null, pause = false } = {}) {
  const jobs = [];
  const sockets = new Set();
  const server = net.createServer({ pauseOnConnect: pause }, (s) => {
    sockets.add(s);
    if (pause) return; // hiç okumaz, yanıt vermez
    const chunks = [];
    s.on('data', (d) => {
      chunks.push(d);
      // Durum sorgusu (DLE EOT 2 + DLE EOT 4) gelince yanıtla.
      if (status && Buffer.concat(chunks).includes(Buffer.from([0x10, 0x04, 0x04]))) s.write(Buffer.from(status));
    });
    s.on('end', () => {
      jobs.push(Buffer.concat(chunks));
      s.end();
    });
    s.on('error', () => {});
  });
  return {
    jobs,
    start: () => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port))),
    stop: () =>
      new Promise((ok) => {
        for (const s of sockets) s.destroy();
        server.close(() => ok());
      }),
  };
}

const freePort = () =>
  new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => ok(p));
    });
  });

/** Panelin köprü uçlarını taklit eden sunucu. */
function fakePanel() {
  const calls = [];
  const streams = [];
  const st = { pending: [], ackStatus: 200, token: 'ipt_deneme123' };
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const body = data ? JSON.parse(data) : null;
      const url = req.url.replace(/^\/api/, '');
      calls.push({ method: req.method, url, auth: req.headers.authorization, body, at: Date.now() });
      const json = (status, b) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(b));
      };
      if (url === '/pos/terminal/pair') return body?.code === 'AB12CD34' ? json(200, { deviceToken: st.token, terminal: { id: 't1', name: 'Köprü', branchName: 'Merkez', businessName: 'Kafe' } }) : json(400, { code: 'POS_PAIRING_INVALID', message: 'Kod geçersiz.' });
      if (req.headers.authorization !== `Bearer ${st.token}`) return json(401, { code: 'POS_TERMINAL_INVALID', message: 'Anahtar geçersiz.' });
      if (url === '/pos/bridge/hello') return json(200, { bridgeId: 'b1', printers: [], receiveTimeoutMs: 5000, printTimeoutMs: 60000, commandTimeoutMs: 5000 });
      if (url === '/pos/bridge/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        res.write(': merhaba\n\n');
        streams.push(res);
        return;
      }
      if (url === '/pos/bridge/jobs' && req.method === 'GET') return json(200, st.pending);
      if (/^\/pos\/bridge\/jobs\/[^/]+\/ack$/.test(url)) return st.ackStatus === 200 ? json(200, { ok: true }) : json(st.ackStatus, { message: 'bakım' });
      if (/^\/pos\/bridge\/commands\/[^/]+\/result$/.test(url)) return json(200, { ok: true });
      if (url === '/pos/bridge/events') return json(200, { ok: true });
      json(404, { message: 'yok' });
    });
  });
  return {
    calls,
    streams,
    st,
    acks: () => calls.filter((c) => c.url.endsWith('/ack')).map((c) => ({ id: c.url.split('/')[4], ...c.body })),
    send: (event, data) => {
      for (const s of streams) if (!s.writableEnded) s.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    start: () => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}/api`))),
    stop: () =>
      new Promise((ok) => {
        for (const s of streams) s.destroy();
        server.closeAllConnections?.();
        server.close(() => ok());
      }),
  };
}

function bridgeConfig(url, dir, extra = {}) {
  return normalizeConfig({ sunucu: url, adaptor: 'yok', kopru: { etkin: true, ...(extra.kopru ?? {}) }, yazdirma: { yazicilar: extra.yazicilar ?? [] } }, dir);
}

function job(id, printer, attempt = 1, extra = {}) {
  return {
    id,
    attempt,
    printer,
    document: { columns: 32, lines: [{ kind: 'text', text: `Masa 5 ${id}`, bold: true }, { kind: 'divider' }, { kind: 'text', text: '2 x Çay' }], cut: true },
    content: `Masa 5 ${id}\n2 x Çay`,
    copies: 1,
    ...extra,
  };
}

// ---------------------------------------------------------------------------

describe('ESC/POS kodlayıcı', () => {
  it('temel komutlar beklenen baytları üretir', () => {
    assert.equal(hex(cmd.init()), '1b40');
    assert.equal(hex(cmd.codePage()), '1b740d');
    assert.equal(hex(cmd.align('center')), '1b6101');
    assert.equal(hex(cmd.align('right')), '1b6102');
    assert.equal(hex(cmd.bold(true)), '1b4501');
    assert.equal(hex(cmd.size(1)), '1d2100');
    assert.equal(hex(cmd.size(2)), '1d2111');
    assert.equal(hex(cmd.size(3)), '1d2122');
    assert.equal(hex(cmd.invert(true)), '1d4201');
    assert.equal(hex(cmd.font('B')), '1b4d01');
    assert.equal(hex(cmd.feed(3)), '1b6403');
    assert.equal(hex(cmd.cut()), '1d564203');
    assert.equal(hex(cmd.drawer()), '1b700019fa');
    assert.equal(hex(cmd.beep()), '1b420302');
  });

  it('QR (GS ( k model 2) ve barkod (GS k) baytları', () => {
    assert.equal(
      hex(qr('abc')),
      ['1d286b0400314132' + '00', '1d286b0300314306', '1d286b0300314531', '1d286b0600315030', '616263', '1d286b0300315130'].join(''),
    );
    assert.equal(ean13Check('869000000001'), '2');
    assert.equal(hex(barcode('8690000000012')), `1d6850` + `1d7702` + `1d4802` + `1d6b430d` + Buffer.from('8690000000012').toString('hex'));
    assert.equal(hex(barcode('AB-12')), `1d68501d77021d4802` + `1d6b4907` + Buffer.from('{BAB-12').toString('hex'));
  });

  it('CP857: Türkçe harfler doğru baytlara gider; olmayan karakter ? olur', () => {
    assert.equal(hex(encodeCp857('ğĞüÜşŞıİöÖçÇ')), 'a7a6819a9f9e8d9894998780');
    assert.equal(encodeCp857('12 ₺').toString('latin1'), '12 TL');
    assert.equal(hex(encodeCp857('a中')), '613f');
    assert.equal(hex(encodeCp857('€')), 'd5');
  });

  it('beş yazıcı kopyası ve altı nüsha otuz kez basılır, çekmece yalnız bir kez açılır', () => {
    const doc = { columns: 42, lines: [{ text: 'Fiş' }], openDrawer: true };
    const bytes = hex(encodeDocument(doc, { copies: 30 }));
    assert.equal(bytes.split('1b401b740d').length - 1, 30);
    assert.equal(bytes.split('1b700019fa').length - 1, 1);
  });

  it('belge: başlangıç, kod sayfası, biçim, kesim; kopya ve çekmece', () => {
    const doc = { columns: 32, lines: [{ kind: 'text', text: 'Şiş', align: 'center', bold: true, size: 2, invert: true }], cut: true, openDrawer: true, beep: true };
    const b = encodeDocument(doc, { copies: 2 });
    assert.equal(hex(b.subarray(0, 5)), '1b401b740d');
    const one = hex(encodeDocument({ ...doc, openDrawer: false }, { copies: 1 }));
    assert.ok(one.includes('1b6101' + '1b4501' + '1d2111' + '1d4201' + hex(encodeCp857('Şiş')) + '0a'));
    assert.ok(one.endsWith('1b420302' + '1b6404' + '1d564203'));
    // İki kopya, çekmece bir kez ve en sonda.
    assert.equal(hex(b).split('1b401b740d').length - 1, 2);
    assert.equal(hex(b).split('1b700019fa').length - 1, 1);
    assert.ok(hex(b).endsWith('1b700019fa'));
  });

  it('satır kâğıda basılacak hâliyle ölçülür: lira işareti "TL" olsa da tutar taşmaz', () => {
    const rows = (text, columns) => encodeDocument({ lines: [{ text }], cut: false }, { columns }).toString('latin1').split('\n').slice(0, -1).map((r) => r.replace(/^.*\x1dB\x00/s, ''));
    const wide = (left, right, n) => left + right.padStart(n - left.length);
    assert.deepEqual(rows(wide('GENEL TOPLAM', '₺880,00', 32), 32), [wide('GENEL TOPLAM', 'TL880,00', 32)]);
    assert.deepEqual(rows(wide('Latte...', '₺1,00', 32).replace('...', '…  '), 32), [wide('Latte...', 'TL1,00', 32)]);
    // Satır sonu CR kâğıtta yer tutmaz; emoji tek "?" basılır.
    assert.deepEqual(rows(`${wide('Latte', '135,00', 32)}\r`, 32), [wide('Latte', '135,00', 32)]);
    assert.deepEqual(rows(`${wide('Cay 😀', '15,00', 33)}`, 32), [wide('Cay ?', '15,00', 32)]);
  });
  it('uzun boşluklu metin yazdırmayı bekletmez', () => {
    const start = Date.now();
    assert.deepEqual(wrap(`Latte${' '.repeat(60_000)}135,00`, 20), ['Latte         135,00']);
    wrap(`${' '.repeat(60_000)}x`, 42);
    wrap('a  '.repeat(20_000), 42);
    assert.ok(Date.now() - start < 1500, `${Date.now() - start} ms`);
  });
  it('satır kırma ve büyük yazıda genişlik', () => {
    assert.deepEqual(wrap('iki adet büyük boy çay', 10), ['iki adet', 'büyük boy', 'çay']);
    assert.deepEqual(wrap('abcdefghijkl', 5), ['abcde', 'fghij', 'kl']);
    // Sunucu tutarı boşlukla sağa yaslar: sığan satır olduğu gibi basılır.
    assert.deepEqual(wrap('  Latte      135,00\n               x', 19), ['  Latte      135,00', '               x']);
    // Kâğıt belgeden darsa önce boşluk kısalır, tutar sağda kalır.
    assert.deepEqual(wrap('GENEL TOPLAM        880,00', 22), ['GENEL TOPLAM    880,00']);
    assert.deepEqual(wrap('Uzun ürün adı   1.880,00', 12), ['Uzun ürün', 'adı 1.880,00']);
    const t = renderText({ columns: 16, lines: [{ text: 'Mutfak', align: 'center' }, { kind: 'divider', char: '=' }, { kind: 'qr', value: 'x' }], cut: false });
    assert.equal(t, '     Mutfak\n================\n    [QR: x]\n');
  });
});

describe('SSE ayrıştırıcı', () => {
  it('parçalı veri, CRLF, yorum, çok satırlı data ve olay adı', () => {
    const p = new SseParser();
    assert.deepEqual(p.push(': ping\n\nevent: jo'), []);
    assert.deepEqual(p.push('b\r\ndata: {"id":'), []);
    const a = p.push('"j1"}\r\n\r\nid: 7\ndata: satır1\ndata: satır2\n\nevent: ping\ndata:\n\n');
    assert.deepEqual(a, [
      { event: 'job', data: '{"id":"j1"}', id: null },
      { event: 'message', data: 'satır1\nsatır2', id: '7' },
      { event: 'ping', data: '', id: '7' },
    ]);
    // Sonda tek \r: ardından \n gelebilir, beklenir.
    const b = p.push('event: ping\ndata: {}\r');
    assert.deepEqual(b, []);
    assert.deepEqual(p.push('\n\r\n'), [{ event: 'ping', data: '{}', id: '7' }]);
  });
});

describe('ağ yazıcısı sürücüsü', () => {
  it('baytları sahte yazıcıya yollar (durum sorgusuna yanıt yoksa yine basar)', async () => {
    const fp = fakePrinter();
    const port = await fp.start();
    await createAgDriver({ host: '127.0.0.1', port }, { statusWaitMs: 50 }).send(Buffer.from('merhaba'));
    await until(() => fp.jobs.length === 1);
    assert.ok(fp.jobs[0].toString('latin1').endsWith('merhaba'));
    await fp.stop();
  });

  it('durum sorgusu: kağıt bitti ve kapak açık basmadan bildirilir', async () => {
    assert.equal(readStatus(Buffer.from([0x12, 0x12])), null);
    assert.equal(readStatus(Buffer.from([0x12, 0x72])).code, 'PAPER_OUT');
    assert.equal(readStatus(Buffer.from([0x16, 0x12])).code, 'COVER_OPEN');
    assert.equal(readStatus(Buffer.from([0xff, 0xff])), null);
    const fp = fakePrinter({ status: [0x12, 0x72] });
    const port = await fp.start();
    await assert.rejects(() => createAgDriver({ host: '127.0.0.1', port }).send(Buffer.from('fiş')), (e) => e.code === 'PAPER_OUT');
    await until(() => fp.jobs.length === 1);
    assert.ok(!fp.jobs[0].includes(Buffer.from('fiş')));
    await fp.stop();
  });

  it('bağlantı kurulamazsa OFFLINE (kapalı kapı ve yanıtsız adres)', async () => {
    const port = await freePort();
    await assert.rejects(() => createAgDriver({ host: '127.0.0.1', port }).send(Buffer.from('x')), (e) => e.code === 'OFFLINE');
    const t = Date.now();
    await assert.rejects(() => createAgDriver({ host: '10.255.255.1', port: 9100 }, { connectTimeoutMs: 200 }).send(Buffer.from('x')), (e) => e.code === 'OFFLINE');
    assert.ok(Date.now() - t < 2000);
  });

  it('yazım sırasında yanıt kesilirse teslim belirsiz', async () => {
    const fp = fakePrinter({ pause: true });
    const port = await fp.start();
    const big = Buffer.alloc(64 * 1024 * 1024, 0x41);
    await assert.rejects(() => createAgDriver({ host: '127.0.0.1', port }, { statusWaitMs: 30, writeTimeoutMs: 300 }).send(big), (e) => e.code === 'DELIVERY_UNKNOWN');
    await fp.stop();
  });

  it('USB: Linux dışında aygıt yolu olmadan UNSUPPORTED, Windows paylaşımı copy /b ile', async () => {
    await assert.rejects(() => createUsbDriver({ usbAd: 'EPSON' }, { platform: 'freebsd' }).send(Buffer.from('x')), (e) => e.code === 'UNSUPPORTED');
    await assert.rejects(() => createUsbDriver({ usbAd: 'EPSON' }, { platform: 'linux' }).send(Buffer.from('x')), (e) => e.code === 'UNSUPPORTED');
    await assert.rejects(() => createUsbDriver({ usbAd: '/dev/usb/yok-lp9' }, { platform: 'linux' }).send(Buffer.from('x')), (e) => e.code === 'NO_PRINTER');
    let args;
    const exec = (file, a, _o, cb) => {
      args = [file, ...a];
      cb(null, '1 dosya kopyalandı', '');
    };
    await createUsbDriver({ usbAd: 'MUTFAK', yontem: 'paylasim' }, { platform: 'win32', exec }).send(Buffer.from('x'));
    assert.deepEqual([args[0], args[1], args[2], args[3]], ['cmd', '/c', 'copy', '/b']);
    assert.equal(args[5], '\\\\localhost\\MUTFAK');
    await assert.rejects(() => createUsbDriver({ usbAd: 'a&b', yontem: 'paylasim' }, { platform: 'win32', exec }).send(Buffer.from('x')), (e) => e.code === 'DRIVER_ERROR');
  });

  it('Mac: baytlar CUPS kuyruğuna ham gider; olmayan yazıcı ve seçenek gibi ad reddedilir', async () => {
    let call;
    const exec = (file, a, _o, cb) => {
      call = [file, ...a.slice(0, 4), readFileSync(a[4]).toString()];
      cb(null, 'request id is EPSON-1 (1 file(s))', '');
    };
    await createUsbDriver({ usbAd: 'EPSON_TM' }, { platform: 'darwin', exec }).send(Buffer.from('fiş'));
    assert.deepEqual(call, ['/usr/bin/lp', '-d', 'EPSON_TM', '-o', 'raw', 'fiş']);
    const fail = (stderr) => (_f, _a, _o, cb) => cb(new Error('x'), '', stderr);
    await assert.rejects(() => createUsbDriver({ usbAd: 'Yok' }, { platform: 'darwin', exec: fail('lp: The printer or class does not exist.') }).send(Buffer.from('x')), (e) => e.code === 'NO_PRINTER');
    await assert.rejects(() => createUsbDriver({ usbAd: 'Var' }, { platform: 'darwin', exec: fail('lp: bilinmeyen') }).send(Buffer.from('x')), (e) => e.code === 'DELIVERY_UNKNOWN');
    await assert.rejects(() => createUsbDriver({ usbAd: '-o' }, { platform: 'darwin', exec }).send(Buffer.from('x')), (e) => e.code === 'DRIVER_ERROR');
  });

  it('Windows: varsayılan yol yazdırma kuyruğu; ad ve dosya ortam değişkeniyle gider', async () => {
    let call;
    const exec = (file, a, o, cb) => {
      call = { file, a, env: o.env };
      cb(null, '', '');
    };
    await createUsbDriver({ usbAd: 'POS-80 (Kopya 1)' }, { platform: 'win32', exec }).send(Buffer.from('x'));
    assert.equal(call.file, 'powershell');
    assert.equal(call.a.includes('POS-80 (Kopya 1)'), false);
    assert.equal(call.env.KASA_YAZICI, 'POS-80 (Kopya 1)');
    assert.match(call.env.KASA_DOSYA, /kasa-ajani-[0-9a-f]+\.bin$/);
    const fail = (code) => (_f, _a, _o, cb) => cb(Object.assign(new Error('x'), { code }), '', '');
    await assert.rejects(() => createUsbDriver({ usbAd: 'Yok' }, { platform: 'win32', exec: fail(2) }).send(Buffer.from('x')), (e) => e.code === 'NO_PRINTER');
    await assert.rejects(() => createUsbDriver({ usbAd: 'Var' }, { platform: 'win32', exec: fail(4) }).send(Buffer.from('x')), (e) => e.code === 'DELIVERY_UNKNOWN');
    await assert.rejects(() => createUsbDriver({ usbAd: 'a"b' }, { platform: 'win32', exec }).send(Buffer.from('x')), (e) => e.code === 'DRIVER_ERROR');
  });

  it('kurulu yazıcılar: ağ kapısı IP ile, ötekiler kuyruk adıyla önerilir; sanal yazıcılar ayrılır', async () => {
    const out = JSON.stringify([
      { Name: 'Mutfak', PortName: 'IP_192.168.1.50', DriverName: 'Generic / Text Only' },
      { Name: 'EPSON TM-T20III', PortName: 'USB001', DriverName: 'EPSON TM-T20III Receipt' },
      { Name: 'Microsoft Print to PDF', PortName: 'PORTPROMPT:', DriverName: 'Microsoft Print To PDF' },
    ]);
    const list = await findPrinters({ platform: 'win32', exec: (_f, _a, _o, cb) => cb(null, out) });
    assert.deepEqual(list[0].oneri, { ad: 'Mutfak', baglanti: 'ag', host: '192.168.1.50', port: 9100 });
    assert.deepEqual(list[1].oneri, { ad: 'EPSON TM-T20III', baglanti: 'usb', usbAd: 'EPSON TM-T20III' });
    assert.equal(list[2].sanal, true);
    assert.equal(parsePrinters('{"Name":"Tek","PortName":"USB002"}').length, 1);
    assert.match(describePrinters(list), /EPSON TM-T20III/);
    assert.doesNotMatch(describePrinters(list), /Print to PDF/);
    assert.match(describePrinters([]), /bulunamadı/);
    await assert.rejects(() => findPrinters({ platform: 'darwin' }), (e) => e.code === 'UNSUPPORTED');
    const cfg = normalizeConfig(printerSetupConfig('https://kasa.ornek.com/', list), tmpdir(), { kopru: true });
    assert.equal(cfg.sunucu, 'https://kasa.ornek.com/api');
    assert.deepEqual(cfg.yazdirma.yazicilar.map((p) => p.ad), ['Mutfak', 'EPSON TM-T20III']);
    assert.throws(() => printerSetupConfig('http://kasa.ornek.com', list), (e) => e.code === 'DRIVER_ERROR');
    assert.throws(() => printerSetupConfig('https://kasa.ornek.com', []), (e) => e.code === 'NO_PRINTER');
  });

  it('işin yazıcısı yerel yapılandırmayla birleşir', () => {
    const locals = [
      { id: 'p1', ad: 'Mutfak', baglanti: 'sahte' },
      { ad: 'Bar', baglanti: 'ag', host: '10.0.0.9', port: 9100 },
    ];
    assert.equal(resolvePrinter(locals, { id: 'p1', connection: 'NETWORK', host: '10.0.0.5' }).baglanti, 'sahte');
    assert.equal(resolvePrinter(locals, { id: 'p2', connection: 'NETWORK', host: '10.0.0.9', port: 9100 }).ad, 'Bar');
    assert.deepEqual(resolvePrinter([], { id: 'p3', connection: 'NETWORK', host: '10.0.0.7', port: 9101, columns: 32 }), { baglanti: 'ag', host: '10.0.0.7', port: 9101, ad: 'p3', sutun: 32 });
    assert.equal(resolvePrinter([], { id: 'p4', connection: 'CLOUD' }), null);
    const usb = { ad: 'İstasyon', baglanti: 'usb', yol: '/dev/usb/lp0' };
    const named = { id: 'p5', name: ' istasyon ', connection: 'USB' };
    assert.equal(resolvePrinter([usb], named).yol, usb.yol);
    assert.equal(resolvePrinter([{ ...usb, id: 'farkli-kayit' }], named), null);
    assert.equal(resolvePrinter([usb, { ...usb, yol: '/dev/usb/lp1' }], named), null);
  });
});

describe('kalıcı yazdırma kuyruğu', () => {
  function isolated(dir) {
    const b = new Bridge(bridgeConfig('http://localhost', dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'sahte' }] }), { log: () => {} });
    b.api = async () => ({});
    return b;
  }

  it('onay kaybı, geçmiş sınırı ve yeniden başlatma birlikte olsa da yalnız onay gönderir', async () => {
    const dir = tmp();
    const data = job('geciken-onay', { id: 'p1' });
    let sent = 0;
    const first = isolated(dir);
    first.printed.max = 1;
    first.api = async () => { throw new Error('Kesildi'); };
    first.driverFor = () => ({ send: async () => sent++ });
    first.receiveJob(data);
    await until(() => !first.inflight.size);
    first.printed.add('yeni-is');
    first.stop();
    const next = isolated(dir);
    next.printed.max = 1;
    next.printed.add('ikinci-is');
    assert.equal(next.printed.has(data.id), true);
    next.driverFor = first.driverFor;
    const replies = [];
    next.api = async (_m, _p, body) => replies.push(body);
    next.receiveJob({ ...data, attempt: 2 });
    await next.flushAcks();
    assert.equal(sent, 1);
    assert.equal(replies.at(-1).status, 'PRINTED');
    assert.equal(replies.at(-1).attempt, 2);
    next.printed.add('son-is');
    assert.equal(next.printed.size, 1);
  });

  it('yazıcıya gönderimden sonra sonuç diske yazılamazsa ikinci fiziksel gönderim yapmaz', async () => {
    const dir = tmp();
    const data = job('disk', { id: 'p1' });
    const first = isolated(dir);
    const replies = [];
    let sent = 0;
    first.driverFor = () => ({ send: async () => sent++ });
    first.api = async (_m, _p, body) => replies.push(body);
    first.printed.file = join(dir, 'olmayan-dizin', 'sonuc.json');
    first.receiveJob(data);
    await until(() => !first.inflight.size);
    await first.flushAcks();
    assert.equal(first.printed.has(data.id), false);
    assert.equal(replies.at(-1).errorCode, 'DELIVERY_UNKNOWN');
    const next = isolated(dir);
    next.api = first.api;
    next.driverFor = first.driverFor;
    next.receiveJob({ ...data, attempt: 2 });
    await next.flushAcks();
    assert.equal(sent, 1);
    assert.equal(replies.at(-1).errorCode, 'DELIVERY_UNKNOWN');
  });

  it('PRINTED onayı diske yazılamazsa işi saklar ve açılışta yalnız sonucu gönderir', async () => {
    const dir = tmp();
    const data = job('onay-yeri-yok', { id: 'p1' });
    const first = isolated(dir);
    let sent = 0;
    first.driverFor = () => ({ send: async () => sent++ });
    const push = first.outbox.push.bind(first.outbox);
    first.outbox.push = item => {
      if (item.body.status === 'PRINTED') throw new Error('Disk dolu');
      return push(item);
    };
    first.receiveJob(data);
    await until(() => !first.inflight.size);
    assert.equal(first.queue.length, 1);
    assert.equal(first.printingBlocked, true);
    const next = isolated(dir);
    const replies = [];
    next.driverFor = first.driverFor;
    next.api = async (_m, _p, body) => replies.push(body);
    next.pump();
    await next.flushAcks();
    assert.equal(sent, 1);
    assert.equal(next.queue.length, 0);
    assert.equal(replies.at(-1).status, 'PRINTED');
  });

  it('bozuk teslim kaydını boş geçmiş sayıp yeniden basmaz', async () => {
    for (const file of ['basilanlar.json', 'teslim-belirsiz.json']) {
      const dir = tmp();
      const path = join(isolated(dir).cfg.veriKlasoru, file);
      writeFileSync(path, '[');
      const b = isolated(dir);
      let sent = 0;
      b.driverFor = () => ({ send: async () => sent++ });
      const data = job('eski-is', { id: 'p1' });
      b.queue.add(data);
      b.pump();
      b.receiveJob(data);
      assert.equal(sent, 0);
      assert.equal(b.queue.length, 1);
      assert.equal(readFileSync(path, 'utf8'), '[');
    }
  });

  it('aynı ağ yazıcısına bağlı iki panel kaydını sırayla, diğer yazıcıyı paralel işler', async () => {
    const b = isolated(tmp());
    const host = '10.0.0.3';
    const active = new Map();
    const started = [];
    b.driverFor = () => ({
      send: (_bytes, { jobId }) => new Promise(resolve => {
        started.push(jobId);
        active.set(jobId, resolve);
      }),
    });
    b.receiveJob(job('bar', { id: 'bar-yazici', connection: 'NETWORK', host }));
    b.receiveJob(job('mutfak', { id: 'mutfak-yazici', connection: 'NETWORK', host, port: 9100 }));
    b.receiveJob(job('kasa', { id: 'kasa-yazici', connection: 'NETWORK', host: '10.0.0.4' }));
    try {
      assert.deepEqual(started, ['bar', 'kasa']);
      active.get('bar')();
      await until(() => active.has('mutfak'));
      assert.deepEqual(started, ['bar', 'kasa', 'mutfak']);
    } finally {
      for (const resolve of active.values()) resolve();
      await until(() => !b.queue.length && !b.inflight.size);
    }
  });

  it('USB aktarımı başlamışken paylaşımın hata vermesi yeni baskı başlatmaz', async () => {
    const exec = (_file, _args, _options, cb) => cb(new Error('Kesinti'), '', '');
    const driver = createUsbDriver({ usbAd: 'MUTFAK', yontem: 'paylasim' }, { platform: 'win32', exec });
    await assert.rejects(() => driver.send(Buffer.from('fiş')), e => e.code === 'DELIVERY_UNKNOWN');
  });

  it('yazımda süreç kesilirse tekrar çekme ve ikinci açılış yeni baskı başlatmaz', async () => {
    const dir = tmp();
    const first = isolated(dir);
    const data = job('kesinti', { id: 'p1' });
    const { name } = first.queue.add(data);
    first.queue.save(name, { job: data, writing: true });
    for (const attempt of [1, 2]) {
      const b = isolated(dir);
      let sent = 0;
      const replies = [];
      b.driverFor = () => ({ send: async () => sent++ });
      b.api = async (_m, _p, body) => replies.push(body);
      b.receiveJob({ ...data, attempt });
      await b.flushAcks();
      assert.equal(sent, 0);
      assert.equal(replies.at(-1).errorCode, 'DELIVERY_UNKNOWN');
    }
  });

  it('kâğıt yokken bekler, sonraki denemeyi bir kez basar, onay kaybında yalnız onayı yineler', async () => {
    const dir = tmp();
    const b = isolated(dir);
    const data = job('kagit', { id: 'p1' });
    let count = 0;
    b.driverFor = () => ({ send: async () => { count++; throw new PrintError('PAPER_OUT', 'Kâğıt yok'); } });
    b.receiveJob(data);
    await until(() => !b.inflight.size);
    b.api = async () => { throw new Error('Kesildi'); };
    b.driverFor = () => ({ send: async () => { count++; } });
    b.receiveJob({ ...data, attempt: 2 });
    await until(() => !b.inflight.size);
    assert.ok(b.outbox.length);
    b.stop();
    const again = isolated(dir);
    again.driverFor = b.driverFor;
    again.receiveJob({ ...data, attempt: 2 });
    await again.flushAcks();
    assert.equal(count, 2);
    assert.equal(again.outbox.length, 0);
  });

  it('hata onayı kopunca aynı denemeyi yeniden basmaz, yeni denemeyi kabul eder', async () => {
    const dir = tmp();
    const b = isolated(dir);
    const data = { ...job('kopma', { id: 'p1' }), attempt: 1 };
    b.api = async () => { throw new Error('Kesildi'); };
    b.driverFor = () => ({ send: async () => { throw new PrintError('PAPER_OUT', 'Kâğıt yok'); } });
    b.receiveJob(data);
    await until(() => !b.inflight.size);
    b.stop();
    const again = isolated(dir);
    let count = 0;
    const replies = [];
    again.api = async (_m, _p, body) => replies.push(body);
    again.driverFor = () => ({ send: async () => count++ });
    again.receiveJob(data);
    await again.flushAcks();
    assert.equal(replies.at(-1).errorCode, 'PAPER_OUT');
    assert.equal(count, 0);
    again.receiveJob({ ...data, attempt: 2 });
    await until(() => !again.inflight.size);
    assert.equal(count, 1);
  });

  it('bar basıldıktan sonra mutfağın bekleyen yeni denemesini eski hata silmez', async () => {
    const b = new Bridge(bridgeConfig('http://localhost', tmp(), {
      yazicilar: [
        { id: 'bar-yazici', ad: 'Bar', baglanti: 'sahte' },
        { id: 'mutfak-yazici', ad: 'Mutfak', baglanti: 'sahte' },
      ],
    }), { log: () => {} });
    const bar = job('bar', { id: 'bar-yazici' }, 1);
    const kitchen = job('mutfak', { id: 'mutfak-yazici' }, 1);
    const printed = [];
    const replies = [];
    let failFirstKitchen;
    b.driverFor = () => ({
      send: async (_bytes, { jobId }) => {
        if (jobId === kitchen.id && !failFirstKitchen) {
          await new Promise((_resolve, reject) => { failFirstKitchen = reject; });
        }
        printed.push(jobId);
      },
    });
    b.api = async (_method, path, body) => replies.push({ path, ...body });
    b.receiveJob(bar);
    b.receiveJob(kitchen);
    await until(() => failFirstKitchen && b.printed.has(bar.id));

    b.receiveJob({ ...bar, attempt: 2 });
    b.receiveJob({ ...kitchen, attempt: 2 });
    failFirstKitchen(new PrintError('PAPER_OUT', 'Kâğıt yok'));
    await until(() => !b.queue.length && !b.inflight.size);
    await b.flushAcks();

    assert.deepEqual(printed, ['bar', 'mutfak']);
    const kitchenResults = replies.filter(r => r.path.endsWith('/mutfak/ack') && r.status !== 'RECEIVED');
    assert.deepEqual(kitchenResults.map(r => [r.attempt, r.status]), [[1, 'FAILED'], [2, 'PRINTED']]);
  });

  it('geçici onay hatasında üç saniye sonra bir hızlı tekrar yapar', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const b = isolated(tmp());
    let count = 0;
    b.api = async () => { count++; throw new Error('Kesinti'); };
    b.outbox.push({ jobId: 'a', body: { status: 'PRINTED', attempt: 1 } });
    await b.flushAcks();
    t.mock.timers.tick(2999);
    assert.equal(count, 1);
    t.mock.timers.tick(1);
    await b.outbox.flushing;
    t.mock.timers.tick(3000);
    assert.equal(count, 2);
    assert.equal(b.outbox.length, 1);
  });

  it('iş kuyruğu, basılanlar ve onay kutusu yeniden başlatmada okunur', () => {
    const dir = tmp();
    const q = new PrintQueue(join(dir, 'yazdirma-kuyrugu'));
    q.add({ id: 'j1', attempt: 1 });
    q.add({ id: 'j2', attempt: 1 });
    assert.equal(q.add({ id: 'j1', attempt: 2 }).existed, true);
    const q2 = new PrintQueue(join(dir, 'yazdirma-kuyrugu'));
    assert.deepEqual(q2.list().map((n) => q2.read(n).job), [{ id: 'j1', attempt: 2 }, { id: 'j2', attempt: 1 }]);

    const p = new PrintedSet(join(dir, 'basilanlar.json'), 3);
    for (const id of ['a', 'b', 'c', 'd']) p.add(id);
    const p2 = new PrintedSet(join(dir, 'basilanlar.json'), 3);
    assert.equal(p2.has('a'), false);
    assert.equal(p2.has('d'), true);
    assert.equal(p2.size, 3);
  });

  it('onay kutusu: geçici hatada bekler, kalıcı hatada atar', async () => {
    const o = new AckOutbox(join(tmp(), 'yazdirma-onay'));
    o.push({ jobId: 'a' });
    o.push({ jobId: 'b' });
    let r = await o.flush(async () => {
      throw Object.assign(new Error('ağ'), { retryable: true });
    });
    assert.equal(r.left, 2);
    const sent = [];
    r = await o.flush(async (it) => {
      if (it.jobId === 'a') throw Object.assign(new Error('409'), { retryable: false });
      sent.push(it.jobId);
    });
    assert.deepEqual(sent, ['b']);
    assert.deepEqual([r.sent, r.dropped, r.left], [1, 1, 0]);
  });
});

describe('yazdırma köprüsü', () => {
  let panel;
  let url;
  const logs = [];
  const log = (m) => (process.env.KOPRU_DEBUG ? console.error(m) : logs.push(m));
  before(async () => {
    panel = fakePanel();
    url = await panel.start();
  });
  after(() => panel.stop());

  const reset = () => {
    panel.calls.length = 0;
    panel.st.pending = [];
    panel.st.ackStatus = 200;
  };

  it('uzun bilgisayar adında hello sunucunun 40 harflik sınırını aşmaz', async (t) => {
    reset();
    t.mock.method(os, 'hostname', () => 'Kasa-MacBook-Pro-14-inch-2.local');
    syncBuiltinESMExports();
    try {
      const b = new Bridge(bridgeConfig(url, tmp(), { yazicilar: [] }), { log });
      await b.pair('AB12CD34');
      await b.hello();
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    const { platform } = panel.calls.find((c) => c.url === '/pos/bridge/hello').body;
    assert.match(platform, /^\w+ node [\d.]+ Kasa/);
    assert.ok(platform.length <= 40, platform);
  });

  it('eşleme anahtarı durum.json dosyasına yazar; hello yetenekleri bildirir', async () => {
    reset();
    const dir = tmp();
    const b = new Bridge(bridgeConfig(url, dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'ag', host: '10.0.0.5' }, { ad: 'Deneme', baglanti: 'sahte' }], kopru: { tarti: { baglanti: 'sahte' } } }), { log });
    await assert.rejects(() => b.pair('YANLIS00'), (e) => e.code === 'POS_PAIRING_INVALID');
    await b.pair('AB12CD34');
    const durum = JSON.parse(readFileSync(join(dir, 'kasa-ajani-veri', 'durum.json'), 'utf8'));
    assert.equal(durum.kopru.token, 'ipt_deneme123');
    await b.hello();
    const hello = panel.calls.find((c) => c.url === '/pos/bridge/hello');
    assert.equal(hello.auth, 'Bearer ipt_deneme123');
    const { device, scalePorts, ...capabilities } = hello.body.capabilities;
    assert.ok(Array.isArray(scalePorts) && device.system);
    assert.deepEqual(capabilities, {
      print: [
        { id: 'p1', name: 'Mutfak', connection: 'NETWORK' },
        { id: 'Deneme', name: 'Deneme', connection: 'NETWORK' },
      ],
      drawer: true,
      bell: true,
      barcode: false,
      scale: true,
      scaleSetup: true,
      customerDisplay: false,
      ecr: [],
    });
    assert.equal(hello.body.version, '1.0.2');
  });

  /** Eşlenmiş köprü (durum.json'a anahtar yazılı). */
  function paired(dir, extra) {
    const b = new Bridge(bridgeConfig(url, dir, extra), { log, bell: () => {} });
    b.state.data.kopru = { token: 'ipt_deneme123' };
    return b;
  }

  it('iş önce diske yazılır, sonra alındı onayı; basıldı onayı baskıdan sonra', async () => {
    reset();
    const dir = tmp();
    const qdir = join(dir, 'kasa-ajani-veri', 'yazdirma-kuyrugu');
    const outFile = join(dir, 'kasa-ajani-veri', 'sahte-yazici', 'j1.txt');
    const seen = [];
    panel.calls.length = 0;
    const b = paired(dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'sahte', gecikmeMs: 150 }] });
    // Onay gittiği anda kuyruk dosyası ve baskı durumu kaydedilir.
    const origApi = b.api.bind(b);
    b.api = (m, p, body, o) => {
      if (p.endsWith('/ack')) seen.push({ status: body.status, queued: readdirSync(qdir).filter((f) => f.endsWith('.json')).length, printed: existsSync(outFile) });
      return origApi(m, p, body, o);
    };
    b.receiveJob(job('j1', { id: 'p1', connection: 'NETWORK', host: '10.0.0.5' }));
    await until(() => seen.length === 2 && panel.acks().length === 2);
    assert.deepEqual(seen, [
      { status: 'RECEIVED', queued: 1, printed: false },
      { status: 'PRINTED', queued: 0, printed: true },
    ]);
    assert.match(readFileSync(outFile, 'utf8'), /Masa 5 j1/);
    assert.deepEqual(panel.acks().map((a) => [a.id, a.attempt, a.status]), [['j1', 1, 'RECEIVED'], ['j1', 1, 'PRINTED']]);
  });

  it('yazıcı hatası koduyla FAILED onayı olarak gider (yeniden deneme panelde)', async () => {
    reset();
    const b = paired(tmp(), { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'sahte', kip: 'paper_out' }] });
    b.receiveJob(job('j2', { id: 'p1' }));
    await until(() => panel.acks().length === 2);
    const [r, f] = panel.acks();
    assert.equal(r.status, 'RECEIVED');
    assert.deepEqual([f.status, f.errorCode], ['FAILED', 'PAPER_OUT']);
    assert.equal(b.queue.length, 0);
    // Yazıcısı köprüde olmayan iş: NO_PRINTER.
    b.receiveJob(job('j3', { id: 'yok', connection: 'CLOUD' }));
    await until(() => panel.acks().length === 4);
    assert.equal(panel.acks()[3].errorCode, 'NO_PRINTER');
  });

  it('aynı iş yeniden gelirse basılmaz, PRINTED onayı gider (sahte TCP yazıcı)', async () => {
    reset();
    const fp = fakePrinter();
    const port = await fp.start();
    const dir = tmp();
    const b = paired(dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'ag', durumSor: false }] });
    const printer = { id: 'p1', connection: 'NETWORK', host: '127.0.0.1', port, columns: 32 };
    b.receiveJob(job('j4', printer, 1));
    await until(() => panel.acks().length === 2);
    await until(() => fp.jobs.length === 1);
    assert.ok(fp.jobs[0].includes(encodeCp857('2 x Çay')));
    // Yeniden teslim (ör. bağlantı koptu, panel tekrar gönderdi) ve yeniden başlatma sonrası.
    b.receiveJob(job('j4', printer, 2));
    await until(() => panel.acks().length === 3);
    const b2 = paired(dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'ag', durumSor: false }] });
    b2.receiveJob(job('j4', printer, 3));
    await until(() => panel.acks().length === 4);
    await sleep(100);
    assert.equal(fp.jobs.length, 1);
    assert.deepEqual(panel.acks().map((a) => [a.attempt, a.status]), [[1, 'RECEIVED'], [1, 'PRINTED'], [2, 'PRINTED'], [3, 'PRINTED']]);
    await fp.stop();
  });

  it('yazıcı başına sırayla basılır', async () => {
    reset();
    const fp = fakePrinter();
    const port = await fp.start();
    const b = paired(tmp(), { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'ag', durumSor: false }] });
    const printer = { id: 'p1', connection: 'NETWORK', host: '127.0.0.1', port };
    for (const id of ['s1', 's2', 's3']) b.receiveJob(job(id, printer));
    await until(() => fp.jobs.length === 3);
    assert.deepEqual(
      fp.jobs.map((j) => /Masa 5 (s\d)/.exec(j.toString('latin1'))[1]),
      ['s1', 's2', 's3'],
    );
    await fp.stop();
  });

  it('yeniden başlatmada kuyruktaki iş kaybolmaz; panele ulaşılamayan onay sonra gider', async () => {
    reset();
    const dir = tmp();
    // İlk çalışma: iş alındı, basılmadan ajan kapandı (dosya kuyrukta).
    const b1 = paired(dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'sahte' }] });
    b1.queue.add(job('j5', { id: 'p1' }));
    // İkinci çalışma: panel bakımda (503); iş basılır, onay kutuda bekler.
    panel.st.ackStatus = 503;
    const b2 = paired(dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'sahte' }] });
    b2.pump();
    await until(() => existsSync(join(dir, 'kasa-ajani-veri', 'sahte-yazici', 'j5.txt')));
    await until(() => !b2.outbox.flushing && b2.outbox.length === 1);
    assert.equal(b2.queue.length, 0);
    // Üçüncü çalışma: panel geri geldi; kutudaki onay gider.
    panel.st.ackStatus = 200;
    const b3 = paired(dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'sahte' }] });
    assert.equal(b3.outbox.length, 1);
    const r = await b3.flushAcks();
    assert.equal(r.sent, 1);
    const ok = panel.calls.filter((c) => c.url === '/pos/bridge/jobs/j5/ack');
    assert.ok(ok.length >= 2);
    assert.deepEqual(ok.at(-1).body, { attempt: 1, status: 'PRINTED' });
  });

  it('komutlar: bilinmeyen tür 1 sn içinde UNSUPPORTED; çekmece, zil, terazi yanıtlanır', async () => {
    reset();
    const dir = tmp();
    let rang = 0;
    const b = new Bridge(bridgeConfig(url, dir, { yazicilar: [{ ad: 'Kasa', baglanti: 'sahte' }], kopru: { tarti: { baglanti: 'sahte', agirlikKg: 1.25 } } }), { log, bell: () => rang++ });
    b.state.data.kopru = { token: 'ipt_deneme123' };
    const t = Date.now();
    await b.handleCommand({ id: 'c1', type: 'FIRLAT', payload: {} });
    assert.ok(Date.now() - t < 1000);
    await b.handleCommand({ id: 'c2', type: 'DRAWER_OPEN', payload: {} });
    await b.handleCommand({ id: 'c3', type: 'BELL', payload: {} });
    await b.handleCommand({ id: 'c4', type: 'SCALE_READ', payload: {} });
    await b.handleCommand({ id: 'c5', type: 'DISPLAY', payload: { text: 'Toplam 120 TL' } });
    const res = Object.fromEntries(panel.calls.filter((c) => c.url.startsWith('/pos/bridge/commands/')).map((c) => [c.url.split('/')[4], c.body]));
    assert.equal(res.c1.ok, false);
    assert.equal(res.c1.errorCode, 'UNSUPPORTED');
    assert.deepEqual(res.c2, { ok: true });
    assert.deepEqual(res.c3, { ok: true });
    assert.equal(rang, 1);
    assert.deepEqual(res.c4, { ok: true, data: { weightKg: 1.25, stable: true } });
    assert.equal(res.c5.errorCode, 'UNSUPPORTED');
    // Çekmece sahte yazıcıya "açma" baytlarını yazdı.
    assert.match(readFileSync(join(dir, 'kasa-ajani-veri', 'sahte-yazici', 'cekmece.log'), 'utf8'), /1b700019fa/);
    // Yazıcısı olmayan köprüde çekmece NO_PRINTER.
    const nb = paired(tmp(), {});
    const r = await nb.handleCommand({ id: 'c6', type: 'DRAWER_OPEN', payload: {} });
    assert.equal(r.errorCode, 'NO_PRINTER');
  });

  it('uçtan uca: akıştan iş ve komut, kopunca yeniden bağlanma, bekleyen işin çekilmesi', async () => {
    reset();
    const fp = fakePrinter();
    const port = await fp.start();
    const dir = tmp();
    const b = new Bridge(bridgeConfig(url, dir, { yazicilar: [{ id: 'p1', ad: 'Mutfak', baglanti: 'ag', durumSor: false }] }), { log, minBackoffMs: 30 });
    await b.pair('AB12CD34');
    const printer = { id: 'p1', connection: 'NETWORK', host: '127.0.0.1', port, columns: 42 };
    // Bağlanmadan önce bekleyen iş: bağlanınca çekilir.
    panel.st.pending = [job('e1', printer)];
    const running = b.run();
    await until(() => panel.streams.length === 1 && b.connected, 3000, 'akış');
    await until(() => fp.jobs.length === 1, 3000, 'e1 baskısı');
    // Akıştan iş ve bilinmeyen komut.
    panel.send('ping', {});
    panel.send('job', job('e2', printer));
    panel.send('command', { id: 'k1', type: 'YOK_BOYLE', payload: {} });
    await until(() => fp.jobs.length === 2, 3000, 'e2 baskısı');
    await until(() => panel.calls.some((c) => c.url === '/pos/bridge/commands/k1/result'), 2000, 'komut yanıtı');
    // Akış koptu: köprü yeniden bağlanır, hello ve bekleyen işleri yeniden ister.
    panel.st.pending = [job('e1', printer, 2), job('e2', printer, 2)];
    panel.streams[0].end();
    await until(() => panel.streams.length === 2 && b.connected, 3000, 'yeniden bağlanma');
    await until(() => panel.acks().filter((a) => a.attempt === 2).length === 2, 3000, 'yeniden teslim onayı');
    b.stop();
    await running;
    assert.equal(panel.calls.filter((c) => c.url === '/pos/bridge/hello').length, 2);
    assert.equal(panel.calls.filter((c) => c.url === '/pos/bridge/jobs' && c.method === 'GET').length, 2);
    assert.equal(fp.jobs.length, 2, 'yeniden teslimde ikinci baskı olmadı');
    const acks = panel.acks().map((a) => `${a.id}:${a.attempt}:${a.status}`);
    assert.deepEqual(acks.filter((a) => a.startsWith('e1')), ['e1:1:RECEIVED', 'e1:1:PRINTED', 'e1:2:PRINTED']);
    assert.deepEqual(acks.filter((a) => a.startsWith('e2')), ['e2:1:RECEIVED', 'e2:1:PRINTED', 'e2:2:PRINTED']);
    const cmdRes = panel.calls.find((c) => c.url === '/pos/bridge/commands/k1/result');
    assert.equal(cmdRes.body.errorCode, 'UNSUPPORTED');
    await fp.stop();
  });
});

describe('terazi ve yapılandırma', () => {
  it('terazi satırları okunur', async () => {
    assert.deepEqual(parseScaleLine('ST,GS,+  1.250kg'), { weightKg: 1.25, stable: true });
    assert.deepEqual(parseScaleLine('US,GS,+0.400kg'), { weightKg: 0.4, stable: false });
    assert.deepEqual(parseScaleLine('1250 g'), { weightKg: 1.25, stable: true });
    assert.deepEqual(parseScaleLine('0,75'), { weightKg: 0.75, stable: true });
    assert.equal(parseScaleLine('---'), null);
    const input = new PassThrough();
    const s = createScale({ baglanti: 'stdin' }, { stdin: input });
    await assert.rejects(() => s.read(), (e) => e.code === 'OFFLINE');
    input.write('ST,GS,+  2.000kg\n');
    await sleep(10);
    assert.deepEqual(await s.read(), { weightKg: 2, stable: true });
    s.close();
  });

  it('yalnız köprü kurulumunda satış anahtarı istenmez; yazıcı ayarları doğrulanır', () => {
    const c = normalizeConfig({ sunucu: 'https://x/api', kopru: { etkin: true }, yazdirma: { yazicilar: [{ ad: 'Mutfak', baglanti: 'ag', host: '10.0.0.5' }] } }, '/tmp');
    assert.equal(c.adaptor, 'yok');
    assert.equal(c.yazdirma.yazicilar[0].ad, 'Mutfak');
    assert.equal(c.kopru.zil.yontem, 'sistem');
    assert.throws(() => normalizeConfig({ sunucu: 'https://x/api' }), /anahtar/);
    assert.throws(() => normalizeConfig({ sunucu: 'https://x/api', kopru: { etkin: true }, yazdirma: { yazicilar: [{ ad: 'A', baglanti: 'seri' }] } }), /baglanti/);
    assert.throws(() => normalizeConfig({ sunucu: 'https://x/api', kopru: { etkin: true, token: 'yanlis' } }), /kopru.token/);
    // --kopru ile adaptörsüz yapılandırma da açılır.
    assert.equal(normalizeConfig({ sunucu: 'https://x/api' }, '/tmp', { kopru: true }).adaptor, 'yok');
    // Satış ajanıyla birlikte: adaptör korunur.
    assert.equal(normalizeConfig({ sunucu: 'https://x/api', anahtar: 'ikp_a', adaptor: 'ornek', kopru: { etkin: true } }, '/tmp').adaptor, 'ornek');
  });
});

it('logo GS v 0 ile ortalı basılır, satırlar ve kopyalar korunur', () => {
  const img = { kind: 'image', align: 'center', raster: { stride: 2, height: 1, bits: 'gAE=' } };
  const bytes = encodeDocument({ lines: [img, { text: 'TOPLAM' }] }, { copies: 2 });
  const raster = Buffer.from([27,97,1,29,118,48,0,2,0,1,0,128,1,10]);
  assert.ok(bytes.indexOf(raster) >= 0);
  assert.ok(bytes.indexOf('TOPLAM') > bytes.indexOf(raster));
  assert.ok(bytes.lastIndexOf(raster) > bytes.indexOf('TOPLAM'));
  for (const bad of [{ ...img.raster, height: 2 }, { ...img.raster, bits: '!!!!' }, { stride: -1 }]) {
    const safe = encodeDocument({ lines: [{ ...img, raster: bad }, { text: 'TOPLAM' }] });
    assert.ok(!safe.includes(Buffer.from([29,118,48])));
    assert.ok(safe.includes('TOPLAM'));
  }
});

it('barkod metni tarandığında ürün kodu değişmez', () => {
  for (const code of ['869000000001', '8690000000017', '000012345678', 'AB{12']) {
    const data = Buffer.from('{B' + code.replaceAll('{', '{{'), 'ascii');
    const bytes = encodeDocument({ lines: [{ kind: 'barcode', value: code }] });
    assert.ok(bytes.includes(Buffer.concat([Buffer.from([0x1d, 0x6b, 0x49, data.length]), data])));
  }
  for (const invalid of ['ŞEKER', 'x'.repeat(41), 'a\nb']) assert.throws(() => barcode(invalid), /Barkod/);
});

it('terazi bildirimi başarısızsa aynı ölçüm yeniden gönderilir, başarıdan sonra yinelenmez', async () => {
  const bridge = new Bridge(bridgeConfig('http://localhost', tmp()), { log: () => {} });
  bridge.connected = true;
  const weights = [];
  bridge.api = async (_, path, body) => {
    assert.equal(path, '/events');
    weights.push(body.payload.weightKg);
    if (weights.length === 1) throw new Error('offline');
  };
  const stable = { weightKg: 1.25, stable: true };
  await bridge.scaleEvent(stable);
  await bridge.scaleEvent(stable);
  await bridge.scaleEvent(stable);
  assert.deepEqual(weights, [1.25, 1.25]);
});

it('eski bağlantıdan dönen terazi yanıtı yeni okumayı engellemez, ara ölçümler elenir', async () => {
  const bridge = new Bridge(bridgeConfig('http://localhost', tmp()), { log: () => {} });
  bridge.connected = true;
  const weights = [];
  let finish;
  bridge.api = async (_, __, body) => {
    weights.push(body.payload.weightKg);
    if (weights.length === 1) await new Promise(resolve => { finish = resolve; });
  };
  const stable = { weightKg: 1.25, stable: true };
  const first = bridge.scaleEvent(stable);
  bridge.stream = {};
  await bridge.scaleEvent({ ...stable, weightKg: 2 });
  await bridge.scaleEvent(stable);
  finish();
  await first;
  assert.deepEqual(weights, [1.25, 1.25]);
});

it('terazi teslimi HTTP 200 içinde reddedilirse başarılı sayılmaz', async () => {
  const bridge = new Bridge(bridgeConfig('http://localhost', tmp()), { log: () => {} });
  bridge.connected = true;
  let calls = 0;
  bridge.api = async () => ({ ok: ++calls > 1 });
  for (let i = 0; i < 3; i++) await bridge.scaleEvent({ weightKg: 1.25, stable: true });
  assert.equal(calls, 2);
});

it('eski eşlemenin 403 onayı yalnız ilgili işi düşürür, yetki hatasında yeni onayı saklar', async () => {
  const replies = [
    Response.json({ code: 'POS_BRIDGE_NOT_ASSIGNED' }, { status: 403 }),
    Response.json({ code: 'POS_TERMINAL_INVALID' }, { status: 403 }),
    Response.json({ ok: true }),
  ];
  const b = new Bridge(bridgeConfig('http://localhost', tmp()), { log: () => {}, fetch: async () => replies.shift() });
  b.ack('eski', { attempt: 1, status: 'PRINTED' });
  b.ack('yeni', { attempt: 1, status: 'PRINTED' });
  const first = await b.flushAcks();
  assert.equal(first.dropped, 1);
  assert.equal(first.left, 1);
  assert.deepEqual([...b.pendingPrinted], ['yeni']);
  assert.equal((await b.flushAcks()).sent, 1);
  assert.equal(b.pendingPrinted.size, 0);
  b.stop();
});

it('baskı onayına boş veya geçersiz 200 gelirse yeniden başlatmada yalnız onay gönderilir', async () => {
  const cfg = bridgeConfig('http://localhost', tmp());
  const b = new Bridge(cfg, { log: () => {}, fetch: async () => Response.json({ok:false}) });
  b.ack('is', { attempt: 1, status: 'PRINTED' });
  assert.equal((await b.flushAcks()).left, 1);
  b.stop();
  const replies = [new Response('Bakım'), Response.json({}), Response.json({ok:true})];
  const restarted = new Bridge(cfg, {log: () => {}, fetch: async () => replies.shift()});
  assert.equal(restarted.pendingPrinted.has('is'), true);
  assert.equal((await restarted.flushAcks()).left, 1);
  assert.equal((await restarted.flushAcks()).left, 1);
  assert.equal((await restarted.flushAcks()).left, 0);
  restarted.stop();
});

it('ilk iş sorgusu başarısız olursa açık akışta yeniden istenir, aynı iş bir kez yazdırılır', async () => {
  const srv = fakePanel();
  const url = await srv.start();
  const b = new Bridge(bridgeConfig(url, tmp(), {kopru:{token:srv.st.token}}), {log: () => {}, minBackoffMs:20});
  const data = job('tekrar', { id:'p1' });
  let pulls = 0, prints = 0;
  const api = b.api.bind(b);
  b.api = async (m,path,...args) => {
    if (path !== '/jobs') return api(m,path,...args);
    if (++pulls === 1) throw new Error('Ağ kesildi');
    if (pulls === 2) return {};
    return { jobs:[data] };
  };
  b.driverFor = () => ({ send:async () => { prints++; } });
  const running = b.run();
  try {
    await until(() => pulls === 1);
    srv.send('job',data);
    await until(() => pulls === 3 && srv.acks().filter(a=>a.status==='PRINTED').length === 2);
    assert.equal(srv.streams.length, 1);
    assert.equal(prints, 1);
  } finally {
    b.stop();
    await running;
    await srv.stop();
  }
});

it('yarım kalan 503 akış yanıtı bağlantı döngüsünü kilitlemez', {timeout:3000}, async () => {
  const server = createServer((_req,res) => {
    res.writeHead(503);
    res.write('geçici');
    setTimeout(() => res.destroy(), 10);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const stream = openStream('http://127.0.0.1:' + server.address().port);
  try {
    await assert.rejects(stream.done);
  } finally {
    stream.close();
    server.close();
  }
});

it('yerel deneme paketi ajanın bütün kaynak dosyalarını içerir', () => {
  const kok = new URL('../', import.meta.url);
  const liste = new Set(readFileSync(new URL('../../scripts/local-agent-files.txt', kok), 'utf8').trim().split(/\r?\n/));
  for (const klasor of ['bin/', 'src/']) {
    for (const d of readdirSync(new URL(klasor, kok), { recursive: true, withFileTypes: true })) {
      if (!d.isFile()) continue;
      const yol = join(d.parentPath, d.name).replaceAll('\\', '/').split('/apps/kasa-ajani/').at(-1);
      assert.ok(liste.has(`apps/kasa-ajani/${yol}`), `${yol} scripts/local-agent-files.txt içinde yok`);
    }
  }
});
