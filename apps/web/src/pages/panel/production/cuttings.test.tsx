/** Parçalama: hesaplar, kayıt, stok yetmezse zorlama ve geri alma (docs/sozlesme/parcalama.md). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { Cutting } from '../../../lib/production';
import type { LookupProduct } from '../../../lib/stock';
import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { ADET, baseRoutes, G, KG, signedIn, stockAccess, WH_MAIN } from '../stock/fixtures';
import { cuttingBody, type CuttingDraft, cuttingWaste, newCut, sharesNeeded } from './cuttingDraft';

const PATH = `/panel/stok/uretim?sube=${BRANCH_ID}&sekme=parcalama`;
const card = (id: string, name: string, over: Partial<LookupProduct> = {}): LookupProduct => ({ id, name, code: id, barcodes: [], brand: null, categoryName: 'Et', unitId: 'u-kg', displayUnitId: null, family: 'WEIGHT', lastCost: null, ...over });
const products = [card('p-karkas', 'Kuzu karkas'), card('p-but', 'But'), card('p-kemik', 'Kemik', { unitId: 'u-g', displayUnitId: 'u-kg' }), card('p-tavuk', 'Bütün tavuk', { unitId: 'u-adet', family: 'PIECE' })];
const units = [G, KG, ADET];

const cutting = (over: Partial<Cutting> = {}): Cutting => ({
  id: 'c-1', no: 7, status: 'DONE', businessDate: '2026-12-27',
  branch: { id: BRANCH_ID, name: 'Kadıköy' }, sourceWarehouse: { id: WH_MAIN, name: 'Ana depo' }, outputBranch: { id: BRANCH_ID, name: 'Kadıköy' }, outputWarehouse: { id: WH_MAIN, name: 'Ana depo' },
  product: { id: 'p-karkas', name: 'Kuzu karkas' }, quantity: 10, unit: 'kg', waste: { quantity: 1, unit: 'kg', percent: 10 },
  totalCost: 500000, costIncomplete: false, costHidden: false,
  lines: [{ product: { id: 'p-but', name: 'But' }, quantity: 6, unit: 'kg', yieldPercent: 60, costShareBp: null, cost: 333333, lotNo: null }],
  note: null, createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-27T09:00:00Z', reversed: null, canReverse: true,
  ...over,
});

const routes = (extra: Record<string, unknown> = {}, perms: object = { PRODUCTION_MANAGE: 'ACCOUNT', PRODUCTION_APPROVE: 'ACCOUNT' }) => {
  const a = stockAccess();
  return {
    ...baseRoutes({ ...a, permissions: { ...a.permissions, ...perms } } as MyAccess),
    'GET /production/versions/pending': { items: [] },
    'GET /stock/products/lookup': { items: products, units },
    'GET /production/cuttings': { from: '2026-11-28', to: '2026-12-28', page: 1, pageSize: 50, total: 1, canCreate: true, items: [cutting()] },
    'GET /production/cuttings/c-1': cutting(),
    'GET /production/cuttings/yields': { from: '2026-09-30', to: '2026-12-28', items: [{ product: { id: 'p-karkas', name: 'Kuzu karkas' }, cuttings: 4, wastePercent: 8, pieces: [{ product: { id: 'p-but', name: 'But' }, cuttings: 4, yieldPercent: 58 }, { product: { id: 'p-kemik', name: 'Kemik' }, cuttings: 4, yieldPercent: 30 }] }] },
    'GET /production/cuttings/shortfalls': { from: '2026-11-29', to: '2026-12-28', count: 0, amount: 0, items: [], branches: [] },
    ...extra,
  };
};

describe('parçalama hesapları', () => {
  const draft = (over: Partial<CuttingDraft> = {}): CuttingDraft => ({
    sourceId: WH_MAIN, outputId: '', productId: 'p-karkas', quantity: '10', unitId: 'u-kg', lotId: '', day: '2026-12-28', note: '', shares: false,
    lines: [{ ...newCut('p-but', 'u-kg'), quantity: '6' }, { ...newCut('p-kemik', 'u-g'), quantity: '3000' }],
    ...over,
  });

  it('fire, farklı birimler çevrilerek bulunur; parçalar girenden ağır olamaz', () => {
    expect(cuttingWaste(draft(), products, units)).toEqual({ quantity: 1, percent: 10 });
    expect(cuttingBody(draft({ quantity: '8' }), products, units)).toBe('Parçaların toplamı parçalanan miktarı geçiyor.');
    expect(cuttingBody(draft(), products, units)).toMatchObject({ quantity: 10, lines: [{ productId: 'p-but', quantity: 6, costShareBp: null }, { productId: 'p-kemik', quantity: 3000, unitId: 'u-g' }] });
  });

  it('adetle sayılan üründe pay zorunludur ve toplamı yüzde 100 olmalıdır', () => {
    const d = draft({ productId: 'p-tavuk', unitId: 'u-adet', quantity: '1' });
    expect(sharesNeeded(d, products)).toBe(true);
    expect(cuttingWaste(d, products, units)).toBeNull();
    expect(cuttingBody(d, products, units)).toBe('But: maliyet payını 0 ile 100 arasında yazın.');
    const share = (a: string, b: string) => cuttingBody({ ...d, lines: [{ ...d.lines[0], share: a }, { ...d.lines[1], share: b }] }, products, units);
    expect(share('60', '30')).toBe('Maliyet paylarının toplamı yüzde 100 olmalı.');
    expect(share('100', '0')).toMatchObject({ lines: [{ costShareBp: 10000 }, { costShareBp: 0 }] });
  });

  it('aynı parça iki kez yazılamaz', () => {
    const d = draft();
    expect(cuttingBody({ ...d, lines: [d.lines[0], { ...newCut('p-but', 'u-kg'), quantity: '1' }] }, products, units)).toMatch(/But iki kez yazılmış/);
  });
});

describe('parçalama ekranı', () => {
  it('alışılmış parçaları önerir, fireyi gösterir; stok yetmezse aynı kimlikle zorlar', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({ 'POST /production/cuttings': (req: { body: { force?: boolean } }) => (req.body.force ? cutting() : reply(409, { statusCode: 409, code: 'INSUFFICIENT_STOCK', message: 'Kuzu karkas yetmiyor.' })) }), // i18n-ignore: test verisi
    });
    await user.click(await screen.findByRole('button', { name: 'Yeni parçalama' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni parçalama' });
    if (!within(dialog).queryByText(/Ana depo/)) {
      await user.click(within(dialog).getByRole('combobox', { name: /Çıkan depo/ }));
      await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    }
    await user.type(await within(dialog).findByRole('combobox', { name: /Parçalanan ürün$|Parçalanan ürün \*/ }), 'Kuzu');
    await user.click(await screen.findByRole('option', { name: /Kuzu karkas/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /Parçalanan miktar/ }), '10');
    await user.click(await within(dialog).findByRole('button', { name: 'Genelde çıkan 2 parçayı ekle' }));
    await user.type(within(dialog).getByRole('textbox', { name: '1. parçanın miktarı' }), '6');
    await user.type(within(dialog).getByRole('textbox', { name: '2. parçanın miktarı' }), '3');
    expect(within(dialog).getByText(/Fire: 1 kg \(%10\) · genelde %8/)).toBeInTheDocument();
    expect(within(dialog).getByText('girenin %60 kadarı · genelde %58')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Yine de kaydet' }));
    await screen.findByRole('dialog', { name: 'Parçalama #7' });
    const [a, b] = api.find('POST', '/production/cuttings').map((c) => c.body as Record<string, unknown>);
    expect(a).toMatchObject({ sourceWarehouseId: WH_MAIN, outputWarehouseId: null, productId: 'p-karkas', quantity: 10, lines: [{ productId: 'p-but', quantity: 6 }, { productId: 'p-kemik', quantity: 3, unitId: 'u-kg' }] });
    expect(a).not.toHaveProperty('force');
    expect(b).toEqual({ ...a, force: true });
  });

  it('geri alma gerekçe ister', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}&parcalama=c-1`, { ...signedIn, routes: routes({ 'POST /production/cuttings/c-1/reverse': cutting({ status: 'REVERSED' }) }) });
    const dialog = await screen.findByRole('dialog', { name: 'Parçalama #7' });
    await user.click(await within(dialog).findByRole('button', { name: 'Parçalamayı geri al' }));
    const ask = await screen.findByRole('dialog', { name: 'Parçalama #7 geri alınsın mı?' });
    await user.type(within(ask).getByRole('textbox', { name: /Gerekçe/ }), 'Yanlış ürün');
    await user.click(within(ask).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/production/cuttings/c-1/reverse')[0].body).toEqual({ reason: 'Yanlış ürün' }));
  });

  it('yetkisi olmayan yeni kayıt düğmesini görmez; verim görünümü oranları yazar', async () => {
    const user = userEvent.setup({ delay: null });
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /production/cuttings': { from: '2026-11-28', to: '2026-12-28', page: 1, pageSize: 50, total: 0, canCreate: false, items: [] } }) });
    expect(await screen.findByText('Son 31 günde parçalama yok')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yeni parçalama' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Verim' }));
    expect(await screen.findByRole('table', { name: 'Parçalama verimi' })).toHaveTextContent('But %58 · Kemik %30');
    expect(screen.queryByRole('region', { name: 'Olağandan çok fire' })).not.toBeInTheDocument();
  });

  it('verim görünümü olağandan çok fire veren kaydı ve şubeyi söyler; eski sunucuda bölüm yoktur', async () => {
    const user = userEvent.setup({ delay: null });
    const kuzu = { id: 'p-karkas', name: 'Kuzu karkas' };
    const row = (no: number, over = {}) => ({ id: `c-${no}`, no, day: '2026-12-20', branch: { id: BRANCH_ID, name: 'Kadıköy' }, product: kuzu, createdByName: 'Ayşe Yılmaz', unit: 'kg', wastePercent: 18, usualPercent: 8, extra: 1, amount: 40_000, piece: { product: { id: 'p-but', name: 'But' }, missing: 0.8 }, ...over });
    const shortfalls = { from: '2026-11-29', to: '2026-12-28', count: 4, amount: 160_000, items: [row(1), row(2, { amount: null, piece: null }), row(3), row(4)], branches: [{ branch: { id: 'b-2', name: 'Moda' }, product: kuzu, wastePercent: 15, othersPercent: 8, cuttings: 3, extra: 2.1, unit: 'kg', amount: 84_000 }] };
    const first = renderApp(`${PATH}&gorunum=verim`, { ...signedIn, routes: routes({ 'GET /production/cuttings/shortfalls': shortfalls }) });
    const s = await screen.findByRole('region', { name: 'Olağandan çok fire' });
    expect(s).toHaveTextContent(/arasında 4 parçalama olağandan çok fire verdi\. Toplam .*1\.600,00/);
    const lines = within(s).getAllByRole('listitem').map((l) => l.textContent);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/#1 · Kuzu karkas · .*Fire %18, genelde %8\. 1 kg fazla fire, .*400,00.*En çok eksik çıkan: But 0,8 kg\. Kaydeden: Ayşe Yılmaz\./);
    expect(lines[1]).toMatch(/1 kg fazla fire\. {2}Kaydeden/);
    expect(lines[3]).toMatch(/Moda · Kuzu karkasGenelde %15 fire veriyor, öteki şubelerde %8\. Bu aralıkta 3 kayıt: 2,1 kg fazla fire, .*840,00/);
    await user.click(within(s).getByRole('button', { name: 'Hepsini göster (4)' }));
    await user.click(within(s).getByRole('button', { name: 'Parçalama #1 ayrıntısı' }));
    expect(await screen.findByRole('dialog', { name: 'Parçalama #7' })).toBeInTheDocument();
    first.unmount();
    const { api } = renderApp(`${PATH}&gorunum=verim`, { ...signedIn, routes: routes({ 'GET /production/cuttings/shortfalls': reply(404, { message: 'Cannot GET' }) }) });
    await screen.findByRole('table', { name: 'Parçalama verimi' });
    await waitFor(() => expect(api.find('GET', '/production/cuttings/shortfalls')).toHaveLength(1));
    expect(screen.queryByRole('region', { name: 'Olağandan çok fire' })).not.toBeInTheDocument();
  });
});
