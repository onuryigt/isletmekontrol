/**
 * Seçeneğin fiş tercihi: ücretsiz seçenek hesap fişinden, her seçenek mutfak
 * fişinden çıkarılabilir. Ücretli seçenek hesapta hep yazılır; mutfak ekranı
 * seçeneği her zaman gösterir.
 */
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../src/db/prisma.service';
import { defaultBlocks, sampleKitchen } from '../src/pos/printing/receipt-blocks';
import { documentToText, renderReceipt } from '../src/pos/printing/receipt-render';
import { PosReceiptsService } from '../src/pos/printing/receipts.service';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120_000);

describe('seçeneğin fiş tercihi', () => {
  let k: Pos5;
  let groupId: string;
  let ids: Record<string, string>;
  const api = () => k.kit.api(k.A);
  const group = async (id = groupId) => (await api().get('/pos/option-groups').query({ businessId: k.A.businessId }).expect(200)).body.groups.find((g: any) => g.id === id);
  const flags = async (id?: string) => Object.fromEntries((await group(id)).options.map((o: any) => [o.name, [o.printBill, o.printKitchen]]));
  const expected = { 'Az pişmiş': [false, true], Peçete: [true, false], Kaşar: [false, true], Soğan: [true, true] };

  beforeAll(async () => {
    k = await pos5Setup('Seçenek Fişi');
    groupId = (await api().post('/pos/option-groups').send({ businessId: k.A.businessId, name: 'Ek', minSelect: 0, maxSelect: null, options: [
      { name: 'Az pişmiş', printBill: false }, { name: 'Peçete', printKitchen: false }, { name: 'Kaşar', priceDelta: 500, printBill: false }, { name: 'Soğan' },
    ] }).expect(201)).body.id;
    ids = Object.fromEntries((await group()).options.map((o: any) => [o.name, o.id]));
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [groupId] }).expect(200);
  });
  afterAll(async () => k?.close());

  it('panelde saklanır; alanı göndermeyen eski ekran ve kopya korur', async () => {
    expect(await flags()).toEqual(expected);
    await api().patch('/pos/option-groups/' + groupId).send({ options: (await group()).options.map((o: any) => ({ id: o.id, name: o.name, priceDelta: o.priceDelta })) }).expect(200);
    expect(await flags()).toEqual(expected);
    const copy = (await api().post(`/pos/option-groups/${groupId}/copy`).send({}).expect(201)).body.id;
    expect(await flags(copy)).toEqual(expected);
  });

  it('hesap ve mutfak fişi tercihe uyar; mutfak kaydında seçeneklerin hepsi durur', async () => {
    let t = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.kebap, options: Object.values(ids).map((optionId) => ({ optionId })) })).ticket;
    await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const scope = { accountId: k.A.accountId, businessId: k.A.businessId, branchId: k.A.branchId };
    const bill = await k.app.get(PrismaService).run({ accountId: k.A.accountId }, (tx) => k.app.get(PosReceiptsService).billData(tx, scope, t.id, 'BILL'));
    const text = documentToText(renderReceipt('BILL', defaultBlocks('BILL'), bill, 42));
    expect(text).not.toContain('Az pişmiş');
    for (const n of ['Peçete', 'Kaşar', 'Soğan']) expect(text).toContain('+ ' + n);

    const { detail } = (await k.db.query('SELECT detail FROM pos_kitchen_items WHERE ticket_id = $1', [t.id])).rows[0];
    expect(detail.map((d: any) => d.name).sort()).toEqual(Object.keys(expected).sort());
    const slip = documentToText(renderReceipt('KITCHEN', defaultBlocks('KITCHEN'), { ...sampleKitchen('ORDER'), items: [{ name: 'Kebap', quantity: 1, detail }] }, 42));
    expect(slip.replace(/ /g, '')).not.toContain('Peçete');
    for (const n of ['Az pişmiş', 'Kaşar', 'Soğan']) expect(slip.replace(/ /g, '')).toContain('+' + n.replace(/ /g, ''));
  });

  it('kesintide basan kasa gizli seçenekleri pakette alır', async () => {
    expect((await k.M().get('/pos/print/kit').expect(200)).body.hiddenOptions).toEqual({ bill: expect.arrayContaining([ids['Az pişmiş'], ids['Kaşar']]), kitchen: expect.arrayContaining([ids['Peçete']]) });
  });
});
