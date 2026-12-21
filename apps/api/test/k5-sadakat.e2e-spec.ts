/**
 * k5-kapanis · sadakat ve stok kapanış işleri.
 * 6 doğum günü: üye iletişim iznini kendi kart ekranından verir/geri alır (zaman ve kaynak kayıtta,
 * yalnız kendi kaydına yazar); panelden verilen izin PANEL kaynaklı; yılda tek doğum günü puanı
 * (önce bizim kutlama, sonra uygulamanın doğum günü kuralı sırasında da puan ikinci kez verilmez).
 * 49–50 "Sayım iste": bugünün açık kartı varsa ürün o karta eklenir; zaten varsa eklenmez; kart
 * kapalıysa söylenir; yanıt hangi karta ne olduğunu döndürür.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { LoyaltyBirthdayService } from '../src/loyalty/loyalty-birthday.service';
import { MobileExtrasService } from '../src/mobile-app/mobile-extras.service';
import { MemorySmsSender } from '../src/phone/sms';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(180_000);

const TZ = 'Europe/Istanbul';
const DAY = 86_400_000;
const istDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * DAY));

/** İstanbul'da bugünün tarihi ve öğlen (09:00 UTC = 12:00 İstanbul). */
function istanbulToday() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), noon: new Date(`${p.year}-${p.month}-${p.day}T09:00:00Z`) };
}

