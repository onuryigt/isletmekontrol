import type { LocalTicket } from './offline/runtime';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../lib/pos';
import { TicketsDrawer } from './TicketsDrawer';

const base: Ticket = {
  id: 'a', number: 12, status: 'OPEN', version: 1, orderType: 'DINE_IN',
  openedAt: '2026-01-01T12:00:00Z', openedByName: 'Işıl', closedAt: null, closedByName: null,
  terminalName: null, businessDate: null, total: 5500, taxTotal: 0, paidTotal: 0, changeGiven: 0,
  itemCount: 1, customerLabel: null, hasSale: true, lines: [], payments: [],
};
const tickets: LocalTicket[] = [
  { ...base, tableName: 'Masa 6', areaName: 'Bahçe', customerLabel: 'Çağrı', customerName: 'Özgür', waiterName: 'Şükrü' },
  { ...base, id: 'b', number: 123, openedAt: '2026-01-01T10:00:00Z', total: 2500 },
  { ...base, id: 'c', number: 0, localOnly: true, tempNumber: 2, terminalName: 'Kasa 4', total: 7600 },
  { ...base, id: 'active', number: 9 },
];
const props = { tickets, loading: false, error: null, activeId: 'active', now: new Date('2026-01-01T13:00:00Z'), onClose: vi.fn(), onResume: vi.fn() };
const search = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
const buttons = () => screen.getAllByRole('button', { name: /devam et/ });

it('yalnız görünür alanlarda arar, etkin adisyonu dışarıda tutar ve doğru kaydı açar', () => {
  render(<TicketsDrawer {...props} mode="OPEN" />);
  expect(buttons()).toHaveLength(3);
  search('#12');
  expect(buttons()).toHaveLength(1);
  expect(screen.getByText('Çağrı · Özgür')).toBeVisible();
  search('bahce masa 6 CAGRI sukru ISIL ozgur');
  expect(buttons()).toHaveLength(1);
  fireEvent.click(buttons()[0]);
  expect(props.onResume).toHaveBeenLastCalledWith(tickets[0]);
  search('c-2 kasa');
  expect(buttons()).toHaveLength(1);
  fireEvent.click(buttons()[0]);
  expect(props.onResume).toHaveBeenLastCalledWith(tickets[2]);
  search('#9');
  expect(screen.getByText('Eşleşen adisyon yok.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Temizle' }));
  expect(buttons()).toHaveLength(3);
});

it('sıralama kaynak listeyi değiştirmez, çekmece yeniden açılınca arama ve sıra sıfırlanır', async () => {
  const { rerender } = render(<TicketsDrawer {...props} mode="OPEN" />);
  for (const [label, expected] of [['En uzun bekleyen', '#123'], ['En yüksek tutar', 'Ç-2'], ['En yeni', '#12']]) {
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: label }));
    expect(buttons()[0].getAttribute('aria-label')).toContain(expected);
  }
  expect(tickets.map(t => t.id)).toEqual(['a', 'b', 'c', 'active']);
  search('#123');
  rerender(<TicketsDrawer {...props} mode={null} />);
  rerender(<TicketsDrawer {...props} mode="OPEN" />);
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(screen.getByRole('combobox')).toHaveTextContent('Varsayılan sıra');
  expect(buttons()).toHaveLength(3);
  rerender(<TicketsDrawer {...props} mode="RECENT" />);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
});

it('tek adisyonda da notu Türkçe karakterlerle çevrimdışı arar', () => {
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[{ ...base, ticketNote: 'ŞEKERSİZ çay' }]} />);
  search('sekersiz');
  expect(buttons()).toHaveLength(1);
  search('şekerli');
  expect(screen.getByText('Eşleşen adisyon yok.')).toBeVisible();
});

const fullPage = (last: Ticket) => [
  ...Array.from({ length: 99 }, (_, i) => ({ ...base, id: 'ilk-' + i, number: 1000 + i })),
  last,
];

