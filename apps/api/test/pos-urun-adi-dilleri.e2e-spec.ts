/**
 * Almanca, Fransızca ve Arapça ürün adı ile kasa dili: kayıt, eski ekranın
 * eksik dil kümesi, QR menü, kiosk, basılı menü, dosya ve terminal dili.
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { testEnv } from './helpers';
import { kitchenApp } from './pos6-kit';
import { raceKit } from './yaris-kit';

jest.setTimeout(180000);

const TEA = { en: 'Tea', de: 'Tee', fr: 'Thé', ar: 'شاي' };
const NEW = { de: 'Tee', fr: 'Thé', ar: 'شاي' };

describe('Ürün adı ve kasa dili: de, fr, ar', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let category: string, tea: string, plain: string, token: string;
  const menu = async (k: DeliveryKit = a) => (await k.api.get('/pos/menu').query({ businessId: k.businessId }).expect(200)).body;
  const panelItem = async (id: string) => (await menu()).items.find((i: any) => i.id === id);
  const patch = (path: string, dto: object, status = 200) => a.api.patch(path).send(dto).expect(status);
  const guest = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Dil A');
    b = await deliveryKit(app, 'Dil B');
    category = (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name: 'İçecekler', nameI18n: { de: 'Getränke' } }).expect(201)).body.id;
    const add = async (dto: object) => (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, price: 500, taxRateBp: 1000, menuCategoryId: category, ...dto }).expect(201)).body.id;
    tea = await add({ name: 'Çay', nameI18n: TEA, description: 'Demli', descriptionI18n: { en: 'Black', de: 'Schwarz' } });
    plain = await add({ name: 'Ayran' });
    const table = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true });
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('üç dil kaydolur; panel, kasa paketi, QR menü ve kiosk döndürür, çevirisi olmayan Türkçe kalır', async () => {
    const m = await menu();
    expect(m.contentLanguages).toEqual(expect.arrayContaining(['en', 'de', 'fr', 'ar']));
    expect((await panelItem(tea)).nameI18n).toEqual(TEA);
    const pkg = (await a.t.get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.items.find((i: any) => i.id === tea).nameI18n).toEqual(TEA);
    expect(pkg.items.find((i: any) => i.id === plain)).toMatchObject({ name: 'Ayran', nameI18n: {} });
    const items = (await guest()).items;
    expect(items.find((i: any) => i.id === tea)).toMatchObject({ name: 'Çay', names: TEA, categoryNames: { de: 'Getränke' }, categoryPathNames: [{ de: 'Getränke' }], descriptions: { en: 'Black', de: 'Schwarz' } });
    expect(items.find((i: any) => i.id === plain)).toMatchObject({ name: 'Ayran' });
    expect(items.find((i: any) => i.id === plain).names ?? {}).toEqual({});

    const device = await a.kit.pairedTerminal(a.owner, a.branchId, 'Kiosk');
    const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
    await patch('/pos/terminals/' + device.id, { profileId: profile.id });
    const kiosk = (await a.kit.terminal(device.deviceToken).get('/pos/qr/kiosk').expect(200)).body;
    expect(kiosk.items.find((i: any) => i.id === tea).names).toEqual(TEA);
    for (const lang of ['de', 'fr', 'ar']) {
      const pdf = await a.api.get(`${a.panel}/qr-menu/pdf`).query({ lang }).expect(200);
      expect(pdf.headers['content-type']).toMatch(/pdf/);
    }
  });

  it('eski ekranın eksik dil kümesi üründe ve kategoride de, fr, ar metnini silmez; boş metin siler', async () => {
    await patch('/pos/menu/items/' + tea, { nameI18n: { en: 'Hot tea', ru: 'Чай' }, descriptionI18n: { en: '' } });
    expect(await panelItem(tea)).toMatchObject({ nameI18n: { ...NEW, en: 'Hot tea', ru: 'Чай' }, descriptionI18n: { de: 'Schwarz' } });
    // Eski dillerde tam liste kuralı sürer: gönderilmeyen ru gider.
    await patch('/pos/menu/items/' + tea, { nameI18n: { en: 'Tea' } });
    expect((await panelItem(tea)).nameI18n).toEqual(TEA);
    await patch('/pos/menu/items/' + tea, { name: 'Çay' });
    expect((await panelItem(tea)).nameI18n).toEqual(TEA);
    await patch('/pos/menu/items/' + tea, { nameI18n: { en: 'Tea', fr: '', de: 'Schwarztee' } });
    expect((await panelItem(tea)).nameI18n).toEqual({ en: 'Tea', de: 'Schwarztee', ar: 'شاي' });
    await patch('/pos/menu/items/' + tea, { nameI18n: TEA, descriptionI18n: { en: 'Black' } });
    await patch('/pos/menu/items/' + tea, { nameI18n: { xx: 'y' } }, 400);

    await patch('/pos/menu/categories/' + category, { nameI18n: { en: 'Drinks' } });
    expect((await menu()).categories.find((c: any) => c.id === category).nameI18n).toEqual({ en: 'Drinks', de: 'Getränke' });

    // Kopya bütün dilleri taşır; başka hesap yazamaz.
    const copy = (await a.api.post(`/pos/menu/items/${tea}/copy`).send({}).expect(201)).body;
    expect((await panelItem(copy.id)).nameI18n).toEqual(TEA);
    await patch('/pos/menu/items/' + copy.id, { archived: true });
    await b.api.patch('/pos/menu/items/' + tea).send({ nameI18n: { de: 'Fremd' } }).expect(404);
    expect((await panelItem(tea)).nameI18n).toEqual(TEA);
    // Şube yetkilisi işletme kataloğuna yazamaz.
    const staff = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Dil Personeli');
    await a.kit.api(staff).patch('/pos/menu/items/' + tea).send({ nameI18n: { de: 'Yetkisiz' } }).expect(403);
  });

  it('seçim grubu, seçenek, menü bölümü ve geri bildirim formu da eski ekranla de, fr, ar metnini korur', async () => {
    const group = (await a.api.post('/pos/option-groups').send({
      businessId: a.businessId, name: 'Şeker', prompt: 'Kaç şeker?', nameI18n: { en: 'Sugar', de: 'Zucker' }, promptI18n: { de: 'Wie viel?' },
      options: [{ name: 'Şekerli', nameI18n: { en: 'Sweet', ar: 'محلى' } }, { name: 'Şekersiz' }],
    }).expect(201)).body.id;
    const readGroup = async () => (await a.api.get('/pos/option-groups').query({ businessId: a.businessId }).expect(200)).body.groups.find((g: any) => g.id === group);
    const before = await readGroup();
    await patch('/pos/option-groups/' + group, {
      nameI18n: { en: 'Sweetener' }, promptI18n: { en: 'How much?' },
      options: before.options.map((o: any) => ({ id: o.id, name: o.name, ...(o.name === 'Şekerli' ? { nameI18n: { en: 'Sweetened' } } : {}) })),
    });
    const after = await readGroup();
    expect(after).toMatchObject({ nameI18n: { en: 'Sweetener', de: 'Zucker' }, promptI18n: { en: 'How much?', de: 'Wie viel?' } });
    expect(after.options.find((o: any) => o.name === 'Şekerli').nameI18n).toEqual({ en: 'Sweetened', ar: 'محلى' });

    const slot = (await a.api.post('/pos/set-slots').send({ businessId: a.businessId, name: 'İçecek', nameI18n: { fr: 'Boisson' }, promptI18n: { ar: 'اختر' }, items: [{ menuItemId: tea, isDefault: true }] }).expect(201)).body.id;
    await patch('/pos/set-slots/' + slot, { nameI18n: { en: 'Drink' }, promptI18n: { en: 'Pick one' } });
    const slots = (await a.api.get('/pos/set-slots').query({ businessId: a.businessId }).expect(200)).body.slots;
    expect(slots.find((s: any) => s.id === slot)).toMatchObject({ nameI18n: { en: 'Drink', fr: 'Boisson' }, promptI18n: { en: 'Pick one', ar: 'اختر' } });

    const forms = a.panel + '/feedback-forms';
    const form = (await a.api.post(forms).send({ name: 'Form', welcome: 'Merhaba', i18n: { name: { de: 'Formular' }, welcome: { fr: 'Bonjour' } },
      questions: [{ kind: 'CHOICE', label: 'Nasıl?', i18n: { de: 'Wie?' }, options: [{ label: 'İyi', i18n: { ar: 'جيد' } }, { label: 'Kötü' }] }] }).expect(201)).body;
    const [q] = form.questions;
    const saved = (await a.api.post(forms + '/' + form.id).send({ name: 'Form', welcome: 'Merhaba', i18n: { name: { en: 'Form' } },
      questions: [{ id: q.id, kind: 'CHOICE', label: 'Nasıl?', i18n: { en: 'How?' }, options: q.options.map((o: any) => ({ id: o.id, label: o.label, i18n: { en: 'x' } })) }] })).body;
    expect(saved.i18n).toEqual({ name: { en: 'Form', de: 'Formular' }, welcome: { fr: 'Bonjour' } });
    expect(saved.questions[0].i18n).toEqual({ en: 'How?', de: 'Wie?' });
    expect(saved.questions[0].options[0].i18n).toEqual({ en: 'x', ar: 'جيد' });
    // Alanın kendisi null ise bütün diller silinir.
    const cleared = (await a.api.post(forms + '/' + form.id).send({ name: 'Form', i18n: null, questions: [{ id: q.id, kind: 'CHOICE', label: 'Nasıl?', i18n: null, options: q.options.map((o: any) => ({ id: o.id, label: o.label, i18n: null })) }] })).body;
    expect([cleared.i18n, cleared.questions[0].i18n, cleared.questions[0].options[0].i18n ?? {}]).toEqual([{ name: {}, welcome: {} }, {}, {}]);
  });

  it('eski ekran kaydederken yazılan Almanca metin eski haliyle ezilmez', async () => {
    const add = async (path: string, dto: object) => (await a.api.post(path).send({ businessId: a.businessId, ...dto }).expect(201)).body.id as string;
    const old = { nameI18n: { de: 'Alt' } };
    const cat = await add('/pos/menu/categories', { name: 'Yarış', ...old });
    const rows: [string, string, string, string][] = [
      ['pos_menu_categories', 'name_i18n', '/pos/menu/categories/' + cat, 'nameI18n'],
      ['pos_menu_items', 'name_i18n', '/pos/menu/items/' + await add('/pos/menu/items', { name: 'Yarış', price: 1, taxRateBp: 1000, menuCategoryId: cat, ...old }), 'nameI18n'],
      ['pos_menu_items', 'description_i18n', '/pos/menu/items/' + await add('/pos/menu/items', { name: 'Yarış 2', price: 1, taxRateBp: 1000, menuCategoryId: cat, descriptionI18n: { de: 'Alt' } }), 'descriptionI18n'],
      ['pos_option_groups', 'prompt_i18n', '/pos/option-groups/' + await add('/pos/option-groups', { name: 'Yarış', prompt: 'Kaç?', promptI18n: { de: 'Alt' }, options: [{ name: 'Az' }] }), 'promptI18n'],
      ['pos_set_menu_slots', 'name_i18n', '/pos/set-slots/' + await add('/pos/set-slots', { name: 'Yarış', ...old, items: [{ menuItemId: tea, isDefault: true }] }), 'nameI18n'],
    ];
    const holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    try {
      const { race } = raceKit(() => db, () => holder);
      const seen: unknown[] = [];
      for (const [table, column, path, field] of rows) {
        const id = path.split('/').pop();
        const [r] = await race({ sql: `UPDATE ${table} SET ${column} = '{"de":"Neu"}' WHERE id = $1`, params: [id] }, () => a.api.patch(path).send({ [field]: { en: 'New' } }));
        seen.push([r.status, (await db.query(`SELECT ${column} AS v FROM ${table} WHERE id = $1`, [id])).rows[0].v]);
      }
      expect(seen).toEqual(rows.map(() => [200, { en: 'New', de: 'Neu' }]));
    } finally { await holder.end(); }
    await patch('/pos/menu/categories/' + cat, { nameI18n: null });
    expect((await menu()).categories.find((c: any) => c.id === cat).nameI18n).toEqual({});
  });

  it('İspanyolca: ad, bilmeyen ekran, basılı menü, dosya, kasa dili ve hata', async () => {
    const id = (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, price: 700, taxRateBp: 1000, menuCategoryId: category, name: 'Su', nameI18n: { es: 'Agua' }, descriptionI18n: { es: 'Fría' } }).expect(201)).body.id;
    expect((await menu()).contentLanguages).toContain('es');
    await patch('/pos/menu/items/' + id, { nameI18n: { en: 'Water', de: '' } });
    expect(await panelItem(id)).toMatchObject({ nameI18n: { en: 'Water', es: 'Agua' }, descriptionI18n: { es: 'Fría' } });
    expect((await guest()).items.find((i: any) => i.id === id)).toMatchObject({ names: { en: 'Water', es: 'Agua' }, descriptions: { es: 'Fría' } });
    expect((await a.api.get(`${a.panel}/qr-menu/pdf`).query({ lang: 'es' }).expect(200)).headers['content-type']).toMatch(/pdf/);
    const csv = (await a.api.get('/pos/menu/export').query({ businessId: a.businessId, format: 'csv' }).expect(200)).text;
    expect(csv.split(/\r?\n/)[0]).toMatch(/Ürün \(es\).*Açıklama \(es\)/);
    const put = (languages: string[]) => a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { languages } }).expect(200);
    const before = (await a.api.get('/pos/settings').query({ businessId: a.businessId }).expect(200)).body;
    expect(before.languages).toContain('es');
    await put(['es', 'tr']);
    expect((await a.t.get('/pos/terminal/settings').expect(200)).body).toMatchObject({ languages: ['es', 'tr'], settings: { languages: ['tr'] } });
    await put(before.defaults.languages);
    await patch('/pos/menu/items/' + id, { archived: true });
  });

  it('dosya: kullanılan diller sütun olur, başka işletmeye aktarınca adlar korunur', async () => {
    const csv = (await a.api.get('/pos/menu/export').query({ businessId: a.businessId, format: 'csv' }).expect(200)).text;
    const lines = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.split(';'));
    const head = lines[0];
    expect(head).toEqual(expect.arrayContaining(['Ürün (en)', 'Ürün (de)', 'Ürün (fr)', 'Ürün (ar)', 'Açıklama (en)', 'Açıklama (de)']));
    expect(head).not.toContain('Ürün (pl)');
    expect(head).not.toContain('Açıklama (fr)');
    const row = lines.find((l) => l[3] === 'Çay')!;
    const pick = (name: string) => Object.fromEntries(['en', 'de', 'fr', 'ar'].filter((l) => head.includes(`${name} (${l})`)).map((l) => [l, row[head.indexOf(`${name} (${l})`)]]));
    const rows = [{ row: 2, category: row[1], name: 'Çay', price: row[8], taxPercent: row[9], nameI18n: pick('Ürün'), descriptionI18n: pick('Açıklama') },
      { row: 3, category: row[1], name: 'Uzun', price: 1, nameI18n: { de: 'x'.repeat(121) } },
      { row: 4, category: row[1], name: 'Eski ekran satırı', price: 1 },
      { row: 5, category: row[1], name: 'Kodlu', price: 1, barcode: 'x' }];
    const send = (k: DeliveryKit, lang = 'tr', dryRun = false) => k.api.post('/pos/menu/items-import').set('Accept-Language', lang).send({ businessId: b.businessId, dryRun, rows });
    const checked = (await send(b, 'de', true).expect(200)).body.rows;
    expect(checked[1].message).toBe('Der Produktname in einer anderen Sprache darf höchstens 120 Zeichen lang sein (de).');
    // Çevirisi olmayan eski satır iletisi yarı Almanca yarı Türkçe olmaz.
    expect(checked[3].message).toBe('Barkod geçersiz: "x". 3–40 karakter; rakam, harf, nokta ya da tire.');
    const done = (await send(b).expect(200)).body;
    expect(done).toMatchObject({ created: 2, summary: { errors: 2 } });
    const items = (await menu(b)).items;
    expect(items.find((i: any) => i.name === 'Çay')).toMatchObject({ nameI18n: TEA, descriptionI18n: { en: 'Black', de: 'Schwarz' } });
    expect(items.find((i: any) => i.name === 'Eski ekran satırı').nameI18n).toEqual({});
    await send(a).expect(404);
    // Çevirisi olmayan sütun açılmaz: eski dosya aynı kalır.
    const c = await deliveryKit(app, 'Dil C');
    const old = (await c.api.get('/pos/menu/export').query({ businessId: c.businessId, format: 'csv' }).expect(200)).text;
    expect(old.split(/\r?\n/)[0]).not.toMatch(/\((?:en|de|fr|ar)\)/);
  });

  it('kasa dili: de, fr, ar kaydolur; eski ekran bilmediği dili görmez, hata seçilen dilde döner', async () => {
    const settings = (await a.api.get('/pos/settings').query({ businessId: a.businessId }).expect(200)).body;
    expect(settings.languages).toEqual(expect.arrayContaining(['tr', 'en', 'de', 'fr', 'ar']));
    expect(settings.defaults.languages).toEqual(['tr', 'en', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr']);
    const read = async () => (await a.t.get('/pos/terminal/settings').expect(200)).body;
    const first = await read();
    expect(first.languages).toEqual(first.settings.languages);
    const put = (languages: string[], status = 200) => a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { languages } }).expect(status);
    expect((await put(['de', 'ar', 'en', 'tr'])).body.settings.languages).toEqual(['de', 'ar', 'en', 'tr']);
    const after = await read();
    expect(after.languages).toEqual(['de', 'ar', 'en', 'tr']);
    expect(after.settings.languages).toEqual(['tr', 'en']);
    expect(after.version).not.toBe(first.version);
    const terminal = (await a.t.get('/pos/terminal').expect(200)).body;
    expect(terminal.settings).toMatchObject({ languages: ['de', 'ar', 'en', 'tr'], settings: { languages: ['tr', 'en'] } });
    await put(['fr', 'xx'], 400);
    // Başka hesabın terminali etkilenmez.
    expect((await b.t.get('/pos/terminal/settings').expect(200)).body.languages[0]).toBe('tr');

    const missing = '/pos/tickets/' + randomUUID();
    const message = async (lang: string) => (await a.t.get(missing).set('Accept-Language', lang).expect(404)).body.message;
    const tr = await message('tr');
    const seen = [tr];
    for (const lang of ['de', 'fr', 'ar']) seen.push(await message(lang));
    expect(new Set(seen).size).toBe(4);
    // Kısmi dilde çevirisi olmayan ileti Türkçeye değil İngilizceye düşer.
    expect(await message('nl')).toBe(await message('en'));
    expect(await message('nl')).not.toBe(tr);
    await put(['tr']);
  });
});
