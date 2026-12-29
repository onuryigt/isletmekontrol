/**
 * Çevrimiçi mutfağa giden sipariş, ardından gelen kesintide kasadan bir daha basılmamalı. Gönderim adisyonun
 * sürümünü değiştirmez; kasanın sakladığı son hal yine de "gönderildi" bilgisini almalı.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { Ticket } from '../../lib/pos';
import { ac, baglan, ekle, fisler, kasaUygulamasi, kes, korumaSunucusu, mutfaga, opsOf, urun } from './kesintiKorumaKit';
import { createPosDb } from './offline/idb';

const uzun = { timeout: 20_000 };
let kasa: ReturnType<typeof kasaUygulamasi>;
beforeEach(() => { kasa = kasaUygulamasi(); });
afterEach(() => {
  cleanup();
  kasa.kapat();
  sessionStorage.clear();
  localStorage.clear();
});

it('çevrimiçi bekletilen sipariş kesintide yeniden mutfağa basılmaz, yalnız yeni ürün basılır', async () => {
  const factory = new IDBFactory();
  const srv = korumaSunucusu({ 'm-ayse': opsOf() });
  const asil = srv.fetchImpl;
  const giden = new Set<string>();
  const yaz = (t: Ticket): Ticket => ({ ...t, lines: t.lines.map((l) => ({ ...l, sent: giden.has(l.id) })) });
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const m = /\/pos\/tickets\/([^/]+)\/(lock|unlock)$/.exec(String(input));
    if (m && !srv.net.down) {
      const t = srv.tickets.get(m[1])!;
      if (m[2] === 'unlock') t.lines.forEach((l) => giden.add(l.id));
      return new Response(JSON.stringify({ ticket: yaz(t), released: true }), { status: 200 });
    }
    const res = await asil(input, init);
    if (!/\/pos\/(tickets|replay)/.test(String(input)) || !res.ok) return res;
    const body = await res.json();
    if (body.ticket) body.ticket = yaz(body.ticket);
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(yaz) : body.lines ? yaz(body) : body), { status: res.status });
  }) as typeof fetch;
  ac(srv, factory, true);
  await urun('Çay');
  await ekle('Çay');
  const kayitli = async () => Object.values((await createPosDb(factory).get<Record<string, Ticket>>('snapshots', 'tickets')) ?? {})[0];
  await waitFor(async () => expect((await kayitli())?.lines[0]?.sent).toBe(false), uzun);
  await userEvent.click(await screen.findByRole('button', { name: 'Sepet araçları' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Beklet' }));
  const onay = await waitFor(() => screen.getByRole('button', { name: 'Onayla ve çık' }), uzun).catch(() => null);
  if (onay) await userEvent.click(onay);
  await waitFor(() => expect(giden.size).toBe(1), uzun);
  await waitFor(async () => expect((await kayitli())?.lines[0]?.sent).toBe(true), uzun);

  await kes(srv);
  await userEvent.click((await screen.findAllByRole('button', { name: /^Bekleyenler/ }))[0]);
  await userEvent.click((await screen.findAllByRole('button', { name: /devam et$/ }))[0]);
  await ekle('Tost');
  await mutfaga();
  // Yazıcı çağrısı, kasa gönderim kaydını tamamlamadan dönebilir.
  expect(await screen.findByText(/^Mutfak fişi kasadan basıldı/, {}, uzun)).toBeVisible();
  await waitFor(() => expect(fisler(kasa)).toEqual([{ Tost: 1 }]), uzun);
  await baglan(srv);
}, 90_000);