it('sonraki sayfadaki yinelenen adisyonu ve açık masayı ayıklar, sonraki aramayı baştan yapar', async () => {
  const page = vi.fn().mockResolvedValueOnce({ tickets: [base, tickets[3], tickets[1]], count: 3 })
    .mockResolvedValueOnce({ tickets: [{ ...base, id: 'd', number: 92, customerName: 'Deniz' }], count: 1 });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={fullPage(base)} loadPage={page} />);
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(page).toHaveBeenCalledWith('', 'NEWEST', 99, fullPage(base));
  expect(buttons()).toHaveLength(101);
  search('Deniz');
  expect(await screen.findByText('Deniz')).toBeVisible();
  expect(page).toHaveBeenLastCalledWith('Deniz', 'NEWEST', 0);
  expect(buttons()).toHaveLength(1);
});

it('sonraki sayfa beklerken devredilen hesabı geri getirmez', async () => {
  let resolve!: (rows: {tickets: Ticket[]; count: number}) => void;
  const loadPage = () => new Promise<{tickets: Ticket[]; count: number}>(done => { resolve = done; });
  const { rerender } = render(<TicketsDrawer {...props} mode="OPEN" tickets={[base]} loadPage={loadPage} />);
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  rerender(<TicketsDrawer {...props} mode="OPEN" tickets={[base]} loadPage={loadPage} transferred={new Set(['b'])} />);
  resolve({ tickets: [tickets[1], { ...base, id: 'd', number: 92, customerName: 'Deniz' }], count: 2 });
  expect(await screen.findByText('Deniz')).toBeVisible();
  expect(buttons()).toHaveLength(2);
});

it('son satışların ikinci sayfası için 30 kayıt atlar ve hata alınca aynı yerden dener', async () => {
  const page = vi.fn().mockRejectedValueOnce(new Error('Bağlantı yok')).mockResolvedValueOnce({ tickets: [], count: 0 });
  render(<TicketsDrawer {...props} mode="RECENT" tickets={[base]} loadPage={page} />);
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Yeniden dene' }));
  expect(page.mock.calls).toEqual([['', 'NEWEST', 30], ['', 'NEWEST', 30]]);
  expect(screen.queryByRole('button', { name: 'Daha fazla göster' })).toBeNull();
});

it('tüm sayfalar geldiğinde benzersiz bekleyenleri sayar, arama ve etkin masa toplamı değiştirmez', async () => {
  const onCompleteCount = vi.fn();
  const page = vi.fn().mockResolvedValueOnce({ tickets: [base, tickets[1], tickets[3]], count: 3 })
    .mockResolvedValueOnce({ tickets: [{ ...base, id: 'z', customerName: 'Deniz' }], count: 1 });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[base]} loadPage={page} onCompleteCount={onCompleteCount} />);
  expect(onCompleteCount).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(onCompleteCount).toHaveBeenCalledWith(2);
  search('Deniz');
  expect(await screen.findByText('Deniz')).toBeVisible();
  expect(onCompleteCount).toHaveBeenCalledTimes(1);
});

it('sayfalar arasında yinelenen hesapta en yeni sürümün tutarını ve müşterisini korur', async () => {
  const first = { ...base, version: 3, total: 7500, customerName: 'Güncel masa' };
  const second = { ...tickets[1], version: 4, total: 8500, customerName: 'Güncel bahçe' };
  const page = vi.fn().mockResolvedValueOnce({ tickets: [base, second], count: 100 })
    .mockResolvedValueOnce({ tickets: [tickets[1]], count: 1 });
  const resume = vi.fn();
  render(<TicketsDrawer {...props} mode="OPEN" tickets={fullPage(first)} loadPage={page} onResume={resume} />);
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(buttons()).toHaveLength(101);
  expect(page.mock.calls.map(args => args[2])).toEqual([99, 198]);
  expect(screen.getByText('Güncel masa')).toBeVisible();
  expect(screen.getByText('Güncel bahçe')).toBeVisible();
  await userEvent.click(within(screen.getByText('Güncel masa').closest('li')!).getByRole('button'));
  await userEvent.click(within(screen.getByText('Güncel bahçe').closest('li')!).getByRole('button'));
  expect(resume.mock.calls.map(([ticket]) => ticket.total)).toEqual([7500, 8500]);
});

