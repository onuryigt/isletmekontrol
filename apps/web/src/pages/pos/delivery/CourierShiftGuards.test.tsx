import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { CourierShifts } from './CourierShifts';
import type { Board, Client, Shift } from './types';

const shift = { id: 'v', membershipId: 'm', name: 'Deniz', active: 0, daily: 3, cash: 15050, closedAt: null, averageMinutes: null, canHandOver: true } as Shift;
const board = { staff: [{ membershipId: 'm', name: 'Deniz' }, { membershipId: 'k', name: 'Ece' }], branch: { assign: true },
  couriers: [shift], canManage: true } as unknown as Board;
const confirm = 'Devri onayla';

function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function start(over: Partial<Parameters<typeof CourierShifts>[0]> = {}) {
  const post = vi.fn().mockResolvedValue({});
  const readLatest = vi.fn<() => Promise<Board | undefined>>().mockResolvedValue(over.board ?? board);
  const onFatal = vi.fn().mockReturnValue(false);
  const props = { board, api: { post, get: vi.fn() } as unknown as Client, courier: false, membershipId: 'm', visible: true, stale: false, onFatal, readLatest, ...over };
  const view = render(<CourierShifts {...props} />);
  const show = (next: Partial<typeof props>) => view.rerender(<CourierShifts {...props} {...next} />);
  return { post, readLatest, onFatal, show };
}
async function review(name = 'Nakdi devret ve kapat') {
  fireEvent.click(screen.getByRole('button', { name }));
  return screen.findByRole('dialog');
}
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 0)); });

it('kapanış yanıtı beklenirken yeniden basmak ikinci devir göndermez', async () => {
  const { post } = start();
  const answer = later<object>();
  post.mockReturnValue(answer.promise);
  const button = within(await review()).getByText(confirm);
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  fireEvent.click(button);
  await settle();
  expect(button).toBeDisabled();
  expect(post).toHaveBeenCalledTimes(1);
  await act(async () => answer.resolve({}));
  expect(post).toHaveBeenCalledTimes(1);
});

it.each([
  ['yetki', { canManage: false }], ['kurye ataması', { branch: { assign: false } }],
])('onay sırasında %s kalkmışsa başkasının nakdini devretmez', async (_, patch) => {
  const { post, readLatest } = start({ membershipId: 'k' });
  const dialog = await review();
  readLatest.mockResolvedValue({ ...board, ...patch } as Board);
  fireEvent.click(within(dialog).getByText(confirm));
  expect(await screen.findByText(/Vardiya bilgileri değişti/)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it('kuryelikten çıkarılmış kişiye yeni vardiya açmaz', async () => {
  const { post, readLatest } = start({ board: { ...board, couriers: [], staff: [{ membershipId: 'm', name: 'Deniz' }] } });
  readLatest.mockResolvedValue({ ...board, couriers: [], staff: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Vardiya aç' }));
  expect(await screen.findByText(/Vardiya bilgileri değişti/)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it('liste eskiyince açık onayı kaldırır, düğmeyi kapatır ve göndermez', async () => {
  const { post, show } = start();
  const button = within(await review()).getByText(confirm);
  show({ stale: true });
  fireEvent.click(button);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('button', { name: 'Nakdi devret ve kapat' })).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
});

it('okuma sürerken oturum değişirse eski onay gönderilmez', async () => {
  const { post, readLatest, show } = start();
  const read = later<Board | undefined>();
  readLatest.mockReturnValue(read.promise);
  fireEvent.click(within(await review()).getByText(confirm));
  show({ membershipId: 'k' });
  await act(async () => read.resolve(board));
  await settle();
  expect(post).not.toHaveBeenCalled();
});

it('açık onay oturum değişince kapanır', async () => {
  const { show } = start();
  await review();
  show({ membershipId: 'k' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('önceki kasiyerin geç gelen devir yanıtı yeni oturumda görünmez ve listeyi yenilemez', async () => {
  const { post, readLatest, show } = start();
  const answer = later<object>();
  post.mockReturnValue(answer.promise);
  fireEvent.click(within(await review()).getByText(confirm));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  show({ membershipId: 'k' });
  await act(async () => answer.resolve({ movedDeliveries: 2 }));
  await settle();
  expect(screen.queryByText(/nakdi devretti/)).toBeNull();
  expect(readLatest).toHaveBeenCalledTimes(1);
});

it('önceki kasiyerin geç gelen hatası yeni oturumu kapatmaz ve uyarı göstermez', async () => {
  const { post, onFatal, show } = start();
  const answer = later<object>();
  post.mockReturnValue(answer.promise);
  fireEvent.click(within(await review()).getByText(confirm));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  show({ membershipId: 'k' });
  await act(async () => answer.reject(new ApiError(401, 'Oturum bitti')));
  await settle();
  expect(onFatal).not.toHaveBeenCalled();
  expect(screen.queryByText(/Oturum bitti/)).toBeNull();
});

it('devirde oturum bitmişse üst ekrana bildirir', async () => {
  const { post, onFatal } = start();
  const error = new ApiError(401, 'Oturum bitti');
  post.mockRejectedValue(error);
  onFatal.mockReturnValue(true);
  fireEvent.click(within(await review()).getByText(confirm));
  await waitFor(() => expect(onFatal).toHaveBeenCalledWith(error));
  expect(screen.queryByText(/Oturum bitti/)).toBeNull();
});

it('sunucunun ret nedenini kasiyere gösterir', async () => {
  const { post } = start();
  post.mockRejectedValue(new ApiError(409, 'Açık vardiya bulunamadı veya teslimat sürüyor.'));
  fireEvent.click(within(await review()).getByText(confirm));
  expect(await screen.findByRole('alert')).toHaveTextContent('Açık vardiya bulunamadı veya teslimat sürüyor.');
});

it.each([0, null, -1, 1.5, '2'])('taşınan paket sayısı geçersizse paket mesajı yazmaz (%j)', async movedDeliveries => {
  const { post } = start();
  post.mockResolvedValue({ ...shift, closedAt: '2026-01-01T10:00:00Z', movedDeliveries });
  fireEvent.click(within(await review()).getByText(confirm));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/yeni vardiyaya/)).toBeNull();
});

it('kapanmış vardiyanın nakdini açık vardiya gibi göstermez', () => {
  start({ board: { ...board, couriers: [{ ...shift, closedAt: '2026-01-01T10:00:00Z' }] } });
  expect(screen.queryByText(/₺150,50/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Nakdi devret/ })).toBeNull();
});

it('yönetici olmayan kişi yalnız kendi vardiyasını yönetir', () => {
  start({ board: { ...board, canManage: false, couriers: [shift, { ...shift, id: 'v2', membershipId: 'k', name: 'Ece' }] } });
  expect(screen.getByText('Ece')).toBeVisible();
  expect(screen.getAllByRole('button')).toHaveLength(1);
});

it('kurye ekranı başka kuryeyi listelemez', () => {
  start({ courier: true });
  expect(screen.getByText('Deniz')).toBeVisible();
  expect(screen.queryByText('Ece')).toBeNull();
});
