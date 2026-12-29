import { ApiError } from '../../../api/client';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { DeliveryScreen } from './DeliveryScreen';

const shift = { id: 'v', membershipId: 'm', active: 0, daily: 3, cash: 15050 };
const board = { staff: [{ membershipId: 'm', name: 'Deniz' }], branch: { assign: true }, orders: [], platforms: [],
  counts: { ALL: 0 }, couriers: [shift], urgent: [], canManage: true };
// Devri denetleyen sunucu canHandOver gönderir; vardiya kimliği ve tutar yalnız ona gider.
const checked = { ...board, couriers: [{ ...shift, canHandOver: true }] };
const close = 'Nakdi devret ve kapat';
const confirm = 'Devri onayla';
function start(data: object = board) {
  const post = vi.fn().mockResolvedValue({});
  const get = vi.fn().mockResolvedValue(data);
  const api = { delivery: { post, get } } as unknown as PosApi;
  render(<DeliveryScreen courier api={api} onFatal={() => false} onLock={vi.fn()} membershipId="m" />);
  return { post, get };
}
async function review() {
  fireEvent.click(await screen.findByText(close));
  return screen.findByRole('dialog');
}

it('kurye adı ve tutar onaylanmadan kapatmaz, vazgeçince işlem göndermez', async () => {
  const { post } = start();
  const dialog = await review();
  expect(dialog).toHaveTextContent('Deniz');
  expect(dialog).toHaveTextContent('₺150,50');
  fireEvent.click(within(dialog).getByText('Vazgeç'));
  expect(post).not.toHaveBeenCalled();
});

it.each([{ cash: 18000 }, { active: 1 }, { id: 'yeni' }])('onay sırasında vardiya değişmişse devretmez (%j)', async change => {
  const { get, post } = start();
  const dialog = await review();
  get.mockResolvedValue({ ...board, couriers: [{ ...shift, ...change }] });
  fireEvent.click(within(dialog).getByText(confirm));
  expect(await screen.findByText(/Vardiya bilgileri değişti/)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it('aynı tutar için iki dokunuşta bir kez gönderir, yanıt kaybolursa yeniden sorgular', async () => {
  const { get, post } = start(checked);
  const button = within(await review()).getByText(confirm);
  let reject!: (reason: Error) => void;
  post.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledWith('/shift/close', { membershipId: 'm', shiftId: 'v', expectedCash: 15050 });
  get.mockResolvedValue({ ...board, couriers: [] });
  await act(async () => reject(new TypeError('network')));
  expect(await screen.findByText('Vardiya aç')).toBeEnabled();
  expect(post).toHaveBeenCalledTimes(1);
});

it('vardiya açılırken de çift dokunuşu engeller', async () => {
  const { post } = start({ ...board, couriers: [] });
  const button = await screen.findByText('Vardiya aç');
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledWith('/shift/open', { membershipId: 'm' });
});

it('bağlantı kesilince eski tutarla devir yapmaz', async () => {
  const { get, post } = start();
  const button = within(await review()).getByText(confirm);
  get.mockRejectedValue(new TypeError('network'));
  fireEvent.click(button);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText(close)).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
});

it.each([null, -1, 1.5, undefined])('gizli veya geçersiz nakdi devretmez (%s)', async cash => {
  const { post } = start({ ...board, couriers: [{ ...shift, cash }] });
  expect(await screen.findByText(close)).toBeDisabled();
  expect(screen.queryByText(/₺0,00/)).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('gerçek sıfır tutarı vardiya kimliği ile doğrular', async () => {
  const { post } = start({ ...board, couriers: [{ ...shift, cash: 0, canHandOver: true }] });
  const dialog = await review();
  expect(dialog).toHaveTextContent('₺0,00');
  fireEvent.click(within(dialog).getByText(confirm));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/shift/close', { membershipId: 'm', shiftId: 'v', expectedCash: 0 }));
});

it('son anda gelen tahsilatı yeni onay olmadan devretmez', async () => {
  const { get, post } = start(checked);
  post.mockImplementationOnce(async () => {
    get.mockResolvedValue({ ...board, couriers: [{ ...shift, cash: 17000, canHandOver: true }] });
    throw new ApiError(409, 'Değişti', 'POS_COURIER_SHIFT_CHANGED');
  });
  fireEvent.click(within(await review()).getByText(confirm));
  expect(await screen.findByText(/Vardiya bilgileri değişti/)).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const again = await review();
  expect(again).toHaveTextContent('₺170,00');
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(within(again).getByText(confirm));
  await waitFor(() => expect(post).toHaveBeenLastCalledWith('/shift/close', { membershipId: 'm', shiftId: 'v', expectedCash: 17000 }));
});

it.each([{ cash: null }, { cash: 17000 }, { id: 'v2' }, { active: 1 }])('ekran yenilenince eski onayı ve tutarı kaldırır (%j)', async change => {
  const { get, post } = start();
  const dialog = await review();
  expect(dialog).toHaveTextContent('₺150,50');
  get.mockResolvedValue({ ...board, couriers: [{ ...shift, ...change }] });
  fireEvent.click(screen.getByText('Yenile'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  if ('cash' in change) expect(screen.queryByText(/₺150,50/)).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

const carrying = { ...shift, active: 2, canHandOver: true };
const routeBoard = { ...board, couriers: [carrying] };

it('yoldaki siparişlerle sadece nakdi devreder ve yeni vardiyayı gösterir', async () => {
  const { get, post } = start(routeBoard);
  fireEvent.click(await screen.findByRole('button', { name: 'Nakdi devret' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Yoldaki 2 paket kuryenin üzerinde kalır');
  expect(dialog).toHaveTextContent('₺150,50');
  post.mockImplementationOnce(async () => {
    get.mockResolvedValue({ ...board, couriers: [{ ...carrying, id: 'yeni', cash: 0, canHandOver: false }] });
    return { ...carrying, closedAt: '2026-01-01T10:00:00Z', movedDeliveries: 2 };
  });
  fireEvent.click(within(dialog).getByText(confirm));
  expect(await screen.findByText(/2 paket yeni vardiyaya/)).toBeVisible();
  expect(post).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledWith('/shift/close', { membershipId: 'm', shiftId: 'v', expectedCash: 15050 });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText(/₺0,00 nakit/)).toBeVisible();
  expect(screen.queryByText(/₺150,50/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Nakdi devret' })).toBeDisabled();
});

it.each([{ active: 3 }, { active: 0 }, { canHandOver: false }, { cash: 0 }])('devir öncesi durum değişince eski onayı reddeder (%j)', async patch => {
  const { get, post } = start(routeBoard);
  fireEvent.click(await screen.findByRole('button', { name: 'Nakdi devret' }));
  const dialog = await screen.findByRole('dialog');
  get.mockResolvedValue({ ...board, couriers: [{ ...carrying, ...patch }] });
  fireEvent.click(within(dialog).getByText(confirm));
  expect(await screen.findByText(/Vardiya bilgileri değişti/)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it.each([{ active: 0, canHandOver: false }, { active: 1 }, { active: 1, canHandOver: true, cash: 0 },
  { active: 1, canHandOver: true, cash: null }, { active: -1, canHandOver: true }])('yetkisiz veya tutarsız vardiyada devri kapatır (%j)', async patch => {
  start({ ...board, couriers: [{ ...shift, ...patch }] });
  expect(await screen.findByRole('button', { name: /^Nakdi devret/ })).toBeDisabled();
});
