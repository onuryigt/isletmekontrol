import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { OnboardingState } from '../../api/types';
import { POS_PATHS } from '../../lib/posPanel';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, branch, business, ownerAccess, reply, signedInRoutes, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { openingPlan } from './OpeningGuide';
import { wallet } from './pos/SetupWallet.fixture';

const onboarded: OnboardingState = {
  email: user.email, emailVerified: true, branch, business, team: { invitations: 0, members: 2 },
  complete: true, finished: true, autoOpen: false, dismissed: true, doneCount: 3, total: 3, nextStep: null,
  steps: [
    { key: 'BUSINESS', title: 'İşletme bilgileri', status: 'DONE' },
    { key: 'TEAM', title: 'Ekip', status: 'DONE' },
    { key: 'EMAIL', title: 'E-posta', status: 'DONE' },
  ],
};
const readinessPath = '/pos/onboarding/' + BRANCH_ID + '/readiness';
function readiness(missing = '') {
  return {
    branchId: BRANCH_ID, businessId: BUSINESS_ID, checkedAt: '2026-12-03T00:00:00Z',
    readyForLive: false as const, readyForTrial: !missing,
    checks: ['business', 'catalog', 'staff', 'terminals', 'payments', 'ai'].map(key => ({
      key, title: key, detail: key + ' details', required: key !== 'ai',
      status: key === missing ? 'missing' as const : 'configured' as const,
    })),
  };
}

function owner() {
  const access = ownerAccess();
  access.modules = { AI: true, POS: true, SALES: true };
  access.permissions.AI_USE = 'ACCOUNT';
  access.permissions.POS_MANAGE = 'ACCOUNT';
  return access;
}

function launch(access = owner(), response = () => readiness('catalog'), path = '/panel?kurulum=1') {
  return renderApp(path, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: { ...signedInRoutes(access), 'GET /onboarding': onboarded, ['GET ' + readinessPath]: response },
  });
}

async function beginBusiness(response: unknown) {
  const root = '/pos/onboarding/' + BRANCH_ID + '/ai';
  const { api } = renderApp('/panel?kurulum=1', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(owner()),
      'GET /onboarding': onboarded,
      ['GET ' + readinessPath]: readiness(),
      ['GET ' + root]: wallet,
      ['POST ' + root + '/business']: response,
    },
  });
  const guide = within(await screen.findByRole('dialog', { name: 'Kurulum asistanı' }));
  await userEvent.click(guide.getByText('İşletme'));
  await userEvent.click(guide.getByRole('button', { name: 'İşletmemi asistana anlat' }));
  const field = await guide.findByLabelText('İşletmenizi kısaca anlatın');
  return { api, guide, root, field };
}

