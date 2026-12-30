import { PosShellContext } from '../PosShell';
import { ApiError } from '../../../api/client';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import type { OpsDiscount } from '../../../lib/posTicketOps';
import type { PayButton } from '../../../lib/posFloor';
import { terminalOps } from '../offlineTestKit';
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
async function open(integrated: boolean | 'external' = false, overrides: Partial<PaymentDeps> = {}, beforeDialog = false) {
  const selected = integrated ? { ...button, steps: button.steps.map(s => s.type === 'PAY' ? { ...s, paymentMethodId: 'card' } : s) } : button;
  const runPay = vi.fn().mockImplementation(async ({ tendered = 5000 }) => ({ ticket: { ...ticket, version: 6, status: 'PAID', paidTotal: 5000,
    payments: [{ id: 'p', kind: 'CASH', paymentMethodId: 'cash', amount: 5000, tendered, change: tendered - 5000, status: 'SUCCESS' }] }, paymentId: 'p', queued: false }));
  const kitchenPost = vi.fn().mockResolvedValue({ status: 'PRINTED', duplicate: true });
  const post = vi.fn().mockResolvedValue({ type: 'DRAWER_OPEN', status: 'OK', ok: true });
  const deps = { api: { kitchenPost, drawer: { post, get: vi.fn().mockResolvedValue({ open: true }) } },
    cashierId: 'm1', methods: integrated ? [integrated === 'external' ? { ...card, terminalAvailable: false } : card] : [{ id: 'cash', kind: 'CASH', name: 'Nakit' }], ops: null, staff: { name: 'Kasiyer' },
    server: ticket, settings: { payButtons: [selected] }, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run: vi.fn().mockResolvedValue(ticket), runPay, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(), ...overrides,
  } as unknown as PaymentDeps;
  const { rerender, unmount } = render(<Sale deps={deps}/>);
  await act(async () => { fireEvent.click(screen.getByText('Adisyon')); });
  const shortcut = screen.getByRole('button', { name: 'Öğle' });
  expect(shortcut).toBeEnabled();
  act(() => { shortcut.click(); shortcut.click(); });
  const proceed = await screen.findByRole('button', { name: 'Devam et' });
  if (overrides.currency === 'EUR') expect(screen.getByText(/Kimlik görüldü/)).toHaveTextContent('€');
  fireEvent.click(proceed);
  const submit = beforeDialog ? shortcut : within(await screen.findByRole('dialog', {
    name: integrated ? 'Kart ile ödeme' : 'Nakit ile ödeme',
  })).getByRole('button', { name: integrated === 'external' ? 'Cihazda onaylandı, kaydet' : integrated ? 'Terminale gönder' : /^Ödemeyi al/ });
  return { deps, runPay, kitchenPost, post, submit, unmount, update: (patch: Partial<PaymentDeps>) => rerender(<Sale deps={{ ...deps, ...patch }}/>) };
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
  expect(screen.getByRole('dialog')).toHaveAccessibleName(button.name);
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
it.each(['onay', 'ret', 'kasiyer değişti', 'tutar değişti', 'aynı işlem iki satırda', 'bağlantı koptu'] as const)(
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
    if (scenario === 'aynı işlem iki satırda') result.payments.push({ ...result.payments[0] });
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

const shared = { active: false, onlineHold: true, allowCash: true, cardLater: false };
it.each(['onay', 'çekilmedi', 'para birimi', 'bağlantı', 'ana kasa kaybı', 'yöntem', 'yanıt kaybı'] as const)(
  'ayrı kart cihazı için tutar ayrılır, yalnız açık vazgeçiş ayırmayı bırakır (%s)', async scenario => {
    const prepareExternal = vi.fn().mockResolvedValue(undefined);
    const cancelExternal = vi.fn();
    const { deps, runPay, submit, post, kitchenPost, update } = await open('external', { queue: shared, prepareExternal, cancelExternal });
    expect(prepareExternal).toHaveBeenCalledWith('card', 5000, ticket, { mode: 'FULL', tip: 0 });
    expect(runPay).not.toHaveBeenCalled();
    if (scenario === 'para birimi') update({ currency: 'EUR' });
    if (scenario === 'çekilmedi') fireEvent.click(screen.getByRole('button', { name: 'Çekim yapılmadı' }));
    if (scenario === 'bağlantı') update({ online: false });
    if (scenario === 'ana kasa kaybı') update({ queue: { ...shared, cardCheckPending: true, onlineHold: false } });
    if (scenario === 'yöntem') update({ methods: [card] });
    if (scenario === 'onay' || scenario === 'yanıt kaybı') {
      if (scenario === 'yanıt kaybı') runPay.mockRejectedValue(new TypeError('lost'));
      else runPay.mockResolvedValue({ ticket: { ...ticket, version: 6, status: 'PAID', paidTotal: 5000,
        payments: [{ ...charge, status: 'SUCCESS' }] }, paymentId: 'c1' });
      act(() => { submit.click(); submit.click(); });
      await waitFor(() => expect(runPay).toHaveBeenCalledTimes(1));
      expect(runPay.mock.calls[0][0]).toMatchObject({ externalCardConfirmed: true, paymentMethodId: 'card', amount: 5000 });
    } else expect(runPay).not.toHaveBeenCalled();
    await waitFor(() => expect(cancelExternal).toHaveBeenCalledWith(scenario !== 'çekilmedi'));
    expect(cancelExternal).toHaveBeenCalledTimes(1);
    if (scenario === 'onay') {
      expect(deps.onPaid).toHaveBeenCalledWith(expect.objectContaining({ status: 'PAID' }), 'TABLES');
      expect(kitchenPost).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledTimes(1);
    } else {
      expect(deps.onPaid).not.toHaveBeenCalled();
      expect(kitchenPost).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
      if (scenario !== 'çekilmedi') expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ sticky: true }));
    }
  },
);

it('ayırma beklerken kasiyer değişirse cihaz ekranı açılmaz ve kullanılmayan ayırma bırakılır', async () => {
  let finish!: () => void;
  const prepareExternal = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const cancelExternal = vi.fn();
  const { runPay, update } = await open('external', { queue: shared, prepareExternal, cancelExternal }, true);
  await waitFor(() => expect(prepareExternal).toHaveBeenCalledTimes(1));
  update({ cashierId: 'm2' });
  await act(async () => finish());
  expect(cancelExternal).toHaveBeenCalledWith(false);
  expect(runPay).not.toHaveBeenCalled();
  expect(screen.queryByText('Cihazda onaylandı, kaydet')).toBeNull();
});

it('ayrı cihaz onayı gösterildikten sonra ekran kapanırsa ayırmayı incelemede bırakır', async () => {
  const cancelExternal = vi.fn();
  const { unmount, runPay } = await open('external', { queue: shared, prepareExternal: vi.fn(), cancelExternal });
  await act(async () => unmount());
  expect(cancelExternal).toHaveBeenCalledExactlyOnceWith(true);
  expect(runPay).not.toHaveBeenCalled();
});

it('cihaz onayıyla aynı anda gelen vazgeçiş alınan tutarın ayırmasını kaldıramaz', async () => {
  const cancelExternal = vi.fn();
  const { submit, runPay } = await open('external', { queue: shared, prepareExternal: vi.fn(), cancelExternal });
  runPay.mockRejectedValue(new TypeError('lost'));
  const decline = screen.getByRole('button', { name: 'Çekim yapılmadı' });
  await act(async () => { submit.click(); decline.click(); });
  expect(runPay).toHaveBeenCalledTimes(1);
  expect(cancelExternal).toHaveBeenCalledExactlyOnceWith(true);
});

it('ana kasa ayıramazsa kart onayı açılmaz ve ödeme gönderilmez', async () => {
  const cancelExternal = vi.fn();
  const { deps, runPay } = await open('external', { queue: shared, prepareExternal: vi.fn().mockRejectedValue(new Error('ret')), cancelExternal }, true);
  await waitFor(() => expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ sticky: true })));
  expect(screen.queryByText('Cihazda onaylandı, kaydet')).toBeNull();
  expect(cancelExternal).not.toHaveBeenCalled();
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['MEAL_CARD', 'CARD'] as const)('kart türü %s ve terminal NONE ise yalnız ayrı cihazda onaylanmış ödemeyi kaydeder', async kind => {
  const { runPay, submit, deps } = await open('external', {
    methods: [{ ...card, kind, terminalType: 'NONE', openDrawer: true }],
  });
  runPay.mockResolvedValue({ ticket: { ...ticket, version: 6, status: 'PAID', paidTotal: 5000,
    payments: [{ ...charge, kind, status: 'SUCCESS' }] }, paymentId: 'c1' });
  fireEvent.click(submit);
  await waitFor(() => expect(deps.onPaid).toHaveBeenCalledWith(expect.objectContaining({ status: 'PAID' }), 'TABLES'));
  expect(runPay).toHaveBeenCalledTimes(1);
  expect(runPay.mock.calls[0][0]).toMatchObject({ externalCardConfirmed: true, paymentMethodId: 'card', amount: 5000 });
});

