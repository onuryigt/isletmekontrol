import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Reconcile } from './Reconcile';
import { fmtMoney } from '../../../lib/format';

const csv = 'Sipariş No;Brüt;İade;Komisyon;Kesinti;Hakediş\nABC-1;120,50;20,50;10;2;88';
const source = { externalId: 'ABC-1', gross: 12050, refund: 2050, commission: 1000, deductions: 200, net: 8800 };
const row = { ...source, localGross: 12050, localRefund: 2050, estimatedCommission: 1000, calculatedNet: 8800, issues: [] };
const setup = async (bridgeMode = false) => {
  const platforms = ['GETIR', 'MIGROS'].map(platform => ({
    platform, configured: true, enabled: true, remoteBranch: 'shop-' + platform, driver: 'bridge',
  }));
  const api = { get: vi.fn().mockResolvedValue({ labels: {}, platforms, bridgeMode }), post: vi.fn().mockResolvedValue({ rows: [row] }) };
  const view = render(<Reconcile api={api} branchId="a" />);
  fireEvent.click(await screen.findByText('Hakediş kontrolü'));
  const input = (text: string) => fireEvent.change(screen.getByLabelText('Hakediş raporu (CSV)'), { target: { value: text } });
  const compare = () => fireEvent.click(screen.getByText('Hakedişi karşılaştır'));
  input(csv);
  return { api, input, compare, switchBranch: () => view.rerender(<Reconcile api={api} branchId="b" />) };
};

