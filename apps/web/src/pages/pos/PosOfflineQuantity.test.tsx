/**
 * Kesintide kısmi gönderim ve adet farkı (docs/sozlesme/kesinti-islemleri.md, kural 11):
 * mutfağa her ürün bir kez gider, basılmamış adet serbest kalır, basılmış adet düşmez.
 * Kasadan çıkan fiş ile bağlantı gelince sunucuya ulaşan gönderimler birlikte sınanır.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ac, adet, arti, baglan, basimIsareti, dur, ekle, eksi, fisler, kasaUygulamasi, kes, korumaSunucusu, type KorumaSunucusu, kuyruk, mutfaga, opsOf, RET, sil, sunucuGonderimleri, urun } from './kesintiKorumaKit';
import { openLineTools } from './ticketPanelTestTools';

let kasa: ReturnType<typeof kasaUygulamasi>;
let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
  kasa = kasaUygulamasi();
});
afterEach(() => {
  cleanup();
  kasa.kapat();
  sessionStorage.clear();
  localStorage.clear();
});

/** Basım işareti SEND'de ya da artışın kendisinde olabilir. */
const gonderim = async () => (await kuyruk(factory)).filter((e) => e.cmd && (e.cmd.type === 'SEND' || basimIsareti(e.cmd))).length;
async function bas() {
  const once = await act(async () => gonderim());
  await mutfaga();
  await waitFor(async () => expect(await gonderim()).toBe(once + 1));
}
const bosaldi = () => waitFor(async () => expect(await kuyruk(factory)).toEqual([]));

async function kesikte(...urunler: string[]) {
  const srv = korumaSunucusu({ 'm-ayse': opsOf() });
  const view = ac(srv, factory, true);
  await urun('Çay');
  await kes(srv);
  for (const u of urunler) await ekle(u);
  return { srv, view };
}
/** Bağlantı gelince: kuyruk biter, sunucudaki adetler ve gönderimler kasanınkiyle aynıdır, kasa yeniden basmaz. */
async function sunucuda(srv: KorumaSunucusu, adetler: Record<string, number>, gonderimler: Record<string, number>[]) {
  const fis = fisler(kasa);
  expect(fis).toEqual(gonderimler);
  await baglan(srv);
  await bosaldi();
  const t = [...srv.tickets.values()].at(-1)!;
  expect(Object.fromEntries(t.lines.map((l) => [l.name, l.quantity]))).toEqual(adetler);
  expect(sunucuGonderimleri(srv, t.id)).toEqual({
    gonderimler: gonderimler.map((urunler) => ({ urunler, basilan: Object.values(urunler).reduce((a, b) => a + b, 0) })),
    gonderilmemis: {},
  });
  expect(fisler(kasa)).toEqual(fis);
}

describe('kısmi gönderim', () => {
  it('basılmamış kalan serbestçe çıkar, sonraki gönderim yalnız kalanı basar', async () => {
    const { srv } = await kesikte('Çay', 'Çay');
    await bas();
    for (const u of ['Tost', 'Tost', 'Tost']) await ekle(u);
    await eksi('Tost');
    await waitFor(() => expect(adet('Tost')).toBe(2));
    expect(screen.queryByText(RET)).toBeNull();
    await bas();
    expect(adet('Çay')).toBe(2);
    await sunucuda(srv, { Çay: 2, Tost: 2 }, [{ Çay: 2 }, { Tost: 2 }]);
  });

  it('sayfa yenilenince de basılan ile basılmayan ayrı kalır', async () => {
    const { srv, view } = await kesikte('Çay');
    await bas();
    await ekle('Tost');
    await ekle('Çay');
    view.unmount();
    ac(srv, factory, true);
    await waitFor(() => expect([adet('Çay'), adet('Tost')]).toEqual([2, 1]));
    await sil('Tost');
    await waitFor(() => expect(adet('Tost')).toBe(0));
    expect(screen.queryByText(RET)).toBeNull();
    await bas();
    await sil('Çay');
    expect(await screen.findByText(RET)).toBeInTheDocument();
    expect(adet('Çay')).toBe(2);
    await sunucuda(srv, { Çay: 2 }, [{ Çay: 1 }, { Çay: 1 }]);
  });
});