it('arama eski müşteri kaydını geri getirmez, daha yeni sonucu gösterir', async () => {
  const page = vi.fn().mockResolvedValueOnce({ tickets: [
    { ...base, customerName: 'Deniz Eski' },
    { ...tickets[1], version: 5, customerName: 'Deniz Yeni' },
  ], count: 2 });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[{ ...base, version: 3, customerName: 'Ege' }, tickets[1]]} loadPage={page} />);
  search('Deniz');
  expect(await screen.findByText('Deniz Yeni')).toBeVisible();
  expect(screen.queryByText('Deniz Eski')).toBeNull();
  expect(screen.queryByText('Ege')).toBeNull();
  expect(buttons()).toHaveLength(1);
});

it('arama sınırı düzeltildiğinde bağlantı koparsa düzeltilmiş satırdan tekrar dener', async () => {
  const page = vi.fn()
    .mockResolvedValueOnce({ tickets: tickets.slice(0, 3), count: 100 })
    .mockResolvedValueOnce({ tickets: [], previous: [], count: 0 })
    .mockRejectedValueOnce(new Error('Bağlantı yok'))
    .mockResolvedValueOnce({ tickets: [{ ...base, customerName: 'Deniz Son' }], count: 1 });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[]} loadPage={page} />);
  search('Deniz');
  await screen.findByText('Çağrı · Özgür');
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Yeniden dene' }));
  expect(await screen.findByText('Deniz Son')).toBeVisible();
  expect(page.mock.calls.map(args => args[2])).toEqual([0, 99, 97, 97]);
});

it('bağlantı kesilince son satışlarda seçilmiş arama gizlenmez ve temizlenebilir', () => {
  const recent = [{ ...base, status: 'PAID' as const, customerLabel: 'Deniz' }];
  const page = vi.fn(async () => ({ tickets: [], count: 0 }));
  const { rerender } = render(<TicketsDrawer {...props} mode="RECENT" tickets={recent} loadPage={page} />);
  search('Ege');
  rerender(<TicketsDrawer {...props} mode="RECENT" tickets={recent} />);
  expect(screen.getByRole('textbox')).toHaveValue('Ege');
  expect(screen.getByText('Eşleşen adisyon yok.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Temizle' }));
  expect(screen.getByText('Deniz')).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('son satışlar tek sayfaya düşünce kullanıcı seçtiği sıralamayı geri alabilir', async () => {
  const page = vi.fn(async () => ({ tickets: [], count: 0 }));
  const { rerender } = render(<TicketsDrawer {...props} mode="RECENT" loadPage={page} />);
  await userEvent.click(screen.getByRole('combobox'));
  await userEvent.click(await screen.findByRole('option', { name: 'En yüksek tutar' }));
  rerender(<TicketsDrawer {...props} mode="RECENT" />);
  expect(screen.getByRole('combobox')).toHaveTextContent('En yüksek tutar');
  await userEvent.click(screen.getByRole('combobox'));
  await userEvent.click(await screen.findByRole('option', { name: 'Varsayılan sıra' }));
  expect(screen.queryByRole('combobox')).toBeNull();
});

it.each([false, true])('bildirilmeyen iki kapanışta arama hesap atlamaz (ilk listede: %s)', async cached => {
  const all = Array.from({ length: 101 }, (_, i) => ({
    ...base, id: 'ara-' + i, number: i + 1, customerName: 'Deniz ' + (i + 1),
  }));
  let live = all;
  const page = vi.fn(async (_q: string, _order: string, skip: number, previous: Ticket[] = []) => {
    const rows = live.slice(skip, skip + 100);
    return { tickets: rows, count: rows.length, previous };
  });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={cached ? all.slice(0, 100) : []} loadPage={page} />);
  search('Deniz');
  await screen.findByText('Deniz 100');
  await vi.waitFor(() => expect(page).toHaveBeenCalledTimes(1));
  live = all.slice(2);
  await userEvent.click(await screen.findByRole('button', { name: 'Daha fazla göster' }));
  expect(await screen.findByText('Deniz 101')).toBeVisible();
  expect(screen.queryByText('Deniz 1')).toBeNull();
  expect(screen.queryByText('Deniz 2')).toBeNull();
  expect(page.mock.calls.length).toBeLessThanOrEqual(3);
});

