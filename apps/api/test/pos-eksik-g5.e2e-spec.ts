import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { SalesDepthService } from '../src/sales/sales-depth.service';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

describe('G5 · satış raporları ve bölüm yerleşimi', () => {
  let app: INestApplication;
  let db: Client;
  let owner: SignedUp;
  let other: SignedUp;
  const day = '2024-03-03';
  const range = { from: day, to: day };
  const api = (who = owner) => as(app, who.token, who.accountId);
  const report = async (slug: string, q = range) => (await api().get('/sales-reports/' + slug).query(q).expect(200)).body;
  const items = async (q: Record<string,string>) => report('items', { ...range, ...q });
  const card = (r: { cards: {key:string; value:number}[] }, key: string) => r.cards.find(c => c.key === key)?.value;
  const staff = '/pos-admin/reports/staff-consumption';

  beforeAll(async () => {
    app = await createTestApp();
    app.get(SalesDepthService).now = () => new Date('2024-03-03T17:00:00Z');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    owner = await signup(app,'G5 deneme bir');
    other = await signup(app,'G5 deneme iki');
    for (const who of [owner, other]) {
      await api(who).put('/modules/POS').send({ enabled:true }).expect(200);
      const ticket = randomUUID();
      await db.query(`INSERT INTO pos_tickets
        (id, account_id, business_id, branch_id, number, opened_at, opened_by_name, updated_at)
        VALUES ($1,$2,$3,$4,71,$5,'Görevli',$5)`,
        [ticket, who.accountId, who.businessId, who.branchId, day+' 10:00:00']);
      await db.query(`INSERT INTO pos_ticket_lines
        (id,account_id,ticket_id,name,product_key,tax_rate_bp,unit_price,quantity,total,added_by_name,removed_at,remove_kind,updated_at)
        VALUES ($1,$2,$3,$4,'taslak',1000,75,1,75,'Görevli',$5,'DRAFT',$5)`,
        [randomUUID(), who.accountId, ticket, who === owner ? 'İlk taslak' : 'İkinci taslak', day+' 10:05:00']);
    }
    const { businessId, branchId } = owner;
    const source = await api().post('/sales-sources').send({ businessId, name:'Deneme kasa', kind:'API' }).expect(201);
    const key = await api().post('/sales-sources/'+source.body.id+'/keys').send({ branchId, name:'Kasa' }).expect(201);
    const soldAt = day + 'T12:00:00+03:00';
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization','Bearer '+key.body.key)
      .send({ sales:[
        { externalId:'masa',soldAt,table:'M1',total:2.5,discountTotal:0.5,discountReason:'Örnek',items:[
          { name:'Sade',unitPrice:1,quantity:3,total:2.5,discount:0.5 },
          { name:'Belirsiz',unitPrice:1,quantity:1,removed:true },
          { name:'Gönderilen',unitPrice:1,quantity:1,removed:true,sentToKitchen:true },
        ] },
        { externalId:'gel',soldAt,orderType:'TAKEAWAY',total:2,items:[{name:'Gel al',unitPrice:2,quantity:1}] },
        { externalId:'paket',soldAt,orderType:'DELIVERY',total:4,items:[{name:'Paket',unitPrice:4,quantity:1}] },
      ] }).expect(200);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('D·P12/03, D·R1/03–04, D·R2/07–08, D·R4/13 tarih sınırları iki uç dahil', async () => {
    const from = '2024-01-01';
    const businessId = owner.businessId;
    await api().get(staff).query({ businessId, from, to:'2024-12-30' }).expect(200);
    await api().get(staff).query({ businessId, from, to:'2024-12-31' }).expect(400);
    for (const slug of ['removed','price-changes','discounts']) {
      const short = slug === 'removed';
      await report(slug,{from,to:short ? '2024-03-30':'2024-12-30'});
      await api().get('/sales-reports/'+slug+'/export').query({from,to:short ? '2024-03-31':'2024-12-31'}).expect(400);
    }
    expect((await api().get('/sales-reports/removed').expect(200)).body.range.fromDay).toBe('2024-02-25');
    expect((await api().get('/sales-reports/price-changes').expect(200)).body.range.fromDay).toBe('2024-03-01');
  });

  it('D·R4/11, X-R08/12,16,20,21 ve X-R13/09–10 kartlar, kanal ve günler', async () => {
    const history = (await api().get('/sales-reports/table-history').expect(200)).body;
    expect(history.range).toEqual({fromDay:'2024-02-29',toDay:day});
    expect(card(history,'today')).toBe(1);
    expect(card(history,'products')).toBe(3);
    expect(history.totals.total).toBe(250);
    const gel = (await api().get('/sales-reports/tables-none').query({...range,orderType:'TAKEAWAY'}).expect(200)).body;
    expect(gel.rows).toHaveLength(1);
    expect(gel.totals.total).toBe(200);
    expect(card(gel,'products')).toBe(1);
    expect(card(await report('tables'),'today')).toBe(1);
    expect((await report('tables-none')).totals.total).toBe(600);
    const discounts = await report('discounts');
    expect(card(discounts,'reasons')).toBe(1);
    expect(discounts.totals.discount).toBe(50);
    const compare = (await api().get('/sales-reports/day-compare').expect(200)).body;
    expect(compare.columns.slice(2,4)).toMatchObject([{label:'2024-02-25'},{label:day}]);
    expect(compare.rows[0]).toMatchObject({a:0,b:850});
  });

  it('X-R15/23–25 fişsiz taslak tek kez gelir, gönderimi bilinmeyen ayrı kalır, dosya ve ekran aynıdır', async () => {
    const q = {unposted:'yes',approved:'no'};
    const drafts = await items(q);
    expect(drafts.rows).toEqual([expect.objectContaining({ name:'İlk taslak',kitchen:'Mutfağa gönderilmeden silindi',_saleId:null })]);
    expect(drafts.totals).toMatchObject({total:0,quantity:0});
    const approved = await items({approved:'yes'});
    expect(approved.rows).toHaveLength(4);
    expect(approved.totals.total).toBe(850);
    expect(approved.rows).toContainEqual(expect.objectContaining({name:'Gönderilen',total:0}));
    expect((await items({unknownKitchen:'yes'})).rows).toEqual([expect.objectContaining({name:'Belirsiz',kitchen:'Gönderim bilgisi yok'})]);
    const csv = await api().get('/sales-reports/items/export').query({...range,...q}).expect(200);
    expect(csv.text).toContain('İlk taslak');
    expect(csv.text).not.toContain('İkinci taslak');
    const totals = await api().get('/sales-reports/items/export').query({...range,approved:'yes'}).expect(200);
    const cells = totals.text.trimEnd().split('\r\n').at(-1)!.split(';');
    expect(cells[0]).toBe('Toplam');
    for (const key of ['total','discount']) {
      const index = approved.columns.findIndex((col: { key:string }) => col.key === key);
      expect(Math.round(Number(cells[index].replace(',', '.')) * 100)).toBe(approved.totals[key]);
    }
  });

  it('A15 başka hesabın şubesi sorgu ve dosyada reddedilir', async () => {
    for (const slug of ['items','discounts','tables','table-history','tables-none','matrix','days-side','day-compare']) {
      for (const suffix of ['', '/export']) {
        await api(other).get('/sales-reports/'+slug+suffix).query({ ...range,branchId:owner.branchId,unposted:'yes' }).expect(404);
      }
    }
    await api(other).get(staff).query({ businessId:owner.businessId,...range }).expect(404);
    const mine = await api(other).get('/sales-reports/items').query({ ...range,unposted:'yes' }).expect(200);
    expect(mine.body.rows.map((r: { name:string }) => r.name)).toEqual(['İkinci taslak']);
  });

  it('C·P3-04/15,17,18,36 aynı masa taşınır, diğer hesap krokiyi değiştiremez', async () => {
    const area = (await api().post('/pos/areas').send({ branchId:owner.branchId,name:'Teras' }).expect(201)).body;
    const path = '/pos/areas/'+area.id;
    const table = { name:'Bir',x:0,y:0,w:1,h:1,shape:'RECT',seats:4,rotation:0 };
    const first = (await api().put(path+'/layout').send({layoutVersion:area.layoutVersion,tables:[table],fixtures:[]}).expect(200)).body;
    const next = { layoutVersion:first.layoutVersion,tables:[{ ...table,id:first.tables[0].id,x:2 }],
      fixtures:[{id:'aksesuar',kind:'PLANT',x:0,y:0,w:1,h:1,rotation:0}] };
    await api(other).put(path+'/layout').send(next).expect(404);
    await api(other).patch(path).send({showPlan:false}).expect(404);
    const last = (await api().put(path+'/layout').send(next).expect(200)).body;
    expect(last.tables).toMatchObject(next.tables);
    expect(last.fixtures).toMatchObject(next.fixtures);
    expect((await api().patch(path).send({showPlan:false}).expect(200)).body.showPlan).toBe(false);
  });
});