describe('Hakediş kontrolü', () => {
  it.each([false, true])('yalnız seçili mağazaya ait alanları kuruşla gönderir, kısmi iadeyi ayrı gösterir (%s)', async bridge => {
    const { api, compare } = await setup(bridge);
    expect(screen.getByText(/platformun çevrimiçi/)).toBeVisible();
    expect(screen.getByText(/banka ödeme kanıtı/)).toBeVisible();
    compare();
    expect(await screen.findByText('Hakediş karşılaştırması')).toBeVisible();
    expect(api.post.mock.calls).toEqual([['/settlement/GETIR', { remoteBranch: 'shop-GETIR', rows: [source] }]]);
    expect(screen.getByText('Kısmi iade')).toBeVisible();
    expect(screen.getByText('1 inceleme gerekli')).toBeVisible();
    expect(within(screen.getByRole('list')).queryByRole('button')).toBeNull();
    fireEvent.click(screen.getByText('Raporu temizle'));
    expect(screen.queryByText('Hakediş karşılaştırması')).toBeNull();
  });

  it('hesap doğru olsa bile negatif hakedişi incelemeye ayırır', async () => {
    const { api, input, compare } = await setup();
    input(csv.split('\n')[0] + '\nABC-2;50;50;0;5;-5');
    api.post.mockResolvedValue({ rows: [{
      externalId: 'ABC-2', gross: 5000, refund: 5000, commission: 0, deductions: 500, net: -500,
      localGross: 5000, localRefund: 5000, estimatedCommission: 0, calculatedNet: -500, issues: [],
    }] });
    compare();
    expect(await screen.findByText('1 inceleme gerekli')).toBeVisible();
    expect(screen.getByText('Negatif hakediş')).toBeVisible();
    expect(screen.getByText(/bağımsız olarak doğrulanmaz/)).toBeVisible();
    expect(screen.queryByText('Hesap tutarlı')).toBeNull();
  });

  it('negatif hakedişleri toplar, net farkını gösterir, filtre toplamları değiştirmez', async () => {
    const { api, input, compare } = await setup();
    input(csv + '\nABC-2;50;50;0;5;-6\nABC-3;1;0;0;0;1');
    api.post.mockResolvedValue({ rows: [
      row,
      { externalId: 'ABC-2', gross: 5000, refund: 5000, commission: 0, deductions: 500, net: -600,
        localGross: 5000, localRefund: 5000, estimatedCommission: 0, calculatedNet: -500, issues: ['NET', 'CANCELLED'] },
      { externalId: 'ABC-3', gross: 100, refund: 0, commission: 0, deductions: 0, net: 100,
        localGross: 100, localRefund: 0, estimatedCommission: 0, calculatedNet: 100, issues: [] },
    ] });
    compare();
    expect(await screen.findByText('2 inceleme gerekli')).toBeVisible();
    expect(screen.getByText(/rapordaki tutarlarla hesaplanan/)).toBeVisible();
    expect(screen.getByText(/Sipariş iptal edilmiş/)).toBeVisible();
    expect(screen.getByText('Hesap tutarlı')).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText('ABC-3')).toBeNull();
    expect(screen.getByText('Hakediş · ' + fmtMoney(8300))).toBeVisible();
    expect(screen.getByText('Hesaplanan net · ' + fmtMoney(8400))).toBeVisible();
  });

  it('eksik kasayı ve birden fazla uyumsuzluğu sipariş bazında sayar', async () => {
    const { api, input, compare } = await setup();
    input(csv + '\nABC-2;50;0;0;0;50');
    api.post.mockResolvedValue({ rows: [
      { ...row, localGross: 13000, localRefund: 0, estimatedCommission: 1300, issues: ['NOT_ONLINE', 'OPEN', 'GROSS', 'REFUND', 'COMMISSION'] },
      { externalId: 'ABC-2', gross: 5000, refund: 0, commission: 0, deductions: 0, net: 5000,
        localGross: null, localRefund: null, estimatedCommission: null, calculatedNet: 5000, issues: ['MISSING', 'CONFLICT'] },
    ] });
    compare();
    expect(await screen.findByText('2 inceleme gerekli')).toBeVisible();
    for (const phrase of [/tahsilatı platform/, /henüz kapanmadı/, /Brüt tutar kasadan/, /İade tutarı kasadan/,
      /kasa tahmininden/, /kasada bulunamadı/, /çelişen kayıt/]) expect(screen.getByText(phrase)).toBeVisible();
  });

  it('fazladan sütunu göndermez ve kullanıcıya yansıtmaz', async () => {
    const { api, input, compare } = await setup();
    input(csv + ';ornek@example.invalid');
    compare();
    expect(screen.getByRole('alert')).not.toHaveTextContent('ornek@example.invalid');
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each(['input', 'mode', 'platform', 'branch'])('%s değişirse gecikmiş sonuç gösterilmez', async change => {
    const { api, input, compare, switchBranch } = await setup();
    let complete!: () => void;
    api.post.mockReturnValueOnce(new Promise(resolve => { complete = () => resolve({ rows: [row] }); }));
    compare();
    expect(screen.getByText(/Hakediş karşılaştırılıyor/)).toBeDisabled();
    if (change === 'input') input(csv + '0');
    if (change === 'mode') fireEvent.click(screen.getByText('CSV ile karşılaştır'));
    if (change === 'platform') fireEvent.change(screen.getByLabelText('Yemek platformu'), { target: { value: 'MIGROS' } });
    if (change === 'branch') switchBranch();
    await act(async () => complete());
    expect(screen.queryByText('Hakediş karşılaştırması')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([[], [row, row], [{ ...row, commission: 1 }], [{ ...row, issues: ['other'] }],
    [{ ...row, calculatedNet: 1 }], [{ ...row, localGross: null }], [{ ...row, externalId: 'another' }]].map(rows => ({ rows })))(
    'tutarsız veya eksik yanıtları reddeder %#', async ({ rows }) => {
      const { api, compare } = await setup();
      api.post.mockResolvedValue({ rows });
      compare();
      expect(await screen.findByRole('alert')).toHaveTextContent('Hakediş raporu doğrulanamadı');
      expect(screen.queryByText('Hakediş karşılaştırması')).toBeNull();
    });
});

it('eksik oranı ayrı bildirir ve çelişen tahmini reddeder', async () => {
  const { api, compare } = await setup();
  const missing = { ...row, issues: ['CONFLICT'], rateMissing: true };
  api.post.mockResolvedValueOnce({ rows: [{ ...missing, estimatedCommission: null }] });
  compare();
  expect(await screen.findByText(/Komisyon oranı eksik/)).toBeVisible();
  expect(screen.getByText(/kayıtları da karşılaştırın/)).toBeVisible();
  api.post.mockResolvedValueOnce({ rows: [missing] });
  compare();
  expect(await screen.findByRole('alert')).toHaveTextContent('Hakediş raporu doğrulanamadı');
});

it.each([true, false])('eksik oranın yanında sipariş çelişkisini ayrı gösterir (%s)', async receiptConflict => {
  const { api, compare } = await setup();
  api.post.mockResolvedValueOnce({ rows: [{
    ...row, issues: ['CONFLICT'], rateMissing: true, estimatedCommission: null, receiptConflict,
  }] });
  compare();
  expect(await screen.findByText(/Komisyon oranı eksik/)).toBeVisible();
  expect(!!screen.queryByText(/çelişen kayıt/)).toBe(receiptConflict);
  expect(screen.queryByText(/kayıtları da karşılaştırın/)).toBeNull();
});

it('sipariş çelişkisini sorunsuz gösteren yanıtı reddeder', async () => {
  const { api, compare } = await setup();
  api.post.mockResolvedValueOnce({ rows: [{ ...row, receiptConflict: true }] });
  compare();
  expect(await screen.findByRole('alert')).toHaveTextContent('Hakediş raporu doğrulanamadı');
});

it.each([['COMMISSION'], ['COMMISSION', 'CONFLICT'], ['CONFLICT']].map(issues => ({issues})))('güncel sunucuda eksik oranı yanlış tahmin saymaz ($issues)', async ({issues}) => {
  const { api, compare } = await setup();
  api.post.mockResolvedValueOnce({ rows: [{ ...row, issues, commissionMissing: true, estimatedCommission: null }] });
  compare();
  expect(await screen.findByText(/Komisyon oranı eksik/)).toBeVisible();
  expect(screen.queryByText(/Komisyon, kasa tahmininden farklı/)).toBeNull();
  expect(!!screen.queryByText(/çelişen kayıt/)).toBe(issues.includes('CONFLICT'));
});

it('eksik oran ile tahmini komisyon aynı anda gelirse raporu reddeder', async () => {
  const { api, compare } = await setup();
  api.post.mockResolvedValueOnce({ rows: [{ ...row, issues: ['COMMISSION'], commissionMissing: true }] });
  compare();
  expect(await screen.findByRole('alert')).toHaveTextContent('Hakediş raporu doğrulanamadı');
});
