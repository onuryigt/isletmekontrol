/** Ürün önerileri: docs/sozlesme/merkez-degisiklik-bildirimi.md */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../../api/types';
import { notificationTarget } from '../../../../components/NotificationBell';
import { approvalBody, type ItemProposal } from '../../../../lib/itemProposals';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../../test/fakeApi';
import { renderApp } from '../../../../test/render';

const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002';
const access = { ...ownerAccess(), permissions: { ...ownerAccess().permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
const cat = (id: string, name: string, archived = false) => ({ id, name, archived, parentId: null, sortOrder: 0, itemCount: 0 });
const menu = (canDecide: boolean, over = {}) => ({
  business: { id: BUSINESS_ID, name: 'Kafe', currency: 'TRY' },
  canEditCatalog: canDecide,
  branches: [{ id: BRANCH_ID, name: 'Merkez', editable: true }, { id: OTHER, name: 'Kadıköy', editable: canDecide }],
  productCategories: [],
  categories: [cat('c1', 'Soğuk içecek'), cat('c2', 'Tatlı')],
  items: [],
  itemProposals: { canPropose: true, canDecide, pending: 1 },
  ...over,
});
const boza: ItemProposal = {
  id: 'p1', businessId: BUSINESS_ID, branchId: OTHER, branchName: 'Kadıköy', status: 'PENDING', name: 'Boza', price: 6000, taxRateBp: 1000, menuCategoryId: 'c1',
  code: null, barcode: null, description: null, note: 'Müşteri soruyor', proposedByName: 'Ayşe Kaya', createdAt: '2027-03-01T09:00:00.000Z', // i18n-ignore: test verisi
  decidedByName: null, decidedAt: null, rejectReason: null, itemId: null,
};
const list = (canDecide: boolean, items: ItemProposal[] = [boza]) => ({ canDecide, proposeBranchIds: [BRANCH_ID, OTHER], pending: 1, total: items.length, page: 1, pageSize: 50, items });
const branches = [
  { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Kafe', timezone: 'Europe/Istanbul' },
  { id: OTHER, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe', timezone: 'Europe/Istanbul' },
];
const open = (canDecide: boolean, routes: Record<string, unknown> = {}, query = '') =>
  renderApp('/panel/satis-ekrani/urun-onerileri' + query, {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: { ...signedInRoutes(access), 'GET /me/branches': branches, 'GET /pos/menu': menu(canDecide), 'GET /pos/item-proposals': list(canDecide), ...routes },
  });

it('merkez yalnız düzelttiği alanı gönderir; ürün varsayılan olarak yalnız öneren şubede açılır', async () => {
  const user = userEvent.setup();
  const { api } = open(true, { 'POST /pos/item-proposals/p1/approve': { ...boza, status: 'APPROVED', itemId: 'i1' } });
  await user.click(await screen.findByRole('button', { name: 'Boza: onayla' }));
  // Merkez önce karar bekleyenleri görür.
  expect(api.find('GET', '/pos/item-proposals')[0].query.get('status')).toBe('PENDING');
  const box = screen.getByRole('dialog');
  expect(within(box).getByText('Şubenin notu: Müşteri soruyor')).toBeInTheDocument();
  expect(within(box).getByText(/yalnız Kadıköy şubesinde satışta olur/)).toBeInTheDocument();
  const price = within(box).getByRole('textbox', { name: /Fiyat/ });
  await user.clear(price);
  expect(within(box).getByRole('button', { name: 'Onayla ve ürünü aç' })).toBeDisabled();
  await user.type(price, '65');
  expect(within(box).getByText(/Şubenin önerdiği fiyat/)).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Onayla ve ürünü aç' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('POST', '/pos/item-proposals/p1/approve')[0].body).toEqual({ price: 6500 });
});

it('katalogda olan ürün: pencere açık kalır ve ürüne bağlantı verilir', async () => {
  const user = userEvent.setup();
  open(true, { 'POST /pos/item-proposals/p1/approve': reply(400, { statusCode: 400, code: 'POS_ITEM_EXISTS', itemId: 'i9', message: 'Bu ürün zaten var.' }) }); // i18n-ignore: test verisi
  await user.click(await screen.findByRole('button', { name: 'Boza: onayla' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Onayla ve ürünü aç' }));
  expect(await screen.findByRole('link', { name: 'Katalogdaki ürünü aç' })).toHaveAttribute('href', `/panel/satis-ekrani/katalog/urun/i9?isletme=${BUSINESS_ID}`);
});

it('bu arada sonuçlanan öneri: liste yenilenir, ikinci karar gönderilemez', async () => {
  const user = userEvent.setup();
  const { api } = open(true, { 'POST /pos/item-proposals/p1/reject': reply(409, { statusCode: 409, code: 'POS_PROPOSAL_DECIDED', status: 'APPROVED', message: 'Bu öneri zaten sonuçlandı.' }) }); // i18n-ignore: test verisi
  await user.click(await screen.findByRole('button', { name: 'Boza: reddet' }));
  const box = screen.getByRole('dialog');
  const submit = within(box).getByRole('button', { name: 'Reddet' });
  await user.type(within(box).getByRole('textbox', { name: /Ret sebebi/ }), ' ab ');
  expect(submit).toBeDisabled();
  await user.type(within(box).getByRole('textbox', { name: /Ret sebebi/ }), 'c');
  const before = api.find('GET', '/pos/item-proposals').length;
  await user.click(submit);
  expect(await within(box).findByText('Bu öneri zaten sonuçlandı.')).toBeInTheDocument();
  expect(submit).toBeDisabled();
  await waitFor(() => expect(api.find('GET', '/pos/item-proposals').length).toBeGreaterThan(before));
});

it('şube önerir ve kendi önerisini geri çeker; karar düğmelerini görmez', async () => {
  const user = userEvent.setup();
  const { api } = open(false, { 'POST /pos/item-proposals': { ...boza, id: 'p2' }, 'POST /pos/item-proposals/p1/withdraw': { ...boza, status: 'WITHDRAWN' } }, `?isletme=${BUSINESS_ID}&sube=${OTHER}`);
  expect(await screen.findByRole('button', { name: 'Boza: geri çek' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /onayla|reddet/ })).not.toBeInTheDocument();
  const first = api.find('GET', '/pos/item-proposals')[0].query;
  expect([first.get('branchId'), first.get('status')]).toEqual([OTHER, null]);
  await user.click(screen.getByRole('button', { name: 'Ürün öner' }));
  const box = screen.getByRole('dialog');
  await user.type(within(box).getByRole('textbox', { name: /Ürün adı/ }), ' Salep ');
  await user.type(within(box).getByRole('textbox', { name: /Fiyat/ }), '70,50');
  await user.click(within(box).getByRole('button', { name: 'Öneriyi gönder' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('POST', '/pos/item-proposals')[0].body).toEqual({ branchId: OTHER, name: 'Salep', price: 7050, taxRateBp: 1000, menuCategoryId: null, code: null, barcode: null, description: null, note: null });
  await user.click(screen.getByRole('button', { name: 'Boza: geri çek' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Geri çek' }));
  await waitFor(() => expect(api.find('POST', '/pos/item-proposals/p1/withdraw')).toHaveLength(1));
});

it('sonuçlanan öneri sebebiyle ya da ürüne bağlantısıyla görünür', async () => {
  open(false, {
    'GET /pos/item-proposals': list(false, [
      { ...boza, status: 'REJECTED', decidedByName: 'Merkez Menü', decidedAt: '2027-03-01T10:00:00.000Z', rejectReason: 'Tedarikçimiz yok' }, // i18n-ignore: test verisi
      { ...boza, id: 'p3', name: 'Salep', status: 'APPROVED', itemId: 'i3' },
    ]),
  });
  expect(await screen.findByText('Sebep: Tedarikçimiz yok')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Salep' })).toHaveAttribute('href', `/panel/satis-ekrani/katalog/urun/i3?isletme=${BUSINESS_ID}`);
  expect(screen.queryByRole('button', { name: /geri çek/ })).not.toBeInTheDocument();
});

it('eski sunucuda öneri ucu çağrılmaz', async () => {
  const { api } = open(true, { 'GET /pos/menu': menu(true, { itemProposals: undefined }) });
  expect(await screen.findByText('Ürün önerisi bu sunucu sürümünde yok.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ürün öner' })).not.toBeInTheDocument();
  expect(api.find('GET', '/pos/item-proposals')).toHaveLength(0);
});

it('onay gövdesi: silinen alan boş gider, değişmeyen alan hiç gitmez', () => {
  const p = { ...boza, code: 'BZ', barcode: '869' };
  const same = { name: 'Boza', price: '60', taxRateBp: 1000, menuCategoryId: 'c1', code: 'BZ', barcode: '869' };
  expect(approvalBody(p, same, false)).toEqual({});
  expect(approvalBody(p, { ...same, code: ' ', taxRateBp: 0, menuCategoryId: 'c2' }, true)).toEqual({ code: null, taxRateBp: 0, menuCategoryId: 'c2', allBranches: true });
});

it('bildirim: değişiklik kataloğu, öneri kendi şubesinin önerilerini açar', () => {
  const at = `isletme=${BUSINESS_ID}&sube=${OTHER}`;
  const n = (kind: string, link: string | null) => notificationTarget({ kind, entityType: 'BRANCH', link }, 'panel');
  expect(n('CATALOG_PRICES_CHANGED', `/panel/satis-ekrani/katalog?isletme=${BUSINESS_ID}`)).toBe(`/panel/satis-ekrani/katalog?isletme=${BUSINESS_ID}`);
  expect(n('CATALOG_MENU_CHANGED', 'https://kotu.example')).toBe('/panel/satis-ekrani/katalog');
  expect(n('CATALOG_PROPOSAL_NEW', `/panel/satis-ekrani/katalog?${at}`)).toBe(`/panel/satis-ekrani/urun-onerileri?${at}&durum=PENDING`);
  expect(n('CATALOG_PROPOSAL_REJECTED', null)).toBe('/panel/satis-ekrani/urun-onerileri?durum=REJECTED');
  expect(notificationTarget({ kind: 'CATALOG_PROPOSAL_NEW', entityType: 'BRANCH' }, 'staff')).toBeNull();
});
