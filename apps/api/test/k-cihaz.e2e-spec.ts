/**
 * k-cihaz uçtan uca: numaratör ses düzeyi/tekrar ve panoya özel logo; kiosk
 * slaytları (müşteri ekranından ayrı küme); cari kart içe aktarma (deneme,
 * yazma, atlama, dosya içi tekrar); zimmet kişi seçicisi ve ayrılan personelde
 * kalan zimmet uyarısı.
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180000);

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.alloc(64)]);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('k-cihaz', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  let uploadDir: string;
  let latte: string;

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'k-cihaz-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Cihazlı Kafe');
    const stationId = (await a.api.post('/pos/stations').send({ businessId: a.businessId, name: 'Hazırlık', isDefault: true }).expect(201)).body.id;
    await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Hazırlık', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
    await a.save('/menu', { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true });
    latte = (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name: 'Latte', price: 9_500, taxRateBp: 1000 }).expect(201)).body.id;
    await a.api.put('/modules/FINANCE').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  describe('numaratör', () => {
    let boardId: string, key: string;
    const logo = () => request(app.getHttpServer()).get(`/pos/board/${key}/logo`);

    it('ses düzeyi ve tekrar saklanır, TV ekranına gider; sınır dışı 400; yeni ses türleri kabul edilir', async () => {
      const created = (await a.api.post('/pos/order-boards').send({ branchId: a.branchId, name: 'Salon TV', soundKind: 'DOORBELL', soundVolume: 60, soundRepeat: 2 }).expect(201)).body;
      boardId = created.board.id;
      key = created.key;
      expect(created.board).toMatchObject({ soundKind: 'DOORBELL', soundVolume: 60, soundRepeat: 2, ownLogo: false });
      const screen = (await request(app.getHttpServer()).get(`/pos/board/${key}`).expect(200)).body;
      expect(screen.board).toMatchObject({ soundKind: 'DOORBELL', soundVolume: 60, soundRepeat: 2 });
      for (const soundKind of ['MARIMBA', 'ARPEGGIO', 'FANFARE', 'GONG', 'SWEEP']) await a.api.patch(`/pos/order-boards/${boardId}`).send({ soundKind }).expect(200);
      await a.api.patch(`/pos/order-boards/${boardId}`).send({ soundVolume: 5 }).expect(400);
      await a.api.patch(`/pos/order-boards/${boardId}`).send({ soundRepeat: 4 }).expect(400);
      await a.api.patch(`/pos/order-boards/${boardId}`).send({ soundKind: 'SIREN' }).expect(400);
    });

    it('panoya özel logo: yüklenince logo göster açılır ve TV logoyu alır; kaldırılınca 204 (işletme logosu yok)', async () => {
      await logo().expect(204);
      await a.api.post(`/pos/order-boards/${boardId}/logo`).attach('file', Buffer.from('düz metin'), { filename: 'x.txt', contentType: 'text/plain' }).expect(400);
      const up = (await a.api.post(`/pos/order-boards/${boardId}/logo`).attach('file', PNG, { filename: 'logo.png', contentType: 'image/png' }).expect(200)).body;
      expect(up.board).toMatchObject({ ownLogo: true, showLogo: true });
      const tv = await logo().expect(200);
      expect(tv.headers['content-type']).toContain('image/png');
      await a.api.get(`/pos/order-boards/${boardId}/logo`).expect(200);
      const row = (await db.query('SELECT logo_key FROM pos_order_boards WHERE id = $1', [boardId])).rows[0];
      expect(row.logo_key).toMatch(new RegExp(`/settings/logo/${boardId}/`));
      const gone = (await a.api.delete(`/pos/order-boards/${boardId}/logo`).expect(200)).body;
      expect(gone.board.ownLogo).toBe(false);
      await logo().expect(204);
    });
  });

  describe('kiosk slaytları', () => {
    async function kioskDevice() {
      const t = await a.kit.pairedTerminal(a.owner, a.branchId, 'KIOSK');
      const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
      await a.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
      return a.kit.terminal(t.deviceToken);
    }

    it('slayt ekranı seçilir; kiosk yalnız "Kiosk" ve "İkisi de" slaytlarını alır, ürün kartında fiyat canlı', async () => {
      const pay = (await a.api.post('/pos/slides').send({ businessId: a.businessId, menuItemId: latte, title: 'Kasa' }).expect(201)).body;
      const kioskOnly = (await a.api.post('/pos/slides').send({ businessId: a.businessId, menuItemId: latte, title: 'Kiosk kartı', screen: 'KIOSK', durationSec: 8 }).expect(201)).body;
      const img = (await a.api.post('/pos/slides/upload').query({ businessId: a.businessId, screen: 'BOTH' }).attach('file', PNG, { filename: 'a.png', contentType: 'image/png' }).expect(201)).body;
      expect([pay.screen, kioskOnly.screen, img.screen]).toEqual(['PAY', 'KIOSK', 'BOTH']);
      await a.api.post('/pos/slides').send({ businessId: a.businessId, menuItemId: latte, screen: 'TV' }).expect(400);

      const kiosk = await kioskDevice();
      let m = (await kiosk.get('/pos/qr/kiosk').expect(200)).body;
      expect(m.kioskSlides.map((s: { id: string }) => s.id).sort()).toEqual([kioskOnly.id, img.id].sort());
      expect(m.kioskSlides.find((s: { id: string }) => s.id === kioskOnly.id)).toMatchObject({ kind: 'PRODUCT', durationSec: 8, product: { name: 'Latte', price: 9_500 } });

      await a.api.patch(`/pos/slides/${pay.id}`).send({ screen: 'BOTH' }).expect(200);
      await a.api.patch(`/pos/slides/${kioskOnly.id}`).send({ screen: 'PAY' }).expect(200);
      m = (await kiosk.get('/pos/qr/kiosk').expect(200)).body;
      expect(m.kioskSlides.map((s: { id: string }) => s.id).sort()).toEqual([pay.id, img.id].sort());
      const rows = (await db.query('SELECT id, screen FROM pos_slides WHERE id = ANY($1::uuid[])', [[pay.id, kioskOnly.id]])).rows;
      expect(Object.fromEntries(rows.map((r: { id: string; screen: string }) => [r.id, r.screen]))).toEqual({ [pay.id]: 'BOTH', [kioskOnly.id]: 'PAY' });
    });
  });

  describe('QR menü afişi', () => {
    it('yalnız QR menü için seçilen görsel ve ürün afişi, sırayla ve süresi içinde misafir menüsünde görünür; video olamaz', async () => {
      const table = await a.table();
      const token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
      const guest = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body;
      expect(await guest()).not.toHaveProperty('banners');
      const upload = (screen: string, file: Buffer, name: string) => a.api.post('/pos/slides/upload').query({ businessId: a.businessId, screen, title: 'Yaz' }).attach('file', file, { filename: name });
      const img = (await upload('QR', PNG, 'a.png').expect(201)).body;
      const card = (await a.api.post('/pos/slides').send({ businessId: a.businessId, menuItemId: latte, screen: 'QR' }).expect(201)).body;
      const old = (await a.api.post('/pos/slides').send({ businessId: a.businessId, menuItemId: latte, screen: 'QR', endsAt: '2020-01-01T00:00:00Z' }).expect(201)).body;
      expect((await guest()).banners).toEqual([{ id: img.id, title: 'Yaz', url: img.url }, { id: card.id, title: null, itemId: latte }]);
      await a.api.put('/pos/slides/order').send({ businessId: a.businessId, ids: [card.id, img.id, old.id] }).expect(200);
      expect((await guest()).banners.map((b: { id: string }) => b.id)).toEqual([card.id, img.id]);
      // Tükenen ürünün afişi düşer; kiosk ve kasa ekranı QR afişini almaz.
      await a.api.patch('/pos/menu/items/' + latte).send({ active: false }).expect(200);
      expect((await guest()).banners.map((b: { id: string }) => b.id)).toEqual([img.id]);
      await a.api.patch('/pos/menu/items/' + latte).send({ active: true }).expect(200);
      const video = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(64)]);
      expect((await upload('QR', video, 'a.mp4').expect(400)).body.code).toBe('POS_SLIDE_TYPE');
      const clip = (await upload('PAY', video, 'a.mp4').expect(201)).body;
      expect((await a.api.patch('/pos/slides/' + clip.id).send({ screen: 'QR' }).expect(400)).body.code).toBe('POS_SLIDE_TYPE');
      expect((await a.api.get('/pos/slides').query({ businessId: a.businessId }).expect(200)).body.screens).toEqual(['PAY', 'KIOSK', 'BOTH', 'QR']);
    });
  });

  describe('cari içe aktarma', () => {
    const rows = [
      { name: 'Un Değirmeni', kind: 'Tedarikçi', taxId: '1234567890', phone: '0212 000 00 00', paymentTermDays: '30' },
      { name: 'Kurumsal Müşteri', kind: 'Müşteri', email: 'muhasebe@ornek.com' },
      { name: 'İkisi Birden', kind: 'Tedarikçi, Müşteri' },
      { name: 'un değirmeni ', kind: '' },
      { name: '', kind: 'Tedarikçi' },
      { name: 'Hatalı Tür', kind: 'Ortak' },
      { name: 'Hatalı Posta', email: 'yok' },
    ];

    it('deneme hiçbir şey yazmaz; yazma hatasızları açar; var olan kart atlanır', async () => {
      const dry = (await a.api.post('/finance/parties/import').send({ businessId: a.businessId, dryRun: true, rows }).expect(200)).body;
      expect(dry.summary).toEqual({ total: 7, create: 3, skip: 0, error: 4 });
      expect(dry.rows.map((r: { action: string }) => r.action)).toEqual(['CREATE', 'CREATE', 'CREATE', 'ERROR', 'ERROR', 'ERROR', 'ERROR']);
      expect((await db.query('SELECT count(*)::int AS n FROM ledger_parties WHERE business_id = $1', [a.businessId])).rows[0].n).toBe(0);

      const done = (await a.api.post('/finance/parties/import').send({ businessId: a.businessId, dryRun: false, rows }).expect(200)).body;
      expect(done.summary.create).toBe(3);
      const saved = (await db.query('SELECT name, is_supplier, is_customer, tax_id, payment_term_days FROM ledger_parties WHERE business_id = $1 ORDER BY name', [a.businessId])).rows;
      expect(saved).toEqual([
        { name: 'İkisi Birden', is_supplier: true, is_customer: true, tax_id: null, payment_term_days: null },
        { name: 'Kurumsal Müşteri', is_supplier: false, is_customer: true, tax_id: null, payment_term_days: null },
        { name: 'Un Değirmeni', is_supplier: true, is_customer: false, tax_id: '1234567890', payment_term_days: 30 },
      ]);

      const again = (await a.api.post('/finance/parties/import').send({ businessId: a.businessId, dryRun: true, rows: rows.slice(0, 2) }).expect(200)).body;
      expect(again.summary).toEqual({ total: 2, create: 0, skip: 2, error: 0 });
      await a.api.post('/finance/parties/import').send({ businessId: a.businessId, dryRun: true, rows: [{ name: 'x' }], extra: 1 }).expect(400);
    });
  });

  describe('zimmet', () => {
    it('kişi seçicisi etkin kişileri verir; ayrılan kişide kalan zimmet işaretlenir, ayrılana yeni zimmet açılmaz', async () => {
      const ali = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Ali Bulaşık');
      const people = (await a.api.get('/accounting/fixed-assets/assignees').query({ branchId: a.branchId }).expect(200)).body.items;
      expect(people).toEqual(expect.arrayContaining([expect.objectContaining({ membershipId: ali.membershipId, name: 'Ali Bulaşık', inBranch: true })]));

      const asset = (await a.api.post('/accounting/fixed-assets').send({
        branchId: a.branchId, name: 'Bulaşık makinesi', category: 'KITCHEN', acquisitionDate: today(), cost: 50_000, usefulLifeYears: 5,
        assignee: { name: 'Ali Bulaşık', membershipId: ali.membershipId },
      }).expect(201)).body;
      expect(asset.holder).toMatchObject({ membershipId: ali.membershipId, left: false });

      await a.api.post(`/personnel/people/${ali.membershipId}/departure`).send({ leftOn: today(), reason: 'RESIGNED' }).expect(200);
      const list = (await a.api.get('/accounting/fixed-assets').query({ businessId: a.businessId }).expect(200)).body;
      expect(list.summary.heldByLeavers).toBe(1);
      expect(list.items.find((x: { id: string }) => x.id === asset.id).holder).toMatchObject({ left: true });
      expect((await a.api.get(`/accounting/fixed-assets/${asset.id}`).expect(200)).body.holder.left).toBe(true);
      expect((await a.api.get('/accounting/fixed-assets/assignees').query({ branchId: a.branchId }).expect(200)).body.items.some((p: { membershipId: string }) => p.membershipId === ali.membershipId)).toBe(false);
      await a.api.post(`/accounting/fixed-assets/${asset.id}/assign`).send({ name: 'Ali Bulaşık', membershipId: ali.membershipId }).expect(400);
      const back = (await a.api.post(`/accounting/fixed-assets/${asset.id}/assign`).send({ name: 'Depo' }).expect(201)).body;
      expect(back.holder).toMatchObject({ name: 'Depo', membershipId: null, left: false });
    });
  });
});
