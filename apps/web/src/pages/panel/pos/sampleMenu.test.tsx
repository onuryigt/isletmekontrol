/** Boş katalogda sektörün örnek menüsünden başlama (docs/sozlesme/ornek-menu.md). */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin } from '../../../lib/pos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const PATH = '/panel/satis-ekrani/katalog';
const IMPORT = '/pos/menu/samples/import';
const menu: MenuAdmin = {
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [], categories: [], items: [],
};
const row = (key: string, name: string, extra: object = {}) => ({ key, name, category: 'Kahveler', newCategory: true, status: 'create', message: null, price: null, itemId: null, ...extra });
const answer = (r: FakeRequest) => {
  const all = r.body.sector === 'BAKERY' ? [row('simit', 'Simit', { category: 'Fırın' })]
    : [row('latte', 'Latte'), row('mocha', 'Mocha'), row('tea', 'Çay', { category: 'Çaylar' }), row('su', 'Su', { status: 'exists', message: '"Su" zaten katalogda; dokunulmaz.' })];
  const picked = r.body.items as { key: string; price?: number }[] | undefined;
  const rows = picked ? all.filter((x) => picked.some((p) => p.key === x.key)).map((x) => ({ ...x, price: picked.find((p) => p.key === x.key)!.price ?? null, itemId: r.body.dryRun ? null : 'id-' + x.key })) : all;
  return { sector: r.body.sector, summary: { create: rows.length, exists: 0, errors: 0, newCategories: 1 }, created: r.body.dryRun ? 0 : rows.length, categoriesCreated: 0, rows };
};
function open(extra: Record<string, unknown> = {}, current: MenuAdmin = menu) {
  const a = ownerAccess();
  return renderApp(PATH, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes({ ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
      'GET /pos/menu': current,
      'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
      'GET /pos/menu/samples': { suggested: 'CAFE', sectors: [{ key: 'CAFE', name: 'Kafe', items: 4, categories: ['Kahveler'] }, { key: 'BAKERY', name: 'Pastane', items: 1, categories: ['Fırın'] }] },
      ['POST ' + IMPORT]: answer,
      'POST /pos/menu/items/bulk-edit': { scope: 'BUSINESS', branchId: null, selected: 1, changed: 1, unchanged: 0, fields: { active: 1 } },
      ...extra,
    },
  });
}