describe('k5-sadakat', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let appToken: string;
  const sms = new MemorySmsSender();
  const today = istanbulToday();
  const api = (s: SignedUp = A) => as(app, s.token, s.accountId);
  const http = () => request(app.getHttpServer());
  let phoneN = 0;
  const join = async (name: string) => {
    const m = (await http().post('/mobile-app/join').set({ 'x-app-token': appToken }).send({ name, consent: true }).expect(201)).body as { session: string; code: string };
    const id = (await db.query('SELECT id FROM loyalty_members WHERE code = $1 AND account_id = $2', [m.code, A.accountId])).rows[0].id as string;
    return { ...m, id };
  };
  const row = async (id: string) => (await db.query('SELECT contact_consent_at, contact_consent_source FROM loyalty_members WHERE id = $1', [id])).rows[0];
  const balance = async (id: string) => (await api().get(`/loyalty/members/${id}`).expect(200)).body.balance as number;

  beforeAll(async () => {
    app = await createTestApp({ sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Beşinci Kafe');
    B = await signup(app, 'Yan Kafe');
    for (const s of [A, B]) {
      await api(s).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await api(s).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(s).put('/loyalty/program').send({ businessId: s.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    }
    appToken = (await api().get('/mobile-admin').query({ businessId: A.businessId }).expect(200)).body.appToken;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('6 doğum günü · üyenin iletişim izni', () => {
    it('varsayılan kapalı; üye kendi kart ekranından verir (MEMBER) ve geri alır; yalnız kendi kaydına yazar', async () => {
      const x = await join('İzin Veren');
      const y = await join('Komşu Üye');
      const hx = { 'x-member-session': x.session };
      // Varsayılan kapalı.
      expect((await http().get('/mobile-app/extras').set(hx).expect(200)).body.consent).toEqual({ contactConsentAt: null, source: null });
      expect(await row(x.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });

      const given = (await http().put('/mobile-app/consent').set(hx).send({ consent: true }).expect(200)).body;
      expect(given.source).toBe('MEMBER');
      expect(given.contactConsentAt).toBeTruthy();
      const r = await row(x.id);
      expect(r.contact_consent_source).toBe('MEMBER');
      expect(r.contact_consent_at.toISOString()).toBe(given.contactConsentAt);
      // Komşu üyenin kaydı değişmedi.
      expect(await row(y.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });
      // Panel kaynağı görür.
      const mb = (await api().get(`/loyalty/members/${x.id}/birthday`).expect(200)).body;
      expect(mb).toEqual(expect.objectContaining({ contactConsentAt: given.contactConsentAt, contactConsentSource: 'MEMBER' }));
      // Aynı durum yeniden gönderilirse zaman değişmez.
      expect((await http().put('/mobile-app/consent').set(hx).send({ consent: true }).expect(200)).body.contactConsentAt).toBe(given.contactConsentAt);

      // Geri alma: zaman ve kaynak birlikte silinir.
      expect((await http().put('/mobile-app/consent').set(hx).send({ consent: false }).expect(200)).body).toEqual({ contactConsentAt: null, source: null });
      expect(await row(x.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });

      // Oturumsuz / bozuk oturum yazamaz; başka üyenin kimliği gövdeyle seçilemez.
      await http().put('/mobile-app/consent').send({ consent: true }).expect(401);
      await http().put('/mobile-app/consent').set({ 'x-member-session': x.session.slice(0, -3) + 'abc' }).send({ consent: true }).expect(401);
      await http().put('/mobile-app/consent').set(hx).send({ consent: true, memberId: y.id }).expect((res) => expect([200, 400]).toContain(res.status));
      expect(await row(y.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });
      await http().put('/mobile-app/consent').set(hx).send({ consent: 'evet' }).expect(400);
    });

    it('panelden verilen izin PANEL kaynaklı; geri alınınca ikisi de boş; başka işletme yazamaz', async () => {
      const z = await join('Panel İzinli');
      await api().put(`/loyalty/members/${z.id}/birthday`).send({ contactConsent: true }).expect(200);
      expect((await row(z.id)).contact_consent_source).toBe('PANEL');
      expect((await http().get('/mobile-app/extras').set({ 'x-member-session': z.session }).expect(200)).body.consent.source).toBe('PANEL');
      expect((await api().get(`/loyalty/members/${z.id}/birthday`).expect(200)).body.contactConsentSource).toBe('PANEL');
      await api().put(`/loyalty/members/${z.id}/birthday`).send({ contactConsent: false }).expect(200);
      expect(await row(z.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });
      await api(B).put(`/loyalty/members/${z.id}/birthday`).send({ contactConsent: true }).expect(404);
      expect(await row(z.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });
    });
  });

  describe('6 doğum günü · yılda tek doğum günü puanı', () => {
    it('önce bizim kutlama puan verdiyse uygulamanın doğum günü kuralı o yıl puan vermez (yalnız bildirim)', async () => {
      await api().put('/loyalty/birthday/settings').send({ businessId: A.businessId, enabled: true, bonus: 250 }).expect(200);
      await api().put('/mobile-admin/auto-rules/BIRTHDAY').query({ businessId: A.businessId }).send({ active: true, days: 1, title: 'İyi ki doğdun {ad}', body: 'Kartına puan ekledik.', bonusPoints: 200, sendHour: 10 }).expect(200);

      const celebrated = await join('Kutlanan Üye');
      const appOnly = await join('Yalnız Uygulama');
      const phone = () => `0533 ${String(2_000_000 + ++phoneN).slice(-7)}`;
      await db.query('UPDATE loyalty_members SET phone = $2 WHERE id = $1', [celebrated.id, phone()]);
      for (const m of [celebrated, appOnly]) await http().put('/mobile-app/profile').set({ 'x-member-session': m.session }).send({ birthMonth: today.month, birthDay: today.day }).expect(200);
      // Yalnız ilki iletişim izni verir: bizim kutlama yalnız ona gider.
      await http().put('/mobile-app/consent').set({ 'x-member-session': celebrated.session }).send({ consent: true }).expect(200);

      await app.get(LoyaltyBirthdayService).runAccount(A.accountId, today.noon);
      const sent = (await db.query('SELECT bonus_points, status FROM loyalty_birthday_sends WHERE member_id = $1', [celebrated.id])).rows;
      expect(sent).toEqual([{ bonus_points: 250, status: 'SENT' }]);
      expect(await balance(celebrated.id)).toBe(250);

      await app.get(MobileExtrasService).runAutoRules(A.accountId, today.noon);
      const auto = async (id: string) => (await db.query('SELECT bonus_points FROM mobile_auto_sends WHERE member_id = $1', [id])).rows;
      // Bildirim kaydı var, puan 0; bakiye değişmedi.
      expect(await auto(celebrated.id)).toEqual([{ bonus_points: 0 }]);
      expect(await balance(celebrated.id)).toBe(250);
      // Bizim kutlamamızı almayan üye uygulamanın puanını alır (davranış değişmedi).
      expect(await auto(appOnly.id)).toEqual([{ bonus_points: 200 }]);
      expect(await balance(appOnly.id)).toBe(200);
      const notes = (await db.query(`SELECT points FROM loyalty_transactions WHERE member_id = $1 AND note = 'Doğum günü hediyesi'`, [celebrated.id])).rows;
      expect(notes).toEqual([{ points: 250 }]);
    });
  });

  describe('49–50 · "Sayım iste" bugünün kartına ekler', () => {
    let unit: Record<string, string>;
    let merkez: string;
    let cat: string;
    const product = async (name: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit.lt }).expect(201)).body.id as string;
    const lines = async (countId: string) => (await db.query('SELECT product_id FROM stock_count_lines WHERE count_id = $1 ORDER BY product_id', [countId])).rows.map((r) => r.product_id as string);

    beforeAll(async () => {
      unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
      merkez = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
      cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Süt ürünleri' }).expect(201)).body.id;
    });

    it('yeni kart / açık karta ekleme / zaten var / kapalı kart; yanıt hangi kartı söyler', async () => {
      const sut = await product('Süt K5');
      const krema = await product('Krema K5');
      const day = istDay(-2);
      const post = async (productIds: string[]) => (await api().post('/stock/counts').send({ warehouseIds: [merkez], productIds, countDate: day }).expect(201)).body;

      const first = await post([sut]);
      expect(first.created).toHaveLength(1);
      const countId = first.created[0];
      expect(first.results).toEqual([expect.objectContaining({ warehouseId: merkez, countId, outcome: 'CREATED', status: 'OPEN', added: 1 })]);

      // Açık kartta olmayan ürün karta eklenir (yeni kart açılmaz).
      const second = await post([krema]);
      expect(second.created).toEqual([]);
      expect(second.results).toEqual([expect.objectContaining({ countId, outcome: 'ADDED', added: 1 })]);
      expect(await lines(countId)).toEqual([sut, krema].sort());
      const logs = (await db.query(`SELECT meta FROM audit_logs WHERE action = 'stock.count_lines_added' AND entity_id = $1`, [countId])).rows;
      expect(logs).toHaveLength(1);
      expect(logs[0].meta.productIds).toEqual([krema]);

      // Zaten kartta olan ürün yinelenmez.
      const third = await post([sut, krema]);
      expect(third.results).toEqual([expect.objectContaining({ countId, outcome: 'ALREADY', added: 0 })]);
      expect(await lines(countId)).toHaveLength(2);

      // Önizleme karta dokunmaz.
      const peynir = await product('Peynir K5');
      const dry = (await api().post('/stock/counts').send({ warehouseIds: [merkez], productIds: [peynir], countDate: day, dryRun: true }).expect(201)).body;
      expect(dry.results).toEqual([expect.objectContaining({ outcome: 'ADDED', added: 1 })]);
      expect(await lines(countId)).toHaveLength(2);

      // Kapalı (onaya gönderilmiş) kart: ürün eklenmez, yanıt söyler.
      await db.query(`UPDATE stock_counts SET status = 'SUBMITTED' WHERE id = $1`, [countId]);
      const closed = await post([peynir]);
      expect(closed.created).toEqual([]);
      expect(closed.results).toEqual([expect.objectContaining({ countId, outcome: 'CLOSED', status: 'SUBMITTED', added: 0 })]);
      expect(await lines(countId)).toHaveLength(2);

      // Ürünsüz istek eski davranışta: kart varsa atlanır.
      const whole = (await api().post('/stock/counts').send({ warehouseIds: [merkez], countDate: day }).expect(201)).body;
      expect(whole.skipped).toEqual([expect.objectContaining({ countId })]);
      expect(whole.results).toEqual([expect.objectContaining({ countId, outcome: 'EXISTS' })]);

      // Başka hesap bu depoya sayım isteyemez.
      await api(B).post('/stock/counts').send({ warehouseIds: [merkez], productIds: [peynir] }).expect((r) => expect([403, 404]).toContain(r.status));
    });
  });
});
