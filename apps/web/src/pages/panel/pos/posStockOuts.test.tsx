import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { SalePackage } from '../../../lib/pos';
import { POS_PATHS } from '../../../lib/posPanel';
import { STOCK_OUT_REASON_CHOICES, stockOutReasonLabel } from '../../../lib/stockOutReasons';
import { freshEmotionCache } from '../../../test/emotion';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { makeTheme } from '../../../theme';
import { StockOutDialog } from '../../pos/StockOutDialog';
import { categoryPaths, itemSections, optionSections, type StockOutBoard, type StockOutSummary } from './PosStockOutsPage';

const OTHER = '66666666-6666-4666-8666-666666666666';
const CAT_DRINK = 'c1000000-0000-4000-8000-000000000001';
const CAT_HOT = 'c1000000-0000-4000-8000-000000000002';
const CAY = 'a1000000-0000-4000-8000-000000000001';
const SALEP = 'a1000000-0000-4000-8000-000000000002';
const TOST = 'a1000000-0000-4000-8000-000000000003';
const YULAF = 'b1000000-0000-4000-8000-000000000001';

const board = (marks: StockOutBoard['marks'] = []): StockOutBoard => ({
  branch: { id: BRANCH_ID, name: 'Kadıköy', timezone: 'Europe/Istanbul' },
  categories: [
    { id: CAT_DRINK, name: 'İçecekler', parentId: null },
    { id: CAT_HOT, name: 'Sıcak', parentId: CAT_DRINK },
  ],
  items: [
    { id: CAY, name: 'Çay', categoryId: CAT_DRINK, saleUnit: 'PIECE', groupIds: ['g'] },
    { id: SALEP, name: 'Salep', categoryId: CAT_HOT, saleUnit: 'PIECE', groupIds: [] },
    { id: TOST, name: 'Tost', categoryId: null, saleUnit: 'PIECE', groupIds: [] },
  ],
  optionGroups: [{ id: 'g', name: 'Süt', options: [{ id: YULAF, name: 'Yulaf' }, { id: 'b2', name: 'Laktozsuz' }] }],
  marks,
});

const mark = (over: Partial<StockOutBoard['marks'][number]> = {}): StockOutBoard['marks'][number] => ({
  id: 'm1', kind: 'ITEM', menuItemId: CAY, optionId: null, name: 'Çay', remaining: null, soldOut: true, reason: 'NOT_DELIVERED', setByName: 'Selin', createdAt: '2026-12-21T09:00:00Z', ...over,
});

