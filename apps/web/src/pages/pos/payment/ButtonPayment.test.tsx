import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import type { PayButton } from '../../../lib/posFloor';
import { usePayments, type PaymentDeps } from './usePayments';

function Sale({ deps }: { deps: PaymentDeps }) {
  const p = usePayments(deps);
  return <><button onClick={p.openScreen}>Adisyon</button>{p.layer}</>;
}
const ticket = {
  id: 'first', version: 5, status: 'OPEN', tableId: 'a', total: 5000, paidTotal: 0,
  lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }], payments: [],
} as unknown as Ticket;
const button: PayButton = { name: 'Öğle', steps: [
  { type: 'CONFIRM', text: 'Kimlik görüldü mü?' }, { type: 'PAY', paymentMethodId: 'cash', note: 'Personel' },
  { type: 'PRINT' }, { type: 'DRAWER' }, { type: 'GO', to: 'TABLES' },
] };
const card = { id: 'card', kind: 'CARD', name: 'Kart', terminalType: 'CARD' } as const;
async function open(integrated = false) {
  const selected = integrated ? { ...button, steps: button.steps.map(s => s.type === 'PAY' ? { ...s, paymentMethodId: 'card' } : s) } : button;
  const runPay = vi.fn().mockResolvedValue({ ticket: { ...ticket, version: 6, status: 'PAID', paidTotal: 5000,
    payments: [{ id: 'p', paymentMethodId: 'cash', amount: 5000, status: 'SUCCESS' }] }, paymentId: 'p', queued: false });
  const kitchenPost = vi.fn().mockResolvedValue({ status: 'PRINTED', duplicate: true });
  const post = vi.fn().mockResolvedValue({ type: 'DRAWER_OPEN', status: 'OK', ok: true });
  const deps = { api: { kitchenPost, drawer: { post, get: vi.fn().mockResolvedValue({ open: true }) } },
    cashierId: 'm1', methods: integrated ? [card] : [{ id: 'cash', kind: 'CASH', name: 'Nakit' }], ops: null, staff: { name: 'Kasiyer' },
    server: ticket, settings: { payButtons: [selected] }, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run: vi.fn().mockResolvedValue(ticket), runPay, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Sale deps={deps}/>);
  await act(async () => { fireEvent.click(screen.getByText('Adisyon')); });
  const shortcut = screen.getByRole('button', { name: 'Öğle' });
  expect(shortcut).toBeEnabled();
  act(() => { shortcut.click(); shortcut.click(); });
  fireEvent.click(await screen.findByRole('button', { name: 'Devam et' }));
  const modal = await screen.findByRole('dialog', { name: integrated ? 'Kart ile ödeme' : 'Nakit ile ödeme' });
  const submit = within(modal).getByRole('button', { name: integrated ? 'Terminale gönder' : /^Ödemeyi al/ });
  return { deps, runPay, kitchenPost, post, submit, update: (patch: Partial<PaymentDeps>) => rerender(<Sale deps={{ ...deps, ...patch }}/>) };
}

it('iki tıklamada bir ödeme ve önce fiş, sonra aynı ödemeye bağlı çekmece ve masa geçişi', async () => {
  const { deps, runPay, kitchenPost, post, submit } = await open();
  expect(runPay).not.toHaveBeenCalled();
  act(() => { submit.click(); submit.click(); });
  await waitFor(() => expect(deps.onPaid).toHaveBeenCalledWith(expect.objectContaining({ id: 'first' }), 'TABLES'));
  expect(runPay).toHaveBeenCalledTimes(1);
  expect(runPay.mock.calls[0][0]).toMatchObject({ amount: 5000, note: 'Personel', paymentMethodId: 'cash' });
  expect(kitchenPost).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/drawer/payment', { ticketId: 'first', paymentId: 'p', paymentMethodId: 'cash' });
  expect(kitchenPost.mock.invocationCallOrder[0]).toBeLessThan(post.mock.invocationCallOrder[0]);
});

it.each([{ cashierId: 'm2' }, { online: false }, { server: { ...ticket, id: 'other' } }, { payAllowed: false }])(
  'onay öncesi kapsam değişirse para alınmaz (%#)', async patch => {
    const { update, runPay, submit } = await open();
    update(patch);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull());
    expect(runPay).not.toHaveBeenCalled();
  },
);
it('belirsiz ödeme sonrası cihaz ve geçiş yok', async () => {
  const { deps, runPay, submit, kitchenPost, post } = await open();
  runPay.mockRejectedValue(new TypeError('lost'));
  fireEvent.click(submit);
  await waitFor(() => expect(deps.notify).toHaveBeenCalled());
  expect(runPay).toHaveBeenCalledTimes(1);
  expect(kitchenPost).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(deps.onPaid).not.toHaveBeenCalled();
});

it('fiş doğrulanamazsa çekmece ve masa geçişi durur, ödeme kapanışı kaybolmaz', async () => {
  const { deps, submit, post, kitchenPost, runPay } = await open();
  kitchenPost.mockResolvedValue({ status: 'FAILED', duplicate: true });
  fireEvent.click(submit);
  await waitFor(() => expect(deps.onPaid).toHaveBeenCalledWith(expect.objectContaining({ status: 'PAID' }), undefined));
  expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ sticky: true }));
  expect(post).not.toHaveBeenCalled();
  expect(runPay).toHaveBeenCalledTimes(1);
});

