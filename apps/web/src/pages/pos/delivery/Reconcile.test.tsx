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
    ({ platform, configured: true, enabled: platform !== 'TRENDYOL', driver: platform === 'MIGROS' ? undefined : 'bridge', remoteBranch: 'shop-' + platform })),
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

const history = {
  day: '2026-01-01', timezone: 'Europe/Istanbul', platform: 'GETIR', remoteBranch: 'shop-GETIR',
  count: 1, rows: [match], localOnly: ['LOCAL-1'],
};
const changeDay = (day: string) => fireEvent.change(screen.getByLabelText('Şube günü'), { target: { value: day } });
const compareDay = () => fireEvent.click(screen.getByRole('button', { name: 'Günü karşılaştır' }));
async function daily() {
  const view = await setup();
  fireEvent.click(screen.getByText('Günlük rapor'));
  expect(screen.getByText('Günü karşılaştır')).toBeDisabled();
  expect(screen.queryByText(/Listede olmayan/)).toBeNull();
  changeDay(history.day);
  view.api.post.mockResolvedValue(history);
  return view;
}

describe('Şubenin günlük test raporu', () => {
  it('demo modunda günlük sorgu sunmaz', async () => {
    await setup(false);
    expect(screen.queryByText('Günlük rapor')).toBeNull();
  });
  it('sürücü yoksa günlük sorguyu gizler, kapalı kanalda etkinleştirme yolunu gösterir', async () => {
    const { api } = await setup();
    const platform = screen.getByLabelText('Yemek platformu');
    fireEvent.change(platform, { target: { value: 'MIGROS' } });
    expect(screen.queryByText('Günlük rapor')).toBeNull();
    fireEvent.change(platform, { target: { value: 'TRENDYOL' } });
    expect(screen.getByText('Günlük rapor')).toBeDisabled();
    expect(screen.getByText(/bu kanalı etkinleştirin/)).toBeVisible();
    expect(screen.getByLabelText('Platform raporu (CSV)')).toBeVisible();
    expect(api.post).not.toHaveBeenCalled();
  });
  it('yerel günü dönüştürmeden iletir ve yalnız kasadaki kayıtları ayrı incelemeye ayırır', async () => {
    const { api } = await daily();
    compareDay();
    expect(await screen.findByText('1 eşleşti')).toBeVisible();
    expect(api.post.mock.calls).toEqual([['/history/GETIR', { remoteBranch: 'shop-GETIR', day: history.day }]]);
    expect(screen.getByText(/2026-01-01 · Europe\/Istanbul/)).toBeVisible();
    const local = within(screen.getByRole('region', { name: 'Yalnız kasada görünenler' }));
    expect(local.getByText('LOCAL-1')).toBeVisible();
    expect(local.getByText(/komşu günleri/)).toBeVisible();
    expect(local.queryByRole('button')).toBeNull();
    changeDay('2026-01-02');
    expect(screen.queryByText('LOCAL-1')).toBeNull();
    expect(screen.queryByText('1 eşleşti')).toBeNull();
  });
  it('platform boşsa kasadaki kaydı gizlemez, eşleşme iddiasında bulunmaz', async () => {
    const { api } = await daily();
    api.post.mockResolvedValue({ ...history, count: 0, rows: [] });
    compareDay();
    expect(await screen.findByText(/Platform bu gün için sipariş döndürmedi/)).toBeVisible();
    expect(screen.getByText('LOCAL-1')).toBeVisible();
    expect(screen.queryByText(/eşleşti/i)).toBeNull();
  });
  it.each(['date', 'mode', 'platform', 'branch'])('%s değişince geç gelen raporu göstermez', async change => {
    const { api, switchBranch } = await daily();
    let complete!: () => void;
    api.post.mockReturnValueOnce(new Promise(resolve => { complete = () => resolve(history); }));
    compareDay();
    expect(screen.getByText(/Gün sorgulanıyor/)).toBeDisabled();
    if (change === 'date') changeDay('2026-01-02');
    if (change === 'mode') fireEvent.click(screen.getByText('CSV ile karşılaştır'));
    if (change === 'platform') fireEvent.change(screen.getByLabelText('Yemek platformu'), { target: { value: 'MIGROS' } });
    if (change === 'branch') switchBranch();
    await act(async () => complete());
    expect(screen.queryByText('LOCAL-1')).toBeNull();
    expect(screen.queryByText('1 eşleşti')).toBeNull();
  });
  it.each([
    { count: 2 }, { platform: 'MIGROS' }, { day: '2026-01-02' }, { timezone: 'invalid' }, { remoteBranch: 'another' },
    { localOnly: undefined }, { localOnly: ['ABC-1'] }, { localOnly: ['A', 'A'] }, { rows: [{ ...match, issues: ['UNKNOWN'] }] },
    { localOnly: Array.from({ length: 501 }, (_, i) => String(i)) },
    { count: 501, rows: Array.from({ length: 501 }, (_, i) => ({ ...match, externalId: String(i) })) },
  ])('eksik, yanlış veya aşırı uzun yanıtı reddeder %#', async patch => {
    const { api } = await daily();
    api.post.mockResolvedValue({ ...history, ...patch });
    compareDay();
    expect(await screen.findByRole('alert')).toHaveTextContent('Günlük rapor doğrulanamadı');
    expect(screen.queryByText(/eşleşti/i)).toBeNull();
    expect(screen.queryByText('LOCAL-1')).toBeNull();
  });
  it('geçersiz tarihte sunucu hatasını yansıtmaz, önceki sonucu temizler', async () => {
    const { api } = await daily();
    compareDay();
    await screen.findByText('1 eşleşti');
    api.post.mockRejectedValue(new Error('SECRET'));
    compareDay();
    expect(await screen.findByRole('alert')).toHaveTextContent(/gelecek günler sorgulanamaz/);
    expect(screen.queryByText(/SECRET|eşleşti/i)).toBeNull();
  });
});
