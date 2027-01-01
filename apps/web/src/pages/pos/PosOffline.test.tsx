/**
 * POS-10a: satış ekranında çevrimdışı çalışma (docs/pos-cevrimdisi.md):
 * kalıcı kuyruk ve "Kuyrukta" rozeti, bağlantı göstergesi, son bilinen
 * hallerle açılış, çevrimdışı PIN, çakışma ekranı, deneme kipi, kesikken
 * kapalı işlemler ve eşleme kaldırma.
 */
import { openLineTools } from './ticketPanelTestTools';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { POS_PACKAGE_KEY, POS_TERMINAL_KEY, writeCachedPackage } from '../../lib/posTerminal';
import * as pinRecords from './offline/offlinePin';
import { scanBarcode } from '../../test/scanBarcode';
import { createPosDb } from './offline/idb';
import { type Json, offlineServer, renderPos, pkg, terminalOps } from './offlineTestKit';
import type { Ticket } from '../../lib/pos';
import { KIT_KEY } from './offline/localPrint';
import { TILL_KEY } from './offline/tillPrint';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

const indicator = (re: RegExp) => screen.findByRole('button', { name: re });
const lineList = () => screen.getByRole('list', { name: 'Kalemler' });
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

it('yerel paket satışı nakit açık olsa bile eşitlemeyi bekler', async () => {
  const srv = offlineServer({ replay: true, allowCash: true, drawerOpen: true });
  srv.menu = { ...pkg, items: pkg.items.map(item => ({ ...item, isPackage: true })) };
  renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  srv.net.down = true;
  await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
  await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/);
  expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
  await userEvent.keyboard('{F8}');
  expect(screen.getAllByText(/Paket satışı için bağlantıyı/).length).toBeGreaterThan(0);
  expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull();
  expect(srv.applied).toHaveLength(0);
});

