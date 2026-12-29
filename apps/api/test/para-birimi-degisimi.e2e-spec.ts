/**
 * İşletmenin para birimi ilk para kaydından sonra değişmez: 90 liralık hesap,
 * borç ya da kart bakiyesi 90 avro sayılmasın. Başka alanlar hep kaydedilir.
 */
import { randomUUID } from 'node:crypto';

import { eskiBirimDegisimi } from './birim-kit';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120_000);

describe('para kaydından sonra para birimi', () => {
  let k: Pos5;
  const patch = (body: object) => k.kit.api(k.A).patch('/businesses/' + k.A.businessId).send(body);
  const current = async () => (await k.db.query('SELECT currency FROM businesses WHERE id = $1', [k.A.businessId])).rows[0].currency;
  const blocked = async () => {
    expect((await patch({ currency: 'EUR', taxOffice: 'Yazılmamalı' }).expect(409)).body).toMatchObject({ code: 'CURRENCY_IN_USE' });
    expect(await current()).toBe('TRY');
  };
  const party = randomUUID();
  const entry = (id: string) => k.db.query("INSERT INTO pos_account_entries(id,account_id,business_id,party_id,kind,amount,by_name) VALUES($1,$2,$3,$4,'CHARGE',-9000,'Deneme')", [id, k.A.accountId, k.A.businessId, party]);

  beforeAll(async () => {
    k = await pos5Setup('Birim değişimi', [], false);
    await k.db.query("INSERT INTO ledger_parties(id,account_id,business_id,name,is_customer,pos_account,created_by_name,updated_at) VALUES($1,$2,$3,'Deneme',true,true,'Deneme',now())", [party, k.A.accountId, k.A.businessId]);
  });
  afterAll(async () => k?.close());

  it('menü ve ayarlar varken, para kaydı yokken değişir', async () => {
    expect((await patch({ currency: 'EUR' }).expect(200)).body.currency).toBe('EUR');
    expect((await patch({ currency: 'TRY' }).expect(200)).body.currency).toBe('TRY');
  });

  it('kaydı henüz kesinleşmemiş işlem beklenir ve görülür', async () => {
    const id = randomUUID();
    await k.db.query('BEGIN');
    await k.db.query('SELECT 1 FROM businesses WHERE id = $1 FOR KEY SHARE', [k.A.businessId]);
    await entry(id);
    const change = patch({ currency: 'EUR' }).then((r) => r);
    await new Promise((r) => setTimeout(r, 1_000));
    await k.db.query('COMMIT');
    expect([(await change).status, (await change).body.code]).toEqual([409, 'CURRENCY_IN_USE']);
    await k.db.query('DELETE FROM pos_account_entries WHERE id = $1', [id]);
  });

  it('birim değişirken açılan kasa değişikliğin bitmesini bekler', async () => {
    const till = (await k.M().get('/pos/day-end').expect(200)).body.id;
    let done = false;
    await k.db.query('BEGIN');
    await k.db.query(`UPDATE businesses SET currency = 'TRY' WHERE id = $1`, [k.A.businessId]);
    const open = k.M().post('/pos/drawers/' + till + '/open').send({ opening: 0 }).then((r) => { done = true; return r; });
    await new Promise((r) => setTimeout(r, 1_500));
    const early = done;
    await k.db.query('COMMIT');
    expect([(await open).status, early]).toEqual([200, false]);
  });

  it('hesap ödenip kasa kapansa da değişmez; öbür alanlar kaydedilir', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await blocked();
    await k.kit.api(k.A).put('/onboarding/business').send({ name: 'Birim değişimi', currency: 'EUR' }).expect(409);
    await patch({ currency: 'TRY', taxOffice: 'Kadıköy' }).expect(200);
    await patch({ taxOffice: 'Beşiktaş' }).expect(200);

    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    await k.db.query('UPDATE pos_drawer_sessions SET closed_at = now() WHERE branch_id = $1', [k.A.branchId]);
    await blocked();
  });

  it('kilit işletmeye özgüdür: aynı hesabın yeni işletmesi başka birimle açılır', async () => {
    const other = (await k.kit.api(k.A).post('/businesses').send({ name: 'Avro işletmesi' }).expect(201)).body;
    expect((await k.kit.api(k.A).patch('/businesses/' + other.id).send({ currency: 'EUR' }).expect(200)).body.currency).toBe('EUR');
  });

  it.each<[string, (id: string) => Promise<void | (() => Promise<unknown>)>]>([
    ['cari borcu', async (id: string) => { await entry(id); }],
    ['hediye kartı bakiyesi', async (id: string) => {
      await k.db.query("INSERT INTO pos_gift_card_groups(id,account_id,business_id,party_id,name,created_by_name) VALUES($1,$2,$3,$4,'Hediye','Deneme')", [id, k.A.accountId, k.A.businessId, party]);
      await k.db.query("INSERT INTO pos_gift_cards(id,account_id,business_id,group_id,number,balance,balance_day) VALUES($1,$2,$3,$4,'A123',5000,now())", [randomUUID(), k.A.accountId, k.A.businessId, id]);
    }],
    ['elle kasa sayımı', async (id: string) => {
      const branch = randomUUID();
      await k.db.query("INSERT INTO branches(id,account_id,business_id,name,updated_at) VALUES($1,$2,$3,'Sayım',now())", [branch, k.A.accountId, k.A.businessId]);
      await k.db.query("INSERT INTO count_templates(id,account_id,business_id,name,updated_at) VALUES($1,$2,$3,'Kasa',now())", [id, k.A.accountId, k.A.businessId]);
      await k.db.query("INSERT INTO count_template_items(id,account_id,template_id,kind,name,updated_at) VALUES($1,$2,$1,'CASH','Nakit',now())", [id, k.A.accountId]);
      await k.db.query("INSERT INTO count_sessions(id,account_id,business_id,branch_id,template_id,template_name,business_date,counted_by_id,counted_by_name) SELECT $1,$2,$3,$4,$1,'Kasa',now(),id,'Deneme' FROM memberships WHERE account_id = $2 LIMIT 1", [id, k.A.accountId, k.A.businessId, branch]);
      await k.db.query("INSERT INTO count_entries(id,account_id,session_id,item_id,kind,name,expectation,counted_amount) VALUES($1,$2,$1,$1,'CASH','Nakit','NONE',9000)", [id, k.A.accountId]);
    }],
    ['ödenen prim', async (id: string) => {
      await k.db.query("INSERT INTO bonus_plans(id,account_id,business_id,name,kind,updated_at) SELECT $1,$2,$3,'Prim',(enum_range(NULL::\"BonusPlanKind\"))[1],now()", [id, k.A.accountId, k.A.businessId]);
      await k.db.query("INSERT INTO bonus_payouts(id,account_id,plan_id,membership_id,period_start,period_end,value,amount,paid_by_name) SELECT $1,$2,$1,id,now(),now(),1,9000,'Deneme' FROM memberships WHERE account_id = $2 LIMIT 1", [id, k.A.accountId]);
    }],
    ['birime bağlı olmayan kişinin avansı', async (id: string) => {
      await k.db.query("INSERT INTO staff_ledger_entries(id,account_id,membership_id,kind,category,amount,entry_date,created_by_name,updated_at) SELECT $1,$2,m.id,'PAYMENT','ADVANCE',9000,now(),'Deneme',now() FROM memberships m WHERE m.account_id = $2 AND NOT EXISTS (SELECT 1 FROM membership_units u WHERE u.membership_id = m.id) LIMIT 1", [id, k.A.accountId]);
      return () => k.db.query('DELETE FROM staff_ledger_entries WHERE id = $1', [id]);
    }],
  ])('tek başına %s de kilitler', async (_, add) => {
    const id = randomUUID();
    const first = k.A.businessId;
    const other = (await k.kit.api(k.A).post('/businesses').send({ name: 'Kilit ' + id.slice(0, 6) }).expect(201)).body.id;
    k.A.businessId = other;
    try {
      await patch({ currency: 'TRY' }).expect(200);
      const undo = await add(id);
      await blocked();
      if (undo) await undo();
    } finally { k.A.businessId = first; }
  });

  describe('lira dışı ana birim kapalıyken', () => {
    const add = (body: object) => k.kit.api(k.A).post('/businesses').send({ name: 'Yeni ' + randomUUID().slice(0, 6), ...body });
    beforeAll(() => { process.env.FOREIGN_BASE_CURRENCY = 'off'; });
    afterAll(() => { process.env.FOREIGN_BASE_CURRENCY = 'on'; });

    it('yeni işletme yalnız lirayla açılır', async () => {
      expect((await add({ currency: 'EUR' }).expect(400)).body).toMatchObject({ code: 'CURRENCY_CLOSED' });
      expect((await add({ currency: 'TRY' }).expect(201)).body.currency).toBe('TRY');
      expect((await add({}).expect(201)).body.currency).toBe('TRY');
    });

    it('birim lira dışına çevrilemez, hiçbir alan yazılmaz', async () => {
      const id = (await add({}).expect(201)).body.id;
      expect((await k.kit.api(k.A).patch('/businesses/' + id).send({ currency: 'USD', taxOffice: 'Yazılmamalı' }).expect(400)).body).toMatchObject({ code: 'CURRENCY_CLOSED' });
      expect((await k.db.query('SELECT currency, tax_office FROM businesses WHERE id = $1', [id])).rows[0]).toEqual({ currency: 'TRY', tax_office: null });
      expect((await k.kit.api(k.A).put('/onboarding/business').send({ name: 'Birim değişimi', currency: 'EUR' }).expect(400)).body.code).toBe('CURRENCY_CLOSED');
    });

    it('önceden avroyla açılmış işletme çalışmayı sürdürür; para kaydı olmasa da birimi değişmez', async () => {
      const id = (await add({}).expect(201)).body.id;
      const send = (body: object) => k.kit.api(k.A).patch('/businesses/' + id).send(body);
      await eskiBirimDegisimi(id, 'EUR');
      expect((await send({ currency: 'EUR', taxOffice: 'Kadıköy' }).expect(200)).body).toMatchObject({ currency: 'EUR', taxOffice: 'Kadıköy' });
      for (const currency of ['USD', 'TRY']) expect((await send({ currency, taxOffice: 'Yazılmamalı' }).expect(400)).body.code).toBe('CURRENCY_CLOSED');
      expect((await k.db.query('SELECT currency, tax_office FROM businesses WHERE id = $1', [id])).rows[0]).toEqual({ currency: 'EUR', tax_office: 'Kadıköy' });
    });

    it('kurulum sihirbazı da avrodan liraya çeviremez', async () => {
      await eskiBirimDegisimi(k.A.businessId, 'EUR');
      try {
        expect((await k.kit.api(k.A).put('/onboarding/business').send({ name: 'Birim değişimi', currency: 'TRY' }).expect(400)).body.code).toBe('CURRENCY_CLOSED');
        await k.kit.api(k.A).put('/onboarding/business').send({ name: 'Birim değişimi', currency: 'EUR' }).expect(200);
      } finally { await eskiBirimDegisimi(k.A.businessId, 'TRY'); }
    });
  });
});
