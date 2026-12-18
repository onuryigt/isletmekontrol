/**
 * POS-6 mutfak uçtan uca: istasyon hazır seti, öneri ve yönlendirme; kalem
 * her istasyona bir kez (iki istasyona bağlı ürün iki fişe), menü bileşenleri
 * kendi istasyonlarına, tek satır menü; gönderim idempotent (aynı clientOpId);
 * iptal/zayi (kısmi) → mutfak kalemi iptal + iptal fişi; adet değişikliği;
 * masa taşıma ve birleştirme fişi; hızlı satışta ödemeyle gönderim (ayara
 * bağlı); yeniden gönder, hesap fişi, zil numarası; tartı barkodu;
 * garsonun mutfak özeti. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { PosPrintQueueService } from '../src/pos/printing/print-queue.service';
import { kitchenApp, kitchenItems, kitchenSetup, printJobs, slipWords } from './pos6-kit';

jest.setTimeout(120_000);

/** EAN-13 denetim hanesini ekler. */
const ean = (d12: string) => {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d12[i]) * (i % 2 === 0 ? 1 : 3);
  return d12 + String((10 - (sum % 10)) % 10);
};

describe('POS-6 mutfak: yönlendirme, gönderim, iptal ve fişler', () => {
  let app: INestApplication;
  let dispatch: jest.SpiedFunction<PosPrintQueueService['dispatch']>;
  let db: Client;
  let S: Awaited<ReturnType<typeof kitchenSetup>>;
  const id: Record<string, string> = {};
  const st: Record<string, string> = {};
  const pr: Record<string, string> = {};

  beforeAll(async () => {
    const k = await kitchenApp();
    app = k.app;
    dispatch = jest.spyOn(app.get(PosPrintQueueService), 'dispatch');
    db = k.db;
    S = await kitchenSetup(app);
    const { admin, A } = S;
    id.yemek = await S.category('Yemekler');
    id.izgara = await S.category('Izgaralar', id.yemek);
    id.icecek = await S.category('İçecekler');
    id.kebap = await S.item({ menuCategoryId: id.izgara, name: 'Kebap', price: 30_000 });
    id.ayran = await S.item({ menuCategoryId: id.icecek, name: 'Ayran', price: 4_000 });
    id.karisik = await S.item({ menuCategoryId: id.yemek, name: 'Karışık tabak', price: 20_000 });
    id.menu = await S.item({ menuCategoryId: id.yemek, name: 'Kebap menü', price: 32_000, kind: 'SET' });
    id.tekmenu = await S.item({ menuCategoryId: id.yemek, name: 'Tek satır menü', price: 32_000, kind: 'SET', printAsSingleLine: true });
    id.peynir = await S.item({ menuCategoryId: id.yemek, name: 'Beyaz peynir', price: 50_000, saleUnit: 'KG', code: '00123' });
    const sAna = (await admin().post('/pos/set-slots').send({ businessId: A.businessId, name: 'Ana', items: [{ menuItemId: id.kebap, isDefault: true }] }).expect(201)).body.id;
    const sIc = (await admin().post('/pos/set-slots').send({ businessId: A.businessId, name: 'İçecek', items: [{ menuItemId: id.ayran, isDefault: true }] }).expect(201)).body.id;
    for (const m of [id.menu, id.tekmenu]) await admin().put(`/pos/menu/items/${m}/set-slots`).send({ slots: [{ slotId: sAna }, { slotId: sIc }] }).expect(200);
    id.sAna = sAna;
    id.sIc = sIc;
    // İstasyonlar: restoran seti (Sıcak varsayılan, Soğuk, Bar, Tatlı).
    const seeded = (await admin().post('/pos/stations/seed-defaults').send({ businessId: A.businessId, preset: 'RESTAURANT' }).expect(200)).body;
    for (const s of seeded.stations) st[s.name] = s.id;
    pr.sicak = await S.printer('Sıcak yazıcı', { stationId: st['Sıcak'] });
    pr.soguk = await S.printer('Soğuk yazıcı', { stationId: st['Soğuk'] });
    pr.bar = await S.printer('Bar yazıcı', { stationId: st.Bar });
    pr.kasa = await S.printer('Kasa yazıcı', { isDefault: true });
    pr.kds = await S.kds('Sıcak ekran', st['Sıcak']);
    await admin()
      .put('/pos/routes')
      .send({ businessId: A.businessId, categories: [{ menuCategoryId: id.yemek, stationIds: [st['Sıcak']] }, { menuCategoryId: id.icecek, stationIds: [st.Bar] }], items: [{ menuItemId: id.karisik, stationIds: [st['Sıcak'], st['Soğuk']] }] })
      .expect(200);
  });
  afterAll(async () => {
    // Son marşın arka plandaki yazdırma işlemleri Prisma kapanmadan tamamlanmalı.
    try {
      const jobs = dispatch?.mock.results.filter(r => r.type === 'return').map(r => r.value) ?? [];
      await Promise.all(jobs);
    } finally {
      dispatch?.mockRestore();
      await db?.end();
      await app?.close();
    }
  });

  it('istasyon hazır seti tekrar çağrılınca çoğalmaz; kategori önerisi; yönlendirme okunur', async () => {
    const { admin, A } = S;
    const again = (await admin().post('/pos/stations/seed-defaults').send({ businessId: A.businessId, preset: 'RESTAURANT' }).expect(200)).body;
    expect(again.created).toEqual([]);
    expect(again.stations.map((s: any) => [s.name, s.isDefault])).toEqual([
      ['Sıcak', true],
      ['Soğuk', false],
      ['Bar', false],
      ['Tatlı', false],
    ]);
    // Aynı adla istasyon açılmaz; varsayılan tektir.
    expect((await admin().post('/pos/stations').send({ businessId: A.businessId, name: 'bar' }).expect(409)).body.code).toBe('POS_STATION_NAME_TAKEN');
    const expo = (await admin().post('/pos/stations').send({ businessId: A.businessId, name: 'Expo', kind: 'EXPO', targetMinutes: 5, warnMinutes: 3 }).expect(201)).body;
    expect(expo.isDefault).toBe(false);
    expect((await admin().patch(`/pos/stations/${expo.id}`).send({ warnMinutes: 9 }).expect(400)).body.code).toBe('POS_STATION_MINUTES');
    await admin().post(`/pos/stations/${expo.id}/archive`).expect(200);
    const list = (await admin().get('/pos/stations').query({ businessId: A.businessId }).expect(200)).body.stations;
    expect(list.find((s: any) => s.name === 'Sıcak')).toMatchObject({ routes: 2, printers: 2 });
    expect(list.some((s: any) => s.name === 'Expo')).toBe(false);
    const sug = (await admin().get('/pos/stations/suggestions').query({ businessId: A.businessId }).expect(200)).body.categories;
    expect(sug.find((c: any) => c.name === 'İçecekler')).toMatchObject({ suggested: 'Bar', stationId: st.Bar, current: [st.Bar] });
    expect(sug.find((c: any) => c.name === 'Izgaralar')).toMatchObject({ suggested: 'Sıcak', current: [] });
    const routes = (await admin().get('/pos/routes').query({ businessId: A.businessId }).expect(200)).body;
    expect(routes.items).toEqual([{ menuItemId: id.karisik, stationIds: [st['Sıcak'], st['Soğuk']], printerIds: [] }]);
    // Başka işletmenin istasyonu ya da bilinmeyen yazıcı reddedilir.
    expect((await admin().put('/pos/routes').send({ businessId: A.businessId, items: [{ menuItemId: id.kebap, printerIds: [randomUUID()] }] }).expect(400)).body.code).toBe('POS_PRINTER_NOT_FOUND');
  });

  it('her kalem her istasyona bir kez: kategori kalıtımı, iki istasyonlu ürün iki fişe; yeniden kaydetmek çoğaltmaz', async () => {
    const t = await S.ticket(S.W(), [id.kebap, id.ayran, id.karisik]);
    const items = await kitchenItems(db, t.id);
    expect(items.map((i) => [i.name, i.station]).sort()).toEqual([
      ['Ayran', 'Bar'],
      ['Karışık tabak', 'Soğuk'],
      ['Karışık tabak', 'Sıcak'],
      ['Kebap', 'Sıcak'],
    ]);
    expect(items.every((i) => i.status === 'SENT')).toBe(true);
    // Aynı gönderimin istasyon parçaları: 3 sipariş, aynı gönderim.
    const orders = (await db.query(`SELECT batch_id, station_id FROM pos_kitchen_orders WHERE ticket_id = $1`, [t.id])).rows;
    expect(orders).toHaveLength(3);
    expect(new Set(orders.map((o) => o.batch_id)).size).toBe(1);
    // Fişler: istasyon yazıcısı başına bir iş; KDS ekranına ve adisyon yazıcısına iş yok.
    const jobs = await printJobs(db, t.id);
    expect(jobs.map((j) => [j.printer, j.kind]).sort()).toEqual([
      ['Bar yazıcı', 'KITCHEN'],
      ['Soğuk yazıcı', 'KITCHEN'],
      ['Sıcak yazıcı', 'KITCHEN'],
    ]);
    const hot = jobs.find((j) => j.printer === 'Sıcak yazıcı')!;
    expect(slipWords(hot.content)).toContain('KEBAP');
    expect(slipWords(hot.content)).toContain('KARIŞIKTABAK');
    expect(slipWords(hot.content)).not.toContain('AYRAN');
    expect(hot.dedupe_key).toMatch(new RegExp(`:${pr.sicak}:KITCHEN$`));
    // Yeniden aç-kapat: yeni kalem yok, iş yok.
    await S.relock(S.W(), t.id);
    await S.W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    expect(await kitchenItems(db, t.id)).toHaveLength(4);
    expect(await printJobs(db, t.id)).toHaveLength(3);
  });

  it('tek satır müşteri fişinde de her bileşen kendi istasyonuna ayrı kartla gider', async () => {
    const comps = [
      { slotId: id.sAna, menuItemId: id.kebap },
      { slotId: id.sIc, menuItemId: id.ayran },
    ];
    const t = await S.ticket(S.W(), [
      { menuItemId: id.menu, components: comps },
      { menuItemId: id.tekmenu, components: comps },
    ]);
    const lines = t.lines;
    const items = await kitchenItems(db, t.id);
    const split = items.filter((i) => i.parent_line_id === lines[0].id);
    expect(split.map((i) => [i.name, i.station]).sort()).toEqual([
      ['Ayran', 'Bar'],
      ['Kebap', 'Sıcak'],
    ]);
    const single = items.filter(i => i.parent_line_id === lines[1].id);
    expect(single.map(i => [i.name, i.station]).sort()).toEqual([['Ayran', 'Bar'], ['Kebap', 'Sıcak']]);
    expect(new Set(items.map(i => i.order_id)).size).toBe(4);
    expect(items).toHaveLength(4);
  });

  it('gönderilmiş menünün notu değişince her bileşenin kartı ve iki istasyon fişi güncellenir', async () => {
    let t = await S.ticket(S.M(), [{ menuItemId: id.menu, note: 'İlk not', components: [
      { slotId: id.sAna, menuItemId: id.kebap }, { slotId: id.sIc, menuItemId: id.ayran },
    ] }]);
    t = await S.relock(S.M(), t.id);
    const lineId = t.lines[0].id;
    const cards = async () => (await db.query('SELECT note, change_note FROM pos_kitchen_items WHERE ticket_id=$1 AND parent_line_id=$2', [t.id, lineId])).rows;
    const changes = async () => (await printJobs(db, t.id)).filter(j => j.dedupe_key.endsWith(':CHANGE'));
    t = (await S.cmd(S.M(), t, { type: 'SET_NOTE', lineId, note: 'Tuzsuz' })).ticket;
    expect(await cards()).toEqual(Array(2).fill({ note: 'Tuzsuz', change_note: 'Not: Tuzsuz' }));
    const jobs = await changes();
    expect(jobs.map(j => j.printer).sort()).toEqual(['Bar yazıcı', 'Sıcak yazıcı']);
    for (const j of jobs) expect(slipWords(j.content)).toContain('TUZSUZ');
    t = (await S.cmd(S.M(), t, { type: 'SET_NOTE', lineId, note: '' })).ticket;
    expect(await cards()).toEqual(Array(2).fill({ note: null, change_note: 'Not: —' }));
    const cleared = (await changes()).filter(j => !jobs.some(prev => prev.id === j.id));
    expect(cleared).toHaveLength(2);
    for (const j of cleared) expect(slipWords(j.content)).toContain('NOTKALDIRILDI');
  });

  it('UPDATE_LINE sonrası menü bileşenleri yeni notları aynı istasyon kartları ve yazıcılarla izler', async () => {
    let t = await S.ticket(S.M(), [{ menuItemId: id.menu, components: [
      { slotId: id.sAna, menuItemId: id.kebap }, { slotId: id.sIc, menuItemId: id.ayran },
    ] }]);
    t = await S.relock(S.M(), t.id);
    const lineId = t.lines[0].id;
    const before = await kitchenItems(db, t.id);
    expect(before).toHaveLength(2);
    t = (await S.cmd(S.M(), t, { type: 'UPDATE_LINE', lineId, quantity: 1, note: 'Az tuzlu' })).ticket;
    const initial = await kitchenItems(db, t.id);
    expect(initial.map(i => [i.id, i.line_id])).toEqual(before.map(i => [i.id, i.line_id]));
    expect(initial.every(i => i.change_note === 'Not: Az tuzlu')).toBe(true);
    // Simulate a previously rewritten component with a missing sent timestamp.
    await db.query('UPDATE pos_ticket_lines SET sent_at=NULL WHERE id=$1', [before[0].line_id]);
    t = (await S.cmd(S.M(), t, { type: 'SET_NOTE', lineId, note: 'Tuzsuz' })).ticket;
    const changed = await kitchenItems(db, t.id);
    expect(changed).toHaveLength(2);
    expect(changed.every(i => i.change_note === 'Not: Tuzsuz')).toBe(true);
    const jobs = (await printJobs(db, t.id)).filter(j => j.dedupe_key.endsWith(':CHANGE') && slipWords(j.content).includes('TUZSUZ'));
    expect(jobs.map(j => j.printer).sort()).toEqual(['Bar yazıcı', 'Sıcak yazıcı']);
  });

  it('SEND: aynı clientOpId ikinci kez uygulanmaz, kalemler bir kez gider; sonra kayda geçirmek çoğaltmaz', async () => {
    let t = await S.ticket(S.W(), [id.kebap, id.ayran], { table: 'M1', save: false });
    const body = { clientOpId: randomUUID(), version: t.version, type: 'SEND' };
    const first = await S.W().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200);
    expect(first.body.ticket.lines.every((l: any) => l.sent)).toBe(true);
    const again = await S.W().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200);
    expect(again.body.duplicate).toBe(true);
    expect(await kitchenItems(db, t.id)).toHaveLength(2);
    t = first.body.ticket;
    expect((await S.cmd(S.W(), t, { type: 'SEND' }, 400)).code).toBe('POS_NOTHING_TO_SEND');
    await S.W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    expect(await kitchenItems(db, t.id)).toHaveLength(2);
    const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'SEND'`, [t.id])).rows[0].payload;
    expect(ev).toMatchObject({ sent: 2, held: 0 });
  });

  it('gönderilmiş kalem iptal: mutfak kalemi iptal + iptal fişi; kısmi zayi: kalan adet düşer, zayi fişi', async () => {
    let t = await S.ticket(S.M(), [[id.kebap, 3], id.ayran]);
    t = await S.relock(S.M(), t.id);
    const kebap = t.lines.find((l: any) => l.menuItemId === id.kebap);
    const ayran = t.lines.find((l: any) => l.menuItemId === id.ayran);
    t = (await S.cmd(S.M(), t, { type: 'VOID_LINE', lineId: ayran.id, reason: 'Yanlış giriş' })).ticket;
    t = (await S.cmd(S.M(), t, { type: 'WASTE_LINE', lineId: kebap.id, quantity: 1, reason: 'Kırılma ya da dökülme' })).ticket;
    const items = await kitchenItems(db, t.id);
    expect(items.map((i) => [i.name, i.quantity, i.status, i.change_note]).sort()).toEqual([
      ['Ayran', 1, 'VOIDED', 'İptal'],
      ['Kebap', 1, 'VOIDED', 'Zayi'],
      ['Kebap', 2, 'SENT', null],
    ]);
    const jobs = (await printJobs(db, t.id)).filter((j) => j.kind === 'VOID');
    expect(jobs.map((j) => j.printer).sort()).toEqual(['Bar yazıcı', 'Sıcak yazıcı']);
    expect(slipWords(jobs.find((j) => j.printer === 'Bar yazıcı')!.content)).toContain('İPTAL');
    expect(slipWords(jobs.find((j) => j.printer === 'Sıcak yazıcı')!.content)).toContain('ZAYİ');
    // Adet artınca mutfağa "değişti" ve fark fişi.
    t = (await S.cmd(S.M(), t, { type: 'SET_QUANTITY', lineId: kebap.id, quantity: 4 })).ticket;
    const changed = (await kitchenItems(db, t.id)).find((i) => i.status === 'SENT')!;
    expect(changed).toMatchObject({ quantity: 4, change_note: 'Adet 2 → 4' });
    const change = (await printJobs(db, t.id)).filter((j) => j.dedupe_key.endsWith(':CHANGE'));
    expect(change.map((j) => j.printer)).toEqual(['Sıcak yazıcı']);
    expect(slipWords(change[0].content)).toContain('DEĞİŞİKLİK');
  });

  it('masa taşıma ve birleştirme: açık kalemlerin istasyonlarına fiş; mutfak kaydı yeni masayı gösterir', async () => {
    let t = await S.ticket(S.M(), [id.kebap], { table: 'M2' });
    t = await S.relock(S.M(), t.id);
    const moved = await S.cmd(S.M(), t, { type: 'MOVE_TABLE', tableId: S.tables.M3 });
    expect(moved.eventId).toEqual(expect.any(String));
    expect(moved.undo).toMatchObject({ type: 'UNDO_MOVE', eventId: moved.eventId, ticketId: t.id });
    expect(moved.result).toMatchObject({ from: { tableId: S.tables.M2 }, to: { tableId: S.tables.M3 } });
    t = moved.ticket;
    const move = (await printJobs(db, t.id)).filter((j) => j.kind === 'MOVE');
    expect(move.map((j) => j.printer)).toEqual(['Sıcak yazıcı']);
    expect(slipWords(move[0].content)).toContain('M2');
    expect(slipWords(move[0].content)).toContain('M3');
    expect((await db.query(`SELECT table_name FROM pos_kitchen_orders WHERE ticket_id = $1`, [t.id])).rows).toEqual([{ table_name: 'M3' }]);
    // Birleştirme: kaynak adisyonun mutfak kalemleri hedefe geçer, MASA BİRLEŞTİ fişi.
    let target = await S.ticket(S.M(), [id.ayran], { table: 'M4' });
    target = await S.relock(S.M(), target.id);
    const src = await S.relock(S.M(), t.id);
    await S.cmd(S.M(), src, { type: 'MERGE', targetTicketId: target.id });
    const merged = await kitchenItems(db, target.id);
    expect(merged.map((i) => i.name).sort()).toEqual(['Ayran', 'Kebap']);
    const mergeJobs = (await db.query(`SELECT content FROM pos_print_jobs WHERE ticket_id = $1 AND kind = 'MOVE' AND dedupe_key LIKE '%:MERGE'`, [target.id])).rows;
    expect(mergeJobs).toHaveLength(1);
    expect(slipWords(mergeJobs[0].content)).toContain('BİRLEŞ');
  });

  it('hızlı satış: ödemeyle kapanan adisyonun kalemleri mutfağa gider; "hızlı satışta mutfağa gönder" kapalıyken gitmez', async () => {
    const cash = (await S.admin().get('/pos/payment-methods').query({ businessId: S.A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    const paid = async () => {
      const t = await S.ticket(S.M(), [id.kebap], { save: false });
      const r = await S.cmd(S.M(), t, { type: 'PAY', paymentMethodId: cash.id });
      expect(r.ticket.status).toBe('PAID');
      return t.id as string;
    };
    const a = await paid();
    expect((await kitchenItems(db, a)).map((i) => [i.name, i.status])).toEqual([['Kebap', 'SENT']]);
    expect((await printJobs(db, a)).map((j) => j.kind)).toEqual(['KITCHEN']);
    await S.printSettings({ quickSaleKitchen: false });
    try {
      const b = await paid();
      expect(await kitchenItems(db, b)).toEqual([]);
      expect(await printJobs(db, b)).toEqual([]);
    } finally {
      await S.printSettings({ quickSaleKitchen: true });
    }
  });

  it('mutfak yeniden açılınca önceki oturumun kalemleri yeni taslakla gönderilmez', async () => {
    await S.printSettings({ quickSaleKitchen: false });
    const t = await S.ticket(S.W(), [id.kebap]);
    await S.printSettings({ quickSaleKitchen: true });
    const open = await S.relock(S.W(), t.id);
    await S.cmd(S.W(), open, { type: 'ADD_ITEM', menuItemId: id.ayran });
    await S.W().post('/pos/tickets/' + t.id + '/unlock').expect(200);
    expect((await kitchenItems(db, t.id)).map(i => i.name)).toEqual(['Ayran']);
  });

  it('yeniden gönder (TEKRAR), hesap fişi (masa "hesap istendi"), zil numarası (elle kipte)', async () => {
    let t = await S.ticket(S.W(), [id.kebap], { table: 'M6' });
    t = await S.relock(S.W(), t.id);
    t = (await S.cmd(S.W(), t, { type: 'RESEND' })).ticket;
    const resend = (await printJobs(db, t.id)).filter((j) => j.dedupe_key.endsWith(':RESEND'));
    expect(resend.map((j) => j.printer)).toEqual(['Sıcak yazıcı']);
    expect(slipWords(resend[0].content)).toContain('TEKRAR');
    const bill = await S.cmd(S.W(), t, { type: 'PRINT_BILL' });
    t = bill.ticket;
    expect(t.billRequestedAt).not.toBeNull();
    const billJobs = (await printJobs(db, t.id)).filter((j) => j.kind === 'BILL');
    expect(billJobs.map((j) => j.printer)).toEqual(['Kasa yazıcı']);
    expect((await db.query(`SELECT bill_printed_at FROM pos_tickets WHERE id = $1`, [t.id])).rows[0].bill_printed_at).not.toBeNull();
    // Zil numarası: kip TICKET iken elle girilmez; MANUAL'de girilir, açık adisyonda tekildir.
    expect((await S.cmd(S.W(), t, { type: 'SET_CALL_NUMBER', callNumber: 'A12' }, 400)).code).toBe('POS_CALL_NUMBER_OFF');
    await S.printSettings({ callNumberMode: 'MANUAL' });
    try {
      t = (await S.cmd(S.W(), t, { type: 'SET_CALL_NUMBER', callNumber: 'A12' })).ticket;
      expect((await db.query(`SELECT call_number FROM pos_kitchen_orders WHERE ticket_id = $1`, [t.id])).rows).toEqual([{ call_number: 'A12' }]);
      const other = await S.ticket(S.W(), [id.ayran], { save: false });
      expect((await S.cmd(S.W(), other, { type: 'SET_CALL_NUMBER', callNumber: 'A12' }, 409)).code).toBe('POS_CALL_NUMBER_TAKEN');
      expect((await S.cmd(S.W(), other, { type: 'SET_CALL_NUMBER', callNumber: 'A 1' }, 400)).code).toBe('POS_CALL_NUMBER_INVALID');
    } finally {
      await S.printSettings({ callNumberMode: 'TICKET' });
    }
    // Garsonun mutfak özeti: kalem durumu, yazdırma rozeti.
    const view = (await S.W().get(`/pos/kitchen/tickets/${t.id}`).expect(200)).body;
    expect(view).toMatchObject({ callNumber: 'A12', lines: [expect.objectContaining({ name: 'Kebap', sent: true, status: 'SENT', items: [expect.objectContaining({ stationName: 'Sıcak', status: 'SENT' })] })] });
    expect(view.print).toEqual(expect.objectContaining({ pending: expect.any(Number), printed: expect.any(Number), failed: expect.any(Number) }));
  });

  it('tartı barkodu: 27 önekli gram, 28 önekli fiyat; denetim hanesi tutmazsa bulunamadı', async () => {
    let t = (await S.W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await S.cmd(S.W(), t, { type: 'ADD_ITEM', barcode: ean('270012301250') })).ticket;
    expect(t.lines.map((l: any) => [l.name, l.quantity, l.total])).toEqual([['Beyaz peynir', 1.25, 62_500]]);
    t = (await S.cmd(S.W(), t, { type: 'ADD_ITEM', barcode: ean('280012325000') })).ticket;
    expect(t.lines.map((l: any) => l.quantity)).toEqual([1.25, 0.5]);
    const good = ean('270012301250');
    const broken = good.slice(0, 12) + String((Number(good[12]) + 1) % 10);
    expect((await S.cmd(S.W(), t, { type: 'ADD_ITEM', barcode: broken }, 400)).code).toBe('POS_ITEM_NOT_FOUND');
  });

  it('tartı barkodundaki gramı korur ve tutarı kanalın kilogram fiyatıyla hesaplar', async () => {
    const item = await S.item({ name: 'Örnek tartım', saleUnit: 'KG', code: '00456', price: 10_000 });
    await S.admin().post(`/pos/delivery/${S.A.branchId}/prices`)
      .send({ target: 'item:' + item, channel: 'TAKEAWAY', price: 12_000 }).expect(201);
    const ticket = await S.ticket(S.W(), [{ barcode: ean('270045601250') }], { save: false });
    expect(ticket.lines).toMatchObject([{ menuItemId: item, quantity: 1.25, unitPrice: 12_000, total: 15_000 }]);
  });

  it('B·S8 seçili bileşen gider, kardeşi bekler, yeniden baskı ve servis ayrı çalışır', async () => {
    await S.printSettings({ coursesEnabled: true, splitSetComponents: true, setMenuSingleLine: true });
    let t = await S.ticket(S.M(), [{ menuItemId: id.tekmenu, components: [
      { slotId: id.sAna, menuItemId: id.kebap }, { slotId: id.sIc, menuItemId: id.ayran },
    ] }], { table: 'M8', save: false });
    const summary = (await S.M().get('/pos/kitchen/tickets/' + t.id).expect(200)).body;
    const lineIds = [summary.lines.find((l: { name: string }) => l.name === 'Ayran').lineId];
    t = (await S.cmd(S.M(), t, { type: 'ASSIGN_COURSE', course: 1, lineIds })).ticket;
    t = (await S.cmd(S.M(), t, { type: 'SEND', lineIds, holdCourses: true })).ticket;
    const rows = await kitchenItems(db, t.id);
    expect(rows.map(i => [i.name, i.status, i.course]).sort()).toEqual([['Ayran', 'SENT', 1], ['Kebap', 'HELD', 2]]);
    t = (await S.cmd(S.M(), t, { type: 'RESEND', lineIds })).ticket;
    expect((await printJobs(db, t.id)).map(j => j.printer)).toEqual(['Bar yazıcı', 'Bar yazıcı']);
    const drink = rows.find(i => i.name === 'Ayran')!;
    await S.K().post('/pos/kds/items/' + drink.id + '/status').send({ status: 'READY', version: drink.version }).expect(200);
    t = (await S.cmd(S.M(), t, { type: 'MARK_SERVED', lineIds })).ticket;
    await S.cmd(S.M(), t, { type: 'FIRE_COURSE', course: 2 });
    expect((await kitchenItems(db, t.id)).map(i => [i.name, i.status]).sort()).toEqual([['Ayran', 'SERVED'], ['Kebap', 'SENT']]);
  });
});
