import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, branch, ownerAccess, reply, signedInRoutes, type FakeRequest, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { NAV } from '../PanelLayout';
import { installPath } from './catalog';

const path = installPath(BRANCH_ID);
const endpoint = path + '/ANDROID_CALLER_ID';
const policy = '/modules/branches/' + BRANCH_ID + '/policy';
const sales = {
  key: 'SALES', label: 'Satış ve kasa', description: 'Satış raporları', category: 'Satış',
  entitled: true, enabled: true, status: 'available', version: '1.0.0', monthlyKurus: 19900,
  requires: [], prerequisites: [], actionPath: '/panel/satislar', actionPermission: 'SALES_VIEW',
};
const caller = {
  ...sales, key: 'ANDROID_CALLER_ID', label: 'Android Caller ID', description: 'Arayan müşteriyi bulun.',
  version: '2.0.0', status: 'pilot', monthlyKurus: null, requires: ['SALES'], category: 'Paket servis',
  actionPath: '/panel/satis-ekrani/paket/ayarlar', actionPermission: 'POS_MANAGE', prerequisites: ['Telefon eşlemesi'],
};
const catalog = {
  version: '2.0.0', purchasePath: '/panel/abonelik', canPurchase: true, vatPercent: 20,
  modules: [sales, { ...sales, key: 'BONUS', label: 'Prim ve hedef', category: 'Personel', entitled: false, enabled: false }],
  integrations: [caller, { ...caller, key: 'GETIR', label: 'Getir Yemek', status: 'unverified' }],
};
const install = { key: caller.key, version: '1.0.0', previousVersion: null, enabled: true, revision: 3, updatedAt: '2026-01-01T10:00:00Z' };
const record = (data: object) => ({ branchId: BRANCH_ID, items: [{ ...install, ...data }] });
const first = { ...branch, businessName: 'Karaali' };

function mount(extra: Record<string, Route> = {}) {
  const access = ownerAccess();
  access.permissions.POS_MANAGE = 'ACCOUNT';
  return renderApp('/panel/market', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /modules/market': catalog,
      'GET /me/branches': [first],
      ['GET ' + path]: { branchId: BRANCH_ID, items: [] },
      ['GET ' + policy]: { branchId: BRANCH_ID, modules: [sales] },
      ...extra,
    },
  }).api;
}
beforeEach(() => localStorage.clear());