it('çekmece ayarı onaydan önce kapanırsa eski düğme tahsilata başlamaz', async () => {
  const { runPay, submit, update, post } = await open();
  update({ methods: [{ id: 'cash', name: 'Nakit', kind: 'CASH', openDrawer: false }] });
  fireEvent.click(submit);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull());
  expect(runPay).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it.each(['onay', 'iptal', 'kesinti', 'kasiyer'] as const)('özel düğmede kesin not reddinden sonra yalnız yenilenen onayla cihaz adımlarına döner (%s)', async durum => {
  const { deps, submit, runPay, kitchenPost, post, update } = await open();
  runPay.mockRejectedValueOnce(new ApiError(400, 'Not girin', 'POS_PAY_NOTE_REQUIRED'));
  fireEvent.click(submit);
  const input = await screen.findByRole('textbox', { name: /Ödeme notu/ });
  const confirm = screen.getByRole('button', { name: /^Ödemeyi al/ });
  expect(confirm).toBeDisabled();
  expect(runPay).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: '  Ekip  ' } });
  if (durum === 'onay') {
    act(() => { confirm.click(); confirm.click(); });
    await waitFor(() => expect(deps.onPaid).toHaveBeenCalledWith(expect.objectContaining({ id: 'first' }), 'TABLES'));
    expect(runPay).toHaveBeenCalledTimes(2);
    expect(runPay.mock.calls[1][0]).toMatchObject({ paymentMethodId: 'cash', amount: 5000, note: 'Ekip' });
    expect(kitchenPost).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
  } else {
    if (durum === 'iptal') fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    if (durum === 'kasiyer') update({ cashierId: 'm2' });
    if (durum === 'kesinti') { update({ online: false }); update({ online: true }); }
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /Ödeme notu/ })).toBeNull());
    fireEvent.click(confirm);
    expect(runPay).toHaveBeenCalledTimes(1);
    expect(kitchenPost).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(deps.onPaid).not.toHaveBeenCalled();
  }
});

it.each(['ikinci ret', 'ayrı cihaz'] as const)('not reddi ödeme döngüsü başlatmaz (%s)', async durum => {
  const external = durum === 'ayrı cihaz';
  const { deps, runPay, submit, post, kitchenPost } = await open(external ? 'external' : false);
  runPay.mockRejectedValue(new ApiError(400, 'Not girin', 'POS_PAY_NOTE_REQUIRED'));
  fireEvent.click(submit);
  if (!external) {
    fireEvent.change(await screen.findByRole('textbox', { name: /Ödeme notu/ }), { target: { value: 'Ekip' } });
    fireEvent.click(screen.getByRole('button', { name: /^Ödemeyi al/ }));
  }
  await waitFor(() => expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ sticky: true })));
  expect(screen.queryByRole('textbox', { name: /Ödeme notu/ })).toBeNull();
  expect(runPay).toHaveBeenCalledTimes(external ? 1 : 2);
  expect(post).not.toHaveBeenCalled();
  expect(kitchenPost).not.toHaveBeenCalled();
  expect(deps.onPaid).not.toHaveBeenCalled();
});

it('düğme açıklaması zorunlu ödeme notunu doldurur ve silinirse onay verilemez', async () => {
  const { runPay, submit } = await open(false, { methods: [
    { id: 'cash', kind: 'CASH', name: 'Nakit', noteMode: 'REQUIRED', notePresets: ['Masa grubu'] },
  ] });
  const input = screen.getByRole('textbox', { name: /Ödeme notu/ });
  expect(input).toHaveValue('Personel');
  expect(submit).toBeEnabled();
  fireEvent.change(input, { target: { value: '' } });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Masa grubu' }));
  fireEvent.click(submit);
  await waitFor(() => expect(runPay).toHaveBeenCalledTimes(1));
  expect(runPay.mock.calls[0][0]).toMatchObject({ amount: 5000, note: 'Masa grubu' });
});

it('not için yeniden onay istendiğinde alınan nakdi ve para üstünü korur', async () => {
  const { submit, runPay } = await open();
  runPay.mockRejectedValueOnce(new ApiError(400, 'Not girin', 'POS_PAY_NOTE_REQUIRED'));
  fireEvent.change(screen.getByLabelText('Alınan nakit'), { target: { value: '100' } });
  fireEvent.click(submit);
  const input = await screen.findByRole('textbox', { name: /Ödeme notu/ });
  expect(screen.getByLabelText('Alınan nakit')).toHaveValue('100');
  fireEvent.change(input, { target: { value: 'Ekip' } });
  fireEvent.click(screen.getByRole('button', { name: /^Ödemeyi al/ }));
  await waitFor(() => expect(runPay).toHaveBeenCalledTimes(2));
  expect(runPay.mock.calls[1][0]).toMatchObject({ amount: 5000, tendered: 10000, note: 'Ekip' });
});

it('tam ödeme düğmesi eksik nakitte kalan bırakmayı önermez ve tutar düzelince çalışır', async () => {
  const { runPay, submit } = await open();
  const input = screen.getByLabelText('Alınan nakit');
  fireEvent.change(input, { target: { value: '30' } });
  expect(submit).toBeDisabled();
  expect(screen.queryByText(/kalanı bırak/)).toBeNull();
  expect(screen.getByText(/Eksik:.*20,00/)).toBeVisible();
  expect(runPay).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '50' } });
  fireEvent.click(submit);
  await waitFor(() => expect(runPay).toHaveBeenCalledTimes(1));
  expect(runPay.mock.calls[0][0]).toMatchObject({ amount: 5000, tendered: 5000 });
});

it('tam ödeme düğmesi nakit sınırında kullanılamayan kısmi tahsilatı teklif etmez', async () => {
  const { runPay, submit, update } = await open();
  update({ ops: terminalOps({ cashLimit: { mode: 'BLOCK', limit: 3000 } }) });
  expect(submit).toBeDisabled();
  expect(screen.queryByRole('button', { name: /Nakit sınırını kullan/ })).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
});

it.each([
  ['yanlış ödeme türü', { kind: 'CARD' }],
  ['istenmeyen bahşiş', { tip: 100 }],
  ['farklı alınan nakit', { tendered: 6000, change: 1000 }],
  ['yanlış para üstü', { change: 100 }],
  ['yinelenen kimlik', {}],
] as const)('tam ödeme yanıtında %s varsa fiş ve çekmeceyi durdurur', async (reason, patch) => {
  const { runPay, submit, post, kitchenPost, deps } = await open();
  const row = { id: 'p', kind: 'CASH', paymentMethodId: 'cash', status: 'SUCCESS',
    amount: 5000, tendered: 5000, change: 0, ...patch };
  runPay.mockResolvedValue({ ticket: { ...ticket, version: 6, status: 'PAID', paidTotal: 5000,
    payments: reason === 'yinelenen kimlik' ? [row, row] : [row] }, paymentId: 'p' });
  fireEvent.click(submit);
  await waitFor(() => expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({
    sticky: true, text: expect.stringContaining('ödeme geçmişini kontrol edin'),
  })));
  expect(kitchenPost).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(deps.onPaid).not.toHaveBeenCalled();
  expect(runPay).toHaveBeenCalledTimes(1);
});

