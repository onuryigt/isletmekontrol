import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeTerminalToken } from '../../../lib/posTerminal';
import { device } from '../deviceScreen';
import { KdsPage } from './KdsPage';

afterEach(() => {
  writeTerminalToken(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('mutfakta sipariş ve kalem notlarını ayrı gösterir, görünüm düğmesinin durumunu bildirir', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.spyOn(device, 'get').mockResolvedValue({
    screens: [], stations: [], heldCourses: [], notifications: [], cursor: 1, counters: { active: 1, done: 0 },
    orders: [{ id: 'order', number: '15', ageSec: 10, ticketNote: 'Masaya birlikte çıkarın', items: [
      { id: 'soup', name: 'Çorba', quantity: 1, version: 1, status: 'SENT', detail: [{ name: 'Acısız' }], note: 'Soğan eklemeyin' },
    ] }],
  });
  render(<KdsPage />);
  await screen.findByRole('heading', { name: '#15' });

  expect(screen.getByRole('heading', { name: '#15' })).toBeVisible();
  expect(screen.getByText('Sipariş notu').parentElement).toHaveTextContent('Masaya birlikte çıkarın');
  expect(screen.getByText('Kalem notu').parentElement).toHaveTextContent('Soğan eklemeyin');
  expect(screen.getByRole('listitem')).toHaveTextContent('Acısız');
  expect(screen.getByRole('button', { name: 'Aktif (1)' })).toHaveAttribute('aria-pressed', 'true');
  const notifications = screen.getByRole('button', { name: 'Bildirimler (0)' });
  expect(notifications).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(notifications);
  expect(notifications).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'Kapat' })).toBeVisible();
});

it.each([undefined, 0, 1, 2, 3, 4, 5, 6, 7])('kart alanları ayrı seçilebilir, aşama ve uyarılar korunur (%s)', async mask => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const flags = mask ?? 7;
  vi.spyOn(device, 'get').mockResolvedValue({
    cardFields: mask === undefined ? undefined : { waiter: !!(mask & 1), channel: !!(mask & 2), station: !!(mask & 4) },
    screens: [], stations: [{ id: 'bar', name: 'Soğuk bar', targetMinutes: 2, warnMinutes: 1 }],
    heldCourses: [], notifications: [], cursor: 1, counters: { active: 1, done: 0 },
    orders: [{ id: 'siparis', number: '12', tableName: 'Teras 3', ageSec: 145, stationId: 'bar',
      waiterName: 'İpek', courseName: 'Başlangıç', channel: 'DELIVERY', ticketNote: 'Alerji uyarısı',
      items: [{ id: 'a', name: 'Meze', quantity: 1, version: 1, status: 'SENT', detail: [], changeNote: 'Yoğurtsuz' }] }],
  });
  render(<KdsPage />);
  const card = (await screen.findByRole('heading', { name: '#12 Teras 3' })).closest('#siparis')!;
  for (const [index, field] of ['İpek', 'Paket', 'Soğuk bar'].entries()) {
    expect(card.textContent?.includes(field)).toBe(!!(flags & (1 << index)));
  }
  for (const text of ['Başlangıç', 'Alerji uyarısı', 'Yoğurtsuz', 'Gecikti', 'Meze']) expect(card).toHaveTextContent(text);
  expect(screen.getByRole('combobox', { name: 'Sipariş kanalı' })).toBeEnabled();
});

