/**
 * Yönetici PIN'i yazılırken bağlantı kesilip onay penceresi kapanınca klavyeden gelen
 * kalan rakamlar satış ekranında (adet çarpanı, arama) düz yazıyla görünmez.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { ac, dur, ekle, kasaUygulamasi, kes, korumaSunucusu, kuyruk, opsOf, pinSaklanmadi } from './kesintiKorumaKit';
import { openLineTools } from './ticketPanelTestTools';

let kasa: ReturnType<typeof kasaUygulamasi>;
beforeEach(() => { kasa = kasaUygulamasi(); });
afterEach(() => {
  cleanup();
  kasa.kapat();
  sessionStorage.clear();
  localStorage.clear();
});

it('onay penceresi PIN yarıdayken kapanınca kalan rakamlar satış ekranında görünmez', async () => {
  const factory = new IDBFactory();
  const srv = korumaSunucusu({ 'm-ayse': opsOf() });
  const asil = srv.fetchImpl;
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!srv.net.down && init?.body && JSON.parse(String(init.body)).type === 'UNTREAT') {
      return new Response(JSON.stringify({ statusCode: 403, code: 'POS_APPROVAL_REQUIRED', message: 'Onay gerekli.', action: 'TREAT', actionLabel: 'İkram', amount: 1500, reasons: ['PERMISSION'], approvers: [{ membershipId: 'm-ali', name: 'Ali Demir' }], details: [], requestedAt: new Date().toISOString() }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
    return asil(input, init);
  }) as typeof fetch;
  ac(srv, factory, true);
  const bosaldi = () => waitFor(async () => expect(await kuyruk(factory)).toEqual([]));
  await ekle('Çay');
  await waitFor(() => expect(srv.applied).toHaveLength(1));
  await bosaldi();
  const [id, t] = [...srv.tickets.entries()][0];
  srv.tickets.set(id, { ...t, version: t.version + 1, lines: t.lines.map((l) => ({ ...l, sent: true, treat: { reason: 'Sadık müşteri' } })) as never });
  await ekle('Tost'); // güncel hal bu komutla iner
  await bosaldi();
  // Yeni tost Sepet'te kalabilir. Gönderilmiş çaya Tümü üzerinden ulaş.
  await userEvent.click(await screen.findByRole('tab', { name: 'Tümü' }));
  await screen.findByRole('button', { name: /^Çay, 1 adet.*kayda geçti/ });
  await openLineTools('Çay');
  await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: /İkramı kaldır/ }));
  await screen.findByRole('dialog', { name: 'Yönetici onayı' });
  await userEvent.keyboard('52');
  await kes(srv);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).toBeNull());
  // İnsan hızı: aralıksız rakamlar barkod okuması sayılır.
  let yazilan = '';
  for (const tus of '8037') {
    await userEvent.keyboard(tus);
    await dur(150);
    yazilan += tus;
    const alanlar = Array.from(document.querySelectorAll('input')).map((i) => i.value);
    expect([document.body.textContent, ...alanlar].some((m) => m?.includes(`×${yazilan}`) || (yazilan.length > 1 && m?.includes(yazilan)))).toBe(false);
  }
  await pinSaklanmadi(factory, ['528037']);
});