it.each(['Vazgeç', 'Devam et'])('onay kapanırken ikinci dokunuş arkadaki ödeme tuşuna geçmez (%s)', async action => {
  const { run, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' }, { ...ticket, total: 15000 });
  const answer = await screen.findByRole('button', { name: action });
  run.mockRejectedValue(new Error('İşlem durduruldu'));
  const tap = { detail: 1, clientX: 180, clientY: 400 };
  await act(async () => { fireEvent.click(answer, tap); });
  const pad = screen.getByRole('group', { name: 'Tuş takımı' });
  const key = within(pad).getByRole('button', { name: '2' });
  expect(key).toBeEnabled();
  fireEvent.click(key, { ...tap, clientX: 184 });
  expect(screen.getByLabelText('Ödenecek tutar')).toHaveTextContent('₺150');
  expect(runPay).not.toHaveBeenCalled();
  // Farklı konumda yeni giriş gecikmesiz, normal çift rakamlar serbest.
  fireEvent.click(key, { ...tap, clientY: 490 });
  fireEvent.click(key, { ...tap, clientY: 490 });
  expect(screen.getByLabelText('Ödenecek tutar')).toHaveTextContent('₺22');
});

it('onay sonrasında klavye ve süre geçince aynı konuma dokunma çalışır', async () => {
  await beforePayment({ type: 'DISCOUNT', discountId: 'meal' });
  const cancel = await screen.findByRole('button', { name: 'Vazgeç' });
  const tap = { detail: 1, clientX: 180, clientY: 400 };
  await act(async () => { fireEvent.click(cancel, tap); });
  const pad = screen.getByRole('group', { name: 'Tuş takımı' });
  const key = within(pad).getByRole('button', { name: '2' });
  fireEvent.click(key, { ...tap, detail: 0 });
  expect(screen.getByLabelText('Ödenecek tutar')).toHaveTextContent('₺2');
  await new Promise(resolve => setTimeout(resolve, 420));
  fireEvent.click(key, tap);
  expect(screen.getByLabelText('Ödenecek tutar')).toHaveTextContent('₺22');
});

const meal = { id: 'meal', name: 'Öğlen', scope: 'TICKET', type: 'PERCENT', value: 1000 } as const;
const discounted = { ...ticket, version: 6, total: 4500, discount: {
  name: meal.name, type: meal.type, value: meal.value, amount: 500, reason: null, byName: 'Kasiyer',
} };
async function beforePayment(first: PayButton['steps'][number], initial = ticket, canDiscount = true, closed = false, definition: OpsDiscount = meal, discountMenu?: PaymentDeps['discountMenu'], discountStaff = vi.fn(), others: OpsDiscount[] = [], discountRateCap = true) {
  const onDrawer = vi.fn();
  const runPay = vi.fn();
  const run = vi.fn().mockResolvedValue(initial);
  const notify = vi.fn();
  const ops = terminalOps({ discounts: [definition, ...others] });
  ops.discountRateCap = discountRateCap;
  ops.can.discount = canDiscount;
  ops.policy.serviceChargeType = 'PERCENT';
  ops.policy.serviceChargeValue = 1000;
  ops.reasons.DISCOUNT = [{ name: 'Misafir talebi', needsNote: false }, { name: 'Diğer', needsNote: true }];
  const deps = { api: { discountStaff, drawer: { get: vi.fn().mockResolvedValue({ open: !closed }) } },
    cashierId: 'm1', methods: [{ id: 'cash', kind: 'CASH', name: 'Nakit' }], ops, staff: { name: 'Kasiyer' },
    server: initial, discountMenu, settings: { payButtons: [{ name: 'Menü', steps: [first, { type: 'PAY', paymentMethodId: 'cash' }] }] },
    online: true, busy: false, readOnly: false, payAllowed: true, isDraft: () => false, run, runPay,
    adopt: vi.fn(), notify, onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const view = (patch: Partial<PaymentDeps>) => <PosShellContext.Provider value={{ onDrawer }}>
    <Sale deps={{ ...deps, ...patch }}/>
  </PosShellContext.Provider>;
  const { rerender } = render(view({}));
  await act(async () => { fireEvent.click(screen.getByText('Adisyon')); });
  fireEvent.click(screen.getByRole('button', { name: 'Menü' }));
  return { run, runPay, notify, onDrawer, update: (patch: Partial<PaymentDeps>) => rerender(view(patch)) };
}

it.each(['indirim', 'servis', 'kasiyer değişti', 'tutar değişti'] as const)('sunucu yanıtından sonra ekran güncellenmeden tahsilat açılmaz (%s)', async scenario => {
  const service = scenario === 'servis';
  const next = service ? { ...withService, version: 6 } : discounted;
  const { run, update, runPay, notify } = await beforePayment(service
    ? { type: 'SERVICE_CHARGE', action: 'APPLY' } : { type: 'DISCOUNT', discountId: 'meal' });
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  run.mockResolvedValue(next);
  await act(async () => { fireEvent.click(accept); });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  update({ busy: true, server: next });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  if (scenario === 'kasiyer değişti') update({ server: next, cashierId: 'm2' });
  else if (scenario === 'tutar değişti') update({ server: { ...next, total: 4900 } });
  else update({ server: next });
  if (scenario === 'indirim' || service) {
    expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', service ? '55,00' : '45,00');
  } else {
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  }
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['eksik', 'oran', 'tutar', 'üst sınır', 'fazladan indirim', 'ekran farklı', 'eski bakiye'])('adisyon indirimi uyuşmadan ödeme açılmaz (%s)', async change => {
  const { run, update, runPay, notify } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id });
  const next: Ticket = {
    ...discounted,
    total: change === 'eski bakiye' ? ticket.total : discounted.total,
    discount: change === 'eksik' ? null : {
      ...discounted.discount,
      value: change === 'oran' ? 500 : meal.value,
      amount: change === 'tutar' ? 499 : 500,
      maxAmount: change === 'üst sınır' ? 600 : null,
    },
    discounts: change === 'fazladan indirim' ? [discounted.discount, discounted.discount] : undefined,
  };
  run.mockResolvedValue(next);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  await act(async () => update({ server: change === 'ekran farklı' ? { ...next, discount: null } : next }));
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalled();
});

it.each(['üst sınır', 'sabit'] as const)('kampanya, teslimat, servis ve kısmi ödemede yalnız doğru indirimli bakiye açılır (%s)', async kind => {
  const definition = kind === 'sabit' ? { ...meal, type: 'AMOUNT' as const, value: 300 }
    : { ...meal, maxAmount: 300 };
  // Ürün 50 TL, kalem kampanyası 5 TL, adisyon kampanyası 3 TL.
  // 42 TL tabandan 3 TL indirim + 6 TL teslimat + 4 TL servis - 10 TL ödeme = 39 TL.
  const initial = { ...ticket, total: 5200, paidTotal: 1000, promoTotal: 800, serviceChargeTotal: 400,
    serviceCharge: { type: 'FIXED' as const, value: 400, amount: 400, guestCountMissing: false },
    lines: [{ ...ticket.lines[0], netTotal: 4500, promo: { name: 'Gün', amount: 500 } },
      { ...ticket.lines[0], id: 'fee', kind: 'FEE', name: 'Teslimat', netTotal: 600, total: 600 }] };
  const applied = { ...discounted.discount, type: definition.type, value: definition.value,
    amount: 300, maxAmount: kind === 'sabit' ? null : 300 };
  const next = { ...initial, version: 6, discount: applied, discounts: [applied], total: 4900 };
  const { run, update, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id }, initial, true, false, definition);
  run.mockResolvedValue(next);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: next });
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '39,00');
  expect(runPay).not.toHaveBeenCalled();
});

it('önceden kayıtlı indirimin tutarı uyuşmazsa yeniden uygulamaz ve tahsilata geçmez', async () => {
  const { notify, run, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id },
    { ...discounted, discount: { ...discounted.discount, amount: 499 } });
  await waitFor(() => expect(notify).toHaveBeenCalled());
  expect(run.mock.calls.some(([cmd]) => cmd.type === 'DISCOUNT')).toBe(false);
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
});

it('önceki indirim aynıysa ikinci kez uygulamadan ödemeye devam eder', async () => {
  const { run } = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' }, discounted);
  expect(await screen.findByLabelText('Alınan nakit')).toBeVisible();
  expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'DISCOUNT' }));
});

it('indirim yetkisi yoksa genel hata yerine adisyon yolunu gösterir', async () => {
  const { notify } = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' }, ticket, false);
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'İndirim için adisyon işlemlerini kullanın.' })));
});

it('kapalı kasada kasa açma ekranına geçer', async () => {
  const { onDrawer, runPay } = await beforePayment({ type: 'CONFIRM', text: 'Onay' }, ticket, true, true);
  await waitFor(() => expect(onDrawer).toHaveBeenCalledWith('cash'));
  expect(runPay).not.toHaveBeenCalled();
});

it('kasiyer isteğe bağlı hazır notu silerse önceki metin geri gelmez', async () => {
  const { submit, runPay } = await open(false, { methods: [
    { id: 'cash', kind: 'CASH', name: 'Nakit', noteMode: 'OPTIONAL' },
  ] });
  const input = screen.getByRole('textbox', { name: /Ödeme notu/ });
  expect(input).toHaveValue('Personel');
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.click(submit);
  await waitFor(() => expect(runPay).toHaveBeenCalledTimes(1));
  expect(runPay.mock.calls[0][0]).not.toHaveProperty('note');
});

it('ad aynı ama oran farklıysa indirim adımını atlayıp ödeme almaz', async () => {
  const { notify, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' },
    { ...discounted, discount: { ...discounted.discount, value: 2500 } });
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'İndirim için adisyon işlemlerini kullanın.' })));
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
});

it('ikinci kasada bağlantı kurulmadan harici kart onayına geçmez', async () => {
  const prepareExternal = vi.fn().mockRejectedValue(new Error('Ana kasa hazır değil'));
  const { runPay } = await open('external', {
    queue: { ...shared, onlineHold: false, cardCheckPending: true }, prepareExternal, cancelExternal: vi.fn(),
  }, true);
  await waitFor(() => expect(prepareExternal).toHaveBeenCalledOnce());
  expect(screen.queryByText('Cihazda onaylandı, kaydet')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
});


it.each([false, true])('birim değişip geri gelince özel tuş eski ödemeyi göndermez (terminal %s)', async integrated => {
  const { update, submit, runPay, post, kitchenPost } = await open(integrated, { currency: 'USD' });
  update({ currency: 'EUR' });
  update({ currency: 'USD' });
  fireEvent.click(submit);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: /ile ödeme/ })).toBeNull());
  expect(runPay).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(kitchenPost).not.toHaveBeenCalled();
});

