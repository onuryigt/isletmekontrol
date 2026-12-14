import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { MyAccess } from '../../../api/types';
import type { MenuAdmin } from '../../../lib/pos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from '../stock/fixtures';
import { barcodeIndex, labelDefaults, matchBarcodes } from './catalogBarcodes';

function panel(path: string, routes: Record<string, unknown>) {
  const owner = ownerAccess();
  const access = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true, SALES: true } } as MyAccess;
  return renderApp(path, { accountId: ACCOUNT_ID, token: 'deneme', routes: {
    ...signedInRoutes(access),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }],
    ...routes,
  } });
}

const menu = {
  categories: [{ id: 'ana', printLabel: true }, { id: 'alt', parentId: 'ana' }],
  items: [
    { id: 'a', name: 'Sade', menuCategoryId: 'alt', barcode: '001', barcodes: ['002'], optionGroupIds: ['g'] },
    { id: 'b', name: 'Sütlü', menuCategoryId: 'alt', printLabel: false, barcode: '003', optionGroupIds: ['g'], optionGroupHidden: { g: ['orta'] } },
    { id: 'c', name: 'Arşivde', menuCategoryId: 'alt', barcode: '001', archived: true },
  ],
  portions: [
    { id: 'orta', name: 'Orta', groupId: 'g', barcode: 'ORT' },
    { id: 'buyuk', name: 'Büyük', groupId: 'g', barcode: 'BUY' },
  ],
} as unknown as MenuAdmin;

it('X-14 X-16 üst kategoriden etiket devralır, gizli porsiyonu ve arşivi dışlar', () => {
  expect(labelDefaults(menu).map(i => i.id)).toEqual(['a']);
  expect(matchBarcodes(barcodeIndex(menu), '001,002\r\n003;ORT\tBUY|YOK')).toEqual({
    total: 6, counts: { a: 3, b: 1 }, missing: ['YOK'], ambiguous: ['BUY'],
  });
});

it('X-16/07–12 boş sonuç ve seçim, yapıştırma, sayı, eşleşmeyen ve çakışan kodlar', async () => {
  panel('/panel/satis-ekrani/etiketler', {
    'GET /pos/menu': menu, 'GET /pos/printers': [], 'GET /pos/labels/changed': { items: [], size: 'A4' },
  });
  expect(await screen.findByText('Henüz ürün seçilmedi.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Ürün ara'), { target: { value: 'yok' } });
  expect(await screen.findByText('Ürün bulunamadı.')).toBeVisible();
  fireEvent.click(screen.getByText('Barkod listesi yapıştır'));
  fireEvent.change(screen.getByLabelText('Barkodlar'), { target: { value: '001\n002;BUY 404' } });
  expect(screen.getByText('4 barkod · 1 ürün')).toBeVisible();
  expect(screen.getByText(/seçilmedi · BUY/)).toBeVisible();
  expect(screen.getByText(/bulunamadı · 404/)).toBeVisible();
  fireEvent.click(screen.getByText('Eşleştir'));
  expect(screen.getByLabelText('Sade')).toBeChecked();
  expect(screen.getByLabelText('Adet')).toHaveValue(2);
  expect(screen.getByLabelText('Sütlü')).not.toBeChecked();
  fireEvent.click(screen.getByText('Etiket tercihi açık olanlar (1)'));
  expect(screen.getByLabelText('Adet')).toHaveValue(1);
});