function app(routes: Record<string, Route>, branches = [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }]) {
  const owner = ownerAccess();
  const access: MyAccess = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { ...owner.modules, POS: true } };
  return renderApp(POS_PATHS.stockOuts, { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /me/branches': branches, ...routes } });
}

describe('tükendi panosu yardımcıları', () => {
  it('alt kategori yolunu "Üst / Alt" yazar, kategorisizleri en sona koyar', () => {
    const b = board();
    expect(categoryPaths(b.categories).get(CAT_HOT)).toBe('İçecekler / Sıcak');
    expect(itemSections(b, '', false).map((s) => [s.title, s.rows.map((r) => r.name)])).toEqual([
      ['İçecekler', ['Çay']],
      ['İçecekler / Sıcak', ['Salep']],
      ['Kategorisiz', ['Tost']],
    ]);
  });

  it('"yalnız kapalılar" ve arama süzer; seçenek aramasında grup adı da eşleşir', () => {
    const b = board([mark(), mark({ id: 'm2', kind: 'OPTION', menuItemId: null, optionId: YULAF, name: 'Süt: Yulaf', reason: null })]);
    expect(itemSections(b, '', true).flatMap((s) => s.rows.map((r) => r.name))).toEqual(['Çay']);
    expect(itemSections(b, 'tos', false).flatMap((s) => s.rows.map((r) => r.name))).toEqual(['Tost']);
    expect(optionSections(b, 'süt', false)[0].rows.map((r) => r.name)).toEqual(['Süt: Yulaf', 'Süt: Laktozsuz']);
    expect(optionSections(b, '', true)[0].rows.map((r) => r.name)).toEqual(['Süt: Yulaf']);
  });

  it('sebep adları: tanınmayan ya da boş değer sebepsiz sayılır', () => {
    expect(stockOutReasonLabel('NOT_DELIVERED')).toBe('Malzeme gelmedi');
    expect(stockOutReasonLabel(null)).toBe('Sebep belirtilmedi');
    expect(stockOutReasonLabel('NONE')).toBe('Sebep belirtilmedi');
    expect(stockOutReasonLabel('XYZ')).toBe('Sebep belirtilmedi');
    expect(STOCK_OUT_REASON_CHOICES).toHaveLength(6);
  });
});

describe('Tükenen ürünler sayfası', () => {
  it('bütün kataloğu kategori başlıklarıyla gösterir; sebep seçerek panelden kapatır', async () => {
    const user = userEvent.setup();
    const { api } = app({
      'GET /pos/branch-stock-outs/board': board([mark()]),
      'PUT /pos/branch-stock-outs': { ok: true, out: true, name: 'Tost', reason: 'MACHINE_FAULT', changed: true },
    });
    expect(await screen.findByRole('heading', { name: 'Kategorisiz' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'İçecekler / Sıcak' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Ürünler (1 kapalı)' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Malzeme gelmedi')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Tost: satışa kapat' }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Satışa kapat' }));
    await user.click(dlg.getByRole('radio', { name: 'Cihaz arızası' }));
    await user.click(dlg.getByRole('button', { name: 'Satışa kapat' }));
    await waitFor(() => expect(api.find('PUT', '/pos/branch-stock-outs')).toHaveLength(1));
    expect(api.find('PUT', '/pos/branch-stock-outs')[0].body).toEqual({ branchId: BRANCH_ID, out: true, reason: 'MACHINE_FAULT', remaining: null, menuItemId: TOST });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('M20: yarın saatiyle kendiliğinden açılış seçilir ve işarette gösterilir', async () => {
    const user = userEvent.setup();
    const reopenAt = new Date(Date.now() + 26 * 3_600_000).toISOString();
    const { api } = app({
      'GET /pos/branch-stock-outs/board': board([mark(), { ...mark(), id: 'm2', menuItemId: SALEP, name: 'Salep', reopenAt }]),
      'PUT /pos/branch-stock-outs': { ok: true },
    });
    expect(await screen.findByText(/^Kendiliğinden açılır: /)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Tost: satışa kapat' }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Satışa kapat' }));
    await user.click(dlg.getByRole('combobox', { name: 'Kendiliğinden satışa aç' }));
    await user.click(await screen.findByRole('option', { name: 'Yarın' }));
    const time = dlg.getByLabelText('Saat');
    await user.clear(time);
    await user.type(time, '07:30');
    await user.click(dlg.getByRole('button', { name: 'Satışa kapat' }));
    await waitFor(() => expect(api.find('PUT', '/pos/branch-stock-outs')[0]?.body).toEqual({ branchId: BRANCH_ID, out: true, reopenTime: '07:30', reopenTomorrow: true, reason: null, remaining: null, menuItemId: TOST }));
  });

  it('kapalı ürünü onayla satışa açar; sebepsiz kapatma reason: null gönderir', async () => {
    const user = userEvent.setup();
    const { api } = app({ 'GET /pos/branch-stock-outs/board': board([mark()]), 'PUT /pos/branch-stock-outs': { ok: true } });
    await user.click(await screen.findByRole('button', { name: 'Çay: satışa aç' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Satışa aç' })).getByRole('button', { name: 'Satışa aç' }));
    await waitFor(() => expect(api.find('PUT', '/pos/branch-stock-outs')[0]?.body).toEqual({ branchId: BRANCH_ID, out: false, menuItemId: CAY }));

    await user.click(await screen.findByRole('button', { name: 'Salep: satışa kapat' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Satışa kapat' })).getByRole('button', { name: 'Satışa kapat' }));
    await waitFor(() => expect(api.find('PUT', '/pos/branch-stock-outs')[1]?.body).toEqual({ branchId: BRANCH_ID, out: true, reason: null, remaining: null, menuItemId: SALEP }));
  });

  it('kapatılamazsa hata pencerede kalır', async () => {
    const user = userEvent.setup();
    app({ 'GET /pos/branch-stock-outs/board': board(), 'PUT /pos/branch-stock-outs': reply(403, { message: 'Bu şubenin satış ekranını yönetme yetkiniz yok.' }) });
    await user.click(await screen.findByRole('button', { name: 'Tost: satışa kapat' }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Satışa kapat' }));
    await user.click(dlg.getByRole('button', { name: 'Satışa kapat' }));
    expect(await dlg.findByText('Bu şubenin satış ekranını yönetme yetkiniz yok.')).toBeVisible();
  });

  it('seçenekler sekmesi, arama ve "yalnız kapalılar" boş durumları', async () => {
    const user = userEvent.setup();
    app({ 'GET /pos/branch-stock-outs/board': board() });
    await user.type(await screen.findByRole('textbox', { name: 'Ürün ara' }), 'pizza');
    expect(screen.getByText('Aramaya uyan sonuç yok')).toBeVisible();
    await user.clear(screen.getByRole('textbox', { name: 'Ürün ara' }));
    await user.click(screen.getByRole('switch', { name: 'Yalnız satışa kapalılar' }));
    expect(screen.getByText('Satışa kapalı ürün yok')).toBeVisible();
    await user.click(screen.getByRole('switch', { name: 'Yalnız satışa kapalılar' }));
    await user.click(screen.getByRole('tab', { name: 'Seçenekler' }));
    expect(screen.getByRole('heading', { name: 'Süt' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Süt: Yulaf: satışa kapat' })).toBeVisible();
  });

  it('katalog boşsa ve pano okunamazsa ilgili durumu gösterir', async () => {
    app({ 'GET /pos/branch-stock-outs/board': { ...board(), items: [], optionGroups: [], categories: [] } });
    expect(await screen.findByText('Kapatılacak ürün yok')).toBeVisible();
  });

  it('pano hatası', async () => {
    app({ 'GET /pos/branch-stock-outs/board': reply(500, { message: 'Sunucu hatası' }) });
    expect(await screen.findByText('Sunucu hatası')).toBeVisible();
  });

  it('bütün şubeler görünümü sebebe ve şubeye göre özetler, sebebe göre süzer', async () => {
    const user = userEvent.setup();
    const summary: StockOutSummary = {
      business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: 'Europe/Istanbul' },
      total: 3,
      reasons: [{ reason: 'NOT_DELIVERED', count: 2 }, { reason: 'NONE', count: 1 }],
      branches: [{ id: BRANCH_ID, name: 'Kadıköy', timezone: 'Europe/Istanbul', count: 2 }, { id: OTHER, name: 'Bornova', timezone: 'Europe/Istanbul', count: 1 }],
      items: [
        { ...mark(), branchId: BRANCH_ID },
        { ...mark({ id: 'm2', menuItemId: TOST, name: 'Tost', reason: null }), branchId: BRANCH_ID },
        { ...mark({ id: 'm3', name: 'Çay' }), branchId: OTHER },
      ],
    };
    const { api } = app({ 'GET /pos/branch-stock-outs/board': board(), 'GET /pos/stock-outs/summary': summary }, [
      { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
      { id: OTHER, name: 'Bornova', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Bütün şubeler' }));
    expect(await screen.findByText('Sebebe göre (3 kapalı)')).toBeVisible();
    expect(api.find('GET', '/pos/stock-outs/summary')[0].query.get('businessId')).toBe(BUSINESS_ID);
    const byBranch = within(screen.getByRole('list', { name: 'Şubeye göre' }));
    expect(byBranch.getByText('2 kapalı')).toBeVisible();
    expect(byBranch.getByText('1 kapalı')).toBeVisible();
    const list = () => within(screen.getByRole('list', { name: 'Satışa kapalılar' }));
    expect(list().getAllByRole('listitem')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Sebep belirtilmedi · 1' }));
    expect(list().getAllByRole('listitem')).toHaveLength(1);
    expect(list().getByText('Tost')).toBeVisible();
  });

  it('özet boşsa her şeyin satışta olduğunu söyler', async () => {
    const user = userEvent.setup();
    app({ 'GET /pos/branch-stock-outs/board': board(), 'GET /pos/stock-outs/summary': { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: 'Europe/Istanbul' }, total: 0, reasons: [], branches: [], items: [] } }, [
      { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
      { id: OTHER, name: 'Bornova', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Bütün şubeler' }));
    expect(await screen.findByText('Bütün şubelerde her şey satışta')).toBeVisible();
  });
});

describe('satış ekranı tükendi penceresinde kapatma sebebi', () => {
  const pkg = {
    version: 1,
    terminal: { timezone: 'Europe/Istanbul' },
    categories: [],
    items: [{ id: CAY, name: 'Çay', categoryId: null, groupIds: [], soldOut: true, saleUnit: 'PIECE', remaining: null }],
    optionGroups: [],
  } as unknown as SalePackage;

  it('kapalı ürünün sebebi seçilir; sunucuya sebep ve mevcut sayaç gider', async () => {
    const user = userEvent.setup();
    const toggle = vi.fn().mockResolvedValue(undefined);
    const loadMarks = vi.fn().mockResolvedValue([{ id: 'm', menuItemId: CAY, optionId: null, name: 'Çay', reason: null, setByName: 'Ali', createdAt: '2026-12-21T09:00:00Z' }]);
    render(
      <CacheProvider value={freshEmotionCache()}>
        <ThemeProvider theme={makeTheme('light')}>
          <StockOutDialog open pkg={pkg} onClose={() => undefined} onToggle={toggle} loadMarks={loadMarks} />
        </ThemeProvider>
      </CacheProvider>,
    );
    await user.click(await screen.findByRole('combobox', { name: 'Çay kapatma sebebi' }));
    await user.click(await screen.findByRole('option', { name: 'Stok bitti' }));
    await waitFor(() => expect(toggle).toHaveBeenCalledWith({ menuItemId: CAY }, true, null, 'SOLD_OUT'));
    // Sebep değişince işaretler yeniden okunur.
    await waitFor(() => expect(loadMarks.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('işaret bilgisi yoksa sebep seçimi gösterilmez', async () => {
    render(
      <CacheProvider value={freshEmotionCache()}>
        <ThemeProvider theme={makeTheme('light')}>
          <StockOutDialog open pkg={pkg} onClose={() => undefined} onToggle={vi.fn()} />
        </ThemeProvider>
      </CacheProvider>,
    );
    expect(await screen.findByRole('switch', { name: 'Çay tükendi' })).toBeChecked();
    expect(screen.queryByRole('combobox', { name: 'Çay kapatma sebebi' })).not.toBeInTheDocument();
  });
});
