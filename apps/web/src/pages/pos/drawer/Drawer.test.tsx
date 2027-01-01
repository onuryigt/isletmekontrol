import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '../../../api/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveBlob } from '../../../lib/download';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { ClosingResult, Drawer, type DrawerView } from './Drawer';
import { PulseCard } from './DrawerPulse';
import { ClosingLink, paymentsCsv } from './Panel';
import { Report, Timeline, ZReport } from './Report';
import { FiscalZ, kurus, localInput, Pulse, State, Stats } from './types';
import type { PosApi } from '../posApi';

vi.mock('../../../lib/download', () => ({ saveBlob: vi.fn() }));

const from = '2026-01-02T02:00:00Z';
const to = '2026-01-03T02:00:00Z';
const timezone = 'Europe/Istanbul';
const control = { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 };
const state: State = {
  from, to, timezone, day: '2026-01-02', id: 'd', session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Görevli' },
  closed: false, suggested: 200, canReport: true, canApprove: false, canOpenDrawer: true, control, people: [], terminals: [],
  expenses: [], categories: [{ id: 'cat', name: 'Sarf' }], denominations: [20000,50], timeline: [],
};
function show(initial: DrawerView, changes: Partial<State> = {}, openingPresets?: number[]) {
  const lock = vi.fn();
  const post = vi.fn().mockResolvedValue({ id: 'g' });
  const get = vi.fn().mockResolvedValue({ ...state, ...changes });
  const view = render(<Drawer openingPresets={openingPresets} api={{ drawer: { get, post } } as unknown as PosApi} memberId="u" initial={initial} dismiss={vi.fn()} lock={lock}
    onDayEnd={async request => view.rerender(<ClosingResult data={await request} dismiss={lock}/>)}/>);
  return { post, get, lock };
}
describe('Kasa ekranı', () => {
  it('kasa sınırı aşılınca tutar açıklamadan uyarır, gider girişini engellemez', async () => {
    const cashLimit = { over: true, cash: 987654, limit: 900000, excess: 87654 };
    show('expense', { canReport: false, cashLimit });
    const alert = await screen.findByText(/Kasada nakit birikti/);
    expect(alert.closest('[role="status"]')).toBeVisible();
    expect(alert.textContent).not.toMatch(/\d/);
    expect(screen.getByText('Sarf')).toBeVisible();
  });
  it.each([undefined, { over: false }])('sınır aşılmadığında veya eski sunucuda uyarmaz (%j)', async cashLimit => {
    show('expense', { cashLimit });
    await screen.findByText('Sarf');
    expect(screen.queryByText(/Kasada nakit birikti/)).toBeNull();
  });
  it('sonuç gösterildikten 10 saniye sonra PIN ekranına döner', () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    const data = { cash: 0, card: 0, mobile: 0, totalDiff: 0, banks: [], diff: { cash: 0, card: 0, mobile: 0 },
      system: { cash: 0, card: 0, mobile: 0, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } };
    const view = render(<ClosingResult data="pending" dismiss={dismiss}/>);
    try {
      act(() => { vi.advanceTimersByTime(500); });
      view.rerender(<ClosingResult data={data} dismiss={dismiss}/>);
      act(() => { vi.advanceTimersByTime(9999); });
      expect(dismiss).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(1); });
      expect(dismiss).toHaveBeenCalledOnce();
    } finally { view.unmount(); vi.useRealTimers(); }
  });
  it('hazır açılış tutarı öneriyi kendiliğinden değiştirmez ve onaydan önce istek göndermez', async () => {
    const { post } = show('cash', { session: null }, [0, 50025]);
    const input = await screen.findByLabelText('Açılış tutarı (₺)');
    expect(input).toHaveValue('2,00');
    fireEvent.click(screen.getByRole('button', { name: '₺0,00' }));
    expect(input).toHaveValue('0,00');
    fireEvent.click(screen.getByRole('button', { name: '₺500,25' }));
    expect(input).toHaveValue('500,25');
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Kasayı aç'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/drawers/d/open', { opening: 50025 }));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('önceki kapanıştan tutar önerir ve değişikliği kuruşla yollar', async () => {
    const { post } = show('cash',{ session: null });
    const input = await screen.findByLabelText('Açılış tutarı (₺)');
    expect(input).toHaveValue('2,00');
    fireEvent.change(input,{ target: { value: '20,05' } });
    fireEvent.click(screen.getByText('Kasayı aç'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/drawers/d/open',{ opening: 2005 }));
  });
  it('kayıt sürerken X raporu kapalıdır, kayıt bitince yeniden açılır', async () => {
    const { post, get } = show('cash', { session: null });
    let finish!: () => void;
    post.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ id: 'g' }); }));
    fireEvent.click(await screen.findByText('Kasayı aç'));
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    const report = () => screen.getByRole('tab', { name: 'X raporu' });
    expect(report()).toBeDisabled();
    await act(async () => finish());
    await waitFor(() => expect(report()).toBeEnabled());
    get.mockResolvedValueOnce({ currency: 'TRY', currencies: ['TRY'], openCurrency: 'TRY', from, to, timezone, average: 0,
      categories: [], staff: [], staffDetail: [], cards: [], open: [], operations: [], payments: [] });
    fireEvent.click(report());
    expect(await screen.findByRole('button', { name: 'Personel' })).toBeVisible();
    expect(report()).toHaveAttribute('aria-selected', 'true');
  });
  it('gideri kategori, açıklama ve tuş takımıyla kaydeder', async () => {
    const { post } = show('expense');
    fireEvent.click(await screen.findByText('Sarf'));
    const input = screen.getByLabelText('Gider tutarı (₺)');
    fireEvent.focus(input);
    fireEvent.click(screen.getByText('3'));
    fireEvent.click(screen.getByText('Gider ekle'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/drawers/d/expenses', expect.objectContaining({ amount: 300, description: 'Sarf', categoryId: 'cat' })));
  });
  it('beklenen değer gizli, açık masa adı görünür ve kapanış kilitli', async () => {
    show('close',{ control: { ...control, open: [{ id: 't', openedAt: from, name: 'Masa 2', total: 450, unpaid: 50, stale: true }] } });
    expect(await screen.findByText(/Masa 2/)).toBeVisible();
    expect(screen.queryByText(/Beklenen/)).toBeNull();
    expect(screen.getByText('Sayımı kaydet ve Z al')).toBeDisabled();
  });
  it('kurye nakdi ve onay kapanışı engellerken tutar ve entegrasyon uyarıları ayrıca gösterilir', async () => {
    show('close',{ control: { ...control, couriers: 1, approvals: 2, manual: 3, issues: 4 } });
    expect(await screen.findByText('Kurye nakdi bekliyor · 1')).toBeVisible();
    expect(screen.getByText('Yönetici onayı · 2')).toBeVisible();
    expect(screen.getByText('Entegrasyonsuz ödeme · 3')).toBeVisible();
    expect(screen.getByText('Tutarı tutmayan fiş · 4')).toBeVisible();
    expect(screen.getByText('Sayımı kaydet ve Z al')).toBeDisabled();
  });
  it('POS-10b: cihaz kuyruğunda çevrimdışı ödeme varken Z kilitli; "bilerek kapat" ile onay gönderilir; çevrimdışı ödeme özeti görünür', async () => {
    const offline = { queues: [{ terminalId: 'k2', name: 'Kasa 2', payments: 2, amount: 4500, reportedAt: from }], payments: { count: 3, amount: 9000 }, unmatched: { count: 1, amount: 2000 }, diffs: { count: 0, kept: 0, refunded: 0 } };
    const { post } = show('close', { control: { ...control, offline } });
    expect(await screen.findByText('Cihazda gönderilmemiş çevrimdışı ödeme var')).toBeVisible();
    expect(screen.getByText(/Kasa 2 · 2 ödeme · ₺45,00/)).toBeVisible();
    expect(screen.getByText(/Çevrimdışı alınan ödemeler: 3 · ₺90,00/)).toBeVisible();
    expect(screen.getByText(/Eşlenecek kart/)).toBeVisible();
    expect(screen.getByText('Sayımı kaydet ve Z al')).toBeDisabled();
    post.mockResolvedValue({ cash: 0, card: 0, mobile: 0, totalDiff: 0, banks: [], diff: { cash: 0, card: 0, mobile: 0 }, system: { cash: 0, card: 0, mobile: 0 } });
    fireEvent.click(screen.getByLabelText('Bekleyemiyorum, bilerek kapat'));
    expect(screen.getByText('Sayımı kaydet ve Z al')).toBeEnabled();
    fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
    expect(screen.getByText(/tekrar satış yapılamaz/)).toBeVisible();
    const confirm = screen.getByText('Günü kapat');
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    const outside = screen.getByRole('dialog', { name: 'İş günü kapatılsın mı?' }).parentElement!;
    fireEvent.mouseDown(outside);
    fireEvent.click(outside);
    expect(confirm).toBeVisible();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Vazgeç'));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
    await waitFor(() => expect(screen.getByText('Günü kapat')).toBeEnabled(), { timeout: 2500 });
    fireEvent.click(screen.getByText('Günü kapat'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ offlineQueueAck: true })));
  });
  it('küpürler ve banka satırlarıyla kapanır, fark sonrası PIN ekranına döner', async () => {
    const { post, lock } = show('close');
    post.mockResolvedValue({ fiscalZ: { status: 'OK', expected: 501, amount: 501, difference: 0,
      devices: [{ deviceId: 'd', name: 'Ön kasa', number: 'Z-12', status: 'OK', expected: 501, amount: 501, difference: 0 }] }, cash: 20050, card: 501, mobile: 0, totalDiff: 0, banks: [], diff: { cash: 0, card: 0, mobile: 0 },
      system: { cash: 20050, card: 501, mobile: 0, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } });
    for (const input of await screen.findAllByLabelText(/× adet/)) fireEvent.change(input,{ target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Banka adı'),{ target: { value: 'Örnek' } });
    fireEvent.change(screen.getByLabelText('Kart (₺)'),{ target: { value: '5,01' } });
    fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
    await waitFor(() => expect(screen.getByText('Günü kapat')).toBeEnabled(), { timeout: 2500 });
    fireEvent.click(screen.getByText('Günü kapat'));
    await screen.findByText(/Toplam fark/);
    expect(screen.getByText(/Z alındı · Tutarlar eşleşti/)).toBeVisible();
    expect(screen.getByText(/Ön kasa · Z-12/)).toBeVisible();
    expect(post).toHaveBeenCalledWith('/day-end',expect.objectContaining({ banks: [{ name: 'Örnek', amount: 501 }],
      denominations: [{ value: 20000,count: 1 },{ value: 50,count: 1 }] }));
    fireEvent.click(screen.getByText('PIN ekranına dön'));
    expect(lock).toHaveBeenCalled();
  });
  it('tuş takımı banka ve mobil tutarını eksi yapar; nakit ve küpürde eksi tuşu yoktur', async () => {
    show('close');
    const card = await screen.findByLabelText('Kart (₺)');
    fireEvent.focus(screen.getAllByLabelText(/× adet/)[0]);
    expect(screen.queryByRole('button', { name: 'Eksi ya da artı yap' })).toBeNull();
    for (const field of [card, screen.getByLabelText('Mobil ödeme (₺)')]) {
      fireEvent.focus(field);
      for (const key of ['1', '0', '0']) fireEvent.click(screen.getByRole('button', { name: key }));
      fireEvent.click(screen.getByRole('button', { name: 'Eksi ya da artı yap' }));
      expect(field).toHaveValue('-100');
      fireEvent.click(screen.getByRole('button', { name: ',' }));
      expect(field).toHaveValue('-100,');
      fireEvent.click(screen.getByRole('button', { name: 'Eksi ya da artı yap' }));
      expect(field).toHaveValue('100,');
    }
  });
  it('yazar kasası olmayan şubede de kapalı günün kapandığı yazar', async () => {
    show('cash', { closed: true, session: null, fiscalZ: { status: 'NOT_CONFIGURED', expected: 100, devices: [] } });
    expect(await screen.findByText('Bu iş günü kapandı.')).toBeVisible();
    expect(screen.getByText(/Mali cihaz tanımlı değil/)).toBeVisible();
  });
  it('eşlenmemiş adisyonun gerekçesi sayımdan önce görünür, kapanışı engellemez', async () => {
    show('close', { unmatched: [{ id: 'a', number: 12, reason: 'Bağlantı kesildi' }] });
    expect(await screen.findByText('#12 · Bağlantı kesildi')).toBeVisible();
    expect(screen.queryByText(/Net fiş toplamı/)).toBeNull();
    expect(screen.getByText('Sayımı kaydet ve Z al')).toBeEnabled();
  });
  it('kapalı güne dönünce cihaz hatası ve bekleyen Z görünür', async () => {
    show('cash', { closed: true, session: null, fiscalZ: { status: 'ERROR', expected: 100, devices: [
      { name: 'Kasa', deviceId: '1', expected: 100, status: 'ERROR', message: 'Kâğıt bitti.' },
    ] } });
    expect(await screen.findByText(/Kasa kapandı · Z bekliyor/)).toBeVisible();
    expect(screen.getByText(/Cihaz hatası · Kâğıt bitti/)).toBeVisible();
    expect(screen.queryByText('Kasayı aç')).toBeNull();
    expect(screen.queryByText('Z raporunu yeniden dene')).toBeNull();
  });
  it('yönetici bekleyen Z için yeniden dener, bir kuruşluk farkta yeni Z istenmez', () => {
    const retry = vi.fn();
    const z: FiscalZ = { status: 'PENDING', expected: 100, devices: [], message: 'ÖKC işlem yapıyor.' };
    const { rerender } = render(<ZReport z={z} retry={retry}/>);
    fireEvent.click(screen.getByText('Z raporunu yeniden dene'));
    expect(retry).toHaveBeenCalledOnce();
    rerender(<ZReport retry={retry} z={{ status: 'OK', expected: 100, amount: 99, difference: -1,
      devices: [{ name: 'Kasa', deviceId: '1', number: 'Z-1', expected: 100, amount: 99, difference: -1, status: 'OK' }] }}/>);
    expect(screen.getByText(/Z alındı · Tutar uyuşmazlığı/)).toBeVisible();
    expect(screen.getByText(/ÖKC farkı .*0,01/)).toBeVisible();
    expect(screen.queryByText('Z raporunu yeniden dene')).toBeNull();
  });
  it('yetkisiz kişiye X ve hareketler sekmesi açılmaz', async () => {
    show('cash',{ canReport: false });
    await screen.findByText('Para girişi');
    expect(screen.queryByText('X raporu')).toBeNull();
    expect(screen.queryByText('Hareketler')).toBeNull();
  });
  it('satışsız açılışın zamanını şube saatinde gösterir', () => {
    render(<Timeline tz={timezone} rows={[{ id: '1', actor: 'Görevli', amount: 0, createdAt: from, kind: 'NO_SALE' }]}/>);
    expect(screen.getByText('Satışsız açılış')).toBeVisible();
    expect(screen.getByText('2 Oca 2026 05:00')).toBeVisible();
  });
  it('ana sayfa boş durumu, üç kanalı ve reçetesiz satışı gösterir', () => {
    const channels = ['Satış ekranı','Kasa','Pazar yeri'].map((name,i) => ({ name, percent: [50,30,20][i], total: 0, quantity: 1 }));
    render(<PulseCard item={{ name: 'Şube', open: [], openTables: 0, untracked: 3, channels, issues: [], alerts: [], missing: 4, total: 0, unpaid: 0, currency: 'TRY', currencies: ['TRY'], openCurrency: 'TRY' } as unknown as Pulse}/>);
    expect(screen.getByText('Açık adisyon yok.')).toBeVisible();
    for (const c of channels) expect(screen.getByText(new RegExp(c.name + ' · %' + c.percent))).toBeVisible();
    expect(screen.getByText('0 açık masa')).toBeVisible();
    expect(screen.getByText('Takipsiz ürün · 3')).toBeVisible();
    expect(screen.getByText(/Reçetesiz satış · 4/)).toHaveAttribute('href','/panel/stok/satis-dusumu');
  });
  it('X kartından açık listeye iner, ödeme dökümü hücreleri güvenlidir', () => {
    const stats = { currency: 'TRY', currencies: ['TRY'], openCurrency: 'TRY', from,to,timezone,average: 500,open: [],cards: Array.from({ length: 10 },(_,i) => ({ label: 'Özet '+i,value: i })),
      categories: [], operations: [], payments: [{ ticket: { number: 7 }, takenByName: '=Örnek', createdAt: from, amount: 500, name: 'Nakit',tip: 0 }] } as unknown as Stats;
    render(<Report data={stats}/>);
    expect(screen.getByText(/05:00.*04:59/)).toBeVisible();
    expect(screen.getAllByText(/Özet /)).toHaveLength(10);
    fireEvent.click(screen.getByText(/›/));
    expect(screen.getByText('Açık adisyon yok.')).toBeVisible();
    expect(paymentsCsv(stats)).toContain("'=Örnek");
  });
  it('cihaz saati ve kayan nokta yerine şube saatini ve tam kuruş kullanır', () => {
    expect(localInput(from,timezone)).toBe('2026-01-02T05:00');
    expect(kurus('0,29')).toBe(29);
    expect(() => kurus('1.999')).toThrow();
  });
});