it.each(['kasiyer değişirse', 'bağlantı kesilip geri gelirse'] as const)(
  'fiş yanıtı kaybolurken %s eski ödeme için tekrar baskı, çekmece ve geçiş yok', async durum => {
    const { deps, runPay, kitchenPost, post, submit, update } = await open();
    let lost!: () => void;
    kitchenPost.mockImplementationOnce(() => new Promise((_, reject) => { lost = () => reject(new TypeError('lost')); }));
    fireEvent.click(submit);
    await waitFor(() => expect(kitchenPost).toHaveBeenCalledTimes(1));
    if (durum === 'kasiyer değişirse') update({ cashierId: 'm2' });
    else {
      update({ online: false });
      update({ online: true });
    }
    await act(async () => lost());
    expect(kitchenPost).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
    expect(runPay).toHaveBeenCalledTimes(1);
    if (durum === 'kasiyer değişirse') expect(deps.onPaid).not.toHaveBeenCalled();
    else expect(deps.onPaid).toHaveBeenCalledWith(expect.objectContaining({ status: 'PAID' }), undefined);
    expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ sticky: true }));
  },
);

it('çekmece yanıtı beklenirken kesinti yaşanırsa ödeme korunur ve otomatik geçiş yapılmaz', async () => {
  const { deps, runPay, post, submit, update } = await open();
  let finish!: () => void;
  post.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ type: 'DRAWER_OPEN', status: 'OK', ok: true });
  }));
  fireEvent.click(submit);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  update({ online: false });
  update({ online: true });
  await act(async () => finish());
  expect(deps.onPaid).toHaveBeenCalledWith(expect.objectContaining({ status: 'PAID' }), undefined);
  expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ sticky: true }));
  expect(post).toHaveBeenCalledTimes(1);
  expect(runPay).toHaveBeenCalledTimes(1);
});

const charge = { id: 'c1', kind: 'CARD', paymentMethodId: 'card', status: 'PENDING', amount: 5000 } as const;
const pending = { ...ticket, version: 6, payments: [charge], pendingTotal: 5000 } as unknown as Ticket;
it.each(['onay', 'ret', 'kasiyer değişti', 'tutar değişti', 'bağlantı koptu'] as const)(
  'bağlı kart terminalinde tek çekim ve yalnız doğrulanan sonuca cihaz adımları (%s)', async scenario => {
    const { deps, runPay, post, kitchenPost, submit, update } = await open(true);
    runPay.mockResolvedValue({ ticket: pending, paymentId: 'c1' });
    act(() => { submit.click(); submit.click(); });
    await screen.findByText('Terminal bekleniyor');
    expect(runPay).toHaveBeenCalledTimes(1);
    expect(runPay.mock.calls[0][0]).toMatchObject({ amount: 5000, paymentMethodId: 'card', note: 'Personel' });
    expect(runPay.mock.calls[0][0]).not.toHaveProperty('externalCardConfirmed');
    expect(kitchenPost).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    if (scenario === 'kasiyer değişti') update({ server: pending, cashierId: 'm2' });
    if (scenario === 'bağlantı koptu') update({ server: pending, online: false });
    const failed = scenario === 'ret';
    const result = { ...ticket, version: 7, status: failed ? 'OPEN' : 'PAID', paidTotal: failed ? 0 : 5000,
      payments: [{ ...charge, status: failed ? 'FAILED' : 'SUCCESS', amount: scenario === 'tutar değişti' ? 4900 : 5000 }] } as unknown as Ticket;
    update({ server: result });
    if (failed) fireEvent.click(await screen.findByRole('button', { name: 'Ödeme ekranına dön' }));
    await waitFor(() => expect(screen.queryByText('Terminal bekleniyor')).toBeNull());
    if (scenario === 'onay') {
      await waitFor(() => expect(deps.onPaid).toHaveBeenCalledWith(result, 'TABLES'));
      expect(kitchenPost).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith('/drawer/payment', { ticketId: 'first', paymentId: 'c1', paymentMethodId: 'card' });
    } else {
      expect(kitchenPost).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
      expect(deps.onPaid).not.toHaveBeenCalled();
      if (!failed) expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ sticky: true }));
    }
    expect(runPay).toHaveBeenCalledTimes(1);
  },
);

it('terminal ayrı cihaza dönerse eski onayla çekim yapılmaz', async () => {
  const { update, runPay, submit } = await open(true);
  update({ methods: [{ ...card, terminalAvailable: false }] });
  fireEvent.click(submit);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kart ile ödeme' })).toBeNull());
  expect(runPay).not.toHaveBeenCalled();
});

it('kart isteği yanıtsız kalırsa kasiyeri ikinci çekime yönlendirmez', async () => {
  const { deps, runPay, submit, kitchenPost, post } = await open(true);
  runPay.mockRejectedValue(new TypeError('lost'));
  fireEvent.click(submit);
  await waitFor(() => expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({
    sticky: true, text: expect.stringContaining('Kartı yeniden çekmeyin'),
  })));
  expect(runPay).toHaveBeenCalledTimes(1);
  expect(kitchenPost).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(deps.onPaid).not.toHaveBeenCalled();
});