it('işletmenin türü önerilir; çıkarılan ürün gitmez, yalnız fiyatı yazılan satışa açılır', async () => {
  const user = userEvent.setup();
  const { api } = open();
  await user.click(await screen.findByRole('button', { name: 'Örnek menüyle başla' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Örnek menüyle başla' }));
  expect(await dialog.findByText('"Su" zaten katalogda; dokunulmaz.')).toBeVisible();
  expect(api.find('POST', IMPORT)[0].body).toMatchObject({ businessId: BUSINESS_ID, sector: 'CAFE', dryRun: true });
  await user.click(dialog.getByRole('checkbox', { name: 'Mocha' }));
  fireEvent.change(dialog.getByLabelText('Latte fiyatı (TL)'), { target: { value: 'abc' } });
  expect(dialog.getByRole('button', { name: '2 ürünü ekle' })).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Latte fiyatı (TL)'), { target: { value: '95,50' } });
  await user.click(dialog.getByRole('button', { name: '2 ürünü ekle' }));
  expect(await dialog.findByText(/1 ürün satışa açıldı/)).toHaveTextContent('2 ürün eklendi.');
  expect(dialog.getByText(/1 ürün satışa kapalı bekliyor/)).toBeVisible();
  expect(api.find('POST', IMPORT)[1].body).toEqual({ clientRequestId: expect.any(String), businessId: BUSINESS_ID, sector: 'CAFE', dryRun: false, items: [{ key: 'latte', price: 9550 }, { key: 'tea' }] });
  expect(api.find('POST', '/pos/menu/items/bulk-edit')[0].body).toEqual({ businessId: BUSINESS_ID, ids: ['id-latte'], expected: 1, set: { active: true } });
}, 30_000);

it('satışa açma istenmezse taslak kalır; tür değişince yazılanlar temizlenir', async () => {
  const user = userEvent.setup();
  const { api } = open();
  await user.click(await screen.findByRole('button', { name: 'Örnek menüyle başla' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Örnek menüyle başla' }));
  fireEvent.change(await dialog.findByLabelText('Latte fiyatı (TL)'), { target: { value: '95' } });
  fireEvent.change(dialog.getByLabelText('İşletme türü'), { target: { value: 'BAKERY' } });
  fireEvent.change(await dialog.findByLabelText('Simit fiyatı (TL)'), { target: { value: '20' } });
  expect(dialog.queryByText('Latte')).toBeNull();
  await user.click(dialog.getByRole('checkbox', { name: 'Fiyatını yazdığım ürünleri hemen satışa aç (1)' }));
  await user.click(dialog.getByRole('button', { name: '1 ürünü ekle' }));
  expect(await dialog.findByText('1 ürün eklendi.')).toBeVisible();
  expect(api.find('POST', '/pos/menu/items/bulk-edit')).toHaveLength(0);
}, 30_000);

it('satışa açma düşerse ürünler yeniden eklenmeden yalnız açma yinelenir', async () => {
  const user = userEvent.setup();
  let failed = false;
  const { api } = open({ 'POST /pos/menu/items/bulk-edit': () => { if (failed) return { changed: 1 }; failed = true; return reply(500, { message: 'olmadı' }); } });
  await user.click(await screen.findByRole('button', { name: 'Örnek menüyle başla' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Örnek menüyle başla' }));
  fireEvent.change(await dialog.findByLabelText('Latte fiyatı (TL)'), { target: { value: '95' } });
  await user.click(dialog.getByRole('button', { name: '3 ürünü ekle' }));
  expect(await dialog.findByText('Ürünler eklendi ama satışa açılamadı.')).toBeVisible();
  await user.click(dialog.getByRole('button', { name: 'Yeniden dene' }));
  expect(await dialog.findByText(/1 ürün satışa açıldı/)).toBeVisible();
  expect(api.find('POST', IMPORT).filter((r) => !r.body.dryRun)).toHaveLength(1);
}, 30_000);

it('ekleme yanıtı kaybolursa seçim kilitlenir, aynı istek yinelenir ve satışa açma sürer', async () => {
  const user = userEvent.setup();
  let lost = false;
  const { api } = open({ ['POST ' + IMPORT]: (r: FakeRequest) => { if (!r.body.dryRun && !lost) { lost = true; return reply(502, {}); } return answer(r); } });
  await user.click(await screen.findByRole('button', { name: 'Örnek menüyle başla' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Örnek menüyle başla' }));
  fireEvent.change(await dialog.findByLabelText('Latte fiyatı (TL)'), { target: { value: '95' } });
  await user.click(dialog.getByRole('button', { name: '3 ürünü ekle' }));
  expect(await dialog.findByText(/ikinci kayıt açılmaz/)).toBeVisible();
  expect(dialog.getByLabelText('Latte fiyatı (TL)')).toBeDisabled();
  expect(dialog.getByRole('checkbox', { name: 'Mocha' })).toBeDisabled();
  await user.click(dialog.getByRole('button', { name: 'Yeniden dene' }));
  expect(await dialog.findByText(/1 ürün satışa açıldı/)).toHaveTextContent('3 ürün eklendi.');
  const [first, second] = api.find('POST', IMPORT).filter((r) => !r.body.dryRun).map((r) => r.body);
  expect(second).toEqual(first);
  expect(first.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
}, 30_000);

it('sunucu örnek menüyü bilmiyorsa düğme çıkmaz', async () => {
  const first = open({ 'GET /pos/menu/samples': reply(404, { message: 'yok' }) });
  expect(await screen.findByText('Katalogda ürün yok')).toBeVisible();
  await waitFor(() => expect(first.api.find('GET', '/pos/menu/samples').length).toBeGreaterThan(0));
  expect(screen.queryByRole('button', { name: 'Örnek menüyle başla' })).toBeNull();
});
