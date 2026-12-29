/**
 * POS-6 müşteri ekranı ve boşta slaytlar uçtan uca: slayt yükleme sınırları
 * (görsel 2 MB, video 25 MB → 413; tür → 400), ürün kartı slaytı (fiyat
 * canlı), zaman aralığı ve arşiv, sıralama, oturumsuz dosya; müşteri ekranı
 * kimliği (eşlenmemiş 401, rolü başka 403 TERMINAL_ROLE), bağlanmamış ekran
 * UNCONFIGURED + kurulum adımları, panelden bağlama, satış terminalinden
 * push → durum (CART, PAYING + 60 sn QR, DONE + para üstü), "arka ekranda
 * adisyon göster" kapalıyken hep IDLE, canlı akış (SSE).
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { PrismaService } from '../src/db/prisma.service';
import { PosCustomerDisplayEvents } from '../src/pos/printing/customer-display-events';
import { receiptWorld, ReceiptWorld, sellingTerminal, ticketWith } from './pos6-receipt-kit';

jest.setTimeout(120_000);

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const png = (size: number) => Buffer.concat([PNG, Buffer.alloc(Math.max(0, size - PNG.length))]);
const mp4 = (size: number) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(Math.max(0, size - 12))]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('POS-6 müşteri ekranı ve slaytlar', () => {
  let w: ReceiptWorld;
  let app: INestApplication;
  let port: number;
  let kasa: Awaited<ReturnType<typeof sellingTerminal>>;
  let display: { id: string; deviceToken: string };
  const api = () => w.kit.api(w.A);
  const D = () => request(app.getHttpServer()).get('/pos/customer-display/state').set('Authorization', `Bearer ${display.deviceToken}`);
  const push = (body: object) => kasa.client.post('/pos/customer-display/push').send(body);
  const upload = (buf: Buffer, name: string, q: Record<string, unknown> = {}) =>
    api().post('/pos/slides/upload').query({ businessId: w.A.businessId, ...q }).attach('file', buf, { filename: name, contentType: 'application/octet-stream' });

  let uploadDir: string;

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'pos-slayt-'));
    process.env.UPLOAD_DIR = uploadDir;
    w = await receiptWorld();
    app = w.app;
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
    kasa = await sellingTerminal(w, 'Kasa');
    display = await w.kit.pairedTerminal(w.A, w.A.branchId, 'Müşteri ekranı');
  });
  afterAll(async () => {
    await w?.app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  describe('slaytlar', () => {
    it('görsel ≤ 2 MB, video ≤ 25 MB; türü olmayan dosya 400; dosya oturumsuz okunur', async () => {
      const img = (await upload(png(1024), 'a.png', { title: 'Kampanya', durationSec: '8' }).expect(201)).body;
      expect(img).toMatchObject({ kind: 'IMAGE', title: 'Kampanya', durationSec: 8, mime: 'image/png', live: true });
      const file = await request(app.getHttpServer()).get(img.url).expect(200);
      expect(file.headers['content-type']).toBe('image/png');
      expect(file.headers['x-content-type-options']).toBe('nosniff');

      const big = await upload(png(2 * 1024 * 1024 + 1), 'b.png').expect(413);
      expect(big.body.code).toBe('FILE_TOO_LARGE');
      const vid = (await upload(mp4(3 * 1024 * 1024), 'v.mp4').expect(201)).body;
      expect(vid).toMatchObject({ kind: 'VIDEO', mime: 'video/mp4', durationSec: 5 });
      await request(app.getHttpServer()).get(vid.url).set('Range', 'bytes=0-1')
        .expect(206).expect('Accept-Ranges', 'bytes').expect('Content-Range', 'bytes 0-1/3145728').expect('Content-Length', '2');
      await request(app.getHttpServer()).get(vid.url).set('Range', 'bytes=3145728-')
        .expect(416).expect('Content-Range', 'bytes */3145728');
      const huge = await upload(mp4(25 * 1024 * 1024 + 1), 'h.mp4').expect(413);
      expect(huge.body.code).toBe('FILE_TOO_LARGE');
      const txt = await upload(Buffer.from('merhaba dünya'), 'a.txt').expect(400);
      expect(txt.body.code).toBe('POS_SLIDE_TYPE');
      await api().post('/pos/slides/upload').query({ businessId: w.A.businessId }).expect(400);
      await request(app.getHttpServer()).get(`/pos/slides/files/${w.A.accountId}/00000000-0000-4000-8000-000000000000.png`).expect(404);
      await w.kit.api(w.B, w.B).post('/pos/slides/upload').query({ businessId: w.A.businessId }).attach('file', png(100), 'x.png').expect((r) => expect([403, 404]).toContain(r.status));
    });

    it('ürün kartı (fiyat canlı), zaman aralığı, arşiv, sıralama, silme', async () => {
      const prod = (await api().post('/pos/slides').send({ businessId: w.A.businessId, menuItemId: w.items.Latte, title: 'Günün kahvesi' }).expect(201)).body;
      expect(prod).toMatchObject({ kind: 'PRODUCT', product: { name: 'Latte', price: 9_500 } });
      await api().patch(`/pos/menu/items/${w.items.Latte}`).send({ price: 10_500 }).expect(200);
      let list = (await api().get('/pos/slides').query({ businessId: w.A.businessId }).expect(200)).body;
      expect(list.slides.find((s: any) => s.id === prod.id).product.price).toBe(10_500);
      expect(list.limits).toMatchObject({ imageBytes: 2 * 1024 * 1024, videoBytes: 25 * 1024 * 1024 });

      const past = new Date(Date.now() - 3_600_000).toISOString();
      const later = (await api().post('/pos/slides').send({ businessId: w.A.businessId, menuItemId: w.items['Izgara köfte'], startsAt: new Date(Date.now() - 7_200_000).toISOString(), endsAt: past }).expect(201)).body;
      expect(later).toMatchObject({ live: false, expired: true });
      await api().post('/pos/slides').send({ businessId: w.A.businessId, menuItemId: w.items.Latte, startsAt: past, endsAt: past }).expect(400);
      await api().patch(`/pos/slides/${prod.id}`).send({ durationSec: 301 }).expect(400);

      const ids = list.slides.map((s: any) => s.id).reverse();
      await api().put('/pos/slides/order').send({ businessId: w.A.businessId, ids }).expect(200);
      list = (await api().get('/pos/slides').query({ businessId: w.A.businessId }).expect(200)).body;
      expect(list.slides.slice(0, ids.length).map((s: any) => s.id)).toEqual(ids);

      const arch = (await api().patch(`/pos/slides/${later.id}`).send({ archived: true }).expect(200)).body;
      expect(arch.archived).toBe(true);
      expect((await api().get('/pos/slides').query({ businessId: w.A.businessId }).expect(200)).body.slides.some((s: any) => s.id === later.id)).toBe(false);
      expect((await api().get('/pos/slides').query({ businessId: w.A.businessId, archived: 'true' }).expect(200)).body.slides.some((s: any) => s.id === later.id)).toBe(true);
      await api().delete(`/pos/slides/${later.id}`).expect(200);
    });
  });

  describe('müşteri ekranı', () => {
    it('kimlik: eşlenmemiş 401, rolü müşteri ekranı olmayan 403 TERMINAL_ROLE', async () => {
      await request(app.getHttpServer()).get('/pos/customer-display/state').expect(401);
      await request(app.getHttpServer()).get('/pos/customer-display/state').set('Authorization', 'Bearer ipt_yok').expect(401);
      const r = await D().expect(403);
      expect(r.body.code).toBe('TERMINAL_ROLE');
    });

    it('rol verilince bağlanmamış ekran UNCONFIGURED ve kurulum adımları; panelden bağlanınca IDLE ve slaytlar', async () => {
      const profile = (await api().post('/pos/terminal-profiles').send({ businessId: w.A.businessId, name: 'Arka ekran', role: 'CUSTOMER_DISPLAY' }).expect(201)).body;
      await api().patch(`/pos/terminals/${display.id}`).send({ profileId: profile.id }).expect(200);
      const s = (await D().expect(200)).body;
      expect(s).toMatchObject({ mode: 'UNCONFIGURED', source: null, business: { name: 'Fişli Kafe' } });
      expect(s.setup.steps.length).toBeGreaterThanOrEqual(2);
      expect(s.slides.length).toBeGreaterThanOrEqual(2);

      const list = (await api().get('/pos/customer-displays').query({ businessId: w.A.businessId }).expect(200)).body;
      expect(list.displays).toEqual([expect.objectContaining({ terminalId: display.id, sourceTerminalId: null })]);
      expect(list.sources.map((x: any) => x.terminalId)).toEqual([kasa.id]);
      await api().put('/pos/customer-displays').send({ terminalId: kasa.id, sourceTerminalId: display.id }).expect(400);
      await api().put('/pos/customer-displays').send({ terminalId: display.id, sourceTerminalId: display.id }).expect(400);
      const assigned = (await api().put('/pos/customer-displays').send({ terminalId: display.id, sourceTerminalId: kasa.id }).expect(200)).body;
      expect(assigned).toMatchObject({ sourceTerminalId: kasa.id, sourceTerminalName: 'Kasa', mode: 'IDLE' });

      await api().put(`/pos/branch-info/${w.A.branchId}`).send({ wifi: [{ ssid: 'Misafir', password: 'kahve2026' }] }).expect(200);
      expect((await kasa.client.get('/pos/customer-display/local').expect(200)).body.displays).toEqual([expect.objectContaining({ id: display.id })]);
      await push({ mode: 'IDLE', displayId: kasa.id }).expect(404);
      await push({ mode: 'IDLE', displayId: display.id }).expect(200);
      const second = await w.kit.pairedTerminal(w.A, w.A.branchId, 'İkinci deneme ekranı');
      await api().patch('/pos/terminals/' + second.id).send({ profileId: profile.id }).expect(200);
      await api().put('/pos/customer-displays').send({ terminalId: second.id, sourceTerminalId: kasa.id }).expect(200);
      const ticket = await ticketWith(w, kasa.client, [{ item: 'Latte' }]);
      await push({ mode: 'CART', ticketId: ticket.id }).expect(200);
      expect((await D().expect(200)).body.mode).toBe('CART');
      await push({ mode: 'CART', ticketId: ticket.id, displayId: second.id }).expect(200);
      expect((await D().expect(200)).body).toMatchObject({ mode: 'IDLE', cart: null });
      const secondView = await request(app.getHttpServer()).get('/pos/customer-display/state').set('Authorization', 'Bearer ' + second.deviceToken).expect(200);
      expect(secondView.body.cart.ticketId).toBe(ticket.id);
      await api().put('/pos/customer-displays').send({ terminalId: second.id, sourceTerminalId: null }).expect(200);
      const idle = (await D().expect(200)).body;
      expect(idle).toMatchObject({ mode: 'IDLE', source: { id: kasa.id, name: 'Kasa' }, cart: null, wifi: [{ ssid: 'Misafir', password: 'kahve2026' }] });
      expect(idle.slides.every((x: any) => x.live)).toBe(true);
    });

    it('tasarım işletmede saklanır, iki ekran türüne yansır ve yazdırma ayarlarından bağımsızdır', async () => {
      const businessId = w.A.businessId;
      const design = { layout: 'SPLIT', showLogo: false, background: '#1D2939', fit: 'cover', welcome: 'Hoş geldiniz' };
      const url = '/pos/customer-displays/design';
      const list = async () => (await api().get('/pos/customer-displays').query({ businessId }).expect(200)).body;
      expect((await list()).design).toMatchObject({ layout: 'SLIDES', showLogo: true });
      await w.kit.api(w.B, w.B).put(url).send({ businessId, design }).expect(r => expect([403, 404]).toContain(r.status));
      for (const invalid of [{ layout: 'HTML' }, { welcome: 'a'.repeat(101) }, { showLogo: 'false' }, { background: 'url(x)' }, { fit: 'scale' }, { style: {} }]) {
        await api().put(url).send({ businessId, design: { ...design, ...invalid } }).expect(400);
      }
      await api().put('/pos/print-settings').send({ businessId, values: { billCopies: 3 } }).expect(200);
      const config = jest.fn();
      const unsubscribe = app.get(PosCustomerDisplayEvents).subscribe(display.id, config);
      try {
        await api().put(url).send({ businessId, design: { ...design, welcome: ' Hoş geldiniz ' } }).expect(200, { design });
        expect(config).toHaveBeenCalledWith(expect.objectContaining({ type: 'config' }));
      } finally { unsubscribe(); }
      expect((await api().get('/pos/print-settings').query({ businessId }).expect(200)).body.values.billCopies).toBe(3);
      await api().put('/pos/print-settings').send({ businessId, values: { billCopies: 1 } }).expect(200);
      expect((await list()).design).toEqual(design);
      expect((await D().expect(200)).body.design).toEqual(design);
      expect((await kasa.client.get('/pos/customer-display/local').expect(200)).body.design).toEqual(design);
    });

    it('karekod ve kalan tutar yalnız kendi şubesindeki bekleyen ödemeden gelir, iptal edilince silinir', async () => {
      const method = (await api().post('/pos/payment-methods').send({
        businessId: w.A.businessId, kind: 'MOBILE', name: 'Deneme karekodu', terminalType: 'BANK_QR',
      }).expect(201)).body;
      const ticket = await ticketWith(w, kasa.client, [{ item: 'Latte' }]);
      const t = (await w.kit.cmd(kasa.client, ticket, { type: 'PAY', mode: 'AMOUNT', amount: 3000, paymentMethodId: method.id })).ticket;
      await push({ ticketId: t.id, mode: 'PAYING' }).expect(200);
      expect((await D().expect(200)).body).toMatchObject({
        mode: 'PAYING', cart: { remaining: ticket.total - 3000 }, qr: { value: t.payments[0].qrPayload, expiresAt: t.payments[0].qrExpiresAt },
      });
      await kasa.client.post(`/pos/tickets/${t.id}/payments/${t.payments[0].id}/cancel`).expect(200);
      expect((await D().expect(200)).body).toMatchObject({ qr: null, cart: { remaining: ticket.total } });
      await push({ mode: 'IDLE' }).expect(200);
    });

    it('başka hesabın terminali bu fişi müşteri ekranına gönderemez', async () => {
      const t = await ticketWith(w, kasa.client, [{ item: 'Latte' }], true);
      const other = await w.kit.invite('Personel', [{ branchId: w.B.branchId }], 'Deneme çalışanı', w.B);
      await w.kit.api(w.B, w.B).put(`/pos/staff/${other.membershipId}/pin`).send({ pin: '1357' }).expect(200);
      const { deviceToken } = await w.kit.pairedTerminal(w.B, w.B.branchId, 'Diğer kasa');
      const session = await w.kit.login(deviceToken, other.membershipId, '1357');
      expect((await w.kit.terminal(deviceToken, session).get('/pos/customer-display/local').expect(200)).body.displays).toEqual([]);
      await w.kit.terminal(deviceToken, session).post('/pos/customer-display/push').send({ mode: 'IDLE', displayId: display.id }).expect(404);
      await w.kit.terminal(deviceToken, session).post('/pos/customer-display/push').send({ ticketId: t.id, mode: 'DONE' }).expect(404);
    });

    it('ödenmemiş adisyon, iptal ve birleşme sonrası yanlış ödeme onayı göstermez', async () => {
      const t = await ticketWith(w, kasa.client, [{ item: 'Latte' }]);
      const blank = { mode: 'IDLE', cart: null, qr: null, changeDue: null };
      await push({ ticketId: t.id, mode: 'DONE' }).expect(200);
      expect((await D().expect(200)).body).toMatchObject(blank);
      for (const status of ['CANCELLED', 'MERGED'] as const) {
        await push({ ticketId: t.id, mode: 'PAYING', qr: 'https://odeme.example/old' }).expect(200);
        await app.get(PrismaService).run({ accountId: w.A.accountId }, tx =>
          tx.posTicket.update({ where: { id: t.id }, data: { status, closedAt: new Date() } }));
        expect((await D().expect(200)).body).toMatchObject(blank);
        await push({ ticketId: t.id, mode: 'DONE' }).expect(200);
        expect((await D().expect(200)).body).toMatchObject(blank);
      }
      await push({ mode: 'IDLE' }).expect(200);
    });

    it('push → durum: CART, PAYING (QR 60 sn), DONE (para üstü); canlı akış', async () => {
      const stream = await openStream(port, display.deviceToken);
      await waitFor(() => app.get(PosCustomerDisplayEvents).listeners(display.id) === 1);
      let t = await ticketWith(w, kasa.client, [{ item: 'Latte' }, { item: 'Latte' }]);
      const cart = (await push({ ticketId: t.id, mode: 'CART' }).expect(200)).body;
      expect(cart).toEqual({ displays: 1, mode: 'CART', qrExpiresInSec: null });
      await waitFor(() => stream.events.some((e) => e.event === 'state'));
      let s = (await D().expect(200)).body;
      expect(s.mode).toBe('CART');
      expect(s.cart).toMatchObject({ ticketId: t.id, number: t.number, itemCount: 2, total: t.total, remaining: t.total });
      expect(s.cart.lines).toEqual([expect.objectContaining({ name: 'Latte', quantity: 2, total: t.total })]);

      await push({ mode: 'CART' }).expect(400);
      await push({ ticketId: t.id, mode: 'PAYING', qr: 'https://odeme.example/q/123' }).expect(200);
      s = (await D().expect(200)).body;
      expect(s).toMatchObject({ mode: 'PAYING', qr: { value: 'https://odeme.example/q/123' } });
      expect(new Date(s.qr.expiresAt).getTime() - Date.now()).toBeGreaterThan(50_000);
      // 60 sn dolunca QR kalkar.
      await app.get(PrismaService).run({ accountId: w.A.accountId }, (tx) =>
        tx.posCustomerDisplay.update({ where: { terminalId: display.id }, data: { data: { qr: { value: 'x', expiresAt: new Date(Date.now() - 1).toISOString() } } } }),
      );
      expect((await D().expect(200)).body).toMatchObject({ mode: 'PAYING', qr: null });

      t = (await w.kit.cmd(kasa.client, t, { type: 'PAY', paymentMethodId: w.cash.id, tendered: t.total + 1_000 })).ticket;
      await push({ ticketId: t.id, mode: 'DONE', changeDue: 9_999 }).expect(200);
      s = (await D().expect(200)).body;
      expect(s).toMatchObject({ mode: 'DONE', changeDue: 1_000, cart: { status: 'PAID', remaining: 0 } });
      await push({ mode: 'IDLE' }).expect(200);
      expect((await D().expect(200)).body.mode).toBe('IDLE');
      stream.close();
    });

    it('dövizle alınan son ödemeyi gösterir; ardından yerel ödeme gelince döviz satırı kalkar', async () => {
      await api().put('/pos-admin/currency-rates').send({ businessId: w.A.businessId, rates: [{ code: 'EUR', rate: 44 }] }).expect(200);
      let t = await ticketWith(w, kasa.client, [{ item: 'Latte' }]);
      await push({ ticketId: t.id, mode: 'PAYING' }).expect(200);
      expect((await D().expect(200)).body.cart.foreign).toBeNull();
      const pay = async (body: object) => { t = (await w.kit.cmd(kasa.client, t, { type: 'PAY', paymentMethodId: w.cash.id, ...body })).ticket; };
      await pay({ mode: 'FULL', foreign: { code: 'EUR', amount: 100, rate: 44 } });
      expect((await D().expect(200)).body).toMatchObject({
        mode: 'PAYING', currency: 'TRY', cart: { remaining: t.total - 4_400, foreign: { code: 'EUR', amount: 100, rate: 44 } },
      });
      await pay({ mode: 'AMOUNT', amount: 1_000 });
      expect((await D().expect(200)).body.cart).toMatchObject({ remaining: t.total - 5_400, foreign: null });
      await pay({ mode: 'FULL', foreign: { code: 'EUR', amount: 1_000, rate: 44 } });
      await push({ ticketId: t.id, mode: 'DONE' }).expect(200);
      expect((await D().expect(200)).body).toMatchObject({
        mode: 'DONE', changeDue: 44_000 - (t.total - 5_400), cart: { foreign: { code: 'EUR', amount: 1_000, rate: 44 } },
      });
      await push({ mode: 'IDLE' }).expect(200);
    });

    it('"arka ekranda adisyon göster" kapalı: hep boşta slayt; müşteri ekranı push yapamaz', async () => {
      const t = await ticketWith(w, kasa.client, [{ item: 'Latte' }]);
      await api().put('/pos/print-settings').send({ businessId: w.A.businessId, values: { customerDisplayTicket: false } }).expect(200);
      await push({ ticketId: t.id, mode: 'CART' }).expect(200);
      expect((await D().expect(200)).body).toMatchObject({ mode: 'IDLE', showTicket: false, cart: null });
      await api().put('/pos/print-settings').send({ businessId: w.A.businessId, values: { customerDisplayTicket: true } }).expect(200);
      expect((await D().expect(200)).body.mode).toBe('CART');
      // Personel oturumu olmadan push yok.
      await request(app.getHttpServer()).post('/pos/customer-display/push').set('Authorization', `Bearer ${kasa.deviceToken}`).send({ mode: 'IDLE' }).expect(401);
    });
  });
});

async function waitFor(pred: () => boolean, ms = 3_000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('Beklenen durum gelmedi.');
    await sleep(20);
  }
}

function openStream(port: number, token: string): Promise<{ events: { event: string; data: unknown }[]; close(): void }> {
  return new Promise((resolve, reject) => {
    const events: { event: string; data: unknown }[] = [];
    const req = http.get({ host: '127.0.0.1', port, path: '/pos/customer-display/stream', headers: { Authorization: `Bearer ${token}` }, agent: false }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buf += chunk;
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (ev) events.push({ event: ev, data: data ? JSON.parse(data) : null });
        }
      });
      res.on('error', () => undefined);
      resolve({ events, close: () => req.destroy() });
    });
    req.on('error', (err) => ((err as NodeJS.ErrnoException).code === 'ECONNRESET' ? undefined : reject(err)));
  });
}
