/** Üye uygulamasında "Geçen siparişleriniz" (docs/sozlesme/uygulama-gecen-siparis.md): üyenin kendi sepetleri, yeniden sepete eklenecek biçimde. */
import 'reflect-metadata';
import { MobileKit, mobileKit } from './mobil-tekrar-kit';

jest.setTimeout(240_000);

describe('Üye uygulamasında geçen siparişler', () => {
  let k: MobileKit;
  let m: Awaited<ReturnType<MobileKit['member']>>;
  type Past = { at: string; times: number; lines: { menuItemId: string; quantity: number; note?: string }[] };
  const past = async (who = m, status = 200) => (await k.http().get('/mobile-app/orders/again').set(who.h).expect(status)).body as { items: Past[] };
  const order = async (extra: object = {}) => {
    const p = await k.pickup(m, { payMode: 'CASHIER', ...extra });
    await p.send().expect(201);
    return (await k.rows('SELECT delivery_id FROM mobile_orders WHERE client_op_id = $1', p.requestId))[0].delivery_id as string;
  };

  beforeAll(async () => {
    k = await mobileKit();
    m = await k.member('Müdavim');
  });
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('üyenin sepeti notuyla döner, aynı sepet bir kez ve sayısıyla yazılır; başka üye görmez', async () => {
    expect(await past()).toEqual({ items: [] });
    const two = { lines: [{ ...k.a.line, quantity: 2, note: 'Az şekerli' }] };
    await order(two);
    await order();
    await order(two);
    const { items } = await past();
    expect(items.map((x) => [x.times, x.lines.map((l) => [l.menuItemId, l.quantity, l.note])])).toEqual([
      [2, [[k.a.item, 2, 'Az şekerli']]],
      [1, [[k.a.item, 1, undefined]]],
    ]);
    // Satıştan kalkan ürünün adı da gelir.
    await k.rows('UPDATE pos_menu_items SET archived_at = now() WHERE id = $1', k.a.item);
    expect((await past()).items[0]).toMatchObject({ names: { [k.a.item]: 'Örnek ürün' } });
    await k.rows('UPDATE pos_menu_items SET archived_at = NULL WHERE id = $1', k.a.item);
    // Ekran son sipariş verilen şubeyi hazır seçer.
    const extras = (await k.http().get('/mobile-app/extras').set(m.h).expect(200)).body;
    expect(extras.orders[0]).toMatchObject({ kind: 'PICKUP', branchId: k.a.branchId });
    expect(await past(await k.member('Yabancı'))).toEqual({ items: [] });
    await k.http().get('/mobile-app/orders/again').expect(401);
  });

  it('masadaki kendi siparişi de gelir, notundan yazdığı ad çıkar; reddedilen sipariş gelmez', async () => {
    const other = await k.member('Masadaki');
    const o = await k.tableOrder(3);
    await o.link(other, 'CASHIER').expect(201);
    // Zorunlu ad açıkken mutfak için nota ad da yazılır; tek ürünlük istek dizi değil nesne olarak durur.
    const note = (text: string) => k.rows(`UPDATE pos_qr_requests SET guest_name = 'Ali', selection = jsonb_set(selection, CASE jsonb_typeof(selection) WHEN 'array' THEN '{0,note}' ELSE '{note}' END::text[], to_jsonb($2::text)) WHERE ticket_id = $1`, o.ticketId, text);
    await note('Ad: Ali · Sıcak olsun');
    expect((await past(other)).items.map((x) => x.lines)).toEqual([[expect.objectContaining({ quantity: 3, note: 'Sıcak olsun' })]]);
    await note('Ad: Ali');
    expect((await past(other)).items[0].lines[0]).not.toHaveProperty('note');

    const before = (await past()).items.length;
    const id = await order({ lines: [{ ...k.a.line, quantity: 5 }] });
    expect((await past()).items).toHaveLength(before + 1);
    await k.a.act(id, 'reject', { reason: 'Stok yok' });
    expect((await past()).items).toHaveLength(before);
  });
});