describe('çevrimdışı satış (POS-10a)', () => {
  it('kesikken eklenen ürün "Kuyrukta" rozetiyle kalır, ödeme (nakit kapalıyken) "İnternet gerekli" der; bağlantı gelince aynı clientOpId ile bir kez gönderilir', async () => {
    // İşletme ayarı: çevrimdışı nakit kapalı (POS-10b varsayılanı açık; bkz. PosOfflinePayment.test.tsx).
    const srv = offlineServer({ replay: true, allowCash: false });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    expect(await indicator(/^Bağlantı: (Çevrimiçi|Bağlantı zayıf)/)).toBeInTheDocument();

    srv.net.down = true; // Wi-Fi var, internet yok
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /^Çay, 2 adet, ₺30,00, kuyrukta/ })).toBeInTheDocument();
    expect(within(lineList()).getAllByText('Kuyrukta')).toHaveLength(2);
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺90,00');
    expect(await screen.findByRole('heading', { name: 'Adisyon Ç-1' })).toBeInTheDocument();
    // Ödeme bu sürümde yalnız çevrimiçi: düğme kapalı, nedeni yazılı; F8 de açıklama gösterir.
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent('İnternet gerekli: ödeme bağlantı gelince alınır.');
    await userEvent.keyboard('{F8}');
    expect(await screen.findAllByText(/İnternet gerekli: ödeme bağlantı gelince alınır/)).not.toHaveLength(0);
    // POS-5 ödeme ekranı (bölme, kalem, diğer yöntemler) da kesikken kapalı; F7 nedenini söyler, ekran açılmaz.
    expect(screen.getByRole('button', { name: 'Ödeme ekranı' })).toBeDisabled();
    await userEvent.keyboard('{F7}');
    expect(screen.queryByRole('dialog', { name: /Ödeme/ })).not.toBeInTheDocument();

    // Eskiden ~5 sn sonra "Sunucuya ulaşılamadı" ile siliniyordu: artık kalır.
    await wait(400);
    expect(within(lineList()).getByRole('button', { name: /^Tost, 1 adet, ₺60,00, kuyrukta/ })).toBeInTheDocument();
    expect(srv.applied).toHaveLength(0);

    srv.net.down = false;
    // Bildirim 5 sn görünür; aradaki denetimler yavaş makinede bundan uzun sürebilir. Göründüğü an yakalanır.
    const arrived = await screen.findByText(/^Ç-1 → #\d+: çevrimdışı açılan adisyon sunucuya ulaştı\.$/).then((el) => el.textContent);
    await waitFor(() => expect(within(lineList()).queryAllByText('Kuyrukta')).toHaveLength(0));
    expect(await indicator(/^Bağlantı: (Çevrimiçi|Bağlantı zayıf)\. /)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺90,00'));
    // Toplu uç: açılış + üç ekleme sırayla; her clientOpId sunucuya bir kez ulaştı.
    expect(srv.replays).toHaveLength(1);
    expect(srv.replays[0].map((o) => o.kind)).toEqual(['OPEN', 'COMMAND', 'COMMAND', 'COMMAND']);
    expect(srv.opens[0]).toMatchObject({ offline: true, tempNumber: 1 });
    expect(srv.opens[0].clientAt).toMatch(/^\d{4}-/);
    const ids = srv.applied.map((c) => c.clientOpId);
    expect(new Set(ids).size).toBe(3);
    expect(srv.applied.every((c) => c.offline === true && c.clientAt)).toBe(true);
    const t = [...srv.tickets.values()][0];
    expect(t.lines.map((l) => [l.name, l.quantity])).toEqual([
      ['Çay', 2],
      ['Tost', 1],
    ]);
    expect(arrived).toBe(`Ç-1 → #${t.number}: çevrimdışı açılan adisyon sunucuya ulaştı.`);
    expect(screen.getByRole('heading', { name: `Adisyon #${t.number}` })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    // Kesinti raporu sunucuya gider.
    await waitFor(() => expect(srv.reports).toHaveLength(1));
    expect(srv.reports[0]).toMatchObject({ test: false, queued: 4, sent: 4, conflicts: 0 });
  });

  it.each([502, 503, 504])('sadece menü %i dönerse eski fiyatlar onaydan önce kullanılamaz', async status => {
    const srv = offlineServer();
    const fetch = srv.fetchImpl;
    srv.fetchImpl = async (url, init) => String(url).includes('/pos/menu/terminal')
      ? new Response('{}', { status }) : fetch(url, init);
    localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify(pkg));
    renderPos(srv, { signedIn: true });
    expect(await screen.findByRole('button', { name: 'Eski fiyatları incele' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Çay, ₺/ })).toBeNull();
  });

  it('kesikken eklenen ürün, gösterilen fiyatın alındığı anı da gönderir; internet varken göndermez', async () => {
    const srv = offlineServer({ replay: true });
    const pricedAt = '2026-06-10T09:00:00.000Z';
    srv.menu = { ...pkg, pricedAt };
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    expect(srv.applied[0]).not.toHaveProperty('pricedAt');
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    await within(lineList()).findByRole('button', { name: /^Tost, 1 adet, ₺60,00, kuyrukta/ });
    // Kesinti sürerken kur değişti, yeni paket yeni fiyatla geldi: kuyruktaki ürünün anı değişmez.
    srv.menu = { ...pkg, version: 'v2', pricedAt: '2026-06-10T10:00:00.000Z' };
    srv.net.down = false;
    await waitFor(() => expect(srv.applied).toHaveLength(2));
    expect(srv.applied[1]).toMatchObject({ offline: true, pricedAt });
  });

  it('kesintide okutulan biniş kartı kuyruğa girmez', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 1 işlem/)).toBeInTheDocument();
    await act(async () => scanBarcode('M1DESMARAIS/LUC       EABC123 YULFRAAC 0834 326J001A0025 100'));
    expect(await screen.findByText(/ürün olarak eklenmez/)).toBeVisible();
    srv.net.down = false;
    await waitFor(() => expect(srv.applied).toHaveLength(2));
    expect(JSON.stringify(srv.applied)).not.toContain('DESMARAIS');
  });

  it('güncelleme sonrası kesintide eski fiyat yalnız onaylanan türde açılır ve tekrar bağlanınca doğrulanır', async () => {
    const srv = offlineServer({ replay: true });
    const factory = new IDBFactory();
    const first = renderPos(srv, { signedIn: true, factory });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/);
    first.unmount();
    writeCachedPackage(null);
    localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify({ ...pkg, items: pkg.items.map(i => i.name === 'Çay' ? { ...i, price: 1200 } : i) }));
    renderPos(srv, { signedIn: true, factory });
    const review = await screen.findByRole('button', { name: 'Eski fiyatları incele' });
    expect(await screen.findByText(/Bekleyen ürünler fiyat onayından sonra/)).toBeVisible();
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('—');
    expect(screen.queryByRole('button', { name: /^Tost, ₺/ })).toBeNull();
    await userEvent.click(review);
    const dialog = await screen.findByRole('dialog', { name: 'Eski fiyatları incele' });
    expect(dialog).toHaveTextContent('Çay');
    expect(dialog).toHaveTextContent('₺12,00');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    expect(screen.queryByRole('button', { name: /^Tost, ₺/ })).toBeNull();
    await userEvent.click(review);
    await userEvent.click(await screen.findByRole('button', { name: 'Hızlı satış fiyatlarını doğruluyorum' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Tost, ₺/ }));
    expect(await screen.findByText(/Fiyatlar güncel olmayabilir/)).toBeVisible();
    await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 3 işlem/);
    srv.net.down = false;
    await waitFor(() => expect(srv.applied).toHaveLength(2));
    expect(await screen.findByRole('button', { name: /^Çay, ₺15,00/ })).toBeVisible();
    await waitFor(() => expect(screen.queryByText(/Fiyatlar güncel olmayabilir/)).toBeNull());
    expect(srv.opens).toHaveLength(1);
  });

  it('sayfa kesikken yenilenince ekran son bilinen hallerle açılır ve kuyruktaki ürünler yeniden görünür; bağlantı gelince gönderilir (toplu uç yoksa tek tek)', async () => {
    const srv = offlineServer({ replay: false });
    const factory = new IDBFactory();
    const first = renderPos(srv, { signedIn: true, factory });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/)).toBeInTheDocument();
    first.unmount();

    // Yeniden açılış: terminal bilgisi, paket ve kuyruk cihazdan; hata ekranı yok.
    renderPos(srv, { signedIn: true, factory });
    expect(await screen.findByRole('heading', { name: 'Kasa 1' })).toHaveAttribute('title', 'Kadıköy · Kasa 1');
    expect(screen.queryByText('Satış ekranı açılamadı')).not.toBeInTheDocument();
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /^Çay, 1 adet, ₺15,00, kuyrukta/ })).toBeInTheDocument();
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/)).toBeInTheDocument();

    srv.net.down = false;
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    expect(srv.opens).toHaveLength(1);
    await waitFor(() => expect(within(lineList()).queryAllByText('Kuyrukta')).toHaveLength(0));
  });

  it('telefonda kesintide kapalı Gönder düğmesinin nedeni yazar; bildirim alt çubuğun üstünde durur', async () => {
    const srv = offlineServer({ replay: true, layout: 'PHONE' });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: this.tagName === 'NAV' ? 69.4 : 0, width: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) };
    });
    try {
      renderPos(srv, { signedIn: true });
      const send = await screen.findByRole('button', { name: 'Gönder' });
      const reason = 'Bağlantı yok. Siparişi bağlantı gelince gönderebilirsiniz.';
      expect(screen.queryByText(reason)).not.toBeInTheDocument();
      srv.net.down = true;
      await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
      expect(await screen.findByText(reason)).toBeVisible();
      expect(send).toBeDisabled();
      expect(send).toHaveAccessibleDescription(reason);

      await waitFor(() => expect(document.querySelector('.MuiSnackbar-root')).toBeInTheDocument());
      expect(getComputedStyle(document.querySelector('.MuiSnackbar-root')!).bottom).toContain('var(--pos-sale-bar');
      expect(document.documentElement.style.getPropertyValue('--pos-sale-bar')).toBe('70px');
      cleanup();
      expect(document.documentElement.style.getPropertyValue('--pos-sale-bar')).toBe('');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('mutfak fişi kasadan basılabiliyorsa "bağlantı gelince gönderebilirsiniz" yazmaz', async () => {
    const srv = offlineServer({ replay: true, layout: 'PHONE' });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: 'Gönder' });
    localStorage.setItem(KIT_KEY, JSON.stringify({ version: 1, printers: [] }));
    localStorage.setItem(TILL_KEY, JSON.stringify({ at: Date.now() }));
    srv.net.down = true;
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await userEvent.click(await screen.findByRole('button', { name: /^Adisyon/ }));
    expect(await screen.findByRole('button', { name: 'Mutfağa gönder (kasadan basılır)' })).toBeEnabled();
    expect(screen.queryByText('Bağlantı yok. Siparişi bağlantı gelince gönderebilirsiniz.')).not.toBeInTheDocument();
  });

  it('sayfa yenilenince sunucudaki yarım hızlı satış geri gelir; bu arada kapandıysa, masaya, pakete ya da başka kasaya aitse gelmez', async () => {
    const srv = offlineServer({ replay: true });
    const factory = new IDBFactory();
    renderPos(srv, { signedIn: true, factory });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const [open] = [...srv.tickets.values()];
    const key = 'ik.pos.active.term-1';
    await waitFor(() => expect(sessionStorage.getItem(key)).toBe(open.id));
    cleanup();

    renderPos(srv, { signedIn: true, factory });
    expect(await screen.findByRole('heading', { name: `Adisyon #${open.number}` })).toBeInTheDocument();
    cleanup();

    for (const change of [{ status: 'PAID' }, { status: 'MERGED' }, { tableId: 'tb-1', tableName: 'Masa 1' }, { orderType: 'DELIVERY' }, { waiterMembershipId: null }, { terminalName: 'Kasa 2' }] as Partial<Ticket>[]) {
      srv.tickets.set(open.id, { ...srv.tickets.get(open.id)!, status: 'OPEN', tableId: null, orderType: 'TAKEAWAY', waiterMembershipId: 'm-ayse', terminalName: 'Kasa 1', version: 50, ...change });
      sessionStorage.setItem(key, open.id);
      renderPos(srv, { signedIn: true, factory });
      await screen.findByRole('button', { name: /^Çay, ₺/ });
      await waitFor(() => expect(sessionStorage.getItem(key), JSON.stringify(change)).toBeNull());
      expect(screen.queryByRole('heading', { name: new RegExp(`#${open.number}`) }), JSON.stringify(change)).not.toBeInTheDocument();
      cleanup();
    }
  });

  it('çevrimdışı PIN: internet varken giren personel kesikken cihazdaki kayıtla girer; yanlış PIN kalan hakkı söyler; hiç girmemiş personele açıklama', async () => {
    const srv = offlineServer();
    const factory = new IDBFactory();
    renderPos(srv, { factory });
    await userEvent.click(await screen.findByRole('button', { name: 'Ayşe Yılmaz' }));
    await userEvent.keyboard('1234{Enter}');
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    // Kayıt arka planda: düz PIN yok.
    const db = createPosDb(factory);
    await waitFor(async () => expect(await db.count('pins')).toBe(1));
    expect(JSON.stringify(await db.getAll('pins'))).not.toMatch(/1234|pss_ayse/);

    const read = pinRecords.offlineAvailability;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const delayed = vi.spyOn(pinRecords, 'offlineAvailability').mockImplementation(async (...args) => {
      await gate;
      return read(...args);
    });
    try {
      srv.net.down = true;
      await userEvent.click(screen.getByRole('button', { name: 'Ekranı kilitle' }));
      expect(await screen.findByText(/Sunucuya ulaşılamıyor; yalnız bu cihazda daha önce/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Ayşe Yılmaz, çevrimdışı giremez/ })).toBeNull();
      expect(screen.getByRole('list', { name: 'Personel' })).toHaveAttribute('aria-busy', 'true');
    } finally {
      delayed.mockRestore();
      release();
    }
    expect(await screen.findByRole('button', { name: 'Ayşe Yılmaz, çevrimdışı girebilir' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Ali Demir, çevrimdışı giremez/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Ali Demir/ }));
    expect(screen.getByText('Bu cihazda çevrimdışı giriş için önce internet varken bir kez PIN ile giriş yapılmalı.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Personel seçimine dön' }));

    await userEvent.click(screen.getByRole('button', { name: /^Ayşe Yılmaz/ }));
    await userEvent.keyboard('9999{Enter}');
    expect(await screen.findByText('PIN hatalı. 4 deneme hakkınız kaldı.')).toBeInTheDocument();
    await userEvent.keyboard('1234{Enter}');
    expect(await screen.findByRole('button', { name: /^Çay, ₺/ })).toBeInTheDocument();
    expect(await indicator(/^Bağlantı: Çevrimdışı/)).toBeInTheDocument();
    expect(srv.opens).toHaveLength(0);
  });

  it('çakışma ekranı: kuyruktaki ürünün adisyonu başka cihazda kapandıysa ne olduğu ve seçenekler gösterilir; "yeni adisyona aktar" ürünü kaybetmez', async () => {
    const srv = offlineServer({ replay: true });
    const pricedAt = '2026-06-10T09:00:00.000Z';
    srv.menu = { ...pkg, pricedAt };
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const first = [...srv.tickets.values()][0];

    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 1 işlem/)).toBeInTheDocument();
    srv.close(first.id); // başka kasada ödendi
    srv.net.down = false;

    expect(await indicator(/1 çakışma/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Çakışma: 1 işlem gönderilemedi' });
    expect(within(dialog).getByText('Adisyon başka cihazda kapandı ya da iptal edildi.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Tost ekleme · Ayşe Yılmaz/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^Vazgeç/ })).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: /^Kuyruktaki ürünleri yeni adisyona aktar/ }));
    await waitFor(() => expect(srv.tickets.size).toBe(2));
    const moved = [...srv.tickets.values()][1];
    await waitFor(() => expect(srv.tickets.get(moved.id)!.lines.map((l) => l.name)).toEqual(['Tost']));
    // Kasanın gösterdiği fiyatın anı yeni adisyona da taşınır.
    expect(srv.applied.at(-1)).toMatchObject({ offline: true, pricedAt });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Çakışma/ })).not.toBeInTheDocument());
    // Ekran yeni adisyona geçti: tost orada, kuyruk boş.
    expect(await screen.findByRole('heading', { name: `Adisyon #${moved.number}` })).toBeInTheDocument();
    // Numara ürün satırından bir an önce görünebilir.
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /^Tost, 1 adet/ })).toBeInTheDocument();
  });

  it('çakışmada "Vazgeç" onay ister ve eşitleme günlüğüne yazılır', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const first = [...srv.tickets.values()][0];
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı/)).toBeInTheDocument();
    srv.close(first.id);
    srv.net.down = false;
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }));
    const dialog = await screen.findByRole('dialog', { name: /^Çakışma/ });
    await userEvent.click(within(dialog).getByRole('button', { name: /^Vazgeç/ }));
    expect(within(dialog).getByText(/1 işlem gönderilmeyecek/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /^Vazgeç: onayla/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Çakışma/ })).not.toBeInTheDocument());

    await userEvent.click(await indicator(/^Bağlantı:/));
    const panel = await screen.findByRole('dialog', { name: 'Bağlantı' });
    const log = within(panel).getByRole('region', { name: 'Eşitleme günlüğü' });
    expect(within(log).getByText(/Vazgeçildi \(Ayşe Yılmaz\): Ayşe Yılmaz · Tost ekleme/)).toBeInTheDocument();
    expect(within(panel).getByText('Kuyrukta bekleyen işlem yok.')).toBeInTheDocument();
  });

  it('deneme kipi: istekler yapay olarak kesilir, şerit görünür; bitince kuyruk gönderilir ve rapor "deneme" diye yazılır', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    await userEvent.click(await indicator(/^Bağlantı:/));
    const panel = await screen.findByRole('dialog', { name: 'Bağlantı' });
    expect(within(panel).getByRole('list', { name: 'Kesikken kapalı' })).toHaveTextContent(/Eşlemeyi kaldırma/);
    // Panel, işlem ayarlarından deneme yetkisi okunmadan önce açılabilir.
    await userEvent.click(await within(panel).findByLabelText('Çevrimdışını dene'));
    // Aynı cümle açık panelde de yazar; şerit kendi düğmesinden bulunur.
    expect((await screen.findByRole('button', { name: 'Denemeyi bitir', hidden: true })).closest('[role="status"]')).toHaveTextContent('Çevrimdışı deneme kipi: istekler yapay olarak kesiliyor.');
    await userEvent.click(within(panel).getByRole('button', { name: 'Kapat' }));
    expect(await indicator(/^Bağlantı: Çevrimdışı \(deneme\)/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /kuyrukta/ })).toBeInTheDocument();
    expect(srv.opens).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Denemeyi bitir' }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await waitFor(() => expect(srv.reports).toHaveLength(1));
    expect(srv.reports[0]).toMatchObject({ test: true, queued: 2, sent: 2 });
    expect(srv.reports[0].detail.map((d: Json) => d.type)).toEqual(expect.arrayContaining(['test_start', 'offline', 'queued', 'test_end', 'sent']));
    expect(screen.queryByRole('button', { name: 'Denemeyi bitir' })).not.toBeInTheDocument();
  });

  it('gönderilmiş olabilecek eklemenin kalemi kesikken silinirse ekleme sessizce düşmez: silme arkasına kuyruğa yazılır, sunucuda kalem kalmaz', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    // İstek sunucuya ulaşıp uygulanıyor ama yanıt yolda kayboluyor: istemci "gönderilmiş olabilir" bilir.
    let lose = true;
    srv.loseResponses = () => lose;
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 1 işlem/)).toBeInTheDocument();
    expect([...srv.tickets.values()][0].lines).toHaveLength(1); // sunucuda uygulandı
    const lines = within(await screen.findByRole('list', { name: 'Kalemler' }));
    // Kalem, komut kuyruğu yanıtsız isteği bırakıp kayda geçene kadar `pending` (araçları kapalı).
    // Yük altında bu, kuyruk göstergesinden sonra gelebilir: tıklamadan önce açılmasını bekle.
    await waitFor(() => expect(lines.getByRole('button', { name: /^Çay, / })).toBeEnabled());
    await openLineTools('Çay');
    await userEvent.click(lines.getByRole('button', { name: 'Çay kalemini sil' }));
    expect(await indicator(/kuyrukta 2 işlem/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Kalemler' })).not.toBeInTheDocument();
    lose = false;
    srv.net.down = false;
    await waitFor(() => expect([...srv.tickets.values()][0].lines).toHaveLength(0));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Bağlantı: .*kuyrukta/ })).not.toBeInTheDocument());
  });

  it('kesikken ve cihazda kayıtlı veri yokken hata ekranı açıklar; "Eşlemeyi kaldır" görünmez', async () => {
    const srv = offlineServer();
    srv.net.down = true;
    renderPos(srv, {});
    expect(await screen.findByRole('heading', { name: 'Satış ekranı açılamadı' })).toBeInTheDocument();
    expect(screen.getByText(/İnternet yokken eşleme kaldırılamaz/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eşlemeyi kaldır' })).not.toBeInTheDocument();
    expect(localStorage.getItem(POS_TERMINAL_KEY)).toBe('ipt_device');
  });
});

