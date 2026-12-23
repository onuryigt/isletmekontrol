/**
 * Kesintide ürün eklenir ya da hızlı satış açılır, ödeme penceresi açıkken bağlantı döner.
 * Ürünler sunucuya giderken pencere "Adisyon değişti" dememeli; hesap gelince para kaydedilebilmeli.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { offlineServer, renderPos } from './offlineTestKit';

const uzun = { timeout: 20_000 };
afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe.each([['tek tek gönderilirken', false], ['toplu gönderilirken', true]])('ürünler %s', (_a, replay) => {
  it.each([
    ['hızlı satış kesintide açıldı', 'Nakit', 0], ['hızlı satış kesintide açıldı', 'Kredi kartı', 0],
    ['açık hesaba ürün eklendi', 'Nakit', 1], ['açık hesaba ürün eklendi', 'Kredi kartı', 1],
    ['açık hesaptaki ürün yeniden eklendi', 'Kredi kartı', 2],
  ])('%s · %s kaydedilir', async (_b, yontem, once) => {
    const srv = offlineServer({ replay });
    const asil = srv.fetchImpl;
    // Yanıtlar gecikir: ara haller ekrana yansır.
    srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const r = await asil(input, init);
      // Kasada "sonra eşle" kart açık.
      if (String(input).endsWith('/pos/terminal') && r.ok) {
        const ev = await r.json();
        return new Response(JSON.stringify({ ...ev, settings: { ...ev.settings, role: 'CASHIER', settings: { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK' }, version: 'kart-sonra', offline: { enabled: true, maxMinutes: 240, allowCash: true, cardLater: true } } }), { status: 200 });
      }
      if (init?.method === 'POST' && /\/(commands|replay|tickets)$/.test(String(input))) await new Promise((ok) => setTimeout(ok, 250));
      return r;
    }) as typeof fetch;
    renderPos(srv, { signedIn: true });
    const ekle = (ad: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${ad}, ₺`) }));
    await screen.findByRole('button', { name: /^Çay, ₺/ }, uzun);
    if (once) {
      ekle('Çay');
      await waitFor(() => expect(srv.applied.filter((c) => c.type === 'ADD_ITEM')).toHaveLength(1), uzun);
      await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00'), uzun);
      await new Promise((r) => setTimeout(r, 600));
    }
    srv.net.down = true;
    if (once === 2) { ekle('Çay'); ekle('Çay'); } else { if (!once) ekle('Çay'); ekle('Tost'); }
    const toplam = once === 2 ? '₺45,00' : '₺75,00';
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(toplam), uzun);
    const dugme = screen.getByRole('button', { name: `${yontem} ile öde` });
    await waitFor(() => expect(dugme).toBeEnabled(), uzun);
    fireEvent.click(dugme);
    const pencere = () => within(screen.getByRole('dialog', { name: `${yontem} ile ödeme` }));
    await screen.findByRole('dialog', { name: `${yontem} ile ödeme` }, uzun);
    const gorulen = new Set<string>();
    const izle = new MutationObserver(() => gorulen.add(document.querySelector('[role=dialog]')?.textContent ?? ''));
    izle.observe(document.body, { subtree: true, childList: true, characterData: true });
    srv.net.down = false;
    window.dispatchEvent(new Event('online'));
    const kart = yontem !== 'Nakit';
    const kaydet = await waitFor(() => pencere().getByRole('button', { name: kart ? /Cihaz kaydını doğruladım/ : /^Ödemeyi al(?! \(kuyruğa)/ }), uzun);
    izle.disconnect();
    expect([...gorulen].filter((x) => /değişti|kontrol edin\. İşlem onaylıysa/.test(x))).toEqual([]);
    expect(srv.applied.filter((c) => c.type === 'PAY')).toEqual([]);
    fireEvent.click(kaydet);
    await waitFor(() => expect(srv.applied.filter((c) => c.type === 'PAY')).toHaveLength(1), uzun);
  }, 60_000);
});