it('D·S5/12 · Z kaydı sayımın iş gününü saat dilimi dönüşümü olmadan finans formuna taşır', () => {
  render(<ClosingLink branchId="sube" businessDate="2026-01-02T00:00:00.000Z" />);
  expect(screen.getByRole('link')).toHaveAttribute('href', '/panel/finans/kasa-kapanisi?sube=sube&gun=2026-01-02');
});

it('D·S6/02 · satışsız istekler süzülür, başarısız istek açılmış sayılmaz', async () => {
  show('history', { timeline: [
    { id: '1', kind: 'OPEN', actor: 'İlk görevli', createdAt: from, amount: 0 },
    { id: '2', kind: 'NO_SALE', actor: 'İkinci görevli', createdAt: from, amount: 0, terminal: 'Ön kasa', status: 'OK', note: 'Bozuk para' },
    { id: '3', kind: 'NO_SALE', actor: 'İkinci görevli', createdAt: from, amount: 0, status: 'NO_BRIDGE' },
  ] });
  fireEvent.click(await screen.findByText(/1 açılış \/ 2 istek/));
  expect(screen.getByText('Ön kasa · Bozuk para · Açıldı')).toBeVisible();
  expect(screen.getByText('Köprü yok')).toBeVisible();
  expect(screen.queryByText('İlk görevli')).toBeNull();
});

