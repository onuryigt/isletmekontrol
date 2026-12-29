/** Besin değeri: ürün kartı kutuları ve katalogda reçetenin tahmini toplamı. */
import { CacheProvider } from '@emotion/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { makeQueryClient } from '../../../App';
import { nutritionDraft, readNutrition, type RecipeNutrition } from '../../../lib/nutrition';
import { SessionProvider } from '../../../lib/session';
import { STOCK_PATHS } from '../../../lib/stock';
import { freshEmotionCache } from '../../../test/emotion';
import { fakeApi, ownerAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, product, productList, signedIn } from './fixtures';
import { RecipeNutritionBox } from './Nutrition';

const access = { ...ownerAccess(), permissions: { ...ownerAccess().permissions, STOCK_VIEW: 'ACCOUNT', STOCK_MANAGE: 'ACCOUNT' } } as ReturnType<typeof ownerAccess>;

describe('readNutrition', () => {
  it('boş kutuyu bilinmiyor, 0 değerini içermiyor sayar; birimi karışmış değeri reddeder', () => {
    expect(readNutrition({ energyKcal: '', fat: '0', protein: '3,25' }, 'WEIGHT')).toEqual({ fat: 0, protein: 3.25 });
    expect(readNutrition(nutritionDraft(null), 'WEIGHT')).toBeNull();
    expect(readNutrition({ fat: '200' }, 'WEIGHT')).toMatch(/Yağ: 100 g için 0 ile 150/);
    expect(readNutrition({ fat: '200' }, 'PIECE')).toEqual({ fat: 200 });
    expect(readNutrition({ salt: 'x' }, 'VOLUME')).toMatch(/Tuz: 100 ml/);
  });
});

describe('ürün kartında besin değeri', () => {
  const open = async (item: object) => {
    const user = userEvent.setup({ delay: null });
    const p = { ...product(), ...item };
    const { api } = renderApp(STOCK_PATHS.products, { ...signedIn, routes: { ...baseRoutes(access), 'GET /stock/products': productList({ items: [p] }), [`PATCH /stock/products/${p.id}`]: p } });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }));
    return { user, api, dialog: await screen.findByRole('dialog', { name: 'Ürün kartını düzenle' }), path: `/stock/products/${p.id}` };
  };

  it('değişen değer gider, boşaltılan alan çıkar', async () => {
    const { user, api, dialog, path } = await open({ nutrition: { energyKcal: 52, fat: 0.2 }, nutritionBasis: '100 g' });
    expect(dialog).toHaveTextContent('100 g için yazın');
    await user.clear(within(dialog).getByRole('textbox', { name: 'Yağ' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Protein' }), '3,5');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', path)).toHaveLength(1));
    expect(api.find('PATCH', path)[0].body).toMatchObject({ nutrition: { energyKcal: 52, protein: 3.5 } });
    expect((api.find('PATCH', path)[0].body as { nutrition: object }).nutrition).not.toHaveProperty('fat');
  });

  it('dokunulmadıysa gönderilmez; eski sunucuda alan görünmez', async () => {
    const a = await open({ nutrition: { salt: 1, energyKcal: 5 } });
    await a.user.click(within(a.dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(a.api.find('PATCH', a.path)).toHaveLength(1));
    expect(a.api.find('PATCH', a.path)[0].body).not.toHaveProperty('nutrition');
  });

  it('eski sunucuda alan görünmez', async () => {
    const { dialog } = await open({});
    expect(within(dialog).queryByText('Besin değeri')).not.toBeInTheDocument();
  });
});

describe('reçetenin besin değeri', () => {
  const data = (over: Partial<RecipeNutrition> = {}): RecipeNutrition => ({ per: 'PORTION', unit: null, values: { energyKcal: 545, protein: 37.5 }, complete: true, missing: [], menuItem: { id: 'm1', calories: 500 }, ...over });
  const show = (d: RecipeNutrition) => {
    localStorage.setItem('ik.token', signedIn.token);
    localStorage.setItem('ik.account', signedIn.accountId);
    const api = fakeApi({ 'PATCH /pos/menu/items/m1': {} });
    render(
      <CacheProvider value={freshEmotionCache()}>
        <QueryClientProvider client={makeQueryClient()}>
          <SessionProvider fetchImpl={api.fetchImpl}>
            <RecipeNutritionBox data={d} canEdit />
          </SessionProvider>
        </QueryClientProvider>
      </CacheProvider>,
    );
    return { api };
  };

  it('menüdeki kalori yalnız istenince yazılır', async () => {
    const { api } = show(data());
    expect(await screen.findByText('Menüde 500 kcal yazıyor.')).toBeInTheDocument();
    expect(api.find('PATCH', '/pos/menu/items/m1')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Menüye 545 kcal yaz' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/menu/items/m1')[0].body).toEqual({ calories: 545 }));
  });

  it('eksik toplam "en az" diye gösterilir ve menüye yazılamaz', async () => {
    show(data({ complete: false, missing: [{ productId: 'p', name: 'Tuz', fields: ['energyKcal'] }] }));
    expect(await screen.findByText('en az 545 kcal')).toBeInTheDocument();
    expect(screen.getByText(/şu malzemelerin stok kartına besin değeri yazın: Tuz\./)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