it('özel tuş onayı ve nakit ekranı işletme biriminde açılır', async () => {
  await open(false, { currency: 'EUR' });
  const dialog = screen.getByRole('dialog', { name: 'Nakit ile ödeme' });
  expect(dialog).toHaveTextContent('€');
  expect(dialog).not.toHaveTextContent('₺');
});

it('terminal beklerken özel tuşta çekilecek tutar işletme birimindedir', async () => {
  const { submit, runPay } = await open(true, { currency: 'USD' });
  runPay.mockResolvedValue({ ticket: pending, paymentId: 'c1' });
  fireEvent.click(submit);
  await screen.findByText('Terminal bekleniyor');
  expect(screen.getByLabelText('Çekilecek tutar')).toHaveTextContent('$');
});

const categoryMeal = { ...meal, categoryRates: [{ categoryId: 'coffee', value: 2000 }] };

it('kategori indirimi aynı ad ve genel orandaki eski adisyon indirimiyle karıştırılmaz', async () => {
  const { notify, runPay, run } = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' }, discounted, true, false, categoryMeal);
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'İndirim için adisyon işlemlerini kullanın.' })));
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(run.mock.calls).toEqual([[{ type: 'SET_STAGE', stage: 'PAYING' }]]);
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['rol', 'yetki', 'oran', 'kaldırma'])('kategori indirimi onay beklerken değişirse kasadan işlem gönderilmez (%s)', async scenario => {
  const { update, run, runPay, notify } = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' }, ticket, true, false, categoryMeal);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  const changed = scenario === 'rol' ? { ...categoryMeal, restricted: true }
    : scenario === 'oran' ? { ...categoryMeal, categoryRates: [{ categoryId: 'coffee', value: 3000 }] } : categoryMeal;
  const ops = terminalOps({ discounts: scenario === 'kaldırma' ? [] : [changed] });
  ops.can.discount = scenario !== 'yetki';
  update({ ops });
  await act(async () => { fireEvent.click(accept); });
  expect(run.mock.calls).toEqual([[{ type: 'SET_STAGE', stage: 'PAYING' }]]);
  expect(runPay).not.toHaveBeenCalled();
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'İndirim için adisyon işlemlerini kullanın.' })));
});

it('kategori indirimi ödeme düğmesinde yalnız tanım kimliğiyle uygulanır ve yeni tutarı bekler', async () => {
  const initial = { ...ticket, lines: [{ ...ticket.lines[0], menuItemId: 'latte' }] };
  const menu = { items: [{ id: 'latte', categoryId: 'coffee' }], categories: [{ id: 'coffee' }] };
  const { update, run, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' }, initial, true, false, categoryMeal, menu);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  const next = { ...ticket, version: 6, total: 4000, lines: initial.lines.map(l => ({ ...l, netTotal: 4000, discount: { ...discounted.discount, value: 2000, amount: 1000 } })) };
  run.mockResolvedValue(next);
  await act(async () => { fireEvent.click(accept); });
  expect(run).toHaveBeenCalledWith({ type: 'DISCOUNT', discountId: 'meal' });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  update({ server: next });
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '40,00');
  expect(runPay).not.toHaveBeenCalled();
});

const drinksMenu = {
  items: [{ id: 'coffee', categoryId: 'hot' }, { id: 'toast', categoryId: 'food' }],
  categories: [{ id: 'hot', parentId: 'drinks' }, { id: 'drinks' }, { id: 'food' }],
};
const drinksCut = { ...meal, value: 0, name: 'İçecek 50', categoryRates: [{ categoryId: 'drinks', value: 5000 }] };
const coffee = { ...ticket.lines[0], menuItemId: 'coffee', total: 6000 };
const toast = { ...coffee, id: 'toast', name: 'Tost', menuItemId: 'toast', total: 9000 };
const reducedCoffee = { ...coffee, discount: { ...discounted.discount, name: drinksCut.name, value: 5000, amount: 3000 } };
const drinksStep = { type: 'DISCOUNT', discountId: 'meal' } as const;

it.each(['adisyon', 'kategori', 'tarife değişti', 'servis kayboldu', 'ekranda farklı', 'doğru'] as const)(
  'indirimden sonra servis ücretini net ürün tutarından doğrular (%s)', async scenario => {
    const category = scenario === 'kategori';
    const original = { type: 'PERCENT' as const, value: 1000, amount: 500, guestCountMissing: false };
    const initial = { ...ticket, total: 6100, serviceCharge: original, serviceChargeTotal: 500,
      lines: [{ ...ticket.lines[0], menuItemId: 'coffee' },
        { ...ticket.lines[0], id: 'fee', name: 'Teslimat', kind: 'FEE', menuItemId: null, total: 600 }] };
    const definition = category ? { ...drinksCut, categoryRates: [{ categoryId: 'drinks', value: 1000 }] } : meal;
    const { run, update, runPay, notify } = await beforePayment(drinksStep, initial, true, false, definition, drinksMenu);
    const accept = await screen.findByRole('button', { name: 'Devam et' });
    const correct = { ...initial, version: 6, total: 5550, serviceCharge: { ...original, amount: 450 }, serviceChargeTotal: 450,
      ...(category ? { lines: [{ ...initial.lines[0], discount: { ...discounted.discount, name: definition.name }, netTotal: 4500 }, initial.lines[1]] }
        : { discount: discounted.discount }) };
    const result = scenario === 'doğru' || scenario === 'ekranda farklı' ? correct :
      scenario === 'servis kayboldu' ? { ...correct, total: 5100, serviceCharge: null, serviceChargeTotal: 0 } :
      scenario === 'tarife değişti' ? { ...correct, total: 6000, serviceCharge: { ...original, value: 2000, amount: 900 }, serviceChargeTotal: 900 } :
      { ...correct, total: 5600, serviceCharge: original, serviceChargeTotal: 500 };
    run.mockResolvedValue(result);
    await act(async () => { fireEvent.click(accept); });
    update({ server: scenario === 'ekranda farklı' ? { ...correct, serviceCharge: original } : result });
    if (scenario === 'doğru') {
      expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '55,50');
    } else {
      await waitFor(() => expect(notify.mock.calls.length > 0 || screen.queryByLabelText('Alınan nakit') !== null).toBe(true));
      expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
      expect(notify).toHaveBeenCalled();
    }
    expect(runPay).not.toHaveBeenCalled();
  },
);

it.each(['eksik', 'yanlış indirim', 'yanlış toplam', 'ekranda farklı'])('kategori indirimini doğrulamadan tahsilata geçmez (%s)', async scenario => {
  const initial = { ...ticket, total: 15000, lines: [coffee, toast] };
  const { update, run, runPay, notify } = await beforePayment(drinksStep, initial, true, false, drinksCut, drinksMenu);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  const next = { ...initial, version: 6, total: 12000, lines: [reducedCoffee, toast] };
  const wrong = { ...next, total: 12100, lines: [{ ...reducedCoffee, discount: { ...reducedCoffee.discount, amount: 2900 } }, toast] };
  const result = scenario === 'eksik' ? { ...initial, version: 6 } : scenario === 'yanlış indirim' ? wrong :
    scenario === 'yanlış toplam' ? { ...next, total: 15000 } : next;
  run.mockResolvedValue(result);
  await act(async () => { fireEvent.click(accept); });
  update({ server: scenario === 'ekranda farklı' ? { ...wrong, total: 12000 } : result });
  await waitFor(() => expect(notify.mock.calls.length > 0 || screen.queryByLabelText('Alınan nakit') !== null).toBe(true));
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalled();
});

it('kategori tavanı, kampanya, ikram, servis ve önceki ödemenin ardından doğru kalanı açar', async () => {
  const capped = { ...drinksCut, maxAmount: 1000 };
  const gift = { ...coffee, id: 'gift', treat: { reason: null, note: null, byName: 'A' }, netTotal: 0 };
  const previous = { ...toast, paidQuantity: 1, paidAmount: 9000 };
  const initial = { ...ticket, subtotal: 21000, total: 15200, paidTotal: 9000, treatTotal: 6000,
    serviceCharge: { type: 'FIXED' as const, value: 500, amount: 500, guestCountMissing: false },
    serviceChargeTotal: 500, promoTotal: 300, lines: [coffee, previous, gift] };
  const { update, run, runPay } = await beforePayment(drinksStep, initial, true, false, capped, drinksMenu);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  const line = { ...reducedCoffee, discount: { ...reducedCoffee.discount, maxAmount: 1000, amount: 1000 }, netTotal: 5000 };
  const next = { ...initial, version: 6, total: 14200, discountTotal: 1000, lines: [line, previous, gift] };
  run.mockResolvedValue(next);
  await act(async () => { fireEvent.click(accept); });
  update({ server: next });
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '52,00');
  expect(runPay).not.toHaveBeenCalled();
});