it('A·P-169/11–16 üç sıralama, kullanım kilidi, silmeden vazgeçme ve onay', async () => {
  const user = userEvent.setup();
  const path = '/pos/fiscal/' + BRANCH_ID;
  const { api } = panel('/panel/satis-ekrani/mali', {
    ['GET ' + path]: { devices: [], failures: [], methods: [], states: [], profiles: [], terminals: [], items: [{ id: 'i', name: 'Sade', taxRateBp: 1000, fiscalTaxGroupId: 'a' }],
      groups: [{ id: 'a', name: 'Z grubu', rateBp: 1000, fiscalDepartment: 1, history: [] }, { id: 'b', name: 'A grubu', rateBp: 2000, fiscalDepartment: 2, history: [] }] },
    ['DELETE ' + path + '/group/b']: { deleted: true },
  });
  await user.click(await screen.findByRole('tab', { name: 'KDV grupları' }));
  for (const [label, first] of [['Ad', 'A'], ['KDV oranı', 'Z'], ['POS sırası', 'Z']]) {
    await user.click(screen.getByLabelText('Grup sırası'));
    await user.click(await screen.findByRole('option', { name: label }));
    expect(screen.getAllByText(/grubu · %/)[0]).toHaveTextContent(first + ' grubu');
  }
  await user.click(screen.getByLabelText('Z grubu işlemleri'));
  expect(await screen.findByRole('menuitem', { name: 'Sil' })).toHaveAttribute('aria-disabled', 'true');
  await user.keyboard('{Escape}');
  for (const action of ['Vazgeç', 'Sil']) {
    await user.click(await screen.findByLabelText('A grubu işlemleri'));
    await user.click(await screen.findByRole('menuitem', { name: 'Sil' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'KDV grubu silinsin mi?' }));
    expect(api.find('DELETE', path + '/group/b')).toHaveLength(0);
    await user.click(dialog.getByRole('button', { name: action }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  expect(api.find('DELETE', path + '/group/b')).toHaveLength(1);
});

it('X-15/10–16 ad sırasını değiştirir, türü ve iki rapor bağlantısını gösterir', async () => {
  panel('/panel/satis-raporlari/gruplar', {
    'GET /sales-report-groups': { canManage: true, groups: [
      { id: 'a', name: 'Z grubu', reportType: 'BOTH', items: [] }, { id: 'b', name: 'A grubu', reportType: 'PRODUCT', items: [] },
    ] },
  });
  expect(await screen.findByText('Rapor grubu rehberi')).toBeVisible();
  expect((await screen.findAllByText(/^[AZ] grubu$/))[0]).toHaveTextContent('A grubu');
  fireEvent.click(screen.getByText(/Ada göre/));
  expect(screen.getAllByText(/^[AZ] grubu$/)[0]).toHaveTextContent('Z grubu');
  const row = within(screen.getByText('Her ikisi').closest('tr')!);
  expect(row.getByText('Opsiyonları aç')).toHaveAttribute('href', '/panel/satis-raporlari/product-options?groupId=a');
  expect(row.getByText('Raporu aç')).toHaveAttribute('href', '/panel/satis-raporlari/sell-counts?groupId=a');
});

it('X-24/09,13–15 tek reçete için hesaplar, eksik geçmişi atlar ve aralığı gizler', async () => {
  const cost = { id: 'r', name: 'Sade', kind: 'MENU', cost: 100, costMin: 80, costMax: 120, salePrice: 200, grossProfit: 100, margin: 50 };
  const { api } = renderApp('/panel/stok/maliyet', { ...signedIn, routes: {
    ...baseRoutes(stockAccess()),
    'GET /stock/costs': { items: [cost], total: { count: 1, incomplete: 0, averageMargin: 50, lowMargin: 1 }, canManage: true },
    'GET /stock/costs/r': { ...cost, lines: [], groups: [], history: [
      { ...cost, createdAt: '2026-01-08T12:00:00Z' }, { ...cost, id: 'eski', incomplete: true, createdAt: '2026-01-06T12:00:00Z' },
    ] },
    'POST /stock/costs/recalculate': { changed: 1 },
  } });
  fireEvent.click(await screen.findByText('Sade'));
  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findByText('Brüt kâr grafiği · 1 kayıt')).toBeVisible();
  const chart = dialog.getByRole('img');
  expect(chart.querySelectorAll('line')).toHaveLength(1);
  fireEvent.click(dialog.getByLabelText('En düşük ve en yüksek kârı göster'));
  expect(chart.querySelectorAll('line')).toHaveLength(0);
  fireEvent.click(dialog.getByText('Yeniden hesapla'));
  await waitFor(() => expect(api.find('POST', '/stock/costs/recalculate')[0].body).toEqual({ businessId: BUSINESS_ID, recipeId: 'r' }));
});
