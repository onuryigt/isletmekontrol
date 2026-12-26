import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ITEM_CAY, ITEM_TOST, pkg } from '../offlineTestKit';
import { applyOptimistic, type PendingOp } from '../ticketModel';
import { anaKasayiKes, bekle, bekleyeniAc, nakitAl, nakitPenceresi, odemeler, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 200_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne | undefined;
afterEach(() => { s?.bitir(); s = undefined; });

it('J: kısmi kart, sonra ana kasanın interneti döner, kalan ana kasada bir kez alınır', async () => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  const asil = s.srv.fetchImpl;
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const r = await asil(u, i);
    if (!/\/pos\/ops\/[^/]+$/.test(String(u)) || r.status !== 200) return r;
    const j = await r.json();
    if (j.payment) j.payment = { ...j.payment, status: 'SUCCESS' };
    return new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  await anaKasayiKes(s);
  await bekle(4_000);
  fireEvent.click(await s.ikinci!.q.findByRole('button', { name: 'Ödeme ekranı' }));
  await s.ikinci!.q.findByRole('button', { name: 'Kredi kartı ile öde' });
  for (const k of ['2', '0']) fireEvent.click(s.ikinci!.q.getAllByRole('button').filter(b => b.textContent === k)[0]);
  const p = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  fireEvent.click(within(p).getAllByRole('button').find(x => /kaydet/.test(x.textContent ?? ''))!);
  await waitFor(() => expect(s!.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  await bekle(3_000);
  s.ana.ag.kopuk = false;
  await bekle(8_000);
  console.log('SONUC J-ana', s.ana.q.queryAllByText(/Kalan/).map((x: HTMLElement) => x.textContent), uyarilar(s.ana));
  await nakitAl(s.ana);
  await bekle(6_000);
  console.log('SONUC J', JSON.stringify({ srv: s.srv.tickets.get(id)!.payments.map(x => [x.kind, x.amount]), ana: ozet(await odemeler(s.ana, id)), u: uyarilar(s.ana) }));
  expect(s.srv.tickets.get(id)).toMatchObject({ paidTotal: 6000, remaining: 0 });
});

it('K: appliedOps ile kalan, kısmi liste, büyük harf, alan yok', () => {
  const items = new Map(pkg.items.map(i => [i.id, i]));
  const op = (opId: string, cmd: object): PendingOp => ({ opId, cmd, queued: true, outbox: true } as never);
  const line = { id: 'l1', menuItemId: ITEM_TOST, kind: 'ITEM', name: 'Tost', unitPrice: 6000, quantity: 1, total: 6000, taxRateBp: 1000, children: [], displayUnitPrice: 6000, displayTotal: 6000 };
  const base = (o: object) => ({ id: 't', number: 1, status: 'OPEN', version: 3, orderType: 'TAKEAWAY', total: 6000, taxTotal: 0, paidTotal: 2000, remaining: 4000, lines: [line], payments: [{ id: 'p', kind: 'CASH', name: 'Nakit', amount: 2000 }], ...o }) as never;
  const q = [op('aa', { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 }), op('bb', { type: 'PAY', amount: 2000, mode: 'AMOUNT', paymentMethodId: pkg.paymentMethods[0].id }), op('cc', { type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 1 })];
  const r = (o: object) => { const v = applyOptimistic(base(o), q, items)!; return [v.total, v.remaining]; };
  console.log('SONUC K', JSON.stringify({ tam: r({ appliedOps: ['aa', 'bb'] }), buyuk: r({ appliedOps: ['AA', 'BB'] }), kismi: r({ appliedOps: ['bb'] }), yok: r({}) }));
  expect(r({ appliedOps: ['aa', 'bb'] })).toEqual([7500, 5500]);
  expect(r({ appliedOps: ['AA', 'BB'] })).toEqual([7500, 5500]);
});
