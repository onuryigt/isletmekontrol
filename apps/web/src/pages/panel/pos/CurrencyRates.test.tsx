import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const path = '/pos-admin/currency-rates';
const rows = [{ code: 'EUR', rate: 40.285 }, { code: 'USD', rate: 35 }];
const view = { currency: 'TRY', codes: ['EUR', 'USD', 'GBP'], rates: rows, canEdit: true, revision: 'v1' };
async function open(data: unknown = view, save: unknown = ({ body }: FakeRequest) => ({ ...view, rates: body.rates, revision: 'v2' })) {
  const a = ownerAccess();
  const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes({ ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } }),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Salon', businessId: BUSINESS_ID, businessName: 'Kafe' }],
    'GET /pos/payment-methods': { methods: [], closingLines: [] },
    ['GET ' + path]: data, ['PUT ' + path]: save,
  } });
  const button = await screen.findByRole('button', { name: 'Döviz kurları' });
  expect(api.find('GET', path)).toHaveLength(0);
  fireEvent.click(button);
  const dlg = within(await screen.findByRole('dialog', { name: /Döviz kurları/ }));
  await waitFor(() => expect(api.find('GET', path)[0].query.get('businessId')).toBe(BUSINESS_ID));
  return { dlg, writes: () => api.find('PUT', path) };
}
it('kur ondalıklarını korur, yeni döviz ekler, değişmeyen kuru tutar ve çift onay tek kayıt olur', async () => {
  const { dlg, writes } = await open();
  const euro = await dlg.findByRole('textbox', { name: 'EUR' });
  expect(euro).toHaveValue('40,285');
  fireEvent.change(euro, { target: { value: '41,123456' } });
  fireEvent.click(dlg.getByRole('button', { name: 'GBP ekle' }));
  fireEvent.change(dlg.getByRole('textbox', { name: 'GBP' }), { target: { value: '50.75' } });
  fireEvent.click(dlg.getByText('Değişiklikleri incele'));
  expect(writes()).toHaveLength(0);
  const ok = dlg.getByText('Kurları kaydet');
  fireEvent.click(ok); fireEvent.click(ok);
  await screen.findByText('Döviz kurları kaydedildi.');
  expect(writes()).toHaveLength(1);
  expect(writes()[0].body).toEqual({ businessId: BUSINESS_ID, expectedRevision: 'v1', rates: [
    { code: 'EUR', rate: 41.123456 }, rows[1], { code: 'GBP', rate: 50.75 },
  ] });
});
it('boş veya hatalı kur sessizce dövizi kapatmaz, son kuru kapatmak açık onay ister', async () => {
  const { dlg, writes } = await open();
  const field = await dlg.findByRole('textbox', { name: 'EUR' });
  for (const value of ['', '0', '1,2.3', '1e3', '-1', '0,00001', '1,1234567', '1000001']) {
    fireEvent.change(field, { target: { value } });
    expect(dlg.getByRole('button', { name: 'Değişiklikleri incele' })).toBeDisabled();
  }
  for (const code of ['EUR', 'USD']) fireEvent.click(dlg.getByRole('button', { name: code + ' kapat' }));
  fireEvent.click(dlg.getByText('Değişiklikleri incele'));
  expect(dlg.getByText(/Dövizle ödeme kapanacak/)).toBeVisible();
  expect(writes()).toHaveLength(0);
  fireEvent.click(dlg.getByText('Kurları kaydet'));
  await waitFor(() => expect(writes()[0].body.rates).toEqual([]));
});
it('şube yetkisiyle yalnız okur', async () => {
  const { dlg } = await open({ ...view, canEdit: false });
  expect(await dlg.findByText(/işletme genelinde/)).toBeVisible();
  expect(dlg.queryByRole('textbox')).toBeNull();
  expect(dlg.queryByText('Değişiklikleri incele')).toBeNull();
});
it('eşzamanlı kayıtta eski taslak tekrar gönderilmez', async () => {
  const { dlg, writes } = await open(view, reply(409, { message: 'Kurlar değişti.' }));
  fireEvent.change(await dlg.findByRole('textbox', { name: 'USD' }), { target: { value: '36' } });
  fireEvent.click(dlg.getByText('Değişiklikleri incele'));
  fireEvent.click(dlg.getByText('Kurları kaydet'));
  expect(await dlg.findByText('Güncel kurları getir')).toBeVisible();
  expect(dlg.queryByText('Kurları kaydet')).toBeNull();
  expect(writes()).toHaveLength(1);
  fireEvent.click(dlg.getByText('Güncel kurları getir'));
  expect(await dlg.findByRole('textbox', { name: 'USD' })).toHaveValue('35');
  expect(writes()).toHaveLength(1);
});
it('sürüm bilgisi olmayan sunucuda kayıt açmaz', async () => {
  const { dlg } = await open({ ...view, revision: undefined });
  expect(await dlg.findByText(/yalnızca görüntülenebilir/)).toBeVisible();
  expect(dlg.queryByRole('textbox')).toBeNull();
});
it.each([[{ code: 'USD', rate: null }], [rows[0], rows[0]]].map(rates => ({ rates })))(
  'geçersiz listeyi düzenlemeye açmaz %#', async ({ rates }) => {
    const { dlg } = await open({ ...view, rates });
    expect(await dlg.findByText('Güncel kurları getir')).toBeVisible();
    expect(dlg.queryByRole('textbox')).toBeNull();
  });
it.each([{ ...view, rates: [], revision: 'v2' }, { ...view, rates: [rows[1]] }])(
  'eksik veya eski kayıt yanıtını başarı saymaz %#', async response => {
    const { dlg } = await open(view, response);
    fireEvent.click(await dlg.findByRole('button', { name: 'EUR kapat' }));
    fireEvent.click(dlg.getByText('Değişiklikleri incele'));
    fireEvent.click(dlg.getByText('Kurları kaydet'));
    expect(await dlg.findByText(/Kayıt doğrulanamadı/)).toBeVisible();
    expect(screen.queryByText('Döviz kurları kaydedildi.')).toBeNull();
  });
