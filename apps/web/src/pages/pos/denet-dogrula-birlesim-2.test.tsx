import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { ac, ekle, kasaUygulamasi, kes, korumaSunucusu, opsOf, urun, dur } from './kesintiKorumaKit';
import { autoPromo, autoPromotions, terminalOps } from './offline/hub/fiyatOrnekleri';
import { offlineServer, renderPos } from './offlineTestKit';
afterEach(() => { cleanup(); vi.restoreAllMocks(); sessionStorage.clear(); localStorage.clear(); });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hepsi = [1, 2, 3, 4, 5, 6, 7];
it.each<[string, any]>([
  ['kosulsuz', {}], ['gunluk 00:00-23:59', { dailyStart: '00:00', dailyEnd: '23:59' }], ['yedi gun', { weekdays: hepsi }],
  ['yalniz startsAt gecmis', { startsAt: '2026-01-01T00:00:00.000Z' }], ['endsAt 2020', { endsAt: '2020-01-01T00:00:00.000Z' }], ['sinir 3/100', { usageLimit: 100, used: 3 }],
  ['kapsam disi urun, gunluk', { dailyStart: '00:00', dailyEnd: '23:59', itemIds: ['baska'] }],
])('B1 %s', async (ad, over) => {
  const srv = offlineServer({ replay: true, ops: terminalOps({ autoPromotions: autoPromotions(autoPromo({ createdAt: '2026-01-01T00:00:00.000Z', ...over } as never)) }) as never });
  renderPos(srv, { signedIn: true });
  const tost = await screen.findByRole('button', { name: /^Tost, ₺/ });
  await wait(300);
  srv.net.down = true;
  await userEvent.click(tost);
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 20000 });
  await wait(1500);
  const b = screen.getByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement;
  console.log('B1', ad, screen.getByLabelText('Toplam').textContent, 'nakit', b.disabled ? 'KAPALI' : 'acik', screen.queryAllByText(/doğrulanamadı/).map((e) => e.textContent).join('|'), screen.queryByText(/bağlantı yokken uygulanmaz/)?.textContent);
});
it('B4', async () => {
  const kasa = kasaUygulamasi();
  try {
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    const asil = srv.fetchImpl;
    // gerçek sunucu gibi gönderilmemiş kalemde sent:false
    srv.fetchImpl = (async (i: any, init: any) => {
      const r = await asil(i, init);
      const txt = await r.text();
      if (!txt) return new Response(null, { status: r.status });
      const walk = (v: any) => { if (v && typeof v === 'object') { if (Array.isArray(v)) v.forEach(walk); else { if (Array.isArray(v.lines)) v.lines.forEach((l: any) => { if (l && l.menuItemId) l.sent = false; }); Object.values(v).forEach(walk); } } };
      const j = JSON.parse(txt); walk(j);
      return new Response(JSON.stringify(j), { status: r.status, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    ac(srv, new IDBFactory(), true);
    await urun('Çay');
    await ekle('Çay');
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await dur(500);
    await kes(srv);
    await dur(6000);
    const q = () => !!screen.queryByRole('button', { name: /^Mutfağa gönder \(kasadan/ });
    console.log('B4 kesintide dugme', q(), 'mutfak dugmeleri', screen.queryAllByRole('button', { name: /gönder|kaydet/i }).map((b) => (b.textContent || b.getAttribute('aria-label')) + ((b as any).disabled ? '[kapali]' : '')).join('|'));
    await ekle('Tost');
    await dur(3000);
    console.log('B4 ikinci urunden sonra', q());
  } finally { kasa.kapat(); }
});
it('B6', async () => {
  const srv = offlineServer({ replay: true, layout: 'PHONE' });
  const asil = srv.fetchImpl; let bozuk = false;
  srv.fetchImpl = (async (i: any, init: any) => bozuk && (init?.method ?? 'GET') === 'POST' && /ticket/.test(String(i))
    ? new Response(JSON.stringify({ statusCode: 400, code: 'DENEME', message: 'Sunucu reddetti deneme' }), { status: 400, headers: { 'Content-Type': 'application/json' } }) : asil(i, init)) as typeof fetch;
  renderPos(srv, { signedIn: true });
  const cay = await screen.findByRole('button', { name: /^Çay, ₺/ });
  bozuk = true;
  await userEvent.click(cay);
  await wait(3000);
  const css = [...document.querySelectorAll('.MuiSnackbar-root')].map((s) => ({ metin: s.textContent, bottom: getComputedStyle(s).bottom, z: getComputedStyle(s).zIndex, pos: getComputedStyle(s).position }));
  console.log('B6', JSON.stringify(css), 'nav', !!screen.queryByRole('navigation', { name: 'El terminali' }));
});
