import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Drawer, type DrawerView } from './Drawer';
import { PulseCard, paymentsCsv } from './Panel';
import { Report, Timeline } from './Report';
import { kurus, localInput, Pulse, State, Stats } from './types';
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
  render(<Drawer api={{ drawer: { get, post } } as unknown as PosApi} memberId="u" initial={initial} dismiss={vi.fn()} lock={lock}/>);
  return { post, get, lock };
}
describe('Kasa ekranı', () => {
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
  it('küpürler ve banka satırlarıyla kapanır, fark sonrası PIN ekranına döner', async () => {
    const { post, lock } = show('close');
    post.mockResolvedValue({ cash: 50050, card: 501, mobile: 0, totalDiff: 0, banks: [], diff: { cash: 0, card: 0, mobile: 0 },
      system: { cash: 50050, card: 501, mobile: 0, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } });
    for (const input of await screen.findAllByLabelText(/× adet/)) fireEvent.change(input,{ target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Banka adı'),{ target: { value: 'Örnek' } });
    fireEvent.change(screen.getByLabelText('Kart (₺)'),{ target: { value: '5,01' } });
    fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
    await screen.findByText(/Toplam fark/);
    expect(post).toHaveBeenCalledWith('/day-end',expect.objectContaining({ banks: [{ name: 'Örnek', amount: 501 }],
      denominations: [{ value: 50000,count: 1 },{ value: 50,count: 1 }] }));
    fireEvent.click(screen.getByText('PIN ekranına dön'));
    expect(lock).toHaveBeenCalled();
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
    render(<PulseCard item={{ name: 'Şube', open: [], channels, issues: [], alerts: [], missing: 4, total: 0, unpaid: 0 } as unknown as Pulse}/>);
    expect(screen.getByText('Açık adisyon yok.')).toBeVisible();
    for (const c of channels) expect(screen.getByText(new RegExp(c.name + ' · %' + c.percent))).toBeVisible();
    expect(screen.getByText(/Reçetesiz satış · 4/)).toHaveAttribute('href','/panel/stok/satis-dusumu');
  });
  it('X kartından açık listeye iner, ödeme dökümü hücreleri güvenlidir', () => {
    const stats = { from,to,timezone,average: 500,open: [],cards: Array.from({ length: 10 },(_,i) => ({ label: 'Özet '+i,value: i })),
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
