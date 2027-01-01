/** Gelir merkezleri: docs/sozlesme/gelir-merkezi.md */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../../test/fakeApi';
import { renderApp } from '../../../../test/render';

const access = { ...ownerAccess(), permissions: { ...ownerAccess().permissions, POS_MANAGE: 'ACCOUNT', SALES_VIEW: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
const area = (id: string, name: string, revenueCenterId: string | null, archived = false) => ({ id, name, revenueCenterId, archived, sortOrder: 0, tables: [], fixtures: [] });
const device = (id: string, name: string, revenueCenterId: string | null, status = 'PAIRED') => ({ id, name, revenueCenterId, status, branchId: BRANCH_ID });
const bar = { id: 'c1', name: 'Bar', sortOrder: 0, areas: [{ id: 'a1', name: 'Bar önü' }], terminals: [] };
const open = (routes: Record<string, unknown> = {}) =>
  renderApp('/panel/satis-ekrani/gelir-merkezleri', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Kafe', timezone: 'Europe/Istanbul' }],
      'GET /pos-admin/revenue-centers': { limit: 30, centers: [bar] },
      'GET /pos/floor-plan': { branch: { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID }, defaultColorRules: [], areas: [area('a1', 'Bar önü', 'c1'), area('a2', 'Bahçe', null), area('a3', 'Eski teras', null, true)] },
      'GET /pos/terminals': [device('t1', 'Kasa 1', null), device('t2', 'Kapalı', null, 'REVOKED')],
      ...routes,
    },
  });

it('yalnız değişen bağlar gider; başka merkezdeki bölüm belirtilir', async () => {
  const user = userEvent.setup();
  const { api } = open({ 'POST /pos-admin/revenue-centers': { ...bar, id: 'c2', name: 'Bahçe' }, 'PATCH /pos/areas/a1': {}, 'PATCH /pos/terminals/t1': {} });
  expect(await screen.findByText(/Merkezi olmayan bölümler: Bahçe\./)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Yeni gelir merkezi' }));
  const box = screen.getByRole('dialog');
  expect(within(box).queryByText(/Eski teras|Kapalı/)).not.toBeInTheDocument();
  await user.type(within(box).getByRole('textbox', { name: /Ad/ }), ' Vitrin ');
  await user.click(within(box).getByRole('checkbox', { name: 'Bar önü (şu an: Bar)' }));
  await user.click(within(box).getByRole('checkbox', { name: 'Kasa 1' }));
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('POST', '/pos-admin/revenue-centers')[0].body).toEqual({ branchId: BRANCH_ID, name: 'Vitrin' });
  expect(api.find('PATCH', '/pos/areas/a1')[0].body).toEqual({ revenueCenterId: 'c2' });
  expect(api.find('PATCH', '/pos/terminals/t1')[0].body).toEqual({ revenueCenterId: 'c2' });
  expect(api.calls.filter((c) => c.method === 'PATCH')).toHaveLength(2);
});

it('yarıda kalan kayıt yeniden denenince merkez ikinci kez açılmaz', async () => {
  const user = userEvent.setup();
  let fail = true;
  const { api } = open({
    'POST /pos-admin/revenue-centers': { ...bar, id: 'c2', name: 'Vitrin' },
    'PATCH /pos/areas/a2': {},
    'PATCH /pos/terminals/t1': () => (fail ? reply(500, { statusCode: 500, message: 'Sunucu hatası' }) : {}), // i18n-ignore: test verisi
  });
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vazgeç' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Yeni gelir merkezi' }));
  const box = screen.getByRole('dialog');
  await user.type(within(box).getByRole('textbox', { name: /Ad/ }), 'Vitrin');
  await user.click(within(box).getByRole('checkbox', { name: 'Bahçe' }));
  await user.click(within(box).getByRole('checkbox', { name: 'Kasa 1' }));
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  expect(await within(box).findByRole('alert')).toBeInTheDocument();
  fail = false;
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('POST', '/pos-admin/revenue-centers')).toHaveLength(1);
  expect(api.find('PATCH', '/pos/areas/a2')).toHaveLength(1);
  expect(api.find('PATCH', '/pos/terminals/t1')).toHaveLength(2);
});