it('Açık hesabın kalanını ve kasiyerin parçalı ödemelerini bahşişten ayrı gösterir', () => {
  const payment = { ticket: { number: 1 }, takenByName: 'Ece', createdAt: from, name: 'Kart', amount: 500, tip: 50 };
  const stats = { currency: 'TRY', currencies: ['TRY'], openCurrency: 'TRY', from, to, timezone, average: 0, categories: [], staff: [], staffDetail: [], cards: [],
    open: [{ name: 'Salon', total: 2000, unpaid: 800 }], operations: [],
    payments: [payment, { ...payment, name: 'Nakit', amount: 700, tip: 0 }] } as unknown as Stats;
  render(<Report data={stats}/>);
  expect(screen.getByText(/1 açık adisyon/)).toHaveTextContent('Kalan ₺8,00');
  fireEvent.click(screen.getByRole('button', { name: 'Personel' }));
  expect(screen.getByRole('table', { name: 'Kasiyer tahsilatları' })).toHaveTextContent('Ece2₺12,00₺0,50');
});

it('Aynı isimli iki kasiyeri ayrı tutar, eski adla alınan ödemeyi aynı kişiye ekler', () => {
  const payment = { ticket: { number: 1 }, createdAt: from, name: 'Kart', amount: 500, tip: 50 };
  const stats = { currency: 'TRY', currencies: ['TRY'], openCurrency: 'TRY', from, to, timezone, average: 0, categories: [], staff: [], staffDetail: [], cards: [], operations: [],
    open: [], duplicateStaffNames: true, payments: [
      { ...payment, cashierIndex: 1, takenByName: 'Ece · 1' },
      { ...payment, cashierIndex: 2, takenByName: 'Ece · 2' },
      { ...payment, cashierIndex: 1, takenByName: 'Eski ad', amount: 700, tip: 0 },
    ] } as unknown as Stats;
  render(<Report data={stats}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Personel' }));
  expect(screen.getByText(/sıra numaraları bu rapora özeldir/)).toBeVisible();
  const table = screen.getByRole('table', { name: 'Kasiyer tahsilatları' });
  expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(table).toHaveTextContent('Ece · 12₺12,00₺0,50');
  expect(table).toHaveTextContent('Ece · 21₺5,00₺0,50');
});

describe('kasada kayıtlı para birimi', () => {
  type Money = { currency?: string | null; currencies?: string[]; openCurrency?: string };
  const MONEY_SIGN = /[₺€$£]|TL|TRY|EUR/;
  const NOTICE = /Birden çok para birimi\. Toplam hesaplanmadı\./;
  const lira: Money = { currency: 'TRY', currencies: ['TRY'], openCurrency: 'TRY' };
  const euro: Money = { currency: 'EUR', currencies: ['EUR'], openCurrency: 'EUR' };
  // İşletme avroya geçti: açık adisyonlar avro, kapanmış satışlar lira.
  const switched: Money = { currency: 'TRY', currencies: ['TRY'], openCurrency: 'EUR' };
  const mixed: Money = { currency: null, currencies: ['EUR', 'TRY'], openCurrency: 'EUR' };
  const single: [string, Money, string, string][] = [
    ['TRY', lira, '₺', '€'],
    ['EUR', euro, '€', '₺'],
  ];

  const table = { id: 't1', openedAt: from, name: 'Masa 2', total: 45_000, unpaid: 5_000, stale: false };
  const pulse = (money: Money, over: Partial<Pulse> = {}): Pulse => ({
    timezone, branchId: BRANCH_ID, name: 'Kadıköy', day: '2026-01-02', open: [table], openTables: 1, total: 45_000, unpaid: 5_000,
    channels: [{ name: 'Masa', quantity: 3, total: 90_000, percent: 75 }, { name: 'Paket', quantity: 1, total: 30_000, percent: 25 }],
    noSale: 0, ratio: 0, past: 0, alerts: [], missing: 0, issues: [], staleMinutes: 60, diff: -1_500, z: [{ zNo: 'Z-9', total: 77_700 }], ...money, ...over,
  });
  const mixedPulse = (over: Partial<Pulse> = {}) => pulse(mixed, {
    channels: [{ name: 'Masa', quantity: 3, total: null, percent: 75 }, { name: 'Paket', quantity: 1, total: null, percent: 25 }],
    currencyTotals: [{ currency: 'EUR', total: 20_000 }, { currency: 'TRY', total: 100_000 }], ...over,
  });
  const group = (name: string, total: number) => [{ name, quantity: 2, total, percent: 100 }];
  const stats = (money: Money): Stats => ({
    day: '2026-01-02', from, to, timezone, kg: 0, tableMinutes: null, open: [table], average: 61_000, ...money,
    cards: [
      { label: 'Toplam ciro', value: 122_000 }, { label: 'Açık masa tutarı', value: 45_000 }, { label: 'Ürün adedi', value: 7, count: true },
      { label: 'İkram', value: 1_300 }, { label: 'Ödeme tutarı', value: 123_000 },
    ],
    categories: group('İçecek', 11_100), methods: group('Nakit', 11_200), staff: group('Ece', 11_300), hours: group('10:00', 11_400), platforms: group('Site', 11_500),
    channels: group('Masa', 11_600), tables: group('Masa 1', 11_700), covers: group('2500', 11_800), waste: group('Süt', 11_900), reasons: group('Kırıldı', 12_100),
    coverHours: [{ name: '11:00', quantity: 2, total: 5_000, percent: 100, average: 2_600 }], seating: [],
    staffDetail: [{ name: 'Ece', receipts: 2, items: 4, total: 21_100, treat: 21_200, discount: 21_300, waste: 21_400, average: 21_500, perReceipt: 2 }],
    operations: [{ type: 'TREAT', name: 'Çay', reason: 'Misafir', quantity: 1, staff: 'Ece', total: 31_100, cost: 31_200 }],
    payments: [{ ticket: { number: 7 }, takenByName: 'Ece', createdAt: from, amount: 41_100, tip: 41_200, name: 'Nakit' }],
  });
  const text = (node: HTMLElement) => node.textContent ?? '';
  const openCard = () => screen.getByRole('button', { name: /açık adisyon ·/ });

  beforeEach(() => vi.mocked(saveBlob).mockClear());

  describe('şube kartı', () => {
    it.each(single)('%s: açık toplam, ödenmemiş, açık liste ve kanallar aynı birimde', (_, money, symbol, other) => {
      const { container } = render(<PulseCard item={pulse(money)}/>);
      expect(openCard()).toHaveTextContent(`1 açık adisyon · ${symbol}450,00`);
      expect(screen.getByText(`Ödenmemiş ${symbol}50,00`)).toBeVisible();
      expect(screen.getByText(`Masa · %75 · ${symbol}900,00`)).toBeVisible();
      expect(screen.getByText(`Paket · %25 · ${symbol}300,00`)).toBeVisible();
      fireEvent.click(openCard());
      expect(screen.getByRole('alert')).toHaveTextContent(`Masa 2 · ${symbol}450,00 · Kalan ${symbol}50,00`);
      expect(container).not.toHaveTextContent(other);
    });

    it('açık avro adisyonlar ile kayıtlı lira satışlar aynı kartta kendi işaretini taşır', () => {
      render(<PulseCard item={pulse(switched)}/>);
      expect(openCard()).toHaveTextContent('€450,00');
      expect(screen.getByText('Ödenmemiş €50,00')).toBeVisible();
      fireEvent.click(openCard());
      expect(screen.getByRole('alert')).toHaveTextContent('Masa 2 · €450,00 · Kalan €50,00');
      expect(screen.getByText('Masa · %75 · ₺900,00')).toBeVisible();
      expect(screen.getByText('Paket · %25 · ₺300,00')).toBeVisible();
      expect(screen.queryByText(NOTICE)).toBeNull();
    });

    it('karma satışta kanal tutarı ve ortak toplam yok; her birim kendi satırında, açık adisyonlar kendi biriminde', () => {
      const { container } = render(<PulseCard item={mixedPulse()}/>);
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent(/^Birden çok para birimi\. Toplam hesaplanmadı\. \(EUR, TRY\)$/);
      expect(screen.getByText('EUR · €200,00')).toBeVisible();
      expect(screen.getByText('TRY · ₺1.000,00')).toBeVisible();
      expect(screen.queryByText(/%75|%25/)).toBeNull();
      expect(container).not.toHaveTextContent('1.200,00');
      expect(openCard()).toHaveTextContent('€450,00');
      expect(screen.getByText('Ödenmemiş €50,00')).toBeVisible();
    });

    it('birim toplamları gelmese de karma kart uyarıyı gösterir, açık adisyona işaret uydurmaz', () => {
      const { container } = render(<PulseCard item={mixedPulse({ currencyTotals: undefined, currencies: undefined, openCurrency: undefined })}/>);
      expect(screen.getByRole('alert')).toHaveTextContent(NOTICE);
      expect(openCard()).toHaveTextContent('· 450,00');
      expect(text(container)).not.toMatch(MONEY_SIGN);
    });

    it('para birimi bildirmeyen eski sunucuda tutarlar işaretsiz sayı kalır', () => {
      const { container } = render(<PulseCard item={pulse({})}/>);
      fireEvent.click(openCard());
      for (const amount of ['1 açık adisyon · 450,00', 'Ödenmemiş 50,00', 'Masa · %75 · 900,00', 'Paket · %25 · 300,00', 'Masa 2 · 450,00 · Kalan 50,00']) expect(container).toHaveTextContent(amount);
      expect(text(container)).not.toMatch(MONEY_SIGN);
      expect(screen.queryByText(NOTICE)).toBeNull();
    });
  });

  describe('X raporu', () => {
    it.each(single)('%s: kartlar, bütün kırılımlar, personel, tahsilat ve işlemler aynı birimde', (_, money, symbol, other) => {
      const { container } = render(<Report data={stats(money)}/>);
      for (const amount of ['1.220,00', '450,00', '13,00', '1.230,00', '610,00', '311,00', '312,00']) expect(container).toHaveTextContent(symbol + amount);
      expect(screen.getByText('Ürün adedi').parentElement).toHaveTextContent(/^Ürün adedi7$/);
      expect(screen.getByRole('alert')).toHaveTextContent(`1 açık adisyon · Kalan ${symbol}50,00`);
      const groups: Record<string, string[]> = {
        Kategoriler: ['111,00'], 'Ödeme türleri': ['112,00'], Saatler: ['114,00'], 'Paket platformları': ['115,00'], Kanallar: ['116,00'], Masalar: ['117,00'],
        Zayi: ['119,00'], Sebepler: ['121,00'], Kuver: ['118,00', '25,00', '26,00'],
        Personel: ['113,00', '211,00', '212,00', '213,00', '214,00', '215,00', '411,00', '412,00'],
      };
      for (const [name, amounts] of Object.entries(groups)) {
        fireEvent.click(screen.getByRole('button', { name }));
        for (const amount of amounts) expect(container).toHaveTextContent(symbol + amount);
        expect(container).not.toHaveTextContent(other);
      }
      expect(paymentsCsv(stats(money))).toContain('"41100"');
    });

    it('yalnız açık masa kartı, kalan ve açık liste açık adisyonun biriminde; satışlar lira kalır', () => {
      render(<Report data={stats(switched)}/>);
      const card = (label: string) => screen.getByText(label).parentElement!;
      expect(card('Açık masa tutarı')).toHaveTextContent('€450,00');
      expect(card('Toplam ciro')).toHaveTextContent('₺1.220,00');
      expect(card('Ödeme tutarı')).toHaveTextContent('₺1.230,00');
      expect(screen.getByRole('alert')).toHaveTextContent('Kalan €50,00');
      fireEvent.click(screen.getByRole('button', { name: 'Göster' }));
      expect(screen.getByText(/Masa 2/)).toHaveTextContent('Masa 2 · €450,00 · Kalan €50,00');
      expect(screen.getByRole('table')).toHaveTextContent('₺111,00');
    });

    it.each([['birim boş', mixed], ['birden çok birim', { ...mixed, currency: 'TRY' }]])('karma satışta (%s) sayılar gelse de toplamlar gösterilmez ve ödeme dosyası oluşmaz', (_, money) => {
      const { container } = render(<Report data={stats(money)}/>);
      const [notice, open] = screen.getAllByRole('alert');
      expect(notice).toHaveTextContent('Birden çok para birimi. Toplam hesaplanmadı. (EUR, TRY)Tek para birimi içeren bir işletme, şube veya tarih aralığı seçin.');
      expect(open).toHaveTextContent('Masa 2 · €450,00 · Kalan €50,00');
      expect(screen.getByText('1 açık adisyon')).toBeVisible();
      expect(screen.queryByRole('table')).toBeNull();
      expect(text(container).match(/\d[\d.]*,\d\d/g)).toEqual(['450,00', '50,00']);
      expect(() => paymentsCsv(stats(money))).toThrow(/Farklı para birimleri/);
    });

    it('eski sunucuda rapor açılır, hiçbir tutara işaret konmaz', () => {
      const { container } = render(<Report data={stats({})}/>);
      expect(container).toHaveTextContent('1.220,00');
      fireEvent.click(screen.getByRole('button', { name: 'Göster' }));
      fireEvent.click(screen.getByRole('button', { name: 'Personel' }));
      for (const amount of ['Masa 2 · 450,00 · Kalan 50,00', '411,00', '311,00']) expect(container).toHaveTextContent(amount);
      expect(text(container)).not.toMatch(MONEY_SIGN);
      expect(paymentsCsv(stats({}))).toContain('"41100"');
    });
  });

  it('genel bakışta her şubenin kartı kendi biriminde kalır, karma şube öbürlerini etkilemez', async () => {
    const access = ownerAccess();
    access.permissions.POS_REPORTS_VIEW = 'ACCOUNT';
    renderApp('/panel', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /pos-admin/drawers': [
      pulse(euro, { branchId: 'b1', name: 'Mitte' }), pulse(lira, { branchId: 'b2', name: 'Moda' }), mixedPulse({ branchId: 'b3', name: 'Karma' }), pulse({}, { branchId: 'b4', name: 'Eski' }),
    ] } });
    const card = async (name: string) => (await screen.findByRole('heading', { name: `${name} · 2 Oca 2026` }, { timeout: 15_000 })).closest<HTMLElement>('.MuiCard-root')!;
    const [mitte, moda, karma, eski] = [await card('Mitte'), await card('Moda'), await card('Karma'), await card('Eski')];
    expect(mitte).toHaveTextContent('Masa · %75 · €900,00');
    expect(mitte).not.toHaveTextContent('₺');
    expect(moda).toHaveTextContent('Masa · %75 · ₺900,00');
    expect(moda).not.toHaveTextContent('€');
    expect(within(karma).getByRole('alert')).toHaveTextContent('(EUR, TRY)');
    for (const other of [mitte, moda, eski]) expect(within(other).queryByText(NOTICE)).toBeNull();
    expect(eski).toHaveTextContent('Masa · %75 · 900,00');
    expect(text(eski)).not.toMatch(MONEY_SIGN);
  });

  it('satış ekranındaki kasa penceresi ve kapanış sonucu para birimi alanı olmadan da lira yazar', async () => {
    const closing = { cash: 51_100, card: 0, mobile: 0, totalDiff: -100, banks: [{ name: 'Banka', amount: 51_500 }], diff: { cash: -100, card: 0, mobile: 0 },
      system: { cash: 51_200, card: 0, mobile: 0, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 51_300, refund: 0 },
      fiscalZ: { status: 'OK' as const, expected: 53_100, amount: 53_200, devices: [{ deviceId: 'd', name: 'Ön kasa', number: 'Z-1', status: 'OK' as const, expected: 53_400, amount: 53_400 }] } };
    const result = render(<ClosingResult data={closing} dismiss={() => undefined}/>);
    for (const amount of ['-₺1,00', '₺511,00', '₺512,00', '₺513,00', '₺515,00', '₺531,00', '₺532,00', '₺534,00']) expect(screen.getByRole('dialog')).toHaveTextContent(amount);
    result.unmount();

    const state = { id: 'd', session: { id: 's', opening: 50_000, cashierId: 'c', cashier: 'Ece' }, closed: false, day: '2026-01-02', timezone, from, to, suggested: null,
      canReport: true, canOpenDrawer: false, canApprove: true, people: [], terminals: [], expenses: [], categories: [], denominations: [20_000],
      control: { open: [table], pending: 0, pendingVoid: 0, approvals: 0, manual: 0, issues: 0 },
      timeline: [{ id: 'g', kind: 'IN', actor: 'Ece', createdAt: from, amount: 54_100, reason: 'Bozuk' }] } as State;
    const api = { drawer: { get: vi.fn().mockResolvedValue(state) } } as unknown as PosApi;
    for (const [initial, amounts] of [['history', ['₺541,00']], ['close', ['₺450,00', 'Kalan ₺50,00', '₺200,00 × adet']]] as const) {
      const till = render(<Drawer api={api} memberId="c" initial={initial} dismiss={() => undefined} lock={() => undefined} onDayEnd={vi.fn()}/>);
      await screen.findByText('Ece · Açılış ₺500,00');
      for (const amount of amounts) expect(screen.getByRole('dialog')).toHaveTextContent(amount);
      till.unmount();
    }
  });

  describe('panelde kasa sayfası', () => {
    const count = { cash: 51_100, card: 51_200, mobile: 51_300, totalDiff: 51_400, banks: [{ name: 'Banka', amount: 51_500 }], diff: { cash: 51_600, card: 51_700, mobile: 51_800 },
      system: { cash: 52_100, card: 52_200, mobile: 52_300, courier: 52_400, cashPayout: 52_500, collections: 52_600, expenses: 52_700, flow: 52_800, refund: 52_900 },
      fiscalZ: { status: 'OK', expected: 53_100, amount: 53_200, difference: 53_300, devices: [{ deviceId: 'd', name: 'Ön kasa', number: 'Z-1', status: 'OK', expected: 53_400, amount: 53_400, difference: 53_500 }] } };
    const recorded = ['500,00', '511,00', '512,00', '513,00', '514,00', '515,00', '516,00', '517,00', '518,00', '521,00', '522,00', '523,00', '524,00', '525,00', '526,00', '527,00', '528,00', '529,00',
      '531,00', '532,00', '533,00', '534,00', '535,00', '541,00', '-542,00'];
    const open = async (item: Pulse, money: Money) => {
      const access = ownerAccess();
      access.permissions.POS_REPORTS_VIEW = 'ACCOUNT';
      renderApp('/panel/satis-ekrani/kasa', { token: 'tok', accountId: ACCOUNT_ID, routes: {
        ...signedInRoutes(access),
        'GET /pos-admin/drawers': [item],
        [`GET /pos-admin/drawers/${item.branchId}`]: {
          stats: stats(money), manage: false,
          sessions: [{ id: 's', openedAt: from, openedBy: 'Ece', opening: 50_000, closedBy: 'Can', status: 'SUBMITTED', businessDate: '2026-01-02T00:00:00.000Z', snapshot: count }],
          timeline: [{ id: 'g', kind: 'IN', actor: 'Ece', createdAt: from, amount: 54_100, reason: 'Bozuk' }],
          issues: [{ id: 'i', receipt: 'F-9', types: ['PAYMENTS'], diff: -54_200 }],
        },
      } });
      await screen.findByText('Kasa açılışları ve Z kayıtları', undefined, { timeout: 15_000 });
      return screen.getByRole('main');
    };
    const amounts = (main: HTMLElement) => text(main).replace(/−/g, '-');
    const download = () => screen.getByRole('button', { name: 'Ödeme işlemlerini indir' });

    it.each(single)('%s: açılış, sayım, Z, hareket ve uyuşmazlık aynı birimde; ödeme dosyası iner', async (_, money, symbol, other) => {
      const main = await open(pulse(money), money);
      for (const amount of recorded) expect(amounts(main)).toContain(amount.replace(/^-?/, (sign) => sign + symbol));
      expect(main).not.toHaveTextContent(other);
      expect(download()).toBeEnabled();
      fireEvent.click(download());
      expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'kasa-odemeleri.csv');
    });

    it('karma günde kasa sayımları işaretsiz kalır, toplamlar ve ödeme dosyası kapanır', async () => {
      const main = await open(mixedPulse(), mixed);
      for (const amount of recorded) expect(amounts(main)).toMatch(new RegExp(`(^|[^₺€\\d.])${amount.replace('.', '\\.')}`));
      expect(amounts(main)).not.toMatch(/[₺€]5[1-4]\d,00/);
      expect(within(main).getAllByText(NOTICE)).toHaveLength(2);
      expect(main).not.toHaveTextContent('1.220,00');
      expect(download()).toBeDisabled();
      fireEvent.click(download());
      expect(saveBlob).not.toHaveBeenCalled();
    });

    it('eski sunucuda sayfanın hiçbir tutarında para işareti yok', async () => {
      const main = await open(pulse({}), {});
      for (const amount of recorded) expect(amounts(main)).toContain(amount);
      expect(amounts(main)).not.toMatch(/[₺€$£]/);
      expect(download()).toBeEnabled();
    });
  });
});

