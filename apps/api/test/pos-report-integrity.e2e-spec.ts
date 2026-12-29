import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

describe('E14 · raporların fişle tutarlılığı', () => {
  let app: INestApplication;
  let db: Client;
  let owner: SignedUp;
  let other: SignedUp;
  let saleId: string;
  const day = '2026-02-05';
  const range = { from: day, to: day };
  const api = (who = owner) => as(app, who.token, who.accountId);
  const read = async (slug: string, q = {}) =>
    (await api().get('/sales-reports/' + slug).query({ ...range, ...q }).expect(200)).body;
  const loyalty = '/pos-admin/reports/loyalty-tickets';

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    owner = await signup(app, 'Deneme 14');
    other = await signup(app, 'Deneme 15');
    for (const who of [owner, other]) await api(who).put('/modules/POS').send({ enabled: true }).expect(200);
    for (const who of [owner, other]) await api(who).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const { businessId, branchId, accountId } = owner;
    const source = await api().post('/sales-sources').send({ businessId, name: 'Deneme kasa', kind: 'API' }).expect(201);
    const key = await api().post('/sales-sources/' + source.body.id + '/keys').send({ branchId, name: 'Kasa' }).expect(201);
    const soldAt = day + 'T12:00:00+03:00';
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', 'Bearer ' + key.body.key)
      .send({ sales: [
        { externalId: 'f1', receiptNo: '14', soldAt, total: 16.31, serviceCharge: 0.31, taxTotal: 1.02, discountTotal: 1, discountReason: 'Deneme',
          table: 'M1', tableSection: 'İç', guestCount: 2, channel: 'Salon', staff: { name: 'Görevli' },
          items: [
            { name: 'İçecek', category: 'Soğuk', quantity: 1, unitPrice: 12, discount: 1, total: 11, taxRate: 10 },
            { name: 'Ekmek', category: 'Yan', quantity: 2, unitPrice: 2.5, taxRate: 0, inBundle: true },
            { name: 'İkram', quantity: 1, unitPrice: 3, treat: true },
            { name: 'İçecek', quantity: 2, unitPrice: 12, waste: true, sentToKitchen: true, removedBy: { name: 'Görevli' } },
          ], payments: [{ method: 'Nakit', amount: 16.31 }, { method: 'Kart', amount: 16.31, status: 'FAILED' }] },
        { externalId: 'f2', soldAt, total: 2, channel: 'Deneme paket', orderType: 'DELIVERY',
          items: [{ name: 'Paket', quantity: 1, unitPrice: 2 }], payments: [{ method: 'Nakit', amount: 2 }] },
        { externalId: 'f3', soldAt, status: 'OPEN', total: 20, items: [{ name: 'Açık', quantity: 1, unitPrice: 20 }] },
      ] }).expect(200);
    const sales = await db.query('SELECT id,external_id FROM sales WHERE account_id=$1', [accountId]);
    saleId = sales.rows.find(r => r.external_id === 'f1').id;
    const ticket = randomUUID(), staff = randomUUID(), member = randomUUID();
    for (const [id, no, sale] of [[ticket, 14, saleId], [staff, 15, sales.rows.find(r => r.external_id === 'f2').id]]) {
      await db.query(`INSERT INTO pos_tickets (id,account_id,business_id,branch_id,number,status,sale_id,business_date,opened_by_name,updated_at)
        VALUES ($1,$2,$3,$4,$5,'PAID',$6,$7,'Görevli',$7::date)`, [id, accountId, businessId, branchId, no, sale, day]);
    }
    await db.query(`INSERT INTO loyalty_members (id,account_id,business_id,code,name,phone,consent_at,created_by_name,updated_at)
      VALUES ($1,$2,$3,'00000014','Kart sahibi','000000000000',$4,'Görevli',$4)`, [member, accountId, businessId, day]);
    await db.query(`INSERT INTO pos_ticket_lines (id,account_id,ticket_id,name,product_key,tax_rate_bp,unit_price,quantity,total,added_by_name,removed_at,remove_kind,updated_at)
      VALUES ($1,$2,$3,'Taslak','taslak',1000,50,1,50,'Görevli',$4,'DRAFT',$4)`,[randomUUID(),accountId,ticket,day]);
    for (const [id, kind, amount, status] of [[ticket,'LOYALTY',60,'SUCCESS'],[ticket,'LOYALTY',40,'SUCCESS'],[ticket,'LOYALTY',90,'VOIDED'],[ticket,'LOYALTY',90,'PENDING'],[ticket,'LOYALTY',90,'FAILED'],[staff,'STAFF_POINTS',20,'SUCCESS']]) {
      await db.query(`INSERT INTO pos_ticket_payments (id,account_id,ticket_id,name,kind,amount,status,taken_by_name,loyalty_member_id,created_at)
        VALUES ($1,$2,$3,'Deneme',$4,$5,$6,'Görevli',$7,$8)`, [randomUUID(),accountId,id,kind,amount,status,id === ticket ? member : null,day]);
    }
    // Aynı iş günü içinde gece yarısından sonra kayda geçen ödeme.
    await db.query(`UPDATE pos_ticket_payments SET created_at=$3 WHERE account_id=$1 AND ticket_id=$2 AND amount=60`,
      [accountId,ticket,'2026-02-05T22:15:00Z']);
    await db.query(`INSERT INTO loyalty_transactions (id,account_id,business_id,member_id,branch_id,kind,points,amount,sale_id,created_by_name,created_at)
      VALUES ($1,$2,$3,$4,$5,'REDEEM',-100,100,$6,'Görevli',$7)`, [randomUUID(),accountId,businessId,member,branchId,saleId,day]);
    await db.query(`UPDATE pos_ticket_payments SET allocation=$3::jsonb,refunded_amount=1
      WHERE account_id=$1 AND ticket_id=$2 AND amount=60`,[accountId,ticket,JSON.stringify([
        {lineId:'SERVICE',name:'Servis',amount:30},{lineId:randomUUID(),name:'Deneme',amount:30},
      ])]);
    await db.query(`INSERT INTO pos_staff_point_txs (id,account_id,business_id,branch_id,membership_id,staff_name,kind,points,ticket_id,ticket_number,items,amount,by_name,created_at)
      VALUES ($1,$2,$3,$4,$5,'Görevli','SPEND',-2,$6,15,$7,20,'Görevli',$8)`,
      [randomUUID(),accountId,businessId,branchId,randomUUID(),staff,JSON.stringify([{name:'Paket',quantity:1,points:2,amount:20}]),day]);
  });

  afterAll(async () => { await db.end(); await app.close(); });

  it('D·S2/08–09, X-R01/14–16,24,26–30 gün defteri = fiş = ödeme, satış adedi ve atık ayrıdır', async () => {
    const ledger = await read('ledger');
    const d = ledger.rows[0];
    expect(d).toMatchObject({ net:1831, receiptTotal:1831, paymentTotal:1831, paymentDifference:0, taxBase:1529, tax:102, taxUnknown:200, pay_CASH:1831, openCount:1, waste:2400, treat:300 });
    expect(d.taxBase + d.tax + d.taxUnknown + d.unallocated).toBe(d.receiptTotal);
    const detail = await read('ledger-day', { day });
    expect(detail.sections[0].rows.reduce((a: number,r: any) => a+r.base+(r.tax ?? 0),0)).toBe(d.receiptTotal);
    expect((await read('open-checks')).count).toBe(1);
    expect((await read('ledger', { from:'2026-01-01', to:'2026-04-02' })).rows).toHaveLength(1);
    await api().get('/sales-reports/ledger').query({from:'2026-01-01',to:'2026-04-03'}).expect(400);
    const counts = await read('sell-counts', { deleted:'yes' });
    expect(counts.totals).toMatchObject({ quantity:5, deletedQty:1, wasteQty:2, wasteValue:2400, treatValue:300, revenue:1800, base:1500, tax:100, unknown:200 });
    expect(counts.totals.revenue + d.service).toBe(d.receiptTotal);
    expect(counts.sections[0].rows.at(-1).value).toBe(d.receiptTotal);
    expect((await read('sell-counts',{excludeStaff:'yes'})).totals.revenue).toBe(1600);
    expect((await read('sell-counts',{segment:'pos'})).totals.revenue).toBe(1600);
    expect((await read('sell-counts',{segment:'delivery',platform:'Deneme paket'})).totals.revenue).toBe(200);
  });

  it('X-R15/14–25 ve D·R4/04,08–10 silen, taslak, atık ve indirim süzgeçleri satış üretmez', async () => {
    const removed = await read('items',{ deleted:'yes',waste:'yes',approved:'yes' });
    expect(removed.rows).toEqual([expect.objectContaining({removedBy:'Görevli', gross:2400, total:0})]);
    expect(removed.totals.quantity).toBe(0);
    expect((await read('items',{unposted:'yes',approved:'no'})).rows[0]).toMatchObject({ name:'Taslak', kitchen:'Mutfağa gönderilmeden silindi', _saleId:saleId });
    const discounted = await read('items',{discounted:'yes',treated:'no',deleted:'no'});
    expect(discounted.rows[0]).toMatchObject({gross:1200, total:1100, reason:'Deneme'});
    const discount = (await read('discounts')).rows[0];
    expect(discount).toMatchObject({ label:'Elle indirim (adsız)', applications:1, discount:100, rate:5.8 });
    expect((await read('items',discount._link.params)).totals.discount).toBe(discount.discount);
  });

  it('X-R02–06,08–10,12 adet, ciro ve personel payı aynı kalemlerden gelir', async () => {
    await api().get('/sales-reports/matrix').query({...range,from:'2026-01-29',weekly:'yes',dim:'product',bucket:'day'}).expect(400);
    const daily = await read('matrix',{dim:'product',bucket:'day',minQty:2});
    expect(daily.rows).toEqual([expect.objectContaining({ label:'Ekmek', total:500, ['pair_b_'+day]:2 })]);
    const hourly = await read('matrix',{dim:'product',bucket:'hour',categories:'Soğuk,Yan'});
    expect(hourly.sections[0].rows).toHaveLength(24);
    expect(hourly.sections[0].rows[12]).toMatchObject({avgUnits:3,avgRevenue:1600});
    const staff = await read('staff-matrix',{measure:'quantity',includeBundle:'no',categories:'Soğuk'});
    expect(staff.rows[0]).toMatchObject({total:1,share_c_0:100});
    const payments = await read('matrix',{dim:'payment',methods:'Nakit',integrations:'Salon'});
    expect(payments.rows[0].total).toBe(1631);
    expect(payments.sections[0].rows.map((r: any) => r.value)).toEqual([1631,200,0,1831]);
    expect((await read('staff-matrix')).sections[0].rows.at(-1).value).toBe(1831);
    expect((await read('covers')).sections[0].rows).toContainEqual({name:'Ekmek',covers:2,price:250});
    expect((await read('tables')).totals.net + (await read('tables-none')).totals.total).toBe(1831);
    expect((await read('table-history')).rows[0]).toMatchObject({products:4,total:1631});
  });

  it('X-R04/01–06,16–17 ve X-R12/01–05 dönem değişince satış ve ödeme toplamları korunur', async () => {
    for (const bucket of ['hour','day','week','month','year']) {
      for (const dim of ['category','product','payment']) {
        const result = await read('matrix',{dim,bucket});
        const sum = result.rows.reduce((a:number, r:any) => a + r.total, 0);
        expect(sum + (dim === 'payment' ? 0 : 31)).toBe(1831);
        expect(result.chart.series).toHaveLength(result.rows.length);
      }
    }
  });

  it('D·P13, X-L04/01–08 aynı fişte iki kullanım tek satır, personel ve silinen ödeme hariç', async () => {
    const query = { ...range, businessId: owner.businessId };
    for (const q of ['Kart', '#14']) {
      const { body } = await api().get(loyalty).query({ ...query,q }).expect(200);
      expect(body.rows).toEqual([expect.objectContaining({ saleId, ticketNumber:14, customer:'Kart sahibi', amount:1631, discount:100, receiptDiscount:100 })]);
      expect(body.totals).toMatchObject({amount:1631,discount:100});
    }
    const products = (await api().get('/pos-admin/reports/loyalty-products').query(query).expect(200)).body;
    expect(products.totals.discount).toBe(99);
    const staff = (await api().get('/pos-admin/reports/point-sales').query(query).expect(200)).body;
    expect(staff.rows).toEqual([expect.objectContaining({ ticketNumber:15, points:2, amount:20, saleId:expect.any(String) })]);
    // Fiş 12.00'de kesildi: dosyada UTC değil, işletmenin saati yazar.
    expect((await api().get(loyalty).query({ ...query, format: 'csv' }).expect(200)).text).toContain('2026-02-05 12:00');
    for (const path of ['/pos-admin/reports/payments', loyalty]) {
      const xlsx = await api().get(path).query({...query,format:'xlsx'}).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(xlsx.headers['content-disposition']).toContain('.xlsx');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    }
  });

  it('X-L06/09–13 yalnız doğrulanmış, izinli ve güncel adres görünür, başka hesaba sızmaz', async () => {
    const path = '/pos-admin/reports/loyalty-cards';
    const {accountId,businessId} = owner;
    const party = randomUUID();
    const email = 'kart@example.invalid';
    await db.query(`INSERT INTO ledger_parties (id,account_id,business_id,name,is_customer,email,created_by_name,updated_at)
      VALUES ($1,$2,$3,'Deneme',true,$4,'Görevli',$5)`, [party,accountId,businessId,email,day]);
    const member = (await db.query('UPDATE loyalty_members SET party_id=$1 WHERE account_id=$2 AND business_id=$3 RETURNING id',[party,accountId,businessId])).rows[0].id;
    const cards = async (query = {}) => (await api().get(path).query({businessId,...query}).expect(200)).body.rows;
    expect((await cards({campaign:'unknown'}))[0].email).toBeNull();
    await db.query(`INSERT INTO pos_loyalty_email_consents (account_id,member_id,email_digest,verified_at,campaign_allowed,recorded_at)
      VALUES ($1,$2,encode(sha256(convert_to($3,'UTF8')),'hex'),$4,false,$4)`,[accountId,member,email,day]);
    expect(await cards({q:email})).toEqual([]);
    expect((await cards({campaign:'no'}))[0].email).toBeNull();
    await db.query('UPDATE pos_loyalty_email_consents SET campaign_allowed=true WHERE account_id=$1 AND member_id=$2',[accountId,member]);
    expect(await cards({q:'kart@',campaign:'yes',verified:'yes'})).toEqual([expect.objectContaining({email})]);
    await api(other).get(path).query({businessId}).expect(404);
    expect((await api(other).get(path).query({businessId:other.businessId,q:email}).expect(200)).body.rows).toEqual([]);
    await db.query('UPDATE ledger_parties SET email=$1 WHERE account_id=$2 AND id=$3',['yeni@example.invalid',accountId,party]);
    expect(await cards({q:'yeni@'})).toEqual([]);
    expect((await cards())[0]).toMatchObject({email:null,verified:'unknown',campaign:'unknown'});
  });

  it('X-L05/08–12 hareketler ve başarısız denemeler ayrıdır, telefon yanıta girmez', async () => {
    const path = '/pos-admin/reports/loyalty-activity';
    const query = { ...range, businessId:owner.businessId };
    for (const status of ['PENDING','FAILED','SUCCESS']) {
      for (const q of ['0000','Kart sahibi']) {
        const { body } = await api().get(path).query({ ...query, q, status }).expect(200);
        expect(body.rows).toEqual([expect.objectContaining({ customer:'Kart sahibi', status, points:status==='SUCCESS' ? -100 : null })]);
        expect(body.rows[0]).not.toHaveProperty('phone');
      }
    }
    await api(other).get(path).query(query).expect(404);
    expect((await api(other).get(path).query({...range,businessId:other.businessId}).expect(200)).body.rows).toEqual([]);
  });

  it('Başka hesap şube, işletme, seçenek veya dışa aktarma ile raporu okuyamaz', async () => {
    for (const slug of ['options','ledger','sell-counts','items','matrix','covers','tables','staff-matrix','discounts']) {
      await api(other).get('/sales-reports/'+slug).query({...range,branchId:owner.branchId}).expect(404);
    }
    for (const format of [undefined,'xlsx']) {
      await api(other).get(loyalty).query({...range, businessId:owner.businessId,format}).expect(404);
    }
    await api(other).get('/pos-admin/reports/payments').query({...range,businessId:owner.businessId,format:'xlsx'}).expect(404);
    expect((await api(other).get('/sales-reports/sell-counts').query(range).expect(200)).body.rows).toEqual([]);
    expect((await api(other).get(loyalty).query({...range,businessId:other.businessId}).expect(200)).body.rows).toEqual([]);
  });
});
