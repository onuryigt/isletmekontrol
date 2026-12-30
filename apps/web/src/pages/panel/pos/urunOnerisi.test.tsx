/** Ürüne "yanında öner" bağlama (docs/sozlesme/oneri-ve-kiosk.md, 1. bölüm). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const id = (n: number) => `77777777-7777-4777-8777-77777777777${n}`;
const TOGETHER = `/pos/menu/items/${id(0)}/bought-together`;
const CAT = '88888888-8888-4888-8888-888888888888';
const NAMES = ['Burger', 'Kola', 'Patates', 'Ayran', 'Sos', 'Turşu', 'Eski çorba'];
const item = (n: number, over = {}) => ({ id: id(n), name: NAMES[n], code: null, barcode: null, productKey: id(n), menuCategoryId: CAT, productCategoryId: null, price: 9000, taxRateBp: 1000, color: null, sortOrder: n, active: true, archived: false, updatedByName: null, updatedAt: '2026-12-10T09:00:00.000Z', recipe: null, marginBp: null, branchPrices: [], kind: 'ITEM', optionGroupIds: [], setSlots: [], setCost: null, saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [], suggestedItemIds: [], ...over });

function renderCatalog(query: string, more: object, over: object = {}, burger: object = {}) {
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
  return renderApp(`/panel/satis-ekrani/katalog?isletme=${BUSINESS_ID}${query}`, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
      'GET /pos/menu': {
        suggestionLimit: 5, business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [],
        categories: [{ id: CAT, name: 'Menü', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 6, parentId: null, showOnPos: true, nameI18n: {} }],
        items: NAMES.map((_, n) => item(n, n === 0 ? burger : n === 6 ? { archived: true } : {})), ...over,
      },
      'GET /pos/menu/link-options': { recipes: [], soldProducts: [] }, 'GET /pos/option-groups': { groups: [] }, 'GET /pos/set-slots': { slots: [] },
      [`PATCH /pos/menu/items/${id(0)}`]: item(0),
      ...more,
    },
  });
}

async function open(over: object = {}, burger: object = {}, together?: object) {
  const user = userEvent.setup();
  const { api } = renderCatalog('', together ? { [`GET ${TOGETHER}`]: together } : {}, over, burger);
  await user.click(await screen.findByRole('button', { name: "Burger ürününü düzenle" }));
  return { user, api, dialog: within(await screen.findByRole('dialog')) };
}
const save = async ({ user, dialog }: Awaited<ReturnType<typeof open>>) => user.click(dialog.getByText('Kaydet'));
const patches = (api: Awaited<ReturnType<typeof open>>['api']) => api.find('PATCH', `/pos/menu/items/${id(0)}`).map((c) => c.body as Record<string, unknown>);

it('öneriler sırayla kaydedilir; ürünün kendisi ve arşivdeki seçilemez', async () => {
  const s = await open({}, { suggestedItemIds: [id(3)] });
  const add = s.dialog.getByRole('combobox', { name: 'Önerilecek ürün ekle' });
  await s.user.click(add);
  expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Kola', 'Patates', 'Sos', 'Turşu']);
  await s.user.click(screen.getByRole('option', { name: 'Patates' }));
  await save(s);
  await waitFor(() => expect(patches(s.api)).toHaveLength(1));
  expect(patches(s.api)[0].suggestedItemIds).toEqual([id(3), id(2)]);
});

it('dokunulmayınca gönderilmez, hepsi kaldırılınca boş liste gider, beşte dolar', async () => {
  const s = await open({}, { suggestedItemIds: [1, 2, 3, 4, 5].map(id) });
  expect(s.dialog.queryByRole('combobox', { name: 'Önerilecek ürün ekle' })).toBeNull();
  for (const n of [1, 2, 3, 4, 5]) await s.user.click(s.dialog.getByRole('button', { name: `${NAMES[n]}: öneriden çıkar` }));
  await save(s);
  await waitFor(() => expect(patches(s.api)[0]?.suggestedItemIds).toEqual([]));
});

it('eski sunucuda alan yoktur ve gönderilmez', async () => {
  const s = await open({ suggestionLimit: undefined });
  expect(s.dialog.queryByText(/Yanında öner/)).toBeNull();
  await s.user.type(s.dialog.getByRole('textbox', { name: /^Ürün adı|^Ad/ }), 'X');
  await save(s);
  await waitFor(() => expect(patches(s.api)).toHaveLength(1));
  expect(patches(s.api)[0]).not.toHaveProperty('suggestedItemIds');
});

it('birlikte çok satılanlar oranıyla görünür; dokununca listeye eklenir, seçilmişi ve dolu listede hiçbiri çıkmaz', async () => {
  const s = await open({}, { suggestedItemIds: [id(3)] }, { days: 90, tickets: 120, items: [{ itemId: id(1), tickets: 50, shareBp: 4167 }, { itemId: id(3), tickets: 40, shareBp: 3333 }, { itemId: id(2), tickets: 30, shareBp: 2500 }] });
  const group = within(await s.dialog.findByRole('group', { name: 'Birlikte en çok satılanlar' }));
  expect(group.getByText('Bu ürünün son 90 gündeki 120 adisyonuna göre.')).toBeVisible();
  expect(group.getAllByRole('button').map((b) => b.textContent)).toEqual(['Kola · %42', 'Patates · %25']);
  await s.user.click(group.getByRole('button', { name: 'Kola · %42: önerilere ekle' }));
  expect(group.getAllByRole('button')).toHaveLength(1);
  await save(s);
  await waitFor(() => expect(patches(s.api)[0]?.suggestedItemIds).toEqual([id(3), id(1)]));
});

it('veri yoksa ya da sunucu bilmiyorsa bölüm görünmez', async () => {
  const s = await open({}, {}, { days: 90, tickets: 2, items: [] });
  await waitFor(() => expect(s.api.find('GET', TOGETHER)).toHaveLength(1));
  expect(s.dialog.queryByRole('group', { name: 'Birlikte en çok satılanlar' })).toBeNull();
});

const FILL = '/pos/menu/suggestion-fill';
it('toplu işlemlerde önerisi olmayan ürünlere satışa göre öneri incelenip eklenir', async () => {
  const user = userEvent.setup();
  const { api } = renderCatalog('&gorunum=toplu', { [`GET ${FILL}`]: { days: 90, items: [{ itemId: id(0), tickets: 120, suggest: [{ itemId: id(1), tickets: 50, shareBp: 4167 }, { itemId: id(2), tickets: 30, shareBp: 2500 }] }, { itemId: id(4), tickets: 9, suggest: [{ itemId: id(1), tickets: 5, shareBp: 5556 }] }] }, [`POST ${FILL}`]: { updated: 1, skipped: 0 } });
  await user.click(await screen.findByRole('button', { name: 'Önerileri incele' }));
  const d = within(await screen.findByRole('dialog', { name: 'Satışa göre öneri ekle' }));
  expect(d.getByText('Kola · %42, Patates · %25')).toBeVisible();
  await user.click(d.getByRole('checkbox', { name: /^Sos/ }));
  await user.click(d.getByRole('button', { name: '1 ürüne ekle' }));
  expect(await screen.findByText('1 ürüne öneri eklendi.')).toBeVisible();
  expect(api.find('POST', FILL)[0].body).toEqual({ businessId: BUSINESS_ID, items: [{ itemId: id(0), suggestedItemIds: [id(1), id(2)] }] });
});

it('eklenecek öneri yoksa toplu işlemlerde uyarı çıkmaz', async () => {
  const { api } = renderCatalog('&gorunum=toplu', { [`GET ${FILL}`]: { days: 90, items: [] } });
  await waitFor(() => expect(api.find('GET', FILL)).toHaveLength(1));
  expect(screen.queryByRole('button', { name: 'Önerileri incele' })).toBeNull();
});
