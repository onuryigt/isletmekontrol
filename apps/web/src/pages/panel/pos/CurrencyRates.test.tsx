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
  expect(dlg.queryByText(/%20/)).toBeNull();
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
  expect(dlg.queryByText(/%20/)).toBeNull();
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

it.each([['42', false], ['28', false], ['42,000001', true], ['27,999999', true], ['350', true]] as const)(
  'kayıtlı kurdan yüzde 20 üzeri sapmayı incelemede bildirir, kaydı engellemez (%s)', async (value, warn) => {
    const { dlg, writes } = await open();
    fireEvent.change(await dlg.findByRole('textbox', { name: 'USD' }), { target: { value } });
    fireEvent.click(dlg.getByText('Değişiklikleri incele'));
    expect(!!dlg.queryByText(/USD.*%20/)).toBe(warn);
    expect(writes()).toHaveLength(0);
    fireEvent.click(dlg.getByText('Kurları kaydet'));
    await screen.findByText('Döviz kurları kaydedildi.');
    expect(writes()).toHaveLength(1);
  });

it('öncelikli dövizleri doğrudan, diğerlerini açılır listede sunar ve seçili kurları gizlemez', async () => {
  const { dlg, writes } = await open({ ...view, codes: ['CAD', 'GBP', 'EUR', 'USD', 'CHF'], rates: [] });
  await dlg.findByRole('button', { name: 'EUR ekle' });
  const buttons = () => dlg.queryAllByRole('button', { name: / ekle$/ }).map(b => b.getAttribute('aria-label'));
  expect(buttons()).toEqual(['EUR ekle', 'USD ekle', 'GBP ekle']);
  const toggle = dlg.getByRole('button', { name: 'Başka döviz' });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(dlg.getByRole('button', { name: 'CHF ekle' }));
  fireEvent.change(dlg.getByRole('textbox', { name: 'CHF' }), { target: { value: '45' } });
  fireEvent.click(toggle);
  expect(dlg.getByRole('textbox', { name: 'CHF' })).toHaveValue('45');
  expect(dlg.queryByRole('button', { name: 'CAD ekle' })).toBeNull();
  expect(writes()).toHaveLength(0);
});