it('kategori indirimi sonrası nakitten vazgeçip aynı düğmeye basınca 120 TL ile devam eder', async () => {
  const { update, run, runPay } = await beforePayment(drinksStep, { ...ticket, total: 15000, lines: [coffee, toast] }, true, false, drinksCut, drinksMenu);
  const next = { ...ticket, version: 6, total: 12000, lines: [reducedCoffee, toast] };
  run.mockResolvedValue(next);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: next });
  const cash = await screen.findByLabelText('Alınan nakit');
  expect(cash).toHaveAttribute('placeholder', '120,00');
  await act(async () => { fireEvent.click(within(cash.closest<HTMLElement>('[role="dialog"]')!).getByRole('button', { name: 'Vazgeç' })); });
  await waitFor(() => expect(screen.queryByLabelText('Alınan nakit')).toBeNull());
  fireEvent.click(await screen.findByRole('button', { name: 'Menü' }));
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '120,00');
  expect(run.mock.calls.filter(([cmd]) => cmd.type === 'DISCOUNT')).toHaveLength(1);
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['yeni kahve', 'menüde olmayan ürün', 'oran değişti', 'başka indirim'])('kategori indirimi kısayolu yeniden sunucu onayı ister (%s)', async scenario => {
  const row = scenario === 'oran değişti' ? { ...reducedCoffee, discount: { ...reducedCoffee.discount, value: 2000 } }
    : scenario === 'başka indirim' ? { ...reducedCoffee, discount: { ...reducedCoffee.discount, name: 'Başka' } } : reducedCoffee;
  const added = scenario === 'yeni kahve' || scenario === 'menüde olmayan ürün'
    ? [{ ...coffee, id: 'new', menuItemId: scenario === 'yeni kahve' ? 'coffee' : 'gone' }] : [];
  const { runPay } = await beforePayment(drinksStep, { ...ticket, lines: [row, toast, ...added], total: 12000 + added.length * 6000 }, true, false, drinksCut, drinksMenu);
  expect(await screen.findByRole('button', { name: 'Devam et' })).toBeVisible();
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
});

it('kategori indirimi yeni kahvede bir kez uygulanır, önceki kahveye ikinci indirim yapılmaz', async () => {
  const added = { ...coffee, id: 'new' };
  const initial = { ...ticket, version: 7, lines: [reducedCoffee, toast, added], total: 18000 };
  const { update, run, runPay } = await beforePayment(drinksStep, initial, true, false, drinksCut, drinksMenu);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  const next = { ...initial, version: 8, lines: [reducedCoffee, toast, { ...reducedCoffee, id: 'new' }], total: 15000 };
  run.mockResolvedValue(next);
  await act(async () => { fireEvent.click(accept); });
  expect(run.mock.calls.filter(([cmd]) => cmd.type === 'DISCOUNT')).toEqual([[drinksStep]]);
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  update({ server: next });
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '150,00');
  expect(runPay).not.toHaveBeenCalled();
});

const requestedAt = '2026-12-29T10:00:00.000Z';
async function discountApproval() {
  const state = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' });
  expect(state.run.mock.calls).toEqual([[{ type: 'SET_STAGE', stage: 'PAYING' }]]);
  state.run.mockClear();
  state.run.mockRejectedValueOnce(new ApiError(403, 'Onay gerekli.', 'POS_APPROVAL_REQUIRED', {
    action: 'DISCOUNT', actionLabel: 'İndirim', amount: 500, reasons: ['RULE'], requestedAt,
    details: [], approvers: [{ membershipId: 'manager', name: 'Yetkili' }],
  }));
  fireEvent.click(await screen.findByRole('button', { name: 'Devam et' }));
  const dialog = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  return { ...state, dialog };
}

it('indirim kısayolunda yönetici onayı aynı indirimle gider, yeni tutar gelmeden tahsilat açılmaz', async () => {
  const { run, update, runPay, dialog } = await discountApproval();
  run.mockResolvedValueOnce(discounted);
  for (const key of '2468') fireEvent.click(within(dialog).getByRole('button', { name: key }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Onayla' }));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  expect(run.mock.calls[1][0]).toEqual({ ...run.mock.calls[0][0], approval: { membershipId: 'manager', pin: '2468', requestedAt } });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  update({ server: discounted });
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '45,00');
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['kasiyer', 'adisyon', 'oran', 'vazgeç'])('indirim kısayolu bekleyen onayı kapatır (%s)', async scenario => {
  const { run, update, runPay, dialog } = await discountApproval();
  if (scenario === 'kasiyer') update({ cashierId: 'other' });
  if (scenario === 'adisyon') update({ server: { ...ticket, version: ticket.version + 1 } });
  if (scenario === 'oran') update({ ops: terminalOps({ discounts: [{ ...meal, value: 2000 }] }) });
  if (scenario === 'vazgeç') fireEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(run).toHaveBeenCalledOnce();
  expect(runPay).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
});

it('indirim reddi meşgul durumundan önce gelirse onay kaybolmaz ve yanlış PIN tahsilat açmaz', async () => {
  const { run, update, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: 'meal' });
  let reject!: (reason: unknown) => void;
  run.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  const confirm = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(confirm); });
  update({ busy: true });
  await act(async () => { reject(new ApiError(403, 'Onay gerekli.', 'POS_APPROVAL_REQUIRED', {
    action: 'DISCOUNT', actionLabel: 'İndirim', amount: 500, reasons: ['RULE'], requestedAt,
    details: [], approvers: [{ membershipId: 'manager', name: 'Yetkili' }],
  })); });
  update({ busy: false });
  const dialog = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
  run.mockRejectedValueOnce(new ApiError(403, 'PIN hatalı.', 'POS_APPROVER_PIN_INVALID'));
  for (const key of '1111') fireEvent.click(within(dialog).getByRole('button', { name: key }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Onayla' }));
  expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
  expect(run.mock.calls.filter(([cmd]) => cmd.type === 'DISCOUNT')).toHaveLength(2);
  expect(runPay).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
});

it.each(['indirim', 'servis', 'yönetici onayı', 'sürümsüz', 'önceki sürüm', 'başka adisyon'])('komut sonrası eski adisyon yanıtı ile tahsilat başlatmaz (%s)', async scenario => {
  const { run, runPay, notify } = scenario === 'yönetici onayı'
    ? await discountApproval()
    : await beforePayment(scenario !== 'servis'
      ? { type: 'DISCOUNT', discountId: 'meal' } : { type: 'SERVICE_CHARGE', action: 'APPLY' });
  run.mockResolvedValueOnce(scenario === 'sürümsüz' ? { ...ticket, version: undefined }
    : scenario === 'önceki sürüm' ? { ...ticket, version: ticket.version - 1 }
    : scenario === 'başka adisyon' ? { ...discounted, id: 'other' } : ticket);
  if (scenario === 'yönetici onayı') {
    const dialog = within(screen.getByRole('dialog', { name: 'Yönetici onayı' }));
    for (const key of '2468') fireEvent.click(dialog.getByRole('button', { name: key }));
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'Onayla' })); });
  } else {
    const accept = await screen.findByRole('button', { name: 'Devam et' });
    await act(async () => { fireEvent.click(accept); });
  }
  expect(run.mock.calls.at(-1)?.[0].type).toBe(scenario === 'servis' ? 'SERVICE_CHARGE' : 'DISCOUNT');
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  await waitFor(() => expect(notify).toHaveBeenCalled());
  expect(runPay).not.toHaveBeenCalled();
});

it.each([false, true])('servis kaldırma kısayolu ücret yoksa doğrudan doğru bakiyeyi açar (önceden kaldırıldı %s)', async removed => {
  const { run, runPay } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'REMOVE' },
    { ...ticket, serviceCharge: null, serviceChargeTotal: 0, serviceChargeRemoved: removed, paidTotal: 1000 });
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '40,00');
  expect(run.mock.calls.some(([cmd]) => cmd.type === 'SERVICE_CHARGE')).toBe(false);
  expect(runPay).not.toHaveBeenCalled();
});

it.each([0, 500])('servis kaldırma kısayolu tanımlı ücreti atlamaz ve cevabı doğrular (tutar %i)', async amount => {
  const initial = { ...ticket, serviceCharge: { type: 'PERCENT' as const, value: 1000, amount, guestCountMissing: false },
    serviceChargeTotal: amount, total: ticket.total + amount };
  const { run, runPay, update, notify } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'REMOVE' }, initial);
  fireEvent.click(await screen.findByText('Misafir talebi'));
  const accept = screen.getByRole('button', { name: /Servis ücretini kaldır ·/ });
  const next = amount ? { ...initial, version: 6 } : { ...ticket, version: 6, serviceCharge: null, serviceChargeTotal: 0 };
  run.mockResolvedValue(next);
  await act(async () => { fireEvent.click(accept); });
  expect(run.mock.calls.at(-1)?.[0]).toEqual({ type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE', reason: 'Misafir talebi' });
  update({ server: next });
  if (amount) {
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  } else {
    expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '50,00');
  }
  expect(runPay).not.toHaveBeenCalled();
});