it('kaldırma sonucu anlatır; eski sunucuda özellik yok yazar', async () => {
  const user = userEvent.setup();
  const { api, unmount } = open({ 'DELETE /pos-admin/revenue-centers/c1': { ok: true } });
  await user.click(await screen.findByRole('button', { name: 'Bar: kaldır' }));
  const box = screen.getByRole('dialog');
  expect(box).toHaveTextContent('Eski satışlar raporlarda bu adla kalır.');
  await user.click(within(box).getByRole('button', { name: 'Kaldır' }));
  await waitFor(() => expect(api.find('DELETE', '/pos-admin/revenue-centers/c1')).toHaveLength(1));
  unmount();
  open({ 'GET /pos-admin/revenue-centers': reply(404, { statusCode: 404, message: 'Cannot GET' }) });
  expect(await screen.findByText('Gelir merkezi bu sunucu sürümünde yok.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Yeni gelir merkezi' })).not.toBeInTheDocument();
});

it('merkeze kişi bağlanır; yalnız değişen liste gider, kasadaki sonucu yazar', async () => {
  const user = userEvent.setup();
  const people = [{ id: 'm1', name: 'Ali Usta' }, { id: 'm2', name: 'Buse Garson' }];
  const { api } = open({
    'GET /pos-admin/revenue-centers': { limit: 30, people, centers: [{ ...bar, members: [people[0]] }] },
    'PATCH /pos-admin/revenue-centers/c1': bar,
  });
  expect(await screen.findByRole('columnheader', { name: 'Kişiler' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Bar: düzenle' }));
  const box = screen.getByRole('dialog');
  expect(within(box).getByText('Ali Usta')).toBeInTheDocument();
  expect(within(box).getByText('Bağlanan kişi kasada yalnız bu merkezin bölümlerini görür. Boş: herkes bütün bölümlerde çalışır.')).toBeInTheDocument();
  await user.click(within(box).getByRole('combobox', { name: 'Burada çalışan kişiler' }));
  await user.click(await screen.findByRole('option', { name: 'Buse Garson' }));
  await user.keyboard('{Escape}');
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('PATCH', '/pos-admin/revenue-centers/c1').map((c) => c.body)).toEqual([{ memberIds: ['m1', 'm2'] }]);
});

it('eski sunucuda kişi alanı ve sütunu görünmez', async () => {
  const user = userEvent.setup();
  open();
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  expect(within(screen.getByRole('dialog')).queryByRole('combobox')).not.toBeInTheDocument();
  expect(screen.queryByText('Kişiler')).not.toBeInTheDocument();
});

it('merkeze grup verilir, var olan gruplar önerilir; grubu bilmeyen sunucuda alan çıkmaz', async () => {
  const user = userEvent.setup();
  const { api, unmount } = open({
    'GET /pos-admin/revenue-centers': { limit: 30, groups: ['Açık alan', 'İçecek noktaları'], centers: [{ ...bar, groupName: null }] },
    'PATCH /pos-admin/revenue-centers/c1': { ...bar, groupName: 'İçecek noktaları' },
  });
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  const box = screen.getByRole('dialog');
  await user.type(within(box).getByRole('combobox', { name: 'Merkez grubu' }), 'içe');
  await user.click(await screen.findByRole('option', { name: 'İçecek noktaları' }));
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('PATCH', '/pos-admin/revenue-centers/c1').map((c) => c.body)).toEqual([{ groupName: 'İçecek noktaları' }]);
  unmount();
  open();
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  expect(within(screen.getByRole('dialog')).queryByLabelText('Merkez grubu')).toBeNull();
});

it('merkezde satılmayan kategoriler seçilir, listede görünür; eski sunucuda alan çıkmaz', async () => {
  const user = userEvent.setup();
  const categories = [{ id: 'k1', name: 'Yemek', parentId: null }, { id: 'k2', name: 'Izgara', parentId: 'k1' }, { id: 'k3', name: 'İçecek', parentId: null }];
  const { api, unmount } = open({ 'GET /pos-admin/revenue-centers': { limit: 30, categories, centers: [{ ...bar, hiddenCategoryIds: ['k3'] }] }, 'PATCH /pos-admin/revenue-centers/c1': {} });
  expect((await screen.findAllByText('İçecek')).length).toBeGreaterThan(0);
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  const box = screen.getByRole('dialog');
  await user.click(within(box).getByRole('combobox', { name: 'Burada satılmayan kategoriler' }));
  await user.click(await screen.findByRole('option', { name: 'Yemek › Izgara' }));
  await user.keyboard('{Escape}');
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PATCH', '/pos-admin/revenue-centers/c1').map((c) => c.body)).toEqual([{ hiddenCategoryIds: ['k3', 'k2'] }]));
  unmount();
  open();
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  expect(screen.queryByRole('combobox', { name: 'Burada satılmayan kategoriler' })).not.toBeInTheDocument();
});

it('merkezde kabul edilmeyen döviz seçilir, listede görünür; döviz yoksa ya da eski sunucuda alan çıkmaz', async () => {
  const user = userEvent.setup();
  const { api, unmount } = open({ 'GET /pos-admin/revenue-centers': { limit: 30, currencies: ['EUR', 'USD'], centers: [{ ...bar, closedCurrencies: ['USD'] }] }, 'PATCH /pos-admin/revenue-centers/c1': {} });
  expect((await screen.findAllByText('USD')).length).toBeGreaterThan(0);
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  const box = screen.getByRole('dialog');
  const group = within(box).getByRole('group', { name: 'Kabul edilen dövizler' });
  expect(within(group).getByRole('checkbox', { name: 'EUR' })).toBeChecked();
  expect(within(group).getByRole('checkbox', { name: 'USD' })).not.toBeChecked();
  await user.click(within(group).getByRole('checkbox', { name: 'EUR' }));
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PATCH', '/pos-admin/revenue-centers/c1').map((c) => c.body)).toEqual([{ closedCurrencies: ['USD', 'EUR'] }]));
  unmount();
  open();
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  expect(screen.queryByRole('group', { name: 'Kabul edilen dövizler' })).not.toBeInTheDocument();
});

it('merkezin kendi hazırlık yeri seçilir; değişen liste gider, tabloda yazar', async () => {
  const user = userEvent.setup();
  const stations = [{ id: 's1', name: 'Bar' }, { id: 's2', name: 'Mutfak' }, { id: 's3', name: 'Bahçe barı' }]; // i18n-ignore: test verisi
  const { api, unmount } = open({
    'GET /pos-admin/revenue-centers': { limit: 30, stations, centers: [{ ...bar, stationSwaps: [{ from: 's2', to: 's3' }] }] },
    'PATCH /pos-admin/revenue-centers/c1': bar,
  });
  expect(await screen.findByText('Mutfak yerine Bahçe barı')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Bar: düzenle' }));
  const box = within(screen.getByRole('dialog')).getByRole('group', { name: 'Hazırlık yerleri' });
  await user.click(within(box).getByRole('combobox', { name: 'Bar yerine' }));
  await user.click(await screen.findByRole('option', { name: 'Bahçe barı' }));
  await user.click(within(box).getByRole('combobox', { name: 'Mutfak yerine' }));
  await user.click(await screen.findByRole('option', { name: 'Değişmez' }));
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('PATCH', '/pos-admin/revenue-centers/c1').map((c) => c.body)).toEqual([{ stationSwaps: [{ from: 's1', to: 's3' }] }]);
  unmount();
  // Eski sunucuda ya da tek hazırlık yerinde seçim yok.
  open();
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  expect(screen.queryByRole('group', { name: 'Hazırlık yerleri' })).not.toBeInTheDocument();
});

it('merkezin kendi adisyon kuralı seçilir; değişmeyen kural kasaya bırakılır, eski sunucuda çıkmaz', async () => {
  const user = userEvent.setup();
  const { api, unmount } = open({
    'GET /pos-admin/revenue-centers': { limit: 30, ticketRuleKeys: ['guestCountRequired', 'closeTableOnPay', 'yeniKural'], centers: [{ ...bar, ticketRules: { closeTableOnPay: false } }] },
    'PATCH /pos-admin/revenue-centers/c1': bar,
  });
  expect(await screen.findByText('Ödeme bitince masa boşalsın: Hayır')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Bar: düzenle' }));
  const box = within(screen.getByRole('dialog')).getByRole('group', { name: 'Adisyon kuralları' });
  expect(within(box).getAllByRole('combobox')).toHaveLength(2);
  await user.click(within(box).getByRole('combobox', { name: 'Kişi sayısı zorunlu' }));
  await user.click(await screen.findByRole('option', { name: 'Evet' }));
  await user.click(within(box).getByRole('combobox', { name: 'Ödeme bitince masa boşalsın' }));
  await user.click(await screen.findByRole('option', { name: 'Kasa ayarı' }));
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('PATCH', '/pos-admin/revenue-centers/c1').map((c) => c.body)).toEqual([{ ticketRules: { guestCountRequired: true } }]);
  unmount();
  open({ 'GET /pos-admin/revenue-centers': { limit: 30, centers: [bar] } });
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  expect(screen.queryByRole('group', { name: 'Adisyon kuralları' })).not.toBeInTheDocument();
});

it('merkezin kendi KDV oranı seçilir; yalnız değişen liste gider, tabloda yazar', async () => {
  const user = userEvent.setup();
  const categories = [{ id: 'k1', name: 'İçecekler', parentId: null }, { id: 'k2', name: 'Yemekler', parentId: null }]; // i18n-ignore: test verisi
  const { api, unmount } = open({
    'GET /pos-admin/revenue-centers': { limit: 30, categories, taxRates: [0, 100, 1000, 2000], centers: [{ ...bar, taxRates: [{ categoryId: 'k1', rateBp: 1000 }] }] },
    'PATCH /pos-admin/revenue-centers/c1': bar,
  });
  expect(await screen.findByText('İçecekler: %10')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Bar: düzenle' }));
  const box = within(screen.getByRole('dialog')).getByRole('group', { name: 'KDV oranları' });
  await user.click(within(box).getByRole('combobox', { name: 'İçecekler' }));
  await user.click(await screen.findByRole('option', { name: '%20' }));
  await user.click(within(box).getByRole('combobox', { name: 'Kategori ekle' }));
  await user.click(await screen.findByRole('option', { name: 'Yemekler' }));
  // Oranı seçilmemiş kategori kaydedilmez.
  expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  await user.click(within(box).getByRole('combobox', { name: 'Yemekler' }));
  await user.click(await screen.findByRole('option', { name: '%1' }));
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('PATCH', '/pos-admin/revenue-centers/c1').map((c) => c.body)).toEqual([{ taxRates: [{ categoryId: 'k1', rateBp: 2000 }, { categoryId: 'k2', rateBp: 100 }] }]);

  await user.click(screen.getByRole('button', { name: 'Bar: düzenle' }));
  await user.click(within(screen.getByRole('group', { name: 'KDV oranları' })).getByRole('button', { name: 'İçecekler: kaldır' }));
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PATCH', '/pos-admin/revenue-centers/c1').at(-1)?.body).toEqual({ taxRates: [] }));
  unmount();
  // Eski sunucuda alan çıkmaz.
  open({ 'GET /pos-admin/revenue-centers': { limit: 30, categories, centers: [bar] } });
  await user.click(await screen.findByRole('button', { name: 'Bar: düzenle' }));
  expect(screen.queryByRole('group', { name: 'KDV oranları' })).not.toBeInTheDocument();
});
