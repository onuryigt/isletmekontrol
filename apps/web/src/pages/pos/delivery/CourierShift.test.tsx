import { ApiError } from '../../../api/client';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { DeliveryScreen } from './DeliveryScreen';

const shift = { id: 'v', membershipId: 'm', active: 0, daily: 3, cash: 15050 };
const board = { staff: [{ membershipId: 'm', name: 'Deniz' }], branch: { assign: true }, orders: [], platforms: [],
  counts: { ALL: 0 }, couriers: [shift], urgent: [], canManage: true };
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
  const { get, post } = start();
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
  const { post } = start({ ...board, couriers: [{ ...shift, cash: 0 }] });
  const dialog = await review();
  expect(dialog).toHaveTextContent('₺0,00');
  fireEvent.click(within(dialog).getByText(confirm));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/shift/close', { membershipId: 'm', shiftId: 'v', expectedCash: 0 }));
});

it('son anda gelen tahsilatı yeni onay olmadan devretmez', async () => {
  const { get, post } = start();
  post.mockImplementationOnce(async () => {
    get.mockResolvedValue({ ...board, couriers: [{ ...shift, cash: 17000 }] });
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
