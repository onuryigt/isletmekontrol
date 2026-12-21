import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { DEFAULT_SETTINGS, type PosSettingsAdmin, type SettingKey } from '../../../lib/posFloor';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { type CatalogResetPlan, resetConfirmed } from './CatalogReset';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PATH = '/panel/satis-ekrani/ayarlar';
const PREVIEW = '/pos/menu/reset-preview';
const RESET = '/pos/menu/reset';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const settings: PosSettingsAdmin = {
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' },
  settings: {},
  effective: DEFAULT_SETTINGS,
  defaults: DEFAULT_SETTINGS,
  keys: Object.keys(DEFAULT_SETTINGS) as SettingKey[],
  updatedByName: null,
  updatedAt: null,
  roles: [],
  profiles: [],
};

const count = (remove: number, archive: number) => ({ total: remove + archive, remove, archive, keptArchived: 0 });
const plan = (over: Partial<CatalogResetPlan> = {}): CatalogResetPlan => ({
  categories: count(3, 1),
  items: { ...count(12, 2), withSales: 2, withRecipe: 1 },
  optionGroups: { ...count(4, 1), withSales: 1, withRecipe: 0 },
  setSlots: { ...count(2, 0), withSales: 0 },
  priceVersions: { drafts: 1, scheduled: 0 },
  openTicketItems: 0,
  openTickets: 0,
  empty: false,
  ...over,
});

const routes = (extra: Record<string, unknown>) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/settings': settings,
  'GET /pos/terminals': [],
  'GET /pos/staff': [],
  ...extra,
});

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  const zone = await screen.findByRole('region', { name: 'Tehlikeli bölge' });
  await user.click(within(zone).getByRole('button', { name: 'Kataloğu temizle' }));
  return within(await screen.findByRole('dialog', { name: 'Kataloğu temizle (deneme verisi)' }));
}

describe('kataloğu temizleme (deneme verisi)', () => {
  it('onay metni: büyük/küçük harf ve noktasız I fark etmez', () => {
    expect(resetConfirmed('temizle')).toBe(true);
    expect(resetConfirmed(' TEMİZLE ')).toBe(true);
    expect(resetConfirmed('TEMIZLE')).toBe(true);
    expect(resetConfirmed('evet')).toBe(false);
    expect(resetConfirmed('')).toBe(false);
  });

  it('önizleme yalnız pencere açılınca yüklenir; sayılar, açıklama ve TEMİZLE yazınca gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({ ['GET ' + PREVIEW]: plan(), ['POST ' + RESET]: () => ({ ...plan(), done: true }) }),
    });
    await screen.findByRole('region', { name: 'Tehlikeli bölge' });
    expect(api.find('GET', PREVIEW)).toHaveLength(0);
    const dialog = await openDialog(user);
    const table = within(await dialog.findByRole('table', { name: 'Temizlenecekler' }));
    const row = (name: string) => within(table.getByRole('rowheader', { name }).closest('tr') as HTMLElement);
    expect(row('Ürün').getAllByRole('cell').map((c) => c.textContent)).toEqual(['12', '2']);
    expect(row('Kategori').getAllByRole('cell').map((c) => c.textContent)).toEqual(['3', '1']);
    expect(row('Seçim grubu').getAllByRole('cell').map((c) => c.textContent)).toEqual(['4', '1']);
    expect(row('Menü bölümü').getAllByRole('cell').map((c) => c.textContent)).toEqual(['2', '0']);
    expect(row('Fiyat versiyonu taslağı').getAllByRole('cell')[0].textContent).toBe('1');
    expect(dialog.getByText(/Satış geçmişi olan 2 ürün ve reçetesi \(stok bağı\) olan 1 ürün/)).toBeVisible();
    expect(api.find('GET', PREVIEW)[0].query.get('businessId')).toBe(BUSINESS_ID);

    const go = dialog.getByRole('button', { name: 'Kataloğu temizle' });
    expect(go).toBeDisabled();
    await user.type(dialog.getByLabelText('Onaylamak için TEMİZLE yazın'), 'temiz');
    expect(go).toBeDisabled();
    await user.type(dialog.getByLabelText('Onaylamak için TEMİZLE yazın'), 'le');
    expect(go).toBeEnabled();
    await user.click(go);
    await waitFor(() => expect(api.find('POST', RESET)).toHaveLength(1));
    expect(api.find('POST', RESET)[0].body).toEqual({ businessId: BUSINESS_ID, confirm: 'temizle' });
    expect(await screen.findByText('Katalog temizlendi: 12 ürün silindi, 2 ürün arşivlendi.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('boş katalogda "temizlenecek bir şey yok", gönder düğmesi yok', async () => {
    const user = userEvent.setup();
    const empty = { ...count(0, 0) };
    renderApp(PATH, { ...signedIn, routes: routes({ ['GET ' + PREVIEW]: plan({ empty: true, categories: empty, items: { ...empty, withSales: 0, withRecipe: 0 }, optionGroups: { ...empty, withSales: 0, withRecipe: 0 }, setSlots: { ...empty, withSales: 0 }, priceVersions: { drafts: 0, scheduled: 0 } }) }) });
    const dialog = await openDialog(user);
    expect(await dialog.findByText(/Temizlenecek bir şey yok/)).toBeVisible();
    expect(dialog.queryByRole('button', { name: 'Kataloğu temizle' })).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('açık adisyon varsa uyarı ve kilitli; sunucu hatası pencerede gösterilir', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes({ ['GET ' + PREVIEW]: plan({ openTicketItems: 3, openTickets: 2 }) }) });
    const dialog = await openDialog(user);
    expect(await dialog.findByText('2 açık adisyonda katalogdaki 3 ürün kullanılıyor. Adisyonlar kapanınca yeniden deneyin.')).toBeVisible();
    expect(dialog.getByLabelText('Onaylamak için TEMİZLE yazın')).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Kataloğu temizle' })).toBeDisabled();
  });

  it('önizleme hatası ve gönderimde 409 anlaşılır biçimde görünür', async () => {
    const user = userEvent.setup();
    let fail = true;
    renderApp(PATH, {
      ...signedIn,
      routes: routes({
        ['GET ' + PREVIEW]: () => (fail ? reply(403, { statusCode: 403, message: 'Kataloğu yalnız işletme sahibi ya da işletme yöneticisi temizleyebilir.' }) : plan()),
        ['POST ' + RESET]: (_r: FakeRequest) => reply(409, { statusCode: 409, code: 'POS_RESET_OPEN_TICKETS', message: '1 açık adisyonda katalogdaki 1 ürün kullanılıyor. Adisyonlar kapanınca yeniden deneyin.' }),
      }),
    });
    let dialog = await openDialog(user);
    expect(await dialog.findByText(/yalnız işletme sahibi ya da işletme yöneticisi/)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Vazgeç' }));
    fail = false;
    dialog = await openDialog(user);
    await dialog.findByRole('table', { name: 'Temizlenecekler' });
    await user.type(dialog.getByLabelText('Onaylamak için TEMİZLE yazın'), 'TEMİZLE');
    await user.click(dialog.getByRole('button', { name: 'Kataloğu temizle' }));
    expect(await dialog.findByText(/Adisyonlar kapanınca yeniden deneyin/)).toBeVisible();
    expect(screen.getByRole('dialog')).toBeVisible();
  });
});
