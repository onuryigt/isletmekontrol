import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from 'pg';
import request from 'supertest';
import sharp from 'sharp';
import { MobileAppService } from '../src/mobile-app/mobile-app.service';
import { MobileExtrasService } from '../src/mobile-app/mobile-extras.service';
import { MOBILE_PUSH_SENDER, MemoryPushSender } from '../src/mobile-app/web-push';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

/** P71: uygulama içeriği, dosya olarak görsel, ileri tarihli ve seçilen üyeye bildirim, öneri, hoş geldin ve ayrı izinler. */
describe('Uygulama içeriği ve üye bildirimleri', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit, dir: string, uploadDir: string | undefined;
  let push: MemoryPushSender;
  const tokens = new Map<DeliveryKit, string>();
  const http = () => request(app.getHttpServer());
  const appH = (k = a) => ({ 'x-app-token': tokens.get(k)! });
  const q = (k = a) => ({ businessId: k.businessId });
  const photo = (width = 2600, height = 1300, format: 'jpeg' | 'png' = 'jpeg') => sharp({ create: { width, height, channels: 3, background: '#b5651d' } })[format]().toBuffer();
  const upload = async (data: Buffer, k = a) => k.api.post('/mobile-admin/files').query(q(k)).attach('file', data, 'foto.jpg');
  const uploaded = async (k = a) => (await upload(await photo(400, 300), k)).body.url as string;
  const served = (url: string) => http().get(url.replace(/^\/api/, ''));
  const content = (body: object, status = 201, k = a) => k.api.post('/mobile-admin/contents').send({ ...q(k), title: 'Başlık', ...body }).expect(status);
  const home = async (k = a) => (await http().get('/mobile-app/home').set(appH(k)).expect(200)).body;
  const overview = async (k = a) => (await k.api.get('/mobile-admin').query(q(k)).expect(200)).body;
  /** Üye: uygulamadan katılır, isterse bildirimi açar ve ticari ileti izni verir. */
  const member = async (name: string, opts: { device?: boolean; consent?: boolean } = {}, k = a) => {
    const { session } = (await http().post('/mobile-app/join').set(appH(k)).send({ name, consent: true }).expect(201)).body;
    const h = { 'x-member-session': session as string };
    const id = (await http().get('/mobile-app/me').set(h).expect(200)).body.member.id as string;
    const device = 'https://fcm.googleapis.com/fcm/send/' + randomBytes(8).toString('hex');
    const m = {
      id, h, device,
      subscribe: () => {
        const ua = createECDH('prime256v1');
        ua.generateKeys();
        return http().post('/mobile-app/push').set(h).send({ endpoint: device, p256dh: ua.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') }).expect(200);
      },
      received: () => push.sent.filter((s) => s.target.endpoint === device).map((s) => JSON.parse(s.payload)),
    };
    if (opts.device !== false) await m.subscribe();
    if (opts.consent) await http().put('/mobile-app/consent').set(h).send({ consent: true }).expect(200);
    return m;
  };
  /** İki sunucu süreci aynı anda çalışır. */
  const twice = (work: () => Promise<unknown>) => Promise.all([work(), work()]);

  beforeAll(async () => {
    uploadDir = process.env.UPLOAD_DIR;
    process.env.UPLOAD_DIR = dir = mkdtempSync(join(tmpdir(), 'uygulama-icerigi-'));
    ({ app, db } = await kitchenApp());
    push = app.get(MOBILE_PUSH_SENDER);
    a = await deliveryKit(app, 'İçerik A');
    b = await deliveryKit(app, 'İçerik B');
    for (const k of [a, b]) {
      await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await k.api.put('/loyalty/program').send({ ...q(k), type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
      tokens.set(k, (await overview(k)).appToken);
    }
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
    if (uploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = uploadDir;
    rmSync(dir, { recursive: true, force: true });
  });

  describe('görsel dosyası', () => {
    it('büyük fotoğraf küçültülüp dosyaya yazılır, veritabanında yalnız adresi durur, uygulama oturumsuz okur', async () => {
      // Gürültü sıkışmaz: gerçek telefon fotoğrafı gibi birkaç MB'lık dosya.
      const big = await sharp(randomBytes(2400 * 1200 * 3), { raw: { width: 2400, height: 1200, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
      expect(big.length).toBeGreaterThan(2 * 1024 * 1024);
      const file = (await upload(big)).body;
      expect(file).toMatchObject({ width: 1920, height: 960 });
      const { id } = (await content({ kind: 'SLIDER', imageUrl: file.url })).body;
      const row = (await db.query('SELECT image_url FROM mobile_contents WHERE id = $1', [id])).rows[0];
      expect(row.image_url).toBe(`/api/mobile-app/files/${a.accountId}/${file.id}.webp`);
      const img = await served((await home()).sliders.find((s: { id: string }) => s.id === id).imageUrl).expect(200);
      expect(img.headers).toMatchObject({ 'content-type': 'image/webp', 'x-content-type-options': 'nosniff', 'cache-control': expect.stringContaining('immutable') });
      expect(await sharp(img.body).metadata()).toMatchObject({ format: 'webp', width: 1920, height: 960 });
    });

    it('10 MB üstü, görsel olmayan ve başka hesabın dosyası reddedilir', async () => {
      const big = await upload(Buffer.concat([await photo(10, 10), Buffer.alloc(10 * 1024 * 1024)]));
      expect([big.status, big.body.code]).toEqual([413, 'FILE_TOO_LARGE']);
      expect((await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'))).status).toBe(400);
      expect((await a.api.post('/mobile-admin/files').query(q(b)).attach('file', await photo(10, 10), 'x.jpg')).status).toBe(404);
      const foreign = await uploaded(b);
      await content({ kind: 'SLIDER', imageUrl: foreign }, 400);
      await served(foreign.replace(b.accountId, a.accountId)).expect(404);
    });

    it('eski ekran: gömülü gönderdiği resim dosyaya yazılır; bilmediği alanlar silinmez, bilmediği türler listesine karışmaz', async () => {
      const data = 'data:image/png;base64,' + (await photo(300, 200, 'png')).toString('base64');
      const cover = await uploaded();
      const story = (await content({ kind: 'STORY', frames: [{ imageUrl: data }], coverUrl: cover })).body;
      const article = (await content({ kind: 'ARTICLE', body: '<p>Metin</p>' })).body;
      const saved = (await db.query('SELECT frames::text AS frames FROM mobile_contents WHERE id = $1', [story.id])).rows[0].frames;
      expect(saved).not.toContain('base64');
      await served(JSON.parse(saved)[0].imageUrl).expect(200);
      // Eski ekranın düzenlemesi: kapak alanını bilmez.
      await a.api.patch('/mobile-admin/contents/' + story.id).send({ ...q(), kind: 'STORY', title: 'Yeni ad', frames: JSON.parse(saved) }).expect(200);
      expect((await home()).stories.find((s: { id: string }) => s.id === story.id)).toMatchObject({ title: 'Yeni ad', coverUrl: cover });
      const ov = await overview();
      expect(ov.contents.map((c: { id: string }) => c.id)).not.toContain(article.id);
      expect(ov.articles.map((c: { id: string }) => c.id)).toContain(article.id);
    });

    it('kullanılmayan dosya ertesi günkü yüklemede silinir, kullanılan kalır', async () => {
      const used = await uploaded();
      const unused = await uploaded();
      const fresh = await uploaded();
      await content({ kind: 'STORY', frames: [{ imageUrl: used }] });
      const id = (url: string) => url.slice(-41, -5);
      const path = (url: string) => join(dir, a.accountId, 'mobile', a.businessId, id(url) + '.webp');
      await db.query(`UPDATE mobile_files SET created_at = now() - interval '2 days' WHERE id = ANY($1)`, [[id(used), id(unused)]]);
      expect(existsSync(path(unused))).toBe(true);
      await uploaded();
      expect([used, unused, fresh].map((u) => existsSync(path(u)))).toEqual([true, false, true]);
      await served(unused).expect(404);
    });
  });

  describe('yazıya video', () => {
    /** Baytlarından MP4 olduğu anlaşılan küçük dosya. */
    const clip = (size = 4096) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(size - 12, 7)]);
    const sendVideo = (data: Buffer, k = a) => k.api.post('/mobile-admin/videos').query(q(k)).attach('file', data, 'tarif.mp4');
    const article = (body: object, status = 201, k = a) => content({ kind: 'ARTICLE', title: 'Tarif', body: '<p>Mercimek</p>', ...body }, status, k);
    const read = async (id: string) => (await http().get('/mobile-app/articles/' + id).set(appH()).expect(200)).body;

    it('video yüklenir, yazıda döner, parça parça okunur; alanı bilmeyen ekran silmez, null kaldırır', async () => {
      expect((await overview()).features).toMatchObject({ video: true });
      const data = clip();
      const { url, size } = (await sendVideo(data).expect(201)).body;
      expect(size).toBe(4096);
      const { id } = (await article({ videoUrl: url })).body;
      expect(await read(id)).toMatchObject({ videoUrl: url });
      const listed = (await http().get('/mobile-app/articles').set(appH()).expect(200)).body.items.find((x: { id: string }) => x.id === id);
      expect(listed).toMatchObject({ video: true });
      expect(listed).not.toHaveProperty('videoUrl');
      expect((await overview()).articles.find((x: { id: string }) => x.id === id).videoUrl).toBe(url);
      const part = await served(url).set('Range', 'bytes=0-1').expect(206);
      expect(part.headers).toMatchObject({ 'content-type': 'video/mp4', 'content-range': 'bytes 0-1/4096', 'x-content-type-options': 'nosniff' });
      await served(url).set('Range', 'bytes=9000-').expect(416);
      const patch = (body: object) => a.api.patch('/mobile-admin/contents/' + id).send({ ...q(), kind: 'ARTICLE', title: 'Tarif', body: '<p>Mercimek</p>', ...body }).expect(200);
      await patch({});
      expect((await read(id)).videoUrl).toBe(url);
      await patch({ videoUrl: null });
      expect((await read(id)).videoUrl).toBeNull();
    });

    it('video olmayan, büyük, başka hesabın ya da dış adresteki dosya reddedilir; görsel yerine video, video yerine görsel yazılmaz', async () => {
      await sendVideo(await photo(400, 300)).expect(400);
      expect((await sendVideo(clip(25 * 1024 * 1024 + 1)).expect(413)).body.code).toBe('FILE_TOO_LARGE');
      const mine = (await sendVideo(clip()).expect(201)).body.url, theirs = (await sendVideo(clip(), b).expect(201)).body.url;
      for (const videoUrl of [theirs, 'https://ornek.invalid/video.mp4', await uploaded()]) await article({ videoUrl }, 400);
      await article({ imageUrl: mine }, 400);
      await content({ kind: 'SLIDER', imageUrl: await uploaded(), videoUrl: mine }, 400);
    });

    it('kullanılmayan video ertesi günkü yüklemede silinir, yazıdaki kalır; alan dolunca yeni video alınmaz', async () => {
      const used = (await sendVideo(clip()).expect(201)).body.url as string, unused = (await sendVideo(clip()).expect(201)).body.url as string;
      await article({ videoUrl: used });
      await db.query(`UPDATE mobile_files SET created_at = now() - interval '2 days' WHERE mime = 'video/mp4' AND business_id = $1`, [a.businessId]);
      await uploaded();
      await served(used).expect(200);
      await served(unused).expect(404);
      await db.query(`UPDATE mobile_files SET size = 500 * 1024 * 1024 WHERE business_id = $1 AND mime = 'video/mp4'`, [a.businessId]);
      expect((await sendVideo(clip()).expect(400)).body.code).toBe('VIDEO_SPACE');
      expect((await upload(await photo(400, 300))).status).toBe(201);
    });
  });

  it('kendi dosya adresimiz tam https adresiyle yapıştırılınca da kullanılan sayılır; hediyedeki görsel silinmez', async () => {
    const [slide, gift, unused] = [await uploaded(), await uploaded(), await uploaded()];
    const id = (url: string) => url.slice(-41, -5);
    expect((await content({ kind: 'SLIDER', imageUrl: `https://panel.example.com${slide}?v=1` })).body.imageUrl).toBe(slide);
    const product = { name: 'Kupa', points: 100 };
    expect((await a.api.post('/mobile-admin/catalog').query(q()).send({ ...product, imageUrl: `https://panel.example.com${gift}` }).expect(201)).body.imageUrl).toBe(gift);
    // Bizim olmayan dosya başka sitenin adresi sayılır.
    const foreign = 'https://cdn.example.com' + (await uploaded(b));
    expect((await content({ kind: 'SLIDER', imageUrl: foreign })).body.imageUrl).toBe(foreign);
    await db.query(`UPDATE mobile_files SET created_at = now() - interval '2 days' WHERE id = ANY($1)`, [[slide, gift, unused].map(id)]);
    await uploaded();
    await served(slide).expect(200);
    await served(gift).expect(200);
    await served(unused).expect(404);
  });

  describe('içerik', () => {
    it('hikâye kapağı boşsa ilk kare gösterilir; sıralama görülme kaydını bozmaz, eksik listeyle yapılmaz', async () => {
      await db.query(`DELETE FROM mobile_contents WHERE account_id = $1`, [a.accountId]);
      const [x, y] = ['https://cdn.example.com/x.webp', 'https://cdn.example.com/y.webp'];
      const one = (await content({ kind: 'STORY', title: 'Bir', frames: [{ imageUrl: x }, { imageUrl: y }] })).body;
      const two = (await content({ kind: 'STORY', title: 'İki', frames: [{ imageUrl: x }], coverUrl: y })).body;
      const before = (await home()).stories;
      expect(new Map(before.map((s: { title: string; coverUrl: string }) => [s.title, s.coverUrl]))).toEqual(new Map([['Bir', x], ['İki', y]]));
      const order = (ids: string[], status: number) => a.api.put('/mobile-admin/contents/order').send({ ...q(), kind: 'STORY', ids }).expect(status);
      for (const ids of [[one.id, two.id], [two.id, one.id]]) {
        await order(ids, 200);
        const now = (await home()).stories;
        expect(now.map((s: { id: string }) => s.id)).toEqual(ids);
        expect(new Set(now.map((s: { updatedAt: string }) => s.updatedAt))).toEqual(new Set(before.map((s: { updatedAt: string }) => s.updatedAt)));
      }
      expect((await order([one.id], 409)).body.code).toBe('CONTENT_LIST_CHANGED');
    });

    it('tanıtım görselleri girişten önce sırayla döner; aynı anda eklense de en çok beşi etkin olur; yoksa liste boştur', async () => {
      expect((await home()).intro).toEqual([]);
      const imageUrl = await uploaded();
      const add = (i: number) => a.api.post('/mobile-admin/contents').send({ ...q(), kind: 'INTRO', title: `Adım ${i}`, imageUrl, sortOrder: 10 - i });
      const results = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((i) => add(i)));
      expect(results.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 409, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe('INTRO_LIMIT');
      const { intro, stories } = await home();
      const titles = results.filter((r) => r.status === 201).sort((l, r) => l.body.sortOrder - r.body.sortOrder).map((r) => r.body.title);
      expect(intro.map((c: { title: string }) => c.title)).toEqual(titles);
      expect(stories.some((s: { title: string }) => s.title.startsWith('Adım'))).toBe(false);
      await content({ kind: 'INTRO' }, 400);
    });

    it('yazılar yayın tarihine göre döner; zengin metin temizlenir; gelecek ve kapalı yazı görünmez', async () => {
      const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
      const old = (await content({ kind: 'ARTICLE', title: 'Eski', body: '<p>Eski yazı</p>', startsAt: at(-10) })).body;
      const dirty = '<h1 onclick="x()">Kahve</h1><script>alert(1)</script><p style="color:red">Öğütme <b>önemli</b> <a href="javascript:alert(1)">kötü</a> <a href="https://ornek.example.com/?a=1&b=2" onmouseover="x()">iyi</a><img src=x onerror=alert(1)>';
      const fresh = (await content({ kind: 'ARTICLE', title: 'Yeni', body: dirty })).body;
      const later = (await content({ kind: 'ARTICLE', title: 'Gelecek', body: '<p>Yarın</p>', startsAt: at(1) })).body;
      await content({ kind: 'ARTICLE', title: 'Kapalı', body: '<p>Yok</p>', active: false });
      await content({ kind: 'ARTICLE', body: '<p> </p><script>x</script>' }, 400);
      const list = (page: number) => http().get('/mobile-app/articles').query({ page, pageSize: 1 }).set(appH()).expect(200);
      expect((await list(1)).body).toMatchObject({ total: 2, items: [{ id: fresh.id, summary: expect.stringContaining('Öğütme önemli') }] });
      expect((await list(2)).body.items).toEqual([expect.objectContaining({ id: old.id, publishedAt: old.startsAt })]);
      const one = (await http().get('/mobile-app/articles/' + fresh.id).set(appH()).expect(200)).body;
      expect(one.html).toBe('<h2>Kahve</h2><p>Öğütme <strong>önemli</strong> kötü <a href="https://ornek.example.com/?a=1&amp;b=2" rel="noopener noreferrer">iyi</a></p>');
      await http().get('/mobile-app/articles/' + later.id).set(appH()).expect(404);
      await http().get('/mobile-app/articles/' + fresh.id).set(appH(b)).expect(404);
    });

    it('rehberler verilen sırayla ana yanıtta döner, yazılara karışmaz; kapalı ve gelecek rehber görünmez', async () => {
      const add = async (title: string, sortOrder: number, over: object = {}) => (await content({ kind: 'GUIDE', title, body: '<ol><li>Aç</li><li onclick="x()">Göster</li></ol>', sortOrder, ...over })).body;
      const [one, two] = [await add('Bir', 1, { summary: 'Kısa' }), await add('İki', 0)];
      await add('Kapalı', 2, { active: false });
      await add('Gelecek', 3, { startsAt: new Date(Date.now() + 86_400_000).toISOString() });
      expect(two.startsAt).toBeNull();
      const shown = async () => (await home()).guides.map((g: { id: string }) => g.id);
      expect(await shown()).toEqual([two.id, one.id]);
      expect((await home()).guides[1]).toEqual({ id: one.id, title: 'Bir', summary: 'Kısa', imageUrl: null, video: false, updatedAt: one.updatedAt });
      expect((await http().get('/mobile-app/articles/' + one.id).set(appH()).expect(200)).body.html).toBe('<ol><li>Aç</li><li>Göster</li></ol>');
      await http().get('/mobile-app/articles/' + one.id).set(appH(b)).expect(404);
      expect((await http().get('/mobile-app/articles').set(appH()).expect(200)).body.items.some((i: { id: string }) => i.id === one.id)).toBe(false);
      const panel = await overview();
      expect(panel.guides.map((g: { title: string }) => g.title)).toEqual(['İki', 'Bir', 'Kapalı', 'Gelecek']);
      expect(panel.contents.some((c: { kind: string }) => c.kind === 'GUIDE')).toBe(false);
      await a.api.put('/mobile-admin/contents/order').send({ ...q(), kind: 'GUIDE', ids: [one.id, two.id, panel.guides[2].id, panel.guides[3].id] }).expect(200);
      expect(await shown()).toEqual([one.id, two.id]);
      await content({ kind: 'GUIDE', body: '<p> </p>' }, 400);
      await content({ kind: 'SLIDER', imageUrl: await uploaded(), videoUrl: '/api/mobile-app/files/x/y.mp4' }, 400);
    });

    it('okunamayan tarih 400 döner; temizlenince uzayan yazı yeniden kaydedilir, uzun metin reddedilir', async () => {
      for (const startsAt of ['2026-W01', '2026-W01-1', '0000-01-01']) {
        await content({ kind: 'ARTICLE', body: '<p>x</p>', startsAt }, 400);
        await content({ kind: 'SLIDER', imageUrl: 'https://cdn.example.com/a.webp', endsAt: startsAt }, 400);
      }
      const row = (await content({ kind: 'ARTICLE', body: '<b>ab</b>&'.repeat(2900) })).body;
      expect(row.body.length).toBeGreaterThan(30_000);
      expect((await a.api.patch('/mobile-admin/contents/' + row.id).send({ ...q(), kind: 'ARTICLE', title: 'Aynı', body: row.body }).expect(200)).body.body).toBe(row.body);
      await content({ kind: 'ARTICLE', body: 'a'.repeat(30_001) }, 400);
      await a.api.delete('/mobile-admin/contents/' + row.id).query(q()).expect(200);
    });

    it('şubenin uygulama adı, adresi, görseli ve yorum bağlantısı döner; boşsa şube bilgisi kullanılır', async () => {
      await db.query(`UPDATE branches SET address = 'Şube adresi 1' WHERE id = $1`, [a.branchId]);
      const branch = async () => (await http().get('/mobile-app/branches').set(appH()).expect(200)).body.items.find((x: { id: string }) => x.id === a.branchId);
      const save = (body: object, status = 200) => a.api.put('/mobile-admin/branches/' + a.branchId).query(q()).send({ hours: [], visible: true, ...body }).expect(status);
      const plain = { name: 'Merkez', address: 'Şube adresi 1', imageUrl: null, reviewUrl: null };
      expect(await branch()).toMatchObject(plain);
      for (const reviewUrl of ['http://g.page/r/x', 'https://ornek.example.com/yorum', 'https://google.com.kotu.example/r', 'https://www.google.com/url?q=https://kotu.example']) await save({ reviewUrl }, 400);
      const info = { appName: 'Kadıköy Kahve', appAddress: 'Moda Cd. 5', imageUrl: await uploaded(), reviewUrl: 'https://search.google.com/local/writereview?placeid=abc' };
      await save(info);
      const shown = { name: info.appName, address: info.appAddress, imageUrl: info.imageUrl, reviewUrl: info.reviewUrl };
      expect(await branch()).toMatchObject(shown);
      // Eski ekran bu alanları göndermez: silinmezler.
      await save({ note: 'Bahçe açık' });
      expect(await branch()).toMatchObject({ ...shown, note: 'Bahçe açık' });
      await save({ appName: '', appAddress: null, imageUrl: null, reviewUrl: null });
      expect(await branch()).toMatchObject(plain);
    });
  });

  describe('bildirim', () => {
    const campaign = async (body: object = {}) => (await a.api.post('/mobile-admin/campaigns').send({ ...q(), title: 'Duyuru', body: 'Metin', audience: 'ALL', ...body }).expect(201)).body.id as string;
    const path = (id: string, action = '') => `/mobile-admin/campaigns/${id}${action}`;
    const detail = async (id: string) => (await a.api.get(path(id)).query(q()).expect(200)).body;
    const run = () => app.get(MobileAppService).processQueue(a.accountId);
    const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

    it('ileri tarihli bildirim zamanından önce gitmez; zamanı gelince iki süreç çalışsa da bir kez gider', async () => {
      const m = await member('Zamanlı');
      const id = await campaign();
      const send = (scheduledAt: string, status: number) => a.api.post(path(id, '/send')).send({ ...q(), scheduledAt }).expect(status);
      await send(new Date(Date.now() - 60_000).toISOString(), 400);
      await send('2030-01-01T10:00:00', 400);
      const sent = (await send(inAnHour(), 200)).body;
      // Eski ekran yalnız bildiği durumu görür.
      expect(sent).toMatchObject({ status: 'QUEUED', state: 'SCHEDULED' });
      await send(inAnHour(), 409);
      await run();
      expect(m.received()).toEqual([]);
      await db.query(`UPDATE mobile_push_campaigns SET scheduled_at = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = $1`, [id]);
      expect((await db.query('SELECT 1 FROM mobile_due_accounts() d WHERE d = $1', [a.accountId])).rowCount).toBe(1);
      await twice(run);
      await run();
      expect(m.received()).toEqual([expect.objectContaining({ title: 'Duyuru' })]);
      const done = await detail(id);
      expect(done.state).toBe('SENT');
      expect((await db.query('SELECT count(*)::int AS n, count(DISTINCT member_id)::int AS members FROM mobile_push_deliveries WHERE campaign_id = $1', [id])).rows[0]).toEqual({ n: done.targeted, members: done.targeted });
      // Gönderilmiş bildirim listeden silinir; kime ne gittiği ve metni kayıtta kalır.
      await b.api.delete(path(id)).query(q(b)).expect(409);
      await a.api.delete(path(id)).query(q()).expect(200);
      await a.api.get(path(id)).query(q()).expect(404);
      expect((await overview()).campaigns.map((c: { id: string }) => c.id)).not.toContain(id);
      expect((await db.query('SELECT count(*)::int AS n FROM mobile_push_deliveries WHERE campaign_id = $1', [id])).rows[0].n).toBe(done.targeted);
      const log = await db.query(`SELECT meta FROM audit_logs WHERE entity_id = $1 AND action = 'mobile.campaign_deleted'`, [id]);
      expect(log.rows.map((r) => r.meta)).toEqual([expect.objectContaining({ title: 'Duyuru', body: 'Metin', sent: true, targeted: done.targeted })]);
      const waiting = await campaign();
      await a.api.post(path(waiting, '/send')).send(q()).expect(200);
      await a.api.delete(path(waiting)).query(q()).expect(409);
      await run();
    });

    it('taslak düzenlenir; ileri tarihli bildirim önce taslağa alınır, taslağa alınan gitmez', async () => {
      const m = await member('Taslak');
      const id = await campaign();
      const edit = (body: object, status: number) => a.api.patch(path(id)).send({ ...q(), title: 'Düzeltilmiş', body: 'Yeni metin', audience: 'ALL', ...body }).expect(status);
      const imageUrl = await uploaded();
      await edit({ imageUrl }, 200);
      await a.api.post(path(id, '/send')).send({ ...q(), scheduledAt: inAnHour() }).expect(200);
      expect((await edit({ title: 'Geç kaldı' }, 409)).body.code).toBe('CAMPAIGN_NOT_DRAFT');
      await a.api.post(path(id, '/unschedule')).send(q()).expect(200);
      await run();
      expect(m.received()).toEqual([]);
      await b.api.patch(path(id)).send({ ...q(b), title: 'Başkası', body: 'x', audience: 'ALL' }).expect(404);
      await a.api.post(path(id, '/send')).send(q()).expect(200);
      await a.api.post(path(id, '/unschedule')).send(q()).expect(409);
      await run();
      expect(m.received()).toEqual([expect.objectContaining({ title: 'Düzeltilmiş', body: 'Yeni metin', image: imageUrl })]);
    });

    it('seçilen üyelerden izni olmayana, izni sonradan geri alana ve seçilmeyene gitmez', async () => {
      const [yes, no, gone, other] = [await member('İzinli', { consent: true }), await member('İzinsiz'), await member('Vazgeçen', { consent: true }), await member('Seçilmeyen', { consent: true })];
      const foreign = await member('Yabancı', { consent: true }, b);
      const memberIds = [yes.id, no.id, gone.id];
      expect((await a.api.post('/mobile-admin/audience').send({ ...q(), memberIds }).expect(200)).body).toEqual({ members: 2, withDevice: 2, selected: 3, noConsent: 1 });
      await a.api.post('/mobile-admin/campaigns').send({ ...q(), title: 'x', body: 'x', audience: 'MEMBERS', memberIds: [yes.id, foreign.id] }).expect(400);
      await a.api.post('/mobile-admin/campaigns').send({ ...q(), title: 'x', body: 'x', audience: 'MEMBERS', memberIds: [] }).expect(400);
      const id = await campaign({ audience: 'MEMBERS', memberIds });
      expect((await detail(id)).members.map((m: { id: string; consent: boolean }) => [m.id, m.consent]).sort()).toEqual([[yes.id, true], [no.id, false], [gone.id, true]].sort());
      // Eski ekranın tanımadığı kitle ona bildiği değerle döner.
      expect((await overview()).campaigns.find((c: { id: string }) => c.id === id)).toMatchObject({ audience: 'ALL', audienceType: 'MEMBERS', selectedCount: 3 });
      await a.api.post(path(id, '/send')).send(q()).expect(200);
      await http().put('/mobile-app/consent').set(gone.h).send({ consent: false }).expect(200);
      await run();
      expect([yes, no, gone, other, foreign].map((m) => m.received().length)).toEqual([1, 0, 0, 0, 0]);
      expect(await detail(id)).toMatchObject({ state: 'SENT', targeted: 1, delivered: 1 });
    });

    it('eski sürüme dönülürse seçilen üyelerin bildirimi hiçbir durumda başkasına gitmez, eski ekran tanımadığı değer görmez', async () => {
      const m = await member('Seçilen', { consent: true });
      await member('Seçilmemiş', { consent: true });
      await db.query('UPDATE loyalty_members SET balance = 2000000000 WHERE id = $1', [m.id]);
      const make = () => campaign({ audience: 'MEMBERS', memberIds: [m.id] });
      const [draft, later, now, half] = [await make(), await make(), await make(), await make()];
      await a.api.post(path(later, '/send')).send({ ...q(), scheduledAt: inAnHour() }).expect(200);
      await a.api.post(path(half, '/send')).send(q()).expect(200);
      jest.spyOn(app.get(MobileAppService) as never as { deliver(): Promise<unknown> }, 'deliver').mockRejectedValueOnce(new Error('süreç kapandı'));
      await run().catch(() => undefined);
      await a.api.post(path(now, '/send')).send(q()).expect(200);
      expect(await Promise.all([draft, later, now, half].map(async (id) => (await detail(id)).state))).toEqual(['DRAFT', 'SCHEDULED', 'QUEUED', 'SENDING']);
      for (const id of [draft, later, now, half]) {
        const row = (await db.query('SELECT status, audience FROM mobile_push_campaigns WHERE id = $1', [id])).rows[0];
        expect(['DRAFT', 'QUEUED', 'SENDING', 'SENT']).toContain(row.status);
        expect(['ALL', 'MIN_BALANCE', 'INACTIVE']).toContain(row.audience);
        // Eski sürüm: "Gönder" ve kuyruğun seçtiği üyeler.
        await db.query(`UPDATE mobile_push_campaigns SET status = 'QUEUED', queued_at = now() WHERE id = $1 AND status = 'DRAFT'`, [id]);
        const old = await db.query(`SELECT m.id FROM mobile_push_campaigns c JOIN loyalty_members m ON m.business_id = c.business_id
          WHERE c.id = $1 AND c.status IN ('QUEUED', 'SENDING') AND (c.cursor IS NULL OR m.id > c.cursor)
            AND CASE c.audience WHEN 'MIN_BALANCE' THEN m.balance >= c.audience_value WHEN 'INACTIVE' THEN false ELSE true END`, [id]);
        expect(old.rows).toEqual([]);
      }
      // Güvence veritabanındadır: seçilen üyesi olan kampanyanın kitlesi genişletilemez.
      await expect(db.query(`UPDATE mobile_push_campaigns SET audience = 'ALL' WHERE id = $1`, [draft])).rejects.toThrow('mobile_push_campaigns_members_check');
      await db.query('DELETE FROM mobile_push_campaigns WHERE id = ANY($1)', [[draft, later, now, half]]);
      await db.query('UPDATE loyalty_members SET balance = 0 WHERE id = $1', [m.id]);
    });

    it('gönderim yarıda kesilirse o üyelere yeniden gitmez; özet ve kayıt sonucu bilinmeyenleri söyler', async () => {
      const m = await member('Yarım');
      const id = await campaign();
      await a.api.post(path(id, '/send')).send(q()).expect(200);
      jest.spyOn(app.get(MobileAppService) as never as { deliver(): Promise<unknown> }, 'deliver').mockRejectedValueOnce(new Error('süreç kapandı'));
      await run().catch(() => undefined);
      await a.api.post(path(id, '/unschedule')).send(q()).expect(409);
      await a.api.delete(path(id)).query(q()).expect(409);
      await run();
      expect(m.received()).toEqual([]);
      await db.query(`UPDATE mobile_push_campaigns SET sent_at = sent_at - interval '11 minutes' WHERE id = $1`, [id]);
      await db.query(`UPDATE mobile_push_deliveries SET created_at = created_at - interval '11 minutes' WHERE campaign_id = $1`, [id]);
      const done = await detail(id);
      expect(done).toMatchObject({ state: 'SENT', delivered: 0, failed: 0 });
      expect(done.unknown).toBeGreaterThan(0);
      expect(done.unknown).toBe(done.targeted - done.noDevice);
      const row = (await a.api.get('/mobile-admin/deliveries').query({ ...q(), campaignId: id }).expect(200)).body.items.find((r: { memberId: string }) => r.memberId === m.id);
      // Eski ekran bildiği durumu ve nedenini görür.
      expect(row).toMatchObject({ outcome: 'UNKNOWN', status: 'FAILED', error: 'Gönderimin sonucu belli değil.' });
    });

    it('zamanı geldiğinde uygulama kapalıysa bildirim gitmez, taslağa döner ve işlem kaydına yazılır', async () => {
      const id = await campaign();
      await a.api.post(path(id, '/send')).send({ ...q(), scheduledAt: inAnHour() }).expect(200);
      await db.query(`UPDATE mobile_push_campaigns SET scheduled_at = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = $1`, [id]);
      const open = (active: boolean) => db.query('UPDATE loyalty_programs SET active = $2 WHERE business_id = $1', [a.businessId, active]);
      await open(false);
      await run();
      await open(true);
      expect((await detail(id)).state).toBe('DRAFT');
      const log = await db.query(`SELECT meta, actor_user_id FROM audit_logs WHERE entity_id = $1 AND action = 'mobile.campaign_unscheduled'`, [id]);
      expect(log.rows).toEqual([{ meta: { automatic: true, reason: 'APP_CLOSED' }, actor_user_id: null }]);
      await a.api.delete(path(id)).query(q()).expect(200);
    });

    it('kitle sayımı 32.767 üyenin üstünde de çalışır', async () => {
      const m = await member('Kalabalık', {}, b);
      await db.query(`INSERT INTO loyalty_members (id, account_id, business_id, code, name, consent_at, created_by_name, updated_at)
        SELECT gen_random_uuid(), account_id, business_id, 'T' || n, 'Üye', now(), 'Test', now() FROM loyalty_members, generate_series(1, 33000) n WHERE id = $1`, [m.id]);
      const count = (await b.api.get('/mobile-admin/audience').query({ ...q(b), audience: 'ALL' }).expect(200)).body;
      expect(count.members).toBeGreaterThan(33_000);
      expect(count.withDevice).toBeGreaterThan(0);
      await db.query(`DELETE FROM loyalty_members WHERE business_id = $1 AND created_by_name = 'Test'`, [b.businessId]);
    });

    it('hoş geldin: kural açılmadan önceki üyeye gitmez; yeni üyeye bildirimi açınca, iki süreçte de bir kez gider', async () => {
      const noon = new Date(new Date().toISOString().slice(0, 10) + 'T11:00:00Z');
      const tick = () => app.get(MobileExtrasService).runAutoRules(a.accountId, noon);
      const old = await member('Eski Üye');
      const rule = (active: boolean, days = 3, status = 200) => a.api.put('/mobile-admin/auto-rules/WELCOME').query(q()).send({ active, days, title: 'Hoş geldin {ad}', body: 'Merhaba', sendHour: 8 }).expect(status);
      await rule(true, 31, 400);
      await rule(true);
      const [fresh, silent] = [await member('Yeni Üye'), await member('Sessiz Üye', { device: false })];
      const quiet = await member('Kapatan Üye');
      await http().put('/mobile-app/profile').set(quiet.h).send({ autoOff: true }).expect(200);
      await twice(tick);
      expect([old, fresh, silent, quiet].map((m) => m.received().length)).toEqual([0, 1, 0, 0]);
      expect(fresh.received()[0].title).toBe('Hoş geldin Yeni');
      // Bildirimi sonradan açan da alır; kuralı kapatıp açmak ikinciyi göndermez.
      await silent.subscribe();
      await tick();
      await rule(false);
      await rule(true);
      await tick();
      expect([old, fresh, silent, quiet].map((m) => m.received().length)).toEqual([0, 1, 1, 0]);
      const rules = (await a.api.get('/mobile-admin/auto-rules').query(q()).expect(200)).body;
      expect(rules.items.map((r: { kind: string }) => r.kind)).toEqual(['BIRTHDAY', 'INACTIVE', 'EXPIRING']);
      expect(rules.welcome).toMatchObject({ kind: 'WELCOME', active: true, sent30: 2 });
      await rule(false);
    });
  });

  describe('öneri', () => {
    const suggest = (m: { h: Record<string, string> }, body: object) => http().post('/mobile-app/suggestions').set(m.h).send(body);

    it('şikâyet akışına ayrı türle düşer; yanıt üyenin telefonuna ve uygulamasına gider; eski ekran bildiği türü görür', async () => {
      const [m, stranger] = [await member('Öneren'), await member('Başka Üye')];
      expect((await home()).features.suggestions).toBe(true);
      const clientRequestId = randomUUID();
      const body = { message: 'Akşam menüsüne çorba ekleyin', branchId: a.branchId, clientRequestId };
      const [first, again] = await Promise.all([suggest(m, body), suggest(m, body)]);
      expect([first.status, again.status, first.body.id, again.body.id]).toEqual([201, 201, clientRequestId, clientRequestId]);
      expect((await suggest(stranger, body)).body.code).toBe('REQUEST_ID_REUSED');
      await suggest(m, { message: 'Başka hesabın şubesi', branchId: b.branchId }).expect(404);

      const base = '/pos/complaints/' + a.branchId;
      const row = (await a.api.get(base).expect(200)).body.items.find((c: { id: string }) => c.id === clientRequestId);
      expect(row).toMatchObject({ source: 'OTHER', fromApp: true, summary: body.message, status: 'NEW' });
      // Şubenin süresi dolunca devredilen listesinde de aynı görünür; saklanan tür eski sürümün tanıdığı türdür.
      await db.query('UPDATE pos_complaints SET escalated_at = now() WHERE id = $1', [clientRequestId]);
      expect((await a.api.get('/pos/complaints-escalated').expect(200)).body.items.find((c: { id: string }) => c.id === clientRequestId)).toMatchObject({ source: 'OTHER', fromApp: true });
      expect((await db.query('SELECT source FROM pos_complaints WHERE id = $1', [clientRequestId])).rows[0].source).toBe('OTHER');
      const act = (id: string, dto: object, k = a) => k.api.post(`${base}/${id}/action`).send({ action: 'REPLY', channel: 'APP', ...dto });
      await act(clientRequestId, {}).expect(400);
      expect((await act(clientRequestId, { note: 'x' }, b)).status).toBe(404);
      const replied = (await act(clientRequestId, { note: 'Pazartesi başlıyoruz' }).expect(201)).body;
      expect(replied).toMatchObject({ status: 'AWAITING_CLOSURE', memberName: 'Öneren', notified: true });
      // Eski ekran tanımadığı kanalda çöker: kanal alanı hiç yazılmaz.
      expect(replied.events.find((e: { kind: string }) => e.kind === 'REPLIED').data.channel).toBeUndefined();
      expect(m.received()).toEqual([expect.objectContaining({ title: 'Önerinize yanıt', body: 'Pazartesi başlıyoruz' })]);
      const mine = (await http().get('/mobile-app/suggestions').set(m.h).expect(200)).body.items;
      expect(mine).toEqual([expect.objectContaining({ message: body.message, branchName: 'Merkez', replies: [expect.objectContaining({ text: 'Pazartesi başlıyoruz' })] })]);
      expect((await http().get('/mobile-app/suggestions').set(stranger.h).expect(200)).body.items).toEqual([]);

      const phone = (await a.api.post(base).send({ source: 'PHONE', summary: 'Telefonla gelen' }).expect(201)).body.id;
      await act(phone, { note: 'Uygulamadan yanıt' }).expect(400);

      // Silinen üyenin önerisi kalır, kişiyle bağı kopar.
      await a.api.delete('/loyalty/members/' + m.id).expect(200);
      expect((await a.api.get(`${base}/${clientRequestId}`).expect(200)).body).toMatchObject({ memberName: null, canReplyInApp: false });
    });

    it('günde üçten çok öneri aynı anda gelse de geçmez; satış ekranı kapalıysa öneri de kapalıdır', async () => {
      const m = await member('Çok Yazan');
      const all = await Promise.all([1, 2, 3, 4, 5].map((i) => suggest(m, { message: `Öneri metni ${i}` })));
      expect(all.map((r) => r.status).sort()).toEqual([201, 201, 201, 429, 429]);
      expect(all.find((r) => r.status === 429)!.body.code).toBe('SUGGESTION_LIMIT');
      // Şube seçilmedi: üyeye sunucunun belirlediği şube söylenmez.
      expect((await http().get('/mobile-app/suggestions').set(m.h).expect(200)).body.items.map((s: { branchName: string | null }) => s.branchName)).toEqual([null, null, null]);
      const other = await member('B Üyesi', {}, b);
      const pos = (enabled: boolean) => db.query(`UPDATE account_modules SET enabled = $2 WHERE account_id = $1 AND module::text = 'POS'`, [b.accountId, enabled]);
      await pos(false);
      expect((await home(b)).features.suggestions).toBe(false);
      expect((await suggest(other, { message: 'Kapalıyken öneri' })).body.code).toBe('SUGGESTIONS_OFF');
      await pos(true);
      expect((await suggest(other, { message: 'Açıkken öneri' })).status).toBe(201);
    });
  });

  describe('izinler', () => {
    const role = async (name: string, permissions: { permission: string; scope: string }[]) => {
      const roleId = (await a.api.post('/roles').send({ name, permissions }).expect(201)).body.id as string;
      const p = await a.kit.invite(name, [{ businessId: a.businessId }], name);
      return { roleId, api: a.kit.api(p as never, a.owner) };
    };
    /** İçerik, bildirim, ödeme, sadakat uçlarının durum kodları. */
    const access = async (api: DeliveryKit['api']) => {
      const get = async (path: string) => (await api.get(path).query(q())).status;
      return [await get('/mobile-admin/branches'), await get('/mobile-admin/auto-rules'), await get('/mobile-admin/payments'), await get('/mobile-admin/catalog')];
    };

    it('içerik, bildirim ve ödeme ayrı izinle açılır; genel görünüm yalnız izin verilen bölümü taşır', async () => {
      await content({ kind: 'SLIDER', title: 'Gizli', imageUrl: 'https://cdn.example.com/g.webp' });
      await a.api.post('/mobile-admin/campaigns').send({ ...q(), title: 'Gizli', body: 'x', audience: 'ALL' }).expect(201);
      const only = (permission: string) => [{ permission, scope: 'BUSINESS' }];
      const [c, n, p, l] = [await role('Yalnız içerik', only('MOBILE_CONTENT')), await role('Yalnız bildirim', only('MOBILE_NOTIFY')), await role('Yalnız ödeme', only('MOBILE_PAYMENT')), await role('Yalnız sadakat', only('LOYALTY_MANAGE'))];
      expect(await access(c.api)).toEqual([200, 403, 403, 403]);
      expect(await access(n.api)).toEqual([403, 200, 403, 403]);
      expect(await access(p.api)).toEqual([403, 403, 200, 403]);
      expect(await access(l.api)).toEqual([403, 403, 403, 200]);
      const seen = async (api: DeliveryKit['api']) => { const o = (await api.get('/mobile-admin').query(q()).expect(200)).body; return [o.contents.length > 0, o.campaigns.length > 0]; };
      expect([await seen(c.api), await seen(n.api), await seen(p.api)]).toEqual([[true, false], [false, true], [false, false]]);
      await n.api.post('/mobile-admin/contents').send({ ...q(), kind: 'POPUP', title: 'x' }).expect(403);
      await c.api.post('/mobile-admin/campaigns').send({ ...q(), title: 'x', body: 'x', audience: 'ALL' }).expect(403);
      expect(await access(a.api)).toEqual([200, 200, 200, 200]);

      // Uygulama sayfası işletmesini seçebilsin; sadakat ekranlarının kapsamı genişlemesin.
      const units = async (api: DeliveryKit['api'], app?: string) => { const r = await api.get('/loyalty/scope').query(app ? { app } : {}); return r.status === 200 ? r.body.businesses.map((b: { id: string }) => b.id) : r.status; };
      for (const x of [c, n, p, l]) expect(await units(x.api, 'true')).toEqual([a.businessId]);
      expect([await units(c.api), await units(n.api), await units(p.api), await units(l.api)]).toEqual([403, 403, 403, [a.businessId]]);
    });

    it('geçiş: sadakat yöneten bugünkü rol ve kişisel istisna üç izni de aynı kapsamla alır, başkası almaz', async () => {
      const sql = readFileSync(join(__dirname, '..', 'prisma/migrations/20270301271000_uygulama_icerigi/migration.sql'), 'utf8');
      const copy = sql.slice(sql.indexOf('-- İçerik, bildirim ve ödeme ayrı izindir'));
      const old = await role('Eski yönetici', [{ permission: 'LOYALTY_MANAGE', scope: 'BUSINESS' }]);
      const none = await role('Kasiyer benzeri', [{ permission: 'LOYALTY_OPERATE', scope: 'BUSINESS' }]);
      await db.query(`DELETE FROM role_permissions WHERE account_id = $1 AND permission LIKE 'MOBILE\\_%'`, [a.accountId]);
      expect(await access(old.api)).toEqual([403, 403, 403, 200]);
      const m = (await db.query('SELECT id FROM memberships WHERE account_id = $1 AND role_id = $2', [a.accountId, none.roleId])).rows[0].id;
      await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES (gen_random_uuid(), $1, $2, 'LOYALTY_MANAGE', 'REVOKE', NULL, now())`, [a.accountId, m]);
      await db.query(copy);
      const rows = (await db.query(`SELECT role_id, permission, scope FROM role_permissions WHERE account_id = $1 AND permission = ANY($2)`, [a.accountId, ['LOYALTY_MANAGE', 'MOBILE_CONTENT', 'MOBILE_NOTIFY', 'MOBILE_PAYMENT']])).rows;
      const managers = rows.filter((r) => r.permission === 'LOYALTY_MANAGE' && r.scope !== 'BRANCH');
      expect(managers.length).toBeGreaterThan(1);
      expect(rows.filter((r) => r.permission !== 'LOYALTY_MANAGE')).toHaveLength(managers.length * 3);
      expect(managers.every((x) => rows.filter((r) => r.role_id === x.role_id && r.scope === x.scope).length === 4)).toBe(true);
      expect(await access(old.api)).toEqual([200, 200, 200, 200]);
      expect((await db.query(`SELECT permission, effect FROM member_permission_overrides WHERE membership_id = $1 AND permission LIKE 'MOBILE\\_%' ORDER BY 1`, [m])).rows).toEqual(['MOBILE_CONTENT', 'MOBILE_NOTIFY', 'MOBILE_PAYMENT'].map((permission) => ({ permission, effect: 'REVOKE' })));
      expect((await db.query(`SELECT bool_and(relforcerowsecurity) AS ok FROM pg_class WHERE relname IN ('role_permissions', 'member_permission_overrides', 'mobile_files')`)).rows[0].ok).toBe(true);
    });
  });
});
