/**
 * Kardo üstünlük turu (sevkiyat): satır satır teslim alma ve teslim farkı
 * (eksik, fazla, hasarlı; eksiğin kaynağa geri alınması ya da yolda kayıp
 * sayılması), fark fotoğrafı, fark raporu; şubeden ürün talebi (talep
 * edilebilir işareti, onay, ret, geri alma, birleştirme, birleştirerek sevk,
 * bekleyen talepler, dışa aktarma) ve transfer iptalinde talebin geri açılması.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { pdfText } from './pdf-metin';
import { REASON_LABEL, SHORTAGE_LABEL } from '../src/stock/stock-shipping';

const TZ = 'Europe/Istanbul';
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

interface Person {
  token: string;
}

describe('sevkiyat: teslim farkı ve ürün talepleri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let bm: Person;
  let kmgr: Person;
  let staff: Person;
  let kadikoyId: string;
  let merkezDepo: string;
  let kadikoyDepo: string;
  let un: string;
  let sut: string;
  let seker: string;
  let unit: Record<string, string>;
  let uploadDir: string;
  const D0 = istDay(0);
  const D1 = istDay(1);

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const level = async (warehouseId: string, productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
    return Math.round((r.rows[0]?.q ?? 0) * 10_000) / 10_000;
  };
  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('sevk'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken };
  }

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'sevk-foto-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sevkiyat Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    bm = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    staff = await invite('Personel', [{ branchId: kadikoyId }], 'Ali Personel');

    const units = await api(A).get('/stock/units').expect(200);
    unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = await api(A).get('/stock/warehouses').expect(200);
    merkezDepo = whs.body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    kadikoyDepo = whs.body.items.find((w: any) => w.branchId === kadikoyId && w.isSales).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const product = async (name: string, unitAbbr: string, extra: object = {}) =>
      (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[unitAbbr], type: 'RAW', ...extra }).expect(201)).body;
    const unCard = await product('Un', 'kg', { requestable: true });
    expect(unCard.requestable).toBe(true);
    un = unCard.id;
    sut = (await product('Süt', 'lt')).id;
    seker = (await product('Şeker', 'kg')).id;
    await api(bm)
      .post('/stock/entries')
      .send({
        warehouseId: merkezDepo,
        entryDate: D1,
        lines: [
          { productId: un, quantity: 100, unitId: unit.kg, unitPrice: 1_000 },
          { productId: sut, quantity: 50, unitId: unit.lt, unitPrice: 2_000 },
          { productId: seker, quantity: 20, unitId: unit.kg, unitPrice: 3_000 },
        ],
      })
      .expect(201);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  describe('satır satır teslim alma', () => {
    let tid: string;
    let lineUn: string;
    let lineSut: string;

    it('gövdesiz teslim alma eskisi gibi tamamını alır ve fark yazmaz', async () => {
      const sent = await api(bm).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: kadikoyDepo, lines: [{ productId: seker, quantity: 2, unitId: unit.kg }] }).expect(201);
      const got = await api(kmgr).post(`/stock/transfers/${sent.body.id}/receive`).expect(200);
      expect(got.body).toMatchObject({ status: 'RECEIVED', hasDifference: false });
      expect(got.body.lines[0]).toMatchObject({ receivedQuantity: null, differenceReason: null });
      expect(await level(kadikoyDepo, seker)).toBe(2);
    });

    it('eksik gelen satırda akıbet seçilmeden teslim alınmaz; yabancı satır reddedilir', async () => {
      const sent = await api(bm)
        .post('/stock/transfers')
        .send({ sourceWarehouseId: merkezDepo, targetWarehouseId: kadikoyDepo, lines: [{ productId: un, quantity: 10, unitId: unit.kg }, { productId: sut, quantity: 10, unitId: unit.lt }] })
        .expect(201);
      tid = sent.body.id;
      lineUn = sent.body.lines[0].id;
      lineSut = sent.body.lines[1].id;
      expect(await level(merkezDepo, un)).toBe(90);
      const res = await api(kmgr).post(`/stock/transfers/${tid}/receive`).send({ lines: [{ lineId: lineUn, receivedQuantity: 8 }] }).expect(400);
      expect(res.body.message).toContain('Eksik');
      await api(kmgr).post(`/stock/transfers/${tid}/receive`).send({ lines: [{ lineId: '00000000-0000-4000-8000-000000000000', receivedQuantity: 1 }] }).expect(400);
      await api(kmgr).post(`/stock/transfers/${tid}/receive`).send({ lines: [{ lineId: lineUn, receivedQuantity: 8, damagedQuantity: 9 }], shortageAction: 'WRITE_OFF' }).expect(400);
      expect((await api(A).get(`/stock/transfers/${tid}`).expect(200)).body.status).toBe('IN_TRANSIT');
    });

    it('eksik kaynağa döner, hasarlı hedefe girmez, fazla kaynaktan düşer', async () => {
      const got = await api(kmgr)
        .post(`/stock/transfers/${tid}/receive`)
        .send({
          shortageAction: 'RETURN_TO_SOURCE',
          note: 'Koli ıslak geldi',
          lines: [
            { lineId: lineUn, receivedQuantity: 8, damagedQuantity: 1, note: 'Bir paket yırtık' },
            { lineId: lineSut, receivedQuantity: 11 },
          ],
        })
        .expect(200);
      expect(got.body).toMatchObject({ status: 'RECEIVED', hasDifference: true, shortageAction: 'RETURN_TO_SOURCE', shortageActionLabel: 'Kaynağa geri alındı', receiveNote: 'Koli ıslak geldi', can: { addPhoto: true } });
      const lu = got.body.lines.find((l: any) => l.id === lineUn);
      const ls = got.body.lines.find((l: any) => l.id === lineSut);
      expect(lu).toMatchObject({ receivedQuantity: 8, damagedQuantity: 1, differenceReason: 'SHORT', differenceNote: 'Bir paket yırtık', lossAmount: 1_000 });
      expect(ls).toMatchObject({ receivedQuantity: 11, damagedQuantity: 0, differenceReason: 'OVER', lossAmount: 0 });
      // Hedef: sağlam gelen; kaynak: 100 - 10 + 2 (eksik geri) = 92 un, 50 - 10 - 1 (fazla) = 39 süt.
      expect(await level(kadikoyDepo, un)).toBe(7);
      expect(await level(kadikoyDepo, sut)).toBe(11);
      expect(await level(merkezDepo, un)).toBe(92);
      expect(await level(merkezDepo, sut)).toBe(39);
      const logs = await auditActions('stock.transfer_difference');
      expect(logs.some((l) => l.entityId === tid)).toBe(true);
    });

    it('fark fotoğrafını yalnız hedef şube ekler; okunur ve kaldırılır', async () => {
      await api(bm).post(`/stock/transfers/${tid}/photos`).attach('photo', PNG, 'x.png').expect(403);
      await api(kmgr).post(`/stock/transfers/${tid}/photos`).attach('photo', Buffer.from('fotoğraf değil'), 'x.png').expect(400);
      const added = await api(kmgr).post(`/stock/transfers/${tid}/photos`).query({ lineId: lineUn }).attach('photo', PNG, 'x.png').expect(201);
      expect(added.body).toMatchObject({ lineId: lineUn, createdByName: 'Müdür Kadıköy' });
      const got = await api(bm).get(`/stock/transfers/${tid}/photos/${added.body.id}`).expect(200);
      expect(got.headers['content-type']).toBe('image/png');
      const detail = await api(A).get(`/stock/transfers/${tid}`).expect(200);
      expect(detail.body.photos).toHaveLength(1);
      await api(B, B).get(`/stock/transfers/${tid}/photos/${added.body.id}`).expect(404);
      await api(kmgr).delete(`/stock/transfers/${tid}/photos/${added.body.id}`).expect(204);
      await api(bm).get(`/stock/transfers/${tid}/photos/${added.body.id}`).expect(404);
      await api(kmgr).post(`/stock/transfers/${tid}/photos`).attach('photo', PNG, 'x.png').expect(201);
    });

    it('fark raporu farklı satırları, kayıp değerini ve fotoğraf sayısını verir; dışa aktarılır', async () => {
      const rep = await api(bm).get('/stock/transfer-differences').query({ from: D1, to: D0 }).expect(200);
      expect(rep.body.total).toMatchObject({ transfers: 1, lines: 2, short: 1, over: 1, damaged: 1, lossAmount: 1_000 });
      const row = rep.body.items.find((i: any) => i.lineId === lineUn);
      expect(row).toMatchObject({ sent: 10, received: 8, damaged: 1, difference: -2, reasonLabel: 'Eksik geldi', photoCount: 1 });
      const short = await api(bm).get('/stock/transfer-differences').query({ from: D1, to: D0, reason: 'OVER' }).expect(200);
      expect(short.body.items).toHaveLength(1);
      const csv = await api(bm).get('/stock/transfer-differences/export').query({ from: D1, to: D0, format: 'csv' }).expect(200);
      expect(csv.text).toContain('Kayıp değeri (TL)');
      expect(csv.text).toContain('Un');
      await api(staff).get('/stock/transfer-differences').expect(403);
    });

    it('yolda kayıp seçilirse eksik kaynağa dönmez ve kayıp değerine girer', async () => {
      const sent = await api(bm).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: kadikoyDepo, lines: [{ productId: un, quantity: 4, unitId: unit.kg }] }).expect(201);
      const got = await api(kmgr)
        .post(`/stock/transfers/${sent.body.id}/receive`)
        .send({ shortageAction: 'WRITE_OFF', lines: [{ lineId: sent.body.lines[0].id, receivedQuantity: 3, reason: 'OTHER' }] })
        .expect(200);
      expect(got.body.lines[0]).toMatchObject({ differenceReason: 'OTHER', lossAmount: 1_000 });
      expect(await level(merkezDepo, un)).toBe(88);
      expect(await level(kadikoyDepo, un)).toBe(10);
    });

    it('farkla alınmış transferin iptali iki taraftaki net hareketi sıfırlar', async () => {
      await api(A).post(`/stock/transfers/${tid}/cancel`).send({ reason: 'Sayım hatası, yeniden gönderilecek' }).expect(200);
      expect(await level(kadikoyDepo, sut)).toBe(0);
      expect(await level(merkezDepo, sut)).toBe(50);
      expect(await level(merkezDepo, un)).toBe(96);
      expect(await level(kadikoyDepo, un)).toBe(3);
    });
  });

  // -------------------------------------------------------------------------
  describe('ürün talepleri', () => {
    let r1: string;
    let r2: string;
    let r3: string;
    let transferId: string;

    it('kaynak depolar ve yalnız talep edilebilir kartlar listelenir', async () => {
      await api(A).patch(`/stock/products/${sut}`).send({ requestable: true }).expect(200);
      const src = await api(kmgr).get('/stock/product-requests/sources').query({ warehouseId: kadikoyDepo }).expect(200);
      const merkez = src.body.items.find((w: any) => w.id === merkezDepo);
      expect(merkez).toMatchObject({ sameBranch: false, crossBusiness: false, requestableCount: 2 });
      const cat = await api(kmgr).get('/stock/product-requests/catalog').query({ supplyWarehouseId: merkezDepo }).expect(200);
      expect(cat.body.items.map((p: any) => p.name).sort()).toEqual(['Süt', 'Un']);
      expect(cat.body.items.find((p: any) => p.id === un).available).toBe(96);
      await api(staff).get('/stock/product-requests/sources').query({ warehouseId: kadikoyDepo }).expect(403);
    });

    it('şube talep açar; talep edilemez ürün ve aynı depo reddedilir', async () => {
      const bad = await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: seker, quantity: 1, unitId: unit.kg }] }).expect(400);
      expect(bad.body.message).toContain('talep edilebilir');
      await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: kadikoyDepo, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(400);
      await api(staff).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(403);
      const a = await api(kmgr)
        .post('/stock/product-requests')
        .send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, note: 'Hafta sonu', lines: [{ productId: un, quantity: 5, unitId: unit.kg }, { productId: sut, quantity: 4, unitId: unit.lt }] })
        .expect(201);
      expect(a.body).toMatchObject({ status: 'PENDING', statusLabel: 'Onay bekliyor', documentNo: expect.stringMatching(/^TLP-\d{8}-001$/), can: { edit: true, approve: false } });
      r1 = a.body.id;
      const b = await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, neededDate: istDay(-3), lines: [{ productId: un, quantity: 3000, unitId: unit.g }] }).expect(201);
      r2 = b.body.id;
      // İstenen gün ileri tarihtir; birleşince de kalır.
      expect(b.body.neededDate).toBe(istDay(-3));
      expect(b.body.documentNo).toMatch(/-002$/);
      await api(kmgr).post(`/stock/product-requests/${r1}/approve`).send({}).expect(403);
    });

    it('onay bekleyen talepler en eskisinde birleşir', async () => {
      const m = await api(kmgr).post('/stock/product-requests/merge').send({ ids: [r2, r1] }).expect(200);
      expect(m.body).toMatchObject({ id: r1, neededDate: istDay(-3), merged: [expect.objectContaining({ id: r2 })] });
      // Un 5 kg + 3000 g tek satırda 8 kg, süt ayrı satırda.
      expect(m.body.lines.map((l: any) => [l.productId, l.quantity, l.unit])).toEqual([[un, 8, 'kg'], [sut, 4, 'lt']]);
      const old = await api(kmgr).get(`/stock/product-requests/${r2}`).expect(200);
      // Karşılanmayı bekleyenler: birleşip kapanan talep gelmez.
      const waiting = (await api(kmgr).get('/stock/product-requests?status=WAITING').expect(200)).body.items.map((r: any) => r.id);
      expect(waiting).toContain(r1);
      expect(waiting).not.toContain(r2);
      expect(old.body).toMatchObject({ status: 'CANCELLED', mergedIntoId: r1 });
      await api(kmgr).post('/stock/product-requests/merge').send({ ids: [r2, r1] }).expect(409);
    });

    it('satır notu saklanır: talebi açan da tedarik eden de okur; düzenlemede değişir, birleşmede kaybolmaz', async () => {
      const make = async (note: string) =>
        (await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: un, quantity: 1, unitId: unit.kg, note }, { productId: sut, quantity: 1, unitId: unit.lt }] }).expect(201)).body.id as string;
      const notesOf = async (who: Person, id: string) => Object.fromEntries((await api(who).get(`/stock/product-requests/${id}`).expect(200)).body.lines.map((l: any) => [l.productId, l.note]));
      const a = await make('  Tam buğday olsun ');
      expect(await notesOf(kmgr, a)).toEqual({ [un]: 'Tam buğday olsun', [sut]: null });
      expect(await notesOf(bm, a)).toEqual({ [un]: 'Tam buğday olsun', [sut]: null });
      await api(kmgr).put(`/stock/product-requests/${a}`).send({ lines: [{ productId: un, quantity: 1, unitId: unit.kg, note: 'Beyaz un' }, { productId: sut, quantity: 1, unitId: unit.lt }] }).expect(200);
      expect((await notesOf(bm, a))[un]).toBe('Beyaz un');
      const b = await make('Küçük paket');
      await api(kmgr).post('/stock/product-requests/merge').send({ ids: [a, b] }).expect(200);
      expect((await notesOf(bm, a))[un]).toBe('Beyaz un · Küçük paket');
      // Aynı ürün ve birim tek satırda toplanır.
      const sums = (await api(bm).get(`/stock/product-requests/${a}`).expect(200)).body.lines.map((l: any) => [l.productId, l.quantity]);
      expect(sums).toEqual([[un, 2], [sut, 2]]);
      await api(kmgr).post(`/stock/product-requests/${a}/cancel`).send({}).expect(200);
    });

    it('tedarik eden onaylar (miktarı düşürerek), kararı geri alır, yeniden onaylar', async () => {
      const d = await api(bm).get(`/stock/product-requests/${r1}`).expect(200);
      expect(d.body.can).toMatchObject({ approve: true, edit: false });
      const sutLine = d.body.lines.find((l: any) => l.productId === sut);
      const ok = await api(bm).post(`/stock/product-requests/${r1}/approve`).send({ lines: [{ lineId: sutLine.id, approvedQuantity: 2 }], note: 'Süt az' }).expect(200);
      expect(ok.body).toMatchObject({ status: 'APPROVED', decidedByName: 'Müdür Merkez', can: { ship: true, revert: true } });
      expect(ok.body.lines.find((l: any) => l.productId === sut).approvedQuantity).toBe(2);
      await api(kmgr).put(`/stock/product-requests/${r1}`).send({ lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(409);
      const demand = await api(bm).get('/stock/product-requests/pending-demands').expect(200);
      const unRow = demand.body.items.find((i: any) => i.productId === un);
      expect(unRow).toMatchObject({ quantity: 8, approved: 8, available: 96, shortage: 0, requestCount: 1, branches: ['Kadıköy'] });
      const csv = await api(bm).get('/stock/product-requests/pending-demands/export').query({ format: 'csv' }).expect(200);
      expect(csv.text).toContain('Depodaki mevcut');
      const back = await api(bm).post(`/stock/product-requests/${r1}/revert`).expect(200);
      expect(back.body).toMatchObject({ status: 'PENDING', decidedByName: null });
      expect(back.body.lines.every((l: any) => l.approvedQuantity === null)).toBe(true);
      await api(bm).post(`/stock/product-requests/${r1}/approve`).send({}).expect(200);
      expect((await auditActions('stock.request_reverted')).some((l) => l.entityId === r1)).toBe(true);
    });

    it('ret ve geri çekme kuralları', async () => {
      const r = (await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(201)).body.id;
      await api(bm).post(`/stock/product-requests/${r}/reject`).send({ reason: 'Yok' }).expect(400);
      const rej = await api(bm).post(`/stock/product-requests/${r}/reject`).send({ reason: 'Bu hafta un sevki yok' }).expect(200);
      expect(rej.body).toMatchObject({ status: 'REJECTED', decisionNote: 'Bu hafta un sevki yok' });
      await api(kmgr).post(`/stock/product-requests/${r}/cancel`).send({}).expect(409);
      const r4 = (await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(201)).body.id;
      const c = await api(kmgr).post(`/stock/product-requests/${r4}/cancel`).send({ note: 'Gerek kalmadı' }).expect(200);
      expect(c.body).toMatchObject({ status: 'CANCELLED', statusLabel: 'Geri çekildi' });
    });

    it('onaylı talepler tek transferde birleşerek sevk edilir', async () => {
      r3 = (await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(201)).body.id;
      await api(bm).post('/stock/product-requests/ship').send({ ids: [r1, r3] }).expect(409);
      await api(bm).post(`/stock/product-requests/${r3}/approve`).send({}).expect(200);
      await api(kmgr).post('/stock/product-requests/ship').send({ ids: [r1, r3] }).expect(403);
      const shipped = await api(bm).post('/stock/product-requests/ship').send({ ids: [r1, r3] }).expect(200);
      expect(shipped.body.transfers).toHaveLength(1);
      transferId = shipped.body.transfers[0].transferId;
      const t = await api(bm).get(`/stock/transfers/${transferId}`).expect(200);
      expect(t.body.status).toBe('IN_TRANSIT');
      expect(t.body.note).toContain('Ürün talebi');
      expect(t.body.requests.map((r: any) => r.id).sort()).toEqual([r1, r3].sort());
      // Un 8 kg + 1 kg tek satırda; süt yeniden onayda 4 lt.
      expect(t.body.lines.filter((l: any) => l.productId === un).map((l: any) => l.baseQuantity)).toEqual([9]);
      expect(t.body.lines.find((l: any) => l.productId === sut).quantity).toBe(4);
      expect(await level(merkezDepo, un)).toBe(87);
      const r1v = await api(kmgr).get(`/stock/product-requests/${r1}`).expect(200);
      expect(r1v.body).toMatchObject({ status: 'SHIPPED', transfer: { id: transferId, status: 'IN_TRANSIT' } });
      await api(kmgr).post(`/stock/product-requests/${r1}/cancel`).send({}).expect(409);
    });

    it('transfer iptal edilince talep yeniden onaylı olur; yeniden sevk edilip teslim alınınca "teslim alındı" görünür', async () => {
      await api(bm).post(`/stock/transfers/${transferId}/cancel`).send({ reason: 'Araç arızalandı, yarın' }).expect(200);
      expect((await api(kmgr).get(`/stock/product-requests/${r1}`).expect(200)).body).toMatchObject({ status: 'APPROVED', transfer: null });
      const again = await api(bm).post('/stock/product-requests/ship').send({ ids: [r1, r3] }).expect(200);
      transferId = again.body.transfers[0].transferId;
      await api(kmgr).post(`/stock/transfers/${transferId}/receive`).expect(200);
      const list = await api(kmgr).get('/stock/product-requests').query({ status: 'RECEIVED', direction: 'IN' }).expect(200);
      expect(list.body.items.map((i: any) => i.id).sort()).toEqual([r1, r3].sort());
      expect(list.body.items[0].statusLabel).toBe('Teslim alındı');
      const out = await api(bm).get('/stock/product-requests').query({ direction: 'OUT' }).expect(200);
      expect(out.body.canSupply).toBe(true);
      const csv = await api(bm).get('/stock/product-requests/export').query({ format: 'csv' }).expect(200);
      expect(csv.text).toContain('Talep no');
      expect(csv.text).toContain('TLP-');
    });

    it('talep listesi Excel olarak iner: başlıklar, ürün ve sayı hücreleri', async () => {
      const file = await api(bm).get('/stock/product-requests/export').query({ format: 'xlsx', status: 'RECEIVED' }).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(file.headers['content-type']).toContain('spreadsheetml');
      expect(file.headers['content-disposition']).toContain('.xlsx');
      const sheet = Buffer.from(unzipSync(new Uint8Array(file.body as Buffer))['xl/worksheets/sheet1.xml']).toString('utf8');
      // Boş hücre yazılmaz; sütun harfiyle okunur (C5 → C).
      const rows = [...sheet.matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map((r) => Object.fromEntries([...r[1].matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/gs)].map((c) => [c[1], c[2].replace(/<[^>]+>/g, '')])));
      const head = rows.find((r) => Object.values(r).includes('Talep no'))!;
      const cell = (r: Record<string, string>, name: string) => r[Object.keys(head).find((k) => head[k] === name)!];
      const qty = rows.filter((r) => cell(r, 'Talep no')?.startsWith('TLP-')).map((r) => [cell(r, 'Ürün'), cell(r, 'İstenen'), cell(r, 'Birim')].join(' ')).sort();
      expect(qty).toEqual(['Süt 4 lt', 'Un 1 kg', 'Un 8 kg']);
    });

    it('başka hesap talebi göremez', async () => {
      await api(B, B).get(`/stock/product-requests/${r1}`).expect(404);
      const list = await api(B, B).get('/stock/product-requests').expect(200);
      expect(list.body.items).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  describe('kısmi sevk, bildirim, eksikten satın alma, iade tutanağı', () => {
    const notes = async (p: Person, kind: string) => ((await api(p).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);
    let rp: string;
    let t1: string;
    let t2: string;

    it('onay talep edene bildirilir; kısmi sevk talebi "kısmen sevk edildi" yapar, kalan yeniden sevk edilir', async () => {
      rp = (await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: un, quantity: 10, unitId: unit.kg }, { productId: sut, quantity: 4, unitId: unit.lt }] }).expect(201)).body.id;
      const d = (await api(bm).post(`/stock/product-requests/${rp}/approve`).send({}).expect(200)).body;
      expect((await notes(kmgr, 'STOCK_REQUEST_APPROVED')).some((n) => n.link.includes(rp))).toBe(true);
      expect(await notes(bm, 'STOCK_REQUEST_APPROVED')).toHaveLength(0);
      const unLine = d.lines.find((l: any) => l.productId === un);
      const sutLine = d.lines.find((l: any) => l.productId === sut);
      await api(bm).post('/stock/product-requests/ship').send({ ids: [rp], lines: [{ lineId: unLine.id, quantity: 11 }] }).expect(400);
      const s1 = await api(bm).post('/stock/product-requests/ship').send({ ids: [rp], lines: [{ lineId: unLine.id, quantity: 4 }] }).expect(200);
      expect(s1.body.transfers[0].requests[0]).toMatchObject({ id: rp, partial: true });
      t1 = s1.body.transfers[0].transferId;
      const v1 = (await api(kmgr).get(`/stock/product-requests/${rp}`).expect(200)).body;
      expect(v1).toMatchObject({ status: 'PARTIAL', statusLabel: 'Kısmen sevk edildi' });
      expect(v1.lines.find((l: any) => l.productId === un)).toMatchObject({ shippedQuantity: 4, remaining: 6 });
      expect(v1.lines.find((l: any) => l.productId === sut)).toMatchObject({ shippedQuantity: 4, remaining: 0 });
      expect((await notes(kmgr, 'STOCK_REQUEST_SHIPPED')).some((n) => n.title.includes('kısmen'))).toBe(true);
      const demand = await api(bm).get('/stock/product-requests/pending-demands').expect(200);
      expect(demand.body.items.find((i: any) => i.productId === un && i.requestIds.includes(rp))).toMatchObject({ approved: 6 });
      // Kalan: satır verilmeyince kalanın tamamı gider.
      const s2 = await api(bm).post('/stock/product-requests/ship').send({ ids: [rp] }).expect(200);
      t2 = s2.body.transfers[0].transferId;
      const t2v = (await api(bm).get(`/stock/transfers/${t2}`).expect(200)).body;
      expect(t2v.lines).toHaveLength(1);
      expect(t2v.lines[0]).toMatchObject({ productId: un, quantity: 6 });
      expect(t2v.requests.map((r: any) => r.id)).toEqual([rp]);
      expect((await api(bm).get(`/stock/transfers/${t1}`).expect(200)).body.requests.map((r: any) => r.id)).toEqual([rp]);
      const v2 = (await api(kmgr).get(`/stock/product-requests/${rp}`).expect(200)).body;
      expect(v2.status).toBe('SHIPPED');
      expect(v2.shipments).toHaveLength(2);
      await api(bm).post('/stock/product-requests/ship').send({ ids: [rp] }).expect(409);
    });

    it('bir sevkin transferi iptal edilince yalnız o sevk geri açılır; ikisi de teslim alınınca "teslim alındı" olur', async () => {
      await api(bm).post(`/stock/transfers/${t2}/cancel`).send({ reason: 'Araç dolu, yarın' }).expect(200);
      const v = (await api(kmgr).get(`/stock/product-requests/${rp}`).expect(200)).body;
      expect(v).toMatchObject({ status: 'PARTIAL', transfer: { id: t1 } });
      expect(v.lines.find((l: any) => l.productId === un)).toMatchObject({ shippedQuantity: 4, remaining: 6 });
      t2 = (await api(bm).post('/stock/product-requests/ship').send({ ids: [rp] }).expect(200)).body.transfers[0].transferId;
      await api(kmgr).post(`/stock/transfers/${t1}/receive`).expect(200);
      expect((await api(kmgr).get(`/stock/product-requests/${rp}`).expect(200)).body.status).toBe('SHIPPED');
      await api(kmgr).post(`/stock/transfers/${t2}/receive`).expect(200);
      expect((await api(kmgr).get(`/stock/product-requests/${rp}`).expect(200)).body.status).toBe('RECEIVED');
    });

    it('ret talep edene gerekçesiyle bildirilir', async () => {
      const r = (await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(201)).body.id;
      await api(bm).post(`/stock/product-requests/${r}/reject`).send({ reason: 'Bu hafta sevk yok' }).expect(200);
      const n = (await notes(kmgr, 'STOCK_REQUEST_REJECTED')).find((x) => x.link.includes(r));
      expect(n.body).toContain('Bu hafta sevk yok');
    });

    it('bekleyen talebin eksiği tedarikçiye taslak siparişe döner (son alınan tedarikçi önerilir)', async () => {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const sup = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Şeker Toptancısı', isSupplier: true }).expect(201)).body.id;
      // Satın alma teslimi gibi tedarikçili giriş (elle girişte tedarikçi kimliği yok).
      const e = await api(bm).post('/stock/entries').send({ warehouseId: merkezDepo, entryDate: D0, lines: [{ productId: seker, quantity: 1, unitId: unit.kg, unitPrice: 3_000 }] }).expect(201);
      await db.query(`UPDATE stock_entries SET supplier_id = $1 WHERE id = $2`, [sup, e.body.id]);
      await api(A).patch(`/stock/products/${seker}`).send({ requestable: true }).expect(200);
      const r = (await api(kmgr).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkezDepo, lines: [{ productId: seker, quantity: 30, unitId: unit.kg }] }).expect(201)).body.id;
      await api(bm).post(`/stock/product-requests/${r}/approve`).send({}).expect(200);
      const demand = (await api(A).get('/stock/product-requests/pending-demands').query({ supplyWarehouseId: merkezDepo }).expect(200)).body.items.find((i: any) => i.productId === seker);
      expect(demand).toMatchObject({ shortage: 11, lastSupplierId: sup });
      const o = await api(A)
        .post('/purchasing/orders/from-stock-requests')
        .send({ warehouseId: merkezDepo, requestIds: demand.requestIds, lines: [{ productId: seker, supplierId: demand.lastSupplierId, quantity: demand.shortage }] })
        .expect(201);
      expect(o.body.orders).toHaveLength(1);
      const order = (await api(A).get(`/purchasing/orders/${o.body.orders[0].id}`).expect(200)).body;
      expect(order.note).toContain('Ürün taleplerinin eksiği: TLP-');
      expect(order.source).toBe('REQUEST');
      await api(kmgr).post('/purchasing/orders/from-stock-requests').send({ warehouseId: merkezDepo, lines: [{ productId: seker, supplierId: sup, quantity: 1 }] }).expect(403);
    });

    it('teslim farkından iade tutanağı (PDF) çıkar; farksız transferde çıkmaz', async () => {
      await api(bm).get(`/stock/transfers/${t1}/difference-note`).expect(409);
      const t = (await api(bm).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: kadikoyDepo, lines: [{ productId: un, quantity: 5, unitId: unit.kg }] }).expect(201)).body;
      await api(bm).get(`/stock/transfers/${t.id}/difference-note`).expect(409);
      const line = t.lines[0];
      await api(kmgr)
        .post(`/stock/transfers/${t.id}/receive`)
        .send({ shortageAction: 'RETURN_TO_SOURCE', lines: [{ lineId: line.id, receivedQuantity: 4, damagedQuantity: 1, reason: 'DAMAGED' }] })
        .expect(200);
      const pdf = await api(kmgr).get(`/stock/transfers/${t.id}/difference-note`).buffer(true).expect(200);
      // Tutanak Türkçedir: açan kişinin ekran dili etiketlere karışmaz.
      const en = await api(kmgr).get(`/stock/transfers/${t.id}/difference-note`).set('accept-language', 'en').buffer(true).expect(200);
      const words = pdfText(en.body).join(' ');
      expect(words).toContain(REASON_LABEL.DAMAGED);
      expect(words).toContain(SHORTAGE_LABEL.RETURN_TO_SOURCE);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      expect(pdf.headers['content-disposition']).toContain('iade-tutanagi_');
      await api(B, B).get(`/stock/transfers/${t.id}/difference-note`).expect(404);
    });

    it('faturalı transferde teslim farkından iki taraflı taslak iade faturası açılır; tutanak taslağa eklenir; ikinci kez açılmaz', async () => {
      const t = (await api(bm).post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: kadikoyDepo, invoiced: true, vatRate: 10, lines: [{ productId: un, quantity: 10, unitId: unit.kg, unitPrice: 1_000 }] }).expect(201)).body;
      expect(t.invoiced).toBe(true);
      // Farksız teslimde ya da teslimden önce açılmaz.
      await api(kmgr).post(`/stock/transfers/${t.id}/difference-invoice`).expect(409);
      await api(kmgr)
        .post(`/stock/transfers/${t.id}/receive`)
        .send({ shortageAction: 'RETURN_TO_SOURCE', lines: [{ lineId: t.lines[0].id, receivedQuantity: 8, damagedQuantity: 1, reason: 'DAMAGED' }] })
        .expect(200);
      const before = (await api(kmgr).get(`/stock/transfers/${t.id}`).expect(200)).body;
      expect(before.can.differenceInvoice).toBe(true);
      const stockBefore = await level(kadikoyDepo, un);
      // Gönderen şube taslağı açamaz (teslim alan açar).
      await api(bm).post(`/stock/transfers/${t.id}/difference-invoice`).expect(403);
      const d = await api(kmgr).post(`/stock/transfers/${t.id}/difference-invoice`).expect(201);
      expect(d.body.invoices.map((i: any) => i.kind).sort()).toEqual(['PURCHASE', 'SALES']);
      // Eksik 2 + hasarlı 1 = 3 kg × 10,00 TL + %10 KDV = 33,00 TL.
      expect(d.body.invoices.every((i: any) => i.grandTotal === 3_300 && i.status === 'DRAFT')).toBe(true);
      expect(d.body.documentAttached).toBe(true);
      const rows = (await db.query(`SELECT status, is_return, difference_of_transfer_id FROM ledger_invoices WHERE difference_of_transfer_id = $1`, [t.id])).rows;
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.status === 'DRAFT' && r.is_return)).toBe(true);
      const docs = (await db.query(`SELECT mime_type FROM finance_documents WHERE owner_type = 'INVOICE' AND owner_id = ANY($1::uuid[])`, [d.body.invoices.map((i: any) => i.id)])).rows;
      expect(docs).toEqual([{ mime_type: 'application/pdf' }, { mime_type: 'application/pdf' }]);
      // Taslak stok hareketi yazmaz; ayrıntıda görünür; ikinci taslak açılmaz.
      expect(await level(kadikoyDepo, un)).toBe(stockBefore);
      const after = (await api(kmgr).get(`/stock/transfers/${t.id}`).expect(200)).body;
      expect(after.differenceInvoices).toHaveLength(1);
      const again = await api(kmgr).post(`/stock/transfers/${t.id}/difference-invoice`).expect(409);
      expect(again.body.code).toBe('DIFFERENCE_DRAFT_EXISTS');
      expect((await auditActions('stock.transfer_difference_invoice_drafted')).some((l) => l.entityId === t.id)).toBe(true);
      // Taslaklar silinirse ayrıntıdan kalkar ve yenisi açılabilir.
      for (const i of d.body.invoices) await api(A).delete(`/finance/invoices/${i.id}`).expect(204);
      expect((await api(kmgr).get(`/stock/transfers/${t.id}`).expect(200)).body.differenceInvoices).toEqual([]);
      await api(kmgr).post(`/stock/transfers/${t.id}/difference-invoice`).expect(201);
    });
  });
});