describe('Açılış rehberi', () => {
  it('kartı gizlenmiş kullanıcı kayıtlı şubeyle devam eder, menüden provaya kadar gerçek durumu yeniler', async () => {
    let result = readiness('catalog');
    const { api } = launch(owner(), () => result, '/panel?filtre=1');
    await userEvent.click(await screen.findByRole('button', { name: 'Kurulum asistanı' }, { timeout: 12000 }));
    const guide = within(await screen.findByRole('dialog', { name: 'Kurulum asistanı' }));
    const menu = await guide.findByRole('link', { name: 'Menü asistanı' });
    expect(menu).toHaveAttribute('href', POS_PATHS.catalog + '?isletme=' + BUSINESS_ID + '&sube=' + BRANCH_ID + '&kurulum=1');
    expect(guide.getByText(/fotoğraf, QR bağlantısı veya metinle/)).toBeInTheDocument();
    expect(guide.getByRole('link', { name: 'Kurulum ve test' })).toHaveAttribute('href', POS_PATHS.setup + '?sube=' + BRANCH_ID + '&adim=menu');
    expect(guide.queryByRole('link', { name: 'Kasa provası' })).toBeNull();
    expect(guide.getByRole('link', { name: 'Asistana sorun' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=asistan');
    expect(guide.getByRole('link', { name: 'Günlük özeti e-postayla alın' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=bildirimler');

    result = readiness('staff');
    await userEvent.click(guide.getByRole('button', { name: 'Yeniden kontrol et' }));
    expect(await guide.findByText('staff details')).toBeInTheDocument();
    expect(guide.getByRole('link', { name: 'Kurulum ve test' })).toHaveAttribute('href', POS_PATHS.setup + '?sube=' + BRANCH_ID + '&adim=ekip');

    result = readiness();
    await userEvent.click(guide.getByRole('button', { name: 'Yeniden kontrol et' }));
    expect(await guide.findByRole('link', { name: 'Kasa provası' })).toHaveAttribute('href', POS_PATHS.setup + '?sube=' + BRANCH_ID + '&adim=prova');
    expect(guide.getByText(/Canlı satış onayı verilmedi/)).toBeInTheDocument();
    expect(api.calls.some(c => c.method !== 'GET' && /onboarding|invitation|ai\//.test(c.path))).toBe(false);
    await userEvent.click(guide.getByRole('button', { name: 'Panele geç' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?filtre=1'));
  });

  it('asistan kapalıyken elle menü eklenebilir, satış izni yokken rapor bağlantısı sunulmaz', async () => {
    const access = owner();
    access.modules!.AI = false;
    delete access.permissions.SALES_VIEW;
    launch(access);
    const guide = within(await screen.findByRole('dialog', { name: 'Kurulum asistanı' }));
    expect(await guide.findByRole('link', { name: 'Ürünleri elle gir' })).toBeInTheDocument();
    expect(guide.queryByRole('link', { name: 'Asistana sorun' })).toBeNull();
    expect(guide.queryByRole('link', { name: /e-postayla/ })).toBeNull();
  });

  it('kasa izni yoksa sorgu yapmaz, asistan bağlantısından doğrudan rehber açılabilir', async () => {
    const access = owner();
    delete access.permissions.POS_MANAGE;
    const { api } = launch(access);
    const guide = within(await screen.findByRole('dialog', { name: 'Kurulum asistanı' }));
    expect(guide.getByRole('link', { name: 'Asistana sorun' })).toBeInTheDocument();
    expect(api.find('GET', readinessPath)).toHaveLength(0);
  });

  it('başka şubeyi, eksik veya çelişkili yanıtı provalık kabul etmez', () => {
    const good = readiness();
    for (const response of [
      { ...good, branchId: 'another' },
      { ...good, businessId: 'another' },
      { ...good, checks: good.checks.slice(1) },
      { ...good, checks: [...good.checks, good.checks[1]] },
      { ...good, readyForTrial: false },
      { ...readiness('payments'), readyForTrial: true },
    ]) expect(openingPlan(response, BRANCH_ID, BUSINESS_ID)).toBeNull();
  });

  it('asistan izni yokken standart e-posta aboneliklerine yönlendirir', async () => {
    const access = owner();
    delete access.permissions.AI_USE;
    launch(access);
    const guide = within(await screen.findByRole('dialog', { name: 'Kurulum asistanı' }));
    expect(guide.getByRole('link', { name: 'Günlük özeti e-postayla alın' })).toHaveAttribute('href', '/panel/raporlar/dosyalar?sekme=abonelikler');
  });

  it('açıklamadan işletme taslağını onayla alır, kullanıcı kaydedene kadar bilgileri değiştirmez', async () => {
    const { api, guide, root, field } = await beginBusiness({ name: 'Taş Fırın', sector: 'Pastane', services: ['delivery'] });
    const name = await guide.findByLabelText(/İşletme adı/);
    const tax = guide.getByLabelText('Vergi dairesi');
    await userEvent.type(tax, 'Alsancak');
    fireEvent.change(field, { target: { value: 'Taş Fırın. Pastane, paket servis var.' } });
    const suggest = guide.getByRole('button', { name: 'Öneri al' });
    expect(suggest).toBeDisabled();
    await userEvent.click(guide.getByRole('checkbox'));
    await userEvent.click(suggest);
    const fill = await guide.findByRole('button', { name: 'Formu doldur ve kontrol et' });
    expect(name).toHaveValue(business.name);
    expect(api.find('POST', root + '/business')[0].body).toMatchObject({ consent: true, expectedCredits: 1, description: 'Taş Fırın. Pastane, paket servis var.' });
    expect(JSON.stringify(api.find('POST', root + '/business')[0].body)).not.toContain('Alsancak');
    await userEvent.click(fill);
    expect(name).toHaveValue('Taş Fırın');
    expect(guide.getByLabelText('Sektör')).toHaveValue('Pastane');
    expect(tax).toHaveValue('Alsancak');
    expect(api.find('PUT', '/onboarding/business')).toHaveLength(0);
  });

  it('adrese, telefona veya şifreye dönüşen metinde onayı sıfırlar ve veriyi göndermez', async () => {
    const { api, guide, field, root } = await beginBusiness({});
    const consent = guide.getByRole('checkbox');
    const suggest = guide.getByRole('button', { name: 'Öneri al' });
    fireEvent.change(field, { target: { value: 'Pastane' } });
    await userEvent.click(consent);
    expect(suggest).toBeEnabled();
    for (const value of ['Pastane ayse@example.com', 'Fırın 0555 555 11 22', 'Şifre: deneme']) {
      fireEvent.change(field, { target: { value } });
      expect(consent).not.toBeChecked();
      expect(consent).toBeDisabled();
      expect(suggest).toBeDisabled();
    }
    expect(api.find('POST', root + '/business')).toHaveLength(0);
  });

  it.each([
    { reason: 'sunucu hatası', response: reply(500, { message: 'private diagnostic' }) },
    { reason: 'metinde geçmeyen işletme adı', response: { name: 'Başka İşletme', services: [] } },
    { reason: 'eksik yanıt', response: { name: 'Mahalle' } },
  ])('$reason durumunda yeniden onay bekler ve elle düzenlenmiş alanı korur', async ({ response }) => {
    const { api, guide, field, root } = await beginBusiness(response);
    const name = guide.getByLabelText(/İşletme adı/);
    fireEvent.change(name, { target: { value: 'Yel Değirmeni' } });
    fireEvent.change(field, { target: { value: 'Mahalle fırını' } });
    await userEvent.click(guide.getByRole('checkbox'));
    await userEvent.click(guide.getByRole('button', { name: 'Öneri al' }));
    expect(await guide.findByText(/Öneri alınamadı/)).toBeInTheDocument();
    expect(guide.queryByText('private diagnostic')).toBeNull();
    expect(guide.getByRole('checkbox')).not.toBeChecked();
    expect(name).toHaveValue('Yel Değirmeni');
    expect(api.find('POST', root + '/business')).toHaveLength(1);
    expect(api.find('PUT', '/onboarding/business')).toHaveLength(0);
  });

  it('salt okunur hesapta kurulum bağlantısı açılmaz', async () => {
    const access = owner();
    access.account = { ...access.account, status: 'READ_ONLY' };
    const { api } = launch(access);
    await screen.findByText('Merhaba Ayşe');
    expect(screen.queryByRole('dialog', { name: 'Kurulum asistanı' })).toBeNull();
    expect(api.find('GET', readinessPath)).toHaveLength(0);
    expect(api.find('GET', '/onboarding')).toHaveLength(0);
  });
});
