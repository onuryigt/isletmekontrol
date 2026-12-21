import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess, OnboardingState } from '../../api/types';
import type { MenuAdmin, MenuItem } from '../../lib/pos';
import { POS_PATHS } from '../../lib/posPanel';
import { VIEW_KEY } from '../../lib/session';
import { writeSharedBranch } from '../../lib/sharedBranch';
import { ACCOUNT_ID, BRANCH_ID, branch, business, BUSINESS_ID, ownerAccess, signedInRoutes, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { openingOrigin } from './OpeningReturn';

const OTHER = '66666666-6666-4666-8666-666666666666';
const BACK = 'Kurulum rehberine dön';
const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const onboarded: OnboardingState = {
  email: user.email, emailVerified: true, branch, business, team: { invitations: 0, members: 2 },
  complete: true, finished: true, autoOpen: false, dismissed: true, doneCount: 3, total: 3, nextStep: null,
  steps: [
    { key: 'BUSINESS', title: 'İşletme bilgileri', status: 'DONE' },
    { key: 'TEAM', title: 'Ekip', status: 'DONE' },
    { key: 'EMAIL', title: 'E-posta', status: 'DONE' },
  ],
};
const menu: MenuAdmin = {
  business: { id: BUSINESS_ID, name: business.name, currency: 'TRY' }, canEditCatalog: true,
  branches: [{ id: OTHER, name: 'Bahçe', editable: true }, { id: BRANCH_ID, name: branch.name, editable: true }],
  productCategories: [], categories: [], items: [],
};
const tea: MenuItem = {
  id: 'cay', name: 'Çay', code: null, barcode: null, productKey: 'cay', menuCategoryId: null, productCategoryId: null, price: 2500, taxRateBp: 1000,
  color: null, sortOrder: 0, active: true, archived: false, updatedByName: 'Ayşe Yılmaz', updatedAt: '2026-12-10T09:00:00Z', recipe: null, marginBp: null,
  branchPrices: [], kind: 'ITEM', optionGroupIds: [], setSlots: [], setCost: null, saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [],
};
const readinessPath = (id: string) => '/pos/onboarding/' + id + '/readiness';

function readiness(missing: string, branchId = BRANCH_ID) {
  return {
    branchId, businessId: BUSINESS_ID, checkedAt: '2026-12-03T00:00:00Z', readyForLive: false, readyForTrial: !missing,
    checks: ['business', 'catalog', 'staff', 'terminals', 'payments'].map((key) => ({
      key, title: key, detail: key + ' details', required: true, status: key === missing ? 'missing' : 'configured',
    })),
  };
}

function owner(): MyAccess {
  const access = ownerAccess();
  access.modules = { AI: true, POS: true, SALES: true };
  access.permissions = { ...access.permissions, AI_USE: 'ACCOUNT', POS_MANAGE: 'ACCOUNT' };
  return access;
}

/** İki şubeli işletmede rehber, son kullanılan şube diğeri olsa da kendi şubesiyle açılır. */
async function guide(missing: string, items: MenuItem[] = []) {
  writeSharedBranch(ACCOUNT_ID, OTHER);
  const units = [{ id: OTHER, name: 'Bahçe' }, { id: BRANCH_ID, name: branch.name }]
    .map((b) => ({ ...b, businessId: BUSINESS_ID, businessName: business.name }));
  const { api } = renderApp('/panel?kurulum=1', {
    ...signedIn,
    routes: {
      ...signedInRoutes(owner()),
      'GET /onboarding': onboarded,
      'GET /me/branches': units,
      ['GET ' + readinessPath(BRANCH_ID)]: readiness(missing),
      ['GET ' + readinessPath(OTHER)]: readiness(missing, OTHER),
      'GET /pos/menu': { ...menu, items },
      ['POST /pos/onboarding/' + BRANCH_ID + '/apply']: { items: [{ id: 'yeni', name: 'Pide', category: 'Fırın' }] },
    },
  });
  return { api, dialog: within(await screen.findByRole('dialog', { name: 'Kurulum asistanı' })) };
}

const place = () => screen.getByTestId('location');

async function returnToGuide() {
  await userEvent.click(screen.getByRole('link', { name: BACK }));
  expect(await screen.findByRole('dialog', { name: 'Kurulum asistanı' })).toBeInTheDocument();
  expect(place()).toHaveTextContent('/panel');
  expect(place()).toHaveAttribute('data-search', '?kurulum=1');
}

describe('Kurulum rehberinden geçiş ve dönüş', () => {
  it('kasa kontrolünde adım değişse de aynı şubede kalır, dönüşte durumu yeniden okur', async () => {
    const { api, dialog } = await guide('staff');
    await userEvent.click(await dialog.findByRole('link', { name: 'Kurulum ve test' }));
    expect(await screen.findByRole('heading', { name: 'Personel ve terminal' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki adım' }));
    expect(await screen.findByRole('heading', { name: 'Ödeme ve cihazlar' })).toBeInTheDocument();
    expect(place()).toHaveAttribute('data-search', '?sube=' + BRANCH_ID + '&adim=cihazlar');
    expect(api.find('GET', readinessPath(OTHER))).toHaveLength(0);

    const before = api.find('GET', readinessPath(BRANCH_ID)).length;
    await returnToGuide();
    await waitFor(() => expect(api.find('GET', readinessPath(BRANCH_ID)).length).toBeGreaterThan(before));
    expect(api.find('GET', readinessPath(OTHER))).toHaveLength(0);
  });

  it('kasa kontrolünde başka şube seçilince eski şubenin rehberine dönüş sunmaz', async () => {
    const { dialog } = await guide('staff');
    await userEvent.click(await dialog.findByRole('link', { name: 'Kurulum ve test' }));
    expect(await screen.findByRole('link', { name: BACK })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Bahçe' }));
    await waitFor(() => expect(place()).toHaveAttribute('data-search', '?sube=' + OTHER));
    expect(screen.queryByRole('link', { name: BACK })).not.toBeInTheDocument();
  });

  it('adresteki şube geçiş bilgisindeki şubeyle uyuşmuyorsa rehbere dönüş sunmaz', async () => {
    const access = owner();
    renderApp({ pathname: POS_PATHS.setup, search: '?sube=' + OTHER, state: openingOrigin(access, BUSINESS_ID, BRANCH_ID) }, {
      ...signedIn,
      routes: {
        ...signedInRoutes(access),
        'GET /me/branches': [{ id: OTHER, name: 'Bahçe', businessId: BUSINESS_ID, businessName: business.name }],
        ['GET ' + readinessPath(OTHER)]: readiness('staff', OTHER),
      },
    });
    expect(await screen.findByRole('heading', { name: 'İşletme ve şube' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: BACK })).not.toBeInTheDocument();
  });

  it('menüyü rehberin şubesine kaydeder ve kayıttan sonra rehbere döner', async () => {
    const { api, dialog } = await guide('catalog');
    await userEvent.click(await dialog.findByRole('link', { name: 'Ürünleri elle gir' }));
    await waitFor(() => expect(place()).toHaveTextContent(POS_PATHS.catalog));
    const wizard = within(await screen.findByRole('dialog', { name: /Kurulum asistanı/ }));
    expect(wizard.getByRole('combobox', { name: 'Kurulum yapılacak şube' })).toHaveTextContent(branch.name);
    await userEvent.click(wizard.getByRole('button', { name: 'Ürünleri elle gir' }));
    // Kaydedilmemiş ürün taslağının üstünden rehbere atlanmaz.
    expect(screen.queryByRole('link', { name: BACK })).not.toBeInTheDocument();
    await userEvent.type(wizard.getByLabelText('Ürün adı'), 'Pide');
    await userEvent.type(wizard.getByLabelText('Kategori'), 'Fırın');
    await userEvent.type(wizard.getByLabelText('Fiyat (TL)'), '120');
    await userEvent.click(wizard.getByRole('combobox', { name: 'KDV' }));
    await userEvent.click(await screen.findByRole('option', { name: '%10' }));
    await userEvent.click(wizard.getByRole('checkbox'));
    await userEvent.click(wizard.getByRole('button', { name: '1 ürünü kaydet' }));
    expect(await wizard.findByRole('link', { name: BACK })).toBeInTheDocument();
    expect(api.find('POST', '/pos/onboarding/' + BRANCH_ID + '/apply')).toHaveLength(1);
    await returnToGuide();
  });

  async function photoStep() {
    const wizard = within(await screen.findByRole('dialog', { name: /Kurulum asistanı/ }));
    expect(wizard.getByRole('combobox', { name: 'Kurulum yapılacak şube' })).toHaveTextContent(branch.name);
    await userEvent.click(await wizard.findByRole('button', { name: 'Mevcut ürünlere fotoğraf ekle' }));
    await wizard.findByRole('button', { name: 'Kuruluma devam et' });
  }

  it('kasa kontrolünden açılan menüden de rehbere dönülür', async () => {
    const { dialog } = await guide('catalog', [tea]);
    await userEvent.click(await dialog.findByRole('link', { name: 'Kurulum ve test' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Menü asistanı' }));
    await photoStep();
    expect(screen.getByRole('link', { name: BACK })).toBeInTheDocument();
  });

  it('menü asistanı kapatılıp yeniden açılınca da rehbere dönülür', async () => {
    const { dialog } = await guide('catalog', [tea]);
    await userEvent.click(await dialog.findByRole('link', { name: 'Ürünleri elle gir' }));
    const wizard = within(await screen.findByRole('dialog', { name: /Kurulum asistanı/ }));
    await userEvent.click(wizard.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Kurulum asistanı' }));
    await photoStep();
    expect(screen.getByRole('link', { name: BACK })).toBeInTheDocument();
  });

  it('menü asistanında başka şube seçilirse rehbere dönüş sunmaz', async () => {
    const { dialog } = await guide('catalog', [tea]);
    await userEvent.click(await dialog.findByRole('link', { name: 'Ürünleri elle gir' }));
    const wizard = within(await screen.findByRole('dialog', { name: /Kurulum asistanı/ }));
    await userEvent.click(wizard.getByRole('combobox', { name: 'Kurulum yapılacak şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Bahçe' }));
    await userEvent.click(await wizard.findByRole('button', { name: 'Mevcut ürünlere fotoğraf ekle' }));
    expect(await wizard.findByRole('button', { name: 'Kuruluma devam et' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: BACK })).not.toBeInTheDocument();
  });

  const reports = (access: MyAccess, state: unknown) => renderApp({ pathname: '/panel/raporlar/dosyalar', state }, {
    ...signedIn,
    routes: {
      ...signedInRoutes(access),
      'GET /report-files/catalog': [],
      'GET /report-files': { items: [], counts: {}, totalBytes: 0, ttlDays: 7 },
      'GET /report-subscriptions': [],
    },
  });
  const heading = () => screen.findByRole('heading', { name: 'Rapor dosyaları ve abonelikler' });

  it('rapor sekmesi değişince dönüş yolu kaybolmaz, adres tek başına açılınca hiç görünmez', async () => {
    const access = owner();
    const { unmount } = reports(access, openingOrigin(access, BUSINESS_ID, BRANCH_ID));
    await heading();
    await userEvent.click(screen.getByRole('tab', { name: 'E-posta abonelikleri' }));
    expect(await screen.findByRole('button', { name: 'Yeni abonelik' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: BACK })).toBeInTheDocument();
    unmount();
    reports(access, undefined);
    await heading();
    expect(screen.queryByRole('link', { name: BACK })).not.toBeInTheDocument();
  });

  it.each([
    ['başka hesap', { accountId: 'baska' }, {}],
    ['başka üyelik', { membershipId: 'baska' }, {}],
    ['şubesi eksik bilgi', { branchId: undefined }, {}],
    ['işletmesi bozuk bilgi', { businessId: 7 }, {}],
    ['hesap sahibi olmayan kişi', {}, { role: { ...ownerAccess().role, isOwner: false } }],
    ['salt okunur hesap', {}, { account: { ...ownerAccess().account, status: 'READ_ONLY' as const } }],
  ])('%s için geçiş bilgisini kabul etmez', async (_, source, over) => {
    const access = { ...owner(), ...over };
    reports(access, { opening: { ...openingOrigin(access, BUSINESS_ID, BRANCH_ID)!.opening, ...source } });
    await heading();
    expect(screen.queryByRole('link', { name: BACK })).not.toBeInTheDocument();
  });

  it('salt okunur destek oturumunda geçiş bilgisini kabul etmez', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({
      token: 'view', accountId: ACCOUNT_ID, accountName: 'Örnek', sessionId: 'v', expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    try {
      const access = owner();
      reports(access, openingOrigin(access, BUSINESS_ID, BRANCH_ID));
      await heading();
      expect(screen.queryByRole('link', { name: BACK })).not.toBeInTheDocument();
    } finally {
      sessionStorage.removeItem(VIEW_KEY);
    }
  });
});
