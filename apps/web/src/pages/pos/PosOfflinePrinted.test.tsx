/**
 * Kesintide mutfağa basılmış ürün izsiz çıkarılamaz (docs/sozlesme/kesinti-islemleri.md,
 * kural 11). Kasiyerin adedi azaltabildiği her yol denenir; ekrandaki adet, kalıcı
 * kuyruk ve bağlantı gelince sunucuya ulaşan adisyon birlikte sınanır.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ac, adet, baglan, ekle, eksi, genisPaket, kasaUygulamasi, kes, korumaSunucusu, type KorumaSunucusu, kuyruk, mutfaga, opsOf, pinSaklanmadi, RET, satirlar, sil, arti, urun, yazdirmaPaketi } from './kesintiKorumaKit';
import { saveKit } from './offline/localPrint';
import { HubLink } from './offline/hub/link';
import { openLineTools } from './ticketPanelTestTools';

const AZALTAN = ['REMOVE_LINE', 'VOID_LINE', 'WASTE_LINE', 'DISCARD', 'CANCEL_TICKET'];

let kasa: ReturnType<typeof kasaUygulamasi>;
let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
  kasa = kasaUygulamasi();
});
afterEach(() => {
  cleanup();
  kasa.kapat();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

async function bas() {
  await mutfaga();
  expect(await screen.findByText(/^Mutfak fişi kasadan basıldı/)).toBeInTheDocument();
  await waitFor(async () => expect((await kuyruk(factory)).some((e) => e.cmd?.type === 'SEND')).toBe(true));
}
/** Kesintide açılmış adisyon: verilen ürünler eklenir ve kasadan basılır. */
async function basilmis(urunler: string[] = ['Çay'], srv: KorumaSunucusu = korumaSunucusu({ 'm-ayse': opsOf() })) {
  const view = ac(srv, factory, true);
  await urun('Çay');
  await kes(srv);
  for (const u of urunler) await ekle(u);
  await bas();
  return { srv, view };
}

