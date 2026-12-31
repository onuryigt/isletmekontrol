import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { LanguageScope } from '../terminalLanguage';
import { CourierShifts } from './CourierShifts';
import type { Board, Client } from './types';

const shift = { id: 'v', membershipId: 'm', name: 'Deniz', active: 0, daily: 3, cash: 15050, closedAt: null, canHandOver: true };
const board = { staff: [{ membershipId: 'm', name: 'Deniz' }], branch: { assign: true }, couriers: [shift], canManage: true };
const close = 'Nakdi devret ve kapat';
const closed = { ...shift, closedAt: '2026-01-01T10:00:00Z' };

function start(first: object, after: object = first, answer: object | Error = closed, props: Partial<Parameters<typeof CourierShifts>[0]> = {}) {
  let latest = first as Board;
  let show!: (next: object) => void;
  const post = vi.fn().mockImplementation(async () => {
    latest = after as Board;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const api = { post, get: vi.fn() } as unknown as Client;
  function Till() {
    const [data, setData] = useState(latest);
    show = next => { latest = next as Board; setData(latest); };
    return <CourierShifts board={data} api={api} courier={false} membershipId="yonetici" visible stale={false}
      onFatal={() => false} readLatest={async () => { setData(latest); return latest; }} {...props} />;
  }
  render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'en', 'de'] }}><Till /></LanguageScope.Provider>);
  return { post, show: (next: object) => act(() => show(next)) };
}
const title = () => screen.getByRole('heading', { name: 'Kurye vardiyaları' });
async function handOver(user = userEvent.setup()) {
  act(() => screen.getByRole('button', { name: close }).focus());
  await user.keyboard('{Enter}');
  const confirm = within(await screen.findByRole('dialog')).getByText('Devri onayla');
  act(() => confirm.focus());
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  return user;
}

afterEach(() => localStorage.removeItem('ik.pos.language'));

it('olağan devirde alınan tutarı kısa bir satırla doğrular', async () => {
  start(board, { ...board, couriers: [] });
  await handOver();
  const status = await screen.findByRole('status');
  expect(status).toHaveTextContent('Deniz nakdi devretti');
  expect(status).toHaveTextContent('₺150,50');
  expect(status).not.toHaveTextContent('daha önce');
});

it('nakdi olmayan vardiyada para alınmış gibi yazmaz', async () => {
  start({ ...board, couriers: [{ ...shift, cash: 0 }] }, { ...board, couriers: [] }, { ...closed, cash: 0 });
  await handOver();
  expect(await screen.findByRole('status')).toHaveTextContent('Deniz vardiyası kapandı. Devredilecek nakit yoktu.');
});

it('tutarı denetlemeyen eski sunucuya yalnız kuryeyi gönderir', async () => {
  const { post } = start({ ...board, couriers: [{ ...shift, canHandOver: undefined }] }, { ...board, couriers: [] });
  await handOver();
  expect(post.mock.calls).toEqual([['/shift/close', { membershipId: 'm' }]]);
});

it('tutar onay sırasında değişip farklı kaydedildiyse ekrandaki eski tutarı alındı diye yazmaz', async () => {
  // Tutarı denetlemeyen sunucu vardiyayı o anki nakitle kapatır; kuryeden alınan para eksik kalmasın.
  start({ ...board, couriers: [{ ...shift, canHandOver: undefined }] }, { ...board, couriers: [] }, { ...closed, cash: 25050 });
  await handOver();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('₺250,50');
  expect(alert).toHaveTextContent('₺150,50');
  expect(screen.queryByRole('status')).toBeNull();
});

it('devirden sonra bir Enter daha boş vardiya açmaz', async () => {
  const { post } = start(board, { ...board, couriers: [] });
  const user = await handOver();
  await waitFor(() => expect(title()).toHaveFocus());
  expect(screen.getByRole('button', { name: 'Vardiya aç' })).toBeEnabled();
  await user.keyboard('{Enter}');
  expect(post).toHaveBeenCalledTimes(1);
});

it('devir reddedilince ya da onay yenilemeyle düşünce odak kaybolmaz', async () => {
  const { show } = start(board, board, new ApiError(409, 'Değişti', 'POS_COURIER_SHIFT_CHANGED'));
  await handOver();
  await waitFor(() => expect(title()).toHaveFocus());
  act(() => screen.getByRole('button', { name: close }).focus());
  fireEvent.click(screen.getByRole('button', { name: close }));
  await screen.findByRole('dialog');
  show({ ...board, couriers: [] });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(title()).toHaveFocus());
});

it('vazgeçince odak aynı kuryenin düğmesine döner', async () => {
  const { post } = start(board);
  const button = screen.getByRole('button', { name: close });
  act(() => button.focus());
  fireEvent.click(button);
  fireEvent.click(within(await screen.findByRole('dialog')).getByText('Vazgeç'));
  await waitFor(() => expect(button).toHaveFocus());
  expect(post).not.toHaveBeenCalled();
});

it('vardiya açılınca odak kuryenin düğmesinde kalır', async () => {
  const user = userEvent.setup();
  const { post } = start({ ...board, couriers: [] }, board);
  act(() => screen.getByRole('button', { name: 'Vardiya aç' }).focus());
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.getByRole('button', { name: close })).toHaveFocus());
  expect(post.mock.calls).toEqual([['/shift/open', { membershipId: 'm' }]]);
});

