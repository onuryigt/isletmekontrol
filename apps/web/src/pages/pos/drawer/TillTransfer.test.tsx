import { ApiError } from '../../../api/client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { Drawer } from './Drawer';
import { Timeline } from './Report';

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

it.each([
  [true, 22000, true], [true, 22001, false], [true, undefined, false], [false, 22000, false],
] as const)('rapor yetkisi %s, beklenen %s olduğunda kasa aktarım uyarısı %s', async (canReport, cash, warn) => {
  const { state, mount, post } = scene();
  Object.assign(state, { canReport, cashLimit: { over: false, cash } });
  mount();
  expect(await choose()).toBeEnabled();
  const warning = screen.queryByText(/Beklenen nakit/);
  if (warn) expect(warning).toHaveTextContent('Beklenen nakit ₺220,00. Aktarmak istediğiniz ₺220,01 bu tutarı aşıyor.');
  else expect(warning).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('aktarımı iki yönde de kaynak ve hedefle gösterir, sıradan ya da eksik hareketi aktarım saymaz', () => {
  const transfer = { from: { drawerId: 'a', name: 'Salon' }, to: { drawerId: 'b', name: 'Paket' } };
  const rows = ['OUT', 'IN', 'DROP', 'IN', 'OUT'].map((kind, i) => ({
    id: String(i), actor: 'Ada', kind, amount: 200, createdAt: '2026-01-02T12:00:00Z',
    transfer: i === 4 ? undefined : i === 3 ? { ...transfer, to: transfer.from } : transfer,
  }));
  render(<Timeline rows={rows} tz="Europe/Istanbul"/>);
  expect(screen.getAllByText('Salon')).toHaveLength(2);
  expect(screen.getAllByText('Paket')).toHaveLength(2);
  expect(screen.getAllByText('Salon')[0].parentElement).toHaveTextContent('Salon → Paket');
});

it.each([
  [true, 22000, undefined, '220,00'],
  [true, 0, 50000, '0,00'],
  [true, 22001, 10000, null],
  [false, 22000, undefined, null],
  [false, 0, 10000, null],
] as const)('güncel nakit önceliklidir: rapor %s, nakit %s, eski alan %s', async (canReport, expectedCash, cash, shown) => {
  const { state, mount, post } = scene();
  Object.assign(state, { canReport, expectedCash, ...(cash === undefined ? {} : { cashLimit: { over: false, cash } }) });
  mount();
  expect(await choose()).toBeEnabled();
  const warning = screen.queryByText(/Beklenen nakit/);
  if (shown === null) expect(warning).toBeNull();
  else expect(warning).toHaveTextContent('Beklenen nakit ₺' + shown);
  expect(post).not.toHaveBeenCalled();
});

it.each([false, true])('aktarım doğrulandıktan sonra liste gelmezse eski nakitle yeni işlem başlatmaz (sorguyla %s)', async lookup => {
  const { source, target, state, mount, get, post } = scene();
  Object.assign(state, { expectedCash: 40000 });
  if (lookup) post.mockRejectedValueOnce(new TypeError('lost'));
  mount();
  const ok = await choose();
  if (lookup) get.mockResolvedValueOnce({ recorded: true, kind: 'OUT', sessionId: source.session.id, amount: 22001,
    createdAt: '2026-01-02T10:00:00Z', transfer: { drawerId: target.id, name: target.name, sessionId: target.session.id } });
  get.mockRejectedValueOnce(new TypeError('offline'));
  fireEvent.click(ok);
  if (lookup) fireEvent.click(await screen.findByText('Sonucu öğren'));
  await screen.findByText(lookup ? /Kayıt bulundu.*Paket/ : 'Kasa hareketi kaydedildi.');
  expect(screen.queryByRole('button', { name: 'Kasa aktarımı' })).toBeNull();
  expect(screen.getByText(/Kayıt doğrulandı\. Güncel liste için/)).toBeVisible();
  const refresh = await screen.findByRole('button', { name: 'Yenile' });
  get.mockRejectedValueOnce(new TypeError('offline'));
  fireEvent.click(refresh);
  await waitFor(() => expect(refresh).toBeEnabled());
  expect(screen.getByText(/Kayıt doğrulandı\. Güncel liste için/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Kasa aktarımı' })).toBeNull();
  get.mockResolvedValueOnce({ ...state, expectedCash: 17999 });
  fireEvent.click(refresh);
  await choose();
  expect(screen.getByText(/Beklenen nakit/)).toHaveTextContent('₺179,99');
  expect(post).toHaveBeenCalledTimes(1);
});