it('erken başlayan dokunma beklemeyi yeniler ve uzun basış gün sonu almaz', async () => {
  const { post } = show('close');
  const save = await screen.findByText('Sayımı kaydet ve Z al');
  vi.useFakeTimers();
  try {
    fireEvent.click(save);
    const confirm = screen.getByText('Günü kapat');
    act(() => vi.advanceTimersByTime(599));
    expect(confirm).toBeDisabled();
    fireEvent.pointerDown(confirm);
    act(() => vi.advanceTimersByTime(599));
    expect(confirm).toBeDisabled();
    act(() => vi.advanceTimersByTime(400));
    fireEvent.pointerUp(confirm);
    fireEvent.click(confirm, { detail: 1 });
    expect(post).not.toHaveBeenCalled();
    expect(confirm).toBeEnabled();
    fireEvent.pointerDown(confirm);
    fireEvent.pointerUp(confirm);
    fireEvent.click(confirm, { detail: 1 });
    expect(post).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it('ekran geç açılırsa sırada kalan veya iptal edilen dokunuş günü kapatmaz', async () => {
  const { post } = show('close');
  const save = await screen.findByText('Sayımı kaydet ve Z al');
  vi.useFakeTimers();
  try {
    fireEvent.click(save);
    const confirm = screen.getByText('Günü kapat');
    act(() => vi.advanceTimersByTime(749));
    expect(confirm).toBeDisabled();
    act(() => vi.advanceTimersByTime(751));
    expect(confirm).toBeEnabled();
    const early = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(early, 'timeStamp', { value: performance.now() - 200 });
    fireEvent(confirm, early);
    fireEvent.click(confirm, { detail: 1 });
    expect(post).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(750));
    fireEvent.pointerDown(confirm);
    fireEvent.pointerCancel(confirm);
    fireEvent.click(confirm, { detail: 1 });
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(confirm, { detail: 0 });
    expect(post).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

describe('Süresi dolan kasa', () => {
  const till = { businessDate: state.day, acceptsUntil: to, expired: true };
  const open = [{ id: 'masa', openedAt: from, name: 'Masa 18', total: 1200, unpaid: 500, stale: true }];
  it('gider yerine kapanışı gösterir, açık masayı devreder ve gerçekleşen sayıyı sunucudan alır', async () => {
    const { post } = show('expense', { till, control: { ...control, open } });
    expect(await screen.findByText(/Kasanın süresi doldu/)).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Giderler' })).toBeDisabled();
    expect(screen.queryByText('Gider ekle')).toBeNull();
    expect(screen.getByText(/Masa 18/)).toBeVisible();
    expect(screen.getByText(/Sonraki kasaya devredilecek/)).toHaveTextContent('1');
    post.mockResolvedValue({ carriedTickets: 2, cash: 0, card: 0, mobile: 0, totalDiff: 0, banks: [],
      diff: { cash: 0, card: 0, mobile: 0 }, system: { cash: 0, card: 0, mobile: 0 } });
    fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
    expect(screen.getAllByText(/Sonraki kasaya devredilecek/)).toHaveLength(2);
    await waitFor(() => expect(screen.getByText('Günü kapat')).toBeEnabled(), { timeout: 2500 });
    fireEvent.click(screen.getByText('Günü kapat'));
    expect(await screen.findByText(/Devredilen açık adisyon/)).toHaveTextContent('2');
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ sessionId: 's' }));
  });
  it.each(['pending', 'pendingVoid', 'couriers', 'approvals'])('%s bekliyorsa devre rağmen kapanışı durdurur', async key => {
    show('cash', { till, control: { ...control, open, [key]: 1 } });
    expect(await screen.findByText('Sayımı kaydet ve Z al')).toBeDisabled();
  });
  it('normal kasada açık adisyonu devir saymaz', async () => {
    show('close', { till: { ...till, expired: false }, control: { ...control, open } });
    expect(await screen.findByText('Sayımı kaydet ve Z al')).toBeDisabled();
    expect(screen.queryByText(/Sonraki kasaya devredilecek/)).toBeNull();
  });
});

describe('yanıt kaybı', () => {
  it.each(['gider','hareket','açılış'])('%s için ikinci dokunuş aynı kaydı bulur', async kind => {
    const { post } = show(kind === 'gider' ? 'expense' : 'cash', { acceptsRequestId: true, ...(kind === 'açılış' ? { session: null } : {}) });
    const records = new Set<string>();
    post.mockImplementation(async (_url, body) => {
      records.add(body.clientRequestId ?? 'anonymous-' + post.mock.calls.length);
      if (post.mock.calls.length === 1) throw new TypeError('lost');
      return kind === 'hareket' ? { ok: true, duplicate: true } : { id: 'g', duplicate: true };
    });
    if (kind === 'gider') {
      fireEvent.click(await screen.findByText('Sarf'));
      fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '120' } });
    } else if (kind === 'hareket') {
      fireEvent.change(await screen.findByLabelText('Tutar (₺)'), { target: { value: '120' } });
      fireEvent.change(screen.getByLabelText('Neden'), { target: { value: 'Avans' } });
    }
    const button = await screen.findByText(kind === 'gider' ? 'Gider ekle' : kind === 'hareket' ? 'Kaydet' : 'Kasayı aç');
    fireEvent.click(button);
    await screen.findByText(/Sonuç alınamadı/);
    fireEvent.click(button);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post).toHaveBeenCalledTimes(2);
    expect(records.size).toBe(1);
    expect(post.mock.calls[0][1]).toEqual(post.mock.calls[1][1]);
    if (kind === 'açılış') expect(screen.getByText(/Güncel kasa oturumunu/)).toBeVisible();
  });
});