describe('basılmış üründe adet farkı', () => {
  it('ikisi basılmış ürün üçe çıkınca mutfağa yalnız bir adet gider', async () => {
    const { srv } = await kesikte('Çay', 'Çay');
    await bas();
    await arti('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(3));
    await bas();
    await sunucuda(srv, { Çay: 3 }, [{ Çay: 2 }, { Çay: 1 }]);
  });

  it('üçü de basıldıktan sonra ikiye düşürülemez, sunucuya üç adet gider', async () => {
    const { srv } = await kesikte('Çay', 'Çay');
    await bas();
    await arti('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(3));
    await bas();
    await eksi('Çay');
    expect(await screen.findByText(RET)).toBeInTheDocument();
    expect(adet('Çay')).toBe(3);
    await sunucuda(srv, { Çay: 3 }, [{ Çay: 2 }, { Çay: 1 }]);
  });

  it('adet aynı kalsa da basılmış ürünün seçimi değiştirilemez', async () => {
    await kesikte();
    await userEvent.click(await urun('Latte'));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /ekle/i }));
    await waitFor(() => expect(adet('Latte')).toBe(1));
    await bas();
    const once = (await kuyruk(factory)).map((e) => e.opId);
    await openLineTools('Latte');
    await userEvent.click(screen.getByRole('button', { name: 'Latte seçimlerini düzenle' }));
    const duzen = within(await screen.findByRole('dialog'));
    await userEvent.click(duzen.getByRole('radio', { name: /Yulaf/ }));
    await userEvent.click(duzen.getByRole('button', { name: /^Kaydet/ }));
    expect(await screen.findByText(RET)).toBeInTheDocument();
    expect((await kuyruk(factory)).map((e) => e.opId)).toEqual(once);
    expect(fisler(kasa)).toEqual([{ Latte: 1 }]);
  });

  it('basılmamış artış geri alınabilir, basılmış adet yine düşmez', async () => {
    const { srv } = await kesikte('Çay', 'Çay');
    await bas();
    await arti('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(3));
    await eksi('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(2));
    expect(screen.queryByText(RET)).toBeNull();
    await eksi('Çay');
    expect(await screen.findByText(RET)).toBeInTheDocument();
    expect(adet('Çay')).toBe(2);
    await sunucuda(srv, { Çay: 2 }, [{ Çay: 2 }]);
    // Sunucu gönderilmiş ürünün adedini düşürmez: geri alınan artış oraya "3, sonra 2" diye giderse çakışma olur.
    const adetler = srv.applied.filter((c) => c.type === 'SET_QUANTITY').map((c) => c.quantity);
    expect(adetler).toEqual([...adetler].sort((a, b) => a - b));
  });

  /** İki çay internet varken mutfağa gitti; sonra bağlantı kesildi. */
  async function sunucudaGonderilmis() {
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    ac(srv, factory, true);
    await ekle('Çay');
    await ekle('Çay');
    await waitFor(() => expect(srv.applied).toHaveLength(2));
    const [id, t] = [...srv.tickets.entries()][0];
    srv.tickets.set(id, { ...t, version: t.version + 1, lines: t.lines.map((l) => ({ ...l, sent: true })) });
    await ekle('Tost'); // güncel hal bu komutla iner
    await bosaldi();
    // Yeni tost Sepet'te kalabilir. Gönderilmiş çaya Tümü üzerinden ulaş.
    await userEvent.click(await screen.findByRole('tab', { name: 'Tümü' }));
    await screen.findByRole('button', { name: /^Çay, 2 adet.*kayda geçti/ });
    await kes(srv);
    return srv;
  }

  it('internet varken gönderilmiş ürün kesintide artırılınca yalnız artış basılır', async () => {
    await sunucudaGonderilmis();
    await arti('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(3));
    await bas();
    expect(fisler(kasa)).toEqual([{ Çay: 1 }]);
  });

  it('internet varken gönderilmiş ürünün notu kesintide değişince sipariş yeniden basılmaz', async () => {
    await sunucudaGonderilmis();
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay notu' }));
    const pencere = within(await screen.findByRole('dialog'));
    await userEvent.type(pencere.getAllByRole('textbox')[0], 'demli');
    await userEvent.click(pencere.getAllByRole('button', { name: /Kaydet/ })[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const dugme = screen.queryByRole('button', { name: /^Mutfağa gönder/ }) as HTMLButtonElement | null;
    if (dugme && !dugme.disabled) await userEvent.click(dugme);
    await dur();
    // Not değişikliği bildirilebilir; iki çay yeniden sipariş edilemez.
    const siparis = kasa.isler.filter((j) => !/değiş/i.test(JSON.stringify(j.document).toLocaleLowerCase('tr')));
    expect(siparis.reduce((n, j) => n + (j.qty ?? 0), 0)).toBe(0);
  });
});
