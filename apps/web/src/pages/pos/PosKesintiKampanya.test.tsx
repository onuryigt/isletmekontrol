/**
 * Kesintide otomatik kampanya ve servis bedeli (ekran): `GET /pos/terminal/ops`
 * ile gelen kurallar ekrandaki toplama ve alınan nakde yansır; kural gelmediyse
 * fiyat değişince ödeme açılmaz.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';

import type { TerminalOps } from '../../lib/posTicketOps';
import { autoPromo, autoPromotions, autoService, terminalOps } from './offline/hub/fiyatOrnekleri';
import { offlineServer, renderPos, stubHub } from './offlineTestKit';

let hub: ReturnType<typeof stubHub> | null = null;
afterEach(() => {
  hub?.restore();
  hub = null;
  sessionStorage.clear();
  localStorage.clear();
});

/** Yoğun makinede ekran birkaç saniyede yetişmeyebilir. */
const slow = { timeout: 20_000 };
const total = (text: string) => waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(text), slow);
const tap = async (name: RegExp) => userEvent.click(await screen.findByRole('button', { name }, slow));
const CAY = /^Çay, ₺/;
const TOST = /^Tost, ₺/;
const cash = () => screen.getByRole('button', { name: 'Nakit ile öde' });

/** 75,00 ve üstünde %10; çay 15,00, tost 60,00. */
const threshold = terminalOps({ autoPromotions: autoPromotions(autoPromo({ name: 'Sepet', scope: 'TICKET', minSubtotal: 7_500 })) });

async function start(ops: TerminalOps | null, factory = new IDBFactory()) {
  const srv = offlineServer({ replay: true, ops });
  const view = renderPos(srv, { signedIn: true, factory });
  await screen.findByRole('button', { name: CAY }, slow);
  return { srv, view, factory };
}

/** Nakit penceresi: 100,00 alındı, para üstü `change`. */
async function payCash(change: string) {
  await waitFor(() => expect(cash()).toBeEnabled(), slow);
  await userEvent.click(cash());
  const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }, slow);
  await userEvent.click(within(dialog).getByRole('button', { name: '₺100,00 alındı' }));
  expect(within(dialog).getByLabelText('Para üstü')).toHaveTextContent(change);
  await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
  const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow);
  expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent(change);
}

describe('kesintide otomatik kampanya ve servis bedeli (ekran)', () => {
  it('eşik geçilince indirim ekrana ve nakde yansır', async () => {
    const { srv } = await start(threshold);
    srv.net.down = true;
    await tap(TOST);
    await total('₺60,00');
    await tap(CAY);
    await total('₺67,50');
    await payCash('₺32,50');
  });

  it('kampanyalı tutar servis bedelini de taşır: 75,00 − 7,50 + %10', async () => {
    const { srv } = await start({ ...threshold, policy: autoService('PERCENT', 1000, ['TAKEAWAY']) });
    srv.net.down = true;
    await tap(TOST);
    await total('₺66,00');
    await tap(CAY);
    await total('₺74,25');
    await payCash('₺25,75');
  });

  it('ikinci kasa: ana kasaya sorulan ve kaydedilen tutar kampanyalı nettir', async () => {
    hub = stubHub(() => ({ kind: 'accepted', response: { v: 1, app: 't', opId: 'x', result: 'accepted', boot: 'b', stateVersion: 1 } }));
    const { srv } = await start(threshold);
    srv.net.down = true;
    await tap(TOST);
    await tap(CAY);
    await total('₺67,50');
    await payCash('₺32,50');
    expect(hub.checks).toEqual([expect.objectContaining({ type: 'PAY', amount: 6_750, expectedRemaining: 6_750, tendered: 10_000 })]);
    await waitFor(() => expect(hub!.sent).toHaveLength(1));
  });

  it('sayfa kesikken yenilense de kurallar cihazdan okunur', async () => {
    const { srv, view, factory } = await start(threshold);
    await waitFor(() => expect(cash()).toBeInTheDocument());
    srv.net.down = true;
    await tap(TOST);
    await tap(CAY);
    await total('₺67,50');
    view.unmount();
    renderPos(srv, { signedIn: true, factory });
    await total('₺67,50');
    await waitFor(() => expect(cash()).toBeEnabled(), slow);
  });

  it('kesikken ekran kilitlenip yeniden girilse de kurallar unutulmaz', async () => {
    const srv = offlineServer({ replay: true, ops: threshold });
    renderPos(srv);
    await tap(/^Ayşe Yılmaz$/);
    await userEvent.keyboard('1234{Enter}');
    await screen.findByRole('button', { name: CAY }, slow);
    await new Promise((r) => setTimeout(r, 500)); // çevrimdışı PIN kaydı arka planda yazılır
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: 'Ekranı kilitle' }));
    await tap(/^Ayşe Yılmaz, çevrimdışı girebilir/);
    await userEvent.keyboard('1234{Enter}');
    await tap(TOST);
    await tap(CAY);
    await total('₺67,50');
    await waitFor(() => expect(cash()).toBeEnabled(), slow);
  });

  it.each([
    ['kampanya alanı olmayan eski sunucu', terminalOps({ autoPromotions: undefined })],
    ['ucu bilmeyen eski sunucu', null],
  ])('%s: kesintide ürün eklenince ödeme açılmaz, nedeni yazar', async (_, ops) => {
    const { srv } = await start(ops);
    srv.net.down = true;
    await tap(TOST);
    expect(await screen.findByText(/Hesap tutarı doğrulanamadı/, undefined, slow)).toBeInTheDocument();
    expect(screen.getByText('Tahmini toplam')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 1_000)); // ekran yerleştikten sonra da kapalı
    expect(cash()).toBeDisabled();
  });

  it.each([
    ['kampanya alanı olmayan eski sunucu', terminalOps({ autoPromotions: undefined })],
    ['ucu bilmeyen eski sunucu', null],
  ])('%s: kesintide ürün eklenmediyse sunucunun son neti alınır', async (_, ops) => {
    const { srv } = await start(ops);
    await tap(TOST);
    await waitFor(() => expect(srv.applied).toHaveLength(1), slow);
    await total('₺60,00');
    srv.net.down = true;
    expect(screen.queryByText(/Hesap tutarı doğrulanamadı/)).not.toBeInTheDocument();
    await payCash('₺40,00');
  });
});

it('saat kayması fiyatı değiştirirse kasiyere nedeni gösterir ve nakdi durdurur', async () => {
  const now = Date.now();
  const ops = terminalOps({ autoPromotions: {
    ...autoPromotions(autoPromo({ endsAt: new Date(now + 5 * 60000).toISOString() })),
    serverNow: new Date(now + 10 * 60000).toISOString(),
  } });
  const { srv } = await start(ops);
  srv.net.down = true;
  await tap(TOST);
  expect(await screen.findByText(/Kasa saatini kontrol edin/, undefined, slow)).toBeVisible();
  expect(cash()).toBeDisabled();
  expect(srv.paymentsByOp.size).toBe(0);
});
