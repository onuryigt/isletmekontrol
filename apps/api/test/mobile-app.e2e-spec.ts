import { INestApplication } from '@nestjs/common';
import { createECDH, randomBytes } from 'node:crypto';
import request from 'supertest';

import { MemorySmsSender } from '../src/phone/sms';
import { MOBILE_PUSH_SENDER, MemoryPushSender } from '../src/mobile-app/web-push';
import { MobileClock } from '../src/mobile-app/mobile-clock';
import { as, createTestApp, signup, SignedUp } from './helpers';

jest.setTimeout(120_000);

/** Müşteri uygulaması: katılım, SMS girişi, içerik, hediye, bildirim kampanyası, ödeme ve hesap yalıtımı. */
describe('Müşteri uygulaması', () => {
  let app: INestApplication;
  let a: SignedUp;
  let b: SignedUp;
  let token: string;
  let push: MemoryPushSender;
  const sms = new MemorySmsSender();
  const admin = (s: SignedUp = a) => as(app, s.token, s.accountId);
  const pub = () => {
    const server = app.getHttpServer();
    return {
      get: (url: string, h: Record<string, string> = {}) => request(server).get(url).set(h),
      post: (url: string, h: Record<string, string> = {}) => request(server).post(url).set(h),
    };
  };
  const appH = () => ({ 'x-app-token': token });
  const sub = () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    return { endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomBytes(8).toString('hex'), p256dh: ua.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
  };

  beforeAll(async () => {
    app = await createTestApp({ sms });
    push = app.get(MOBILE_PUSH_SENDER);
    a = await signup(app, 'Uygulama bir');
    b = await signup(app, 'Uygulama iki');
    for (const s of [a, b]) {
      await admin(s).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await admin(s).put('/loyalty/program').send({ businessId: s.businessId, type: 'POINTS', active: true, name: 'Kahve puan', earnRateBp: 500 }).expect(200);
    }
    token = (await admin().get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body.appToken;
  });
  afterAll(async () => {
    await app?.close();
  });

  it('içerik yönetimi: hikâye, slider, tek açılış duyurusu; uygulamada yalnız yayındakiler', async () => {
    const story = (await admin().post('/mobile-admin/contents').send({ businessId: a.businessId, kind: 'STORY', title: 'Yeni menü', frames: [{ imageUrl: 'https://cdn.example.com/1.webp', caption: 'Kış içecekleri' }] }).expect(201)).body;
    await admin().post('/mobile-admin/contents').send({ businessId: a.businessId, kind: 'SLIDER', title: 'Boş' }).expect(400);
    await admin().post('/mobile-admin/contents').send({ businessId: a.businessId, kind: 'SLIDER', title: 'Kampanya', imageUrl: 'javascript:alert(1)' }).expect(400);
    await admin().post('/mobile-admin/contents').send({ businessId: a.businessId, kind: 'SLIDER', title: 'Gelecek', imageUrl: 'https://cdn.example.com/2.webp', startsAt: new Date(Date.now() + 86_400_000).toISOString() }).expect(201);
    await admin().post('/mobile-admin/contents').send({ businessId: a.businessId, kind: 'SLIDER', title: 'Şimdi', imageUrl: 'https://cdn.example.com/3.webp' }).expect(201);
    await admin().post('/mobile-admin/contents').send({ businessId: a.businessId, kind: 'POPUP', title: 'Eski duyuru' }).expect(201);
    await admin().post('/mobile-admin/contents').send({ businessId: a.businessId, kind: 'POPUP', title: 'Açılışa özel', body: 'İlk siparişe çay' }).expect(201);
    const home = (await pub().get('/mobile-app/home', appH()).expect(200)).body;
    expect(home.business).toBeTruthy();
    expect(home.stories.map((s: { title: string }) => s.title)).toEqual(['Yeni menü']);
    expect(home.sliders.map((s: { title: string }) => s.title)).toEqual(['Şimdi']);
    expect(home.popup.title).toBe('Açılışa özel');
    expect(home.pushPublicKey).toHaveLength(87);
    await pub().post(`/mobile-app/contents/${story.id}/view`, appH()).expect(200);
    const ov = (await admin().get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body;
    expect(ov.contents.find((c: { id: string }) => c.id === story.id).viewCount).toBe(1);
    expect(ov.contents.filter((c: { kind: string; active: boolean }) => c.kind === 'POPUP' && c.active)).toHaveLength(1);
    await pub().get('/mobile-app/home', { 'x-app-token': token.slice(0, -2) + 'xx' }).expect(403);
  });

  it('açılış duyurusu görsel ve bağlantıyla yayın aralığında görünür, bitince kalkar; görüntülenme sayılır', async () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const base = { businessId: a.businessId, kind: 'POPUP', title: 'Yılbaşı', body: 'Akşam açığız', imageUrl: 'https://cdn.example.com/y.webp', linkUrl: 'https://ornek.example.com/yilbasi' };
    await admin().post('/mobile-admin/contents').send({ ...base, linkUrl: 'javascript:alert(1)' }).expect(400);
    await admin().post('/mobile-admin/contents').send({ ...base, startsAt: at(60), endsAt: at(30) }).expect(400);
    const { id } = (await admin().post('/mobile-admin/contents').send({ ...base, startsAt: at(-60), endsAt: at(60) }).expect(201)).body;
    const popup = async () => (await pub().get('/mobile-app/home', appH()).expect(200)).body.popup;
    expect(await popup()).toMatchObject({ id, title: base.title, body: base.body, imageUrl: base.imageUrl, linkUrl: base.linkUrl });
    for (let i = 0; i < 2; i++) await pub().post(`/mobile-app/contents/${id}/view`, appH()).expect(200);
    const ov = (await admin().get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body;
    expect(ov.contents.find((c: { id: string }) => c.id === id)).toMatchObject({ viewCount: 2, active: true });
    // Başlamamış ve bitmiş duyuru uygulamaya gönderilmez.
    for (const [startsAt, endsAt] of [[at(30), at(60)], [at(-60), at(-1)]]) {
      await admin().patch('/mobile-admin/contents/' + id).send({ ...base, startsAt, endsAt }).expect(200);
      expect(await popup()).toBeNull();
    }
  });

  it('görüntülenme duyuruyu değişmiş göstermez; aynı anda gelen görüntülemelerin hepsi sayılır', async () => {
    const { id } = (await admin().post('/mobile-admin/contents').send({ businessId: a.businessId, kind: 'POPUP', title: 'Bir kez' }).expect(201)).body;
    const popup = async () => (await pub().get('/mobile-app/home', appH()).expect(200)).body.popup;
    const before = await popup();
    expect(before.id).toBe(id);
    const views = await Promise.all(Array.from({ length: 8 }, () => pub().post(`/mobile-app/contents/${id}/view`, appH())));
    expect(views.map((v) => v.body.counted)).toEqual(Array(8).fill(true));
    // Telefon "görüldü" kaydını duyurunun updatedAt değeriyle tutar (MemberAppPage.tsx Popup).
    expect((await popup()).updatedAt).toBe(before.updatedAt);
    const ov = (await admin().get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body;
    expect(ov.contents.find((c: { id: string }) => c.id === id).viewCount).toBe(8);
    // Düzenlenen duyuru yeniden gösterilir.
    await admin().patch('/mobile-admin/contents/' + id).send({ businessId: a.businessId, kind: 'POPUP', title: 'Yeni metin' }).expect(200);
    expect((await popup()).updatedAt).not.toBe(before.updatedAt);
  });

  it('katılım oturum verir; SMS ile telefonla giriş; yanlış kod sayılır', async () => {
    const joined = (await pub().post('/mobile-app/join', appH()).send({ name: 'Ayşe Yılmaz', consent: true }).expect(201)).body;
    const me = (await pub().get('/mobile-app/me', { 'x-member-session': joined.session }).expect(200)).body;
    // Üye oturumu kişi oturumu gibi yenilenmez.
    expect((await as(app, joined.session).post('/auth/session/renew').set('x-member-session', joined.session).expect(401)).body.code).toBeUndefined();
    expect(me.member.code).toBe(joined.code);
    await pub().get('/mobile-app/me', { 'x-member-session': joined.session.slice(0, -3) + 'abc' }).expect(401);

    const m = (await admin().post('/loyalty/members').send({ businessId: a.businessId, name: 'Telefonlu Üye', phone: '0532 111 22 33', consent: true }).expect(201)).body;
    // Kayıtsız numara: aynı yanıt, SMS gitmez.
    await pub().post('/mobile-app/login/code', appH()).send({ phone: '05329998877' }).expect(200);
    expect(sms.sent).toHaveLength(0);
    await pub().post('/mobile-app/login/code', appH()).send({ phone: '05321112233' }).expect(200);
    expect(sms.sent).toHaveLength(1);
    const code = /(\d{6})/.exec(sms.sent[0]!.text)![1]!;
    await pub().post('/mobile-app/login/verify', appH()).send({ phone: '05321112233', code: code === '000000' ? '111111' : '000000' }).expect(400);
    const list = async (phoneVerified?: string) => (await admin().get('/loyalty/members').query({ businessId: a.businessId, q: 'Telefonlu', phoneVerified }).expect(200)).body;
    expect(await list('no')).toMatchObject({ total: 1, phoneVerification: true, items: [{ id: m.id, phoneVerifiedAt: null }] });
    const s = (await pub().post('/mobile-app/login/verify', appH()).send({ phone: '05321112233', code }).expect(200)).body.session;
    // Telefonuna gelen kodu giren üyenin numarası doğrulanmıştır; numara değişince doğrulama düşer.
    expect(await list('yes')).toMatchObject({ total: 1, items: [{ id: m.id, phoneVerifiedAt: expect.any(String) }] });
    expect((await list('no')).total).toBe(0);
    await admin().get('/loyalty/members').query({ businessId: a.businessId, phoneVerified: 'belki' }).expect(400);
    const edit = async (body: object) => (await admin().patch('/loyalty/members/' + m.id).send(body).expect(200)).body.phoneVerifiedAt;
    expect(await edit({ name: 'Telefonlu Üye 2', phone: '0532 111 22 33' })).toEqual(expect.any(String));
    expect(await edit({ phone: '0532 111 22 44' })).toBeNull();
    expect(await edit({ phone: '0532 111 22 33' })).toBeNull();
    expect((await pub().get('/mobile-app/me', { 'x-member-session': s }).expect(200)).body.member.id).toBe(m.id);
    await pub().post('/mobile-app/login/verify', appH()).send({ phone: '05321112233', code }).expect(400);
    await pub().post('/mobile-app/logout', { 'x-member-session': s }).expect(200);
    await pub().get('/mobile-app/me', { 'x-member-session': s }).expect(401);
  });

  it('hediye: bakiye düşer, alıcıya geçer ve bildirim gider; günlük sınır ve bakiye denetimi', async () => {
    const from = (await pub().post('/mobile-app/join', appH()).send({ name: 'Gönderen', consent: true }).expect(201)).body;
    const to = (await pub().post('/mobile-app/join', appH()).send({ name: 'Alıcı', consent: true }).expect(201)).body;
    const fromMe = (await pub().get('/mobile-app/me', { 'x-member-session': from.session }).expect(200)).body.member;
    await admin().post(`/loyalty/members/${fromMe.id}/adjust`).send({ points: 1000, note: 'Başlangıç' }).expect(201);
    const target = sub();
    await pub().post('/mobile-app/push', { 'x-member-session': to.session }).send(target).expect(200);
    await pub().post('/mobile-app/push', { 'x-member-session': to.session }).send({ ...target, endpoint: 'https://evil.example.com/x' }).expect(400);
    const before = push.sent.length;
    const r = (await pub().post('/mobile-app/gifts', { 'x-member-session': from.session }).send({ toCode: to.code, points: 300, note: 'Afiyet olsun' }).expect(201)).body;
    expect(r.balance).toBe(700);
    expect((await pub().get('/mobile-app/me', { 'x-member-session': to.session }).expect(200)).body.member.balance).toBe(300);
    expect(push.sent.length).toBe(before + 1);
    expect(JSON.parse(push.sent.at(-1)!.payload)).toEqual(expect.objectContaining({ title: 'Hediye puan geldi', kind: 'MOBILE_APP' }));
    await pub().post('/mobile-app/gifts', { 'x-member-session': from.session }).send({ toCode: to.code, points: 5000 }).expect(400);
    await pub().post('/mobile-app/gifts', { 'x-member-session': from.session }).send({ toCode: from.code, points: 1 }).expect(400);
    await pub().post('/mobile-app/gifts', { 'x-member-session': from.session }).send({ toCode: to.code, points: 1 }).expect(201);
    await pub().post('/mobile-app/gifts', { 'x-member-session': from.session }).send({ toCode: to.code, points: 1 }).expect(201);
    await pub().post('/mobile-app/gifts', { 'x-member-session': from.session }).send({ toCode: to.code, points: 1 }).expect(429);
    const gifts = (await admin().get('/mobile-admin/gifts').query({ businessId: a.businessId }).expect(200)).body.items;
    expect(gifts.filter((g: { points: number }) => g.points === 300)).toHaveLength(1);
    const txs = (await pub().get('/mobile-app/me', { 'x-member-session': to.session }).expect(200)).body.transactions;
    expect(txs.every((t: { kind: string }) => t.kind === 'ADJUST')).toBe(true);
  });

  it('bildirim kampanyası: kitle süzgeci, tek gönderim, gönderim kaydı, açılma ve biten abonelik', async () => {
    const rich = (await pub().post('/mobile-app/join', appH()).send({ name: 'Bakiyeli', consent: true }).expect(201)).body;
    const richMe = (await pub().get('/mobile-app/me', { 'x-member-session': rich.session }).expect(200)).body.member;
    await admin().post(`/loyalty/members/${richMe.id}/adjust`).send({ points: 50_000, note: 'Yüksek' }).expect(201);
    const s1 = sub();
    const s2 = sub();
    await pub().post('/mobile-app/push', { 'x-member-session': rich.session }).send(s1).expect(200);
    await pub().post('/mobile-app/push', { 'x-member-session': rich.session }).send(s2).expect(200);
    push.gone.add(s2.endpoint);
    const count = (await admin().get('/mobile-admin/audience').query({ businessId: a.businessId, audience: 'MIN_BALANCE', audienceValue: 40_000 }).expect(200)).body;
    expect(count).toEqual({ members: 1, withDevice: 1 });
    const c = (await admin().post('/mobile-admin/campaigns').send({ businessId: a.businessId, title: 'Size özel', body: 'Puanınız tatlıya yetiyor', audience: 'MIN_BALANCE', audienceValue: 40_000 }).expect(201)).body;
    // Gönderim kuyruğa alınır; zamanlayıcı parça parça gönderir (istek içinde üye sınırı yok).
    const queued = (await admin().post(`/mobile-admin/campaigns/${c.id}/send`).send({ businessId: a.businessId }).expect(200)).body;
    expect(queued).toEqual(expect.objectContaining({ status: 'QUEUED', targeted: 0 }));
    await admin().post(`/mobile-admin/campaigns/${c.id}/send`).send({ businessId: a.businessId }).expect(409);
    await app.get(MobileClock).tick();
    const sent = (await admin().get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body.campaigns.find((x: { id: string }) => x.id === c.id);
    expect(sent).toEqual(expect.objectContaining({ status: 'SENT', targeted: 1, delivered: 1, failed: 0 }));
    const payload = JSON.parse(push.sent.at(-1)!.payload);
    await pub().post('/mobile-app/push/opened').send({ token: payload.open }).expect(200);
    await pub().post('/mobile-app/push/opened').send({ token: payload.open.slice(0, -2) + 'aa' }).expect(400);
    const ov = (await admin().get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body;
    expect(ov.campaigns.find((x: { id: string }) => x.id === c.id).opened).toBe(1);
    expect(ov.stats.withDevice).toBeGreaterThanOrEqual(1);
    const log = (await admin().get('/mobile-admin/deliveries').query({ businessId: a.businessId, campaignId: c.id }).expect(200)).body.items;
    expect(log).toEqual([expect.objectContaining({ status: 'SENT', devices: 2, memberName: expect.stringContaining('Bakiyeli') })]);
    // Biten abonelik kapatıldı: ikinci kampanyada tek cihaz.
    const c2 = (await admin().post('/mobile-admin/campaigns').send({ businessId: a.businessId, title: 'İkinci', body: 'Metin', audience: 'MIN_BALANCE', audienceValue: 40_000 }).expect(201)).body;
    await admin().post(`/mobile-admin/campaigns/${c2.id}/send`).send({ businessId: a.businessId }).expect(200);
    await app.get(MobileClock).tick();
    const log2 = (await admin().get('/mobile-admin/deliveries').query({ businessId: a.businessId, campaignId: c2.id }).expect(200)).body.items;
    expect(log2[0].devices).toBe(1);
  });

  it('ödeme sahte sağlayıcıyla alınır, panelden iade edilir; reddedilen ödeme kaydedilir', async () => {
    const m = (await pub().post('/mobile-app/join', appH()).send({ name: 'Ödeyen', consent: true }).expect(201)).body;
    const h = { 'x-member-session': m.session };
    const p = (await pub().post('/mobile-app/payments', h).send({ amount: 15_000, note: 'Masa 4' }).expect(201)).body;
    expect(p).toEqual(expect.objectContaining({ status: 'PAID', provider: 'FAKE' }));
    expect((await pub().get('/mobile-app/me', h).expect(200)).body.payments).toContainEqual(expect.objectContaining({ id: p.id, provider: 'FAKE' }));
    await pub().post('/mobile-app/payments', h).send({ amount: 1013 }).expect(409);
    const list = (await admin().get('/mobile-admin/payments').query({ businessId: a.businessId }).expect(200)).body.items;
    expect(list.map((x: { status: string }) => x.status).sort()).toEqual(['FAILED', 'PAID']);
    const closed = (await admin().post(`/mobile-admin/payments/${p.id}/close`).send({ businessId: a.businessId, action: 'REFUND', reason: 'Yanlış tutar' }).expect(200)).body;
    expect(closed.status).toBe('REFUNDED');
    await admin().post(`/mobile-admin/payments/${p.id}/close`).send({ businessId: a.businessId, action: 'CANCEL', reason: 'Tekrar' }).expect(409);
  });

  it('hesap yalıtımı: başka hesabın işletmesi, içeriği ve oturumu görülmez', async () => {
    await admin(b).get('/mobile-admin').query({ businessId: a.businessId }).expect(404);
    const tokenB = (await admin(b).get('/mobile-admin').query({ businessId: b.businessId }).expect(200)).body.appToken;
    const homeB = (await pub().get('/mobile-app/home', { 'x-app-token': tokenB }).expect(200)).body;
    expect(homeB.stories).toEqual([]);
    expect(homeB.popup).toBeNull();
    const mine = (await admin().get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body.contents[0];
    await admin(b).delete(`/mobile-admin/contents/${mine.id}`).query({ businessId: b.businessId }).expect(404);
    await admin().put('/modules/LOYALTY').send({ enabled: false }).expect(200);
    await pub().get('/mobile-app/home', appH()).expect(404);
    await admin().put('/modules/LOYALTY').send({ enabled: true }).expect(200);
  });
});
