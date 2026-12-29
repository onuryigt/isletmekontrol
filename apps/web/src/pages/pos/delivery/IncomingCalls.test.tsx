import { ApiError } from '../../../api/client';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TopBar } from '../TopBar';
import type { PosApi } from '../posApi';
import { ServiceNotices } from './DeliveryScreen';

const calls = [
  { id: 'a', kind: 'PHONE', phone: '905551231234', createdAt: '2026-12-29T18:23:01' },
  { id: 'b', kind: 'WATER', table: 'T1' },
  { id: 'c', kind: 'PHONE', phone: '905550005678', createdAt: '2026-12-29T18:24:01' },
];
function apiFor(rows = calls) {
  return { delivery: { get: vi.fn().mockResolvedValue({ calls: rows, requests: [], tables: [] }), post: vi.fn().mockResolvedValue({}) } } as unknown as PosApi;
}
function view(api: PosApi, onDelivery = vi.fn(), online = true) {
  return <ServiceNotices headerCalls api={api} onFatal={() => false}>
    <TopBar branchName="Merkez" terminalName="Ana kasa" staffName="Görevli" staffInitials="G"
      openCount={0} online={online} onOpenTickets={vi.fn()} onRecent={vi.fn()} onLock={vi.fn()} onDelivery={onDelivery} />
  </ServiceNotices>;
}
it('kasada yalnız aramaları sayar, numaralar gizli kalır, geçiş açık satış korumasını kullanır', async () => {
  const api = apiFor();
  const go = vi.fn();
  render(view(api, go));
  expect(await screen.findByText(/T1 · Su/)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Paket servise git' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Telefon.*2/ }));
  const list = within(screen.getByRole('dialog'));
  expect(list.getAllByRole('listitem')).toHaveLength(2);
  expect(list.getByText(/1234/)).toBeVisible();
  expect(list.getByText('18:24')).toBeVisible();
  expect(document.body.innerHTML).not.toContain('90555');
  expect(go).not.toHaveBeenCalled();
  fireEvent.click(list.getByRole('button', { name: 'Paket servis' }));
  expect(go).toHaveBeenCalledOnce();
  expect(api.delivery.post).not.toHaveBeenCalledWith('/answer/a', {});
});

it('bağlantı kesilince ve şube değişince eski aramalar silinir', async () => {
  const api = apiFor();
  const { rerender } = render(view(api));
  fireEvent.click(await screen.findByRole('button', { name: /Telefon.*2/ }));
  rerender(view(api, vi.fn(), false));
  expect(screen.queryByText(/1234/)).toBeNull();
  rerender(view(apiFor([calls[1]])));
  await screen.findByText(/T1 · Su/);
  expect(screen.queryByText(/1234/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Telefon.*2/ })).toBeNull();
});

const past = { id: 'last', phone: '905551113333', createdAt: '2026-12-29T16:01:00' };

it('eski aramalar üst çubukta maskelenir ve beş dakika sınırında aynı çağrı iki kez sayılmaz', async () => {
  const api = apiFor();
  vi.mocked(api.delivery.get).mockResolvedValue({ calls, missedCalls: [calls[0], past], requests: [], tables: [] });
  render(view(api));
  const badge = await screen.findByRole('button', { name: /Telefon.*2/ });
  expect(badge).toHaveTextContent('2');
  fireEvent.click(badge);
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getByText(/••• 3333/)).toBeVisible();
  expect(document.body.innerHTML).not.toContain(past.phone);
});

it.each([true, false])('eski çağrıyı al veya kapat, yenilemeden sonra sayaçtan düşer (sipariş=%s)', async take => {
  const api = apiFor([]);
  const onPhone = vi.fn();
  vi.mocked(api.delivery.get).mockResolvedValueOnce({ calls: [], missedCalls: [past], requests: [], tables: [] });
  render(<ServiceNotices api={api} onFatal={() => false} onPhone={onPhone} />);
  fireEvent.click(await screen.findByText('Çağrı kaydı (1)'));
  expect(screen.getByText(past.phone)).toBeVisible();
  fireEvent.click(screen.getByText(take ? 'Müşteriyi ara' : 'Çağrıyı kapat'));
  await waitFor(() => expect(screen.queryByText(past.phone)).toBeNull());
  expect(api.delivery.post).toHaveBeenCalledWith('/answer/last', {});
  if (take) expect(onPhone).toHaveBeenCalledWith(past.phone);
  else expect(onPhone).not.toHaveBeenCalled();
});

it('önceki şubeden geç gelen çağrı onayı yeni ekranda müşteri açmaz', async () => {
  const api = apiFor();
  let release!: () => void;
  vi.mocked(api.delivery.post).mockImplementation(async (path: string) => {
    if (path === '/answer/a') await new Promise<void>(resolve => { release = resolve; });
    return {} as never;
  });
  const onPhone = vi.fn();
  const viewFor = (client: PosApi) => <ServiceNotices api={client} onFatal={() => false} onPhone={onPhone} />;
  const { rerender } = render(viewFor(api));
  fireEvent.click((await screen.findAllByText('Müşteriyi ara'))[0]);
  rerender(viewFor(apiFor([calls[2]])));
  await act(async () => release());
  expect(onPhone).not.toHaveBeenCalled();
  expect(await screen.findByText('Müşteriyi ara')).toBeEnabled();
});

