/**
 * §24: kesintide ikinci kasadan nakit (ana kasa yolu), ekran düzeyi: parayı almadan
 * önce ana kasadan ayırma, tam nakit ve para üstü, "başka kasada ödeme alınıyor" /
 * "kalan değişti" uyarısı, ana kasa yanıt vermeyince doğrulamaya kadar tahsilat engeli.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { offlineServer, renderPos, stubHub } from './offlineTestKit';

let hub: ReturnType<typeof stubHub> | null = null;
afterEach(() => {
  hub?.restore();
  hub = null;
  sessionStorage.clear();
  localStorage.clear();
});

/** Kesikte iki ürünlü adisyon (₺75,00) ve nakit ödeme penceresi, ₺100,00 alındı. */
async function cashDialog(srv: ReturnType<typeof offlineServer>) {
  renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  srv.net.down = true;
  await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
  await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺75,00'));
  const cash = screen.getByRole('button', { name: 'Nakit ile öde' });
  await waitFor(() => expect(cash).toBeEnabled());
  await userEvent.click(cash);
  const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
  await userEvent.click(within(dialog).getByRole('button', { name: '₺100,00 alındı' }));
  return dialog;
}

const rejected = (code: 'PAY_BUSY' | 'PAY_STALE', message: string) => (id = '') => ({
  kind: 'rejected' as const,
  response: { v: 1, app: 't', opId: 'x', result: 'rejected' as const, code, message, boot: 'b', stateVersion: 1,
    ticket: code === 'PAY_BUSY' ? { id, tableId: null, label: 'Satış', version: 1, lines: [
      { id: '1', name: 'Çay', quantity: 1, total: 3500, note: null },
      { id: '2', name: 'Tost', quantity: 1, total: 4000, note: null },
    ], total: 7500, paid: 0, lockedBy: null } : undefined },
});