describe('kasa kayıt sınırları', () => {
  it('onaydan sonra aynı tutarlı yeni gider için farklı kimlik gönderir', async () => {
    const { post } = show('expense', { acceptsRequestId: true });
    for (let n = 0; n < 2; n++) {
      fireEvent.click(await screen.findByText('Sarf'));
      fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '120' } });
      fireEvent.click(screen.getByText('Gider ekle'));
      await waitFor(() => expect(post).toHaveBeenCalledTimes(n + 1));
    }
    expect(post).toHaveBeenCalledTimes(2);
    const ids = post.mock.calls.map(call => call[1].clientRequestId);
    expect(ids.every(id => typeof id === 'string' && id.length === 36)).toBe(true);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('belirsiz yanıtta başka türde bir işlem göndermez', async () => {
    const { post } = show('cash', { acceptsRequestId: true });
    post.mockRejectedValueOnce(new TypeError('lost'));
    fireEvent.change(await screen.findByLabelText('Tutar (₺)'), { target: { value: '120' } });
    fireEvent.change(screen.getByLabelText('Neden'), { target: { value: 'Avans' } });
    fireEvent.click(screen.getByText('Kaydet'));
    await screen.findByText(/Sonuç alınamadı/);
    fireEvent.click(screen.getByRole('tab', { name: /Gider/ }));
    fireEvent.click(await screen.findByText('Sarf'));
    fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '120' } });
    await act(async () => fireEvent.click(screen.getByText('Gider ekle')));
    expect(post).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Önce bekleyen işlemi/)).toBeVisible();
    expect(post).toHaveBeenCalledTimes(1);
  });
});