it('bağlantı varken eklenen gönderilmemiş ürünü kesintide kasadan basmaya izin verir', async () => {
  const srv = offlineServer({ replay: true, unsent: true, layout: 'PHONE' });
  renderPos(srv, { signedIn: true });
  await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
  await waitFor(() => expect(srv.applied).toHaveLength(1));
  await userEvent.click(await screen.findByRole('button', { name: /^Adisyon 1/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
  localStorage.setItem(KIT_KEY, JSON.stringify({ version: 1, printers: [] }));
  localStorage.setItem(TILL_KEY, JSON.stringify({ at: Date.now() }));
  srv.net.down = true;
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(await screen.findByRole('button', { name: 'Mutfağa gönder (kasadan basılır)' })).toBeEnabled();
});

it('telefon satış uyarısı alt çubuktaki işlem düğmelerini örtmez', async () => {
  const srv = offlineServer({ replay: true, layout: 'PHONE' });
  const original = srv.fetchImpl;
  srv.fetchImpl = async (input, init) => init?.method === 'POST' && String(input).includes('ticket')
    ? Response.json({ statusCode: 400, code: 'DENEME', message: 'Sipariş reddedildi' }, { status: 400 })
    : original(input, init);
  renderPos(srv, { signedIn: true });
  await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
  expect(screen.getByRole('navigation', { name: 'El terminali' })).toBeVisible();
  const alert = await screen.findByText(/Adisyon bulunamadı|Sipariş reddedildi/);
  expect(getComputedStyle(alert.closest('.MuiSnackbar-root')!).bottom).toContain('var(--pos-sale-bar');
});

it('cihaz kaydı okunamazsa yanlış ret göstermez, Yenile ile kayıt yeniden okunur', async () => {
  const srv = offlineServer();
  const factory = new IDBFactory();
  renderPos(srv, { factory });
  await userEvent.click(await screen.findByRole('button', { name: 'Ayşe Yılmaz' }));
  await userEvent.keyboard('1234{Enter}');
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  const db = createPosDb(factory);
  await waitFor(async () => expect(await db.count('pins')).toBe(1));
  const failed = vi.spyOn(pinRecords, 'offlineAvailability').mockRejectedValue(new Error('read'));
  try {
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: 'Ekranı kilitle' }));
    expect(await screen.findByText('Cihaz kaydı okunamadı.')).toBeVisible();
    expect(screen.getByRole('list', { name: 'Personel' })).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByText('Bu cihazda çevrimdışı kaydı yok')).toBeNull();
  } finally {
    failed.mockRestore();
    db.close();
  }
  await userEvent.click(screen.getByRole('button', { name: 'Yenile' }));
  expect(await screen.findByRole('button', { name: 'Ayşe Yılmaz, çevrimdışı girebilir' })).toBeVisible();
  expect(screen.queryByText('Cihaz kaydı okunamadı.')).toBeNull();
});