it('başka kasada yanıtlanan aramayı hemen düşürür, diğer aramayı ve uyarıyı korur', async () => {
  const api = apiFor([calls[2]]);
  vi.mocked(api.delivery.get).mockResolvedValueOnce({ calls, requests: [], tables: [] });
  vi.mocked(api.delivery.post).mockResolvedValueOnce({}).mockRejectedValueOnce(new ApiError(404, 'Açık çağrı bulunamadı.'));
  const onPhone = vi.fn();
  render(<ServiceNotices api={api} onFatal={() => false} onPhone={onPhone} />);
  fireEvent.click((await screen.findAllByText('Müşteriyi ara'))[0]);
  expect(await screen.findByRole('alert')).toHaveTextContent('Açık çağrı bulunamadı.');
  expect(screen.queryByText(/905551231234/)).toBeNull();
  expect(screen.getByText(/905550005678/)).toBeVisible();
  expect(onPhone).not.toHaveBeenCalled();
});

it('kapatma başarılı ama liste yenilenemiyorsa aynı arama tekrar alınamaz', async () => {
  const api = apiFor([]);
  vi.mocked(api.delivery.get).mockResolvedValueOnce({ calls: [], missedCalls: [past], requests: [], tables: [] })
    .mockRejectedValueOnce(new Error('Bağlantı koptu'));
  render(<ServiceNotices api={api} onFatal={() => false} onPhone={vi.fn()} />);
  fireEvent.click(await screen.findByText('Çağrı kaydı (1)'));
  fireEvent.click(screen.getByText('Çağrıyı kapat'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(past.phone)).toBeNull();
  expect(screen.queryByText('Müşteriyi ara')).toBeNull();
});

it('yanıttan sonra liste gecikirse aynı numaranın eski aramaları düşer, yeni arama ve başka numara kalır', async () => {
  const api = apiFor();
  const older = { ...past, id: 'older', createdAt: '2026-12-29T15:33:00' };
  const newer = { ...past, id: 'newer', createdAt: '2026-12-29T16:33:00' };
  const other = { ...older, id: 'other', phone: '905554443333', createdAt: '2026-12-29T15:30:00' };
  vi.mocked(api.delivery.get).mockResolvedValue({ calls: [], missedCalls: [newer, past, older, other], requests: [], tables: [] });
  render(<ServiceNotices api={api} onFatal={() => false} onPhone={vi.fn()} />);
  fireEvent.click(await screen.findByText('Çağrı kaydı (4)'));
  fireEvent.click(screen.getAllByText('Çağrıyı kapat')[1]);
  await waitFor(() => expect(screen.queryByText('16:01')).toBeNull());
  expect(screen.queryByText('15:33')).toBeNull();
  expect(screen.getByText('16:33')).toBeVisible();
  expect(screen.getByText(other.phone)).toBeVisible();
  expect(screen.getByText('Çağrı kaydı (2)')).toBeVisible();
});

it('yalnız yeni aramayı kısa süre duyurur, süre bitince sayaç kalır ve aynı çağrı tekrar duyurulmaz', async () => {
  vi.useFakeTimers();
  try {
    const api = apiFor([]);
    vi.mocked(api.delivery.get).mockResolvedValueOnce({ calls: [], missedCalls: [past], tables: [], requests: [] })
      .mockResolvedValue({ calls: [calls[0]], missedCalls: [past], tables: [], requests: [] });
    const go = vi.fn();
    render(view(api, go));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('button', { name: /Telefon.*Çağrı kaydı/ })).toBeVisible();
    expect(screen.queryByText(/Gelen arama/)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(5100));
    const announcement = screen.getByText(/Gelen arama/).closest('[role="status"]');
    expect(announcement).toHaveTextContent('••• 1234');
    expect(announcement?.closest('.pos-title')).toContainElement(screen.getByRole('heading', { name: 'Ana kasa' }));
    expect(document.body.innerHTML).not.toContain(calls[0].phone);
    expect(screen.getByRole('button', { name: /Telefon.*Gelen arama.*1/ })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(11000));
    expect(screen.queryByText(/Gelen arama/)).toBeNull();
    expect(screen.getByRole('button', { name: /Telefon.*Gelen arama.*1/ })).toBeVisible();
    vi.mocked(api.delivery.get).mockResolvedValue({
      calls: [calls[0], calls[2]], missedCalls: [past], tables: [], requests: [],
    });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(screen.getByText(/Gelen arama/).closest('[role="status"]')).toHaveTextContent('••• 5678');
    expect(screen.getByRole('button', { name: /Telefon.*Gelen arama.*2/ })).toBeVisible();
    expect(go).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
