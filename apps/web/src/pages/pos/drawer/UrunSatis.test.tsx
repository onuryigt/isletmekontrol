import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { setLanguage, type PanelLanguage } from '../../../i18n';
import { POS_LANGUAGES } from '../../../lib/posFloor';
import type { PosApi } from '../posApi';
import { translate } from '../terminalWords';
import { Drawer } from './Drawer';
import { RegisterReport } from './RegisterReport';
import { Report } from './Report';
import type { CourierList, CourierTotals, ProductList, ProductRow } from './ReportLists.types';
import type { State, Stats } from './types';

const from = '2026-01-02T02:00:00Z';
const to = '2026-01-03T02:00:00Z';
const timezone = 'Europe/Istanbul';
const unit = { currency: 'TRY', currencies: ['TRY'] };
const row = (over: Partial<ProductRow>): ProductRow => ({
  name: 'Ürün', unit: 'PIECE', quantity: 1, treatQuantity: 0, total: 0, returnedQuantity: 0, returnedTotal: 0, net: 0, options: [], ...over,
});
// Sunucunun gerçek yanıtı: indirim, servis, ikram, iade, tartılı ve ciro dışı kalemli bir gün.
const products: ProductList = {
  ...unit, pieces: 6, kg: 1.35,
  categories: [
    { name: 'Kahveler', pieces: 5, kg: 0, total: 54_055, returnedTotal: 8_055, net: 46_000, products: [
      row({ name: 'Latte', quantity: 3, treatQuantity: 1, total: 32_000, net: 32_000, options: [
        { group: 'Süt', name: 'Yulaf sütü', quantity: 2, total: 2_000 }, { group: 'Süt', name: 'Tarçın', quantity: 2, total: 0 },
        { group: null, name: 'Buzsuz', quantity: 1, total: null },
      ] }),
      row({ name: 'Mocha', quantity: 2, total: 22_055, returnedQuantity: 1, returnedTotal: 8_055, net: 14_000 }),
    ] },
    { name: 'Kuru yemiş', pieces: 0, kg: 1.35, total: 56_700, returnedTotal: 0, net: 56_700, products: [
      row({ name: 'Kuru kayısı', unit: 'KG', quantity: 1.35, treatQuantity: 0.25, total: 56_700, net: 56_700 }),
    ] },
    { name: 'Depozito', pieces: 1, kg: 0, total: 500, returnedTotal: 0, net: 500, products: [row({ name: 'Şişe', total: 500, net: 500 })] },
  ],
  reconcile: { items: 111_255, returned: 8_055, service: 10_320, nonRevenue: 500, revenue: 113_020, difference: 0 },
};
const money = (over: Partial<CourierTotals> = {}): CourierTotals => ({
  delivered: 0, failed: 0, active: 0, total: 0, cash: 0, card: 0, online: 0, returnedTotal: 0, cashOnHand: 0, cashHandedOver: 0, ...over,
});
const couriers: CourierList = {
  ...unit,
  totals: money({ delivered: 3, failed: 1, active: 2, total: 60_000, cash: 10_000, card: 20_000, online: 30_000, returnedTotal: 5_000, cashOnHand: 4_000, cashHandedOver: 6_000 }),
  rows: [
    { ...money({ delivered: 1, failed: 1, active: 2, total: 10_000, cash: 10_000, returnedTotal: 5_000, cashOnHand: 4_000, cashHandedOver: 6_000 }), kind: 'MEMBER', index: 1, name: 'Ahmet', averageMinutes: 17 },
    { ...money({ delivered: 1, total: 30_000, online: 30_000, cashOnHand: null, cashHandedOver: null }), kind: 'PLATFORM', index: 2, name: 'Platform kuryesi', averageMinutes: 0 },
    { ...money({ delivered: 1, total: 20_000, card: 20_000, cashOnHand: null, cashHandedOver: null }), kind: 'UNASSIGNED', index: 3, name: 'Kurye seçilmemiş', averageMinutes: null },
  ],
};
const stats = (over: Partial<Stats> = {}): Stats => ({
  ...unit, openCurrency: 'TRY', day: '2026-01-02', from, to, timezone, kg: 1.35, tableMinutes: null, open: [], average: 56_510,
  applied: { scope: 'branch', memberName: null, terminalName: null }, products, couriers,
  cards: [{ label: 'Toplam ciro', value: 113_020 }, { label: 'Açık masa tutarı', value: 0 }, { label: 'İptal ve iade tutarı', value: 8_055 }, { label: 'Ödeme tutarı', value: 121_075 }],
  categories: [], methods: [{ name: 'Nakit', quantity: 2, total: 121_075, percent: 100 }], staff: [], hours: [], platforms: [], channels: [], tables: [], covers: [], waste: [], reasons: [],
  coverHours: [], seating: [], staffDetail: [], operations: [], payments: [], ...over,
});
const state: State = {
  from, to, timezone, day: '2026-01-02', id: 'd', session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Görevli' }, closed: false, suggested: 0,
  canReport: true, canApprove: false, canOpenDrawer: true, control: { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 },
  people: [{ id: 'p1', name: 'Ali' }, { id: 'p2', name: 'Mine' }], terminals: [{ id: 't1', name: 'Bar' }], expenses: [], categories: [], denominations: [], timeline: [],
};
type Send = (path: string, body: Record<string, unknown>) => Promise<unknown>;
const queued: Send = async (_, body) => ({ clientRequestId: body.clientRequestId, status: 'PENDING', printerName: 'Kasa' });
function open(reply: (path: string) => Promise<unknown> = async () => stats(), send = queued) {
  const get = vi.fn((path: string) => reply(path));
  const post = vi.fn(send);
  const lock = vi.fn();
  const view = render(<RegisterReport api={{ drawer: { get, post } } as unknown as PosApi} state={state} memberId="u" lock={lock}/>);
  return { get, post, lock, view };
}
const tab = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const cells = (name: string) => within(screen.getByRole('rowheader', { name: new RegExp('^' + name) }).closest('tr')!).getAllByRole('cell').map(c => c.textContent);
const line = (label: string) => screen.getByText(label).parentElement!.textContent;
const dialog = () => screen.getByRole('dialog', { name: 'Raporu yazdır' });
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const checked = () => within(dialog()).getAllByRole('checkbox').map(c => (c as HTMLInputElement).checked);
async function printDialog() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Yazdır' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Yazdır' }));
  return waitFor(dialog);
}
const lost = () => new ApiError(0, 'Bağlantı yok');

afterEach(() => {
  vi.useRealTimers();
  // Belirsiz baskı sekme deposunda durur; bir denemeden öbürüne geçmesin.
  sessionStorage.clear();
});