it.each(['izinli', 'çoklu', 'yetkisiz', 'ayar kapalı', 'onay gerekli', 'bağlantı döndü'])('kesintide masaya aktar yalnız tek kasa onayıyla açılır (%s)', async scenario => {
  const soleTerminal = scenario !== 'çoklu';
  const srv = offlineServer({ tables: true, replay: true, ops: {
    offlineOps: { moveTable: scenario !== 'ayar kapalı', soleTerminal },
    can: { ...terminalOps().can, moveTable: scenario !== 'yetkisiz', approve: false },
    rules: scenario === 'onay gerekli' ? [{ action: 'MOVE_TABLE', threshold: 0 }] : [],
  } });
  renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  srv.net.down = true;
  await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
  await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/);
  await userEvent.keyboard('{F6}');
  const menu = within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' }));
  const move = menu.getByRole('menuitem', { name: /^Masaya aktar/ });
  if (scenario !== 'izinli' && scenario !== 'bağlantı döndü') {
    expect(move).toBeDisabled();
    return;
  }
  expect(move).toBeEnabled();
  await userEvent.click(move);
  const picker = within(await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' }));
  await userEvent.click(await picker.findByRole('button', { name: /^Masa 3, Boş/ }));
  const confirm = within(await screen.findByRole('dialog', { name: 'Masaya aktarma' }));
  expect(confirm.queryByText(/Hemen ardından geri alınabilir/)).not.toBeInTheDocument();
  if (scenario === 'bağlantı döndü') {
    srv.net.down = false;
    await waitFor(() => expect(confirm.getByRole('button', { name: 'Taşı' })).toBeDisabled());
    expect(srv.applied.some(c => c.type === 'MOVE_TABLE')).toBe(false);
    return;
  }
  await userEvent.click(confirm.getByRole('button', { name: 'Taşı' }));
  await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 3 işlem/);
  expect(srv.applied).toHaveLength(0);
  expect(await screen.findByRole('heading', { name: /^Masa 3 ·/ })).toBeVisible();
  srv.net.down = false;
  await waitFor(() => expect(srv.applied.filter(c => c.type === 'MOVE_TABLE')).toMatchObject([
    { tableId: 'tb-3', fromTableId: null, offline: true },
  ]));
});

