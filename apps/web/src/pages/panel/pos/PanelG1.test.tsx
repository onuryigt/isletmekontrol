import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

function panel(path = 'odeme-yontemleri', installed = true) {
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
  return renderApp('/panel/satis-ekrani/' + path, {
    token: 'tok', accountId: ACCOUNT_ID, routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }],
      'GET /pos/terminals': [], 'GET /pos/staff': [],
      'POST /pos/terminal/activation/confirm': { id: 't' },
      'POST /pos/payment-methods': { id: 'p' },
      'GET /pos/payment-methods': { closingLines: [], methods: [
        { id: 'z', kind: 'CARD', name: 'Z kartı', sortOrder: 0 },
        { id: 's', kind: 'UNPAID', name: 'Ödenmez', system: true, sortOrder: 1 },
      ].filter(m => installed || !m.system) },
    },
  }).api;
}

describe('G1 · yönetim paneli', () => {
  it.each([['10', 'Multinet','MULTINET'],['11','Sodexo','PLUXEE']])('A·P-87/%s · %s şablonundan kurulum', async (_, name, provider) => {
    const api = panel();
    fireEvent.click(await screen.findByText(name + ' · Ekle'));
    await waitFor(() => expect(api.find('POST', '/pos/payment-methods')[0].body).toMatchObject({
      businessId: BUSINESS_ID, name, provider, kind: 'MEAL_CARD', terminalType: 'MEAL_CARD_APP',
    }));
  });
  it('A·P-87/21 · Ödenmez şablonu seçili işletmeye kurulur', async () => {
    const api = panel(undefined, false);
    fireEvent.click(await screen.findByText('Ödenmez · Ekle'));
    await waitFor(() => expect(api.find('POST', '/pos/payment-methods')[0].body).toMatchObject({
      businessId: BUSINESS_ID, name: 'Ödenmez', kind: 'UNPAID', terminalType: 'NONE',
    }));
  });
  it('A·P-87/21,30,31,32 · Ödenmez sistem rozeti, ad kilidi ve kasa sırasını bozmadan ada göre sıralama', async () => {
    const api = panel();
    const table = within(await screen.findByRole('table', { name: 'Ödeme yöntemleri' }));
    expect(table.getByText('Sistem')).toBeVisible();
    expect(screen.getByText('Ödenmez · Kurulu')).toBeDisabled();
    expect(table.getAllByRole('row')[1]).toHaveTextContent('Z kartı');
    fireEvent.click(screen.getByText('Ada göre sırala'));
    expect(table.getAllByRole('row')[1]).toHaveTextContent('Ödenmez');
    expect(api.find('PUT', '/pos/payment-methods/order')).toHaveLength(0);
    fireEvent.click(table.getByLabelText('Ödenmez yöntemini düzenle'));
    expect(await screen.findByDisplayValue('Ödenmez')).toBeDisabled();
  });
  it('A·P-87/29 · boş ad hatası ve kayıt engeli', async () => {
    panel();
    await screen.findByText('Sistem');
    fireEvent.click(screen.getByText('Ödeme yöntemi ekle'));
    expect(await screen.findByText('Ad zorunludur.')).toBeVisible();
    expect(within(screen.getByRole('dialog')).getByText('Ekle')).toBeDisabled();
  });
  it('A·P-97/05,10 · kodun ilk sıfırı korunur ve seçili şubeye gider', async () => {
    const api = panel('terminaller');
    fireEvent.click(await screen.findByRole('button', { name: 'Terminal ekle' }));
    const field = await screen.findByLabelText('Aktivasyon kodu');
    fireEvent.change(field, { target: { value: '01234' } });
    expect(screen.getByText('Cihazı eşle')).toBeDisabled();
    fireEvent.change(field, { target: { value: '012345' } });
    fireEvent.click(screen.getByText('Cihazı eşle'));
    await waitFor(() => expect(api.find('POST', '/pos/terminal/activation/confirm')[0].body).toEqual({
      branchId: BRANCH_ID, name: 'Kasa tableti', code: '012345',
    }));
  });
});