describe('ürün satış listesi', () => {
  it('kategori, adet, kilo, ikram, seçenek, iade ve ciroya geçiş sunucunun sayılarıdır', async () => {
    open();
    await screen.findByRole('button', { name: 'Ürünler' });
    tab('Ürünler');
    expect(cells('Latte')).toEqual(['3 adet', '—', '₺320,00', '₺320,00']);
    expect(cells('Mocha')).toEqual(['2 adet', '1 adet₺80,55', '₺220,55', '₺140,00']);
    expect(cells('Kuru kayısı')).toEqual(['1,35 kg', '—', '₺567,00', '₺567,00']);
    expect(screen.getByText('İkram · 1 adet')).toBeVisible();
    expect(screen.getByText('İkram · 0,25 kg')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Kahveler' }).parentElement).toHaveTextContent('Kahveler5 adet · 0 kg₺460,00');
    const latte = screen.getByRole('rowheader', { name: /^Latte/ });
    expect(latte).toHaveTextContent('+ 2 × Süt · Yulaf sütü · ₺20,00');
    // Ücretsiz seçenek sıfır yazar, bilinmeyen tutar yazmaz.
    expect(latte).toHaveTextContent('+ 2 × Süt · Tarçın · ₺0,00');
    expect(latte).toHaveTextContent('+ 1 × Buzsuz · —');
    expect(['Ürün satışı', '− İade', '+ Servis ücreti', '− Ciro dışı', 'Ciro'].map(line))
      .toEqual(['Ürün satışı₺1.112,55', '− İade₺80,55', '+ Servis ücreti₺103,20', '− Ciro dışı₺5,00', 'Ciro₺1.130,20']);
    expect(screen.queryByText(/arasında fark var/)).toBeNull();
  });

  it.each([[-1_250, '-₺12,50'], [1, '₺0,01']])('ciro farkı %i kuruş olsa da uyarı ve tutar görünür', (difference, text) => {
    render(<Report panel data={stats({ products: { ...products, reconcile: { ...products.reconcile, difference } } })}/>);
    tab('Ürünler');
    expect(screen.getByRole('alert')).toHaveTextContent('arasında fark var');
    expect(screen.getByRole('alert')).toHaveTextContent(text);
  });

  it('kategori ve arama birlikte süzer, ciroya geçiş bütün listede kalır', () => {
    render(<Report panel data={stats()}/>);
    tab('Ürünler');
    tab('Kahveler');
    expect(screen.queryByRole('rowheader', { name: /Kuru kayısı/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Ürün ara'), { target: { value: ' MOCHA ' } });
    expect(screen.getAllByRole('rowheader')).toHaveLength(1);
    // Aramada kategorinin toplamı görünen satırların toplamı sanılmasın.
    expect(screen.getByRole('heading', { name: 'Kahveler' }).parentElement!.textContent).toBe('Kahveler');
    expect(line('Ciro')).toBe('Ciro₺1.130,20');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.change(screen.getByLabelText('Ürün ara'), { target: { value: 'yok böyle' } });
    expect(screen.getByRole('status')).toHaveTextContent('Bu ada uyan ürün yok.');
    fireEvent.change(screen.getByLabelText('Ürün ara'), { target: { value: '' } });
    expect(screen.queryByText(/Yulaf sütü/)).toBeNull();
  });

  it('boş dönemde boş durum ve sıfır ciro yazar, kurye sekmesi açılmaz', () => {
    const reconcile = { items: 0, returned: 0, service: 0, nonRevenue: 0, revenue: 0, difference: 0 };
    render(<Report panel data={stats({ products: { ...unit, pieces: 0, kg: 0, categories: [], reconcile }, couriers: { ...unit, rows: [], totals: money() } })}/>);
    expect(screen.queryByRole('button', { name: 'Kuryeler' })).toBeNull();
    tab('Ürünler');
    expect(screen.getByRole('status')).toHaveTextContent('Bu aralıkta ürün satışı yok.');
    expect(line('Ciro')).toBe('Ciro₺0,00');
  });

  it('kişi ya da vardiya görünümünde ortak fiş notu vardır, şubede yoktur', () => {
    const note = /Ortak tahsil edilen fiş/;
    const { rerender } = render(<Report data={stats({ applied: { scope: 'shift', memberName: 'Mine', terminalName: null } })}/>);
    tab('Ürünler');
    expect(screen.getByText(note)).toBeVisible();
    expect(screen.getByText('Vardiyam · Mine')).toBeVisible();
    rerender(<Report data={stats({ applied: { scope: 'branch', memberName: null, terminalName: 'Bar' } })}/>);
    expect(screen.queryByText(note)).toBeNull();
    expect(screen.getByText('Şube · Bar')).toBeVisible();
  });
});

describe('kurye özeti', () => {
  it('her sütun kendi tutarını taşır; bilinmeyen nakit ve süre sıfır yazılmaz', () => {
    render(<Report panel data={stats()}/>);
    tab('Kuryeler');
    expect(cells('Ahmet')).toEqual(['1', '₺100,00', '₺0,00', '₺0,00', '₺100,00', '₺50,00', '17 dk', '₺40,00', '₺60,00']);
    expect(cells('Platform kuryesi')).toEqual(['1', '₺0,00', '₺0,00', '₺300,00', '₺300,00', '₺0,00', '0 dk', '—', '—']);
    expect(cells('Kurye seçilmemiş')).toEqual(['1', '₺0,00', '₺200,00', '₺0,00', '₺200,00', '₺0,00', '—', '—', '—']);
    expect(cells('Toplam')).toEqual(['3', '₺100,00', '₺200,00', '₺300,00', '₺600,00', '₺50,00', '—', '₺40,00', '₺60,00']);
    expect(screen.getByRole('rowheader', { name: /^Ahmet/ })).toHaveTextContent('1 teslim edilemedi · 2 yolda');
  });

  it('terminal süzgecinde eldeki ve devredilen nakit yazılmaz', () => {
    render(<Report data={stats({ applied: { scope: 'branch', memberName: null, terminalName: 'Bar' } })}/>);
    tab('Kuryeler');
    expect(cells('Ahmet')!.slice(-2)).toEqual(['—', '—']);
    expect(cells('Toplam')!.slice(-2)).toEqual(['—', '—']);
  });
});

describe('para birimi', () => {
  const blank = { total: null, cash: null, card: null, online: null, returnedTotal: null, cashOnHand: null, cashHandedOver: null };
  const none = { items: null, returned: null, service: null, nonRevenue: null, revenue: null, difference: null };
  const both = { currency: null, currencies: ['EUR', 'TRY'] };
  const mixedProducts: ProductList = { ...both, pieces: 5, kg: 0, reconcile: none, categories: [{ name: 'Kahveler', pieces: 5, kg: 0, total: null, returnedTotal: null, net: null,
    products: [row({ name: 'Espresso', quantity: 5, returnedQuantity: 1, treatQuantity: 1, total: null, returnedTotal: null, net: null, options: [{ group: null, name: 'Çift', quantity: 2, total: null }] })] }] };
  const mixedCouriers: CourierList = { ...both, totals: { ...money({ delivered: 2 }), ...blank },
    rows: [{ ...money({ delivered: 2 }), ...blank, kind: 'MEMBER', index: 1, name: 'Ahmet', averageMinutes: 9 }] };

  it('avro listede her tutar avrodur', () => {
    const euro = { currency: 'EUR', currencies: ['EUR'] };
    const { container } = render(<Report panel data={stats({ ...euro, openCurrency: 'EUR', products: { ...products, ...euro }, couriers: { ...couriers, ...euro } })}/>);
    for (const name of ['Ürünler', 'Kuryeler', 'Özet']) {
      tab(name);
      expect(container.textContent).toContain('€');
      expect(container.textContent).not.toMatch(/₺|TRY/);
    }
  });

  it('karışık dönemde toplanmış ya da null tutar sıfır görünmez, adetler kalır', () => {
    const { container } = render(<Report panel data={stats({ ...both, products: mixedProducts, couriers: mixedCouriers })}/>);
    expect(container).toHaveTextContent('Birden çok para birimi. Toplam hesaplanmadı.');
    // Kökteki toplamlar karışık birimde de sayı gelir.
    expect(container.textContent).not.toMatch(/1\.130,20|1\.210,75|80,55/);
    tab('Ürünler');
    // Para sütunları karışık dönemde hiç çizilmez; adetler durur.
    expect(cells('Espresso')).toEqual(['5 adet', '1 adet']);
    expect(screen.getByText('İkram · 1 adet')).toBeVisible();
    expect(container.textContent).not.toMatch(/₺|€|0,00|NaN/);
    tab('Kuryeler');
    expect(cells('Ahmet')![0]).toBe('2');
    expect(cells('Ahmet')).toContain('9 dk');
    expect(container.textContent).not.toMatch(/₺|€|0,00|NaN/);
  });

  it('ürünler lira, kurye nakdi avro olunca iki liste kendi biriminde yazılır', () => {
    const { container } = render(<Report panel data={stats({ couriers: { ...couriers, currency: 'EUR', currencies: ['EUR'] } })}/>);
    tab('Kuryeler');
    expect(cells('Ahmet')![1]).toBe('€100,00');
    expect(container).not.toHaveTextContent('₺');
    tab('Ürünler');
    expect(cells('Latte')![2]).toBe('₺320,00');
    expect(container).not.toHaveTextContent('€');
  });

  it.each([['null', mixedCouriers], ['sayı', { ...couriers, ...both, totals: money({ delivered: 2, total: 60_000, cash: 60_000, cashOnHand: 60_000 }) }]])('kurye listesi karışık (tutarlar %s), ciro tek birim olunca yalnız kurye tutarları gizlenir', (_, list) => {
    render(<Report panel data={stats({ couriers: list })}/>);
    expect(screen.getByText('₺1.130,20')).toBeVisible();
    tab('Kuryeler');
    expect(cells('Toplam')![0]).toBe('2');
    expect(cells('Toplam')!.join(' ')).not.toMatch(/₺|€|\d,\d/);
    tab('Ürünler');
    expect(line('Ciro')).toBe('Ciro₺1.130,20');
  });
});

describe('eski sunucu', () => {
  it('listeler gelmiyorsa bölümler görünmez, eski yazdırma yolu çalışır', async () => {
    const { get, post } = open(async () => stats({ products: undefined, couriers: undefined, applied: undefined }));
    expect(await screen.findByText('₺1.130,20')).toBeVisible();
    for (const name of ['Ürünler', 'Kuryeler', 'Özet']) expect(screen.queryByRole('button', { name })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Yazdır' }));
    expect(await screen.findByText('X raporu yazdırma kuyruğunda.')).toBeVisible();
    expect(get.mock.calls.map(c => c[0])).toEqual(['/reports/x?scope=shift', '/reports/x?scope=shift&print=yes']);
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

const pick = async (label: string, option: string) => {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
};

describe('süzgeç', () => {
  it('değişen süzgeç uygulanana kadar rapora ve fişe karışmaz', async () => {
    const { get, post } = open();
    await screen.findByText('₺1.130,20');
    expect(screen.queryByText(/son sonuca göre/)).toBeNull();
    await pick('Personel', 'Ali');
    expect(screen.getByText('Fiş, ekrandaki son sonuca göre basılır.')).toBeVisible();
    expect(get).toHaveBeenCalledTimes(1);
    await printDialog();
    fireEvent.click(inDialog('Yazdır'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toEqual({ scope: 'shift', clientRequestId: expect.any(String), sections: ['SUMMARY'], language: 'tr', categories: [], options: false });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await pick('Terminal', 'Bar');
    fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    const query = { scope: 'branch', from: '2026-01-02T05:00', to: '2026-01-03T05:00', memberId: 'p1', terminalId: 't1' };
    expect(Object.fromEntries(new URLSearchParams(get.mock.calls[1][0].split('?')[1]))).toEqual(query);
    await printDialog();
    expect(screen.queryByText(/son sonuca göre/)).toBeNull();
    fireEvent.click(inDialog('Yazdır'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1]).toMatchObject(query);
  });

  it('yeni sorgu sürerken eski rapor ve yazdırma düğmesi görünmez, geç yanıt yeni raporu ezmez', async () => {
    const waiting: ((value: Stats) => void)[] = [];
    const { get, view } = open(() => new Promise(done => { waiting.push(done as (value: Stats) => void); }));
    await act(async () => waiting[0](stats()));
    expect(screen.getByText('₺1.130,20')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
    expect(screen.queryByText('₺1.130,20')).toBeNull();
    expect(screen.getByRole('button', { name: 'Yazdır' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Vardiyam' })).toBeDisabled();
    // Kasiyer değişince ekran yeniden kurulur; eski kişinin geç yanıtı yeni ekrana düşmez.
    const api = { drawer: { get, post: vi.fn() } } as unknown as PosApi;
    view.rerender(<RegisterReport key="yeni" api={api} state={state} lock={vi.fn()}/>);
    await act(async () => waiting[2](stats({ applied: { scope: 'shift', memberName: 'Mine', terminalName: null } })));
    await act(async () => waiting[1](stats({ applied: { scope: 'branch', memberName: 'Ali', terminalName: null } })));
    expect(screen.getByText('Vardiyam · Mine')).toBeVisible();
    expect(screen.queryByText(/Ali/)).toBeNull();
  });

  it('sorgu hata verince eski rapor kalmaz, yenileme aynı süzgeci sorar', async () => {
    let fail = false;
    const { get, lock } = open(async () => { if (fail) throw new ApiError(400, 'Geçerli bir tarih aralığı seçin'); return stats(); });
    await screen.findByText('₺1.130,20');
    fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Geçerli bir tarih aralığı seçin');
    expect(screen.queryByText('₺1.130,20')).toBeNull();
    fail = false;
    // Uygulanmamış tarih yenilemeye karışmaz.
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-01-01T05:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    expect(await screen.findByText('₺1.130,20')).toBeVisible();
    expect(get.mock.calls[2]).toEqual(get.mock.calls[1]);
    expect(lock).not.toHaveBeenCalled();
  });
});

describe('fiş penceresi', () => {
  it('yanıt kaybolunca aynı numara ve gövdeyle yeniden dener; araya giren seçim karışmaz', async () => {
    let n = 0;
    const { post } = open(undefined, (path, body) => n++ ? queued(path, body) : Promise.reject(lost()));
    await screen.findByRole('button', { name: 'Ürünler' });
    tab('Ürünler');
    tab('Kahveler');
    fireEvent.click(screen.getByRole('switch'));
    await printDialog();
    expect(checked()).toEqual([false, true, false, false]);
    fireEvent.click(within(dialog()).getByLabelText('Özet'));
    fireEvent.click(inDialog('Yazdır'));
    expect(await within(dialog()).findByText(/Baskı sonucu alınamadı/)).toBeVisible();
    expect(checked()).toEqual([true, true, false, false]);
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Tümü' }));
    fireEvent.click(screen.getByRole('switch'));
    await printDialog();
    expect(checked()).toEqual([true, true, false, false]);
    expect(inDialog('Kahveler')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(inDialog('Yeniden dene'));
    expect(await screen.findByText('Rapor Kasa yazıcısına gönderildi.')).toBeVisible();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(post.mock.calls[0][1]).toMatchObject({ sections: ['PRODUCTS', 'SUMMARY'], categories: ['Kahveler'], options: false });
  });

  it('çift dokunuş tek istek yollar, sonraki baskı yeni numara alır', async () => {
    let done = (): void => undefined;
    const { post } = open(undefined, (path, body) => new Promise(ok => { done = () => ok(queued(path, body)); }));
    await printDialog();
    const button = inDialog('Yazdır');
    fireEvent.click(button);
    fireEvent.click(button);
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => done());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await printDialog();
    fireEvent.click(inDialog('Yazdır'));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1].clientRequestId).not.toBe(post.mock.calls[0][1].clientRequestId);
  });

  it.each([
    [422, 'POS_REPORT_TOO_LONG', 'Liste bir fiş için çok uzun (734 satır, en çok 600). Kategori seçin ya da seçenekleri kapatın.'],
    [400, 'POS_NO_BILL_PRINTER', 'Şubede varsayılan (adisyon) yazıcısı yok.'],
    [422, 'POS_REPORT_EMPTY', 'Bu aralıkta yazdırılacak kayıt yok.'],
  ])('sunucu %i %s ile reddederse neden görünür, seçim kalır ve yeni istek yeni numara alır', async (status, code, message) => {
    const { post } = open(undefined, () => Promise.reject(new ApiError(status, message, code)));
    await screen.findByRole('button', { name: 'Ürünler' });
    tab('Ürünler');
    await printDialog();
    fireEvent.click(inDialog('Yazdır'));
    expect(await within(dialog()).findByText(message)).toBeVisible();
    expect(within(dialog()).getByLabelText('Ürün listesi')).toBeChecked();
    fireEvent.click(inDialog('Kahveler'));
    fireEvent.click(inDialog('Yazdır'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1]).toMatchObject({ categories: ['Kahveler'], sections: ['PRODUCTS'] });
    expect(post.mock.calls[1][1].clientRequestId).not.toBe(post.mock.calls[0][1].clientRequestId);
    expect(screen.queryByText(/kuyruğunda|gönderildi/)).toBeNull();
  });

  it('bölüm seçilmeden ve 50 kategoriden çoğuyla istek gitmez', async () => {
    const many = { ...products, categories: Array.from({ length: 51 }, (_, i) => ({ ...products.categories[2], name: 'K' + i })) };
    const { post } = open(async () => stats({ products: many }));
    await printDialog();
    fireEvent.click(within(dialog()).getByLabelText('Özet'));
    expect(inDialog('Yazdır')).toBeDisabled();
    fireEvent.click(within(dialog()).getByLabelText('Ürün listesi'));
    for (const c of many.categories) fireEvent.click(inDialog(c.name));
    expect(within(dialog()).getByText(/En fazla 50 kategori/)).toBeVisible();
    expect(inDialog('Yazdır')).toBeDisabled();
    fireEvent.click(inDialog('K0'));
    expect(inDialog('Yazdır')).toBeEnabled();
    expect(post).not.toHaveBeenCalled();
  });

  it('kuyruk yanıtı basıldı sayılmaz; durum yoklamayla basıldı ya da hata olur', async () => {
    vi.useFakeTimers();
    let status = 'DISPATCHED';
    open(async path => path.startsWith('/print/requests/')
      ? { clientRequestId: decodeURIComponent(path.split('/').pop()!), status, error: status === 'FAILED' ? 'Kâğıt bitti.' : null, noBridge: false } : stats());
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    fireEvent.click(screen.getByRole('button', { name: 'Yazdır' }));
    await act(async () => { fireEvent.click(inDialog('Yazdır')); await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText('Rapor Kasa yazıcısına gönderildi.')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(screen.queryByText('Rapor yazdırıldı.')).toBeNull();
    status = 'FAILED';
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(screen.getByText('Kâğıt bitti.')).toBeInTheDocument();
  });
});

describe('yetki', () => {
  it.each([[403, 0], [401, 1]])('baskıda %i gelince rapor ekrandan kalkar', async (status, locks) => {
    const { lock } = open(undefined, () => Promise.reject(new ApiError(status, 'Bu işlem için yetkiniz yok.')));
    await printDialog();
    fireEvent.click(inDialog('Yazdır'));
    expect(await screen.findByText('Bu işlem için yetkiniz yok.')).toBeVisible();
    expect(screen.queryByText('₺1.130,20')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(lock).toHaveBeenCalledTimes(locks);
  });

  it('süzerken yetki gidince önceki tutarlar kalmaz', async () => {
    let denied = false;
    open(async () => { if (denied) throw new ApiError(403, 'Bu işlem için yetkiniz yok.'); return stats(); });
    await screen.findByText('₺1.130,20');
    denied = true;
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('yetkiniz yok');
    expect(screen.queryByText('₺1.130,20')).toBeNull();
    expect(screen.getByRole('button', { name: 'Yazdır' })).toBeDisabled();
  });
});

describe('diller', () => {
  // Fişteki ve listedeki veri adları çevrilmez; kalan metinde Türkçe kaynak görülmez.
  const source = /Ürün satış|Açık adisyonlar|Seçenekleri göster|Bütün liste|Servis ücreti|Ciro dışı|Kurye özeti|Teslimat|Çevrimiçi|Ortalama süre|Eldeki nakit|Devredilen|teslim edilemedi|yolda|Kurye seçilmemiş|Platform kuryesi|İkram|arasında fark/;
  it.each<PanelLanguage>(['en', 'ar', 'de', 'ru', 'fr', 'es'])('panel %s dilinde listeler çevrilir', async language => {
    await setLanguage(language, { remember: false });
    const { container } = render(<Report panel data={stats({ products: { ...products, reconcile: { ...products.reconcile, difference: 5 } } })}/>);
    const list = container.querySelectorAll('[aria-pressed]');
    fireEvent.click(list[0]);
    expect(container.querySelectorAll('table')).toHaveLength(3);
    expect(container.textContent).not.toMatch(source);
    fireEvent.click(container.querySelectorAll('[aria-pressed]')[2]);
    expect(container.querySelectorAll('tfoot')).toHaveLength(1);
    expect(container.textContent).not.toMatch(source);
  });

  it.each(POS_LANGUAGES.filter(l => l !== 'tr'))('kasa %s dilinde liste ve pencere çevrilir, fişe o dil gider', async language => {
    localStorage.setItem('ik.pos.language', language);
    const { post, view } = open();
    await waitFor(() => expect(view.container.querySelectorAll('[aria-pressed]').length).toBeGreaterThan(2));
    fireEvent.click(view.container.querySelectorAll('[aria-pressed]')[0]);
    expect(view.container.textContent).not.toMatch(source);
    fireEvent.click(view.container.querySelectorAll('[aria-pressed]')[2]);
    expect(view.container.textContent).not.toMatch(source);
    fireEvent.click(screen.getByRole('button', { name: translate(language, 'Yazdır', 'Print') }));
    const box = await screen.findByRole('dialog');
    expect(box.textContent).not.toMatch(/Raporu yazdır|Tutarlar|Vazgeç|Özet/);
    fireEvent.click([...box.querySelectorAll('button')].pop()!);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toMatchObject({ language, sections: ['COURIERS'] });
  });
});

describe('birden çok para birimi: her tutar kendi biriminde', () => {
  // Sunucu sözleşmesindeki alanlar; ekranın türlerinde henüz yok.
  const contract = (over: object) => stats(over as Partial<Stats>);
  const totals = [{ currency: 'EUR', total: 24_000 }, { currency: 'TRY', total: 31_000 }];

  it('karışık dönemde birim başına ciro görünür (currencyTotals)', () => {
    render(<Report panel data={contract({ currency: null, currencies: ['EUR', 'TRY'], currencyTotals: totals })}/>);
    expect(screen.getByText(/€240,00/)).toBeVisible();
    expect(screen.getByText(/₺310,00/)).toBeVisible();
  });

  it('karışık ürün listesinde birim başına ciroya geçiş görünür (products.currencyTotals)', () => {
    const part = { items: 0, returned: 0, service: 0, nonRevenue: 0, difference: 0 };
    render(<Report panel data={contract({ products: { ...products, currency: null, currencies: ['EUR', 'TRY'], currencyTotals: [
      { ...part, currency: 'EUR', net: 11_100, items: 11_100, revenue: 11_100 }, { ...part, currency: 'TRY', net: 22_200, items: 22_200, revenue: 22_200 },
    ] } })}/>);
    tab('Ürünler');
    expect(screen.getAllByText(/€111,00/)[0]).toBeVisible();
    expect(screen.getAllByText(/₺222,00/)[0]).toBeVisible();
  });

  it('karışık kurye özetinde birim başına toplam görünür (couriers.totals.currencyTotals)', () => {
    const part = { card: 0, online: 0, returnedTotal: 0, cashHandedOver: 0 };
    render(<Report panel data={contract({ couriers: { ...couriers, currency: null, currencies: ['EUR', 'TRY'], totals: { ...couriers.totals, currencyTotals: [
      { ...part, currency: 'EUR', total: 11_100, cash: 11_100, cashOnHand: 11_100 }, { ...part, currency: 'TRY', total: 22_200, cash: 22_200, cashOnHand: 22_200 },
    ] } } })}/>);
    tab('Kuryeler');
    expect(screen.getAllByText(/€111,00/)[0]).toBeVisible();
    expect(screen.getAllByText(/₺222,00/)[0]).toBeVisible();
  });

  // Gerçek sunucu: ciro €140, açık lira adisyonuna ₺50 parça ödeme, ₺70 ürün iptali.
  const paid = () => contract({
    currency: 'EUR', currencies: ['EUR'], openCurrency: 'TRY', paymentCurrencies: ['EUR', 'TRY'], voidCurrencies: ['TRY'],
    cards: [{ label: 'Toplam ciro', value: 14_000 }, { label: 'Açık masa tutarı', value: 2_000 }, { label: 'Ödeme tutarı', value: 19_000 }, { label: 'İptal ve iade tutarı', value: 7_000 }],
    methods: [{ name: 'Kredi kartı', quantity: 2, total: 19_000, percent: 100 }],
    operations: [{ type: 'VOID_LINE', staff: 'Ali', name: 'Espresso', reason: 'Yanlış giriş', quantity: 1, total: 7_000, cost: null }],
  });

  it('iki birimde ödeme varken toplanmış ödeme tutarı yazılmaz (paymentCurrencies)', () => {
    const { container } = render(<Report panel data={paid()}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Ödeme türleri' }));
    expect(container).not.toHaveTextContent('190,00');
  });

  it('iptal tutarı kendi biriminde yazılır (voidCurrencies)', () => {
    const { container } = render(<Report panel data={paid()}/>);
    expect(container).not.toHaveTextContent('€70,00');
    expect(container).toHaveTextContent('₺70,00');
  });

  it('rapor karışıkken tek birimli kurye listesi kendi tutarlarını gösterir', () => {
    render(<Report panel data={contract({ currency: null, currencies: ['EUR', 'TRY'], currencyTotals: totals })}/>);
    tab('Kuryeler');
    expect(cells('Ahmet')![1]).toBe('₺100,00');
  });
});

describe('sonucu belirsiz baskı', () => {
  /** Verilen yanıtları sırayla kullanır, bitince her isteği kuyruğa alır. */
  const replies = (...list: Send[]): Send => (path, body) => (list.shift() ?? queued)(path, body);
  const reject = (e: unknown): Send => () => Promise.reject(e);
  const unsure = /Baskı sonucu alınamadı/;
  const escape = async () => {
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Raporu yazdır' })).toBeNull());
  };
  const press = async (post: ReturnType<typeof open>['post'], name: string) => {
    const n = post.mock.calls.length;
    fireEvent.click(inDialog(name));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(n + 1));
    return post.mock.calls[n];
  };
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Raporu yazdır' })).toBeNull());
  /** Yeniden deneme biter, bilerek istenen sonraki baskı yeni bir iştir. */
  const next = async (post: ReturnType<typeof open>['post']) => {
    await closed();
    await printDialog();
    const call = await press(post, 'Yazdır');
    await closed();
    return call;
  };

  it('rapor yenilenince de aynı numarayla yeniden denenir', async () => {
    let n = 0;
    const { post } = open(undefined, (path, body) => n++ ? queued(path, body) : Promise.reject(lost()));
    await printDialog();
    fireEvent.click(inDialog('Yazdır'));
    await within(dialog()).findByText(/Baskı sonucu alınamadı/);
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await printDialog();
    fireEvent.click(within(dialog()).getAllByRole('button').pop()!);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1].clientRequestId).toBe(post.mock.calls[0][1].clientRequestId);
  });

  it('yeniden deneme 429 alınca numara kaybolmaz', async () => {
    let n = 0;
    const { post } = open(undefined, async (path, body) => {
      n++;
      if (n < 3) throw n === 1 ? lost() : new ApiError(429, 'Çok fazla istek');
      return queued(path, body);
    });
    await printDialog();
    fireEvent.click(inDialog('Yazdır'));
    await within(dialog()).findByText(/Baskı sonucu alınamadı/);
    fireEvent.click(inDialog('Yeniden dene'));
    await within(dialog()).findByText(/Çok fazla istek/);
    fireEvent.click(within(dialog()).getAllByRole('button').pop()!);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(post.mock.calls[2][1].clientRequestId).toBe(post.mock.calls[0][1].clientRequestId);
  });

  it.each<[string, Send]>([
    ['bağlantı kopması', reject(lost())],
    ['408', reject(new ApiError(408, 'Süre doldu'))],
    ['429', reject(new ApiError(429, 'Çok fazla istek'))],
    ['500', reject(new ApiError(500, 'Sorun var'))],
    ['502', reject(new ApiError(502, 'Yanıt yok'))],
    ['yarım gövde', reject(new SyntaxError('Unexpected end of JSON input'))],
    ['boş gövde', async () => undefined],
    ['durumsuz yanıt', async (_, body) => ({ clientRequestId: body.clientRequestId })],
    ['başka işin yanıtı', async () => ({ clientRequestId: 'baska', status: 'PRINTED' })],
  ])('%s: iki kez olsa da numara ve gövde aynı kalır, sonraki baskı yeni numara alır', async (_, reply) => {
    const { post } = open(undefined, replies(reply, reply));
    await printDialog();
    const first = await press(post, 'Yazdır');
    for (let i = 0; i < 2; i++) {
      await waitFor(() => expect(inDialog('Yeniden dene')).toBeEnabled());
      expect(within(dialog()).getAllByRole('alert')).toHaveLength(1);
      expect(screen.queryByText(/kuyruğunda|gönderildi|yazdırıldı\./)).toBeNull();
      await escape();
      fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
      await printDialog();
      expect(await press(post, 'Yeniden dene')).toEqual(first);
    }
    const again = await next(post);
    expect(again[1].clientRequestId).not.toBe(first[1].clientRequestId);
    expect({ ...again[1], clientRequestId: '' }).toEqual({ ...first[1], clientRequestId: '' });
  });

  it('süzgeç, sekme, kategori ve seçenek değişse de ilk gövde gider; sonraki baskı ekrandaki raporundur', async () => {
    const { post, get } = open(undefined, replies(reject(lost())));
    await screen.findByText('₺1.130,20');
    tab('Ürünler');
    tab('Kahveler');
    await printDialog();
    const first = await press(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    await escape();
    tab('Kahveler');
    tab('Depozito');
    fireEvent.click(screen.getByRole('switch'));
    tab('Kuryeler');
    await pick('Personel', 'Mine');
    await pick('Terminal', 'Bar');
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2025-12-30T05:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await printDialog();
    expect(post).toHaveBeenCalledTimes(1);
    // Pencere ekrandaki raporu değil bekleyen işi anlatır ve değiştirtmez.
    expect(within(dialog()).getByText('Vardiyam · Kahveler')).toBeVisible();
    expect(checked()).toEqual([false, true, false, true]);
    expect(within(dialog()).getByRole('group', { name: 'Kategoriler' }).closest('fieldset')).toBeDisabled();
    expect(await press(post, 'Yeniden dene')).toEqual(first);
    expect(first[1]).toMatchObject({ scope: 'shift', sections: ['PRODUCTS'], categories: ['Kahveler'], options: true });
    expect(first[1]).not.toHaveProperty('memberId');
    const again = await next(post);
    expect(again[1]).toMatchObject({ scope: 'branch', memberId: 'p2', terminalId: 't1', from: '2025-12-30T05:00', sections: ['COURIERS'], categories: [], options: false });
    expect(again[1].clientRequestId).not.toBe(first[1].clientRequestId);
  });

  it('şube raporunun bekleyen işi vardiya raporuna karışmaz', async () => {
    const { post, get } = open(undefined, replies(reject(lost())));
    await screen.findByText('₺1.130,20');
    await pick('Terminal', 'Bar');
    fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
    await printDialog();
    const first = await press(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    await escape();
    fireEvent.click(screen.getByRole('button', { name: 'Vardiyam' }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    await printDialog();
    expect(within(dialog()).getByText('Şube · 2026-01-02 05:00 · 2026-01-03 05:00')).toBeVisible();
    expect(await press(post, 'Yeniden dene')).toEqual(first);
    const again = await next(post);
    expect(again[1]).toEqual({ scope: 'shift', clientRequestId: expect.any(String), sections: ['SUMMARY'], language: 'tr', categories: [], options: false });
    expect(again[1].clientRequestId).not.toBe(first[1].clientRequestId);
  });

  it.each([400, 409, 422])('yeniden denemede kesin %i gelince eski iş bırakılır, yeni istek yeni numara alır', async status => {
    const { post } = open(undefined, replies(reject(lost()), reject(new ApiError(status, 'Yazdırılamaz.'))));
    await printDialog();
    const first = await press(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    expect(await press(post, 'Yeniden dene')).toEqual(first);
    expect(await within(dialog()).findByText('Yazdırılamaz.')).toBeVisible();
    expect(within(dialog()).queryByText(unsure)).toBeNull();
    const again = await press(post, 'Yazdır');
    expect(again[1].clientRequestId).not.toBe(first[1].clientRequestId);
  });

  it.each([['PRINTED', 'Rapor yazdırıldı.'], ['DISPATCHED', 'Rapor Kasa yazıcısına gönderildi.'], ['FAILED', 'Kâğıt bitti.']])('sunucu iş zaten var (%s) derse onun durumu yazılır, sonraki baskı yenidir', async (status, message) => {
    const { post } = open(undefined, replies(reject(lost()), async (_, body) => ({
      clientRequestId: body.clientRequestId, jobId: 'is', status, duplicate: true, printerName: 'Kasa', error: status === 'FAILED' ? 'Kâğıt bitti.' : null,
    })));
    await printDialog();
    const first = await press(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    expect(await press(post, 'Yeniden dene')).toEqual(first);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect((await next(post))[1].clientRequestId).not.toBe(first[1].clientRequestId);
  });

  it('yeniden denemeye çift dokunuş tek istek yollar', async () => {
    let done = (): void => undefined;
    const { post } = open(undefined, replies(reject(lost()), (path, body) => new Promise(ok => { done = () => ok(queued(path, body)); })));
    await printDialog();
    await press(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    const button = inDialog('Yeniden dene');
    // İki dokunuş, düğme kilitli çizilmeden aynı anda gelir.
    act(() => { button.click(); button.click(); });
    // İstek sürerken pencere kapanmaz.
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(post).toHaveBeenCalledTimes(2);
    expect(inDialog('Vazgeç')).toBeDisabled();
    await act(async () => done());
    await closed();
  });

  it('Vazgeç bekleyen işi bırakır, sonraki baskı ekrandaki seçimle yeni iştir', async () => {
    const { post } = open(undefined, replies(reject(lost())));
    await printDialog();
    const first = await press(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    fireEvent.click(inDialog('Vazgeç'));
    await closed();
    tab('Kuryeler');
    const again = await next(post);
    expect(post).toHaveBeenCalledTimes(2);
    expect(again[1].sections).toEqual(['COURIERS']);
    expect(again[1].clientRequestId).not.toBe(first[1].clientRequestId);
  });

  it.each([['başka kasiyer girince', 'u2', 'd'], ['başka iş günü açılınca', 'u', 'd2']])('%s önceki bekleyen iş görünmez ve gönderilmez', async (_, member, day) => {
    let id = 'd';
    const post = vi.fn(replies(reject(lost())));
    const get = vi.fn(async (path: string) => path === '/day-end' ? { ...state, id } : stats());
    const api = () => ({ drawer: { get, post } }) as unknown as PosApi;
    const drawer = (memberId: string) => <Drawer api={api()} memberId={memberId} initial="report" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>;
    const view = render(drawer('u'));
    await screen.findByText('₺1.130,20');
    await printDialog();
    const first = await press(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    await escape();
    id = day;
    view.rerender(drawer(member));
    await waitFor(() => expect(get.mock.calls.filter(c => c[0] !== '/day-end')).toHaveLength(2));
    await screen.findByText('₺1.130,20');
    await printDialog();
    expect(within(dialog()).queryByText(unsure)).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
    expect((await press(post, 'Yazdır'))[1].clientRequestId).not.toBe(first[1].clientRequestId);
  });

  it('ekran kapanıp açılınca kendiliğinden istek gitmez', async () => {
    const { post, view } = open(undefined, replies(reject(lost())));
    await printDialog();
    await press(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    view.unmount();
    const second = open(undefined, post);
    await printDialog();
    expect(post).toHaveBeenCalledTimes(1);
    expect(second.post).not.toHaveBeenCalled();
  });

  it('yenilemede ve süzgeçte sekme, kategori, arama ve seçenek kalır', async () => {
    const { get } = open();
    await screen.findByText('₺1.130,20');
    tab('Ürünler');
    tab('Kahveler');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.change(screen.getByLabelText('Ürün ara'), { target: { value: 'mocha' } });
    for (const [i, name] of ['Yenile', 'Filtrele'].entries()) {
      fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(get).toHaveBeenCalledTimes(i + 2));
      expect(await screen.findByLabelText('Ürün ara')).toHaveValue('mocha');
      expect(screen.getByRole('button', { name: 'Ürünler' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Kahveler' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('switch')).not.toBeChecked();
      expect(screen.getAllByRole('rowheader')).toHaveLength(1);
    }
  });
});

it('Kasa sekmesine gidip dönünce belirsiz baskı aynı numarayla sürer', async () => {
  let n = 0;
  const post = vi.fn<Send>((path, body) => n++ ? queued(path, body) : Promise.reject(lost()));
  const get = vi.fn(async (path: string) => path === '/day-end' ? state : stats());
  render(<Drawer api={{ drawer: { get, post } } as unknown as PosApi} memberId="u" initial="report" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>);
  await screen.findByText('₺1.130,20');
  await printDialog();
  fireEvent.click(inDialog('Yazdır'));
  await within(dialog()).findByText(/Baskı sonucu alınamadı/);
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Raporu yazdır' })).toBeNull());
  fireEvent.click(screen.getByRole('tab', { name: 'Kasa' }));
  fireEvent.click(screen.getByRole('tab', { name: 'X raporu' }));
  await screen.findByText('₺1.130,20');
  await printDialog();
  fireEvent.click(within(dialog()).getAllByRole('button').pop()!);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[1][1].clientRequestId).toBe(post.mock.calls[0][1].clientRequestId);
});

it('sayfa yenilenince belirsiz baskı aynı numarayla sürer', async () => {
  let n = 0;
  const { post, view } = open(undefined, (path, body) => n++ ? queued(path, body) : Promise.reject(lost()));
  await printDialog();
  fireEvent.click(inDialog('Yazdır'));
  await within(dialog()).findByText(/Baskı sonucu alınamadı/);
  view.unmount();
  open(undefined, post);
  await printDialog();
  fireEvent.click(within(dialog()).getAllByRole('button').pop()!);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[1][1].clientRequestId).toBe(post.mock.calls[0][1].clientRequestId);
});

it('seçili kategori yeni raporda yoksa liste boş sanılmaz', async () => {
  let only = false;
  open(async () => stats(only ? { products: { ...products, categories: products.categories.slice(1) } } : {}));
  await screen.findByText('₺1.130,20');
  tab('Ürünler');
  tab('Kahveler');
  only = true;
  fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
  await screen.findByText('Bütün liste');
  expect(screen.queryByText('Bu aralıkta ürün satışı yok.')).toBeNull();
});

it('bekleyen işin penceresi kimin ve hangi terminalin raporu olduğunu yazar', async () => {
  let n = 0;
  open(undefined, (path, body) => n++ ? queued(path, body) : Promise.reject(lost()));
  await screen.findByText('₺1.130,20');
  await pick('Personel', 'Ali');
  await pick('Terminal', 'Bar');
  fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
  await printDialog();
  fireEvent.click(inDialog('Yazdır'));
  await within(dialog()).findByText(/Baskı sonucu alınamadı/);
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await pick('Personel', 'Mine');
  fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
  await printDialog();
  expect(dialog()).toHaveTextContent('Ali');
  expect(dialog()).toHaveTextContent('Bar');
});

describe('bekleyen baskı sekme deposunda', () => {
  type Post = ReturnType<typeof open>['post'];
  const unsure = /Baskı sonucu alınamadı/;
  const prints = () => Object.keys(sessionStorage).filter(key => key.startsWith('pos.x-print.'));
  /** Yalnız ilk istek yanıtsız kalır; sunucu gerisini kuyruğa alır. */
  const once = () => {
    let n = 0;
    return vi.fn<Send>((path, body) => n++ ? queued(path, body) : Promise.reject(lost()));
  };
  function drawer(post: Post, over: Partial<State> = {}, member = 'u') {
    const get = vi.fn(async (path: string) => path === '/day-end' ? { ...state, ...over } : stats());
    const dismiss = vi.fn();
    const view = render(<Drawer api={{ drawer: { get, post } } as unknown as PosApi} memberId={member} initial="report" dismiss={dismiss} lock={vi.fn()} onDayEnd={vi.fn()}/>);
    return { get, dismiss, view };
  }
  const print = async (post: Post, name: string) => {
    const n = post.mock.calls.length;
    fireEvent.click(inDialog(name));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(n + 1));
    return post.mock.calls[n][1];
  };
  /** Baskı yanıtsız kalır ve ekran sökülür; depoda tek bekleyen iş durur. */
  const leave = async (post: Post) => {
    const { view } = drawer(post);
    await printDialog();
    const first = await print(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    view.unmount();
    expect(prints()).toHaveLength(1);
    return first;
  };
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Raporu yazdır' })).toBeNull());

  it('ilk istek beklerken yenilenirse uyarı çıkar, istek kendiliğinden gitmez ve aynı gövde gider', async () => {
    let n = 0;
    const post = vi.fn<Send>((path, body) => n++ ? queued(path, body) : new Promise(() => undefined));
    const first = open(undefined, post);
    await screen.findByText('₺1.130,20');
    tab('Ürünler');
    tab('Kahveler');
    await printDialog();
    const body = await print(post, 'Yazdır');
    first.view.unmount();
    open(undefined, post);
    await printDialog();
    expect(post).toHaveBeenCalledTimes(1);
    expect(within(dialog()).getByText(unsure)).toBeVisible();
    expect(within(dialog()).getByText('Vardiyam · Kahveler')).toBeVisible();
    expect(checked()).toEqual([false, true, false, true]);
    expect(await print(post, 'Yeniden dene')).toEqual(body);
    await closed();
    expect(prints()).toEqual([]);
  });

  it('kasa penceresi kapatılıp açılınca aynı numara ve gövdeyle sürer, sonraki baskı yeni numara alır', async () => {
    const post = once();
    const first = await leave(post);
    drawer(post);
    await printDialog();
    expect(post).toHaveBeenCalledTimes(1);
    expect(await print(post, 'Yeniden dene')).toEqual(first);
    await closed();
    await printDialog();
    expect((await print(post, 'Yazdır')).clientRequestId).not.toBe(first.clientRequestId);
  });

  it.each<[string, Partial<State>, string]>([
    ['başka kasiyer', {}, 'u2'],
    ['aynı kasada başka gün', { day: '2026-01-03' }, 'u'],
    ['aynı günde başka vardiya', { session: { ...state.session!, id: 's2' } }, 'u'],
    ['vardiyası kapanmış kasa', { session: null }, 'u'],
    ['başka şubenin kasası', { id: 'd2' }, 'u'],
  ])('yenilemeden sonra %s bekleyen işi görmez ve göndermez; asıl sahibi yine bulur', async (_, over, member) => {
    const post = once();
    const first = await leave(post);
    const other = drawer(post, over, member);
    await printDialog();
    expect(within(dialog()).queryByText(unsure)).toBeNull();
    const own = await print(post, 'Yazdır');
    expect(own.clientRequestId).not.toBe(first.clientRequestId);
    await closed();
    other.view.unmount();
    drawer(post);
    await printDialog();
    expect(await print(post, 'Yeniden dene')).toEqual(first);
  });

  it('depoda yalnız numara ve seçimler durur; tutar, ad, hata metni ve oturum yazılmaz', async () => {
    const post = once();
    open(undefined, post);
    await screen.findByText('₺1.130,20');
    tab('Ürünler');
    tab('Kahveler');
    await pick('Personel', 'Ali');
    await pick('Terminal', 'Bar');
    fireEvent.click(screen.getByRole('button', { name: 'Filtrele' }));
    await printDialog();
    const first = await print(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    expect(prints()).toEqual(['pos.x-print.["u","d","2026-01-02","s"]']);
    const raw = sessionStorage.getItem(prints()[0])!;
    expect(JSON.parse(raw)).toEqual(first);
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['categories', 'clientRequestId', 'from', 'language', 'memberId', 'options', 'scope', 'sections', 'terminalId', 'to']);
    expect(raw).not.toMatch(/Ali|Mine|Görevli|Bar|₺|TRY|total|cash|Bağlantı|token/);
    expect(JSON.stringify(localStorage)).not.toContain(String(first.clientRequestId));
  });

  it('ayrı sekme bekleyen işi görmez, çoğaltılmış sekme aynı numarayı kullanır', async () => {
    const post = once();
    const first = await leave(post);
    const [key] = prints();
    const copy = sessionStorage.getItem(key)!;
    // Yeni sekmenin deposu boştur.
    sessionStorage.clear();
    const fresh = open(undefined, post);
    await printDialog();
    expect(within(dialog()).queryByText(unsure)).toBeNull();
    fresh.view.unmount();
    // Çoğaltılan iki sekme de aynı işi yollar; sunucu ikinciyi eler.
    for (let i = 0; i < 2; i++) {
      sessionStorage.setItem(key, copy);
      const same = open(undefined, post);
      await printDialog();
      expect(await print(post, 'Yeniden dene')).toEqual(first);
      await closed();
      same.view.unmount();
    }
  });

  it.each(['getItem', 'setItem'] as const)('sekme deposu %s hatası verse de baskı çalışır ve Yenile sonrası numara korunur', async method => {
    const real = Storage.prototype[method] as (...args: string[]) => string | null;
    const spy = vi.spyOn(Storage.prototype, method).mockImplementation(function (this: Storage, ...args: string[]) {
      if (this === sessionStorage) throw new DOMException('kapalı', 'SecurityError');
      return real.apply(this, args) as never;
    });
    try {
      const post = once();
      open(undefined, post);
      await printDialog();
      const first = await print(post, 'Yazdır');
      await within(dialog()).findByText(unsure);
      fireEvent.keyDown(dialog(), { key: 'Escape' });
      await closed();
      fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
      await printDialog();
      expect(await print(post, 'Yeniden dene')).toEqual(first);
      expect(await screen.findByText('Rapor Kasa yazıcısına gönderildi.')).toBeVisible();
    } finally { spy.mockRestore(); }
  });

  it.each<[string, (job: Record<string, unknown>) => string]>([
    ['yarım JSON', () => '{"scope":'],
    ['null', () => 'null'],
    ['dizi', () => '[]'],
    ['çok uzun', job => JSON.stringify({ ...job, categories: ['x'.repeat(70_000)] })],
    ['bozuk numara', job => JSON.stringify({ ...job, clientRequestId: '1' })],
    ['bilinmeyen kapsam', job => JSON.stringify({ ...job, scope: 'all' })],
    ['bilinmeyen bölüm', job => JSON.stringify({ ...job, sections: ['CASH'] })],
    ['bölümsüz', job => JSON.stringify({ ...job, sections: [] })],
    ['bozuk kategori', job => JSON.stringify({ ...job, categories: [1] })],
    ['51 kategori', job => JSON.stringify({ ...job, categories: Array(51).fill('K') })],
    ['bilinmeyen dil', job => JSON.stringify({ ...job, language: 'xx' })],
    ['vardiya raporunda kişi süzgeci', job => JSON.stringify({ ...job, memberId: 'p1' })],
    ['metin olmayan tarih', job => JSON.stringify({ ...job, scope: 'branch', from: 5 })],
  ])('bozuk kayıt (%s) raporu düşürmez ve gönderilmez, yeni baskı çalışır', async (_, damage) => {
    const post = once();
    const first = await leave(post);
    sessionStorage.setItem(prints()[0], damage(first));
    open(undefined, post);
    await printDialog();
    expect(within(dialog()).queryByText(unsure)).toBeNull();
    const again = await print(post, 'Yazdır');
    expect(again).toEqual({ ...first, clientRequestId: expect.any(String) });
    expect(again.clientRequestId).not.toBe(first.clientRequestId);
    await closed();
    expect(prints()).toEqual([]);
  });

  it('kayda sonradan eklenen yabancı alan sunucuya gitmez', async () => {
    const post = once();
    const first = await leave(post);
    sessionStorage.setItem(prints()[0], JSON.stringify({ ...first, total: 113_020, staff: 'Ali' }));
    open(undefined, post);
    await printDialog();
    expect(await print(post, 'Yeniden dene')).toEqual(first);
  });

  it('sunucu işi çoktan bastıysa yenilemeden sonra onun sonucu yazılır, sonraki baskı yenidir', async () => {
    let n = 0;
    const post = vi.fn<Send>(async (path, body) => {
      n++;
      if (n === 1) throw lost();
      return n === 2 ? { clientRequestId: body.clientRequestId, jobId: 'is', status: 'PRINTED', duplicate: true, printerName: 'Kasa' } : queued(path, body);
    });
    const first = await leave(post);
    drawer(post);
    await printDialog();
    expect(await print(post, 'Yeniden dene')).toEqual(first);
    expect(await screen.findByText('Rapor yazdırıldı.')).toBeVisible();
    await closed();
    expect(prints()).toEqual([]);
    await printDialog();
    expect((await print(post, 'Yazdır')).clientRequestId).not.toBe(first.clientRequestId);
  });

  it('yenilemeden sonra Vazgeç işi kalıcı bırakır, yeni baskı yeni numara alır', async () => {
    const post = once();
    const first = await leave(post);
    const { view } = drawer(post);
    await printDialog();
    fireEvent.click(inDialog('Vazgeç'));
    await closed();
    expect(prints()).toEqual([]);
    view.unmount();
    drawer(post);
    await printDialog();
    expect(within(dialog()).queryByText(unsure)).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
    expect((await print(post, 'Yazdır')).clientRequestId).not.toBe(first.clientRequestId);
  });

  it('yenilemeden sonra kesin ret gelirse eski iş depoda kalmaz', async () => {
    let n = 0;
    const post = vi.fn<Send>(() => Promise.reject(n++ ? new ApiError(422, 'Yazdırılamaz.') : lost()));
    await leave(post);
    drawer(post);
    await printDialog();
    await print(post, 'Yeniden dene');
    expect(await within(dialog()).findByText('Yazdırılamaz.')).toBeVisible();
    expect(prints()).toEqual([]);
  });

  it('eski ekranın geç yanıtı yeni ekranda bekleyen başka işi silmez', async () => {
    let late = (): void => undefined;
    let n = 0;
    const post = vi.fn<Send>((path, body) => n++ ? Promise.reject(lost()) : new Promise(ok => { late = () => ok(queued(path, body)); }));
    const old = open(undefined, post);
    await printDialog();
    const first = await print(post, 'Yazdır');
    old.view.unmount();
    open(undefined, post);
    await printDialog();
    fireEvent.click(inDialog('Vazgeç'));
    await closed();
    await printDialog();
    const second = await print(post, 'Yazdır');
    await within(dialog()).findByText(unsure);
    await act(async () => late());
    expect(second.clientRequestId).not.toBe(first.clientRequestId);
    expect(JSON.parse(sessionStorage.getItem(prints()[0])!)).toEqual(second);
  });
});
