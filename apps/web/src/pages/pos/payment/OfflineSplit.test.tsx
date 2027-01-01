/**
 * Kesintide eşit nakit bölme, gerçek satış ekranı ve gerçek kalıcı kuyrukla:
 * çift basış, paylar arasında değişen kalan, kapalı kasa, bağlantı dönünce
 * birebir kayıt ve kuruş dağılımı (docs/sozlesme/kesinti-islemleri.md, kural 6-8).
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HubLink } from '../offline/hub/link';
import { offlineServer, pkg, renderPos, stubHub } from '../offlineTestKit';
import { splitPlan } from './paymentModel';

// Kuruşu bölünmeyen fiyatlar: yalnız bu dosyanın kopyasına eklenir.
const extra = (n: number, name: string, price: number) =>
  pkg.items.push({ ...pkg.items[0], id: `0a000000-0000-4000-8000-0000000001${n}`, name, price, sortOrder: n });
extra(10, 'Yüzlük', 10_000);
extra(11, 'Tek kuruş', 1);

type Server = ReturnType<typeof offlineServer>;
const CASH = pkg.paymentMethods[0].id;
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const pays = (srv: Server) => srv.applied.filter((c) => c.type === 'PAY');

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

/** Kesintide ürünleri ekler; "Böl" açılana kadar bekler. */
async function offlineTicket(srv: Server, names: string[], total: string) {
  await screen.findByRole('button', { name: new RegExp(`^${names[0]}, ₺`) });
  await wait(100); // kasa durumu öğrenildi
  srv.net.down = true;
  for (const name of names) await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}, ₺`) }));
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(total));
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ });
}

async function openSplit(people: number) {
  const button = screen.getByRole('button', { name: 'Böl' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  const ask = await screen.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' });
  await userEvent.type(within(ask).getByLabelText('Kişi sayısı'), `${people}{Enter}`);
  return ask;
}

const splitDialog = () => screen.findByRole('dialog', { name: 'Eşit böl' });

/** Sıradaki payın nakit penceresini açar; pencerede istenen tutarı doğrular. */
async function openShare(person: string, amount: string) {
  const split = await splitDialog();
  expect(await within(split).findByText(person)).toBeInTheDocument();
  await userEvent.click(within(split).getByRole('button', { name: `Nakit · ${amount}` }));
  const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
  expect(within(dialog).getByLabelText('Ödenecek tutar')).toHaveTextContent(amount);
  return dialog;
}

const confirm = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: /^Ödemeyi al/ });

async function takeShare(person: string, amount: string, tendered?: string) {
  const dialog = await openShare(person, amount);
  if (tendered) await userEvent.type(within(dialog).getByLabelText('Alınan nakit'), tendered);
  await userEvent.click(confirm(dialog));
}

/** Bölmeyi bitirir; kuyruk o an gönderiliyorsa düğmenin açılmasını bekler. */
async function endSplit() {
  const button = within(await splitDialog()).getByRole('button', { name: 'Bölmeyi bitir' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Eşit böl' })).not.toBeInTheDocument());
}

describe('kesintide ürüne göre nakit bölme', () => {
  it('herkes kendi ürününü öder; pencere kapanıp açılınca ödenen ürün yeniden seçilmez', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Çay', 'Çay', 'Tost'], '₺90,00');
    const open = async () => {
      const button = screen.getByRole('button', { name: 'Böl' });
      await waitFor(() => expect(button).toBeEnabled());
      await userEvent.click(button);
    };
    await open();
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' })).getByRole('button', { name: 'Ürüne göre' }));
    let split = await screen.findByRole('dialog', { name: 'Ürüne göre böl' });
    expect(within(split).queryByRole('button', { name: /^Nakit · / })).toBeDisabled();
    await userEvent.click(within(split).getByRole('checkbox', { name: /^Çay, / }));
    await userEvent.click(within(split).getByRole('button', { name: 'Çay ödenecek adet azalt' }));
    await userEvent.click(within(split).getByRole('button', { name: 'Nakit · ₺15,00' }));
    await userEvent.click(confirm(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' })));
    split = await screen.findByRole('dialog', { name: 'Ürüne göre böl' });
    const end = await within(split).findByRole('button', { name: 'Bölmeyi bitir' });
    await waitFor(() => expect(end).toBeEnabled());
    await userEvent.click(end);

    await open();
    split = await screen.findByRole('dialog', { name: 'Ürüne göre böl' });
    await userEvent.click(within(split).getByRole('button', { name: 'Tümünü seç' }));
    await userEvent.click(within(split).getByRole('button', { name: 'Nakit · ₺75,00' }));
    await userEvent.click(confirm(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' })));
    srv.net.down = false;
    await waitFor(() => expect(pays(srv)).toHaveLength(2));
    expect(pays(srv).map(p => [p.mode, p.amount, p.expectedRemaining])).toEqual([['AMOUNT', 1500, 9000], ['AMOUNT', 7500, 7500]]);
  });
});

describe('kesintide eşit nakit bölme (gerçek ekran ve kuyruk)', () => {
  it('yöntem kuralı: ilk kişinin notu kuyruğa gider, ikinci kişide yeniden istenir', async () => {
    const previous = pkg.paymentMethods[0];
    pkg.paymentMethods[0] = { ...previous, noteMode: 'REQUIRED', notePresets: ['Birinci kişi'] };
    try {
      const srv = offlineServer({ replay: true });
      renderPos(srv, { signedIn: true });
      await offlineTicket(srv, ['Çay', 'Tost'], '₺75,00');
      await openSplit(3);
      const first = await openShare('Kişi 1/3', '₺25,00');
      expect(confirm(first)).toBeDisabled();
      await userEvent.click(within(first).getByRole('button', { name: 'Birinci kişi' }));
      await userEvent.click(confirm(first));
      const next = await openShare('Kişi 2/3', '₺25,00');
      expect(confirm(next)).toBeDisabled();
      srv.net.down = false;
      await waitFor(() => expect(pays(srv)).toHaveLength(1));
      expect(pays(srv)[0]).toMatchObject({ note: 'Birinci kişi', amount: 2500 });
    } finally {
      pkg.paymentMethods[0] = previous;
    }
  });

  it('nakit sınırı kesintide payları toplar, aşımı bildirir ama alınmış parayı engellemez', async () => {
    const srv = offlineServer({ replay: true, ops: { cashLimit: { mode: 'BLOCK', limit: 2500 } } });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Çay', 'Tost'], '₺75,00');
    await openSplit(3);
    const first = await openShare('Kişi 1/3', '₺25,00');
    expect(within(first).queryByText(/nakit sınırı aşılıyor/)).toBeNull();
    await userEvent.click(confirm(first));
    const second = await openShare('Kişi 2/3', '₺25,00');
    expect(within(second).getByText(/nakit sınırı aşılıyor/)).toHaveTextContent('Kalan ₺0,00');
    expect(within(second).queryByRole('checkbox')).toBeNull();
    await userEvent.click(confirm(second));
    expect(await within(await splitDialog()).findByText('Kişi 3/3')).toBeVisible();
    srv.net.down = false;
    await waitFor(() => expect(pays(srv)).toHaveLength(2));
    expect(pays(srv).map(p => [p.amount, p.expectedRemaining])).toEqual([[2500, 7500], [2500, 5000]]);
    expect(srv.paymentsByOp.size).toBe(2);
  });

  it('ödeme düğmesine iki kez basılsa da tek ödeme yazılır, sıra yalnız bir kişi ilerler', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Çay', 'Tost'], '₺75,00');
    await openSplit(3);
    const dialog = await openShare('Kişi 1/3', '₺25,00');
    const button = confirm(dialog);
    const form = button.closest('form')!;
    // Aynı çizim içinde: çift dokunuş ve ardından Enter.
    act(() => {
      button.click();
      button.click();
      fireEvent.submit(form);
    });
    const split = await splitDialog();
    expect(await within(split).findByText('Kişi 2/3')).toBeInTheDocument();
    expect(within(split).getByText('₺50,00')).toBeInTheDocument();
    await wait(100);
    expect(within(split).getByText('Kişi 2/3')).toBeInTheDocument();

    srv.net.down = false;
    await waitFor(() => expect(pays(srv)).toHaveLength(1));
    await wait(200);
    expect(pays(srv).map((c) => [c.amount, c.expectedRemaining])).toEqual([[2500, 7500]]);
    expect(srv.paymentsByOp.size).toBe(1);
  });

  it('basılı tutulan Enter en çok bir payı alır, sıradaki payı kendiliğinden almaz', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Çay', 'Tost'], '₺75,00');
    await openSplit(3);
    const dialog = await openShare('Kişi 1/3', '₺25,00');
    within(dialog).getByLabelText('Alınan nakit').focus();
    await userEvent.keyboard('{Enter>12/}');
    expect(await within(await splitDialog()).findByText('Kişi 2/3')).toBeInTheDocument();
    await userEvent.keyboard('{Enter>12/}');
    srv.net.down = false;
    await waitFor(() => expect(pays(srv)).toHaveLength(1));
    await wait(200);
    expect(pays(srv)).toHaveLength(1);
  });

  it('paylar arasında öbür kasa ödeme alırsa eski pay alınmaz; yeni kalan gösterilir ve yeniden onaylanır', async () => {
    let hub!: { d: { enqueueRelayed(e: unknown): Promise<void> } };
    const start = HubLink.prototype.start;
    vi.spyOn(HubLink.prototype, 'start').mockImplementation(function (this: HubLink) {
      hub = this as unknown as typeof hub;
      return start.call(this);
    });
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const [ticket] = srv.tickets.values();
    await offlineTicket(srv, ['Çay'], '₺75,00');
    await openSplit(3);
    await takeShare('Kişi 1/3', '₺25,00');
    const second = await openShare('Kişi 2/3', '₺25,00');

    // Öbür kasa bu kasaya (ana kasa) 10,00 nakit iletir: gerçek aktarma yolu, aynı kalıcı kuyruk.
    await act(async () => {
      await hub.d.enqueueRelayed({
        opId: crypto.randomUUID(), terminalId: 'term-2', ticketId: ticket.id, kind: 'COMMAND',
        cmd: { type: 'PAY', paymentMethodId: CASH, amount: 1000, mode: 'AMOUNT', tendered: 1000, expectedRemaining: 5000, localPrinted: [] },
        membershipId: 'm-ali', staffName: 'Ali Demir', createdAt: new Date().toISOString(), offline: true, relayed: true,
        origin: { terminalId: 'term-2', terminalName: 'Kasa 2', requestId: 'r1', hubAt: Date.now() },
      });
    });
    // Açık nakit penceresi eski tutarla onaylanamaz.
    await waitFor(() => expect(second).not.toBeInTheDocument());
    const split = await splitDialog();
    expect(within(split).getByText(/Ödeme koşulları değişti/)).toBeInTheDocument();
    expect(within(split).queryByRole('button', { name: /^Nakit/ })).not.toBeInTheDocument();
    await endSplit();
    await waitFor(() => expect(screen.getByLabelText('Kalan')).toHaveTextContent('₺40,00'));

    // Yeni kalan önce gösterilir; kişi sayısı ve tutar yeniden onaylanır.
    const ask = await openSplit(2);
    expect(within(ask).getByText('₺40,00')).toBeInTheDocument();
    await takeShare('Kişi 1/2', '₺20,00');
    expect(await within(await splitDialog()).findByText('Kişi 2/2')).toBeInTheDocument();
    expect(screen.getByLabelText('Kalan')).toHaveTextContent('₺20,00');
  });

  it('ana kasa "kalan değişti" derse pay kuyruğa hiç yazılmaz ve adisyon ödenmemiş kalır', async () => {
    const hub = stubHub(() => ({ kind: 'rejected', response: { v: 1, app: 't', opId: 'x', result: 'rejected', code: 'PAY_STALE', message: 'Hesap değişmiş.', boot: 'b', stateVersion: 1 } }));
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Çay', 'Tost'], '₺75,00');
    await openSplit(3);
    await takeShare('Kişi 1/3', '₺25,00');
    expect(await screen.findByText(/Hesap ana kasada değişmiş/)).toBeInTheDocument();
    // Ana kasaya sıradaki payın tutarı ve ekrandaki kalan gitti.
    expect(hub.checks).toEqual([expect.objectContaining({ type: 'PAY', mode: 'AMOUNT', amount: 2500, expectedRemaining: 7500 })]);
    expect(hub.sent).toEqual([]);
    hub.restore();
    srv.net.down = false;
    await waitFor(() => expect(srv.applied).toHaveLength(2));
    await wait(200);
    expect(pays(srv)).toEqual([]);
  });

  it('öbür kasa sunucuda ödeme aldıysa alınan pay sessizce işlenmez; karar verilince kalan yeniden bölünür', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const [ticket] = srv.tickets.values();
    await wait(100);
    srv.net.down = true;
    await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 8000 });
    await openSplit(3);
    await takeShare('Kişi 1/3', '₺20,00');
    await openShare('Kişi 2/3', '₺20,00');
    srv.otherDevice(ticket.id, { type: 'PAY', paymentMethodId: CASH, amount: 1000 });
    srv.net.down = false;
    const split = await splitDialog();
    expect(await within(split).findByText(/Ödeme koşulları değişti/)).toBeInTheDocument();
    await screen.findByText(/^Çakışma: /); // gönderim bitti, karar bekliyor
    await endSplit();
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }));
    const conflict = await screen.findByRole('dialog', { name: /^Çakışma/ });
    expect(srv.tickets.get(ticket.id)!.payments.map((p) => p.amount)).toEqual([1000]);
    await userEvent.click(within(conflict).getByRole('button', { name: /^Alınan ₺20,00 nakdi bu adisyona işle/ }));
    const yes = within(conflict).queryByRole('button', { name: /onayla/ });
    if (yes) await userEvent.click(yes);
    await waitFor(() => expect(srv.tickets.get(ticket.id)!.payments.map((p) => p.amount)).toEqual([1000, 2000]));
    expect(srv.tickets.get(ticket.id)).toMatchObject({ status: 'OPEN', remaining: 3000 });
    expect(srv.cashDiffs).toEqual([]);
  });
});

describe('kesintide eşit bölme ve kasa', () => {
  it('kasa kapalıyken pay alınamaz', async () => {
    const srv = offlineServer({ replay: true, drawerOpen: false });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Çay', 'Tost'], '₺75,00');
    expect(screen.getByRole('button', { name: 'Böl' })).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent('Kasa başlatılmamış');
  });

  it('bölme sürerken kasa kapanırsa sıradaki pay alınamaz; alınmış pay kapanış denetimine ve sayıma tam tutarla girer', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Çay', 'Tost'], '₺75,00');
    await openSplit(3);
    await takeShare('Kişi 1/3', '₺25,00', '50');
    await openShare('Kişi 2/3', '₺25,00');

    srv.drawer.open = false;
    srv.net.down = false;
    const split = await splitDialog();
    expect(await within(split).findByText(/Ödeme koşulları değişti/)).toBeInTheDocument();
    await screen.findByText(/^Çakışma: /); // gönderim bitti, karar bekliyor
    expect(within(split).queryByRole('button', { name: /^Nakit/ })).not.toBeInTheDocument();
    await endSplit();
    await screen.findByRole('button', { name: 'Çakışmayı aç' });
    expect(screen.getByRole('button', { name: 'Böl' })).toBeDisabled();
    // Kapanış ekranının okuduğu özet: gönderilmemiş bir ödeme, 25,00 (alınan 50,00 değil).
    await waitFor(() => expect(srv.queueStatus.at(-1)).toMatchObject({ payments: 1, paymentTotal: 2500 }), { timeout: 8000 });
    expect(srv.paymentsByOp.size).toBe(0);

    srv.drawer.open = true;
    await userEvent.click(screen.getByRole('button', { name: 'Çakışmayı aç' }));
    const conflict = await screen.findByRole('dialog', { name: /^Çakışma/ });
    await userEvent.click(within(conflict).getByRole('button', { name: /^Kasayı başlattım, yeniden dene/ }));
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
    expect([...srv.tickets.values()][0].payments).toEqual([expect.objectContaining({ kind: 'CASH', amount: 2500, tendered: 5000, change: 2500, offline: true })]);
    await waitFor(() => expect(srv.queueStatus.at(-1)).toMatchObject({ payments: 0, paymentTotal: 0 }), { timeout: 8000 });
    expect(srv.cashDiffs).toEqual([]);
  });
});

describe('kesintide eşit bölme ve eşitleme', () => {
  it('100,00 üç kişi: yanıt kaybolup yeniden gönderilse de üç ödeme, aynı işlem kimlikleri ve tek kapanış', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Yüzlük'], '₺100,00');
    await openSplit(3);
    await takeShare('Kişi 1/3', '₺33,33', '50');
    const split = await splitDialog();
    await waitFor(() => expect(within(split).getByRole('status')).toHaveTextContent('Alındı ₺33,33 · Para üstü ₺16,67'));
    await takeShare('Kişi 2/3', '₺33,33');
    await takeShare('Kişi 3/3', '₺33,34', '40');
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺6,66');
    expect(srv.applied).toHaveLength(0);

    // İlk gönderimin yanıtı yolda kaybolur; internet yeniden gider.
    let lose = true;
    srv.loseResponses = () => lose && pays(srv).length > 0;
    srv.net.down = false;
    await waitFor(() => expect(pays(srv).length).toBeGreaterThan(0));
    await waitFor(() => expect(srv.net.down).toBe(true));
    const firstIds = srv.replays.flat().map((o) => o.body).filter((b) => b.type === 'PAY').map((b) => b.clientOpId);
    lose = false;
    srv.net.down = false;
    await waitFor(() => expect(srv.queueStatus.at(-1)).toMatchObject({ pending: 0, payments: 0 }), { timeout: 8000 });
    await wait(200);

    const done = pays(srv);
    expect(done.map((c) => [c.amount, c.expectedRemaining, c.tendered, c.mode])).toEqual([
      [3333, 10000, 5000, 'AMOUNT'], [3333, 6667, 3333, 'AMOUNT'], [3334, 3334, 4000, 'AMOUNT'],
    ]);
    expect(done.every((c) => c.splitLabel === undefined && c.tip === undefined && c.offline === true)).toBe(true);
    expect(new Set(done.map((c) => c.clientOpId)).size).toBe(3);
    const sent = srv.replays.flat().map((o) => o.body).filter((b) => b.type === 'PAY').map((b) => b.clientOpId);
    expect(new Set(sent)).toEqual(new Set(done.map((c) => c.clientOpId)));
    expect(firstIds.length).toBeGreaterThan(0);
    expect(srv.tickets.size).toBe(1);
    const [t] = srv.tickets.values();
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 10000, remaining: 0 });
    expect(t.payments.map((p) => p.amount)).toEqual([3333, 3333, 3334]);
    // Kapandıktan sonra adisyona başka işlem ya da kasa farkı yazılmadı.
    expect(srv.applied.at(-1)).toMatchObject({ type: 'PAY', amount: 3334 });
    expect(srv.cashDiffs).toEqual([]);
  });

  it('pencere yarıda kapatılıp yeniden açılırsa bölme güncel kalandan başlar, alınmış pay yeniden istenmez', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Yüzlük'], '₺100,00');
    await openSplit(3);
    await takeShare('Kişi 1/3', '₺33,33');
    await endSplit();
    await waitFor(() => expect(screen.getByLabelText('Kalan')).toHaveTextContent('₺66,67'));
    await openSplit(2);
    await takeShare('Kişi 1/2', '₺33,33');
    await takeShare('Kişi 2/2', '₺33,34');
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    srv.net.down = false;
    await waitFor(() => expect([...srv.tickets.values()][0]?.status).toBe('PAID'));
    expect(pays(srv).map((c) => [c.amount, c.expectedRemaining])).toEqual([[3333, 10000], [3333, 6667], [3334, 3334]]);
  });
});

describe('kesintide eşit bölmede kuruş', () => {
  it('0,02 iki kişiye birer kuruş bölünür; 0,02 üç kişiye bölünmez', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Tek kuruş', 'Tek kuruş'], '₺0,02');
    const ask = await openSplit(3);
    expect(await within(ask).findByText('Her pay en az bir kuruş olmalı.')).toBeInTheDocument();
    await userEvent.clear(within(ask).getByLabelText('Kişi sayısı'));
    await userEvent.type(within(ask).getByLabelText('Kişi sayısı'), '2{Enter}');
    await takeShare('Kişi 1/2', '₺0,01');
    await takeShare('Kişi 2/2', '₺0,01');
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    srv.net.down = false;
    await waitFor(() => expect([...srv.tickets.values()][0]?.status).toBe('PAID'));
    expect(pays(srv).map((c) => [c.amount, c.expectedRemaining])).toEqual([[1, 2], [1, 1]]);
  });

  it('0,01 bölünemez: düğme kapalı, tutar nakit düğmesiyle alınabilir', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Tek kuruş'], '₺0,01');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Böl' })).toBeDisabled();
  });

  it('999 kişi kabul edilir, 1 ve 1000 kişi kabul edilmez', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await offlineTicket(srv, ['Yüzlük'], '₺100,00');
    const ask = await openSplit(1000);
    const field = within(ask).getByLabelText('Kişi sayısı');
    expect(await within(ask).findByText('2 ile 999 arasında bir kişi sayısı girin.')).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, '1{Enter}');
    expect(await within(ask).findByText('2 ile 999 arasında bir kişi sayısı girin.')).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, '999{Enter}');
    await takeShare('Kişi 1/999', '₺0,10');
    expect(await within(await splitDialog()).findByText('Kişi 2/999')).toBeInTheDocument();
  });

  it.each([[10_000, 3], [2, 2], [10_000, 999], [999, 999], [1000, 999], [100_000_000, 999]])('%i kuruş %i kişi: hiçbir pay sıfır değil, toplam kalana eşit, paylar en çok bir kuruş ayrı', (total, parts) => {
    const plan = splitPlan(total, parts);
    expect(plan).toHaveLength(parts);
    expect(plan.reduce((a, b) => a + b, 0)).toBe(total);
    expect(Math.min(...plan)).toBeGreaterThan(0);
    expect(Math.max(...plan) - Math.min(...plan)).toBeLessThanOrEqual(1);
    expect(plan.at(-1)).toBe(Math.max(...plan));
  });
});
