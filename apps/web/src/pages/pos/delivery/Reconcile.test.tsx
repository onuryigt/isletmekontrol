import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Reconcile } from './Reconcile';

const header = 'Sipariş No;Tutar;Durum';
const value = header + '\nABC-1;120,50;Aktif';
const source = { externalId: 'ABC-1', total: 12050, cancelled: false };
const match = { ...source, localTotal: 12050, issues: [] };
const panel = {
  labels: { GETIR: 'Getir', YEMEKSEPETI: 'Yemeksepeti', MIGROS: 'Migros', TRENDYOL: 'Trendyol' },
  platforms: ['GETIR', 'MIGROS', 'TRENDYOL', 'YEMEKSEPETI', 'MAXIJETT', 'FUUDY'].map(platform =>
    ({ platform, configured: true, enabled: false, remoteBranch: 'shop-' + platform })),
};
const setup = async (bridgeMode = true) => {
  const api = { get: vi.fn().mockResolvedValue({ ...panel, bridgeMode }), post: vi.fn().mockResolvedValue({ rows: [match] }) };
  const view = render(<Reconcile api={api} branchId="a" />);
  await screen.findByLabelText('Yemek platformu');
  const input = (text: string) => fireEvent.change(screen.getByLabelText('Platform raporu (CSV)'), { target: { value: text } });
  const compare = () => fireEvent.click(screen.getByRole('button', { name: 'Siparişleri karşılaştır' }));
  return { api, input, compare, switchBranch: () => view.rerender(<Reconcile api={api} branchId="b" />) };
};

describe('Paket sipariş karşılaştırması', () => {
  it.each([true, false])('yalnız dört yemek platformunu sunar ve sadece seçili mağaza ile ayrıştırılmış satırları iletir (%s)', async bridge => {
    const { api, input, compare } = await setup(bridge);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(screen.getByText(/Listede olmayan siparişler taranmaz/)).toBeVisible();
    expect(screen.getByText(/ABC-1;120,50;Aktif/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Yemek platformu'), { target: { value: 'MIGROS' } });
    input(value);
    compare();
    expect(await screen.findByText('1 eşleşti')).toBeVisible();
    expect(api.post.mock.calls).toEqual([['/reconcile/MIGROS', { remoteBranch: 'shop-MIGROS', rows: [source] }]]);
    fireEvent.click(screen.getByText('Raporu temizle'));
    expect(screen.queryByText('Karşılaştırma sonucu')).toBeNull();
    expect(screen.getByLabelText('Platform raporu (CSV)')).toHaveValue('');
  });

  it('yapılandırılmamış kanala veya kuryeye karşılaştırma göndermez', async () => {
    const api = { get: vi.fn().mockResolvedValue({ ...panel, platforms: [
      { ...panel.platforms[0], configured: false }, panel.platforms[4], { ...panel.platforms[1], remoteBranch: ' ' },
    ] }), post: vi.fn() };
    render(<Reconcile api={api} branchId="a" />);
    expect(await screen.findByText(/yapılandırılmış yemek platformu yok/)).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('kişisel veri içeren fazladan sütunu sunucuya iletmez ve hataya kopyalamaz', async () => {
    const { api, input, compare } = await setup();
    input(value + ';ornek@example.invalid');
    compare();
    expect(screen.getByRole('alert')).not.toHaveTextContent('ornek@example.invalid');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('birden çok uyarıyı satır bazında sayar, siparişten önce kaydedilen iptali ayrı gösterir', async () => {
    const { api, input, compare } = await setup();
    input(value + '\nABC-2;0;İptal\nABC-3;10;İptal\nABC-4;20;Aktif');
    api.post.mockResolvedValue({ rows: [
      match,
      { externalId: 'ABC-2', total: 0, cancelled: true, localTotal: null, issues: ['STOP_ONLY'] },
      { externalId: 'ABC-3', total: 1000, cancelled: true, localTotal: 1200, issues: ['TOTAL', 'REVIEW_REFUND'] },
      { externalId: 'ABC-4', total: 2000, cancelled: false, localTotal: null, issues: ['MISSING'] },
    ] });
    compare();
    expect(await screen.findByText('4 satır kontrol edildi')).toBeVisible();
    expect(screen.getByText('1 eşleşti')).toBeVisible();
    expect(screen.getByText('2 inceleme gerekli')).toBeVisible();
    expect(screen.getByText('1 iptal kaydı')).toBeVisible();
    expect(screen.getByText(/İptal siparişten önce kaydedildi/)).toBeVisible();
    expect(screen.getByText(/Ödemeyi ve iade durumunu/)).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox'));
    const list = within(screen.getByRole('list'));
    expect(list.getAllByRole('listitem')).toHaveLength(2);
    expect(list.queryByRole('button')).toBeNull();
    expect(api.post).toHaveBeenCalledOnce();
  });

  it.each(['input', 'platform', 'branch'])('%s değiştiğinde geciken yanıt görünmez', async change => {
    const { api, input, compare, switchBranch } = await setup();
    let complete!: () => void;
    api.post.mockReturnValueOnce(new Promise(resolve => { complete = () => resolve({ rows: [match] }); }));
    input(value);
    compare();
    expect(screen.getByRole('button', { name: /Karşılaştırılıyor/ })).toBeDisabled();
    if (change === 'input') input(value + 'X');
    if (change === 'platform') fireEvent.change(screen.getByLabelText('Yemek platformu'), { target: { value: 'TRENDYOL' } });
    if (change === 'branch') switchBranch();
    await act(async () => complete());
    expect(screen.queryByText('Karşılaştırma sonucu')).toBeNull();
    if (change !== 'input') expect(screen.getByLabelText('Platform raporu (CSV)')).toHaveValue('');
  });

  it.each([[], [match, match], [{ ...match, total: 11 }], [{ ...match, issues: ['other'] }],
    [{ ...match, externalId: 'başka şube' }]].map(rows => ({ rows })))('eksik veya tutarsız sunucu yanıtını başarı saymaz ($rows)', async ({ rows }) => {
    const { api, input, compare } = await setup();
    api.post.mockResolvedValue({ rows });
    input(value);
    compare();
    expect(await screen.findByRole('alert')).toHaveTextContent('Karşılaştırma doğrulanamadı');
    expect(screen.queryByText('Karşılaştırma sonucu')).toBeNull();
  });
});
