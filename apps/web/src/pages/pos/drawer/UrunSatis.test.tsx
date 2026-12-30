import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { setLanguage, type PanelLanguage } from '../../../i18n';
import { POS_LANGUAGES } from '../../../lib/posFloor';
import type { PosApi } from '../posApi';
import { LanguageScope } from '../terminalLanguage';
import { translate } from '../terminalWords';
import { Drawer } from './Drawer';
import { RegisterReport } from './RegisterReport';
import { Report, Result, ZReport } from './Report';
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
function open(reply: (path: string) => Promise<unknown> = async () => stats(), send = queued, config: State = state) {
  const get = vi.fn((path: string) => reply(path));
  const post = vi.fn(send);
  const lock = vi.fn();
  // Yeni diller panelden açılır: kasada hepsi açıkmış gibi.
  const view = render(<LanguageScope.Provider value={{ id: '', languages: [...POS_LANGUAGES] }}>
    <RegisterReport api={{ drawer: { get, post } } as unknown as PosApi} state={config} memberId="u" lock={lock}/>
  </LanguageScope.Provider>);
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

describe('salon ve yazıcı', () => {
  const config = { ...state, reportAreas: [{ id: 'a', name: 'Bahçe' }, { id: 'b', name: 'Teras' }],
    reportPrinters: [{ id: 'p', name: 'Kasa' }, { id: 'q', name: 'Üst kat' }] };

  it('son uygulanan salon ve seçilen yazıcı, bağlantı kopup ekran açılsa da aynı istekte kalır', async () => {
    const reply = async (path: string) => stats({ applied: { scope: 'branch', memberName: null, terminalName: null,
      areaName: path.includes('areaId=a') ? 'Bahçe' : null } });
    const first = open(reply, async () => { throw lost(); }, config);
    await screen.findByText('₺1.130,20');
    await pick('Salon', 'Bahçe');
    tab('Filtrele');
    await screen.findByText('Şube · Bahçe');
    expect(first.get.mock.calls.at(-1)![0]).toContain('areaId=a');
    await pick('Salon', 'Teras');
    await printDialog();
    await pick('Yazıcı', 'Üst kat');
    fireEvent.click(inDialog('Yazdır'));
    await waitFor(() => expect(first.post).toHaveBeenCalledTimes(1));
    const job = first.post.mock.calls[0][1];
    expect(job).toMatchObject({ areaId: 'a', printerId: 'q', scope: 'branch' });
    first.view.unmount();
    const second = open(reply, queued, config);
    await printDialog();
    expect(within(dialog()).getByText('Bahçe')).toBeVisible();
    expect(within(dialog()).getByText('Üst kat')).toBeVisible();
    fireEvent.click(inDialog('Yeniden dene'));
    await waitFor(() => expect(second.post.mock.calls[0][1]).toEqual(job));
  });

  it('tek yazıcı varsayılan olmasa da vardiya raporunda doğrudan kullanılır', async () => {
    const { post } = open(undefined, queued, { ...config, reportPrinters: [{ id: 'q', name: 'Üst kat', isDefault: false }] });
    await printDialog();
    expect(within(dialog()).queryByRole('combobox', { name: 'Yazıcı' })).toBeNull();
    expect(within(dialog()).getByText('Üst kat')).toBeVisible();
    fireEvent.click(inDialog('Yazdır'));
    await waitFor(() => expect(post.mock.calls[0][1]).toMatchObject({ scope: 'shift', printerId: 'q' }));
  });

  it('eski sunucuda yeni alanlar gösterilmez', async () => {
    open();
    expect(screen.queryByRole('combobox', { name: 'Salon' })).toBeNull();
    await printDialog();
    expect(within(dialog()).queryByRole('combobox', { name: 'Yazıcı' })).toBeNull();
  });
});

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
    expect(await screen.findByText('X raporu yazdırma kuyruğunda.')).toBeVisible();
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

  it('başka raporun yanıtını yok sayar, tekrar denenen işi yeni istek göndermeden izler', async () => {
    vi.useFakeTimers();
    let step = 0;
    const { post } = open(async path => {
      if (!path.startsWith('/print/requests/')) return stats();
      const clientRequestId = decodeURIComponent(path.split('/').pop()!);
      if (++step === 1) return { clientRequestId: 'yanlış', status: 'PRINTED' };
      if (step === 2) return { clientRequestId, status: 'PRINTED', jobs: [{ id: 'başka', status: 'PRINTED' }] };
      if (step === 3) return { clientRequestId, status: 'FAILED', jobs: [{ id: 'iş', status: 'FAILED', retrying: true }] };
      return { clientRequestId, status: 'PRINTED', jobs: [{ id: 'iş', status: 'PRINTED' }] };
    }, async (_, body) => ({ clientRequestId: body.clientRequestId, jobId: 'iş', status: 'PENDING' }));
    const tick = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await tick(1);
    tab('Yazdır');
    fireEvent.click(inDialog('Yazdır'));
    await tick(1);
    await tick(2100);
    expect(screen.queryByText('Rapor yazdırıldı.')).toBeNull();
    await tick(2100);
    expect(screen.queryByText('Rapor yazdırıldı.')).toBeNull();
    await tick(2100);
    expect(screen.getByText(/Tekrar göndermeyin/)).toBeVisible();
    await tick(2100);
    expect(screen.getByText('Rapor yazdırıldı.')).toBeVisible();
    expect(post).toHaveBeenCalledOnce();
  });

  it('ilk yanıt yalnız FAILED ise teslim belirsizliğini aynı numaradan öğrenir', async () => {
    vi.useFakeTimers();
    const { post } = open(async path => path.startsWith('/print/requests/')
      ? { clientRequestId: path.split('/').pop(), status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN' } : stats(),
    async (_, body) => ({ clientRequestId: body.clientRequestId, status: 'FAILED', duplicate: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    tab('Yazdır');
    fireEvent.click(inDialog('Yazdır'));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(screen.getByText(/Teslim belirsiz/)).toBeVisible();
    expect(post).toHaveBeenCalledOnce();
  });

  it('kuyruk yanıtı basıldı sayılmaz; durum yoklamayla basıldı ya da hata olur', async () => {
    vi.useFakeTimers();
    let status = 'DISPATCHED';
    open(async path => path.startsWith('/print/requests/')
      ? { clientRequestId: decodeURIComponent(path.split('/').pop()!), status, error: status === 'FAILED' ? 'Kâğıt bitti.' : null, noBridge: false } : stats());
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    fireEvent.click(screen.getByRole('button', { name: 'Yazdır' }));
    await act(async () => { fireEvent.click(inDialog('Yazdır')); await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText('X raporu yazdırma kuyruğunda.')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(screen.getByText('Rapor Kasa yazıcısına gönderildi.')).toBeVisible();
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
  it('ürün araması ekran dili Türkçe değilken de Türkçe harfleri tanır', async () => {
    await setLanguage('en', { remember: false });
    const list = { ...products, categories: [{ ...products.categories[0], products: [row({ name: 'KIRMIZI ŞERBET' }), row({ name: 'Mocha' })] }] };
    const { container } = render(<Report panel data={stats({ products: list })}/>);
    fireEvent.click(container.querySelectorAll('[aria-pressed]')[0]);
    for (const value of ['kırmızı', 'kirmizi serbet']) {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
      expect(screen.getAllByRole('rowheader').map((x) => x.textContent)).toEqual([expect.stringContaining('KIRMIZI ŞERBET')]);
    }
  });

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
    const productsTab = await screen.findByRole('button', { name: translate(language, 'Ürünler', 'Products') });
    fireEvent.click(productsTab);
    expect(productsTab).toHaveAttribute('aria-pressed', 'true');
    expect(view.container.textContent).not.toMatch(source);
    const couriersTab = screen.getByRole('button', { name: translate(language, 'Kuryeler', 'Couriers') });
    fireEvent.click(couriersTab);
    expect(couriersTab).toHaveAttribute('aria-pressed', 'true');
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

describe('Şube, vardiya ve iade ayrımı', () => {
  const breakdown = { currency: 'TRY', rows: [
    { kind: 'MEAL_CARD', name: 'Yemek kartı', gross: 10000, refunded: 2100 },
    { kind: 'ACCOUNT', name: 'Cari satış', gross: 7500, refunded: 0 },
    { kind: 'CARD', name: 'Kart', gross: 0, refunded: 2000 },
  ] };

  it('onay yetkilisine tüm şubeyi açar, kapsamı değiştirmek eski filtreyi temizler', async () => {
    const get = vi.fn(async (path: string) => stats({ applied: path.includes('scope=shift')
      ? { scope: 'shift', memberName: 'Mine', terminalName: null }
      : { scope: 'branch', memberName: null, terminalName: null } }));
    render(<RegisterReport api={{ drawer: { get } } as unknown as PosApi} state={{ ...state, canApprove: true }} memberId="u" lock={vi.fn()} />);
    await screen.findByText('₺1.130,20');
    expect(get).toHaveBeenCalledWith('/reports/x?scope=branch');
    expect(screen.getByRole('button', { name: 'Şube geneli' })).toHaveAttribute('aria-pressed', 'true');
    await pick('Personel', 'Ali');
    fireEvent.click(screen.getByRole('button', { name: 'Vardiyam' }));
    expect(await screen.findByText(/Yalnız sizin vardiyanız/)).toBeVisible();
    expect(get).toHaveBeenLastCalledWith('/reports/x?scope=shift');
    fireEvent.click(screen.getByRole('button', { name: 'Şube geneli' }));
    await screen.findByText('₺1.130,20');
    expect(get).toHaveBeenLastCalledWith('/reports/x?scope=branch');
    expect(screen.queryByText(/Yalnız sizin vardiyanız/)).toBeNull();
  });

  it('brüt tutarı korur, tamamlanan iadeyi ve önceki satıştan eksiye dönen yöntemi gösterir', () => {
    render(<Report data={stats({ paymentBreakdown: breakdown, methods: [{ name: 'Toplu', quantity: 2, total: 17500, percent: 100 }] })}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Ödeme türleri' }));
    expect(screen.getByText('Brüt · iadeler düşülmedi')).toBeVisible();
    const table = screen.getByRole('table', { name: 'İade sonrası ödemeler' });
    expect(within(table).getByText('Yemek kartı').closest('tr')).toHaveTextContent('₺79,00');
    expect(within(table).getByText('Kart').closest('tr')).toHaveTextContent(/[-−].*20,00/);
    expect(within(table).getByText('Toplam').closest('tr')).toHaveTextContent('₺175,00₺41,00₺134,00');
  });

  it.each([undefined, null, { ...breakdown, currency: 'EUR' }, { ...breakdown, rows: [{ ...breakdown.rows[0], refunded: -1 }] }])('eksik veya tutarsız dökümde net uydurmaz (%#)', data => {
    render(<Report data={stats({ paymentBreakdown: data })}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Ödeme türleri' }));
    expect(screen.queryByRole('table', { name: 'İade sonrası ödemeler' })).toBeNull();
    expect(screen.getByText(/net döküm alınamadı/)).toBeVisible();
  });

  it('gün sonu sayım farkına cari satışı ve yemek kartını katmaz', () => {
    const amounts = { cash: 0, card: 0, mobile: 0 };
    render(<Result currency="TRY" data={{ ...amounts, totalDiff: 0, diff: amounts, banks: [], paymentBreakdown: breakdown,
      system: { ...amounts, cashPayout: 0, expenses: 0, courier: 0, collections: 0, flow: 0, refund: 4100 } }} />);
    expect(screen.getByText(/Toplam fark/)).toHaveTextContent('₺0,00');
    expect(screen.getByText('Cari satış').closest('tr')).toHaveTextContent('₺75,00');
    expect(screen.getByText('Yemek kartı').closest('tr')).toHaveTextContent('₺79,00');
  });
});

describe('Gün sonu bilgi durumları', () => {
  it('cihaz yapılandırılmadığında başarı, bekleme veya tekrar deneme sunmaz', () => {
    render(<ZReport retry={vi.fn()} z={{ status: 'NOT_CONFIGURED', expected: 0, devices: [] }}/>);
    expect(screen.getByRole('alert')).toHaveTextContent('Mali cihaz tanımlı değil. Z raporu alınmadı.');
    expect(screen.queryByText(/Z bekliyor|Z alındı/)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('cihaz satırları boşken toplam farkı gizlemez', () => {
    render(<ZReport z={{ status: 'OK', expected: 1200, amount: 1000, difference: -200, devices: [] }}/>);
    expect(screen.getByRole('alert')).toHaveTextContent('Tutar uyuşmazlığı');
  });

  it('tahsilatsız dönem ile eksik dökümü ayırır, Ödenmez kapsamını açıklar', () => {
    render(<Report data={stats({ paymentBreakdown: { currency: 'TRY', rows: [] } })}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Ödeme türleri' }));
    expect(screen.getByText(/Ödenmez kayıtları/)).toBeVisible();
    expect(screen.getByText('Bu dönemde tahsilat veya iade yok.')).toBeVisible();
    expect(screen.queryByText(/net döküm alınamadı/)).toBeNull();
    expect(screen.queryByRole('table', { name: 'İade sonrası ödemeler' })).toBeNull();
  });

  it.each(POS_LANGUAGES.filter(l => l !== 'tr'))('ödeme özeti %s dilinde Türkçeye düşmez', language => {
    for (const key of ['Method', 'Gross', 'Payments after refunds', 'Drawer count', 'Whole branch',
      'Net payment details unavailable.', 'No collected payments or refunds in this period.',
      'The payment amount above includes No charge entries. The net breakdown excludes them.',
      'No fiscal device configured. No Z report issued.', 'Gross · before refunds',
      'The count covers only cash, card and mobile. Net payment details unavailable.',
      'Gross payment shares · before refunds', 'Only your shift is shown. Select Whole branch for all registers.',
      'Excludes tips. Refunds of earlier sales can make the net amount negative.']) {
      expect(translate(language, 'eksik', key), key).not.toBe('eksik');
    }
  });
});

describe('X raporu adisyon durumu', () => {
  const enabled: State = { ...state, reportTicketStates: ['OPEN', 'CLOSED'] };
  const reply = async (path: string) => stats({ applied: { scope: 'branch', memberName: null, terminalName: null,
    ticketState: path.includes('ticketState=OPEN') ? 'OPEN' : path.includes('ticketState=CLOSED') ? 'CLOSED' : undefined } });
  it('salon, kapalı adisyon ve yazıcı aynı fişe gider', async () => {
    const { post } = open(reply, queued, { ...enabled, reportAreas: [{ id: 'garden', name: 'Bahçe' }],
      reportPrinters: [{ id: 'one', name: 'Alt' }, { id: 'two', name: 'Üst kat' }] });
    await screen.findByText('₺1.130,20');
    await pick('Salon', 'Bahçe');
    await pick('Adisyon durumu', 'Kapalı adisyonlar');
    tab('Filtrele');
    await screen.findByText('Şube · Kapalı adisyonlar');
    await printDialog();
    await pick('Yazıcı', 'Üst kat');
    fireEvent.click(inDialog('Yazdır'));
    await waitFor(() => expect(post.mock.calls[0][1]).toMatchObject({ scope: 'branch', ticketState: 'CLOSED', areaId: 'garden', printerId: 'two' }));
  });

  it.each(POS_LANGUAGES.filter(l => l !== 'tr'))('durum alanı ve uyarı %s sözlüğünde var', language => {
    for (const key of ['Ticket status', 'Closed tickets', 'Open tickets', 'Items on open tickets',
      'Open tickets are excluded from revenue. Payments are advances.', 'Ticket status could not be verified. Refresh the report.']) {
      expect(translate(language, 'eksik', key)).not.toBe('eksik');
    }
  });

  it('açık adisyonları satıştan ayırır, bekleyen fiş son uygulanan durumu korur', async () => {
    const first = open(reply, async () => { throw lost(); }, enabled);
    await screen.findByText('₺1.130,20');
    await pick('Adisyon durumu', 'Açık adisyonlar');
    tab('Filtrele');
    await screen.findByText('Şube · Açık adisyonlar');
    expect(first.get.mock.calls.at(-1)![0]).toContain('ticketState=OPEN');
    tab('Ürünler');
    expect(screen.queryByText(/Açık adisyonlar listeye girmez/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Açık adisyonlardaki ürünler' })).toBeVisible();
    await pick('Adisyon durumu', 'Kapalı adisyonlar');
    await printDialog();
    expect(within(dialog()).getByText('Açık adisyonlar')).toBeVisible();
    fireEvent.click(inDialog('Yazdır'));
    await waitFor(() => expect(first.post).toHaveBeenCalledTimes(1));
    const job = first.post.mock.calls[0][1];
    expect(job.ticketState).toBe('OPEN');
    first.view.unmount();
    const second = open(reply, queued, enabled);
    await printDialog();
    expect(within(dialog()).getByText('Açık adisyonlar')).toBeVisible();
    fireEvent.click(inDialog('Yeniden dene'));
    await waitFor(() => expect(second.post.mock.calls[0][1]).toEqual(job));
  });
  it('kapalı süzgeci vardiyaya taşınmaz, eski sunucuda seçenek yoktur', async () => {
    const { get, view } = open(reply, queued, enabled);
    await screen.findByText('₺1.130,20');
    await pick('Adisyon durumu', 'Kapalı adisyonlar');
    tab('Filtrele');
    await screen.findByText('Şube · Kapalı adisyonlar');
    tab('Vardiyam');
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/reports/x?scope=shift'));
    view.unmount();
    open();
    await screen.findByText('₺1.130,20');
    expect(screen.queryByRole('combobox', { name: 'Adisyon durumu' })).toBeNull();
  });
  it('sunucu süzgeci uygulamadıysa yanlış ciroyu göstermez ve yazdırmaz', async () => {
    open(undefined, queued, enabled);
    await screen.findByText('₺1.130,20');
    await pick('Adisyon durumu', 'Kapalı adisyonlar');
    tab('Filtrele');
    await screen.findByText('Adisyon durumu doğrulanamadı. Raporu yenileyin.');
    expect(screen.queryByText('₺1.130,20')).toBeNull();
    expect(screen.getByRole('button', { name: 'Yazdır' })).toBeDisabled();
  });
});
