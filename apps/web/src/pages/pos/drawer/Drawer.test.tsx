import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ClosingResult, Drawer, type DrawerView } from './Drawer';
import { ClosingLink, PulseCard, paymentsCsv } from './Panel';
import { Report, Timeline, ZReport } from './Report';
import { FiscalZ, kurus, localInput, Pulse, State, Stats } from './types';
import type { PosApi } from '../posApi';

const from = '2026-01-02T02:00:00Z';
const to = '2026-01-03T02:00:00Z';
const timezone = 'Europe/Istanbul';
const control = { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 };
const state: State = {
  from, to, timezone, day: '2026-01-02', id: 'd', session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Görevli' },
  closed: false, suggested: 200, canReport: true, canApprove: false, canOpenDrawer: true, control, people: [], terminals: [],
  expenses: [], categories: [{ id: 'cat', name: 'Sarf' }], denominations: [50000,50], timeline: [],
};
function show(initial: DrawerView, changes: Partial<State> = {}) {
  const lock = vi.fn();
  const post = vi.fn().mockResolvedValue({ id: 'g' });
  const get = vi.fn().mockResolvedValue({ ...state, ...changes });
  const view = render(<Drawer api={{ drawer: { get, post } } as unknown as PosApi} memberId="u" initial={initial} dismiss={vi.fn()} lock={lock}
    onDayEnd={async request => view.rerender(<ClosingResult data={await request} dismiss={lock}/>)}/>);
  return { post, get, lock };
}
describe('Kasa ekranı', () => {
  it('sonuç gösterildikten 10 saniye sonra PIN ekranına döner', () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    const data = { cash: 0, card: 0, mobile: 0, totalDiff: 0, banks: [], diff: { cash: 0, card: 0, mobile: 0 },
      system: { cash: 0, card: 0, mobile: 0, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } };
    const view = render(<ClosingResult data="pending" dismiss={dismiss}/>);
    try {
      vi.advanceTimersByTime(500);
      view.rerender(<ClosingResult data={data} dismiss={dismiss}/>);
      vi.advanceTimersByTime(9999);
      expect(dismiss).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(dismiss).toHaveBeenCalledOnce();
    } finally { view.unmount(); vi.useRealTimers(); }
  });
  it('önceki kapanıştan tutar önerir ve değişikliği kuruşla yollar', async () => {
    const { post } = show('cash',{ session: null });
    const input = await screen.findByLabelText('Açılış tutarı (₺)');
    expect(input).toHaveValue('2,00');
    fireEvent.change(input,{ target: { value: '20,05' } });
    fireEvent.click(screen.getByText('Kasayı aç'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/drawers/d/open',{ opening: 2005 }));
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
    await waitFor(() => expect(post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ offlineQueueAck: true })));
  });
  it('küpürler ve banka satırlarıyla kapanır, fark sonrası PIN ekranına döner', async () => {
    const { post, lock } = show('close');
    post.mockResolvedValue({ fiscalZ: { status: 'OK', expected: 501, amount: 501, difference: 0,
      devices: [{ deviceId: 'd', name: 'Ön kasa', number: 'Z-12', status: 'OK', expected: 501, amount: 501, difference: 0 }] }, cash: 50050, card: 501, mobile: 0, totalDiff: 0, banks: [], diff: { cash: 0, card: 0, mobile: 0 },
      system: { cash: 50050, card: 501, mobile: 0, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } });
    for (const input of await screen.findAllByLabelText(/× adet/)) fireEvent.change(input,{ target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Banka adı'),{ target: { value: 'Örnek' } });
    fireEvent.change(screen.getByLabelText('Kart (₺)'),{ target: { value: '5,01' } });
    fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
    await screen.findByText(/Toplam fark/);
    expect(screen.getByText(/Z alındı · Tutarlar eşleşti/)).toBeVisible();
    expect(screen.getByText(/Ön kasa · Z-12/)).toBeVisible();
    expect(post).toHaveBeenCalledWith('/day-end',expect.objectContaining({ banks: [{ name: 'Örnek', amount: 501 }],
      denominations: [{ value: 50000,count: 1 },{ value: 50,count: 1 }] }));
    fireEvent.click(screen.getByText('PIN ekranına dön'));
    expect(lock).toHaveBeenCalled();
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
    expect(screen.getByText('2026-01-02 05:00')).toBeVisible();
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
