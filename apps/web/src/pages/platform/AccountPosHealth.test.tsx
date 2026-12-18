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
  it('dört yemek kanalında yerel, elle bildirilen resmî ve saha sonuçlarını ayırır', async () => {
    const pending = { passed: 0, total: 0, localAt: null, stage: 'pending', stageAt: null };
    const actor = mount([
      { ...base, field: [{ key: 'GETIR', status: 'pending', checkedAt: null }], channelLabs: [
        { platform: 'GETIR', passed: 4, total: 4, localAt: checkedAt, stage: 'failed', stageAt: checkedAt },
        { platform: 'MIGROS', ...pending, localAt: checkedAt, passed: 3, total: 4 },
        { platform: 'TRENDYOL', ...pending },
        { platform: 'YEMEKSEPETI', passed: 4, total: 4, localAt: checkedAt, stage: 'passed', stageAt: checkedAt },
      ] },
      { ...base, branchId: 'b', name: 'Başka şube' },
    ]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    const button = filter(/Başarısız yemek kanalı testi/);
    expect(button).toHaveTextContent('1 şube · 2 kayıt');
    await actor.click(button);
    expect(options()).toEqual(['a']);
    const report = within(screen.getByRole('region', { name: 'Yemek kanalı testleri' }));
    expect(report.queryByRole('button')).toBeNull();
    expect(report.getByText(/elle bildirir/)).toHaveTextContent('canlı bağlantıyı doğrulamaz');
    const getir = report.getByRole('group', { name: 'GetirYemek' });
    expect(getir).toHaveTextContent('Yerel kontrol · 4/4 geçti');
    expect(getir).toHaveTextContent('Resmî test · Başarısız');
    expect(getir).toHaveTextContent('Saha · Bekliyor');
    expect(report.getByRole('group', { name: 'Migros Yemek' })).toHaveTextContent('3/4 geçti');
    expect(report.getByRole('group', { name: 'Trendyol Yemek' })).toHaveTextContent('Çalıştırılmadı');
    expect(report.getByRole('group', { name: 'Yemeksepeti' })).toHaveTextContent('Resmî test · Geçti');
    await actor.click(button);
    await actor.selectOptions(branchSelect(), 'b');
    expect(screen.queryByRole('region', { name: 'Yemek kanalı testleri' })).toBeNull();
  });
  it('kasada kalan ödeme sayısını sunucudaki tahsilat sayısına eklemez', async () => {
    const queue = { pending: 3, payments: 2, reportedAt: checkedAt, oldestAt: '2026-05-01T11:00:00Z' };
    const actor = mount([
      { ...base, paymentPending: 1, terminals: [{id:'device-a', queue}, {id:'device-b', queue:{...queue,pending:1,payments:0}}] },
      { ...base, branchId:'b', name:'Diğer', paymentPending: 2 },
    ]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    expect(filter(/Bekleyen ödeme, iptal veya iade/)).toHaveTextContent('2 şube · 3 kayıt');
    const local = filter(/Cihazda bekleyen işlem/);
    expect(local).toHaveTextContent('1 şube · 4 kayıt');
    await actor.click(local);
    expect(options()).toEqual(['a']);
    expect(screen.getByText(/3 işlem bekliyor · 2 ödeme dahil/)).toBeVisible();
    expect(screen.getByText(/1 işlem bekliyor · 0 ödeme dahil/)).toBeVisible();
    expect(screen.getAllByText(/En eski işlem/)).toHaveLength(2);
    expect(screen.getByText(/Güncelleme başlatmayın/)).toBeVisible();
    expect(screen.queryByText(/device-a|device-b/)).toBeNull();
  });
  it('eski sıfır ile güncel sıfırı ayırır, eski rapordaki bekleyen işi görünür tutar', async () => {
    const current = { pending:0, payments:0, reportedAt:'2026-05-01T11:45:00Z', oldestAt:null };
    const stale = { ...current, reportedAt:'2026-05-01T11:44:59Z' };
    const actor = mount([
      { ...base, terminals:[{id:'a',queue: current}] },
      { ...base, branchId:'b', name:'Diğer', terminals:[{id:'b',queue: stale},{id:'c',queue:{ ...stale, pending:2,payments:1 }}] },
    ]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    await actor.selectOptions(branchSelect(),'a');
    expect(screen.getByText(/Son bildirimde bekleyen işlem yok/)).toBeVisible();
    expect(screen.queryByText(/Güncelleme başlatmayın/)).toBeNull();
    expect(filter(/Cihazda bekleyen işlem/)).toHaveTextContent('1 şube · 2 kayıt');
    const review = filter(/Güncel kuyruk raporu yok/);
    expect(review).toHaveTextContent('1 şube · 2 kasa');
    await actor.click(review);
    expect(options()).toEqual(['b']);
    expect(screen.getAllByText(/Eski kuyruk raporu/)).toHaveLength(2);
    expect(screen.getByText(/Son bildirilen 2 işlem · 1 ödeme dahil/)).toBeVisible();
    expect(screen.queryByText(/Son bildirimde bekleyen işlem yok|0 işlem bekliyor/)).toBeNull();
    expect(screen.getByText(/Güncelleme başlatmayın/)).toBeVisible();
  });
  it('eksik, gelecekteki ve tutarsız raporları boş kuyruk saymaz', async () => {
    const queue = { pending: 0, payments: 0, reportedAt: checkedAt, oldestAt:null };
    const actor = mount([{...base,terminals:[
      {id:'a',queue:null}, {id:'b'}, {id:'c',queue:{...queue,reportedAt:'2026-05-01T12:01:00Z'}},
      {id:'d',queue:{...queue,payments:1}}, {id:'e',queue:{...queue,reportedAt:'invalid'}},
      {id:'f',pairedAt:checkedAt,queue:{...queue,reportedAt:'2026-05-01T11:59:59Z'}},
    ]}]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    expect(filter(/Güncel kuyruk raporu yok/)).toHaveTextContent('1 şube · 6 kasa');
    expect(screen.getAllByText(/Cihaz kuyruğu bilinmiyor/)).toHaveLength(6);
    expect(screen.queryByText(/Son bildirimde bekleyen işlem yok/)).toBeNull();
    expect(screen.getByText(/Güncelleme başlatmayın/)).toBeVisible();
  });
  it('eski eşleşmedeki işlemleri aktif kasadan ve sunucudan ayrı tutar', async () => {
    const previous = { revokedAt: checkedAt, reportedAt: '2026-05-01T10:00:00Z', pending: 6, payments: 4 };
    const actor = mount([
      { ...base, revokedQueueReports: [previous, { ...previous, payments: 0 }] },
      { ...base, branchId: 'b', name: 'Diğer', revokedQueueReports: [] },
    ]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    expect(filter(/Cihazda bekleyen ödeme/)).toHaveTextContent('0 şube · 0 kayıt');
    expect(filter(/Cihazda bekleyen işlem/)).toHaveTextContent('0 şube · 0 kayıt');
    expect(filter(/Bekleyen ödeme, iptal veya iade/)).toHaveTextContent('0 şube · 0 kayıt');
    const history = filter(/Eşleşmesi kaldırılan kasa/);
    expect(history).toHaveTextContent('1 şube · 2 kasa');
    await actor.click(history);
    expect(options()).toEqual(['a']);
    expect(screen.getByText(/6 işlem bekliyordu .*4 ödeme dahil/)).toBeVisible();
    expect(screen.getByText(/canlı değildir/)).toHaveTextContent('karşılaştırmadan işlemleri tekrarlamayın');
  });
  it('yerel ödemeyi sunucu sıfırken de bulur ve kasada yapılacak kontrolleri verir', async () => {
    const queue = { pending: 2, payments: 1, reportedAt: checkedAt, oldestAt: null };
    const actor = mount([
      { ...base, terminals: [{ id: 'a', queue }] },
      { ...base, branchId: 'b', terminals: [{ id: 'b', queue: { ...queue, payments: 0 } }] },
    ]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    const local = filter(/Cihazda bekleyen ödeme/);
    expect(local).toHaveTextContent('1 şube · 1 kayıt');
    await actor.click(local);
    expect(options()).toEqual(['a']);
    expect(screen.getByText(/doğrulamadan yeniden ödeme almayın/)).toBeVisible();
    expect(screen.getByText(/Çakışmaları aç/)).toBeVisible();
    expect(screen.getByText(/PIN istemeyin/)).toBeVisible();
  });
  it('önbellekte eskiyen sıfır kuyruğu güncel göstermez', async () => {
    const queue = { pending: 0, payments: 0, reportedAt: checkedAt, oldestAt: null };
    query.mockReturnValue({ data: { checkedAt, branches: [{ ...base, terminals: [{ id: 'a', queue }] }] },
      dataUpdatedAt: Date.now() - 16 * 60_000, isSuccess: true });
    render(<AccountPosHealth accountId="account" />);
    await userEvent.click(screen.getByText('Kasa raporunu getir'));
    expect(screen.getByText(/Raporun güncelliği/)).toBeVisible();
    expect(screen.getByText(/Bildirilmemiş ödeme olabilir/)).toBeVisible();
    expect(screen.queryByText(/Son bildirimde bekleyen işlem yok/)).toBeNull();
  });
  it.each([true, false])('panel rapor alamazsa eski sonucu saklar, kesintiyi kasaya atfetmez (duraklatıldı %s)', async paused => {
    query.mockReturnValue({ data: { checkedAt, branches: [base] }, isSuccess: paused, isPaused: paused, isError: !paused });
    render(<AccountPosHealth accountId="account" />);
    await userEvent.click(screen.getByText('Kasa raporunu getir'));
    expect(screen.getByRole('alert')).toHaveTextContent(paused ? 'Destek paneli bağlantı bekliyor' : 'Kasa raporu alınamadı');
    expect(screen.getByRole('alert')).toHaveTextContent('sonucu belirsiz ödemeyi tekrarlamayın');
    expect(screen.queryByText(/Hesap genelinde/)).toBeNull();
  });
  it('yeniden açılan zorunlu testi ilk kurulumdan ve arızadan ayırır', async () => {
    const task = { key: 'GETIR', title: 'Yeni mağaza kontrolü', status: 'pending', required: true, revision: 2 };
    const actor = mount([{ ...base, field: [task] }, { ...branches[5], field: [{...task,revision:0}] }]);
    await actor.click(screen.getByText('Kasa raporunu getir'));
    const first = filter(/İlk sonucu beklenen zorunlu saha testi/);
    expect(first).toHaveTextContent('1 şube · 1 kayıt');
    await actor.click(first);
    expect(options()).toEqual(['f']);
    expect(screen.getByText(/zorunlu kontrollerin sonucunu henüz/)).toBeVisible();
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