it('vardiya ve onay düğmeleri parmakla basılacak kadar büyüktür', async () => {
  start(board, board, closed, { stale: false });
  expect(screen.getByRole('button', { name: close })).toHaveStyle({ minHeight: '48px' });
  fireEvent.click(screen.getByRole('button', { name: close }));
  const dialog = within(await screen.findByRole('dialog'));
  for (const name of ['Vazgeç', 'Devri onayla']) expect(dialog.getByRole('button', { name })).toHaveStyle({ minHeight: '48px' });
});

it('eski listede yenileme düğmesi de büyüktür', () => {
  start(board, board, closed, { stale: true });
  expect(screen.getByRole('button', { name: 'Vardiyaları yenile' })).toHaveStyle({ minHeight: '48px' });
});

it('listeden çıkan kurye bir kez görünür, yetkisiz kişi nakdini devralamaz', () => {
  const removed = { ...shift, id: 'v2', membershipId: 'k', name: 'Ece' };
  start({ ...board, canManage: false, couriers: [shift, removed, { ...removed, id: 'eski', closedAt: '2026-01-01T10:00:00Z' }] });
  expect(screen.getAllByText('Deniz')).toHaveLength(1);
  expect(screen.getAllByText('Ece')).toHaveLength(1);
  expect(screen.queryByRole('button')).toBeNull();
});

it('yenilemede satırlar yer değiştirmez, basılan düğme başka kuryeye denk gelmez', () => {
  const ayse = { membershipId: 'a', name: 'Ayşe' }, cagri = { membershipId: 'c', name: 'Çağrı' }, deniz = board.staff[0];
  const names = () => screen.getAllByText(/^(Ayşe|Çağrı|Deniz)$/).map(e => e.textContent);
  const { show } = start({ ...board, staff: [deniz, cagri, ayse] });
  expect(names()).toEqual(['Ayşe', 'Çağrı', 'Deniz']);
  show({ ...board, staff: [cagri, ayse, deniz] });
  expect(names()).toEqual(['Ayşe', 'Çağrı', 'Deniz']);
  // Listeden çıkan kuryenin satırı da sona kaymaz.
  show({ ...board, staff: [deniz, ayse], couriers: [shift, { ...shift, ...cagri, id: 'v2' }] });
  expect(names()).toEqual(['Ayşe', 'Çağrı', 'Deniz']);
});

it('açık vardiyası olan son kurye listeden çıkınca kurye seçin demez', () => {
  start({ ...board, staff: [] });
  expect(screen.queryByText(/kurye olarak seçin/)).toBeNull();
});

it('onay açıkken kurye listeden çıksa da aynı nakit devredilir', async () => {
  const { post, show } = start(board, { ...board, staff: [], couriers: [] });
  fireEvent.click(screen.getByRole('button', { name: close }));
  await screen.findByRole('dialog');
  show({ ...board, staff: [] });
  fireEvent.click(screen.getByText('Devri onayla'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/shift/close', { membershipId: 'm', shiftId: 'v', expectedCash: 15050 }));
});

it.each([
  ['en', 'Hand over cash and close', 'Confirm handover', /cash from Deniz’s shift .*150.50.* was already taken over/],
  ['de', 'Bargeld übergeben und schließen', 'Übergabe bestätigen', /bereits/],
] as const)('devir yazıları seçilen dilde görünür (%s)', async (language, open, confirm, done) => {
  localStorage.setItem('ik.pos.language', language);
  start(board, { ...board, couriers: [] }, { ...closed, alreadyClosed: true });
  fireEvent.click(screen.getByRole('button', { name: open }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: confirm }));
  expect(await screen.findByText(done)).toBeVisible();
});

it.each(['Bahçe', 'Ana kasa', 'Paket kasası'])('çok kasalı şubede kurye nakdinin hangi kasaya gittiğini bildirir (%s)', async name => {
  start(board, { ...board, couriers: [] }, { ...closed, receivedBy: { drawerId: 'd', name, cash: 15050 } });
  await handOver();
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent(name);
  expect(status.textContent?.match(/₺150,50/g)).toHaveLength(1);
  expect(status.textContent).not.toMatch(/kasa(sı)? kasasına/i);
  expect(status).toHaveTextContent('₺150,50');
});

it.each([{}, ...[-1, 2.5, '10'].map(cash => ({ ...closed, receivedBy: { drawerId: 'd', name: 'Bahçe', cash } })),
  { ...closed, alreadyClosed: true, movedDeliveries: 2 }, { ...closed, movedDeliveries: '2' }, shift, { ...closed, closedAt: 'geçersiz' }, { ...closed, receivedBy: null },
  { ...closed, receivedBy: { drawerId: 'd', name: ' ', cash: 15050 } },
  { ...closed, id: 'eski' }, { ...closed, membershipId: 'öteki' }, { ...closed, cash: null },
  { ...closed, receivedBy: { drawerId: 'd', name: 'Bahçe', cash: 15051 } },
])('kurye devrinde yanlış veya eksik sonuç başarı sayılmaz (%j)', async answer => {
  const { post } = start(board, { ...board, couriers: [] }, answer);
  await handOver();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
  expect(post).toHaveBeenCalledOnce();
});

it.each([0, 1, 5000, 15049])('kurye nakdinin sayılmış kasada kalan kısmını ayırır (%i)', async cash => {
  const { post } = start(board, { ...board, couriers: [] }, { ...closed, receivedBy: { drawerId: 'd', name: 'Bahçe', cash } });
  await handOver();
  const status = screen.getByRole('status');
  const money = (v: number) => '₺' + (v / 100).toFixed(2).replace('.', ',');
  expect(status).toHaveTextContent('Bahçe');
  expect(status).toHaveTextContent(money(cash));
  expect(status).toHaveTextContent(money(15050 - cash) + ' sayılmış kasada kaldı');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(post).toHaveBeenCalledOnce();
});
