import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountPosHealth } from './AccountPosHealth';

const query = vi.hoisted(() => vi.fn());
vi.mock('./platformApi', () => ({ usePlatformQuery: query }));

const checkedAt = '2026-05-01T12:00:00Z';
const base = {
  branchId: 'a', businessName: 'Karaali Pide', name: 'Çarşı',
  paymentPending: 0, voidPending: 0, refundPending: 0, printFailed: 0, printBacklog: 0,
  terminals: [], printers: [], callers: [], delivery: [], phoneOrders: false,
};
const branches = [
  { ...base, paymentPending: 2, printFailed: 1, field: [
    { key: 'first', title: 'Saha baskısı', status: 'failed', checkedAt, required: true },
    { key: 'later', title: 'Bekleniyor', status: 'pending', checkedAt },
    { key: 'extra', title: 'Köprü testi', status: 'failed', checkedAt },
  ] },
  { ...base, branchId: 'b', name: 'Üsküdar', voidPending: 1 },
  { ...base, branchId: 'c', name: 'Işık', refundPending: 4, printBacklog: 3 },
  { ...base, branchId: 'd', name: 'İskele', printFailed: 4 },
  { ...base, branchId: 'e', name: 'Dükkan', terminals: [
    { id: 'private-device-id', releaseSeenAt: checkedAt, releaseHealth: 'error', releaseVersion: 'pilot' },
  ] },
  { ...base, branchId: 'f', name: 'Koru' },
];

function mount(rows: object[] = branches) {
  query.mockReturnValue({ data: { checkedAt, branches: rows }, isSuccess: true, isFetching: false });
  render(<AccountPosHealth accountId="account" />);
  return userEvent.setup();
}
const filter = (name: RegExp) => screen.getByRole('button', { name });
const branchSelect = () => screen.getByLabelText('Tanılama şubesi');
const search = () => screen.getByLabelText('İşletme veya şube ara');
const options = () => within(branchSelect()).getAllByRole('option').slice(1).map(o => (o as HTMLOptionElement).value);

describe('Destek · şube tarama', () => {
  beforeEach(() => { query.mockReset(); });
  it('yeniden açılan zorunlu testi ilk kurulumdan ve arızadan ayırır', async () => {
    const task = { key: 'GETIR', title: 'Yeni mağaza kontrolü', status: 'pending', required: true, revision: 2 };
    const actor = mount([{ ...base, field: [task] }, { ...branches[5], field: [{...task,revision:0}] }]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    const button = filter(/Yeniden doğrulanacak saha testi/);
    expect(button).toHaveTextContent('1 şube · 1 kayıt');
    await actor.click(button);
    expect(options()).toEqual(['a']);
    expect(screen.getByText('Yeni mağaza kontrolü')).toBeVisible();
    expect(screen.queryByText(/Şube ekibiyle başarısız/)).toBeNull();
  });
  it('aynı şubeyi genel sayıda bir kez sayar ve tek başına bekleyen iptal veya iadeyi de bulur', async () => {
    const actor = mount();
    await actor.click(screen.getByText('Kasa raporunu getir'));
    expect(screen.getByText(/6 şube · 5 şubede/)).toBeVisible();
    const payment = filter(/Bekleyen ödeme, iptal veya iade/);
    expect(payment).toHaveTextContent('3 şube · 7 kayıt');
    await actor.click(payment);
    expect(options()).toEqual(['a', 'b', 'c']);
    expect(screen.getByText(/2 şubedeki bekleyen/)).toBeVisible();
    await actor.selectOptions(branchSelect(), 'b');
    expect(screen.getByText(/tekrar tahsilat/)).toBeVisible();
    await actor.click(filter(/Başarısız baskı/));
    expect(options()).toEqual(['a', 'd']);
    expect(screen.queryByText(/tekrar tahsilat/)).toBeNull();
    expect(filter(/Başarısız baskı/)).toHaveTextContent('2 şube · 5 kayıt');
    await actor.click(filter(/Başarısız saha testi/));
    expect(filter(/Başarısız saha testi/)).toHaveTextContent('1 şube · 2 kayıt');
    expect(screen.getByText(/Saha baskısı \(zorunlu\)/)).toBeVisible();
    expect(screen.getByText(/tekrar tahsilat/)).toBeVisible();
    expect(screen.getByText(/Çift baskıyı önlemek/)).toBeVisible();
  });
  it('Türkçe arama ve sorun filtresi birlikte çalışır, boş sonuçta toplamlar ve temizleme görünür kalır', async () => {
    const actor = mount();
    await actor.click(screen.getByText('Kasa raporunu getir'));
    await actor.type(search(), 'ISIK karaali');
    expect(options()).toEqual(['c']);
    await actor.click(filter(/Başarısız baskı/));
    expect(screen.getByText(/Arama ve filtreye uyan şube yok/)).toBeVisible();
    expect(screen.getByText(/5 şubedeki bekleyen/)).toBeVisible();
    expect(branchSelect()).toBeDisabled();
    expect(filter(/Bekleyen ödeme, iptal veya iade/)).toHaveTextContent('3 şube · 7 kayıt');
    await actor.click(screen.getByText('Filtreleri temizle'));
    expect(options()).toHaveLength(6);
    expect(search()).toHaveValue('');
    expect(filter(/Tüm şubeler/)).toHaveAttribute('aria-pressed', 'true');
  });
  it('baskı kuyruğu ile hata sayılarını ayırır ve aramaya cihaz kimliği katmaz', async () => {
    const actor = mount();
    await actor.click(screen.getByText('Kasa raporunu getir'));
    await actor.click(filter(/Baskı kuyruğu/));
    expect(options()).toEqual(['c']);
    await actor.click(filter(/Sürüm raporunda hata/));
    expect(options()).toEqual(['e']);
    expect(screen.getByText(/Cihaz verilerini silmeyin/)).toBeVisible();
    await actor.type(search(), 'private-device-id');
    expect(branchSelect()).toBeDisabled();
  });
  it('manuel telefon siparişi açıkken duraklatılan çağrıları ve QR menüyü ayrı gösterir', async () => {
    const actor = mount([{ ...base, posEnabled: true, phoneOrders: true, callerPaused: true, callerEnabled: false, qrPaused: true }]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    expect(screen.getByText('Telefon siparişi açık.')).toBeVisible();
    expect(screen.getByText(/Android çağrı bildirimleri Market üzerinden/)).toBeVisible();
    expect(screen.getByText(/Müşterilerin QR menüye erişimi/)).toBeVisible();
    expect(screen.queryByText(/cihazı şubeyle eşleyin/)).toBeNull();
  });
  it('POS kapalıyken açık kalan tahsilat riskini gizlemez', async () => {
    const actor = mount([{ ...base, posEnabled: false, voidPending: 1, callerEnabled: false }]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    expect(screen.getByText(/Bu şubede POS modülü kapalı/)).toBeVisible();
    expect(screen.getByText(/tekrar tahsilat/)).toBeVisible();
    expect(screen.getByText(/Android çağrı bildirimleri kapalı/)).toBeVisible();
  });
  it('kalabalık hesapta son şubeyi işletme adına göre bulur', async () => {
    const actor = mount(Array.from({ length: 300 }, (_, i) => ({ ...base, branchId: String(i), businessName: 'İşletme ' + i })));
    await actor.click(screen.getByText('Kasa raporunu getir'));
    await actor.type(search(), 'isletme 299');
    expect(options()).toEqual(['299']);
    expect(screen.getByRole('heading', { name: 'İşletme 299 · Çarşı' })).toBeVisible();
  });
});
