/** Kesintide kullanım sınırı olan kampanya: sınır kasalar arasında ortaktır, cihaz tek başına bilemez. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { autoPromo, autoPromotions, terminalOps } from './offline/hub/fiyatOrnekleri';
import { ITEM_CAY, offlineServer, renderPos } from './offlineTestKit';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
const slow = { timeout: 20_000 };
const NEDEN = /Hesap tutarı doğrulanamadı\. Bağlantı gelene kadar ödeme almayın/;


/** Kuralları bağlantı varken öğrenen kasada, internet kesikken satılan ilk Tost (₺60,00). */
async function ilkSatis(usage: { usageLimit: number | null; used: number | null; startsAt?: string; requireCustomer?: boolean; name?: string }) {
  const srv = offlineServer({ replay: true, ops: terminalOps({ autoPromotions: autoPromotions(autoPromo({ scope: 'TICKET', ...usage })) }) });
  renderPos(srv, { signedIn: true });
  const tost = await screen.findByRole('button', { name: /^Tost, ₺/ }, slow);
  await new Promise((r) => setTimeout(r, 300)); // kasa durumu öğrenildi
  srv.net.down = true;
  await userEvent.click(tost);
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, slow);
  return srv;
}

/** Gösterilen tutarı nakit alır; bağlantı gelince sunucuya giden ödemeyi döner. */
async function nakitAl(srv: Awaited<ReturnType<typeof ilkSatis>>, tutar: string) {
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(tutar), slow);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled(), slow);
  expect(screen.queryByText(NEDEN)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
  const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }, slow);
  expect(within(dialog).getByLabelText('Ödenecek tutar')).toHaveTextContent(tutar);
  await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
  await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow);
  srv.net.down = false;
  await waitFor(() => expect(srv.replays.flat().some((o) => o.body.type === 'PAY')).toBe(true), slow);
  return srv.replays.flat().map((o) => o.body).find((b) => b.type === 'PAY')!;
}

it('ortak hakkı olan kampanya kesintide düşer, nakit indirimsiz tutarla alınır', async () => {
  const srv = await ilkSatis({ usageLimit: 1, used: 0 });
  expect(await nakitAl(srv, '₺60,00')).toMatchObject({ amount: 6000, expectedRemaining: 6000 });
}, 60_000);

it('kesintide üye doğrulanamıyorsa özel kampanya adı başka adisyonda görünmez', async () => {
  // Terminalde üye listesi yok. Sunucu kişiye özel kampanyayı ortak sınır ve müşteri şartıyla yollar.
  const srv = await ilkSatis({ usageLimit: 1_000_000_000, used: 0, requireCustomer: true, name: 'Örnek Üye Özel' });
  await screen.findByText('İndirim: bağlantı yokken uygulanmaz', undefined, slow);
  expect(screen.queryAllByText(/Örnek Üye Özel/)).toHaveLength(0);
  expect(await nakitAl(srv, '₺60,00')).toMatchObject({ amount: 6000, expectedRemaining: 6000 });
}, 60_000);

it('yalnız çay için kalan son kampanya hakkı, tostun nakit satışını durdurmaz', async () => {
  const cay = autoPromo({ scope: 'LINE', itemIds: [ITEM_CAY], usageLimit: 1, used: 0 });
  const srv = offlineServer({ replay: true, ops: terminalOps({ autoPromotions: autoPromotions(cay) }) });
  renderPos(srv, { signedIn: true });
  const tost = await screen.findByRole('button', { name: /^Tost, ₺/ }, slow);
  srv.net.down = true;
  await userEvent.click(tost);
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, slow);
  expect(await nakitAl(srv, '₺60,00')).toMatchObject({ amount: 6000, expectedRemaining: 6000 });
}, 60_000);

it('sınırsız kampanya kesintide normal satılır: indirimli tutar alınır', async () => {
  const srv = await ilkSatis({ usageLimit: null, used: null });
  expect(await nakitAl(srv, '₺54,00')).toMatchObject({ amount: 5400, expectedRemaining: 5400 });
}, 60_000);

it('son eşitlemede hakkı dolmuş kampanya indirim yapmaz: indirimsiz tutar alınır', async () => {
  const srv = await ilkSatis({ usageLimit: 1, used: 1 });
  expect(await nakitAl(srv, '₺60,00')).toMatchObject({ amount: 6000, expectedRemaining: 6000 });
}, 60_000);

it('bağlantı varken dolan kullanım sınırı kesintide unutulmaz', async () => {
  // Kasa kuralları açılışta 0/1 okudu; son hak bağlantı varken başka kasada kullanıldı, sonra internet kesildi.
  const last = autoPromo({ scope: 'TICKET', usageLimit: 1, used: 0 });
  const srv = offlineServer({ replay: true, ops: terminalOps({ autoPromotions: autoPromotions(last) }) });
  renderPos(srv, { signedIn: true });
  const tost = await screen.findByRole('button', { name: /^Tost, ₺/ }, slow);
  await screen.findByLabelText('Toplam', undefined, slow);
  last.used = 1; // sunucu bundan sonraki her soruda 1/1 der
  await new Promise((r) => setTimeout(r, 1_000)); // kasanın öğrenmesi için süre
  srv.net.down = true;
  await userEvent.click(tost);
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(/₺(54|60),00/), slow);
  await new Promise((r) => setTimeout(r, 1_000));
  // Kesin tutar (60,00) ya da ödemenin durması kabul; bitmiş indirimle ödeme açmak değil.
  const stopped = !!screen.queryByText(/Hesap tutarı doğrulanamadı/);
  expect(['durdu', '₺60,00']).toContain(stopped ? 'durdu' : screen.getByLabelText('Toplam').textContent);
}, 60_000);

it('başlangıcı geçmiş kampanyanın indirimli tutarı kesintide alınır', async () => {
  const srv = await ilkSatis({ usageLimit: null, used: null, startsAt: '2020-01-01T00:00:00.000Z' });
  expect(await nakitAl(srv, '₺54,00')).toMatchObject({ amount: 5400, expectedRemaining: 5400 });
}, 60_000);
