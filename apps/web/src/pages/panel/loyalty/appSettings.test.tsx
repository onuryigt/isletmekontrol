import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { DEFAULT_SETTINGS } from '../../../lib/posFloor';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const defaults = DEFAULT_SETTINGS;
const admin = (settings: Record<string, unknown> = {}) => ({ business: { id: 'bz', name: 'Deneme' }, settings, effective: { ...defaults, ...settings }, defaults, keys: Object.keys(defaults), updatedByName: null, updatedAt: null, roles: [], profiles: [] });

function open(manage = true, settings: Record<string, unknown> = {}, ids = ['bz']) {
  const base = ownerAccess();
  const { POS_MANAGE: _pos, ...rest } = base.permissions;
  const permissions = { ...rest, LOYALTY_MANAGE: 'ACCOUNT', ...(manage ? { POS_MANAGE: 'ACCOUNT' } : {}) };
  const app = { pickup: false, hideImages: true };
  return renderApp('/panel/sadakat/mobil-uygulama?sekme=ayarlar', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes({ ...base, permissions, modules: { LOYALTY: true, POS: true } } as unknown as MyAccess),
    'GET /loyalty/scope': { items: ['Merkez', 'Sahil'].map((n) => ({ branchId: n, branchName: n, businessId: 'bz', businessName: 'Deneme', canManage: true })), businesses: ids.map((id) => ({ id, name: `İşletme ${id}`, canManage: true, programActive: true, programType: 'POINTS', programName: 'Kart' })), smsEnabled: false },
    'GET /mobile-admin': { business: 'Deneme', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents: [], intro: [], articles: [], campaigns: [], permissions: { content: true, notify: true, payment: true, loyalty: true }, features: {}, pushDriver: 'http', payDriver: 'FAKE' },
    'GET /pos/settings': admin(settings),
    'PUT /pos/settings': admin({ mobileTips: true }),
    'GET /pos/delivery/Merkez/app': app,
    'GET /pos/delivery/Sahil/app': { pickup: true, delivery: false, hideImages: false },
    'PUT /pos/delivery/Sahil/app': {},
  } as never }).api;
}

it('bahşiş ayarı buradan kaydedilir; satış ekranının öteki ayarları görünmez', async () => {
  const api = open();
  const save = await screen.findByRole('button', { name: 'Kaydet' });
  expect(save).toBeDisabled();
  expect(screen.queryByText('İşletme tipi')).toBeNull();
  expect(screen.queryByLabelText('Ayar ara')).toBeNull();
  const card = screen.getByRole('heading', { name: 'Bahşiş ve bakiye yükleme' }).closest('.MuiCard-root') as HTMLElement;
  fireEvent.click(within(card).getAllByRole('switch')[0]!);
  expect(save).toBeEnabled();
  // Kaydetmeden başka bölüme geçerken sorulur.
  fireEvent.click(screen.getByRole('tab', { name: 'Raporlar' }));
  const ask = await screen.findByRole('dialog');
  fireEvent.click(within(ask).getAllByRole('button')[0]!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('tab', { name: 'Ayarlar' })).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(save);
  await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
  expect(api.find('PUT', '/pos/settings')[0]!.body).toEqual({ businessId: 'bz', changes: { mobileTips: !defaults.mobileTips } });
});

it('yalnız burada değişen ayar gönderilir; satış ekranının kayıtlı ayarları istekte yoktur', async () => {
  const api = open(true, { autoLockSec: 60, mobileTips: !defaults.mobileTips, tipPresets: [5, 8] });
  const card = (await screen.findByRole('heading', { name: 'Bahşiş ve bakiye yükleme' })).closest('.MuiCard-root') as HTMLElement;
  fireEvent.click(within(card).getAllByRole('switch')[0]!);
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
  expect(api.find('PUT', '/pos/settings')[0]!.body).toEqual({ businessId: 'bz', changes: { mobileTips: null } });
});

it('kaydedilmemiş bahşiş varken işletme değiştirilirse önce sorulur', async () => {
  open(true, {}, ['bz', 'by']);
  const card = (await screen.findByRole('heading', { name: 'Bahşiş ve bakiye yükleme' })).closest('.MuiCard-root') as HTMLElement;
  fireEvent.click(within(card).getAllByRole('switch')[0]!);
  const pick = async () => {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'İşletme' }));
    fireEvent.click(await screen.findByRole('option', { name: 'İşletme by' }));
  };
  await pick();
  const ask = await screen.findByRole('dialog');
  fireEvent.click(within(ask).getAllByRole('button')[0]!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('combobox', { name: 'İşletme' })).toHaveTextContent('İşletme bz');
  expect(screen.getByText('Kaydedilmemiş değişiklik var')).toBeInTheDocument();
  await pick();
  fireEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button')[1]!);
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'İşletme' })).toHaveTextContent('İşletme by'));
});

it('gel-al ve görsel seçilen şubeye yazılır', async () => {
  const api = open();
  expect(await screen.findByRole('switch', { name: 'Uygulamadan gel-al siparişi al' })).not.toBeChecked();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Şube' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Sahil' }));
  const images = await screen.findByRole('switch', { name: 'Uygulamada görselleri göster' });
  await waitFor(() => expect(images).toBeChecked());
  fireEvent.click(images);
  await waitFor(() => expect(api.find('PUT', '/pos/delivery/Sahil/app')).toHaveLength(1));
  expect(api.find('PUT', '/pos/delivery/Sahil/app')[0]!.body).toEqual({ hideImages: true });
});

it('eve servis seçilen şubede açılır; sunucu bilmiyorsa satır görünmez', async () => {
  const api = open();
  expect(await screen.findByRole('switch', { name: 'Uygulamadan gel-al siparişi al' })).toBeInTheDocument();
  expect(screen.queryByRole('switch', { name: 'Uygulamadan eve servis siparişi al' })).toBeNull();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Şube' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Sahil' }));
  fireEvent.click(await screen.findByRole('switch', { name: 'Uygulamadan eve servis siparişi al' }));
  await waitFor(() => expect(api.find('PUT', '/pos/delivery/Sahil/app')).toHaveLength(1));
  expect(api.find('PUT', '/pos/delivery/Sahil/app')[0]!.body).toEqual({ delivery: true });
});

it('satış ekranını yönetemeyen kişi Ayarlar bölümünü görmez', async () => {
  open(false);
  expect(await screen.findByRole('tab', { name: 'Raporlar' })).toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Ayarlar' })).toBeNull();
});