it('kasa ekranı kapanıp yeniden açıldığında giderin işlem numarası korunur', async () => {
  const post = vi.fn().mockRejectedValueOnce(new TypeError('lost')).mockResolvedValue({ id: 'g', duplicate: true });
  const get = vi.fn().mockResolvedValue({ ...state, id: 'retry', acceptsRequestId: true });
  const api = { drawer: { get, post } } as unknown as PosApi;
  for (let i = 1; i <= 2; i++) {
    const view = render(<Drawer api={api} memberId="u" initial="expense" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>);
    fireEvent.click(await screen.findByText('Sarf'));
    fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '120' } });
    fireEvent.click(screen.getByText('Gider ekle'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(i));
    view.unmount();
  }
  expect(post.mock.calls[0][1].clientRequestId).toBeTruthy();
  expect(post.mock.calls[0][1].clientRequestId).toBe(post.mock.calls[1][1].clientRequestId);
});

it('eski sunucuda kayıp yanıttan sonra kimliksiz tekrar yerine hareketleri yeniler', async () => {
  const { post, get } = show('expense', { id: 'old' });
  post.mockRejectedValueOnce(new TypeError('lost'));
  fireEvent.click(await screen.findByText('Sarf'));
  fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '120' } });
  fireEvent.click(screen.getByText('Gider ekle'));
  expect(await screen.findByText(/Tekrar kaydetmeden önce/)).toBeVisible();
  expect(get).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][1]).not.toHaveProperty('clientRequestId');
  expect(screen.getByRole('tab', { name: 'Hareketler' })).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(screen.getByText('Kontrol ettim'));
});

