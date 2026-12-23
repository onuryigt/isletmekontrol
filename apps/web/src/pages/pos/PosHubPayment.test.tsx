/**
 * §24: kesintide ikinci kasadan nakit (ana kasa yolu), ekran düzeyi: parayı almadan
 * önce ana kasadan ayırma, tam nakit ve para üstü, "başka kasada ödeme alınıyor" /
 * "kalan değişti" uyarısı, ana kasaya ulaşılamayınca kuyruk bilgisi.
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

const rejected = (code: 'PAY_BUSY' | 'PAY_STALE', message: string) => (id: string) => ({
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
    // Tutar yeniden doğrulandı; kesin kayıt ana kasaya gitti.
    expect(hub.checks).toHaveLength(2);
    await waitFor(() => expect(hub!.sent).toHaveLength(1));
  });

  it.each(['kesinti', 'eksik fiyat', 'bakiye değişti'])('Yine de al öncesinde tekrar kontrol eder · %s', async durum => {
    let first = true;
    hub = stubHub(id => {
      const busy = rejected('PAY_BUSY', 'Başka kasada ödeme var')(id);
      if (first) { first = false; return busy; }
      if (durum === 'kesinti') return { kind: 'unreachable' };
      if (durum === 'bakiye değişti') return rejected('PAY_STALE', 'Hesap değişti')(id);
      Object.assign(busy.response.ticket!.lines[0], { incomplete: true });
      return busy;
    });
    const dialog = await cashDialog(offlineServer({ replay: true }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Yine de al' }));
    expect(await screen.findByText(/Tutar doğrulanamadı|Hesap ana kasada değişmiş/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Yine de al' })).not.toBeInTheDocument();
    expect(hub.checks).toHaveLength(2);
    expect(hub.sent).toEqual([]);
  });

  it('eski sürüm ana kasa bakiye değiştiği halde "başka kasada" derse "Yine de al" çıkmaz', async () => {
    hub = stubHub(id => {
      const busy = rejected('PAY_BUSY', 'Başka kasada ödeme var')(id);
      busy.response.ticket!.paid = 3500;
      return busy;
    });
    const dialog = await cashDialog(offlineServer({ replay: true }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    expect(await within(dialog).findByText(/Tutar doğrulanamadı/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Yine de al' })).not.toBeInTheDocument();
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

  it('ana kasaya ulaşılamadı: ödeme bu cihazda kuyrukta, kasiyere bilgi; bağlantı gelince buluta tek ödeme', async () => {
    hub = stubHub(() => ({ kind: 'unreachable' }));
    const srv = offlineServer({ replay: true });
    const dialog = await cashDialog(srv);
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));
    expect(await screen.findByText(/Ana kasaya ulaşılamadı: ödeme bu cihazda bekliyor/)).toBeInTheDocument();
    expect(await screen.findByRole('dialog', { name: 'Ödeme alındı' })).toBeInTheDocument();
    expect(hub.sent).toEqual([]);
    hub.restore();
    hub = null;
    srv.net.down = false;
    await waitFor(() => expect(srv.paymentsByOp.size).toBe(1));
  });
});