it('arama baştan alınınca cihazdaki siparişi ve daha yeni adisyonu korur', async () => {
  const all = Array.from({ length: 101 }, (_, i) => ({
    ...base, id: 'koru-' + i, number: i + 1, customerName: 'Deniz ' + (i + 1),
  }));
  const local: LocalTicket[] = [
    { ...all[0], localOnly: true, number: 0, tempNumber: 7, customerName: 'Deniz Yerel' },
    { ...all[1], version: base.version + 1, customerName: 'Deniz Güncel' },
    all[2],
  ];
  let live = all;
  const page = vi.fn(async (_q: string, _order: string, skip: number, previous: Ticket[] = []) => {
    const rows = live.slice(skip, skip + 100);
    return { tickets: rows, count: rows.length, previous };
  });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={local} loadPage={page} />);
  search('Deniz');
  await screen.findByText('Deniz 100');
  live = all.slice(3);
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(await screen.findByText('Deniz 101')).toBeVisible();
  expect(screen.getByText('Deniz Yerel')).toBeVisible();
  expect(screen.getByText('Deniz Güncel')).toBeVisible();
  expect(screen.queryByText('Deniz 3')).toBeNull();
  expect(page.mock.calls.map(args => args[2])).toEqual([0, 99, 0]);
});

it.each(['Varsayılan sıra', 'En yüksek tutar'])('arama yapmadan iki kapanış sonrası hesabı atlamaz ve doğru sayar (%s)', async order => {
  const all = Array.from({ length: 101 }, (_, i) => ({
    ...base, id: 'sira-' + i, number: i + 1, total: 50000 - i, customerName: 'Salon ' + (i + 1),
  }));
  let live = all;
  const count = vi.fn();
  const page = vi.fn(async (_q: string, _order: string, skip: number, previous: Ticket[] = []) => {
    const rows = live.slice(skip, skip + 100);
    return { tickets: rows, count: rows.length, previous };
  });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={all.slice(0, 100)} loadPage={page} onCompleteCount={count} />);
  if (order !== 'Varsayılan sıra') {
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: order }));
    await vi.waitFor(() => expect(page).toHaveBeenCalledTimes(1));
  }
  live = all.slice(2);
  await userEvent.click(await screen.findByRole('button', { name: 'Daha fazla göster' }));
  expect(await screen.findByText('Salon 101')).toBeVisible();
  expect(screen.queryByText('Salon 1')).toBeNull();
  expect(screen.queryByText('Salon 2')).toBeNull();
  expect(count).toHaveBeenLastCalledWith(99);
  expect(page.mock.calls.length).toBeLessThanOrEqual(3);
});

it('ilk sayfanın sınırı kayınca yerel adisyonu korur, açık hesabı saymaz ve eski sayfayı yinelemez', async () => {
  const all = Array.from({ length: 201 }, (_, i) => ({
    ...base, id: 'masa-' + i, number: i + 1, customerName: 'Salon ' + (i + 1),
  }));
  const live = all.slice(2);
  const local = { ...base, id: 'gecici', number: 0, localOnly: true, tempNumber: 5, customerName: 'Yerel' };
  const count = vi.fn();
  const page = vi.fn(async (_q: string, _order: string, skip: number, previous: Ticket[] = []) => {
    const rows = live.slice(skip, skip + 100);
    return { tickets: rows, count: rows.length, previous };
  });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[...all.slice(0, 100), local]}
    activeId={all[3].id} loadPage={page} onCompleteCount={count} />);
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(await screen.findByText('Salon 101')).toBeVisible();
  expect(count).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(await screen.findByText('Salon 201')).toBeVisible();
  expect(count).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(screen.getByText('Yerel')).toBeVisible();
  expect(screen.queryByText('Salon 4')).toBeNull();
  expect(count).toHaveBeenLastCalledWith(199);
  expect(page.mock.calls.map(args => args[2])).toEqual([99, 0, 99, 198]);
});