const withService: Ticket = { ...ticket, total: 5500, serviceChargeTotal: 500,
  serviceCharge: { type: 'PERCENT', value: 1000, amount: 500, guestCountMissing: false } };
const withoutService = { ...ticket, version: 6, serviceCharge: null, serviceChargeTotal: 0 };

it('servis kaldırmada gerekçe ve zorunlu not olmadan komut göndermez, değişen listeyi yeniden sunar', async () => {
  const { run, runPay, update } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'REMOVE' }, withService);
  run.mockClear();
  run.mockImplementation(async cmd => {
    if (!cmd.reason) throw new ApiError(400, 'Sebep seçin.', 'POS_REASON_REQUIRED');
    if (cmd.reason !== 'Yeni neden') throw new ApiError(400, 'Sebep değişti.', 'POS_REASON_INVALID', {
      kind: 'DISCOUNT', options: [{ name: 'Yeni neden', needsNote: false }],
    });
    return withoutService;
  });
  const accept = await screen.findByRole('button', { name: /Servis ücretini kaldır ·/ });
  fireEvent.click(accept);
  fireEvent.click(screen.getByText('Diğer'));
  fireEvent.click(accept);
  expect(run).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Açıklama \(zorunlu\)/), { target: { value: '  Müşteri istedi  ' } });
  fireEvent.click(accept);
  fireEvent.click(await screen.findByText('Yeni neden'));
  expect(run.mock.calls[0][0]).toMatchObject({ reason: 'Diğer', reasonNote: 'Müşteri istedi' });
  await act(async () => { fireEvent.click(accept); });
  expect(run.mock.calls[1][0].reason).toBe('Yeni neden');
  update({ server: withoutService });
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '50,00');
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['onay', 'kasiyer değişti', 'iptal'])('servis kaldırmada yönetici onayı gerekçeyi ve adisyonu korur (%s)', async scenario => {
  const { run, runPay, update } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'REMOVE' }, withService, false);
  run.mockClear();
  run.mockRejectedValueOnce(new ApiError(403, 'Onay gerekli.', 'POS_APPROVAL_REQUIRED', {
    action: 'DISCOUNT', actionLabel: 'İndirim', amount: 500, reasons: ['RULE'], requestedAt,
    details: [], approvers: [{ membershipId: 'manager', name: 'Yetkili' }],
  })).mockResolvedValueOnce(withoutService);
  fireEvent.click(await screen.findByText('Misafir talebi'));
  fireEvent.click(screen.getByRole('button', { name: /Servis ücretini kaldır ·/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
  if (scenario === 'onay') {
    for (const key of '2468') fireEvent.click(within(dialog).getByRole('button', { name: key }));
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Onayla' })); });
    expect(run.mock.calls[1][0]).toEqual({ type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE', reason: 'Misafir talebi',
      approval: { membershipId: 'manager', pin: '2468', requestedAt } });
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
    update({ server: withoutService });
    expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '50,00');
  } else {
    if (scenario === 'iptal') fireEvent.click(within(dialog).getByRole('button', { name: /Vazgeç/ }));
    else update({ cashierId: 'm2' });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  }
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['vazgeç', 'adisyon değişti', 'bağlantı kesildi'])('servis sebebi seçilirken işlemden çıkınca ücret ve ödeme değişmez (%s)', async scenario => {
  const { run, runPay, update } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'REMOVE' }, withService);
  run.mockClear();
  const dialog = await screen.findByRole('dialog', { name: 'Servis ücretini kaldır' });
  fireEvent.click(within(dialog).getByText('Misafir talebi'));
  if (scenario === 'vazgeç') fireEvent.click(within(dialog).getByRole('button', { name: /Vazgeç/ }));
  else if (scenario === 'adisyon değişti') update({ server: { ...withService, version: 7 } });
  else update({ online: false });
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(run).not.toHaveBeenCalled();
  expect(runPay).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
});

it('hatalı servis yanıtı sonrasında elle ve F8 ile tahsilat durur, doğrulanmış sürümde açılır', async () => {
  const { run, update, runPay } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'APPLY' });
  const wrong = { ...withService, version: 6, total: 5800, serviceChargeTotal: 800,
    serviceCharge: { ...withService.serviceCharge!, amount: 800 } };
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  run.mockResolvedValue(wrong);
  await act(async () => { fireEvent.click(accept); });
  update({ server: wrong });
  const cash = await screen.findByRole('button', { name: /Nakit/ });
  expect(cash).toBeDisabled();
  fireEvent.click(cash);
  fireEvent.keyDown(window, { key: 'F8' });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
  update({ server: { ...withService, version: 7 } });
  fireEvent.click(await screen.findByRole('button', { name: /Nakit/ }));
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '55,00');
});

it.each(['yanlış ücret', 'yanlış toplam', 'ödenen değişti', 'kaldırma', 'ekranda kaldı', 'teslimat', 'ürün değişti', 'ekranda ürün değişti', 'kaldırmada ürün değişti'] as const)(
  'servis komutunda tutarlı görünen hatalı bakiye tahsilata geçmez (%s)', async scenario => {
    const remove = scenario === 'kaldırma' || scenario === 'ekranda kaldı' || scenario === 'kaldırmada ürün değişti';
    const base = scenario === 'teslimat' ? { ...ticket, total: 5600, lines: [...ticket.lines,
      { ...ticket.lines[0], id: 'fee', name: 'Teslimat', kind: 'FEE', menuItemId: null, total: 600 }] } : ticket;
    const { run, update, runPay, notify } = await beforePayment({ type: 'SERVICE_CHARGE', action: remove ? 'REMOVE' : 'APPLY' },
      remove ? withService : base);
    if (remove) fireEvent.click(await screen.findByText('Misafir talebi'));
    const accept = await screen.findByRole('button', { name: remove ? /Servis ücretini kaldır ·/ : 'Devam et' });
    const amount = scenario === 'yanlış ücret' ? 800 : scenario === 'teslimat' ? 560 : 500;
    const next = remove ? { ...withoutService, total: scenario === 'kaldırma' ? 5500 : 5000 } : {
      ...base, version: 6, paidTotal: scenario === 'ödenen değişti' ? 100 : 0,
      total: scenario === 'yanlış toplam' ? 5900 : base.total + amount,
      serviceCharge: { ...withService.serviceCharge!, amount }, serviceChargeTotal: amount };
    const replaced = { ...next, lines: next.lines.map(line => ({ ...line, menuItemId: 'tea', name: 'Çay' })) };
    const response = scenario === 'ürün değişti' || scenario === 'kaldırmada ürün değişti' ? replaced : next;
    run.mockResolvedValue(response);
    await act(async () => { fireEvent.click(accept); });
    update({ server: scenario === 'ekranda kaldı' ? { ...next, serviceCharge: withService.serviceCharge }
      : scenario === 'ekranda ürün değişti' ? replaced : response });
    await waitFor(() => expect(notify.mock.calls.length > 0 || screen.queryByLabelText('Alınan nakit') !== null).toBe(true));
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
    expect(runPay).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalled();
  },
);

it('servis kaldırmada çift basış tek komut gönderir ve güncel tutarı bekler', async () => {
  const { run, runPay, update } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'REMOVE' }, withService);
  run.mockClear();
  let finish!: (value: Ticket) => void;
  run.mockReturnValueOnce(new Promise<Ticket>(resolve => { finish = resolve; }));
  fireEvent.click(await screen.findByText('Misafir talebi'));
  const accept = screen.getByRole('button', { name: /Servis ücretini kaldır ·/ });
  fireEvent.click(accept);
  fireEvent.click(accept);
  expect(run).toHaveBeenCalledTimes(1);
  await act(async () => finish(withoutService));
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  update({ server: withoutService });
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '50,00');
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['oran', 'tür', 'kapalı'] as const)('servis ekleme onayında ayar değişirse komut gönderilmez (%s)', async change => {
  const { run, runPay, notify, update } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'APPLY' });
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  expect(screen.getByText(/Servis ücretini uygula · %10 · Kalan/)).toBeVisible();
  const ops = terminalOps();
  ops.policy.serviceChargeType = change === 'kapalı' ? 'NONE' : change === 'tür' ? 'FIXED' : 'PERCENT';
  ops.policy.serviceChargeValue = change === 'oran' ? 2000 : 1000;
  update({ ops });
  await act(async () => { fireEvent.click(accept); });
  expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SERVICE_CHARGE' }));
  expect(runPay).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalled();
});