const auto = { ...view, acceptsAuto: true, rates: [{ code: 'EUR', rate: 40.285, marginBp: null }, { code: 'USD', rate: 35, marginBp: null }] };
const bank = { date: '2026-12-30', rates: [{ code: 'EUR', rate: 41 }, { code: 'USD', rate: 36.5 }] };
async function openAuto(data: object = auto, sheet: unknown = bank) {
  const a = ownerAccess();
  const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes({ ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } }),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Salon', businessId: BUSINESS_ID, businessName: 'Kafe' }],
    'GET /pos/payment-methods': { methods: [], closingLines: [] },
    ['GET ' + path]: data, ['GET ' + path + '/central-bank']: sheet,
    ['PUT ' + path]: ({ body }: FakeRequest) => ({ ...data, rates: body.rates, revision: 'v2' }),
  } });
  fireEvent.click(await screen.findByRole('button', { name: 'Döviz kurları' }));
  const dlg = within(await screen.findByRole('dialog', { name: /Döviz kurları/ }));
  await dlg.findByRole('textbox', { name: 'EUR' });
  return { api, dlg, writes: () => api.find('PUT', path) };
}
it('Merkez Bankası kuru alanlara gelir, elle kalır ve incelenmeden kaydedilmez', async () => {
  const { dlg, api, writes } = await openAuto();
  expect(api.find('GET', path + '/central-bank')).toHaveLength(0);
  fireEvent.click(dlg.getByRole('button', { name: 'Merkez Bankası kurunu getir' }));
  await waitFor(() => expect(dlg.getByRole('textbox', { name: 'EUR' })).toHaveValue('41'));
  expect(dlg.getByRole('textbox', { name: 'USD' })).toHaveValue('36,5');
  expect(dlg.getByText(/30 Ara.* bülteni/)).toBeVisible();
  fireEvent.click(dlg.getByText('Değişiklikleri incele'));
  expect(writes()).toHaveLength(0);
  fireEvent.click(dlg.getByText('Kurları kaydet'));
  await waitFor(() => expect(writes()[0].body.rates).toEqual([{ code: 'EUR', rate: 41, marginBp: null }, { code: 'USD', rate: 36.5, marginBp: null }]));
});
it('kendiliğinden güncelleme payla açılır; kur alanı elle değişmez, hatalı pay kaydedilmez', async () => {
  const { dlg, writes } = await openAuto();
  fireEvent.click(dlg.getByRole('switch', { name: 'USD kendiliğinden güncellensin' }));
  const margin = await dlg.findByRole('textbox', { name: 'USD payı (%)' });
  await waitFor(() => expect(dlg.getByRole('textbox', { name: 'USD' })).toHaveValue('36,5'));
  expect(dlg.getByRole('textbox', { name: 'USD' })).toHaveAttribute('readonly');
  for (const value of ['abc', '-21', '20,5']) {
    fireEvent.change(margin, { target: { value } });
    expect(dlg.getByRole('button', { name: 'Değişiklikleri incele' })).toBeDisabled();
  }
  fireEvent.change(margin, { target: { value: '-2' } });
  expect(dlg.getByRole('textbox', { name: 'USD' })).toHaveValue('35,77');
  fireEvent.click(dlg.getByText('Değişiklikleri incele'));
  expect(dlg.getByText(/Kendiliğinden güncellenir/)).toBeVisible();
  fireEvent.click(dlg.getByText('Kurları kaydet'));
  await waitFor(() => expect(writes()[0].body.rates).toEqual([{ code: 'EUR', rate: 40.285, marginBp: null }, { code: 'USD', rate: 35.77, marginBp: -200 }]));
});
it('kendiliğinden güncellenen kur kapatılınca elle yazılır', async () => {
  const { dlg, writes } = await openAuto({ ...auto, rates: [auto.rates[0], { code: 'USD', rate: 35.77, marginBp: -200 }] });
  expect(dlg.getByRole('textbox', { name: 'USD payı (%)' })).toHaveValue('-2');
  fireEvent.click(dlg.getByRole('switch', { name: 'USD kendiliğinden güncellensin' }));
  fireEvent.click(dlg.getByText('Değişiklikleri incele'));
  fireEvent.click(dlg.getByText('Kurları kaydet'));
  await waitFor(() => expect(writes()[0].body.rates[1]).toEqual({ code: 'USD', rate: 35.77, marginBp: null }));
});
it('Merkez Bankası’na ulaşılamazsa kurlar durur ve neden yazar', async () => {
  const { dlg } = await openAuto(auto, reply(503, { statusCode: 503, message: 'Merkez Bankası kurları şu an okunamadı.' }));
  fireEvent.click(dlg.getByRole('button', { name: 'Merkez Bankası kurunu getir' }));
  expect(await dlg.findByText(/şu an okunamadı/)).toBeVisible();
  expect(dlg.getByRole('textbox', { name: 'EUR' })).toHaveValue('40,285');
});
it('%20’den çok uzaklaştığı için yazılmayan kur yöneticiye söylenir', async () => {
  const { dlg } = await openAuto({ ...auto, rates: [{ code: 'EUR', rate: 35, marginBp: 0, heldRate: 48 }, auto.rates[1]] });
  expect(dlg.getByText(/Merkez Bankası kuru 48 olduğu hâlde kendiliğinden yazılmadı/)).toBeVisible();
  expect(dlg.getAllByRole('alert')).toHaveLength(1);
  fireEvent.click(dlg.getByRole('button', { name: 'Merkez Bankası kurunu getir' }));
  await waitFor(() => expect(dlg.getByRole('textbox', { name: 'EUR' })).toHaveValue('41'));
  expect(dlg.queryByText(/kendiliğinden yazılmadı/)).toBeNull();
});
it('kur beklenirken yazılan değişiklik yanıt gelince silinmez', async () => {
  let go: (() => void) | undefined;
  const { dlg } = await openAuto(auto, () => new Promise((r) => { go = () => r(bank); }));
  fireEvent.click(dlg.getByRole('button', { name: 'Merkez Bankası kurunu getir' }));
  fireEvent.click(dlg.getByRole('button', { name: 'USD kapat' }));
  fireEvent.click(dlg.getByRole('button', { name: 'GBP ekle' }));
  fireEvent.change(dlg.getByRole('textbox', { name: 'GBP' }), { target: { value: '50' } });
  await waitFor(() => expect(go).toBeDefined());
  go!();
  await waitFor(() => expect(dlg.getByRole('textbox', { name: 'EUR' })).toHaveValue('41'));
  expect(dlg.getByRole('textbox', { name: 'GBP' })).toHaveValue('50');
  expect(dlg.queryByRole('textbox', { name: 'USD' })).toBeNull();
});
it('kur beklenirken elle yazılan rakam bültenle değişmez; dokunulmayan ve boş eklenen döviz bülteni alır', async () => {
  let go: (() => void) | undefined;
  const { dlg } = await openAuto(auto, () => new Promise((r) => { go = () => r({ ...bank, rates: [...bank.rates.filter((b) => b.code !== 'GBP'), { code: 'GBP', rate: 57 }] }); }));
  const value = (code: string) => dlg.getByRole('textbox', { name: code });
  fireEvent.click(dlg.getByRole('button', { name: 'Merkez Bankası kurunu getir' }));
  fireEvent.change(value('EUR'), { target: { value: '43,5' } });
  fireEvent.click(dlg.getByRole('button', { name: 'GBP ekle' }));
  await waitFor(() => expect(go).toBeDefined());
  go!();
  await waitFor(() => expect(value('GBP')).toHaveValue('57'));
  expect(value('EUR')).toHaveValue('43,5');
});
