/**
 * Tanımlı indirimde kategoriye göre oran, şube seçimi ve ad çevirisi.
 */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(400_000);

describe('zz', () => {
  let k: Pos5;
  let food: string;
  let drinks: string;
  let hot: string;
  const admin = () => k.kit.api(k.A);
  const create = (body: object, status = 201) => admin().post('/pos/ops/discounts').send({ businessId: k.A.businessId, type: 'PERCENT', ...body }).expect(status);
  const run = async (t: any, body: object, status = 200) => k.kit.cmd(k.M(), t, { type: 'DISCOUNT', ...body }, status);
  const lineOf = (t: any, name: string) => t.lines.find((l: any) => l.name === name);
  const three = () => k.ticketWith(k.M(), [[k.items.cay, 2], [k.items.kebap, 1], [k.items.tatli, 1]]);
  const listed = async (id: string) => (await admin().get('/pos/ops').query({ businessId: k.A.businessId }).expect(200)).body.discounts.find((d: any) => d.id === id);

  beforeAll(async () => {
    k = await pos5Setup('Kategori İndirim Kafe');
    const category = async (name: string, parentId?: string) => (await admin().post('/pos/menu/categories').send({ businessId: k.A.businessId, name, ...(parentId ? { parentId } : {}) }).expect(201)).body.id;
    food = await category('Yemek');
    drinks = await category('İçecek');
    hot = await category('Sıcak içecek', drinks);
    for (const [id, menuCategoryId] of [[k.items.cay, hot], [k.items.kebap, food]]) await admin().patch(`/pos/menu/items/${id}`).send({ menuCategoryId }).expect(200);
  });
  afterAll(async () => k?.close());

  const rates = () => [{ categoryId: drinks, value: 5_000 }, { categoryId: food, value: 5_000 }];
  it.skip('rastgele', async () => {
    let r = Number(process.env.TOHUM ?? 7); const rnd = (n: number) => { r = (r * 1103515245 + 12345) & 0x7fffffff; return (r >> 8) % n; };
    const get = async (id: string) => (await k.M().get('/pos/tickets/' + id).expect(200)).body;
    const cnt = { tur: 0, kalk: 0, kontrol: 0, GERIGELDI: 0, birlesen: 0, dusen: 0, ekli: 0, sil: 0, tasi: 0, geri: 0, red: 0, FARK: 0, ASTI: 0, ARTTI: 0 };
    for (let tur = 0; tur < 24; tur++) {
      const cap = [1_000, 3_000, 7_777][rnd(3)]; const id = (await create({ name: 'R' + tur, value: 0, maxAmount: cap, categoryRates: rates() })).body.id; cnt.tur++;
      const mk = async () => (await run(await k.ticketWith(k.M(), [[k.items.cay, 1 + rnd(4)], [k.items.kebap, 1 + rnd(2)]]), { discountId: id })).ticket;
      let t = await mk(); const m = 1 + rnd(2); for (let j = 0; j < m; j++) { const o = await mk(); await k.kit.cmd(k.M(), o, { type: 'MERGE', targetTicketId: t.id }); t = await get(t.id); } if (m) cnt.birlesen++;
      let low = cap; if (rnd(3) === 0) { low = Math.floor(cap / 2); await admin().patch('/pos/ops/discounts/' + id).send({ maxAmount: low }).expect(200); cnt.dusen++; }
      let top = t.discountTotal; const total0 = t.total, d0 = t.discountTotal; const own = new Map<string, number>(t.lines.map((l: any) => [l.id, l.discount?.maxAmount ?? 0])); const evs: any[] = []; let added = false; const kaldir = tur % 3 !== 0; const withAdd = !kaldir && rnd(2) === 0;
      for (let i = 0; i < (kaldir ? 1 : 3); i++) {
        const live = t.lines.filter((l: any) => l.discount); if (live.length < (kaldir ? 3 : 2)) break; const l = live[rnd(live.length)];
        const tasi = rnd(3) === 0; const g = await k.kit.cmd(k.M(), t, tasi ? { type: 'MOVE_LINES', lines: [{ lineId: l.id }], targetTicketId: (await k.ticketWith(k.M(), [[k.items.tatli, 1]])).id } : { type: 'VOID_LINE', lineId: l.id, reason: 'Yanlış giriş' }); cnt[tasi ? 'tasi' : 'sil']++;
        evs.push({ id: g.eventId, type: tasi ? 'UNDO_MOVE' : 'UNDO_REMOVE', lineId: l.id }); t = g.ticket;
        if (withAdd && !added) { const e = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.kebap, quantity: 1 })).ticket; const n = e.lines.find((x: any) => x.name === 'Kebap' && !x.discount); try { t = (await k.kit.cmd(k.M(), e, { type: 'DISCOUNT', discountId: id, lineId: n.id })).ticket; } catch { t = await get(t.id); } added = true; cnt.ekli++; top = Math.max(top, t.discountTotal); }
      }
      // satırdan indirimi kaldır ya da ikram et: geri alınca toplam, kaldırılan pay kadar az olmalı
        let kalkan = 0; if (kaldir) { const live = t.lines.filter((l: any) => l.discount); if (live.length > 1) { const l = live[rnd(live.length)]; const once = t.discountTotal; try { t = (await k.kit.cmd(k.M(), t, rnd(2) ? { type: 'REMOVE_DISCOUNT', lineId: l.id } : { type: 'TREAT', lineIds: [l.id], reason: 'Sadık müşteri' })).ticket; kalkan = Math.max(0, once - t.discountTotal); cnt.kalk++; } catch (x: any) { process.stdout.write('ZZ kalkmadı ' + String(x.message).slice(0, 120) + '\n'); t = await get(t.id); } } }
      const order = [...evs]; for (let i = order.length - 1; i > 0; i--) { const j = rnd(i + 1); [order[i], order[j]] = [order[j], order[i]]; } let all = true;
      for (const e of order) { try { t = (await k.kit.cmd(k.M(), t, { type: e.type, eventId: e.id })).ticket; cnt.geri++; } catch (x: any) { all = false; cnt.red++; process.stdout.write('ZZ red ' + String(x.message).slice(0, 160) + '\n'); t = await get(t.id); }
        if (t.discountTotal > Math.max(low, top)) { cnt.ASTI++; process.stdout.write('ZZ ASTI ' + tur + ' ' + t.discountTotal + '\n'); }
        for (const l of t.lines) if (own.has(l.id) && (l.discount?.maxAmount ?? 0) > own.get(l.id)!) { cnt.ARTTI++; process.stdout.write('ZZ ARTTI ' + tur + ' ' + own.get(l.id) + ' -> ' + l.discount.maxAmount + '\n'); } }
      if (kalkan && all && evs.length) { cnt.kontrol++; const son = t.lines.filter((l: any) => l.discount).reduce((a: number, l: any) => a + (l.discount.maxAmount ?? 0), 0); if (t.discountTotal > d0 - kalkan + 1) { cnt.GERIGELDI++; process.stdout.write('ZZ GERIGELDI ' + tur + ' ' + d0 + ' kalkan ' + kalkan + ' -> ' + t.discountTotal + ' pay ' + son + '\n'); } }
      if (!added && !kalkan && !kaldir && all && (t.total !== total0 || t.discountTotal !== d0)) { cnt.FARK++; process.stdout.write('ZZ FARK ' + tur + ' masa ' + (m + 1) + ' sinir ' + cap + '/' + low + ' indirim ' + d0 + ' -> ' + t.discountTotal + '\n'); }
    }
    process.stdout.write('ZZ SON ' + JSON.stringify(cnt) + '\n');
  });
  it('kaldir', async () => {
    let r = Number(process.env.TOHUM ?? 7); const rnd = (n: number) => { r = (r * 1103515245 + 12345) & 0x7fffffff; return (r >> 8) % n; };
    const get = async (id: string) => (await k.M().get('/pos/tickets/' + id).expect(200)).body;
    const c = { tur: 0, kaldir: 0, ver: 0, sil: 0, geri: 0, red: 0, ASTI: 0, AZALDI: 0 };
    for (let tur = 0; tur < 30; tur++) {
      const cap = [1_000, 3_000][rnd(2)]; const id = (await create({ name: 'K' + tur, value: 0, maxAmount: cap, categoryRates: rates() })).body.id; c.tur++;
      const mk = async () => (await run(await k.ticketWith(k.M(), [[k.items.cay, 2 + rnd(3)], [k.items.kebap, 1]]), { discountId: id })).ticket;
      let t = await mk(); const m = 1 + rnd(2); for (let j = 0; j < m; j++) { const o = await mk(); await k.kit.cmd(k.M(), o, { type: 'MERGE', targetTicketId: t.id }); t = await get(t.id); }
      let ust = t.discountTotal; const evs: string[] = []; const iz: string[] = []; const bos: string[] = [];
      const cmd = async (b: any) => { const g = await k.kit.cmd(k.M(), t, b); t = g.ticket; return g; };
      for (let i = 0; i < 12; i++) {
        const live = t.lines.filter((l: any) => l.discount), clear = t.lines.filter((l: any) => bos.includes(l.id) && !l.discount); const z = clear.length && t.discountTotal < cap && rnd(3) ? 2 : [0, 0, 1, 1, 3][rnd(5)];
        try {
          if (z === 0 && t.lines.length > 1 && live.length) { const l = live[rnd(live.length)]; const g = await cmd({ type: 'VOID_LINE', lineId: l.id, reason: 'Yanlış giriş' }); evs.push(g.eventId); c.sil++; iz.push('sil'); }
          else if (z === 1 && live.length) { const l = live[rnd(live.length)]; const once = t.discountTotal; await cmd({ type: 'REMOVE_DISCOUNT', lineId: l.id }); ust -= once - t.discountTotal; bos.push(l.id); c.kaldir++; iz.push('kaldır'); }
          else if (z === 2 && clear.length) { await cmd({ type: 'DISCOUNT', discountId: id, lineId: clear[0].id }); ust = Math.max(ust, t.discountTotal); c.ver++; iz.push('ver'); }
          else if (evs.length) { await cmd({ type: 'UNDO_REMOVE', eventId: evs.splice(rnd(evs.length), 1)[0] }); c.geri++; iz.push('geri'); }
        } catch (x: any) { c.red++; t = await get(t.id); }
        if (t.discountTotal > Math.max(cap, ust)) { c.ASTI++; process.stdout.write('ZZ ASTI ' + tur + ' sınır ' + cap + ' üst ' + ust + ' oldu ' + t.discountTotal + ' ' + iz.join(',') + '\n'); break; }
      }
      const ver0 = c.ver; while (evs.length) { try { await cmd({ type: 'UNDO_REMOVE', eventId: evs.pop() }); c.geri++; } catch { c.red++; t = await get(t.id); } }
      if (!iz.includes('ver') && t.discountTotal < ust && ver0 === c.ver) { c.AZALDI++; process.stdout.write('ZZ AZALDI ' + tur + ' ' + ust + ' -> ' + t.discountTotal + ' ' + iz.join(',') + '\n'); }
    }
    process.stdout.write('ZZ SON ' + JSON.stringify(c) + '\n');
  });
});