describe('Market', () => {
  it('hesap yöneticisi olmayan kullanıcıya katalog isteği göndermez', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.ACCOUNT_MANAGE;
    const api = mount(signedInRoutes(access));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/panel'));
    expect(NAV.find(n => n.to === '/panel/market')?.permission).toBe('ACCOUNT_MANAGE');
    expect(api.find('GET', '/modules/market')).toHaveLength(0);
  });

  it('Türkçe arar ve seçilen modülü ücret almadan abonelik sayfasına taşır', async () => {
    const actor = userEvent.setup();
    const api = mount();
    await actor.type(await screen.findByLabelText('Markette ara'), 'prim');
    expect(screen.queryByText('Android Caller ID')).toBeNull();
    await actor.click(screen.getByText('Prim ve hedef'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('link', { name: 'Aboneliğe ekle' })).toHaveAttribute('href', '/panel/abonelik?modul=BONUS');
    expect(api.calls.filter(c => c.method === 'POST' || c.method === 'PUT')).toHaveLength(0);
  });

  it('doğrulanmamış platformu kurmaz ve şubeye kapalı modülde kurulum düğmesini etkinleştirmez', async () => {
    const actor = userEvent.setup();
    mount({ ['GET ' + policy]: { branchId: BRANCH_ID, modules: [{ ...sales, enabled: false }] } });
    await actor.click(await screen.findByText('Getir Yemek'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Market kurulumu kapalı/)).toBeVisible();
    expect(dialog.queryByText('Şubeye kur')).toBeNull();
    await actor.click(dialog.getByText('Kapat'));
    await actor.click(await screen.findByText('Android Caller ID'));
    const next = within(await screen.findByRole('dialog'));
    expect(next.getByText('Şubeye kur')).toBeDisabled();
    expect(next.getByText('Şube kısıtlamalarını incele')).toHaveAttribute('href', '/panel/ayarlar/moduller?sube=' + BRANCH_ID);
  });

  it('şube seçilene kadar kurulum okumaz, onay sonrası yalnız seçili şubeye kurar', async () => {
    const actor = userEvent.setup();
    const api = mount({
      'GET /me/branches': [first, { ...first, id: 'other', name: 'Moda' }],
      ['PUT ' + endpoint]: record({ version: '2.0.0', revision: 1 }),
    });
    const select = await screen.findByLabelText('Market şubesi');
    expect(api.find('GET', path)).toHaveLength(0);
    await actor.selectOptions(select, BRANCH_ID);
    await actor.click(await screen.findByText('Android Caller ID'));
    expect(await screen.findByText('Bağlantı ayarlarına git')).toHaveAttribute('href', '/panel/satis-ekrani/paket/ayarlar?sube=' + BRANCH_ID);
    await actor.click(screen.getByText('Şubeye kur'));
    expect(api.find('PUT', endpoint)).toHaveLength(0);
    await actor.click(await screen.findByText('İşlemi onayla'));
    expect(await screen.findByText('Şube kurulum kaydı güncellendi.')).toBeVisible();
    expect(api.find('PUT', endpoint)[0].body).toEqual({ action: 'install', revision: 0, version: '2.0.0' });
  });

  it('sürüm yükseltme, duraklatma, geri alma ve devam için son kaydı kullanır', async () => {
    const actor = userEvent.setup();
    const api = mount({
      ['GET ' + path]: record({}),
      ['PUT ' + endpoint]: ({ body }: FakeRequest) => record({
        version: body.revision < 5 ? '2.0.0' : '1.0.0', revision: body.revision + 1,
        previousVersion: body.revision < 5 ? '1.0.0' : null, enabled: ['resume', 'upgrade'].includes(body.action),
      }),
    });
    await actor.click(await screen.findByRole('tab', { name: 'Güncellemeler' }));
    await actor.click(await screen.findByText('Android Caller ID'));
    for (const label of ['Sürümü güncelle', 'Duraklat', 'Önceki sürüme dön', 'Devam ettir']) {
      await actor.click(await screen.findByText(label));
      if (label === 'Duraklat') expect(await screen.findByText(/Android Caller ID .*Android cihazdan gelen çağrı bildirimlerinin alınması durur/)).toBeVisible();
      await actor.click(await screen.findByText('İşlemi onayla'));
      await screen.findByText('Şube kurulum kaydı güncellendi.');
    }
    expect(api.find('PUT', endpoint).map(call => call.body)).toEqual([
      { action: 'upgrade', revision: 3, version: '2.0.0' }, { action: 'pause', revision: 4 },
      { action: 'rollback', revision: 5 }, { action: 'resume', revision: 6 },
    ]);
  });

  it('GoPOS duraklatma etkisini müşteri dosyası önizlemesi ve aktarımı için açıklar', async () => {
    const actor = userEvent.setup();
    const customer = { ...caller, key: 'GOPOS_CUSTOMERS', label: 'GoPOS müşteri aktarımı' };
    mount({
      'GET /modules/market': { ...catalog, integrations: [customer] },
      ['GET ' + path]: record({ key: customer.key }),
    });
    await actor.click(await screen.findByText(customer.label));
    await actor.click(await screen.findByText('Duraklat'));
    expect(await screen.findByText(/GoPOS müşteri aktarımı .*önizlemesi ve aktarımı durur. Mevcut müşteri kayıtları korunur/)).toBeVisible();
  });

  it('çakışmada otomatik tekrar yapmaz, öncesinde yeni sürümü getirir', async () => {
    const actor = userEvent.setup();
    const api = mount({ ['PUT ' + endpoint]: reply(409, { message: 'Eski kayıt' }) });
    await actor.click(await screen.findByText('Android Caller ID'));
    await actor.click(await screen.findByText('Şubeye kur'));
    await actor.click(await screen.findByText('İşlemi onayla'));
    await screen.findByText(/Kurulum veya katalog sürümü değişti/);
    expect(screen.getByText('Şubeye kur')).toBeDisabled();
    await actor.click(screen.getByText('Yenile'));
    await waitFor(() => expect(api.find('GET', path).length).toBeGreaterThan(1));
    expect(api.find('PUT', endpoint)).toHaveLength(1);
  });
});

