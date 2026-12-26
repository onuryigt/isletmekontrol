import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ac, baglan, dur, ekle, fisler, gir, kasaUygulamasi, kes, kilitle, korumaSunucusu, kuyruk, opsOf, pinKaydi, urun } from './kesintiKorumaKit';
import { terminalOps, type Json } from './offlineTestKit';

let kasa: ReturnType<typeof kasaUygulamasi> | null = null;
let factory: IDBFactory;
beforeEach(() => { factory = new IDBFactory(); });
afterEach(() => { cleanup(); kasa?.kapat(); kasa = null; sessionStorage.clear(); localStorage.clear(); });

/** Gerçek sunucu gibi: SEND olana kadar sent:false. */
function sunucu(ops: Record<string, any>) {
  const srv = korumaSunucusu(ops);
  const asil = srv.fetchImpl;
  const sent = new Set<string>();
  const isle = (t: Json) => ({ ...t, lines: t.lines.map((l: Json) => ({ ...l, sent: sent.has(l.id) })) });
  srv.fetchImpl = (async (i: any, init?: RequestInit) => {
    const res = await asil(i, init);
    const yol = new URL(String(i), 'http://test.local').pathname;
    if (!res.ok || !/\/pos\/(replay|tickets\/[^/]+(\/commands)?)$/.test(yol)) return res;
    const g = init?.body ? JSON.parse(String(init.body)) : {};
    const v = await res.json() as Json;
    const k = (c: Json, r: Json) => { if (c?.type === 'SEND' && r.ticket) for (const l of r.ticket.lines) sent.add(l.id); return r.ticket ? { ...r, ticket: isle(r.ticket) } : r; };
    const s = yol.endsWith('/replay') ? { results: v.results.map((r: Json, n: number) => k(g.ops[n].body, r)) } : yol.endsWith('/commands') ? k(g, v) : isle(v);
    return new Response(JSON.stringify(s), { status: res.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return srv;
}

for (const tost of [false, true]) it(`B1 yalniz taslak, kesintide ek=${tost}`, async () => {
  kasa = kasaUygulamasi();
  const srv = sunucu({ 'm-ayse': opsOf() });
  ac(srv, factory, true);
  await urun('Çay'); await ekle('Çay');
  await waitFor(() => expect(srv.applied).toHaveLength(1));
  await waitFor(async () => expect(await kuyruk(factory)).toEqual([]));
  const once = screen.queryAllByRole('button', { name: /^Gönder/ }).length;
  await kes(srv);
  if (tost) await ekle('Tost');
  await dur(4000);
  console.log('B1', tost, 'cevrimiciGonder', once, 'mutfaga', screen.queryAllByRole('button', { name: /^Mutfağa gönder/ }).length, 'gonder', screen.queryAllByRole('button', { name: /^Gönder/ }).length, 'metin', /gönderebilirsiniz|gönderilmedi/.test(document.body.textContent!), 'taslak', srv.tickets.size, document.querySelector('[aria-label="Kalemler"]')?.textContent);
});

for (const ode of [false, true]) it(`B2 odeme=${ode}`, async () => {
  const srv = sunucu({ 'm-ayse': terminalOps(), 'm-ali': terminalOps() });
  ac(srv, factory);
  await gir('Ayşe Yılmaz'); await pinKaydi(factory, 1); await kilitle();
  await gir('Ali Demir'); await pinKaydi(factory, 2);
  await kes(srv);
  await ekle('Tost');
  await kilitle();
  await gir('Ayşe Yılmaz');
  console.log('ekran', document.querySelector('[aria-label="Kalemler"]')?.textContent, screen.queryAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent).join('|').slice(0, 1500));
  if (ode) {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled(), { timeout: 5000 });
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const d = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    console.log('dialog', within(d).queryAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent).join('|'), within(d).queryAllByRole('textbox').map(b => b.getAttribute('aria-label') ?? b.id).join('|'), d.textContent);
    const t = within(d).getByRole('textbox');
    if (t) { await userEvent.clear(t); await userEvent.type(t, '20'); }
    await userEvent.click(within(d).getByRole('button', { name: /^Ödemeyi al/ }));
    await waitFor(async () => expect((await kuyruk(factory)).some(e => e.cmd?.type === 'PAY')).toBe(true));
  }
  console.log('kuyruk', JSON.stringify((await kuyruk(factory)).map(e => [e.cmd?.type ?? e.kind, e.membershipId, e.cmd?.amount, e.cmd?.localPrinted])));
  await baglan(srv);
  await waitFor(async () => expect(await kuyruk(factory)).toEqual([]), { timeout: 8000 });
  let uyari = false;
  for (let i = 0; i < 14; i++) { await dur(500); uyari ||= /mutfağa gönderilmedi/.test(document.body.textContent!); }
  console.log('B2', ode, 'uyari', uyari, 'applied', srv.applied.map(c => c.type), 'durum', [...srv.tickets.values()].map(t => [t.status, t.remaining]));
});