it.each(['ücret yok', 'oran', 'tür', 'tutar', 'kişi eksik', 'kaldırılmış', 'ekran farklı', 'ekran tutarı farklı'] as const)('servis ekleme yanıtı onaylanan ücretle uyuşmazsa tahsilat açılmaz (%s)', async change => {
  const { run, runPay, notify, update } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'APPLY' });
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  const next: Ticket = { ...withService, version: 6, serviceChargeRemoved: change === 'kaldırılmış',
    serviceCharge: change === 'ücret yok' ? null : { ...withService.serviceCharge!,
      type: change === 'tür' ? 'FIXED' : 'PERCENT', value: change === 'oran' ? 2000 : 1000,
      amount: change === 'tutar' ? 499 : 500, guestCountMissing: change === 'kişi eksik' } };
  run.mockResolvedValue(next);
  await act(async () => { fireEvent.click(accept); });
  const displayed = change === 'ekran farklı' ? { ...next, serviceCharge: null }
    : change === 'ekran tutarı farklı' ? { ...next, serviceChargeTotal: 501, serviceCharge: { ...next.serviceCharge!, amount: 501 } } : next;
  await act(async () => update({ server: displayed }));
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalled();
});

it.each([false, true])('kişi sayısı atlanmışken 150 TL için 135 TL nakit açar, indirimi yinelemez (önceden uygulandı %s)', async applied => {
  const initial = { ...ticket, total: 15000, lines: [{ ...ticket.lines[0], total: 15000 }],
    guestCount: null, needsGuestCount: true, serviceChargeTotal: 0,
    serviceCharge: { type: 'PER_GUEST' as const, value: 1250, amount: 0, guestCountMissing: true } };
  const next = { ...initial, version: 6, total: 13500, discount: { ...discounted.discount!, amount: 1500 } };
  const { run, update, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id }, applied ? next : initial);
  if (!applied) {
    run.mockResolvedValue(next);
    const accept = await screen.findByRole('button', { name: 'Devam et' });
    await act(async () => { fireEvent.click(accept); });
    update({ server: next });
  }
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '135,00');
  expect(run.mock.calls.filter(([command]) => command.type === 'DISCOUNT')).toHaveLength(applied ? 0 : 1);
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['adet', 'ürün', 'tutar', 'ekran'])('indirim onayı sonrası sepet değişirse yeni bakiye ile tahsilata geçmez (%s)', async change => {
  const { run, update, runPay, notify } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id });
  const doubled = change === 'adet';
  const changed = { ...discounted, total: doubled ? 9000 : 4500,
    discount: { ...discounted.discount, amount: doubled ? 1000 : 500 },
    lines: [{ ...ticket.lines[0], quantity: doubled ? 2 : 1, total: doubled ? 10000 : 5000,
      ...(change === 'tutar' ? { total: 6000, netTotal: 5000 } : {}),
      ...(change === 'ürün' || change === 'ekran' ? { menuItemId: 'other' } : {}) }] };
  run.mockResolvedValue(change === 'ekran' ? discounted : changed);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: changed });
  await waitFor(() => expect(notify.mock.calls.length > 0 || screen.queryByLabelText('Alınan nakit') !== null).toBe(true));
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['adisyon', 'kategori', 'kampanya'])('servissiz satışta eski toplamla elle veya F8 ile ödeme açılmaz (%s)', async kind => {
  const initial = { ...ticket, subtotal: 5000, discountTotal: 0, promoTotal: 0, treatTotal: 0,
    serviceCharge: null, serviceChargeTotal: 0 };
  const { run, update, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id }, initial);
  const wrong = { ...initial, version: 6, discountTotal: kind === 'kampanya' ? 0 : 500,
    promoTotal: kind === 'kampanya' ? 500 : 0,
    discount: kind === 'adisyon' ? discounted.discount : null,
    lines: kind === 'kategori' ? [{ ...ticket.lines[0], netTotal: 4500, discount: discounted.discount }] : ticket.lines };
  run.mockResolvedValue(wrong);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: wrong });
  const cash = await screen.findByRole('button', { name: /Nakit/ });
  expect(cash).toBeDisabled();
  fireEvent.click(cash);
  fireEvent.keyDown(window, { key: 'F8' });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
  update({ server: { ...wrong, version: 7, total: 4500 } });
  fireEvent.click(await screen.findByRole('button', { name: /Nakit/ }));
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '45,00');
});

it('tam dökümde uygulanmış tarifenin bedeli sıfırlanırsa elle ve F8 ile eksik tahsilat açılmaz', async () => {
  const { run, update, runPay } = await beforePayment({ type: 'SERVICE_CHARGE', action: 'APPLY' });
  const wrong = { ...withService, version: 6, total: 5000, subtotal: 5000, discountTotal: 0, promoTotal: 0,
    treatTotal: 0, serviceChargeTotal: 0, serviceCharge: { ...withService.serviceCharge!, amount: 0 } };
  run.mockResolvedValue(wrong);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: wrong });
  const cash = await screen.findByRole('button', { name: /Nakit/ });
  fireEvent.click(cash);
  fireEvent.keyDown(window, { key: 'F8' });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(cash).toBeDisabled();
  expect(runPay).not.toHaveBeenCalled();
  update({ server: { ...withService, version: 7 } });
  fireEvent.click(await screen.findByRole('button', { name: /Nakit/ }));
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '55,00');
});

it.each(['staffRequired', 'referenceRequired'] as const)('kısayol %s isteyen indirimden vazgeçilince işlemi durdurur', async field => {
  const load = vi.fn().mockResolvedValue([{ id: 'u5', name: 'Ece' }]);
  const { run, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id },
    ticket, true, false, { ...meal, [field]: true }, undefined, load);
  const next = await screen.findByRole('button', { name: 'Devam et' }, { timeout: 1500 });
  expect(next).toBeDisabled();
  expect(load).toHaveBeenCalledTimes(field === 'staffRequired' ? 1 : 0);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' })));
  expect(run.mock.calls.filter(([cmd]) => cmd.type !== 'SET_STAGE')).toEqual([]);
  expect(runPay).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
});

it('kısayol seçilen kişi ve referansı tek indirim komutunda taşır', async () => {
  const load = vi.fn().mockResolvedValue([{ id: 'u5', name: 'Ece' }]);
  const { run } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id },
    ticket, true, false, { ...meal, staffRequired: true, referenceRequired: true }, undefined, load);
  await screen.findByRole('option', { name: 'Ece' }, { timeout: 1500 });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'u5' } });
  expect(screen.getByRole('button', { name: 'Devam et' })).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: /Referans/ }), { target: { value: ' 1234 ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Devam et' }));
  await waitFor(() => expect(run.mock.calls.filter(([cmd]) => cmd.type === 'DISCOUNT')).toEqual([
    [{ type: 'DISCOUNT', discountId: meal.id, discountStaffId: 'u5', discountReference: '1234' }],
  ]));
});

it('personel indirimi uygulanmışsa yeni indirim veya ödeme başlatmadan ödeme türüne yönlendirir', async () => {
  const { notify, run, runPay } = await beforePayment({ type: 'DISCOUNT', discountId: meal.id }, discounted, true, false, { ...meal, staffRequired: true });
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'İndirim uygulandı. Ödeme türünü seçin.' })));
  expect(run.mock.calls.filter(([cmd]) => cmd.type === 'DISCOUNT')).toEqual([]);
  expect(runPay).not.toHaveBeenCalled();
});

it.each([500, 1000, 499])('iki kahvede ortak 10 TL tavanı doğrulamadan ödeme açılmaz (pay %i kuruş)', async share => {
  const definition = { ...drinksCut, maxAmount: 1000 };
  const initial = { ...ticket, subtotal: 12000, total: 12000, lines: [coffee, { ...coffee, id: 'ikinci' }] };
  const { run, runPay, update, notify } = await beforePayment(drinksStep, initial, true, false, definition, drinksMenu);
  const lines = initial.lines.map(line => ({
    ...line, netTotal: line.total - share,
    discount: { ...reducedCoffee.discount, amount: share, maxAmount: share },
  }));
  const next = { ...initial, version: 6, lines, discountTotal: share * 2, total: initial.total - share * 2 };
  run.mockResolvedValue(next);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: next });
  if (share === 500) {
    const cash = await screen.findByLabelText('Alınan nakit');
    expect(cash).toHaveAttribute('placeholder', '110,00');
    fireEvent.click(within(cash.closest<HTMLElement>('[role="dialog"]')!).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByLabelText('Alınan nakit')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Menü' }));
    expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '110,00');
    expect(run.mock.calls.filter(([cmd]) => cmd.type === 'DISCOUNT')).toHaveLength(1);
  } else {
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  }
  expect(runPay).not.toHaveBeenCalled();
});