it('yeni kuruluma kapalı entegrasyonu gösterir ama kurma işlemi sunmaz', async () => {
  const api = mount({ 'GET /modules/market': { ...catalog, integrations: [{ ...caller, open: false }] } });
  await userEvent.click(await screen.findByText('Android Caller ID'));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('Yeni kurulumlara kapalı.')).toBeVisible();
  expect(dialog.queryByText('Şubeye kur')).toBeNull();
  expect(api.find('PUT', endpoint)).toHaveLength(0);
});

describe('Şubeye dağıtılan açıklamalar', () => {
  const custom = { key: caller.key, revision: 7, description: 'Teslimat masası için telefon eşleştirin.' };
  const active = { ...record({}), descriptions: [custom, { key: sales.key, revision: 0, description: 'Şube cirosu ve raporları' }] };

  it('hesap kataloğunu değiştirmeden şubede arama, kart ve ayrıntıda onaylı sürümü gösterir', async () => {
    const actor = userEvent.setup();
    mount({
      'GET /me/branches': [first, { ...first, id: 'other', name: 'Moda' }],
      ['GET ' + path]: active,
      ['GET ' + installPath('other')]: { branchId: 'other', items: [] },
      'GET /modules/branches/other/policy': { branchId: 'other', modules: [sales] },
    });
    const select = await screen.findByLabelText('Market şubesi');
    expect(screen.queryByText(custom.description)).toBeNull();
    await actor.selectOptions(select, BRANCH_ID);
    expect(await screen.findByText(custom.description)).toBeVisible();
    expect(screen.getByText('Şube açıklaması · Sürüm 0')).toBeVisible();
    const search = screen.getByLabelText('Markette ara');
    await actor.type(search, 'teslimat');
    expect(screen.queryByText(sales.label)).toBeNull();
    await actor.click(screen.getByText(caller.label));
    const detail = within(await screen.findByRole('dialog'));
    expect(detail.getByText(custom.description)).toBeVisible();
    expect(detail.getByText(/Açıklama sürümü 7/)).toBeVisible();
    expect(detail.getByText(/Katalog sürümü 2.0.0/)).toBeVisible();
    expect(detail.getByText(/Kurulu · 1.0.0/)).toBeVisible();
    await actor.click(detail.getByText('Kapat'));
    await actor.clear(search);
    await actor.selectOptions(select, 'other');
    expect(screen.queryByText(custom.description)).toBeNull();
    expect(screen.getByRole('button', { name: caller.label + ' ayrıntıları' })).toHaveTextContent(caller.description);
  });

  it('dağıtım geri çekildiğinde market yenilemesiyle varsayılana döner', async () => {
    let published = true;
    mount({ ['GET ' + path]: () => published ? active : record({}) });
    await screen.findByText(custom.description);
    published = false;
    await userEvent.click(screen.getByRole('button', { name: 'Marketi yenile' }));
    await waitFor(() => expect(screen.queryByText(custom.description)).toBeNull());
    expect(screen.getByRole('button', { name: caller.label + ' ayrıntıları' })).toHaveTextContent(caller.description);
  });

  it.each(['wrong-branch','restricted','unverified'])('geçersiz açıklamayı göstermez (%s)', async mode => {
    mount({
      ['GET ' + path]: { ...record({}), branchId: mode === 'wrong-branch' ? 'other' : BRANCH_ID,
        descriptions: [{ ...custom, key: mode === 'unverified' ? 'GETIR' : caller.key }] },
      ['GET ' + policy]: { branchId: BRANCH_ID, modules: [{ ...sales, enabled: mode !== 'restricted' }] },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Marketi yenile' })).toBeEnabled());
    expect(screen.queryByText(custom.description)).toBeNull();
    expect(screen.getByRole('button', { name: caller.label + ' ayrıntıları' })).toHaveTextContent(caller.description);
  });
});

it.each([true, false])('gerekli modül satışa kapalıyken mevcut kurulumu korur ve yeni kurulumu engeller (kurulu %s)', async installed => {
  const api = mount({
    'GET /modules/market': { ...catalog, modules: [{ ...sales, open: false }] },
    ['GET ' + path]: installed ? record({}) : { branchId: BRANCH_ID, items: [] },
  });
  await userEvent.click(await screen.findByText(caller.label));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByText('Şubeye kur')).toBeNull();
  if (installed) {
    expect(await dialog.findByText('Duraklat')).toBeEnabled();
    expect(dialog.getByText('Sürümü güncelle')).toBeEnabled();
  } else expect(dialog.getByText('Yeni kurulumlara kapalı.')).toBeVisible();
  expect(api.find('PUT', endpoint)).toHaveLength(0);
});

describe('Market kategori çipleri', () => {
  it('her çipte sayı var, "Tümü" seçili başlar; çip klavyeyle seçilir ve aramayla sayılar güncellenir', async () => {
    const actor = userEvent.setup();
    mount();
    const group = await screen.findByRole('group', { name: 'Kategoriler' });
    expect(within(group).getByRole('button', { name: 'Tümü, 4 ürün' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Paket servis, 2 ürün' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Personel, 1 ürün' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Satış, 1 ürün' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Kategori' })).toBeNull();

    within(group).getByRole('button', { name: 'Personel, 1 ürün' }).focus();
    await actor.keyboard('{Enter}');
    expect(within(group).getByRole('button', { name: 'Personel, 1 ürün' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Prim ve hedef')).toBeInTheDocument();
    expect(screen.queryByText('Android Caller ID')).toBeNull();

    await actor.click(within(group).getByRole('button', { name: 'Tümü, 4 ürün' }));
    await actor.type(screen.getByLabelText('Markette ara'), 'getir');
    expect(within(group).getByRole('button', { name: 'Tümü, 1 ürün' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Personel, 0 ürün' })).toBeInTheDocument();
  });
});

describe('Market önerisi ve açtığı sayfalar', () => {
  it('kullanıma göre önerilen paketi gerekçesiyle gösterir, incele ayrıntıyı açar', async () => {
    const actor = userEvent.setup();
    mount({
      'GET /modules/market/recommendations': {
        windowDays: 30,
        items: [{ key: 'BONUS', label: 'Prim ve hedef', reason: 'Hesapta 6 kişi çalışıyor; hedef ve prim takibi elle zorlaşır.', score: 1.2 }],
      },
    });
    const box = within(await screen.findByRole('region', { name: 'Kullanımınıza göre önerilen' }));
    expect(box.getByText(/6 kişi çalışıyor/)).toBeInTheDocument();
    expect(box.getByText(/Son 30 günün kayıtlarından/)).toBeInTheDocument();
    await actor.click(box.getByRole('button', { name: 'Prim ve hedef ayrıntılarını aç' }));
    expect(within(await screen.findByRole('dialog')).getByRole('heading', { name: 'Prim ve hedef' })).toBeInTheDocument();
  });

  it('öneri yoksa kutu çıkmaz; modül kartı ve ayrıntısı açtığı sayfaları listeler', async () => {
    const actor = userEvent.setup();
    mount({ 'GET /modules/market/recommendations': { windowDays: 30, items: [] } });
    await screen.findByText('Satış ve kasa');
    expect(screen.queryByRole('region', { name: 'Kullanımınıza göre önerilen' })).toBeNull();
    const card = within(screen.getByRole('button', { name: 'Satış ve kasa ayrıntıları' }));
    expect(card.getByText(/^Açtığı sayfalar: /)).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Satış ve kasa ayrıntıları' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Bu işletmede açtığı sayfalar')).toBeInTheDocument();
    expect(dialog.getAllByRole('listitem').some(li => /Satışlar/.test(li.textContent ?? ''))).toBe(true);
  });
});
