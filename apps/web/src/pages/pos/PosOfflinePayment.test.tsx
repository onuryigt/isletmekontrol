import { scanBarcode } from '../../test/scanBarcode';
import { SyncEngine } from './offline/sync';
import { openBasketTools } from './ticketPanelTestTools';
/**
 * POS-10b: çevrimdışı nakit ödeme (docs/pos-cevrimdisi.md §8, §14, §15):
 * kuyruğa yazılan nakit ödeme ve para üstü, "Kapandı (kuyrukta)", diğer
 * yöntemlerin "İnternet gerekli" ile kapalı kalması, yanıtı kaybolan ödemenin
 * tek satır olarak kalması ve ödeme çakışma ekranı (kasa farkı).
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HubLink } from './offline/hub/link';
import { kasaUygulamasi, yazdirmaPaketi } from './kesintiKorumaKit';
import { saveKit } from './offline/localPrint';
import { Snapshots } from './offline/snapshots';
import { ITEM_CAY, ITEM_TOST, offlineServer, pkg, renderPos, terminalOps } from './offlineTestKit';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

const indicator = (re: RegExp, timeout?: number) => screen.findByRole('button', { name: re }, timeout ? { timeout } : undefined);
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

it('satış saati geçince açık kalan karttan kesintide bile sipariş yazılmaz', async ({ onTestFinished }) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => { vi.useRealTimers(); });
  vi.setSystemTime(new Date('2026-12-28T20:00:00Z'));
  const srv = offlineServer({ replay: true });
  const send = srv.fetchImpl;
  srv.fetchImpl = async (input, init) => {
    if (String(input).includes('/pos/menu/terminal')) return Response.json({
      ...pkg, items: pkg.items.map(item => ({
        ...item, saleWindow: { days: [1], from: item.id === ITEM_CAY ? '22:00' : '08:00', to: item.id === ITEM_CAY ? '02:00' : '11:00' },
      })),
    });
    return send(input, init);
  };
  renderPos(srv, { signedIn: true });
  const tea = await screen.findByRole('button', { name: /^Çay, ₺/ });
  expect(tea).toBeEnabled();
  expect(screen.getByRole('button', { name: /^Tost, ₺/ })).toBeDisabled();
  const spy = vi.spyOn(SyncEngine.prototype, 'submit');
  onTestFinished(() => { spy.mockRestore(); });
  srv.net.down = true;
  vi.setSystemTime(new Date('2026-12-28T23:00:00Z'));
  fireEvent.click(tea);
  await screen.findByText(/Çay · Satış saati dışında · 22:00–02:00/);
  expect(spy).not.toHaveBeenCalled();
  act(() => { window.dispatchEvent(new Event('offline')); });
  await indicator(/^Bağlantı: Çevrimdışı/);
  scanBarcode('1112223334');
  await screen.findByText(/Barkodun satış saatini/);
  expect(spy).not.toHaveBeenCalled();
});

describe('çevrimdışı nakit ödeme (POS-10b)', () => {
  it('açılış yazılırken ikinci ürün adisyonun önüne geçmez', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    const tea = await screen.findByRole('button', { name: /^Çay, ₺/ });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const submit = SyncEngine.prototype.submit;
    const order: string[] = [];
    let opening = false;
    const spy = vi.spyOn(SyncEngine.prototype, 'submit').mockImplementation(async function (this: SyncEngine, entry) {
      if (entry.kind === 'OPEN') {
        opening = true;
        await gate;
      }
      order.push(entry.cmd?.type ?? entry.kind);
      return submit.call(this, entry);
    });
    try {
      srv.net.down = true;
      await userEvent.click(tea);
      await waitFor(() => expect(opening).toBe(true));
      await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
      await act(async () => { release(); });
      await waitFor(() => expect(order).toHaveLength(3));
      expect(order).toEqual(['OPEN', 'ADD_ITEM', 'ADD_ITEM']);
      await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺75,00'));
      srv.net.down = false;
      await waitFor(() => expect(srv.applied.filter(c => c.type === 'ADD_ITEM')).toHaveLength(2));
      expect(srv.tickets.size).toBe(1);
      expect([...srv.tickets.values()][0].total).toBe(7500);
    } finally {
      release();
      spy.mockRestore();
    }
  });

  it.each(['yanıt', 'kesinti'])('kapanan satış ekranı geç gelen listeyle kasadaki kopyaya dokunmaz (%s)', async kind => {
    const srv = offlineServer({ ticketOwner: 'm-ayse', replay: true, allowCash: true, drawerOpen: true });
    const send = srv.fetchImpl;
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    let waiting = false;
    srv.fetchImpl = async (input, init) => {
      const response = await send(input, init);
      if (String(input).includes('/pos/tickets?')) {
        waiting = true;
        await delay;
        if (kind === 'kesinti') throw new TypeError('Çevrimdışı');
      }
      return response;
    };
    const ui = renderPos(srv, { signedIn: true });
    await waitFor(() => expect(waiting).toBe(true));
    ui.unmount();
    const read = vi.spyOn(Snapshots.prototype, 'openTickets');
    const save = vi.spyOn(Snapshots.prototype, 'saveOpenTickets');
    try {
      await act(async () => { release(); });
      expect(read).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      save.mockRestore();
    }
  });

  it('geç gelen boş liste yeni satışın kesintide tek nakit ödemesini engellemez', async () => {
    const srv = offlineServer({ ticketOwner: 'm-ayse', replay: true, allowCash: true, drawerOpen: true });
    const send = srv.fetchImpl;
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    let waiting = false;
    srv.fetchImpl = async (input, init) => {
      const response = await send(input, init);
      if (String(input).includes('/pos/tickets?')) {
        waiting = true;
        await delay;
      }
      return response;
    };
    renderPos(srv, { signedIn: true });
    const tea = await screen.findByRole('button', { name: /^Çay, ₺/ });
    await waitFor(() => expect(waiting).toBe(true));
    await userEvent.click(tea);
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await wait(100);
    release();
    await wait(300);
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    srv.net.down = false;
    await waitFor(() => expect(srv.applied.filter(c => c.type === 'PAY')).toHaveLength(1));
    expect([...srv.tickets.values()][0].payments.map(p => p.amount)).toEqual([1500]);
  }, 30_000);
  it('D·E7 · kısmi tahsilattan sonra çevrimdışı kapanış yalnız son nakdin para üstünü gösterir', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await openBasketTools();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Beklet' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Beklet' }));
    const [ticket] = srv.tickets.values();
    srv.otherDevice(ticket.id, { type: 'PAY', paymentMethodId: pkg.paymentMethods[0].id, amount: 1000, tendered: 2000 });
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: `Adisyon #${ticket.number} devam et` }));
    expect(await screen.findByLabelText('Kalan')).toHaveTextContent('₺50,00');

    const tea = await screen.findByRole('button', { name: /^Çay, ₺/ });
    srv.net.down = true;
    await userEvent.click(tea);
    await indicator(/^Bağlantı: Çevrimdışı/);
    await waitFor(() => expect(screen.getByLabelText('Kalan')).toHaveTextContent('₺65,00'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    await userEvent.keyboard('{F8}');
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: '₺100,00 alındı' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺35,00');
    srv.net.down = false;
    await waitFor(() => expect(srv.tickets.get(ticket.id)?.status).toBe('PAID'));
    expect(srv.tickets.get(ticket.id)?.payments.map(p => p.change)).toEqual([1000, 3500]);
    expect(srv.applied.filter(c => c.type === 'PAY' && c.offline)).toHaveLength(1);
  });

  it('A·S-02, A·S-06 · kesikken iki paket kısayolu da kapalıdır, bekletilen sepet kuyruktan geri açılır', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    const item = await screen.findByRole('button', { name: /^Çay, ₺/ });
    srv.net.down = true;
    await userEvent.click(item);
    await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/);
    await screen.findByText('Kuyrukta');
    expect(screen.getByRole('tab', { name: 'Sepet · 1' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Paket servis (İnternet gerekli)' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Paket servis' })).toBeDisabled();
    await openBasketTools();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Beklet' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Beklet' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon Ç-1 devam et' }));
    expect(await screen.findByLabelText('Toplam')).toHaveTextContent('₺15,00');
    expect(await screen.findByRole('button', { name: 'Nakit ile öde' })).toBeEnabled();
    srv.net.down = false;
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    expect(srv.opens).toHaveLength(1);
  });

  it('bağlantı dönünce yeni kasa yanıtı gelmeden eski nakit uyarısını göstermez', async () => {
    const srv = offlineServer({ replay: true });
    const original = srv.fetchImpl;
    let reconnecting = false;
    let pending = false;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    srv.fetchImpl = async (input, init) => {
      const response = await original(input, init);
      if (!String(input).endsWith('/drawers/status')) return response;
      if (reconnecting) {
        pending = true;
        await gate;
      }
      return Response.json({ open: true, cashLimit: { over: !reconnecting } });
    };
    renderPos(srv, { signedIn: true });
    expect(await screen.findByText(/Kasada nakit birikti/)).toBeVisible();
    srv.net.down = true;
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await indicator(/^Bağlantı: Çevrimdışı/);
    expect(screen.queryByText(/Kasada nakit birikti/)).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    reconnecting = true;
    srv.net.down = false;
    try {
      await waitFor(() => expect(pending).toBe(true));
      await waitFor(() => expect(srv.applied.some(c => c.type === 'ADD_ITEM')).toBe(true));
      expect(screen.queryByText(/Kasada nakit birikti/)).toBeNull();
    } finally {
      await act(async () => { release(); });
    }
  });

  it('kesikken nakit alınır, para üstü cihazda gösterilir, adisyon "Kapandı (kuyrukta)" olur; bağlantı gelince tek ödeme satırı ve kapanmış adisyon', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });

    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺75,00'));

    // Nakit açık; kart kapalı ve nedeni yazılı.
    expect(screen.getByRole('button', { name: 'Kredi kartı ile öde' })).toBeDisabled();
    const cash = screen.getByRole('button', { name: 'Nakit ile öde' });
    await waitFor(() => expect(cash).toBeEnabled());
    await userEvent.click(cash);
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    expect(within(dialog).getByText(/Çevrimdışı/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: '₺100,00 alındı' }));
    expect(within(dialog).getByLabelText('Para üstü')).toHaveTextContent('₺25,00');
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al \(kuyruğa\)/ }));

    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺25,00');
    expect(within(paid).getByText(/Kapandı \(kuyrukta\)/)).toBeInTheDocument();
    // Kuyruktaki kapanışta iade / yeniden açma yok.
    expect(within(paid).queryByRole('button', { name: /İade|Yeniden aç/ })).not.toBeInTheDocument();
    expect(srv.paymentsByOp.size).toBe(0);

    srv.net.down = false;
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
    const t = [...srv.tickets.values()][0];
    expect(t.status).toBe('PAID');
    expect(t.payments).toHaveLength(1);
    expect(t.payments[0]).toMatchObject({ kind: 'CASH', amount: 7500, tendered: 10000, change: 2500, offline: true });
    const pay = srv.applied.find((c) => c.type === 'PAY')!;
    expect(pay).toMatchObject({ mode: 'AMOUNT', amount: 7500, expectedRemaining: 7500, tendered: 10000, offline: true });
    expect(pay.clientOpId).toMatch(/^[0-9a-f-]{36}$/);
    expect(pay.clientAt).toMatch(/^\d{4}-/);
    // Kuyruk boşaldı; ikinci gönderim yok.
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Bağlantı: .*kuyrukta/ })).not.toBeInTheDocument());
    await wait(200);
    expect(srv.applied.filter((c) => c.type === 'PAY')).toHaveLength(1);
  });

  it('çevrimdışı ayarı nakdi kapatmışsa nakit de "İnternet gerekli" ile kapalıdır', async () => {
    const srv = offlineServer({ replay: true, allowCash: false });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /kuyrukta/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent(/İnternet gerekli/);
  });

  it('yanıtı yolda kaybolan nakit ödeme: sunucuda uygulanmışsa tekrar alınmaz, tek ödeme satırı kalır', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));

    // PAY sunucuda uygulanır, yanıt kaybolur; internet de gider.
    let lose = true;
    srv.loseResponses = () => lose && srv.applied.some((c) => c.type === 'PAY');
    const cash = screen.getByRole('button', { name: 'Nakit ile öde' });
    await waitFor(() => expect(cash).toBeEnabled());
    await userEvent.click(cash);
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: '₺20,00 alındı' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    // Kasiyer ne olduğunu bilir: ödeme cihazda kuyrukta, tekrar almaya gerek yok.
    expect(await screen.findByRole('dialog', { name: 'Ödeme alındı' })).toBeInTheDocument();
    expect(srv.paymentsByOp.size).toBe(1);

    lose = false;
    srv.net.down = false;
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Bağlantı: .*kuyrukta/ })).not.toBeInTheDocument());
    await wait(200);
    const t = [...srv.tickets.values()][0];
    expect(t.status).toBe('PAID');
    expect(t.payments).toHaveLength(1);
    expect(srv.paymentsByOp.size).toBe(1);
  });

  it('ödeme çakışması: adisyon kesinti sırasında değiştiyse ödeme sessizce düşmez; "kasa farkı" seçeneği kayıt yazar', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const first = [...srv.tickets.values()][0];

    // Bağlantı ödeme anında kopar: istek gitmez, nakit kuyruğa yazılır.
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    await userEvent.click(within(paid).getByRole('button', { name: /^Yeni satış/ }));

    // Kesinti sırasında başka cihaz adisyonu ödedi ve kapattı.
    srv.close(first.id);
    srv.net.down = false;
    expect(await indicator(/çakışma/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }, { timeout: 5000 }));
    const conflict = await screen.findByRole('dialog', { name: /^Çakışma/ });
    expect(within(conflict).getByText(/Ödeme işlenemedi: adisyon bu arada başka cihazda kapandı/)).toBeInTheDocument();
    // Ödeme için "Vazgeç" yok: para kasada ya da müşteriye iade, ikisinden biri yazılır.
    expect(within(conflict).queryByRole('button', { name: /^Vazgeç/ })).not.toBeInTheDocument();
    await userEvent.click(within(conflict).getByRole('button', { name: /müşteriye geri verildi/ }));
    const confirm = within(conflict).queryByRole('button', { name: /onayla/ });
    if (confirm) await userEvent.click(confirm);
    await waitFor(() => expect(srv.cashDiffs).toHaveLength(1));
    expect(srv.cashDiffs[0]).toMatchObject({ resolution: 'REFUNDED', reason: 'TICKET_CLOSED', amount: 1500, ticketId: first.id });
    expect(srv.paymentsByOp.size).toBe(0);
    expect(srv.applied.some((c) => c.type === 'ADD_ITEM' && c.menuItemId === ITEM_CAY)).toBe(true);
  });

  it.each([['TRY', '₺'], ['EUR', '€']])('ödeme çakışması (%s): kesinti sırasında adisyona başka cihazdan ürün eklendiyse alınan nakit "bu adisyona işle" ile işlenir, adisyon açık kalır', async (currency, symbol) => {
    const srv = offlineServer({ replay: true });
    const send = srv.fetchImpl;
    srv.fetchImpl = async (input, init) => {
      const result = await send(input, init);
      if (result.ok && String(input).includes('/pos/menu/terminal')) {
        return Response.json({ ...pkg, terminal: { ...pkg.terminal, currency } });
      }
      return result;
    };
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^Çay, ${symbol}`) }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const first = [...srv.tickets.values()][0];

    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    await userEvent.click(within(paid).getByRole('button', { name: /^Yeni satış/ }));

    srv.otherDevice(first.id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST });
    srv.net.down = false;
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }, { timeout: 5000 }));
    const conflict = await screen.findByRole('dialog', { name: /^Çakışma/ });
    if (currency === 'EUR') expect(conflict).not.toHaveTextContent('₺');
    expect(within(conflict).getByText(new RegExp(`sunucuda kalan ${symbol}75,00, bu cihazda ${symbol}15,00 görünüyordu`))).toBeInTheDocument();
    await userEvent.click(within(conflict).getByRole('button', { name: new RegExp(`^Alınan ${symbol}15,00 nakdi bu adisyona işle`) }));
    const confirm = within(conflict).queryByRole('button', { name: /onayla/ });
    if (confirm) await userEvent.click(confirm);
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
    const t = srv.tickets.get(first.id)!;
    expect(t.status).toBe('OPEN');
    expect(t.payments).toHaveLength(1);
    expect(t.payments[0]).toMatchObject({ amount: 1500 });
    expect(srv.cashDiffs).toHaveLength(0);
  });

  it('yüzde servis kesintide eklenen ürünle büyür; alınan nakit sunucunun hesabıyla tutar', async () => {
    const policy = { ...terminalOps().policy, serviceChargeType: 'PERCENT' as const, serviceChargeValue: 1000, serviceChargeAuto: true, serviceChargeOrderTypes: ['TAKEAWAY'] };
    const srv = offlineServer({ replay: true, ops: { policy }, serviceBp: 1000 });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺16,50'));
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺82,50'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' })).getByRole('button', { name: /^Ödemeyi al/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Ödeme alındı' })).getByRole('button', { name: /^Yeni satış/ }));

    // Kesintide açılan satışta da servis baştan hesaplanır.
    await userEvent.click(await screen.findByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺66,00'));
    srv.net.down = false;
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
    const [first] = [...srv.tickets.values()];
    expect(first).toMatchObject({ status: 'PAID', total: 8250, paidTotal: 8250 });
    expect(screen.queryByRole('button', { name: 'Çakışmayı aç' })).not.toBeInTheDocument();
  });

  it('sınırlı kampanya kesintide uygulanmaz: ekran nedenini yazar, nakit indirimsiz tutarla alınır', async () => {
    const limited = {
      id: 'p1', name: 'İlk yüz tost', active: true, priority: 0, stackable: false, itemIds: [ITEM_TOST], categoryIds: [], triggerItemIds: [], triggerCategoryIds: [], triggerQty: 1,
      minSubtotal: null, orderTypes: [], branchIds: [], requireCustomer: false, createdAt: '2026-01-01T00:00:00.000Z', startsAt: null, endsAt: null, weekdays: [], dailyStart: null, dailyEnd: null,
      effectType: 'PERCENT', effectValue: 1000, buyQty: null, payQty: null, scope: 'LINE', applyMode: 'AUTO', usageLimit: 100, used: 3, conditions: null, schedule: null,
    };
    const srv = offlineServer({ replay: true, ops: { autoPromotions: { timezone: 'Europe/Istanbul', items: [limited] } } as never });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Tost, ₺/ });
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await screen.findByText('İlk yüz tost: bağlantı yokken uygulanmaz')).toBeInTheDocument();
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺60,00');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
  });

  it('kampanya kuralı cihazda yoksa kesintide eklenen üründen sonra nakit alınmaz, nedeni yazılır', async () => {
    const srv = offlineServer({ replay: true, ops: { autoPromotions: undefined } });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await screen.findByText(/Hesap tutarı doğrulanamadı\. Bağlantı gelene kadar ödeme almayın\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    srv.net.down = false;
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
  });

  it('POS-8: son eşitlemede kasa kapalıysa kesikte nakit alınmaz ve nedeni yazılır', async () => {
    const srv = offlineServer({ replay: true, drawerOpen: false });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    await wait(300); // kasa durumu öğrenildi
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /kuyrukta/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent('Kasa başlatılmamış: çevrimdışıyken nakit alınamaz.');
  });

  it('POS-8: kuyruktaki nakit sunucuda kasa kapalı bulunursa çakışma "Kasayı başlattım, yeniden dene" ile aynı ödeme bir kez işlenir', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    await userEvent.click(within(paid).getByRole('button', { name: /^Yeni satış/ }));

    srv.drawer.open = false; // kesinti sırasında gün sonu alınmadı ama kasa kapatıldı
    srv.net.down = false;
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }, { timeout: 5000 }));
    const conflict = await screen.findByRole('dialog', { name: /^Çakışma/ });
    expect(within(conflict).getByText(/şubede kasa başlatılmamış/)).toBeInTheDocument();
    srv.drawer.open = true;
    await userEvent.click(within(conflict).getByRole('button', { name: /^Kasayı başlattım, yeniden dene/ }));
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
    expect([...srv.tickets.values()][0].status).toBe('PAID');
    expect(srv.cashDiffs).toHaveLength(0);
  });

  it('çevrimiçi açılan adisyona kesikte eklenen ürün ödeme tutarına girer (sunucunun eski "kalan"ı kullanılmaz)', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await within(screen.getByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /^Tost, .*kuyrukta/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: '₺100,00 alındı' }));
    expect(within(dialog).getByLabelText('Para üstü')).toHaveTextContent('₺25,00');
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    srv.net.down = false;
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
    expect(srv.applied.find((c) => c.type === 'PAY')).toMatchObject({ amount: 7500, expectedRemaining: 7500, tendered: 10000 });
    expect([...srv.tickets.values()][0].status).toBe('PAID');
  });
});

it('kalıcı depolama açılmadığında kesinti ödemesini önce sorar ve yalnız bellekte olduğunu belirtir', async () => {
  const srv = offlineServer({ replay: true });
  const factory = new IDBFactory();
  vi.spyOn(factory, 'open').mockImplementation(() => { throw new Error('IDB unavailable'); });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  try {
    renderPos(srv, { signedIn: true, factory });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    srv.net.down = true;
    act(() => { window.dispatchEvent(new Event('offline')); });
    await userEvent.click(await screen.findByRole('button', { name: 'Nakit ile öde' }));
    const take = () => screen.findByRole('button', { name: /^Ödemeyi al/ });
    await userEvent.click(await take());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('₺15,00'));
    expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).toBeNull();
    if (!screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })) {
      await userEvent.click(await screen.findByRole('button', { name: 'Nakit ile öde' }));
    }
    await userEvent.click(await take());
    const done = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(done).toHaveTextContent('yalnızca bellekte');
    expect(done).not.toHaveTextContent('Ödeme bu cihazda kayıtlı');
    srv.net.down = false;
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
  } finally { confirm.mockRestore(); }
});

it('kesintide zorunlu tür seçimi önceki fiyatı korur ve nakdi tekrar istemez', async ({ onTestFinished }) => {
  const srv = offlineServer({
    replay: true, allowCash: true, drawerOpen: true, layout: 'AUTO',
    priceForType: (id, type) => id === ITEM_CAY && type === 'Üye' ? 1100 : undefined,
  });
  const send = srv.fetchImpl;
  srv.fetchImpl = async (input, init) => {
    const response = await send(input, init);
    const path = new URL(String(input), 'http://test.local').pathname;
    if (path.endsWith('/pos/terminal')) {
      const home = await response.json();
      Object.assign(home.settings.settings, { orderTypes: ['Üye'], orderTypeRequired: true });
      return Response.json(home);
    }
    if (path.endsWith('/pos/menu/terminal')) return Response.json({ ...pkg, typePrices: [
      { name: 'Üyeler', orderTypes: ['Üye'], prices: [{ target: 'item:' + ITEM_CAY, price: 1100 }] },
    ] });
    return response;
  };
  renderPos(srv, { signedIn: true });
  const tea = await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
  const till = kasaUygulamasi();
  onTestFinished(till.kapat);
  saveKit({
    ...yazdirmaPaketi,
    settings: { printOnCloseQuick: true },
    rules: [{ id: 'r1', event: 'CLOSE_QUICK', channels: [], target: 'BILL_PRINTER', copies: 1, enabled: true }],
    billPrinterId: yazdirmaPaketi.printers[0].id,
    paymentDrawer: true,
    methods: [{ id: pkg.paymentMethods[0].id, name: 'Nakit', openDrawer: true, printReceipt: true }],
  });
  srv.net.down = true;
  await userEvent.click(tea);
  await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/);
  await userEvent.keyboard('{F8}');
  const choice = await screen.findByRole('dialog', { name: 'Sipariş türü' });
  await userEvent.click(within(choice).getByRole('button', { name: 'Üye' }));
  await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 3 işlem/);
  expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
  await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺11,00/ }));
  await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 4 işlem/);
  expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺26,00');
  await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
  const cash = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
  await userEvent.click(within(cash).getByRole('button', { name: '₺100,00 alındı' }));
  expect(within(cash).getByLabelText('Para üstü')).toHaveTextContent('₺74,00');
  await userEvent.click(within(cash).getByRole('button', { name: /Ödemeyi al/ }));
  const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
  expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺74,00');
  expect(within(paid).getByText(/Kapandı \(kuyrukta\)/)).toBeInTheDocument();
  expect(srv.applied).toHaveLength(0);

  srv.loseResponses = () => srv.paymentsByOp.size === 1;
  srv.net.down = false;
  await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
  await waitFor(() => expect(srv.net.down).toBe(true));
  srv.loseResponses = () => false;
  srv.net.down = false;
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Bağlantı: .*kuyrukta/ })).not.toBeInTheDocument());
  expect(srv.applied.map(c => c.type)).toEqual(['ADD_ITEM', 'SET_INFO', 'ADD_ITEM', 'PAY']);
  expect(srv.tickets.size).toBe(1);
  const ticket = [...srv.tickets.values()][0];
  expect(ticket.lines.map(line => line.unitPrice)).toEqual([1500, 1100]);
  // Yanıt kaybolsa bile tek müşteri fişi ve tek çekmece açılışı.
  expect(till.isler).toMatchObject([{ kind: 'RECEIPT', document: { openDrawer: true } }]);
  expect(srv.applied.find(c => c.type === 'PAY')?.localPrinted).toEqual(
    expect.arrayContaining([till.isler[0].printer.id + ':RECEIPT', 'DRAWER']),
  );
  const rows = till.isler[0].document!.lines.map(line => 'text' in line ? line.text?.trim().replace(/\s+/g, ' ') : '');
  expect(rows.filter(row => row?.includes('Çay'))).toEqual(['1 x Çay 15,00 15,00', '1 x Çay 11,00 11,00']);
  expect(rows).toEqual(expect.arrayContaining([
    'GENEL TOPLAM ₺26,00', 'KALAN TUTAR ₺0,00', 'Nakit 26,00', 'Verilen 100,00', 'Para üstü 74,00',
    '%10 23,64 2,36 26,00',
  ]));
  expect(ticket.status).toBe('PAID');
  expect(ticket.payments).toMatchObject([{ amount: 2600, tendered: 10000, change: 7400 }]);
}, 30_000);

it.each(['F8', 'dokunma'])('eski ana kasa türü desteklemezse kesintide bilinen tutar tür zorunlu olsa da ödenir (%s)', async method => {
  const srv = offlineServer({ replay: true, allowCash: true, drawerOpen: true, layout: 'AUTO' });
  const send = srv.fetchImpl;
  srv.fetchImpl = async (input, init) => {
    const response = await send(input, init);
    if (!String(input).endsWith('/pos/terminal')) return response;
    const home = await response.json();
    Object.assign(home.settings.settings, { orderTypes: ['Üye'], orderTypeRequired: true });
    return Response.json(home);
  };
  const role = vi.spyOn(HubLink.prototype, 'role', 'get').mockReturnValue('client');
  try {
    renderPos(srv, { signedIn: true });
    const tea = await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
    srv.net.down = true;
    await userEvent.click(tea);
    await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/);
    const selector = screen.getByRole('combobox', { name: 'Sipariş türü' });
    expect(selector).toBeDisabled();
    expect(selector).toHaveAccessibleDescription(/Ana kasa/);
    await userEvent.selectOptions(selector, 'Üye');
    await userEvent.click(tea);
    await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 3 işlem/);
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺30,00');
    if (method === 'F8') await userEvent.keyboard('{F8}');
    else await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const cash = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(within(paid).getByText(/Kapandı \(kuyrukta\)/)).toBeInTheDocument();
    expect(srv.applied).toHaveLength(0);
  } finally {
    role.mockRestore();
  }
}, 30_000);