describe('yanıt belirsizliği', () => {
  async function startExpense(id: string, supported = true, canReport = true) {
    const controls = show('expense', { id, acceptsRequestId: supported, canReport });
    controls.post.mockRejectedValueOnce(new TypeError('lost'));
    fireEvent.click(await screen.findByText('Sarf'));
    fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '120' } });
    fireEvent.click(screen.getByText('Gider ekle'));
    await screen.findByText(/Sonuç alınamadı/);
    return controls;
  }

  it.each([401, 403, 429])('ikinci istek %i alırsa ilk işlem numarası korunur', async status => {
    const { post } = await startExpense('retry-' + status);
    post.mockRejectedValueOnce(new ApiError(status, 'Bekle'));
    fireEvent.click(screen.getByText('Gider ekle'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    fireEvent.click(screen.getByText('Gider ekle'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(new Set(post.mock.calls.map(call => call[1].clientRequestId)).size).toBe(1);
  });

  it('hareketleri görmeyen kasiyere görmediği listeyi onaylatmaz', async () => {
    const { post } = await startExpense('restricted', false, false);
    expect(screen.queryByText('Kontrol ettim')).toBeNull();
    expect(screen.getByText(/yetkili/)).toBeVisible();
    fireEvent.click(screen.getByText('Yetkili ile kontrol ettim'));
    expect(screen.getByLabelText('Gider tutarı (₺)')).toHaveValue('');
    expect(screen.getByRole('textbox', { name: /Açıklama/ })).toHaveValue('');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('eski sunucuya dönüşte kaydı kimliksiz yenilemez', async () => {
    const { get, post } = await startExpense('rollback');
    get.mockResolvedValue({ ...state, id: 'rollback' });
    fireEvent.click(screen.getByText('Yenile'));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByText('Gider ekle'));
    await screen.findByText(/Önce bekleyen işlemi/);
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('sonucu öğren', () => {
  async function missingReceipt(id: string) {
    const { post, get } = show('expense', { id, acceptsRequestId: true });
    post.mockRejectedValueOnce(new TypeError('lost'));
    fireEvent.click(await screen.findByText('Sarf'));
    fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '120' } });
    fireEvent.click(screen.getByText('Gider ekle'));
    await screen.findByText('Sonucu öğren');
    return { post, get, key: post.mock.calls[0][1].clientRequestId };
  }

  it('yalnız okur, sonucu tutar ve şube saatiyle gösterir, sekme uyarısını kaldırır', async () => {
    const { get, post, key } = await missingReceipt('found');
    // Uyarı, düğme çizildikten sonra bağlanır; yüklü makinede yazı daha önce görünebilir.
    await waitFor(() => expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false));
    get.mockResolvedValueOnce({ recorded: true, kind: 'EXPENSE', amount: 12000, createdAt: from });
    fireEvent.click(screen.getByText('Sonucu öğren'));
    expect(await screen.findByText(/Kayıt bulundu · Gider · .*120,00.*05:00/)).toBeVisible();
    expect(get.mock.calls.map(call => call[0])).toEqual(['/day-end', '/drawers/requests/' + key, '/day-end']);
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Sonucu öğren')).toBeNull();
    await waitFor(() => expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true));
  });

  it('kayıt yoksa kendiliğinden yazmaz, ayrı dokunuşla aynı kimliği gönderir', async () => {
    const { get, post, key } = await missingReceipt('missing');
    get.mockResolvedValueOnce({ recorded: false });
    fireEvent.click(screen.getByText('Sonucu öğren'));
    await screen.findByText(/Kaydedilmemiş görünüyor/);
    expect(post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Gideri tekrar gönder'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1].clientRequestId).toBe(key);
  });

  it('sorgu da kaybolursa aynı numarayı tekrar sorgular', async () => {
    const { get, post, key } = await missingReceipt('lost-query');
    get.mockRejectedValueOnce(new Error('Kesinti')).mockResolvedValueOnce({ recorded: false });
    fireEvent.click(screen.getByText('Sonucu öğren'));
    await screen.findByText('Kesinti');
    fireEvent.click(screen.getByText('Sonucu öğren'));
    await screen.findByText(/Kaydedilmemiş görünüyor/);
    expect(get.mock.calls.slice(-2)).toEqual(Array(2).fill(['/drawers/requests/' + key]));
    expect(post).toHaveBeenCalledTimes(1);
  });
});
