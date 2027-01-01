import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { CountryRules } from '../../lib/countries';
import { foreignTaxProblem } from '../../lib/countries';
import { ACCOUNT_ID, branch, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { invoiceReadiness } from './businessInsights';

const tr: CountryRules = { code: 'TR', timezone: 'Europe/Istanbul', rates: [0, 100, 1000, 2000], standard: 2000, defaultRate: 1000, taxId: 'VKN', taxPattern: '[0-9]{10,11}', taxExample: '1234567890', local: true };
const at: CountryRules = { code: 'AT', timezone: 'Europe/Vienna', rates: [0, 490, 1000, 1300, 2000], standard: 2000, defaultRate: 2000, taxId: 'UID', taxPattern: '(AT)?U[0-9]{8}', taxExample: 'ATU12345678', local: false };
const business = { id: BUSINESS_ID, name: 'Yılmaz Kafe', legalName: 'Yılmaz Gıda', taxNumber: '1234567890', taxOffice: 'Kadıköy', sector: 'Kafe', timezone: 'Europe/Istanbul', currency: 'TRY', createdAt: '2026-01-01T00:00:00Z', companyType: 'LIMITED', country: 'TR' };
const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const pick = async (box: HTMLElement, name: string) => {
  await userEvent.click(await within(box).findByRole('combobox', { name: 'Ülke' }));
  await userEvent.click(await screen.findByRole('option', { name }));
};

it('vergi numarası ülkenin biçimiyle denetlenir; yurt dışında vergi dairesi aranmaz', () => {
  expect(foreignTaxProblem(' atu 123.456-78 ', at)).toBeNull();
  expect(foreignTaxProblem('', at)).toBeNull();
  expect(foreignTaxProblem('1234567890', at)).toBe('Bu numara UID biçimine uymuyor. Örnek: ATU12345678');
  expect(invoiceReadiness({ legalName: 'X', taxNumber: 'ATU12345678', taxOffice: null, country: 'AT' }).map((c) => c.done)).toEqual([true, true]);
});

it('işletmenin ülkesi değişince alanlar ve oranlar değişir, Türkiye’ye özel bilgi silinir', async () => {
  const { api } = renderApp('/panel/isletmeler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /businesses': [business], 'GET /branches': [branch], 'GET /members': [], 'GET /countries': [at, tr], [`PATCH /businesses/${BUSINESS_ID}`]: business } });
  await userEvent.click(await screen.findByRole('button', { name: 'Yılmaz Kafe düzenle' }));
  const box = await screen.findByRole('dialog');
  await pick(box, 'Avusturya');
  expect(box).toHaveTextContent('KDV oranları %4,9, %10, %13, %20 olarak gelir.');
  expect(box).toHaveTextContent('Oran yazmadan eklediğiniz ürün %20 ile açılır.');
  expect(box).toHaveTextContent('%4,9 oranlı kalemleri kontrol edin.');
  expect(box).toHaveTextContent('Vergi dairesi ve şirket türü yalnız Türkiye’de kullanılır; kaydedince silinir.');
  expect(box).toHaveTextContent('Menüdeki ürünlerin KDV oranı kendiliğinden değişmez.');
  expect(within(box).queryByLabelText('Vergi dairesi')).toBeNull();
  expect(within(box).queryByRole('combobox', { name: 'Şirket türü' })).toBeNull();
  const no = within(box).getByLabelText('Vergi numarası (UID)');
  expect(no).toHaveAccessibleDescription(/biçimine uymuyor/);
  await userEvent.clear(no);
  await userEvent.type(no, 'ATU12345678');
  await userEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PATCH', `/businesses/${BUSINESS_ID}`)).toHaveLength(1));
  expect(api.find('PATCH', `/businesses/${BUSINESS_ID}`)[0].body).toMatchObject({ country: 'AT', taxNumber: 'ATU12345678', taxOffice: null, companyType: null });
});

it('kurulumda ülke sorulur; eski sunucuda sorulmaz ve gönderilmez', async () => {
  const state = (b: object) => ({ steps: [{ key: 'EMAIL', title: 'E', status: 'DONE' }, { key: 'BUSINESS', title: 'B', status: 'TODO' }, { key: 'TEAM', title: 'T', status: 'TODO' }], nextStep: 'BUSINESS', doneCount: 1, total: 3, finished: false, complete: false, autoOpen: true, dismissed: false, email: 'a@b.c', emailVerified: true, business: b, branch: { id: BRANCH_ID, name: 'Yılmaz Kafe' }, team: { invitations: 0, members: 1 } });
  const routes = { ...signedInRoutes(ownerAccess()), 'GET /roles': [], 'GET /countries': [tr, at], 'PUT /onboarding/business': state(business) };
  const first = renderApp('/panel', { ...signedIn, routes: { ...routes, 'GET /onboarding': state({ ...business, taxNumber: null, phone: null }) } });
  const box = await screen.findByRole('dialog', { name: 'Kurulum' });
  await pick(box, 'Avusturya');
  await userEvent.type(within(box).getByLabelText('Vergi numarası (UID)'), 'ATU12345678');
  await userEvent.click(within(box).getByRole('button', { name: 'Kaydet ve devam et' }));
  await waitFor(() => expect(first.api.find('PUT', '/onboarding/business')).toHaveLength(1));
  expect(first.api.find('PUT', '/onboarding/business')[0].body).toMatchObject({ country: 'AT', taxNumber: 'ATU12345678', taxOffice: '', companyType: null });
  first.unmount();

  const { country: _, ...old } = business;
  const second = renderApp('/panel', { ...signedIn, routes: { ...routes, 'GET /onboarding': state(old) } });
  const oldBox = await screen.findByRole('dialog', { name: 'Kurulum' });
  await within(oldBox).findByLabelText('Vergi dairesi');
  expect(within(oldBox).queryByRole('combobox', { name: 'Ülke' })).toBeNull();
  await userEvent.click(within(oldBox).getByRole('button', { name: 'Kaydet ve devam et' }));
  await waitFor(() => expect(second.api.find('PUT', '/onboarding/business')).toHaveLength(1));
  expect(second.api.find('PUT', '/onboarding/business')[0].body).not.toHaveProperty('country');
  expect(second.api.find('GET', '/countries')).toHaveLength(0);
});