async function temizle() {
  await userEvent.click(await screen.findByRole('button', { name: 'Sepet araçları' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Temizle' }));
  // Onay sorulabilir ya da işlem sorulmadan reddedilebilir.
  const onay = await waitFor(() => {
    const d = screen.queryByRole('dialog', { name: 'Adisyon temizlensin mi?' });
    expect(d ?? screen.queryByText(RET)).not.toBeNull();
    return d;
  });
  if (onay) await userEvent.click(within(onay).getByRole('button', { name: 'Temizle' }));
}

/** Ret görünür, ürün ekranda ve kuyrukta aynı adetle durur; bağlantı gelince sunucuya da öyle ulaşır. */
async function korundu(srv: KorumaSunucusu, ad: string, n: number) {
  expect(await screen.findByText(RET)).toBeInTheDocument();
  // Ret düzenleme penceresinin içinde de söylenebilir; pencere açıkken arkadaki liste okunmaz.
  for (let i = 0; i < 3 && screen.queryByRole('dialog'); i++) await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(adet(ad)).toBe(n));
  const id = genisPaket.items.find((i) => i.name === ad)!.id;
  const q = await kuyruk(factory);
  expect(q.some((e) => e.cmd?.type === 'ADD_ITEM' && e.cmd.menuItemId === id)).toBe(true);
  expect(q.some((e) => e.cmd?.type === 'SEND')).toBe(true);
  expect(q.filter((e) => AZALTAN.includes(e.cmd?.type ?? ''))).toEqual([]);
  expect(srv.applied).toEqual([]);
  await pinSaklanmadi(factory);
}
async function sunucuda(srv: KorumaSunucusu, beklenen: [string, number][]) {
  await baglan(srv);
  await waitFor(() => expect([...srv.tickets.values()][0]?.lines.map((l) => [l.name, l.quantity])).toEqual(beklenen));
  await waitFor(() => expect(srv.applied.some((c) => c.type === 'SEND')).toBe(true));
  expect(srv.applied.filter((c) => AZALTAN.includes(c.type))).toEqual([]);
}

describe('kesintide mutfağa basılmış ürün', () => {
  it('kalem silme düğmesiyle çıkarılamaz; bağlantı gelince ürün ve gönderim sunucuya ulaşır', async () => {
    const { srv } = await basilmis();
    expect(kasa.isler).toHaveLength(1);
    await sil('Çay');
    await korundu(srv, 'Çay', 1);
    await sunucuda(srv, [['Çay', 1]]);
  });

  it('eksi düğmesiyle sıfıra indirilemez', async () => {
    const { srv } = await basilmis();
    await eksi('Çay');
    await korundu(srv, 'Çay', 1);
  });

  it('iki adedi de basılmışsa eksi düğmesi bire indiremez', async () => {
    const { srv } = await basilmis(['Çay', 'Çay']);
    await eksi('Çay');
    await korundu(srv, 'Çay', 2);
    expect((await kuyruk(factory)).filter((e) => e.cmd?.type === 'SET_QUANTITY')).toEqual([]);
    await sunucuda(srv, [['Çay', 2]]);
  });

  it('sonradan artırılıp ikinci fişle basılan adet de düşürülemez', async () => {
    const { srv } = await basilmis();
    await arti('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(2));
    await mutfaga();
    await waitFor(async () => expect((await kuyruk(factory)).filter((e) => e.cmd?.type === 'SEND')).toHaveLength(2));
    expect(kasa.isler).toHaveLength(2);
    const once = (await kuyruk(factory)).length;
    await eksi('Çay');
    await korundu(srv, 'Çay', 2);
    expect(await kuyruk(factory)).toHaveLength(once);
  });

  it('klavyede Delete ve eksi tuşu da reddedilir', async () => {
    const { srv } = await basilmis();
    const satir = satirlar('Çay')[0];
    if (!/\(seçili\)/.test(satir.getAttribute('aria-label')!)) await userEvent.click(satir);
    await userEvent.keyboard('{Delete}');
    await korundu(srv, 'Çay', 1);
    await userEvent.keyboard('-');
    await korundu(srv, 'Çay', 1);
  });

  it('Temizle kesintide açılmış adisyonu düşüremez', async () => {
    const { srv } = await basilmis(['Çay', 'Tost']);
    await temizle();
    await korundu(srv, 'Çay', 1);
    expect(adet('Tost')).toBe(1);
    await sunucuda(srv, [['Çay', 1], ['Tost', 1]]);
  });

  it('Temizle, internet varken açılmış adisyonda da kesintide basılan ürünü çıkaramaz', async () => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    ac(srv, factory, true);
    await ekle('Tost');
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await waitFor(async () => expect(await kuyruk(factory)).toEqual([]));
    await kes(srv);
    await ekle('Çay');
    await bas();
    srv.applied.length = 0;
    await temizle();
    await korundu(srv, 'Çay', 1);
    expect(adet('Tost')).toBe(1);
  });

  it('işlem ayarı hiç alınamamışken de (eski sunucu, ilk açılış) korunur', async () => {
    const { srv } = await basilmis(['Çay'], korumaSunucusu());
    await sil('Çay');
    await korundu(srv, 'Çay', 1);
  });

  it('kalem işlemleri, çift dokunuş ve adisyon iptali yoluyla da çıkmaz', async () => {
    const { srv } = await basilmis(['Çay'], korumaSunucusu({ 'm-ayse': opsOf({ local: { LINE_VOID: [{ membershipId: 'm-ali', name: 'Ali Demir' }] } }) }));
    /** Açık düğmeye sonuna kadar basılır; kapalıysa zaten yapılamıyordur. */
    const dene = async (menuAd: RegExp, islem: RegExp) => {
      const dugme = screen.queryByRole('button', { name: menuAd });
      if (dugme) await userEvent.click(dugme);
      const item = screen.queryAllByRole('menuitem', { name: islem })[0];
      if (item && !(item as HTMLButtonElement).disabled) await userEvent.click(item);
      await onayla();
    };
    const onayla = async () => {
      const sebep = screen.queryAllByRole('radio', { name: /Müşteri/ })[0];
      if (sebep) await userEvent.click(sebep);
      const evet = screen.queryAllByRole('button', { name: /^(İptal et · |Adisyonu iptal et$)/ }).at(-1);
      if (evet && !(evet as HTMLButtonElement).disabled) await userEvent.click(evet);
      expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).toBeNull();
      for (let i = 0; i < 3 && screen.queryByRole('dialog'); i++) await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    await openLineTools('Çay');
    await dene(/^Çay işlemleri$/, /^(Çıkar|İptal)/);
    expect(adet('Çay')).toBe(1);
    await userEvent.dblClick(satirlar('Çay')[0]);
    await onayla();
    expect(adet('Çay')).toBe(1);
    await dene(/^Adisyon işlemleri$/, /^Adisyonu iptal et/);
    expect(adet('Çay')).toBe(1);
    expect((await kuyruk(factory)).map((e) => e.cmd?.type ?? e.kind)).toEqual(['OPEN', 'ADD_ITEM', 'SEND']);
    expect(srv.istekler.filter((r) => r.kesikken && r.body?.approval)).toEqual([]);
  });

  it('tartılan ürünün basılmış miktarı düşürülemez', async () => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    ac(srv, factory, true);
    await urun('Çay');
    await kes(srv);
    await userEvent.click(await urun('Peynir'));
    const tart = async (kg: string) => {
      const alan = await screen.findByLabelText('Miktar (kg)');
      await userEvent.clear(alan);
      await userEvent.type(alan, `${kg}{Enter}`);
    };
    await tart('2');
    await waitFor(() => expect(satirlar('Peynir')).toHaveLength(1));
    await bas();
    await userEvent.click(screen.getByRole('button', { name: /^Peynir miktarını düzenle/ }));
    await tart('1');
    await korundu(srv, 'Peynir', 2);
    expect((await kuyruk(factory)).filter((e) => e.cmd?.type === 'SET_QUANTITY')).toEqual([]);
  });

  it('seçenekli üründe basılmış adet düzenleme penceresinden düşürülemez', async () => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    ac(srv, factory, true);
    await urun('Çay');
    await kes(srv);
    await userEvent.click(await urun('Latte'));
    const pencere = within(await screen.findByRole('dialog'));
    await userEvent.click(pencere.getByRole('button', { name: /artır/ }));
    await userEvent.click(pencere.getByRole('button', { name: /ekle/i }));
    await waitFor(() => expect(adet('Latte')).toBe(2));
    await bas();
    await openLineTools('Latte');
    await userEvent.click(screen.getByRole('button', { name: 'Latte seçimlerini düzenle' }));
    const duzen = await screen.findByRole('dialog');
    await userEvent.click(within(duzen).getByRole('button', { name: /azalt/ }));
    await userEvent.click(within(duzen).getByRole('button', { name: /Kaydet|Güncelle/ }));
    await korundu(srv, 'Latte', 2);
    expect((await kuyruk(factory)).filter((e) => e.cmd?.type === 'UPDATE_LINE')).toEqual([]);
  });

  it('sayfa yenilenince koruma sürer', async () => {
    const { srv, view } = await basilmis();
    view.unmount();
    ac(srv, factory, true);
    await waitFor(() => expect(adet('Çay')).toBe(1));
    await sil('Çay');
    await korundu(srv, 'Çay', 1);
    await eksi('Çay');
    await korundu(srv, 'Çay', 1);
    expect(kasa.isler).toHaveLength(1);
  });

  it('bir adedi basılmış, bir adedi basılmamış üründe yalnız basılmamış adet çıkar', async () => {
    const { srv } = await basilmis();
    await ekle('Çay');
    expect(adet('Çay')).toBe(2);
    await eksi('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(1));
    await eksi('Çay');
    expect(await screen.findByText(RET)).toBeInTheDocument();
    expect(adet('Çay')).toBe(1);
    await sunucuda(srv, [['Çay', 1]]);
  });

  it('bir adedi basılmış ürünün satırını silmek basılmış adedi düşürmez', async () => {
    const { srv } = await basilmis();
    await ekle('Çay');
    await sil('Çay');
    // Ret hemen gelebilir ya da önce yalnız basılmamış adet düşebilir.
    await waitFor(() => expect(!!screen.queryByText(RET) || adet('Çay') < 2).toBe(true));
    expect(adet('Çay')).toBeGreaterThanOrEqual(1);
    if (!screen.queryByText(RET)) await sil('Çay');
    expect(await screen.findByText(RET)).toBeInTheDocument();
    expect(adet('Çay')).toBeGreaterThanOrEqual(1);
    const kalan = adet('Çay');
    await sunucuda(srv, [['Çay', kalan]]);
  });

  it('henüz basılmamış ürün basılmış ürünün yanında serbestçe çıkarılır', async () => {
    const { srv } = await basilmis();
    await ekle('Tost');
    await sil('Tost');
    await waitFor(() => expect(adet('Tost')).toBe(0));
    await ekle('Tost');
    await eksi('Tost');
    await waitFor(() => expect(adet('Tost')).toBe(0));
    expect(screen.queryByText(RET)).toBeNull();
    expect(adet('Çay')).toBe(1);
    expect((await kuyruk(factory)).map((e) => e.cmd?.type ?? e.kind)).toEqual(['OPEN', 'ADD_ITEM', 'SEND']);
    await sunucuda(srv, [['Çay', 1]]);
  });

  it('hiç basılmamış adisyon Temizle ile düşer', async () => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    ac(srv, factory, true);
    await urun('Çay');
    await kes(srv);
    await ekle('Çay');
    await temizle();
    await waitFor(() => expect(adet('Çay')).toBe(0));
    await waitFor(async () => expect(await kuyruk(factory)).toEqual([]));
  });

  it('fişi basılamamış ürün basılmış sayılmaz, çıkarılabilir', async () => {
    kasa.basar = false;
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    ac(srv, factory, true);
    await urun('Çay');
    await kes(srv);
    await ekle('Çay');
    await mutfaga();
    expect(await screen.findByText(/Mutfak fişi basılamadı/)).toBeInTheDocument();
    await sil('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(0));
    expect(screen.queryByText(RET)).toBeNull();
  });

  it('ikinci kasada fişi ana kasaya bastırılan ürün de çıkarılamaz', async () => {
    // Bu cihazın yazıcısı yok: gönderim işaretsiz yazılır, fişi ana kasa basar.
    vi.spyOn(HubLink.prototype, 'route', 'get').mockReturnValue('hub');
    kasa.basar = false;
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    ac(srv, factory, true);
    await urun('Çay');
    await kes(srv);
    await ekle('Çay');
    await mutfaga();
    expect(await screen.findByText(/Ana kasadan baskı onayı bekleniyor/)).toBeVisible();
    expect(screen.queryByText(/^Mutfak fişi kasadan basıldı/)).toBeNull();
    await waitFor(async () => expect((await kuyruk(factory)).some((e) => e.cmd?.type === 'SEND')).toBe(true));
    await sil('Çay');
    await korundu(srv, 'Çay', 1);
  });
});

describe('kesintide mutfak yazıcılarının sonucu', () => {
  const durumlar = [
    ['yalnız fırın', 1],
    ['fırın ve bar', 2],
    ['yazıcı yok', 0],
  ] as const;

  async function hazirla(adet: number) {
    const srv = korumaSunucusu({ 'm-ayse': opsOf({ autoPromotions: { timezone: 'Europe/Istanbul', items: [] } }) });
    ac(srv, factory, true);
    await urun('Çay');
    await kes(srv);
    await ekle('Çay');
    const kit = structuredClone(yazdirmaPaketi);
    kit.stations.push({ id: 'b', name: 'Bar' });
    kit.fallback.push({ stationId: 'b', printerIds: ['bar'] });
    if (adet === 2) kit.printers.push({ ...kit.printers[0], id: 'bar', name: 'Bar', stationId: 'b' });
    if (!adet) kit.printers = [];
    saveKit(kit);
  }

  it.each(durumlar)('gönderimde eksik istasyonu başarı saymaz (%s)', async (_, adet) => {
    await hazirla(adet);
    await mutfaga();
    if (adet === 2) {
      expect(await screen.findByText(/^Mutfak fişi kasadan basıldı/)).toBeVisible();
    } else {
      expect(await screen.findByText(/Bar.*Mutfak fişi bu kasada basılamadı/)).toBeVisible();
      expect(screen.queryByText(/^Mutfak fişi kasadan basıldı/)).toBeNull();
    }
    expect(kasa.isler).toHaveLength(adet);
  });

  it.each(durumlar)('nakitte tek ödeme ve yalnız basılan fişlerin işaretleri saklanır (%s)', async (_, adet) => {
    await hazirla(adet);
    const cash = await screen.findByRole('button', { name: 'Nakit ile öde' });
    await waitFor(() => expect(cash).toBeEnabled(), { timeout: 5000 });
    await userEvent.click(cash);
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    const payments = async () => (await kuyruk(factory)).filter(e => e.cmd?.type === 'PAY');
    await waitFor(async () => expect(await payments()).toHaveLength(1), { timeout: 8000 });
    if (adet < 2) expect(await screen.findByText(/Bar.*Mutfak fişi bu kasada basılamadı/)).toBeVisible();
    else expect(screen.queryByText(/Mutfak fişi bu kasada basılamadı/)).toBeNull();
    const rows = await payments();
    expect(rows).toHaveLength(1);
    const payment = rows[0].cmd;
    if (payment?.type !== 'PAY') throw new Error('Ödeme kaydı bulunamadı');
    expect(kasa.isler).toHaveLength(adet);
    expect(payment.localPrinted ?? []).toHaveLength(adet);
  });
});
