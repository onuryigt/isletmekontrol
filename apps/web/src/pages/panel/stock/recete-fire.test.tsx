/** Reçetede fire, ek maliyetler ve kaydetmeden deneme: stok reçetesi, üretim sürümü ve maliyet dökümü. */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { BRANCH_ID, BUSINESS_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, lookup, signedIn, stockAccess } from './fixtures';
import { costChanges, extraDraft, extrasOut, lineText, netGross, switchWaste, wasteOf, wasteOut } from './recipeCosts';

const preview = { cost: 12_000, min: 12_000, max: 12_000, unitCost: null, extraCost: 500, incomplete: false, missing: [], salePrice: 40_000, grossProfit: 28_000, margin: 70, markup: 233, lines: [] };
const line = (over: object = {}) => ({ productId: 'p-un', productName: 'Un', productCode: 'STK-0001', productType: 'RAW', archived: false, quantity: 1, unitId: 'u-kg', unit: 'kg', wastePercent: 0, baseQuantity: 1000, baseUnit: 'g', ...over });

describe('fire hesabı', () => {
  it('boş kutu 0, 0–95 dışı ve üç ondalık geçersizdir; brüt = net ÷ (1 − fire)', () => {
    expect(['', '20', '7,5', '95', '0', '95,1', '7,555', '-1', 'x'].map(wasteOf)).toEqual([0, 20, 7.5, 95, 0, null, null, null, null]);
    expect(netGross(800, 20, 'g')).toBe('Net 800 g · Brüt 1.000 g');
    expect(netGross(800, 0, 'g')).toBe('');
  });

  it('miktarla fire: brüt = net + fire; yüzdeye geçince brüt aynı kalır; alan yalnız gerektiğinde gider', () => {
    expect(netGross(800, 0, 'g', 200)).toBe('Net 800 g · Brüt 1.000 g');
    expect(lineText({ productName: 'Un', quantity: 800, unit: 'g', wasteQuantity: 200 })).toBe('Un 800 g (200 g fire)');
    expect(switchWaste({ waste: '20', wasteIn: 'percent' }, '800', 'quantity')).toEqual({ waste: '200', wasteIn: 'quantity' });
    expect(switchWaste({ waste: '200', wasteIn: 'quantity' }, '800', 'percent')).toEqual({ waste: '20', wasteIn: 'percent' });
    expect(switchWaste({ waste: '99', wasteIn: 'quantity' }, '1', 'percent')).toEqual({ waste: '', wasteIn: 'percent' });
    expect(switchWaste({ waste: '20', wasteIn: 'percent' }, '', 'quantity')).toEqual({ waste: '', wasteIn: 'quantity' });
    expect(wasteOut({ waste: '5', wasteIn: 'percent' }, undefined)).toEqual({ wastePercent: 5 });
    expect(wasteOut({ waste: '5', wasteIn: 'percent' }, true)).toEqual({ wastePercent: 5, wasteQuantity: 0 });
    expect(wasteOut({ waste: '5', wasteIn: 'quantity' }, undefined)).toEqual({ wastePercent: 0, wasteQuantity: 5 });
    expect(wasteOut({ waste: '-1', wasteIn: 'quantity' }, true)).toBeNull();
    expect(costChanges({ lines: [line()], extras: null }, { lines: [line({ wasteQuantity: 0.2 })], extras: null })).toEqual(['Un firesi %0 → 0,2 kg']);
    expect(extrasOut(extraDraft({ laborCost: 100 }))).not.toHaveProperty('transferCost');
    expect(extrasOut(extraDraft({ transferCost: 100 }))).toMatchObject({ transferCost: 100 });
    expect(extrasOut(extraDraft({}), { transferCost: 100 })).toMatchObject({ transferCost: 0 });
  });

  it('sürüm farkı yalnız değişen fireyi ve görülebilen kalemi yazar', () => {
    const before = { lines: [line(), line({ productId: 'tuz', productName: 'Tuz' })], extras: { laborCost: 0 } };
    expect(costChanges(before, { lines: [line({ wastePercent: 20 }), line({ productId: 'tuz', productName: 'Tuz' })], extras: { laborCost: 600 } })).toEqual(['Un firesi %0 → %20', 'İşçilik ₺0,00 → ₺6,00']);
    expect(costChanges(before, { lines: before.lines, extras: null })).toEqual([]);
    expect(costChanges({ lines: [line()], extras: null }, { lines: [line(), line()], extras: null })).toEqual([]);
  });
});