describe('§24 ikinci kasadan kesintide nakit (ekran)', () => {
  it('ana kasa ayırmayı verdi: tam nakit, para üstü gösterilir; kesin kayıt fiş işaretiyle ana kasaya gider', async () => {
    hub = stubHub(() => ({ kind: 'accepted', response: { v: 1, app: 't', opId: 'x', result: 'accepted', boot: 'b', stateVersion: 1 } }));
    const srv = offlineServer({ replay: true });
    const dialog = await cashDialog(srv);
    expect(within(dialog).getByLabelText('Para üstü')).toHaveTextContent('₺25,00');
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺25,00');
    expect(hub.checks).toEqual([expect.objectContaining({ type: 'PAY', amount: 7500, tendered: 10000 })]);
    await waitFor(() => expect(hub!.sent).toHaveLength(1));
  });

  it('PAY_BUSY bilgi, engel değil: "başka kasada (ad) ödeme alınıyor olabilir" + "Yine de al" ile ödeme alınır', async () => {
    hub = stubHub(rejected('PAY_BUSY', 'Başka kasada (Kasa 3) ödeme alınıyor olabilir. Önce oraya sorun.'));
    const srv = offlineServer({ replay: true });
    const dialog = await cashDialog(srv);
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    expect(await within(dialog).findByText(/Başka kasada \(Kasa 3\) ödeme alınıyor olabilir\. Önce oraya sorun\./)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).not.toBeInTheDocument();
    expect(hub.sent).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yine de al' }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺25,00');
    // Karar anında durum bir kez daha soruldu; uyarı sürse de açık kararla tek kayıt gitti.
    expect(hub.checks).toHaveLength(2);
    expect(hub.checks[1]).toMatchObject({ type: 'PAY', amount: 7500, tendered: 10000 });
    await waitFor(() => expect(hub!.sent).toHaveLength(1));
    srv.net.down = false;
    await waitFor(() => expect(srv.applied.filter((c) => c.type === 'PAY')).toHaveLength(1));
  });

  it.each([
    ['ana kasa bu arada tahsile başladı', { ...rejected('PAY_BUSY', 'Ana kasada ödeme işlemi sürüyor (Kasa 1). İşlem bitene kadar para almayın.')().response, paymentInProgress: true as const }, /Ana kasada ödeme işlemi sürüyor \(Kasa 1\)/],
    ['hesap bu arada değişti', rejected('PAY_STALE', 'Hesap değişmiş: kalan 2500.')().response, /Hesap ana kasada değişmiş/],
  ])('uyarı açıkken %s: eski "Yine de al" kararı geçmez, para alınmaz', async (_, later, text) => {
    let asked = 0;
    const first = rejected('PAY_BUSY', 'Başka kasada (Kasa 3) ödeme alınıyor olabilir. Önce oraya sorun.');
    hub = stubHub(id => (++asked === 1 ? first(id) : { kind: 'rejected' as const, response: later }));
    const srv = offlineServer({ replay: true });
    const dialog = await cashDialog(srv);
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Yine de al' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yine de al' })).not.toBeInTheDocument();
    expect(hub.sent).toEqual([]);
    srv.net.down = false;
    await new Promise((r) => setTimeout(r, 100));
    expect(srv.applied.filter((c) => c.type === 'PAY')).toEqual([]);
  });

  it.each(['kesinti', 'eksik fiyat', 'bakiye değişti', 'indirim', 'servis', 'kalan', 'fiyat belirsiz', 'ana kasa tahsilatta'])('Yine de al öncesinde tekrar kontrol eder · %s', async durum => {
    let first = true;
    hub = stubHub(id => {
      const busy = rejected('PAY_BUSY', 'Başka kasada ödeme var')(id);
      if (first) { first = false; return busy; }
      if (durum === 'kesinti') return { kind: 'unreachable' };
      if (durum === 'bakiye değişti') return rejected('PAY_STALE', 'Hesap değişti')(id);
      if (durum === 'ana kasa tahsilatta') {
        Object.assign(busy.response, { paymentInProgress: true });
        return busy;
      }
      if (durum === 'fiyat belirsiz') {
        Object.assign(busy.response.ticket!, { priceIncomplete: true });
        return busy;
      }
      if (['indirim', 'servis', 'kalan'].includes(durum)) {
        Object.assign(busy.response.ticket!, durum === 'kalan' ? { remaining: 6000 } : { net: durum === 'indirim' ? 6000 : 8000 });
        return busy;
      }
      Object.assign(busy.response.ticket!.lines[0], { incomplete: true });
      return busy;
    });
    const dialog = await cashDialog(offlineServer({ replay: true }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Yine de al' }));
    const reason = durum === 'kesinti' ? /Ana kasa yanıt vermedi. Para almadan önce bağlantıyı kontrol edin/ :
      durum === 'ana kasa tahsilatta' ? /Ana kasada ödeme işlemi sürüyor. İşlem bitene kadar para almayın/ :
      durum === 'bakiye değişti' ? /Hesap ana kasada değişmiş/ : /Tutar doğrulanamadı. Para almayın/;
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Yine de al' })).not.toBeInTheDocument();
    expect(hub.checks).toHaveLength(2);
    expect(hub.sent).toEqual([]);
  });

  it('"Yine de al" beklerken başka kasa ödeme aldıysa pencere kapanır, nedeni kasiyer kapatana kadar durur', async () => {
    let first = true;
    hub = stubHub(id => {
      const busy = rejected('PAY_BUSY', 'Başka kasada ödeme var')(id);
      if (first) { first = false; return busy; }
      return { kind: 'rejected' as const, response: { ...busy.response, code: 'PAY_STALE' as const, message: 'Hesap değişmiş: kalan 4000.', ticket: { ...busy.response.ticket!, paid: 3500 } } };
    });
    const dialog = await cashDialog(offlineServer({ replay: true }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Yine de al' }));
    const uyari = /Hesap değişmiş\..*Para almayın/;
    expect(await screen.findByText(uyari)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull());
    await new Promise((r) => setTimeout(r, 4_600));
    expect(screen.getByText(uyari)).toBeVisible();
    expect(hub.sent).toEqual([]);
  });

  it('ana kasa fiyatı doğrulayamıyorsa ham kuruş mesajını göstermez ve ödeme göndermez', async () => {
    hub = stubHub(id => {
      const reply = rejected('PAY_STALE', 'Hesap değişmiş: kalan 4000.')(id);
      const ticket = rejected('PAY_BUSY', '')(id).response.ticket!;
      Object.assign(ticket.lines[0], { incomplete: true });
      return { ...reply, response: { ...reply.response, ticket: { ...ticket, paid: 3500 } } };
    });
    const dialog = await cashDialog(offlineServer({ replay: true }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    expect(await screen.findByText(/Tutar doğrulanamadı. Para almayın/)).toBeVisible();
    expect(screen.queryByText(/kalan 4000/)).toBeNull();
    expect(hub.sent).toEqual([]);
  });

  it('PAY_STALE (kalan değişti): para alınmaz, kasiyer uyarıyı görür, kuyruğa ödeme yazılmaz', async () => {
    hub = stubHub(rejected('PAY_STALE', 'Hesap değişmiş: kalan 2500.'));
    const srv = offlineServer({ replay: true });
    const dialog = await cashDialog(srv);
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    expect(await screen.findByText(/Hesap ana kasada değişmiş/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Yine de al' })).not.toBeInTheDocument();
    expect(hub.sent).toEqual([]);
    srv.net.down = false;
    await new Promise((r) => setTimeout(r, 100));
    expect(srv.applied.filter((c) => c.type === 'PAY')).toEqual([]);
  });

  it('ayırma yanıtı yoksa para alınmaz, ana kasa onaylayınca tek ödeme gider', async () => {
    let ready = false;
    hub = stubHub(() => ready
      ? { kind: 'accepted', response: { v: 1, app: 't', opId: 'x', result: 'accepted', boot: 'b', stateVersion: 1 } }
      : { kind: 'unreachable' });
    const srv = offlineServer({ replay: true });
    const dialog = await cashDialog(srv);
    const confirm = () => userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    await confirm();
    expect(await screen.findByText(/kalan tutarı doğrulamadan para almayın/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).not.toBeInTheDocument();
    expect(hub.sent).toEqual([]);
    expect(srv.paymentsByOp.size).toBe(0);
    ready = true;
    await confirm();
    expect(await screen.findByRole('dialog', { name: 'Ödeme alındı' })).toBeInTheDocument();
    expect(hub.checks).toHaveLength(2);
    await waitFor(() => expect(hub!.sent).toHaveLength(1));
    hub.restore();
    hub = null;
    srv.net.down = false;
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
  });
});

describe('kesintide indirimli adisyona ürün eklenince ödeme (ekran)', () => {
  /** Yoğun makinede ekran bir saniyede yetişmeyebilir. */
  const slow = { timeout: 15_000 };
  /** Sunucunun her yanıtındaki adisyona %10 indirim ekler; `cap` verilmezse eski sunucu gibi tavan alanı yoktur. */
  function withDiscount(srv: ReturnType<typeof offlineServer>, cap: { maxAmount?: number | null }) {
    const real = srv.fetchImpl;
    const patch = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(patch);
      if (!v || typeof v !== 'object') return v;
      const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, patch(x)])) as Record<string, unknown>;
      if (!Array.isArray(o.lines) || !Array.isArray(o.payments) || typeof o.total !== 'number') return o;
      const amount = Math.round(o.total / 10);
      const total = o.total - amount;
      return { ...o, subtotal: o.total, discountTotal: amount, total, remaining: total, discount: { type: 'PERCENT', value: 1000, amount, name: 'Öğrenci', reason: null, byName: null, ...cap } };
    };
    srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await real(input, init);
      const text = await res.text();
      return new Response(text ? JSON.stringify(patch(JSON.parse(text))) : null, { status: res.status, headers: res.headers });
    }) as typeof fetch;
    return srv;
  }

  /** Bağlantı varken çay (₺15,00, net ₺13,50), kesikte tost (₺60,00) eklenir. */
  async function addOffline(cap: { maxAmount?: number | null }) {
    const srv = withDiscount(offlineServer({ replay: true }), cap);
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }, slow));
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺13,50'), slow);
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺67,50'), slow);
  }

  it('tavan biliniyorsa net tutar hesaplanır ve nakit alınır', async () => {
    await addOffline({ maxAmount: null });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled(), slow);
    expect(screen.queryByText(/Hesap tutarı doğrulanamadı/)).not.toBeInTheDocument();
  });

  it('tavan bilinmiyorsa ödeme durur ve nedeni yazar; ürün eklemek sürer', async () => {
    await addOffline({});
    expect(await screen.findByText(/Hesap tutarı doğrulanamadı/, undefined, slow)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺121,50'), slow);
    // Düğme işlem sürerken de kısa süre kapalıdır: ekran yerleştikten sonra da kapalı kaldığına bakılır.
    await new Promise((r) => setTimeout(r, 1_000));
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
  });
});
