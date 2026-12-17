/**
 * POS-5: hesap bölme uçtan uca — 1/n (1000 ₺ / 3 kişi → 333,33 + 333,33 +
 * 333,34), kişi sayısı sınırı (1 ve 1000 reddedilir), kişiye/kaleme göre
 * parçalar ve ara ödemeden sonra kalanın kalan kişiye yeniden bölünmesi.
 */
import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

describe('POS-5 hesap bölme', () => {
  let k: Pos5;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);

  beforeAll(async () => {
    k = await pos5Setup('Bölmeli Lokanta');
  });
  afterAll(async () => k?.close());

  it.each([[7500, 5000, 0], [6500, 5500, 500]])('nakit bölmede alınan %i ve %i, son para üstü %i', async (ilk, son, fark) => {
    let t = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    t = (await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } })).ticket;
    const pay = (tendered: number) => cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'SPLIT', tendered });
    t = (await pay(ilk)).ticket;
    expect(t).toMatchObject({ paidTotal: 5000, remaining: 5000, changeGiven: ilk - 5000 });
    t = (await pay(son)).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 10000, remaining: 0, changeGiven: ilk - 5000 + fark,
      payments: [{ change: ilk - 5000 }, { change: fark }] });
  });

  it('1/n: 1000 ₺ 3 kişiye 333,33 + 333,33 + 333,34; son kişi kuruşu öder ve adisyon kapanır', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.buyuk, 1]]);
    t = (await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 3 } })).ticket;
    expect(t.split).toEqual({ mode: 'EQUAL', parts: 3, paidParts: 0, nextShare: 33_333 });
    const amounts: number[] = [];
    for (let i = 0; i < 3; i++) {
      t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: i === 1 ? k.methods.card.id : k.methods.cash.id, mode: 'SPLIT' })).ticket;
      amounts.push(t.payments[i].amount);
      expect(t.payments[i]).toMatchObject({ mode: 'SPLIT', splitPart: i + 1, splitOf: 3 });
    }
    expect(amounts).toEqual([33_333, 33_333, 33_334]);
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 100_000, remaining: 0 });
    expect(t.split).toMatchObject({ paidParts: 3, nextShare: 0 });
  });

  it('kişi sayısı 2–999: 1 ve 1000 reddedilir (400); bölme kaldırılabilir', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.buyuk, 1]]);
    for (const parts of [1, 1000]) {
      const res = await k.W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_SPLIT', split: { mode: 'EQUAL', parts } });
      expect(res.status).toBe(400);
    }
    t = (await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 999 } })).ticket;
    expect(t.split).toMatchObject({ parts: 999, nextShare: 100 });
    t = (await cmd(k.W(), t, { type: 'SET_SPLIT', split: null })).ticket;
    expect(t.split).toBeNull();
    expect((await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'SPLIT' }, 400)).code).toBe('POS_SPLIT_NONE');
  });

  it('ara ödemeden sonra kalan kalan kişiye yeniden bölünür; farklı tutar 1/n bölmeyi bitirir', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.buyuk, 1]]);
    t = (await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 3 } })).ticket;
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'SPLIT' })).ticket;
    expect(t.split).toMatchObject({ paidParts: 1, nextShare: 33_333 });
    // Bir kişi farklı tutar öder: bölme biter.
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 10_000 })).ticket;
    expect(t.split).toBeNull();
    expect(t.remaining).toBe(56_667);
    // Kalan iki kişiye: 28.333 + 28.334.
    t = (await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } })).ticket;
    expect(t.split).toMatchObject({ parts: 2, paidParts: 0, nextShare: 28_333 });
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'SPLIT' })).ticket;
    expect(t.split.nextShare).toBe(28_334);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, mode: 'SPLIT' })).ticket;
    expect(t.payments.slice(-2).map((p: any) => p.amount)).toEqual([28_333, 28_334]);
    expect(t.status).toBe('PAID');
  });

  it('kişiye/kaleme göre bölme: parçalar ayrı ödenir, kalem payları işaretlenir; geçersiz parça 400', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1], [k.items.cay, 3], [k.items.tatli, 1]]);
    const id = (m: string) => t.lines.find((l: any) => l.menuItemId === m).id;
    expect((await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'ITEMS', groups: [{ label: 'Ayşe', lines: [{ lineId: id(k.items.cay), quantity: 4 }] }] } }, 400)).code).toBe('POS_SPLIT_INVALID');
    t = (await cmd(k.W(), t, {
      type: 'SET_SPLIT',
      split: {
        mode: 'ITEMS',
        groups: [
          { label: 'Ayşe', lines: [{ lineId: id(k.items.kebap) }, { lineId: id(k.items.cay), quantity: 1 }] },
          { label: 'Can', lines: [{ lineId: id(k.items.tatli) }, { lineId: id(k.items.cay), quantity: 2 }] },
        ],
      },
    })).ticket;
    expect(t.split).toEqual({
      mode: 'ITEMS',
      groups: [
        { label: 'Ayşe', lines: [{ lineId: id(k.items.kebap), quantity: 1 }, { lineId: id(k.items.cay), quantity: 1 }], amount: 32_000, paid: false },
        { label: 'Can', lines: [{ lineId: id(k.items.tatli), quantity: 1 }, { lineId: id(k.items.cay), quantity: 2 }], amount: 14_000, paid: false },
      ],
    });
    // Can kendi parçasını seçip öder; Ayşe sıradaki parçayı.
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, mode: 'SPLIT', lines: [{ lineId: id(k.items.tatli) }, { lineId: id(k.items.cay) }] })).ticket;
    expect(t.payments[0]).toMatchObject({ amount: 14_000, splitLabel: 'Can', mode: 'SPLIT' });
    expect(t.lines.find((l: any) => l.menuItemId === k.items.cay)).toMatchObject({ paidQuantity: 2, unpaidNet: 2_000 });
    expect(t.split.groups.map((g: any) => g.paid)).toEqual([false, true]);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'SPLIT' })).ticket;
    expect(t.payments[1]).toMatchObject({ amount: 32_000, splitLabel: 'Ayşe' });
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 46_000 });
  });

  it('yeniden gruplamada önceki Kişi 1 yeni payı ödenmiş göstermez', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.cay, 1], [k.items.kebap, 1], [k.items.tatli, 1]]);
    const group = (label: string, ...items: string[]) => ({
      label, lines: items.map(item => ({ lineId: t.lines.find((l: any) => l.menuItemId === item).id, quantity: 1 })),
    });
    const divide = async (...groups: ReturnType<typeof group>[]) =>
      (await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'ITEMS', groups } })).ticket;
    t = await divide(group('Kişi 1', k.items.cay), group('Kişi 2', k.items.tatli, k.items.kebap));
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'SPLIT' })).ticket;
    expect(t).toMatchObject({ paidTotal: 2000, remaining: 40000 });
    t = await divide(group('Kişi 1', k.items.kebap), group('Kişi 2', k.items.tatli));
    expect(t.split.groups[0]).toMatchObject({ label: 'Kişi 1', amount: 30000, paid: false });
    const pay = (lines: { lineId: string; quantity: number }[]) => cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'SPLIT', lines });
    t = (await pay(t.split.groups[0].lines)).ticket;
    expect(t).toMatchObject({ paidTotal: 32000, remaining: 10000 });
    expect(t.split.groups[0]).toMatchObject({ label: 'Kişi 1', amount: 30000, paid: true });
    t = (await pay(t.split.groups[1].lines)).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 42000, remaining: 0 });
  });

  it('aynı ürünün farklı adetlerinde seçilen grubu kullanır ve geçersiz adedi reddeder', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.cay, 3]]);
    const lineId = t.lines[0].id;
    const groups = [1, 2].map(quantity => ({ label: 'Kişi ' + quantity, lines: [{ lineId, quantity }] }));
    const duplicate = { label: 'Kişi 1', lines: [{ lineId, quantity: 1 }, { lineId, quantity: 1 }] };
    expect((await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'ITEMS', groups: [duplicate] } }, 400)).code).toBe('POS_SPLIT_INVALID');
    t = (await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'ITEMS', groups } })).ticket;
    const pay = { type: 'PAY', mode: 'SPLIT', paymentMethodId: k.methods.cash.id };
    expect((await cmd(k.W(), t, { ...pay, lines: [{ lineId }] }, 400)).code).toBe('POS_SPLIT_INVALID');
    expect((await cmd(k.W(), t, { ...pay, lines: [{ lineId, quantity: 3 }] }, 400)).code).toBe('POS_SPLIT_DONE');
    expect((await cmd(k.W(), t, { ...pay, lines: [{ lineId }, { lineId }] }, 400)).code).toBe('POS_SPLIT_INVALID');
    t = (await cmd(k.W(), t, { ...pay, lines: groups[1].lines })).ticket;
    expect(t.payments[0]).toMatchObject({ amount: 4000, splitLabel: 'Kişi 2' });
    t = (await cmd(k.W(), t, { ...pay, lines: groups[0].lines })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 6000, remaining: 0 });
  });

  it('iki özdeş çay payında seçilen Kişi 2 önce öder, hatalı seçim Kişi 1’e kaymaz', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.cay, 2]]);
    const lineId = t.lines[0].id;
    const lines = [{ lineId, quantity: 1 }];
    const groups = ['Kişi 1', 'Kişi 2'].map(label => ({ label, lines }));
    t = (await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'ITEMS', groups } })).ticket;
    const pay = { type: 'PAY', mode: 'SPLIT', paymentMethodId: k.methods.cash.id, splitLabel: 'Kişi 2', lines };
    for (const invalid of [
      { splitLabel: 'Kişi 3' }, { lines: [{ lineId, quantity: 2 }] }, { lines: [{ lineId }] },
      { lines: [{ lineId: randomUUID(), quantity: 1 }] }, { lines: [] }, { mode: 'FULL' },
    ]) {
      await cmd(k.W(), t, { ...pay, ...invalid }, 400);
    }
    t = (await cmd(k.W(), t, pay)).ticket;
    expect(t.split.groups).toMatchObject([{ label: 'Kişi 1', paid: false }, { label: 'Kişi 2', paid: true }]);
    expect(t.payments).toMatchObject([{ splitLabel: 'Kişi 2', amount: 2000 }]);
    expect((await cmd(k.W(), t, pay, 400)).code).toBe('POS_SPLIT_DONE');
    t = (await cmd(k.W(), t, { ...pay, splitLabel: 'Kişi 1' })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 4000, remaining: 0 });
    expect(t.payments).toMatchObject([{ splitLabel: 'Kişi 2' }, { splitLabel: 'Kişi 1' }]);
  });

  it('bir kuruş kalınca sıfır tutarlı ilk pay oluşturmaz', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    t = (await cmd(k.W(), t, { type: 'PAY', mode: 'AMOUNT', amount: 1999, paymentMethodId: k.methods.cash.id })).ticket;
    const result = await cmd(k.W(), t, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } }, 400);
    expect(result.code).toBe('POS_SPLIT_INVALID');
    t = (await cmd(k.W(), t, { type: 'PAY', mode: 'FULL', paymentMethodId: k.methods.cash.id })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 2000, remaining: 0 });
  });
});