describe('stok reçetesinde fire', () => {
  const recipe = { id: 'r-1', businessId: BUSINESS_ID, kind: 'MENU', productKey: 'n:pide', stockProductId: null, stockProductUnit: null, name: 'Pide', category: null, yieldQuantity: 1, explodeOnSale: true, salePrice: 40_000, effectiveSalePrice: 40_000, laborCost: 500, packagingCost: 0, otherCost: 0, ignored: false, note: null, archived: false, createdByName: 'Ayşe', updatedByName: null, updatedAt: '2026-12-12T09:00:00Z', cost: null, lines: [line()], groups: [], canManage: true };
  const list = { items: [{ key: 'n:pide', recipeId: 'r-1', kind: 'MENU', name: 'Pide', category: null, productKey: 'n:pide', stockProductId: null, status: 'RECIPE', lineCount: 1, groupCount: 0, cost: 10_000, costMin: 10_000, costMax: 10_000, incomplete: false, salePrice: 40_000, margin: 75, soldQuantity: 3, lastSoldAt: null, unit: null, yieldQuantity: null, updatedAt: null, archived: false }], total: { count: 1, withRecipe: 1, missing: 0, ignored: 0 }, canManage: true };
  const open = async (routes: object = {}) => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/receteler', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/recipes': list,
      'GET /stock/recipes/r-1': recipe,
      'GET /stock/products/lookup': lookup,
      'POST /stock/recipes/preview': preview,
      'PUT /stock/recipes/r-1': recipe,
      ...routes,
    } });
    await user.click(within(await screen.findByRole('table', { name: 'Reçeteler' })).getByText('Pide'));
    const dialog = await screen.findByRole('dialog', { name: 'Reçete: Pide' });
    const waste = await within(dialog).findByLabelText('Ana malzemeler: 1. satır fire (%)');
    return { user, api, dialog, waste };
  };

  it('net ve brüt yan yana görünür; deneme kaydetmeden maliyeti ve kâr oranını yazar; kayıt fire ve kalemleri gönderir', async () => {
    const { user, api, dialog, waste } = await open();
    expect(within(dialog).getByLabelText('İşçilik')).toHaveValue('5,00');
    expect(within(dialog).queryByRole('status', { name: 'Maliyet denemesi' })).toBeNull();
    await user.type(waste, '20');
    expect(within(dialog).getByText('Net 1 kg · Brüt 1,25 kg')).toBeVisible();
    await user.type(within(dialog).getByLabelText('Paketleme'), '2,50');
    const trial = await within(dialog).findByRole('status', { name: 'Maliyet denemesi' });
    expect(trial).toHaveTextContent('Yeni maliyet: ₺120,00Kâr ₺280,00 · Kâr oranı %70Deneme: henüz kaydedilmedi.');
    await waitFor(() => expect(api.find('POST', '/stock/recipes/preview').at(-1)!.body).toMatchObject({ businessId: BUSINESS_ID, recipeId: 'r-1', kind: 'MENU', laborCost: 500, packagingCost: 250, otherCost: 0, lines: [{ productId: 'p-un', quantity: 1, unitId: 'u-kg', wastePercent: 20 }] }));
    expect(api.find('PUT', '/stock/recipes/r-1')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Reçeteyi kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/recipes/r-1')).toHaveLength(1));
    expect(api.find('PUT', '/stock/recipes/r-1')[0].body).toMatchObject({ laborCost: 500, packagingCost: 250, otherCost: 0, lines: [{ quantity: 1, wastePercent: 20 }] });
  });

  it('eski sunucuda miktarla fire ve transfer kutusu yoktur; yeni alanlar gönderilmez', async () => {
    const { user, api, dialog, waste } = await open();
    expect(within(dialog).queryByRole('combobox', { name: /yüzde ya da miktar/ })).toBeNull();
    expect(within(dialog).queryByLabelText('Transfer')).toBeNull();
    await user.type(waste, '20');
    await user.click(within(dialog).getByRole('button', { name: 'Reçeteyi kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/recipes/r-1')).toHaveLength(1));
    const body = api.find('PUT', '/stock/recipes/r-1')[0].body as { lines: object[] };
    expect(body).not.toHaveProperty('transferCost');
    expect(body.lines[0]).not.toHaveProperty('wasteQuantity');
  });

  it('fire miktarla girilir, yüzde çevrilir; transfer gideri kaydedilir', async () => {
    const { user, api, dialog, waste } = await open({ 'GET /stock/recipes/r-1': { ...recipe, transferCost: 300, lines: [line({ wasteQuantity: 0 })] } });
    await user.type(waste, '20');
    await user.click(within(dialog).getByRole('combobox', { name: 'Ana malzemeler: 1. satır fire (%): yüzde ya da miktar' }));
    await user.click(await screen.findByRole('option', { name: 'kg' }));
    const quantity = await within(dialog).findByLabelText('Ana malzemeler: 1. satır fire (kg)');
    expect(quantity).toHaveValue('0,25');
    await user.clear(quantity);
    await user.type(quantity, '0,5');
    expect(within(dialog).getByText('Net 1 kg · Brüt 1,5 kg')).toBeVisible();
    const transfer = within(dialog).getByLabelText('Transfer');
    expect(transfer).toHaveValue('3,00');
    await user.clear(transfer);
    await user.click(within(dialog).getByRole('button', { name: 'Reçeteyi kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/recipes/r-1')).toHaveLength(1));
    expect(api.find('PUT', '/stock/recipes/r-1')[0].body).toMatchObject({ transferCost: 0, lines: [{ quantity: 1, wastePercent: 0, wasteQuantity: 0.5 }] });
  });

  it('kayıtlı fire miktarı silinince 0 gönderilir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/receteler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/recipes': list, 'GET /stock/recipes/r-1': { ...recipe, lines: [line({ wasteQuantity: 0.2 })] }, 'GET /stock/products/lookup': lookup, 'POST /stock/recipes/preview': preview, 'PUT /stock/recipes/r-1': recipe } });
    await user.click(within(await screen.findByRole('table', { name: 'Reçeteler' })).getByText('Pide'));
    const box = await screen.findByLabelText('Ana malzemeler: 1. satır fire (kg)');
    expect(box).toHaveValue('0,2');
    await user.clear(box);
    await user.click(screen.getByRole('button', { name: 'Reçeteyi kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/recipes/r-1')).toHaveLength(1));
    expect(api.find('PUT', '/stock/recipes/r-1')[0].body).toMatchObject({ lines: [{ wastePercent: 0, wasteQuantity: 0 }] });
  });

  it('kaydet düğmesine çift dokununca tek istek gider', async () => {
    const { api, dialog, waste, user } = await open();
    await user.type(waste, '20');
    const save = within(dialog).getByRole('button', { name: 'Reçeteyi kaydet' });
    act(() => {
      save.click();
      save.click();
    });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('PUT', '/stock/recipes/r-1')).toHaveLength(1);
  });

  it('geçersiz fire kaydedilmez; deneme reddedilirse alan görünmez', async () => {
    const { user, api, dialog, waste } = await open({ 'POST /stock/recipes/preview': reply(403, { message: 'Yetki yok' }) });
    await user.type(waste, '96');
    await user.click(within(dialog).getByRole('button', { name: 'Reçeteyi kaydet' }));
    expect(within(dialog).getByText('Ana malzemeler: Un için fire oranını 0 ile 95 arasında girin.')).toBeVisible();
    expect(api.find('PUT', '/stock/recipes/r-1')).toHaveLength(0);
    await user.clear(waste);
    await user.type(waste, '10');
    await waitFor(() => expect(api.find('POST', '/stock/recipes/preview')).toHaveLength(1));
    expect(within(dialog).queryByRole('status', { name: 'Maliyet denemesi' })).toBeNull();
  });

  it('maliyet dökümünde fire ve ek maliyetler ayrı satırdadır', async () => {
    const user = userEvent.setup({ delay: null });
    const row = { id: 'r', kind: 'MENU', name: 'Pide', category: null, cost: 13_200, costMin: 13_200, costMax: 13_200, unitCost: null, laborCost: 500, packagingCost: 200, otherCost: 0, yieldQuantity: 1, yieldUnit: null, grossProfit: null, margin: null, salePrice: null, incomplete: false, missing: [] };
    renderApp('/panel/stok/maliyet', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/costs': { items: [row], total: { count: 1, averageMargin: null, lowMargin: 0, incomplete: 0 } },
      'GET /stock/costs/r': { ...row, history: [], groups: [], lines: [{ productId: 'p-un', productName: 'Un', quantity: 1, unit: 'kg', wastePercent: 20, baseQuantity: 1250, baseUnit: 'g', unitCost: 10, cost: 12_500, semi: false }] },
    } });
    await user.click(await screen.findByText('Pide'));
    const dialog = await screen.findByRole('dialog', { name: 'Maliyet: Pide' });
    expect(within(await within(dialog).findByRole('table', { name: 'Ana malzemeler' })).getByText('%20 fire · Net 1 kg · Brüt 1,25 kg')).toBeVisible();
    const rows = within(within(dialog).getByRole('table', { name: 'Ek maliyetler' })).getAllByRole('row').map((r) => r.textContent);
    expect(rows).toEqual(['İşçilik₺5,00', 'Paketleme₺2,00']);
  });
});

