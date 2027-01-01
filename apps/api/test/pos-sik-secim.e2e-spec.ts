/** Seçenekli ürünün en çok seçilen hâlleri kasa menüsüyle gelir (docs/sozlesme/sik-secim.md). */
import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('en çok seçilen hâller', () => {
  let k: Pos5, coffee: string, big: string, small: string, oat: string, shot: string;
  const api = () => k.kit.api(k.A);
  const choices = async () => ((await k.M().get('/pos/menu/terminal').expect(200)).body.items as any[]).find((i) => i.id === coffee).frequentChoices;
  /** Her satır ayrı adisyon; önceki güne taşınır. */
  const sold = async (options: object[], times: number, daysAgo = 2, status = 'PAID') => {
    for (let i = 0; i < times; i++) {
      const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body;
      await k.kit.cmd(k.M(), ticket, { type: 'ADD_ITEM', menuItemId: coffee, options } as any);
      await k.db.query(`UPDATE pos_tickets SET status = $2::"PosTicketStatus", closed_at = now() - make_interval(days => $3), business_date = (now() AT TIME ZONE 'Europe/Istanbul')::date - $3::int WHERE id = $1`, [ticket.id, status, daysAgo]);
    }
  };

  beforeAll(async () => {
    k = await pos5Setup('Seçenekli Kahveci');
    coffee = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Latte', price: 9_000, taxRateBp: 1_000 }).expect(201)).body.id;
    const group = async (name: string, minSelect: number, allowRepeat: boolean, names: string[]) => {
      const g = (await api().post('/pos/option-groups').send({ businessId: k.A.businessId, name, kind: 'OPTION', minSelect, maxSelect: minSelect || 3, allowRepeat, options: names.map((n) => ({ name: n, priceDelta: 500 })) }).expect(201)).body;
      const { rows } = await k.db.query('SELECT id, name FROM pos_options WHERE group_id = $1', [g.id]);
      return { id: g.id as string, of: (n: string) => rows.find((r: any) => r.name === n).id as string };
    };
    const size = await group('Boy', 1, false, ['Küçük', 'Büyük']), extra = await group('Ek', 0, true, ['Yulaf sütü', 'Shot']);
    [small, big, oat, shot] = [size.of('Küçük'), size.of('Büyük'), extra.of('Yulaf sütü'), extra.of('Shot')];
    await api().put(`/pos/menu/items/${coffee}/option-groups`).send({ groupIds: [size.id, extra.id] }).expect(200);
  });
  afterAll(async () => k?.close());

  it('son 30 günde en az üç adisyonda seçilen en sık üç hâl, çoktan aza gelir', async () => {
    await sold([{ optionId: big }, { optionId: oat }], 6);
    await sold([{ optionId: small }, { optionId: shot, quantity: 2 }], 5);
    await sold([{ optionId: small }], 4);
    await sold([{ optionId: big }], 3);                                   // dördüncü
    await sold([{ optionId: small }, { optionId: oat }], 2);              // az
    await sold([{ optionId: big }, { optionId: shot }], 7, 45);           // eski
    await sold([{ optionId: big }, { optionId: shot, quantity: 3 }], 7, 0);  // bugün: liste gün boyu sabit
    await sold([{ optionId: small }, { optionId: shot }], 7, 2, 'CANCELLED');
    const sets = (await choices()).map((c: any[]) => c.map((o) => `${o.optionId}*${o.quantity ?? 1}`).sort());
    expect(sets).toEqual([[`${big}*1`, `${oat}*1`].sort(), [`${small}*1`, `${shot}*2`].sort(), [`${small}*1`]]);
  });
});