it.each([true, false])('salondan çevrimdışı taşıma şube iznini ve kaynak masayı korur (izin %s)', async allowed => {
  const srv = offlineServer({ tables: true, replay: true, ops: {
    offlineOps: { moveTable: allowed, soleTerminal: true },
    can: { ...terminalOps().can, moveTable: true }, rules: [],
  } });
  renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  await userEvent.keyboard('{Escape}');
  const table = await screen.findByRole('button', { name: /^Masa 3, Boş/ });
  srv.net.down = true;
  await userEvent.click(table);
  await screen.findByRole('heading', { name: /^Masa 3 ·/ });
  await userEvent.keyboard('{Escape}');
  await screen.findByRole('button', { name: /^Masa 3, (Sipariş bekliyor|Açık)/ });
  const move = await screen.findByRole('button', { name: 'Masa taşı' });
  if (!allowed) {
    expect(move).toBeDisabled();
    return;
  }
  await waitFor(() => expect(move).toBeEnabled());
  await userEvent.click(move);
  const source = within(await screen.findByRole('dialog', { name: 'Hangi masa taşınsın?' }));
  await userEvent.click(source.getByRole('button', { name: /^Masa 3/ }));
  const picker = within(await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' }));
  await userEvent.click(await picker.findByRole('button', { name: /^Masa 4, Boş/ }));
  const confirm = within(await screen.findByRole('dialog', { name: 'Masa taşıma' }));
  await userEvent.click(confirm.getByRole('button', { name: 'Taşı' }));
  expect(await screen.findByRole('heading', { name: /^Masa 4 ·/ })).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 3, Boş/ }));
  await screen.findByRole('heading', { name: /^Masa 3 ·/ });
  const tabs = within(await screen.findByRole('group', { name: 'Açık masalar' }));
  expect(await tabs.findByRole('button', { name: /Masa 4 ·/ })).toBeVisible();
  expect(tabs.getAllByRole('button', { name: /Masa 3 ·/ })).toHaveLength(1);
  expect(srv.applied).toHaveLength(0);
  srv.net.down = false;
  await waitFor(() => expect(srv.applied.filter(c => c.type === 'MOVE_TABLE')).toMatchObject([
    { tableId: 'tb-4', fromTableId: 'tb-3', offline: true },
  ]));
});

