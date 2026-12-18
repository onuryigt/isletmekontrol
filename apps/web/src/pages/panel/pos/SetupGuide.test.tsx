import { wallet } from './SetupWallet.fixture';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { POS_PATHS } from '../../../lib/posPanel';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const other = '66666666-6666-4666-8666-666666666666';
const guide = '/pos/onboarding/' + BRANCH_ID + '/ai/guide';

async function app(enabled: boolean, steps = ['GETIR', 'MIGROS', 'catalog'], config = wallet, ready=false) {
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
  if (ready) {
    report.readyForTrial = true;
    report.checks = [
      ...['business','staff','terminals','payments'].map(key => ({key, title:key, status:'configured', required:true, detail:'Tamam'})),
      { key:'catalog', title:'Katalog',status:'configured',required:true,detail:'Ürünler hazır.' },
      { key:'fiscal',title:'ÖKC',status:'blocked',required:false,detail:'Mali cihaz doğrulanmadı.' },
    ];
  }
  const { api } = renderApp(POS_PATHS.setup + '?sube=' + BRANCH_ID, {
    accountId: ACCOUNT_ID, token: 'test', routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [branch, { ...branch, id: other, name: 'İkinci' }],
      ['GET /pos/onboarding/' + BRANCH_ID + '/readiness']: report,
      ['GET /pos/onboarding/' + other + '/readiness']: { ...report, branchId: other },
      ['GET /pos/onboarding/' + BRANCH_ID + '/ai']: { ...config, enabled },
      ['GET /pos/onboarding/' + other + '/ai']: { ...config, enabled },
      ['POST ' + guide]: { guidance: 'Önce şubenin ürün kodlarını doğrulayın.', steps },
    },
  });
  const panel = within(await screen.findByRole('region', { name: 'Kurulum rehberi' }));
  await panel.findByText(/bakiyesi|Ortak bakiye/);
  return { api, panel, user: userEvent.setup(), report };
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
    expect(api.find('POST', guide)[0].body).toEqual({ question: 'Paket servis', requestId: expect.any(String), model: 'gpt-4.1-mini', expectedCredits: 1, consent: true });
    await waitFor(() => expect(panel.getByText('Öneri al')).toBeDisabled());
    expect(api.find('GET', '/pos/onboarding/' + BRANCH_ID + '/ai')).toHaveLength(2);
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
    expect(api.find('POST', guide)[0].body).toEqual({ requestId: expect.any(String), model: 'gpt-4.1-mini', expectedCredits: 1, consent: true });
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

it('model ve tutar değişince yeni onay alır, kişisel limiti aşan işlemi engeller', async () => {
  const { api, panel, user } = await app(true, undefined, { ...wallet, memberRemaining: 3 });
  await user.click(panel.getByText('Yapay zekâya sor'));
  await user.click(panel.getByRole('checkbox'));
  await user.selectOptions(panel.getByRole('combobox'), 'gpt-4.1');
  expect(panel.getByText('5 kredi')).toBeVisible();
  expect(panel.getByText(/kişisel limitiniz/)).toBeVisible();
  expect(panel.getByRole('checkbox')).not.toBeChecked();
  expect(panel.getByRole('checkbox')).toBeDisabled();
  await user.selectOptions(panel.getByRole('combobox'), 'gpt-4.1-mini');
  expect(panel.getByText('Öneri al')).toBeDisabled();
  expect(api.find('POST', guide)).toHaveLength(0);
});

it('ortak kredi yokken istek göndermeden yerel adıma yönlendirir', async () => {
  const { api, panel, user } = await app(true, undefined, { ...wallet, balance: 0, low: true });
  await user.click(panel.getByText('Yapay zekâya sor'));
  expect(panel.getByText(/Kullanılabilir kredi kalmadı/)).toBeVisible();
  expect(panel.getByRole('checkbox')).toBeDisabled();
  expect(panel.getByText('Menü ve fiyatlar adımını aç')).toBeEnabled();
  expect(api.find('POST', guide)).toHaveLength(0);
});

it('yerel denemede gerçek bir soru kabul etmez', async () => {
  const { api, panel, user } = await app(true, undefined, { ...wallet, demo: true });
  await user.click(panel.getByText('Örnek öneriyi dene'));
  expect(panel.queryByRole('textbox')).toBeNull();
  expect(panel.getByText(/Dış sağlayıcıya istek gitmez/)).toBeVisible();
  await user.click(panel.getByRole('checkbox'));
  await user.click(panel.getByText('Öneri al'));
  expect(await panel.findByText('Yerel deneme önerisi')).toBeVisible();
  expect(api.find('POST', guide)[0].body.question).toBeUndefined();
});


it('yalnız mali cihaz engeli olduğunda örnek kasa provasını gösterir, canlı satış uyarısı kalır', async () => {
  const {panel,user} = await app(false, undefined, wallet, true);
  await user.click(panel.getByRole('button',{name:'Kasa provası adımını aç'}));
  expect(await screen.findByRole('heading',{name:'Kasa provası'})).toBeVisible();
  expect(screen.getByText(/Canlı satış onayı yok/)).toHaveTextContent('ÖKC');
});

it('aynı durumun ayrıntıları değiştiğinde eski asistan onayını kullanmaz', async () => {
  const {panel,user,report,api}=await app(true);
  await user.click(panel.getByText('Yapay zekâya sor'));
  await user.click(panel.getByRole('checkbox'));
  report.checks[0].detail='Ürün fiyatlarını kontrol edin.';
  await user.click(screen.getByRole('button',{name:'Yeniden kontrol et'}));
  await screen.findByText(/Öncelik · Katalog. Ürün fiyatlarını kontrol edin/);
  expect(screen.queryByText('Asistanı kapat')).toBeNull();
  await user.click(await screen.findByText('Yapay zekâya sor'));
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(api.find('POST',guide)).toHaveLength(0);
});
