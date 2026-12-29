import { ApiError } from '../../../api/client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { Drawer } from './Drawer';

beforeEach(() => sessionStorage.clear());
function scene() {
  const till = (name: string) => ({ id: crypto.randomUUID(), name, countedToday: 0,
    session: { id: crypto.randomUUID(), businessDate: '2026-01-02', cashier: 'Ada', overdue: false } });
  const source = till('Salon'), target = till('Paket'), old = till('Dün');
  old.session.businessDate = '2026-01-01';
  const state = { id: source.id, day: '2026-01-02', timezone: 'Europe/Istanbul',
    acceptsRequestId: true, acceptsSessionId: true, session: { ...source.session, opening: 0, cashierId: 'u' },
    tills: [source, old, target, { ...till('Kapalı'), session: null }],
    canReport: true, closed: false, people: [], terminals: [], expenses: [], timeline: [],
    categories: [], denominations: [500], control: { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 } };
  const post = vi.fn().mockResolvedValue({ ok: true });
  const get = vi.fn().mockResolvedValue(state);
  const mount = () => render(<Drawer api={{ drawer: { get, post } } as unknown as PosApi} memberId="u"
    initial="cash" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>);
  return { source, target, state, post, get, mount };
}

async function choose(retry = false) {
  fireEvent.click(await screen.findByRole('button', { name: 'Kasa aktarımı' }));
  fireEvent.change(screen.getByLabelText('Tutar (₺)'), { target: { value: '220,01' } });
  fireEvent.change(screen.getByLabelText('Neden'), { target: { value: 'Bozuk para' } });
  expect(screen.getByRole('button', { name: retry ? 'Hareketi tekrar gönder' : 'Kaydet' })).toBeDisabled();
  for (const name of ['Salon', 'Kapalı', 'Dün']) expect(screen.queryByRole('button', { name })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Paket' }));
  return screen.getByRole('button', { name: /Salon → Paket.*220,01/ });
}

it('iki açık kasa arasında aynı iş gününde seçilen oturuma bir kez aktarır', async () => {
  const { source, target, post, mount } = scene();
  mount();
  const ok = await choose();
  fireEvent.click(ok); fireEvent.click(ok);
  await screen.findByText('Kasa hareketi kaydedildi.');
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/drawers/' + source.id + '/movements', {
    kind: 'TRANSFER', amount: 22001, reason: 'Bozuk para', clientRequestId: expect.any(String),
    sessionId: source.session.id, toDrawerId: target.id, toSessionId: target.session.id });
});

it('kayıp yanıtı aynı tutarlı olağan çıkışla kapatmaz, doğru hedefi bulunca yeniden yazmaz', async () => {
  const { source, target, post, get, mount } = scene();
  post.mockRejectedValueOnce(new TypeError('lost'));
  const view = mount();
  fireEvent.click(await choose());
  await screen.findByText('Sonucu öğren');
  view.unmount();
  mount();
  const check = await screen.findByText('Sonucu öğren');
  const saved = { recorded: true, amount: 22001, sessionId: source.session.id, kind: 'OUT', createdAt: '2026-01-02T10:00:00Z' };
  get.mockResolvedValueOnce(saved);
  fireEvent.click(check);
  await screen.findByText('Kayıt doğrulanamadı.');
  get.mockResolvedValueOnce({ ...saved, transfer: { drawerId: target.id, name: target.name, sessionId: target.session.id } });
  fireEvent.click(screen.getByText('Sonucu öğren'));
  await waitFor(() => expect(screen.getByText(/Kayıt bulundu.*Kasa aktarımı.*Paket/)).toBeVisible());
  expect(post).toHaveBeenCalledTimes(1);
});

it.each(['TRANSFER_TARGET_CLOSED', 'TRANSFER_TARGET_CHANGED'])('%s eski seçimi düşürür ve yeni oturuma otomatik aktarmaz', async code => {
  const { post, get, state, target, mount } = scene();
  mount();
  const ok = await choose();
  post.mockRejectedValueOnce(new ApiError(409, 'Hedef değişti', code));
  const session = code === 'TRANSFER_TARGET_CLOSED' ? null : { ...target.session, id: crypto.randomUUID() };
  get.mockResolvedValue({ ...state, tills: [state.tills[0], { ...target, session }] });
  fireEvent.click(ok);
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole('button', { name: 'Kaydet' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: /Salon → Paket/ })).toBeNull();
  if (session) expect(screen.getByRole('button', { name: 'Paket' })).toHaveAttribute('aria-pressed', 'false');
  expect(post).toHaveBeenCalledTimes(1);
});

it('yenilemede aynı isimle açılan kasa tekrar seçilmeden aktarma yapmaz', async () => {
  const { state, target, get, post, mount } = scene();
  mount();
  await choose();
  const next = { ...target, session: { ...target.session, id: crypto.randomUUID() } };
  get.mockResolvedValueOnce({ ...state, tills: [state.tills[0], next] });
  fireEvent.click(screen.getByText('Yenile'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Paket' })).toHaveAttribute('aria-pressed', 'false'));
  expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Paket' }));
  fireEvent.click(screen.getByRole('button', { name: /Salon → Paket/ }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0][1].toSessionId).toBe(next.session.id);
});

it('oturum koruması olmayan sunucuda aktarım seçeneği çıkmaz', async () => {
  const { state, mount } = scene();
  state.acceptsSessionId = false;
  mount();
  await screen.findByRole('button', { name: 'Para girişi' });
  expect(screen.queryByRole('button', { name: 'Kasa aktarımı' })).toBeNull();
});

it.each([false, true])('kayıt yoksa aynı işlem kimliğiyle tekrar gönderir (yenileme %s)', async reload => {
  const { post, get, mount } = scene();
  post.mockRejectedValueOnce(new TypeError('lost'));
  const view = mount();
  fireEvent.click(await choose());
  await screen.findByText('Sonucu öğren');
  if (reload) {
    view.unmount();
    mount();
  }
  const check = await screen.findByText('Sonucu öğren');
  get.mockResolvedValueOnce({ recorded: false });
  fireEvent.click(check);
  await screen.findByText(/Kaydedilmemiş görünüyor/);
  const retry = reload ? await choose(true) : screen.getByText('Aynı bilgilerle yeniden dene');
  expect(retry).toBeEnabled();
  fireEvent.click(retry);
  await screen.findByText('Kasa hareketi kaydedildi.');
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(screen.queryByText('Sonucu öğren')).toBeNull();
});

it('yenileme sonrası kayıt bulunamasa bile değişen gerekçeyi eski işleme yazmaz', async () => {
  const { post, get, mount } = scene();
  post.mockRejectedValueOnce(new TypeError('lost'));
  const view = mount();
  fireEvent.click(await choose());
  await screen.findByText('Sonucu öğren');
  view.unmount();
  mount();
  const check = await screen.findByText('Sonucu öğren');
  expect(await choose()).toBeDisabled();
  get.mockResolvedValueOnce({ recorded: false });
  fireEvent.click(check);
  await screen.findByText(/Kaydedilmemiş görünüyor/);
  const retry = await choose(true);
  fireEvent.change(screen.getByLabelText('Neden'), { target: { value: 'Başka işlem' } });
  fireEvent.click(retry);
  await screen.findByText('Kayıt doğrulanamadı.');
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Sonucu öğren')).toBeEnabled();
});