it.each([1, 2, 5, 100])('ilk yüz hesaptan %i yerel kapanış biliniyorsa sonraki adisyon atlanmaz', async closed => {
  const all = Array.from({ length: 150 }, (_, i) => ({
    ...base, id: 'yerel-' + i, number: i + 1, customerName: 'Salon ' + (i + 1),
  }));
  const live = all.slice(closed);
  const count = vi.fn();
  const page = vi.fn(async (_q: string, _order: string, skip: number, previous: Ticket[] = []) => {
    const rows = live.slice(skip, skip + 100);
    return { tickets: rows, count: rows.length, previous };
  });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={all.slice(closed, 100)} loadPage={page} onCompleteCount={count} />);
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(screen.queryByText('Salon 101')).toBeVisible();
  expect(screen.queryByText('Salon 150')).toBeVisible();
  expect(count).toHaveBeenLastCalledWith(live.length);
  expect(page).toHaveBeenCalledTimes(1);
});

it('son satışlarda toplam ve para üstü o satışın birimini taşır, iade aynı kaydı alır', () => {
  const eur = { ...base, status: 'PAID' as const, currency: 'EUR', changeGiven: 500 };
  const tl = { ...eur, id: 'tl', number: 15, currency: 'TRY' };
  const onRefund = vi.fn();
  render(<TicketsDrawer {...props} mode="RECENT" tickets={[eur, tl]} onRefund={onRefund} />);
  for (const [sale, symbol] of [[eur, '€'], [tl, '₺']] as const) {
    const button = screen.getByRole('button', { name: 'Adisyon #' + sale.number + ' iade' });
    const row = button.closest('li');
    expect(row).toHaveTextContent(symbol + '55,00');
    expect(row).toHaveTextContent('para üstü ' + symbol + '5,00');
    fireEvent.click(button);
    expect(onRefund).toHaveBeenLastCalledWith(sale);
  }
});

it.each([undefined, '?'])('eski satışta birim yoksa tutara ve para üstüne lira eklemez (%s)', currency => {
  render(<TicketsDrawer {...props} mode="RECENT" tickets={[{ ...base, status: 'PAID', currency, changeGiven: 500 }]} />);
  const row = screen.getByRole('listitem');
  expect(row).toHaveTextContent('55,00');
  expect(row).toHaveTextContent('para üstü 5,00');
  expect(row).not.toHaveTextContent('₺');
});

it('bekleyen adisyonu terminal biriminde gösterir', () => {
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[base]} currency="EUR" />);
  expect(screen.getByRole('listitem')).toHaveTextContent('€55,00');
});

it('isme açılanlarda masa, paket, boş ad ve sadakat kaydını ayırır, seçilen satışa döner', async () => {
  const named = { ...base, orderType: 'TAKEAWAY', customerName: 'Işıl', waiterMembershipId: 'm' };
  const onResume = vi.fn();
  render(<TicketsDrawer {...props} onResume={onResume} mode="OPEN" tickets={[
    named,
    { ...named, id: 'table', tableId: 't' },
    { ...named, id: 'delivery', orderType: 'DELIVERY' },
    { ...named, id: 'pickup', waiterMembershipId: null },
    { ...named, id: 'loyalty', customerName: ' ', customerLabel: 'Işıl' },
  ]} />);
  await userEvent.click(screen.getByRole('button', { name: 'İsme açılanlar' }));
  search('ışıl');
  expect(buttons()).toHaveLength(1);
  await userEvent.click(buttons()[0]);
  expect(onResume).toHaveBeenCalledWith(named);
});

