import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { DEFAULT_SETTINGS } from '../../../lib/posFloor';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { customerRows, customerSheet, mappingError } from './customerSheet';

const target = `/pos/delivery/${BRANCH_ID}/legacy`;
const summary = { total: 1, newCustomers: 1, newAddresses: 1, duplicates: 0, issues: [], token: 'preview', committed: false };

async function setup(preview: unknown) {
  const user = userEvent.setup();
  const owner = ownerAccess();
  const access = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
  const { api } = renderApp('/panel/satis-ekrani/ayarlar', {
    token: 'test', accountId: ACCOUNT_ID, routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Pide' }],
      'GET /pos/settings': {
        business: { id: BUSINESS_ID, name: 'Pide' }, settings: {}, effective: DEFAULT_SETTINGS, defaults: DEFAULT_SETTINGS,
        keys: [], roles: [], profiles: [],
      },
      [`POST ${target}/preview`]: preview,
      [`POST ${target}/commit`]: { ...summary, committed: true, token: null },
    },
  });
  await user.click(await screen.findByText('Müşterileri içe aktar'));
  const file = new File(['Ad;GSM;Adres;Şifre\nTest;05000000000;Örnek;gizli'], 'adres.csv', { type: 'text/csv' });
  await user.upload(screen.getByLabelText('GoPOS müşteri dosyası'), file);
  await screen.findByText(/1 veri satırı/);
  expect(api.find('POST', target + '/preview')).toHaveLength(0);
  await user.click(screen.getByText('Önizle'));
  return { api, user };
}

describe('GoPOS müşteri aktarımı', () => {
  it('yalnız eşlenen alanları önizler, şube ve önizleme onayı ile aktarır', async () => {
    const { user, api } = await setup(summary);
    const commit = await screen.findByText('Onayla ve aktar');
    const body = { source: 'GOPOS', rows: [{ name: 'Test', phone: '05000000000', address: 'Örnek' }] };
    expect(api.find('POST', target + '/preview')[0].body).toEqual(body);
    expect(api.find('POST', target + '/commit')).toHaveLength(0);
    await user.click(commit);
    await screen.findByText(/Aktarıldı/);
    expect(api.find('POST', target + '/commit')[0].body).toEqual({ ...body, token: 'preview' });
    expect(screen.queryByText('Onayla ve aktar')).not.toBeInTheDocument();
  });

  it('çakışmada kayıt oluşturma eylemi sunmaz', async () => {
    const { api } = await setup({ ...summary, token: null, issues: [{ row: 1, message: 'Çakışma' }] });
    await screen.findByText(/1. kayıt · Çakışma/);
    expect(screen.queryByText('Onayla ve aktar')).not.toBeInTheDocument();
    expect(api.find('POST', target + '/commit')).toHaveLength(0);
  });

  it('tekrar eden başlıkları kullanıcıya bırakır ve aynı sütunu iki kez bağlamaz', () => {
    const { mapping } = customerSheet([['AD SOYAD', 'TELEFON', 'GSM'], ['Test', '05000000000', '05000000000']]);
    expect(mapping.name).toBe(0);
    expect(mapping.phone).toBe(-1);
    expect(mappingError(mapping)).toBeTruthy();
    expect(mappingError({ ...mapping, phone: 0 })).toBeTruthy();
    expect(mappingError({ ...mapping, phone: 1 })).toBeUndefined();
  });

  it('500 satırdan sonraki veriyi ayrı bölüme taşır', () => {
    const { data, mapping } = customerSheet([['Ad', 'Telefon'], ...Array.from({ length: 501 }, (_, i) => ['Test', i])]);
    expect(customerRows(data, mapping, 0)).toHaveLength(500);
    expect(customerRows(data, mapping, 500)).toEqual([{ name: 'Test', phone: '500' }]);
  });
});
