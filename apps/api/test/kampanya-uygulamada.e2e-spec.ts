/** Kampanyanın müşteri uygulamasındaki görünümü: görsel, açıklama, sıra, öne çıkarma, gizleme ve kalan hak. */
import 'reflect-metadata';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

import { MobileKit, mobileKit } from './mobil-tekrar-kit';

jest.setTimeout(180_000);

describe('Kampanyanın uygulamada görünümü', () => {
  let k: MobileKit, dir: string, token: string;
  const uploadDir = process.env.UPLOAD_DIR;
  const P = '/pos/ops/promotions';
  const body = (name: string, extra: object = {}) => ({ name, effectType: 'PERCENT', effectValue: 1000, ...extra });
  const create = async (name: string, extra: object = {}, status = 201) => (await k.a.api.post(P).send({ businessId: k.a.businessId, ...body(name, extra) }).expect(status)).body;
  const put = (id: string, name: string, extra: object = {}, status = 200) => k.a.api.put(`${P}/${id}`).send(body(name, extra)).expect(status);
  const shown = async () => (await k.http().get('/mobile-app/home').set({ 'x-app-token': token }).expect(200)).body.campaigns;
  const detail = async (id: string) => (await k.a.api.get(`${P}/${id}`).expect(200)).body.promotion;
  /** Bütün hesabı karşılayan kampanyayla kapanan satış. */
  const sale = async () => {
    const t = (await k.a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect((await k.cmd(t.id, { type: 'ADD_ITEM', menuItemId: k.a.item, quantity: 1 })).status).toBe(200);
    expect((await k.ticket(t.id)).total).toBe(0);
    expect((await k.cmd(t.id, { type: 'CLOSE' })).status).toBe(200);
  };
  const wipe = () => k.db.query('UPDATE pos_promotions SET archived_at = now() WHERE business_id = $1', [k.a.businessId]);

  beforeAll(async () => {
    process.env.UPLOAD_DIR = dir = mkdtempSync(join(tmpdir(), 'kampanya-uygulamada-'));
    k = await mobileKit();
    token = (await k.a.api.get('/mobile-admin').query({ businessId: k.a.businessId }).expect(200)).body.appToken;
  });
  beforeEach(wipe);
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
    if (uploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = uploadDir;
    rmSync(dir, { recursive: true, force: true });
  });

  it('hiç ayarlanmamış kampanya bugünkü gibi görünür; personel notu müşteriye gitmez', async () => {
    const { id } = await create('Öğle', { description: 'Kasada kimlik sorun' });
    expect(await detail(id)).toMatchObject({ app: { hidden: false, featured: false, pin: null, text: null, imageUrl: null }, description: 'Kasada kimlik sorun' });
    expect(await shown()).toEqual([expect.objectContaining({ id, name: 'Öğle', description: null, imageUrl: null, featured: false, left: null })]);
  });

  it('görsel, açıklama ve öne çıkarma uygulamada görünür; alanı göndermeyen ekran bunları silmez', async () => {
    const photo = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#b5651d' } }).jpeg().toBuffer();
    const { url } = (await k.a.api.post('/mobile-admin/files').query({ businessId: k.a.businessId }).attach('file', photo, 'f.jpg').expect(201)).body;
    const app = { hidden: false, featured: true, pin: null, text: 'Her salı tatlı bizden', imageUrl: url };
    const { id } = await create('Salı tatlısı', { app });
    const want = [expect.objectContaining({ id, description: 'Her salı tatlı bizden', imageUrl: url, featured: true })];
    expect(await shown()).toEqual(want);
    await put(id, 'Salı tatlısı');
    expect(await shown()).toEqual(want);
    // Kullanılan görsel, eski dosyaları temizleyen sonraki yüklemede silinmez.
    await k.db.query("UPDATE mobile_files SET created_at = now() - interval '3 days'");
    await k.a.api.post('/mobile-admin/files').query({ businessId: k.a.businessId }).attach('file', photo, 'g.jpg').expect(201);
    await k.http().get(url.replace(/^\/api/, '')).expect(200);
    await put(id, 'Salı tatlısı', { app: { hidden: false } });
    expect(await detail(id)).toMatchObject({ app: { hidden: false, featured: false, pin: null, text: null, imageUrl: null } });
  });

  it('başka işletmenin dosyası ve güvensiz adres kabul edilmez', async () => {
    const at = (imageUrl: string) => create('Kötü görsel', { app: { imageUrl } }, 400);
    await at('http://ornek.test/a.png');
    await at(`/api/mobile-app/files/${k.a.accountId}/00000000-0000-4000-8000-000000000001.webp`);
    await create('Sıra', { app: { pin: 0 } }, 400);
    expect(await shown()).toEqual([]);
  });

  it('sabitlenen kampanyalar sırasıyla en üstte, sonra öne çıkanlar, sonra öncelik sırası', async () => {
    await create('Düz yüksek', { priority: 9 });
    await create('Öne çıkan', { app: { featured: true } });
    await create('İkinci', { app: { pin: 2 } });
    await create('Birinci', { app: { pin: 1 } });
    await create('Düz', {});
    expect((await shown()).map((c: { name: string }) => c.name)).toEqual(['Birinci', 'İkinci', 'Öne çıkan', 'Düz yüksek', 'Düz']);
  });

  it('uygulamada gizlenen kampanya kuponuyla birlikte görünmez, kasada uygulanır', async () => {
    const { id } = await create('Gizli', { effectValue: 10_000, app: { hidden: true } });
    expect(await shown()).toEqual([]);
    await sale();
    expect((await detail(id)).usage.used).toBe(1);
  });

  it('sınırlı kampanyada kalan hak yazar; hak bitince listeden çıkar', async () => {
    await create('İki kişilik', { effectValue: 10_000, usageLimit: 2 });
    expect(await shown()).toMatchObject([{ left: 2 }]);
    await sale();
    expect(await shown()).toMatchObject([{ left: 1 }]);
    await sale();
    expect(await shown()).toEqual([]);
  });

  it('gün başına saat programı da uygulamaya gider', async () => {
    await create('Mutlu saatler', { schedule: [{ weekday: 1, start: '14:00', end: '17:00' }] });
    expect(await shown()).toMatchObject([{ weekdays: [], schedule: [{ weekday: 1, start: '14:00', end: '17:00' }] }]);
  });
});