it('isme açılan sonraki sayfadan gelirse bulur, genel bekleyen sayısını azaltmaz', async () => {
  const onCompleteCount = vi.fn();
  const named = { ...base, id: 'z', orderType: 'TAKEAWAY', customerName: 'Deniz', waiterMembershipId: 'm' };
  const page = vi.fn().mockResolvedValue({ tickets: [base, named], count: 2 });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[base]} loadPage={page} onCompleteCount={onCompleteCount} />);
  await userEvent.click(screen.getByRole('button', { name: 'İsme açılanlar' }));
  await userEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(await screen.findByText('Deniz')).toBeVisible();
  expect(buttons()).toHaveLength(1);
  expect(onCompleteCount).toHaveBeenCalledWith(2);
  await userEvent.click(screen.getByRole('button', { name: 'Tümü' }));
  expect(buttons()).toHaveLength(2);
});

it('isim sekmesini ilk isimli hesaptan yükler, yereli korur ve genel toplamı ezmez', async () => {
  const named = { ...base, id: 'named', orderType: 'TAKEAWAY', customerName: 'Deniz', waiterMembershipId: 'm' };
  const local = { ...named, localOnly: true, id: 'local', number: 0, tempNumber: 7, customerName: 'Ela' };
  const onCompleteCount = vi.fn();
  const page = vi.fn().mockResolvedValue({ tickets: [named], count: 1 });
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[base, local]} loadPage={page} namedPaging onCompleteCount={onCompleteCount} />);
  await userEvent.click(screen.getByRole('button', { name: 'İsme açılanlar' }));
  expect(await screen.findByText('Deniz')).toBeVisible();
  expect(screen.getByText('Ela')).toBeVisible();
  expect(page).toHaveBeenCalledWith('', 'NEWEST', 0, undefined, true);
  expect(onCompleteCount).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Daha fazla göster' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Tümü' }));
  expect(screen.queryByText('Deniz')).toBeNull();
  expect(buttons()).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Daha fazla göster' })).toBeEnabled();
});

it('isim sekmesinden çıkınca geciken yanıt tüm hesapları değiştirmez', async () => {
  let finish!: (result: { tickets: Ticket[]; count: number }) => void;
  const pending = new Promise<{ tickets: Ticket[]; count: number }>(resolve => { finish = resolve; });
  const page = vi.fn(() => pending);
  const count = vi.fn();
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[base]} loadPage={page} namedPaging onCompleteCount={count} />);
  await userEvent.click(screen.getByRole('button', { name: 'İsme açılanlar' }));
  await vi.waitFor(() => expect(page).toHaveBeenCalledTimes(1));
  await userEvent.click(screen.getByRole('button', { name: 'Tümü' }));
  finish({ tickets: [{ ...base, id: 'late', customerName: 'Geç gelen', orderType: 'TAKEAWAY' }], count: 1 });
  await pending;
  expect(screen.queryByText('Geç gelen')).toBeNull();
  expect(buttons()).toHaveLength(1);
  expect(count).not.toHaveBeenCalled();
});

it('taşınan hesabı güncel masayla arar, açarken fiyatlama için asıl kaydı korur', () => {
  const original = { ...tickets[0], tableId: 'a' };
  const onResume = vi.fn();
  render(<TicketsDrawer {...props} mode="OPEN" tickets={[original]} onResume={onResume}
    displayTicket={t => ({ ...t, tableId: 'b', areaName: 'Salon', tableName: 'Masa 4' })} />);
  expect(screen.getByText('Taşındı')).toBeVisible();
  expect(screen.queryByText(/55,00/)).toBeNull();
  search('Bahçe Masa 6');
  expect(screen.getByText('Eşleşen adisyon yok.')).toBeVisible();
  search('Salon Masa 4');
  fireEvent.click(buttons()[0]);
  expect(onResume.mock.calls[0][0]).toBe(original);
});
