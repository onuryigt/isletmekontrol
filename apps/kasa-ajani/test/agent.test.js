import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { Agent } from '../src/agent.js';
import { ConfigError, normalizeConfig } from '../src/config.js';
import { parseCsv, detectDelimiter } from '../src/csv.js';
import { discover, mask } from '../src/discovery.js';
import { fileToItems, globToRegExp } from '../src/adapters/klasor.js';
import { FileQueue } from '../src/queue.js';

/** Panelin yerine geçen küçük sunucu: istekleri kaydeder, yanıtı testin verdiği işleve bırakır. */
function fakePanel() {
  const calls = [];
  let handler = () => ({ status: 200, body: { ok: true } });
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const call = { method: req.method, url: req.url, auth: req.headers.authorization, body: data ? JSON.parse(data) : null };
      calls.push(call);
      const r = handler(call);
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(r.body));
    });
  });
  return {
    calls,
    set: (h) => (handler = h),
    start: () => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}/api`))),
    stop: () => new Promise((ok) => server.close(ok)),
  };
}

const tmp = () => mkdtempSync(join(tmpdir(), 'kasa-ajani-'));

function config(url, dir, extra = {}) {
  return normalizeConfig({ sunucu: url, anahtar: 'ikp_deneme', adaptor: 'klasor', klasor: { yol: join(dir, 'disa'), bicim: 'json' }, ...extra }, dir);
}

/** Dosyayı yazar ve "yazma bitti" sayılacak kadar eski gösterir. */
function writeOld(file, text) {
  writeFileSync(file, text);
  const t = new Date(Date.now() - 60_000);
  utimesSync(file, t, t);
}

describe('yapılandırma', () => {
  it('eksik ve hatalı alanlar Türkçe hatayla reddedilir', () => {
    assert.throws(() => normalizeConfig({}), ConfigError);
    assert.throws(() => normalizeConfig({ sunucu: 'https://x', anahtar: 'yanlis', adaptor: 'ornek' }), /anahtar/);
    assert.throws(() => normalizeConfig({ sunucu: 'https://x', anahtar: 'ikp_a', adaptor: 'veritabani' }), /adaptor/);
    assert.throws(() => normalizeConfig({ sunucu: 'https://x', anahtar: 'ikp_a', adaptor: 'klasor' }), /klasor.yol/);
    const c = normalizeConfig({ sunucu: 'https://x/api/', anahtar: 'ikp_a', adaptor: 'ornek' }, '/tmp');
    assert.equal(c.sunucu, 'https://x/api');
    assert.equal(c.zamanlama.kalpAtisiSaniye, 60);
  });
});

describe('CSV ve dosya okuma', () => {
  it('ayraç bulunur; tırnak, satır içi yeni satır ve BOM okunur', () => {
    assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
    const rows = parseCsv('﻿Fiş No;Tutar;Not\n"F1";"45,50";"iki\nsatır"\n\nF2;30;"""alıntı"""\n');
    assert.deepEqual(rows, [
      ['Fiş No', 'Tutar', 'Not'],
      ['F1', '45,50', 'iki\nsatır'],
      ['F2', '30', '"alıntı"'],
    ]);
  });

  it('JSON dosyası satış, fiyat ve Z gönderimlerine bölünür; CSV tablo olarak gider', () => {
    const sales = Array.from({ length: 501 }, (_, i) => ({ externalId: `s${i}` }));
    const items = fileToItems('a.json', JSON.stringify({ sales, zReports: [{ zNo: '1' }] }), 'json');
    assert.deepEqual(items.map((i) => i.endpoint), ['', '', 'z-reports']);
    assert.equal(items[0].body.sales.length, 500);
    const csv = fileToItems('b.csv', 'A;B\n1;2\n', 'csv');
    assert.deepEqual(csv, [{ endpoint: 'rows', body: { fileName: 'b.csv', rows: [['A', 'B'], ['1', '2']] }, kaynak: 'b.csv' }]);
    assert.throws(() => fileToItems('c.json', '{"baska": 1}', 'json'), /tanınan bir alan yok/);
    assert.ok(globToRegExp('*.CSV').test('satis.csv'));
    assert.ok(!globToRegExp('*.csv').test('satis.csv.tmp'));
  });

  it('keşif başlıkları gösterir, kişisel olabilecek değerleri maskeler', () => {
    const dir = tmp();
    mkdirSync(join(dir, 'disa'));
    writeFileSync(join(dir, 'disa', 'satis.csv'), 'Fiş;Müşteri tel;E-posta;Tutar\nF1;0532 123 45 67;ali@ornek.com;10\n');
    const cfg = normalizeConfig({ sunucu: 'http://x', anahtar: 'ikp_a', adaptor: 'klasor', klasor: { yol: 'disa', bicim: 'csv' } }, dir);
    const r = discover(cfg);
    assert.equal(r.uyanDosya, 1);
    assert.deepEqual(r.dosyalar[0].basliklar, ['Fiş', 'Müşteri tel', 'E-posta', 'Tutar']);
    assert.deepEqual(r.dosyalar[0].ornekSatirlar[0], ['F1', '*********67', '***@ornek.com', '10']);
    assert.equal(mask('12'), '12');
  });
});

describe('kuyruk', () => {
  it('sırayı korur, dolunca durur, reddedileni nedeniyle ayırır', () => {
    const dir = tmp();
    const q = new FileQueue(join(dir, 'kuyruk'), 2);
    q.push({ endpoint: '', body: { n: 1 } });
    q.push({ endpoint: '', body: { n: 2 } });
    assert.throws(() => q.push({ endpoint: '', body: { n: 3 } }), /Kuyruk dolu/);
    const names = q.list();
    assert.deepEqual(names.map((n) => q.read(n).body.n), [1, 2]);
    q.reject(names[0], 'VALIDATION: hatalı');
    assert.equal(q.length, 1);
    assert.equal(q.rejectedCount(), 1);
    assert.match(readFileSync(join(dir, 'hatali', `${names[0]}.neden.txt`), 'utf8'), /VALIDATION/);
  });
});

describe('ajan ve panel', () => {
  const panel = fakePanel();
  let url;
  before(async () => {
    url = await panel.start();
  });
  after(() => panel.stop());

  it('kalp atışı kimlik ve kuyruk uzunluğunu gönderir; kimlik kalıcıdır', async () => {
    const dir = tmp();
    panel.set(() => ({ status: 200, body: { agentId: 'a1', paused: false, heartbeatSeconds: 60 } }));
    const a = new Agent(config(url, dir), { quiet: true });
    await a.heartbeat();
    const hb = panel.calls.at(-1);
    assert.equal(hb.url, '/api/integrations/sales/heartbeat');
    assert.equal(hb.auth, 'Bearer ikp_deneme');
    assert.match(hb.body.instanceId, /^ajan-[0-9a-f]{16}$/);
    assert.equal(hb.body.queueLength, 0);
    const again = new Agent(config(url, dir), { quiet: true });
    assert.equal(again.state.data.instanceId, hb.body.instanceId);
  });

  it('klasördeki dosya okunur, gönderilir, "islenen" klasörüne taşınır; yazılmakta olan dosya beklenir', async () => {
    const dir = tmp();
    const disa = join(dir, 'disa');
    mkdirSync(disa);
    writeOld(join(disa, 'f1.json'), JSON.stringify({ sales: [{ externalId: 'a' }] }));
    writeFileSync(join(disa, 'yeni.json'), JSON.stringify({ sales: [{ externalId: 'b' }] }));
    panel.calls.length = 0;
    panel.set((c) => (c.url.endsWith('/heartbeat') ? { status: 200, body: { paused: false } } : { status: 200, body: { received: 1, created: 1 } }));
    const a = new Agent(config(url, dir), { quiet: true });
    const r = await a.tick();
    assert.deepEqual(r, { sent: 1, rejected: 0, left: 0 });
    const push = panel.calls.find((c) => c.url === '/api/integrations/sales');
    assert.deepEqual(push.body, { sales: [{ externalId: 'a' }] });
    assert.ok(existsSync(join(disa, 'islenen', 'f1.json')));
    assert.ok(existsSync(join(disa, 'yeni.json')));
  });

  it('bağlantı yokken veri kuyrukta kalır; duraklatmada bekler; hatalı gönderim ayrılır', async () => {
    const dir = tmp();
    const disa = join(dir, 'disa');
    mkdirSync(disa);
    writeOld(join(disa, 'f1.json'), JSON.stringify({ sales: [{ externalId: 'a' }] }));
    writeOld(join(disa, 'f2.json'), JSON.stringify({ sales: [{ externalId: 'b' }] }));

    // Sunucu hatası: ikisi de kuyrukta kalır.
    panel.set((c) => (c.url.endsWith('/heartbeat') ? { status: 200, body: {} } : { status: 503, body: { message: 'bakım' } }));
    const a = new Agent(config(url, dir), { quiet: true });
    let r = await a.tick();
    assert.equal(r.left, 2);
    assert.equal(a.state.data.lastErrorCode, 'SERVER_ERROR');

    // Duraklatılmış kaynak: 423, kuyruk bekler.
    a.retryAt = 0;
    panel.set((c) => (c.url.endsWith('/heartbeat') ? { status: 200, body: {} } : { status: 423, body: { code: 'SOURCE_PAUSED', message: 'duraklatıldı' } }));
    r = await a.flush();
    assert.equal(r.left, 2);
    assert.equal(a.paused, true);

    // Devam: ilk gönderim reddedilir (400), ikincisi gider.
    a.paused = false;
    let n = 0;
    panel.set(() => (++n === 1 ? { status: 400, body: { code: 'VALIDATION', message: ['total sayı olmalı'] } } : { status: 200, body: { received: 1 } }));
    r = await a.flush();
    assert.deepEqual(r, { sent: 1, rejected: 1, left: 0 });
    const reasons = readdirSync(join(dir, 'kasa-ajani-veri', 'hatali')).filter((f) => f.endsWith('.txt'));
    assert.equal(reasons.length, 1);
  });

  it('bağlantı testi şubeyi döner ve örnek veriyle kuru deneme yapar', async () => {
    const dir = tmp();
    panel.calls.length = 0;
    panel.set((c) =>
      c.url.endsWith('/me')
        ? { status: 200, body: { branch: { name: 'Merkez' }, business: { name: 'Kafe' }, source: { name: 'Yerel kasa ajanı', paused: false } } }
        : { status: 200, body: { dryRun: true, received: 3 } },
    );
    const a = new Agent(normalizeConfig({ sunucu: url, anahtar: 'ikp_x', adaptor: 'ornek' }, dir), { quiet: true });
    const r = await a.test();
    assert.equal(r.sube, 'Merkez');
    assert.deepEqual(r.deneme, { dryRun: true, received: 3 });
    assert.ok(panel.calls.some((c) => c.url === '/api/integrations/sales?dryRun=1'));
    // Anahtar hatası Türkçe iletiyle gelir.
    panel.set(() => ({ status: 401, body: { code: 'KEY_REVOKED', message: 'Bu kasa anahtarı iptal edilmiş.' } }));
    await assert.rejects(() => a.me(), (e) => e.code === 'KEY_REVOKED' && /iptal/.test(e.message));
  });

  it('örnek adaptör varsayılan olarak kuru deneme gönderir', async () => {
    const dir = tmp();
    panel.calls.length = 0;
    panel.set(() => ({ status: 200, body: { dryRun: true, received: 1 } }));
    const a = new Agent(normalizeConfig({ sunucu: url, anahtar: 'ikp_x', adaptor: 'ornek', ornek: { fisPerTur: 1 } }, dir), { quiet: true });
    await a.read();
    const r = await a.flush();
    assert.equal(r.sent, 1);
    assert.ok(panel.calls.some((c) => c.url === '/api/integrations/sales?dryRun=1'));
    assert.equal(normalizeConfig({ sunucu: url, anahtar: 'ikp_x', adaptor: 'ornek', ornek: { gercek: true } }, dir).ornek.gercek, true);
  });

  it('geçmiş aktarma aralıktaki günleri kuyruğa alır', async () => {
    const dir = tmp();
    const a = new Agent(normalizeConfig({ sunucu: url, anahtar: 'ikp_x', adaptor: 'ornek', ornek: { fisPerTur: 2 } }, dir), { quiet: true });
    await a.history(new Date('2026-11-01T00:00:00Z'), new Date('2026-11-03T00:00:00Z'));
    assert.equal(a.queue.length, 3);
    const first = a.queue.read(a.queue.list()[0]);
    assert.equal(first.body.sales.length, 2);
    assert.match(first.body.sales[0].soldAt, /^2026-11-01T/);
    assert.equal(a.state.data.gecmis.baslangic, '2026-11-01');
  });
});

it('kasa saati geri alındığında eski kayıt ezilmez ve gönderim sırası korunur', () => {
  const dir = tmp();
  const old = '009999999999999-999999.json';
  writeFileSync(join(dir, old), JSON.stringify({ n: 1 }));
  new FileQueue(dir).push({ n: 2 });
  const q = new FileQueue(dir);
  q.push({ n: 3 });
  assert.deepEqual(q.list().map(name => q.read(name).n), [1, 2, 3]);
});

it('satışa ait geçerli teslim bilgisi gelmeden kuyruk kaydı silinmez', async () => {
  const dir = tmp();
  let reply;
  const a = new Agent(config('http://localhost', dir), { quiet: true, fetch: async () => reply });
  a.queue.push({ endpoint:'', body: { sales: [{ externalId: 'K1' }] } });
  for (const response of [
    new Response('Bakım'),
    new Response(null, {status: 204}),
    new Response('{}', {status: 408}),
    Response.json({ ok:false, received:1 }),
    Response.json({ received:0 }),
    Response.json({ received:1, dryRun:true }),
    Response.json({}),
  ]) {
    reply = response;
    assert.deepEqual(await a.flush(), {sent:0,rejected:0,left:1});
  }
  reply = Response.json({received:1});
  assert.deepEqual(await a.flush(), {sent:1,rejected:0,left:0});
});

it('CSV, fiyat ve Z raporlarının kendi teslim yanıtları kabul edilir', async () => {
  const replies = [{ fileName: 's.csv', rowCount: 0 }, { fileName: 's.csv', rowCount: 1 }, { received: 1 }, { received: 1 }];
  const a = new Agent(config('http://localhost', tmp()), {quiet:true, fetch: async () => Response.json(replies.shift())});
  a.queue.push({endpoint:'rows',body:{fileName:'s.csv',rows:[['id'],['1']]}});
  a.queue.push({endpoint:'price-changes',body:{priceChanges:[{}]}});
  a.queue.push({endpoint:'z-reports',body:{zReports:[{}]}});
  assert.deepEqual(await a.flush(), {sent:0,rejected:0,left:3});
  assert.deepEqual(await a.flush(), {sent:3,rejected:0,left:0});
});

it('kısmen reddedilen CSV satırları inceleme için saklanır ve kendiliğinden tekrar gönderilmez', async () => {
  const a = new Agent(config('http://localhost', tmp()), {quiet:true, fetch: async () =>
    Response.json({fileName:'s.csv',rowCount:2,receipts:1,errors:[{row:3,message:'geçersiz tutar'}]})});
  a.queue.push({endpoint:'rows',body:{fileName:'s.csv',rows:[['id'],['1'],['2']]}});
  assert.deepEqual(await a.flush(), {sent:0,rejected:1,left:0});
  assert.equal(a.queue.rejectedCount(),1);
  assert.equal(a.state.data.lastErrorCode,'ROW_ERRORS');
  const reason = readdirSync(a.queue.rejectedDir).find(name => name.endsWith('.neden.txt'));
  assert.match(readFileSync(join(a.queue.rejectedDir,reason),'utf8'), /\(3\)/);
});