describe('üretim sürümünde fire', () => {
  const producer = () => {
    const a = stockAccess();
    return { ...a, permissions: { ...a.permissions, PRODUCTION_MANAGE: 'ACCOUNT', PRODUCTION_APPROVE: 'ACCOUNT' } } as MyAccess;
  };
  const version = (over: object) => ({ statusLabel: '', yieldQuantity: 2, batchMinutes: null, steps: null, stepChanges: null, changeNote: 'Not', submittedByName: 'Ayşe', submittedAt: '2026-12-20T10:00:00Z', decidedByName: null, decidedAt: null, decisionNote: null, submittedByMe: false, canDecide: false, ...over });
  const open = async (extras: object | null, over: object = {}) => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`/panel/stok/uretim?sube=${BRANCH_ID}&sekme=receteler&recete=r-1`, { ...signedIn, routes: {
      ...baseRoutes(producer()),
      'GET /production/summary': {},
      'GET /production/versions/pending': { items: [] },
      'GET /production/recipes': { items: [], canManage: true, canApprove: true },
      'GET /production/categories': { items: [], canManage: true },
      'GET /production/lines': { items: [] },
      'GET /stock/products/lookup': lookup,
      'POST /stock/recipes/preview': { ...preview, unitCost: 6_000, salePrice: null, margin: null, grossProfit: null },
      'GET /production/recipes/r-1/versions': {
        recipe: { id: 'r-1', name: 'Hamur', yieldQuantity: 2, batchMinutes: null, lines: [line({ wastePercent: 20, baseQuantity: 1250, ...over })], steps: [], ...extras },
        canPropose: true, canApprove: true,
        items: [
          version({ id: 'v-2', versionNo: 2, status: 'APPROVED', lines: [line({ wastePercent: 20, baseQuantity: 1250 })], extraCosts: extras }),
          version({ id: 'v-1', versionNo: 1, status: 'SUPERSEDED', lines: [line()], extraCosts: extras && { laborCost: 0, packagingCost: 0, otherCost: 0 } }),
        ],
      },
      'POST /production/recipes/r-1/versions': {},
    } });
    const dialog = await screen.findByRole('dialog', { name: 'Hamur: sürümler' });
    return { user, api, dialog };
  };

  it('geçmişte fire değişimi görünür; öneri fire ve değişen kalemi gönderir, denemede birim maliyet yazar', async () => {
    const { user, api, dialog } = await open({ laborCost: 600, packagingCost: 0, otherCost: 0 });
    expect(within(within(dialog).getByRole('group', { name: '2. sürüm' })).getByText('Un firesi %0 → %20 · İşçilik ₺0,00 → ₺6,00')).toBeVisible();
    expect(within(within(dialog).getByRole('group', { name: '1. sürüm' })).queryByText(/→/)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Değişiklik öner' }));
    const waste = await within(dialog).findByLabelText('1. malzeme firesi (%)');
    expect(waste).toHaveValue('20');
    expect(within(dialog).getByText('Net 1 kg · Brüt 1,25 kg')).toBeVisible();
    await user.clear(waste);
    await user.type(waste, '10');
    expect(await within(dialog).findByRole('status', { name: 'Maliyet denemesi' })).toHaveTextContent('Yeni maliyet: ₺120,00 · Birim maliyet');
    await user.type(within(dialog).getByLabelText(/Değişikliğin nedeni/), 'Yeni tedarikçi');
    const send = within(dialog).getByRole('button', { name: 'Onaya gönder' });
    act(() => {
      send.click();
      send.click();
    });
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Onaya gönder' })).toBeNull());
    expect(api.find('POST', '/production/recipes/r-1/versions')).toHaveLength(1);
    const body = api.find('POST', '/production/recipes/r-1/versions')[0].body as object;
    expect(body).toMatchObject({ yieldQuantity: 2, lines: [{ quantity: 1, wastePercent: 10 }] });
    expect(body).not.toHaveProperty('laborCost');
  });

  it('öneride fire miktarla ve transfer gideri gider', async () => {
    const { user, api, dialog } = await open({ laborCost: 600, packagingCost: 0, otherCost: 0, transferCost: 0 }, { wasteQuantity: 0 });
    await user.click(within(dialog).getByRole('button', { name: 'Değişiklik öner' }));
    await user.click(await within(dialog).findByRole('combobox', { name: '1. malzeme firesi (%): yüzde ya da miktar' }));
    await user.click(await screen.findByRole('option', { name: 'kg' }));
    expect(await within(dialog).findByLabelText('1. malzeme firesi (kg)')).toHaveValue('0,25');
    await user.type(within(dialog).getByLabelText('Transfer'), '4');
    await user.type(within(dialog).getByLabelText(/Değişikliğin nedeni/), 'Merkezden geliyor');
    await user.click(within(dialog).getByRole('button', { name: 'Onaya gönder' }));
    await waitFor(() => expect(api.find('POST', '/production/recipes/r-1/versions')).toHaveLength(1));
    expect(api.find('POST', '/production/recipes/r-1/versions')[0].body).toMatchObject({ transferCost: 400, laborCost: 600, lines: [{ wastePercent: 0, wasteQuantity: 0.25 }] });
  });

  it('maliyeti göremeyen kişide ek maliyet alanı ve deneme yoktur', async () => {
    const { user, api, dialog } = await open(null);
    await user.click(within(dialog).getByRole('button', { name: 'Değişiklik öner' }));
    await user.type(await within(dialog).findByLabelText('1. malzeme firesi (%)'), '5');
    expect(within(dialog).queryByRole('group', { name: 'Ek maliyetler' })).toBeNull();
    expect(api.find('POST', '/stock/recipes/preview')).toHaveLength(0);
  });
});