it('çevrimiçi satışta cihaz yazma hatasını açıklar, depoya yazılmayan ürünü göndermeden durur', async () => {
  const srv = offlineServer({ replay: true });
  renderPos(srv, { signedIn: true, factory: new IDBFactory() });
  const item = await screen.findByRole('button', { name: /^Çay, ₺/ });
  const put = IDBObjectStore.prototype.put;
  const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'outbox') throw new DOMException('disk', 'QuotaExceededError');
    return put.apply(this, args);
  });
  try {
    await userEvent.click(item);
    expect(await screen.findByText(/Cihaza yazılamadı/)).toBeVisible();
    expect(srv.applied).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Çay, 1 adet/ })).toBeNull();
  } finally { write.mockRestore(); }
  await userEvent.click(item);
  expect(await screen.findByRole('button', { name: /^Çay, 1 adet/ })).toBeVisible();
  await waitFor(() => expect(srv.applied).toHaveLength(1));
});

it('kesintide yazılan alerji notu satır eşitlenince açık kalır ve gerçek kimliğe bir kez gider', async () => {
  const srv = offlineServer({ replay: true, unsent: true });
  renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  srv.net.down = true;
  await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
  await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/);
  await openLineTools('Çay');
  await userEvent.click(screen.getByRole('button', { name: 'Çay notu' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Çay · not' }));
  const input = dialog.getByRole('textbox', { name: 'Kalem notu' });
  await userEvent.type(input, 'Susam alerjisi');
  srv.net.down = false;
  await screen.findByText(/çevrimdışı açılan adisyon sunucuya ulaştı/);
  await waitFor(() => expect(srv.applied.some(c => c.type === 'ADD_ITEM')).toBe(true));
  await waitFor(() => expect(screen.queryByText('Kuyrukta')).not.toBeInTheDocument());
  expect(input).toHaveValue('Susam alerjisi');
  await waitFor(() => expect(dialog.getByRole('button', { name: 'Kaydet' })).toBeEnabled());
  await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
  const ticket = [...srv.tickets.values()][0];
  await waitFor(() => expect(srv.applied.filter(c => c.type === 'SET_NOTE')).toMatchObject([
    { ticketId: ticket.id, lineId: ticket.lines[0].id, note: 'Susam alerjisi' },
  ]));
  expect(srv.tickets.get(ticket.id)?.lines[0].note).toBe('Susam alerjisi');
});