it.each([undefined, null, 'another', meal.id])('aynı adlı indirimde yalnız doğrulanan tanım ödeme açar (%s)', async discountId => {
  const initial = { ...discounted, discount: { ...discounted.discount, discountId } };
  const { runPay, notify, run } = await beforePayment(drinksStep, initial, true, false, meal, undefined, vi.fn(), [{ ...meal, id: 'another' }]);
  if (discountId === meal.id) {
    expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '45,00');
  } else {
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  }
  expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'DISCOUNT' }));
  expect(runPay).not.toHaveBeenCalled();
});

it.each([undefined, null, 'another', meal.id])('sunucudan dönen aynı adlı indirimin kimliğini denetler (%s)', async discountId => {
  const { run, runPay, notify, update } = await beforePayment(drinksStep, ticket, true, false, meal, undefined, vi.fn(), [{ ...meal, id: 'another' }]);
  const next = { ...discounted, discount: { ...discounted.discount, discountId } };
  run.mockResolvedValue(next);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: next });
  expect(run.mock.calls.filter(([cmd]) => cmd.type === 'DISCOUNT')).toHaveLength(1);
  if (discountId === meal.id) {
    expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '45,00');
  } else {
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  }
  expect(runPay).not.toHaveBeenCalled();
});

it('ortak sınırı desteklemeyen kasada kategori tavanlı komut göndermez', async () => {
  const { run, notify, runPay } = await beforePayment(drinksStep, ticket, true, false, { ...drinksCut, maxAmount: 1 }, drinksMenu, vi.fn(), [], false);
  await waitFor(() => expect(notify).toHaveBeenCalled());
  expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'DISCOUNT' }));
  expect(runPay).not.toHaveBeenCalled();
});

it.each([0, 1])('eşit iki kahvede tek kuruş yalnız ikinci kaleme düşer (sıra %i)', async position => {
  const initial = { ...ticket, subtotal: 12000, total: 12000, lines: [coffee, { ...coffee, id: 'ikinci' }] };
  const { run, runPay, update, notify } = await beforePayment(drinksStep, initial, true, false, { ...drinksCut, maxAmount: 1 }, drinksMenu);
  const lines = initial.lines.map((line, i) => i !== position ? line : {
    ...line, netTotal: 5999, discount: { ...reducedCoffee.discount, amount: 1, maxAmount: 1 },
  });
  const next = { ...initial, version: 6, lines, discountTotal: 1, total: 11999 };
  run.mockResolvedValue(next);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: next });
  if (position === 1) {
    expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '119,99');
  } else {
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  }
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['eski net', 'ödenen pay değişti', 'ağırlık değişti', 'ücret oldu', 'eksik kampanya', 'doğru'])(
  'kategori indirimi sonrası satır dökümüyle tahsilatı karşılaştırır (%s)', async scenario => {
    const initial = { ...ticket, subtotal: 15000, total: 15000, paidTotal: 4500,
      lines: [coffee, { ...toast, paidQuantity: 0.5, paidAmount: 4500 }] };
    const { run, runPay, notify, update } = await beforePayment(drinksStep, initial, true, false, drinksCut, drinksMenu);
    const promoTotal = scenario === 'eksik kampanya' ? 0 : 100;
    const next = { ...initial, version: 6, total: 12000 - promoTotal, discountTotal: 3000, promoTotal,
      lines: [{ ...reducedCoffee, promo: { name: 'Saat indirimi', amount: 100 }, netTotal: scenario === 'eski net' ? 6000 : 2900,
        ...(scenario === 'ağırlık değişti' ? { measuredKg: 2 } : {}), ...(scenario === 'ücret oldu' ? { kind: 'FEE' } : {}) },
        { ...initial.lines[1], paidAmount: scenario === 'ödenen pay değişti' ? 4000 : 4500 }] };
    run.mockResolvedValue(next);
    const accept = await screen.findByRole('button', { name: 'Devam et' });
    await act(async () => { fireEvent.click(accept); });
    update({ server: next });
    await waitFor(() => expect(notify.mock.calls.length > 0 || !!screen.queryByLabelText('Alınan nakit')).toBe(true));
    if (scenario === 'doğru') {
      expect(screen.getByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '74,00');
    } else {
      expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
      expect(notify).toHaveBeenCalled();
    }
    expect(runPay).not.toHaveBeenCalled();
  },
);

it.each(['satır neti', 'kampanya toplamı', 'indirim toplamı'])('kategori indirimi sonrası tutarsız %s ile elle veya F8 ile ödeme açılmaz', async kind => {
  const initial = { ...ticket, lines: [coffee], subtotal: 6000, total: 6000, discountTotal: 0, promoTotal: 0, treatTotal: 0,
    serviceCharge: null, serviceChargeTotal: 0 };
  const { run, update, runPay } = await beforePayment(drinksStep, initial, true, false, drinksCut, drinksMenu);
  const valid = { ...initial, version: 7, discountTotal: 3000, promoTotal: 100, total: 2900,
    lines: [{ ...reducedCoffee, netTotal: 2900, promo: { name: 'Saat indirimi', amount: 100 } }] };
  const wrong = { ...valid, version: 6, ...(kind === 'satır neti' ? { lines: [{ ...valid.lines[0], netTotal: 6000 }] }
    : kind === 'kampanya toplamı' ? { promoTotal: 0, total: 3000 } : { discountTotal: 2000, total: 3900 }) };
  run.mockResolvedValue(wrong);
  const accept = await screen.findByRole('button', { name: 'Devam et' });
  await act(async () => { fireEvent.click(accept); });
  update({ server: wrong });
  const cash = await screen.findByRole('button', { name: /Nakit/ });
  expect(cash).toBeDisabled();
  fireEvent.click(cash);
  fireEvent.keyDown(window, { key: 'F8' });
  expect(screen.queryByLabelText('Alınan nakit')).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
  update({ server: valid });
  fireEvent.click(await screen.findByRole('button', { name: /Nakit/ }));
  expect(await screen.findByLabelText('Alınan nakit')).toHaveAttribute('placeholder', '29,00');
});

it.each([false, true])('iki masanın geçerli indirimleri birleşince kasiyer ödeme alabilir (kart %s)', async card => {
  const ops = { ...terminalOps({ discounts: [{ ...drinksCut, maxAmount: 2000 }] }), discountRateCap: true };
  ops.can.discount = false;
  const lines = ['a', 'b'].map(id => ({ ...coffee, id, netTotal: 4000,
    discount: { ...reducedCoffee.discount, discountId: drinksCut.id, amount: 2000, maxAmount: 2000 } }));
  const server = { ...ticket, lines, subtotal: 12000, total: 8000, discountTotal: 4000, promoTotal: 0, treatTotal: 0,
    serviceCharge: null, serviceChargeTotal: 0 };
  const { runPay, submit } = await open(card, { ops, server });
  fireEvent.click(submit);
  await waitFor(() => expect(runPay).toHaveBeenCalledTimes(1));
  expect(runPay.mock.calls[0][0].amount).toBe(8000);
});

it.each([false, true])('tanım sonradan değişse de açık adisyonun kayıtlı indirimi korunur (kart %s)', async card => {
  const ops = { ...terminalOps({ discounts: [{ ...drinksCut, maxAmount: 2000 }] }), discountRateCap: true };
  ops.can.discount = false;
  const server = { ...ticket, subtotal: 6000, total: 4000, discountTotal: 2000, promoTotal: 0, treatTotal: 0,
    lines: [{ ...coffee, netTotal: 4000,
      discount: { ...reducedCoffee.discount, discountId: drinksCut.id, maxAmount: 2000, amount: 2000 } }] };
  const { update, runPay, submit } = await open(card, { ops, server });
  update({ ops: { ...ops, discounts: [{ ...drinksCut, maxAmount: 1500 }] } });
  fireEvent.click(submit);
  await waitFor(() => expect(runPay).toHaveBeenCalledTimes(1));
  expect(runPay.mock.calls[0][0].amount).toBe(4000);
});

it('paket kart kısayolu üyesiz müşteride işlem adımlarını başlatmaz', async () => {
  const onPackageMemberRequired = vi.fn();
  const deps = {
    api: { productPackages: vi.fn().mockResolvedValue({ member: null }) }, packageSale: true, onPackageMemberRequired,
    cashierId: 'm1', methods: [card], ops: null, staff: { name: 'Kasiyer' },
    server: ticket, settings: { payButtons: [{ ...button, steps: button.steps.map(s => s.type === 'PAY' ? { ...s, paymentMethodId: card.id } : s) }] },
    online: true, busy: false, readOnly: false, payAllowed: true, isDraft: () => false, run: vi.fn().mockResolvedValue(ticket),
    runPay: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  render(<Sale deps={deps}/>);
  await act(async () => { fireEvent.click(screen.getByText('Adisyon')); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Öğle' })); });
  expect(onPackageMemberRequired).toHaveBeenCalledWith(ticket.id);
  expect(screen.queryByRole('button', { name: 'Devam et' })).toBeNull();
  expect(deps.runPay).not.toHaveBeenCalled();
});