it('istasyon hedefine göre gecikenleri süzer ve yalnız sıradaki kalemleri başlatır', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const item = { id: 'a', name: 'Çay', quantity: 1, version: 3, status: 'SENT', detail: [] };
  vi.spyOn(device, 'get').mockResolvedValue({
    screens: [], stations: [{ id: 'bar', targetMinutes: 2, warnMinutes: 1 }], heldCourses: [], notifications: [], cursor: 1,
    counters: { active: 2, done: 0 }, orders: [
      { id: 'one', number: '1', stationId: 'bar', ageSec: 120, channel: 'DELIVERY', items: [item, { ...item, id: 'b', status: 'PREPARING' }] },
      { id: 'two', number: '2', stationId: 'bar', ageSec: 60, channel: 'DINE_IN', items: [{ ...item, id: 'c' }] },
    ],
  });
  const post = vi.spyOn(device, 'post').mockResolvedValue({ item });
  render(<KdsPage />);
  expect(await screen.findByText('Hedef yaklaşıyor')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Gecikenler (1)' }));
  expect(screen.queryByText('#2')).toBeNull();
  expect(screen.getByText('Gecikti')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Hazırlamaya başla' }));
  expect(post).toHaveBeenCalledWith('/pos/kds/items/a/status', { status: 'PREPARING', version: 3 }, { headers: { 'Accept-Language': 'tr' } });
  fireEvent.click(screen.getByText('Filtreleri temizle'));
  expect(await screen.findByText('#2')).toBeVisible();
});

const item = { id: 'pide', menuItemId: 'menu-pide', name: 'Pide', quantity: 2, version: 1, status: 'SENT', detail: [] };
const cancelled = {
  id: 'stopped', number: '17', ticketId: 't1', channel: 'DELIVERY', ageSec: 999, remoteCancelled: true,
  items: [item, { ...item, id: 'ayran', status: 'PREPARING' }, { ...item, id: 'su', status: 'READY' }],
};
const snapshot = {
  screens: [], stations: [], notifications: [], cursor: 1, counters: { active: 2, done: 1 },
  heldCourses: [{ ticketId: 't1', ticketNumber: 17, courseName: 'Ana yemek' }],
  orders: [cancelled, { id: 'active', number: '18', ageSec: 800, items: [
    { ...item, id: 'a' }, { ...item, id: 'b', quantity: 3, status: 'PREPARING' }, { ...item, id: 'c', status: 'READY' },
  ] }],
};

it('iptal kartını sayar, hazırlamaya ve gecikmeye katmaz, yalnız diğer kartın ürünlerini toplu işler', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.spyOn(device, 'get').mockResolvedValue(snapshot);
  const post = vi.spyOn(device, 'post').mockResolvedValue({ items: [] });
  render(<KdsPage />);
  expect(await screen.findByText('Platform iptali · Hazırlamayın')).toBeVisible();
  expect(screen.getByText(/Yerel onay bekleniyor/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Aktif (2)' })).toBeVisible();
  expect(screen.getByText('Görünen kartlarda hazırlanacak ürün · 5')).toBeVisible();
  expect(screen.queryByText(/Ana yemek bekliyor/)).toBeNull();
  const stopped = within(document.getElementById('stopped')!);
  expect(stopped.queryByRole('button')).toBeNull();
  expect(stopped.queryByText(/Gecikti|Hazırlanıyor|Sırada/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Gecikenler (1)' }));
  expect(screen.getByText(/Platform iptali · Hazırlamayın · #17/)).toBeVisible();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tümü hazır' })); });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/pos/kds/bulk', { status: 'READY', itemIds: ['a', 'b'] }, { headers: { 'Accept-Language': 'tr' } });
});

it('işlemden sonra iptal gelirse geri al ve tamamlanan kartta geri çağır seçeneklerini kaldırır', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const get = vi.spyOn(device, 'get').mockResolvedValue({ ...snapshot, orders: [{ ...cancelled, remoteCancelled: false, items: [item] }] });
  const post = vi.spyOn(device, 'post').mockResolvedValue({ item: { ...item, version: 2, status: 'READY' } });
  render(<KdsPage />);
  await screen.findByText('#17');
  get.mockResolvedValue({ ...snapshot, orders: [cancelled] });
  fireEvent.click(screen.getByRole('button', { name: 'Hazır' }));
  expect(await screen.findByText('Platform iptali · Hazırlamayın')).toBeVisible();
  expect(screen.queryByText('Geri al')).toBeNull();
  expect(screen.queryByText('Hazır işaretlendi')).toBeNull();
  expect(screen.queryByText(/Yeni sipariş/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tamamlananlar (1)' }));
  expect(await screen.findByText('Platform iptali · Hazırlamayın')).toBeVisible();
  expect(screen.queryByText('Geri çağır')).toBeNull();
  expect(screen.queryByText('Hazırları servis et')).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it('adetleri ayrı göster açıkken çok adetli kalemi tek tek satırlara böler ve tercihi cihazda saklar', async () => {
  localStorage.removeItem('ik.kds.adet');
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.spyOn(device, 'get').mockResolvedValue({
    screens: [], stations: [], heldCourses: [], notifications: [], cursor: 1, counters: { active: 1, done: 0 },
    orders: [{ id: 'o', number: '7', ageSec: 5, items: [{ id: 'k', name: 'Köfte', quantity: 3, version: 1, status: 'SENT', detail: [] }] }],
  });
  render(<KdsPage />);
  expect(await screen.findByText('3 × Köfte')).toBeVisible();
  const toggle = screen.getByRole('button', { name: 'Adetleri ayrı göster' });
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(localStorage.getItem('ik.kds.adet')).toBe('1');
  const list = screen.getByRole('list', { name: 'Köfte, 3 adet' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  expect(within(list).getByText('(3/3)')).toBeVisible();
  expect(screen.queryByText('3 × Köfte')).toBeNull();
  localStorage.removeItem('ik.kds.adet');
});

it('gecikmeyi her ürünün kendi gönderim zamanı ve hedefine göre süzer', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const early = '2026-01-01T12:00:00Z';
  const later = '2026-01-01T12:04:00Z';
  const slow = { ...item, sentAt: early, targetMinutes: 12, warnMinutes: 8 };
  const fast = { ...item, id: 'tea', name: 'Çay', targetMinutes: 2, warnMinutes: 1 };
  const order = { stationId: 'bar', ageSec: 300, sentAt: early };
  vi.spyOn(device, 'get').mockResolvedValue({
    screens: [], stations: [{ id: 'bar', targetMinutes: 4, warnMinutes: 2 }], heldCourses: [], notifications: [], cursor: 1,
    counters: { active: 2, done: 0 }, orders: [
      { ...order, id: 'one', number: '21', items: [slow, { ...fast, sentAt: later }, { ...fast, id: 'ready', status: 'READY' }] },
      { ...order, id: 'two', number: '22', ageSec: 120, items: [{ ...fast, id: 'late', sentAt: null }] },
    ],
  });
  render(<KdsPage />);
  await screen.findByText('#21');
  expect(screen.getByText('Hedef yaklaşıyor')).toBeVisible();
  expect(screen.getByText('1:00 / 2 dk')).toBeVisible();
  expect(screen.getByText('5:00 / 12 dk')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Gecikenler (1)' }));
  expect(screen.queryByText('#21')).toBeNull();
  expect(screen.getByText('#22')).toBeVisible();
  expect(screen.getByText('Gecikti')).toBeVisible();
});

it('hazırlık listesi yalnız etkinleri toplar, iptali dışlar, yazmadan karta gider', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.spyOn(device, 'get').mockResolvedValue({ ...snapshot, orders: [...snapshot.orders,
    { id: 'more', number: '19', ageSec: 3, items: [{ ...item, id: 'extra', quantity: 1.5 }, { ...item, id: 'void', status: 'VOIDED' }] },
  ] });
  const post = vi.spyOn(device, 'post');
  render(<KdsPage />);
  await screen.findByRole('heading', { name: '#19' });
  fireEvent.click(screen.getByRole('button', { name: 'Hazırlık listesi' }));
  const list = within(screen.getByRole('region', { name: 'Hazırlık listesi' }));
  expect(list.getAllByRole('listitem')).toHaveLength(1);
  expect(list.getByText('6,5 × Pide')).toBeVisible();
  expect(list.getByText('Sırada 3,5')).toBeVisible();
  expect(list.getByText('Hazırlanıyor 3')).toBeVisible();
  expect(list.queryByText(/#17/)).toBeNull();
  fireEvent.click(list.getByRole('button', { name: /#19/ }));
  expect(document.getElementById('more')).toHaveFocus();
  expect(document.getElementById('more')).toHaveAttribute('aria-current', 'true');
  expect(post).not.toHaveBeenCalled();
});

it('farklı istasyon, aşama, seçenek, ad ve notları birleştirmez, geciken kartları izler', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const first = { id: 'base', number: '1', stationId: 'oven', ageSec: 10, channel: 'DINE_IN', items: [item] };
  const variants = [
    { ticketNote: 'Alerji' }, { course: 2 }, { stationId: 'bar' }, { channel: 'DELIVERY' },
    ...[{ note: 'Soğansız' }, { changeNote: 'Peynir çıkarıldı' }, { menuItemId: 'other' }, { name: 'Lahmacun' },
      { detail: [{ name: 'Peynir', quantity: 2 }] }, { detail: [{ name: 'Peynir', quantity: 1 }] },
    ].map((variant, i) => ({ items: [{ ...item, id: 'line' + i, ...variant }] })),
  ];
  vi.spyOn(device, 'get').mockResolvedValue({ ...snapshot, stations: [{ id: 'oven', name: 'Fırın', targetMinutes: 2, warnMinutes: 1 }],
    orders: [{ ...first, ageSec: 150 }, ...variants.map((v, i) => ({ ...first, ...v, id: 'o' + i, number: String(i + 2) }))] });
  render(<KdsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Hazırlık listesi' }));
  const list = within(screen.getByRole('region', { name: 'Hazırlık listesi' }));
  expect(list.getAllByRole('listitem')).toHaveLength(11);
  for (const text of ['Sipariş notu · Alerji', 'Kalem notu · Soğansız', 'Değişti · Peynir çıkarıldı', '2 × Peynir']) {
    expect(list.getByText(text)).toBeVisible();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Gecikenler (1)' }));
  expect(list.getAllByRole('listitem')).toHaveLength(1);
  expect(list.getByText('2 × Pide')).toBeVisible();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Tamamlananlar/ })); });
  expect(screen.queryByRole('region', { name: 'Hazırlık listesi' })).toBeNull();
});

describe('açılış ekranı', () => {
  const state = (extra: object = {}) => ({
    screens: [{ id: 'e1', name: 'Sıcak ekranı', stationId: 'oven' }], heldCourses: [], notifications: [], cursor: 1,
    stations: [{ id: 'oven', name: 'Fırın', targetMinutes: 9, warnMinutes: 5 }, { id: 'bar', name: 'Bar', targetMinutes: 9, warnMinutes: 5 }],
    counters: { active: 0, done: 0 }, orders: [], ...extra,
  });
  const open = (extra?: object) => {
    writeTerminalToken('deneme');
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const get = vi.spyOn(device, 'get').mockImplementation(async () => state(extra));
    return { ...render(<KdsPage />), last: () => String(get.mock.lastCall?.[0]) };
  };
  afterEach(() => localStorage.removeItem('ik.kds.ekran'));

  it('panelde seçilen ekranla başlar; elle değişince geri dönmez', async () => {
    const { last } = open({ homeScreen: { id: 'e1', stationId: 'oven' } });
    await waitFor(() => expect(last()).toContain('stationId=oven'));
    // Ekran listesi kart isteğinden sonra gelebilir; ad o zaman yazılır.
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'KDS ekranı' })).toHaveTextContent('Sıcak ekranı'));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'İstasyon' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Expo · Tümü' }));
    await waitFor(() => expect(last()).not.toContain('stationId'));
    await act(async () => {});
    expect(last()).not.toContain('stationId');
  });

  it('panelde seçim yoksa cihazda son bırakılan istasyonla açılır, silinmiş istasyonu yok sayar', async () => {
    const first = open({ homeScreen: null });
    await waitFor(() => expect(first.last()).toContain('view=active'));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'İstasyon' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Bar' }));
    await waitFor(() => expect(first.last()).toContain('stationId=bar'));
    first.unmount();
    const again = open({ homeScreen: null });
    await waitFor(() => expect(again.last()).toContain('stationId=bar'));
    again.unmount();
    const gone = open({ homeScreen: null, stations: [] });
    await act(async () => {});
    expect(gone.last()).not.toContain('stationId');
  });
});

it('mutfak ekranı açık dillerden seçilen dilde görünür; sunucunun kısa sözleri çevrilir, personelin yazdığı değişmez', async () => {
  localStorage.setItem('ik.pos.language', 'de');
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const get = vi.spyOn(device, 'get').mockResolvedValue({
    languages: ['tr', 'de'], bell: true, screens: [], stations: [{ id: 's', name: 'Izgara', targetMinutes: 10, warnMinutes: 5 }], cursor: 1, counters: { active: 1, done: 0 },
    heldCourses: [{ ticketId: 'x', ticketNumber: 9, courseName: '2. Marş' }], notifications: [{ itemId: 'a', orderId: 'order', at: 'x', name: 'Köfte', number: '15', kind: 'VOID', note: 'Zayi' }],
    orders: [{ id: 'order', number: '15', tableName: 'Teras 3', stationId: 's', channel: 'DELIVERY', courseName: '1. Marş', ageSec: 700, ticketNote: 'Acele', items: [
      { id: 'a', name: 'Köfte', quantity: 1, version: 1, status: 'VOIDED', detail: [], voidReason: 'Müşteri vazgeçti' },
      { id: 'b', name: 'Pilav', quantity: 2, version: 1, status: 'SENT', detail: [], changeNote: 'Adet 1 → 2 · Not: az tuzlu' },
    ] }],
  });
  try {
    render(<KdsPage />);
    const card = (await screen.findByRole('heading', { name: '#15 Teras 3' })).closest('#order')!;
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Küche'));
    for (const text of ['Lieferung', 'Izgara', 'Verspätet', '11:4', '/ 10 Min.', 'Kunde hat es sich anders überlegt', 'Menge 1 → 2 · Notiz: az tuzlu', 'Bestellnotiz', 'Acele', 'Alles fertig']) expect(card).toHaveTextContent(text);
    fireEvent.click(screen.getByRole('button', { name: /Benachrichtigungen \(1\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Zubereitungsliste' }));
    expect(document.body.textContent).not.toMatch(/Marş|Hazır|İptal|Zayi|Değişti|Bekle|bekliyor|Sırada|Tüm|Kapat|Zil/);
    expect(document.documentElement.lang).toBe('de');
    const calls = get.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(await screen.findByRole('heading', { name: 'Mutfak' })).toBeVisible();
    expect(card).toHaveTextContent('Adet 1 → 2 · Not: az tuzlu');
    expect(get.mock.calls.length).toBe(calls);
  } finally { localStorage.removeItem('ik.pos.language'); }
});

it('internetsiz yeniden açılan mutfak ekranı seçili dilde kalır', async () => {
  localStorage.setItem('ik.pos.language', 'de');
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const get = vi.spyOn(device, 'get').mockResolvedValue({ languages: ['tr', 'de'], bell: true, screens: [], stations: [], cursor: 1, counters: { active: 0, done: 0 }, heldCourses: [], notifications: [], orders: [] });
  try {
    const first = render(<KdsPage />);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Küche'));
    first.unmount();
    get.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<KdsPage />);
    await act(async () => {});
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Küche');
  } finally { localStorage.removeItem('ik.pos.language'); localStorage.removeItem('ik.kds.diller'); }
});
