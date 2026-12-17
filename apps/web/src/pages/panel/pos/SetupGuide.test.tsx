import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { POS_PATHS } from '../../../lib/posPanel';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const other = '66666666-6666-4666-8666-666666666666';
const guide = '/pos/onboarding/' + BRANCH_ID + '/ai/guide';

async function app(enabled: boolean, steps = ['GETIR', 'MIGROS', 'catalog']) {
  const owner = ownerAccess();
  const access: MyAccess = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } };
  const branch = { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Örnek işletme' };
  const report = {
    branchId: BRANCH_ID, businessId: BUSINESS_ID, checkedAt: '2025-05-04T12:15:24Z', readyForTrial: false, readyForLive: false,
    checks: [
      { key: 'catalog', title: 'Katalog', status: 'missing', required: true, detail: 'Ürün ekleyin.' },
      { key: 'ai', title: 'Menü asistanı', status: enabled ? 'configured' : 'optional', required: false, detail: 'Durum bilgisi' },
      { key: 'GETIR', title: 'Getir', status: 'blocked', required: false, detail: 'Köprü kurulmamış.' },
      { key: 'MIGROS', title: 'Migros Yemek', status: 'optional', required: false, detail: 'Kapalı.' },
    ],
  };
  const { api } = renderApp(POS_PATHS.setup + '?sube=' + BRANCH_ID, {
    accountId: ACCOUNT_ID, token: 'test', routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [branch, { ...branch, id: other, name: 'İkinci' }],
      ['GET /pos/onboarding/' + BRANCH_ID + '/readiness']: report,
      ['GET /pos/onboarding/' + other + '/readiness']: { ...report, branchId: other },
      ['POST ' + guide]: { guidance: 'Önce şubenin ürün kodlarını doğrulayın.', steps },
    },
  });
  const panel = within(await screen.findByRole('region', { name: 'Kurulum rehberi' }));
  return { api, panel, user: userEvent.setup() };
}

describe('Kurulum rehberi', () => {
  it('kapalıyken yerel öneriyi öncelikle zorunlu eksiğe yönlendirir', async () => {
    const { user, api, panel } = await app(false);
    expect(panel.getByRole('heading', { name: /Yerel öneri/ })).toBeVisible();
    expect(panel.queryByText('Yapay zekâya sor')).toBeNull();
    await user.click(panel.getByText('Menü ve fiyatlar adımını aç'));
    expect(await screen.findByRole('heading', { name: 'Menü ve fiyatlar' })).toBeVisible();
    expect(api.find('POST', guide)).toHaveLength(0);
  });

  it('yalnızca soruyu ve onayı gönderir, aynı konudaki adımları tek düğmede toplar', async () => {
    const { api, panel, user } = await app(true);
    await user.click(panel.getByText('Yapay zekâya sor'));
    const question = panel.getByRole('textbox');
    await user.type(question, 'Örnek hat 0555 000 00 00');
    expect(panel.getByRole('checkbox')).toBeDisabled();
    await user.clear(question);
    await user.click(panel.getByRole('checkbox'));
    await user.type(question, 'Paket servis');
    expect(panel.getByText('Öneri al')).toBeDisabled();
    expect(api.find('POST', guide)).toHaveLength(0);
    await user.click(panel.getByRole('checkbox'));
    await user.click(panel.getByText('Öneri al'));
    expect(await panel.findByText('Yapay zekâ önerisi')).toBeVisible();
    expect(api.find('POST', guide)[0].body).toEqual({ question: 'Paket servis', consent: true });
    expect(panel.getByText('Öneri al')).toBeDisabled();
    expect(panel.getAllByText(/adımına git/)).toHaveLength(2);
    await user.click(panel.getByText('1. Paket ve kurye adımına git'));
    expect(await screen.findByRole('heading', { name: 'Paket ve kurye' })).toBeVisible();
  });

  it('bilinmeyen hedefte yerel rehberle devam eder', async () => {
    const { user, api, panel } = await app(true, ['https://example.org/']);
    await user.click(panel.getByText('Yapay zekâya sor'));
    await user.click(panel.getByRole('checkbox'));
    await user.click(panel.getByText('Öneri al'));
    expect(await panel.findByRole('alert')).toHaveTextContent('Öneri alınamadı');
    expect(api.find('POST', guide)[0].body).toEqual({ consent: true });
    expect(panel.queryByRole('link')).toBeNull();
    expect(panel.getByRole('heading', { name: /Yerel öneri/ })).toBeVisible();
  });

  it('şube değişince açık soruyu ve onayı temizler', async () => {
    const { user, panel } = await app(true);
    await user.click(panel.getByText('Yapay zekâya sor'));
    await user.type(panel.getByRole('textbox'), 'GoPOS');
    await user.click(panel.getByRole('checkbox'));
    await user.click(screen.getByRole('combobox', { name: 'Şube' }));
    await user.click(screen.getByRole('option', { name: 'İkinci' }));
    await waitFor(() => expect(screen.queryByText('Asistanı kapat')).toBeNull());
    await user.click(await screen.findByText('Yapay zekâya sor'));
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });
});
