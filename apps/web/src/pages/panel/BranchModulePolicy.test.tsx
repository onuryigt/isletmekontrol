import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, branch, ownerAccess, reply, signedInRoutes, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const path = '/modules/branches/' + BRANCH_ID + '/policy';
const policy = {
  branchId: BRANCH_ID, revision: 3, modules: [
    { key: 'SALES', label: 'Satış ve kasa', accountEnabled: true, enabled: true, blocked: false, requires: [] },
    { key: 'POS', label: 'Satış ekranı', accountEnabled: true, enabled: true, blocked: false, requires: ['SALES'] },
    { key: 'STOCK', label: 'Stok', accountEnabled: true, enabled: false, blocked: true, requires: [] },
    { key: 'AI', label: 'Yapay zekâ', accountEnabled: false, enabled: false, blocked: false, requires: [] },
  ],
};
const first = { ...branch, businessName: 'Karaali' };
const second = { ...first, name: 'Merkez', id: '22222222-8888-4444-8888-333333333333' };
function mount(extra: Record<string, Route> = {}) {
  return renderApp('/panel/ayarlar/moduller', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(ownerAccess()),
    'GET /modules': [{ key: 'SALES', label: 'Satış ve kasa', description: 'Ciro raporları', enabled: true }],
    'GET /me/branches': [first, second],
    ['GET ' + path]: policy,
    ...extra,
  } }).api;
}

async function selectBranch() {
  const actor = userEvent.setup();
  await actor.click(await screen.findByRole('tab', { name: 'Şube ayarları' }));
  await actor.selectOptions(await screen.findByLabelText('Modül ayarları için şube'), BRANCH_ID);
  await screen.findByLabelText('Satış ve kasa şube modülü');
  return actor;
}

describe('şubeye özel modüller', () => {
  it('hesap yönetme yetkisi yoksa şube politikası istemez', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.ACCOUNT_MANAGE;
    const api = mount(signedInRoutes(access));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/panel'));
    expect(screen.queryByRole('tab', { name: 'Şube ayarları' })).toBeNull();
    expect(api.find('GET', path)).toHaveLength(0);
  });

  it('şubeyi seçmeden ayar okumaz, kapalı hesap modülünü açamaz ve Türkçe aramayı destekler', async () => {
    const api = mount();
    const actor = userEvent.setup();
    await actor.type(await screen.findByLabelText('Modül ara'), 'ciro');
    expect(await screen.findByText('Ciro raporları')).toBeVisible();
    expect(api.find('GET', path)).toHaveLength(0);
    await selectBranch();
    expect(api.find('GET', '/me/branches').some(call => call.query.get('permission') === 'ACCOUNT_MANAGE')).toBe(true);
    expect(screen.getByLabelText('Yapay zekâ şube modülü')).toBeDisabled();
    await actor.type(screen.getByLabelText('Modül ara'), 'satis');
    expect(screen.queryByLabelText('Stok şube modülü')).toBeNull();
    expect(screen.getByLabelText('Satış ekranı şube modülü')).toBeChecked();
  });

  it('etkilenecek modülleri önizler ve yalnızca açıkça kapatılanları tek şubeye yazar', async () => {
    const api = mount({ ['PUT ' + path]: {
      ...policy, revision: 4, modules: policy.modules.map(m => ({ ...m, enabled: false, blocked: m.blocked || m.key === 'SALES' })),
    } });
    const actor = await selectBranch();
    await actor.click(screen.getByLabelText('Satış ve kasa şube modülü'));
    expect(screen.getByLabelText('Satış ekranı şube modülü')).toBeDisabled();
    expect(screen.getByLabelText('Satış ekranı şube modülü')).not.toBeChecked();
    expect(screen.getByLabelText('Modül ayarları için şube')).toBeDisabled();
    await actor.click(screen.getByText('Şube ayarlarını kaydet'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Satış ve kasa, Satış ekranı/)).toBeVisible();
    expect(api.find('PUT', path)).toHaveLength(0);
    await actor.click(dialog.getByText('Değişiklikleri uygula'));
    await screen.findByText(/modül ayarları kaydedildi/);
    expect(api.find('PUT', path)[0].body).toEqual({ revision: 3, blocked: ['STOCK', 'SALES'] });
    expect(api.find('PUT', '/modules/SALES')).toHaveLength(0);
    await waitFor(() => expect(screen.getByLabelText('Modül ayarları için şube')).toBeEnabled());
  });

  it('hesap ayarlarına dönüşü onaylatır ve çakışma nedenini gösterir', async () => {
    const api = mount({ ['PUT ' + path]: reply(409, { message: 'Açık adisyonlar var.' }) });
    const actor = await selectBranch();
    await actor.click(screen.getByText('Hesap ayarlarına dön'));
    expect(screen.getByLabelText('Stok şube modülü')).toBeChecked();
    expect(screen.getByLabelText('Yapay zekâ şube modülü')).not.toBeChecked();
    await actor.click(screen.getByText('Şube ayarlarını kaydet'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Değişiklikleri uygula'));
    expect(await screen.findByText('Açık adisyonlar var.')).toBeVisible();
    expect(api.find('PUT', path)[0].body).toEqual({ revision: 3, blocked: [] });
    expect(screen.getByText('Şube ayarlarını kaydet')).toBeDisabled();
    await actor.click(screen.getByText('Güncel ayarları getir'));
    await waitFor(() => expect(api.find('GET', path)).toHaveLength(2));
    expect(screen.getByLabelText('Stok şube modülü')).not.toBeChecked();
  });
});

describe('toplu şube ayarları', () => {
  const preview = '/modules/branch-batches/preview';
  const apply = '/modules/branch-batches/apply';
  const third = { ...first, name: 'İskele', id: '33333333-8888-4444-8888-333333333333' };
  const item = {
    branchId: first.id, name: first.name, businessName: first.businessName, revision: 3, blocked: false,
    enabled: true, nextEnabled: false, affected: ['SALES', 'POS'], issue: null,
  };
  const skipped = { ...item, branchId: second.id, name: second.name, blocked: true, enabled: false, affected: [] };
  const denied = { ...item, branchId: third.id, name: third.name, issue: 'Kasa oturumu açık.' };
  async function start(extra: Record<string, Route> = {}) {
    const api = mount({
      'GET /me/branches': [first, second, third],
      ['POST ' + preview]: { items: [item, skipped, denied] },
      ...extra,
    });
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('tab', { name: 'Şube ayarları' }));
    await actor.click(await screen.findByText('Toplu değişiklik'));
    await actor.selectOptions(await screen.findByLabelText('Değiştirilecek modül'), 'SALES');
    return { api, actor };
  }

  it('önizleme dışında kalan şubeleri atlar ve yalnız son sürümle geri alır', async () => {
    let writes = 0;
    const { api, actor } = await start({
      ['POST ' + apply]: () => ({ items: [++writes === 1
        ? { ...item, revision: 4, blocked: true, enabled: false }
        : { ...item, revision: 5, blocked: false, enabled: true }] }),
    });
    await actor.click(screen.getByText('Bu sayfadan en fazla 25 seç'));
    await actor.click(screen.getByText('Değişikliği önizle'));
    expect(await screen.findByText('1 şube değişecek · 2 şube atlanacak')).toBeVisible();
    expect(screen.getByText('Kasa oturumu açık.')).toBeVisible();
    expect(screen.getByText(/Etkilenen modüller · Satış ve kasa, Satış ekranı/)).toBeVisible();
    expect(api.find('POST', preview)[0].body).toEqual({ branchIds: [first.id, second.id, third.id], key: 'SALES', blocked: true });
    await actor.click(screen.getByText('Uygun şubeleri değiştir'));
    expect(api.find('POST', apply)).toHaveLength(0);
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByText(/Merkez|İskele/)).toBeNull();
    await actor.click(dialog.getByText('Onayla ve uygula'));
    await actor.click(await screen.findByText('Toplu değişikliği geri al'));
    expect(api.find('POST', apply)).toHaveLength(1);
    await actor.click(within(await screen.findByRole('dialog')).getByText('Onayla ve geri al'));
    await screen.findByText(/1 şubede değişiklik geri alındı/);
    expect(api.find('POST', apply).map(call => call.body)).toEqual([
      { targets: [{ branchId: first.id, revision: 3 }], key: 'SALES', blocked: true },
      { targets: [{ branchId: first.id, revision: 4 }], key: 'SALES', blocked: false },
    ]);
    expect(api.find('PUT', path)).toHaveLength(0);
  });

  it('seçim değiştiğinde önizlemeyi temizler ve çakışmada otomatik tekrar denemez', async () => {
    const { api, actor } = await start({ ['POST ' + apply]: reply(409, { message: 'Merkez ayarı değişti.' }) });
    await actor.click(screen.getByText('Bu sayfadan en fazla 25 seç'));
    await actor.click(screen.getByText('Değişikliği önizle'));
    await screen.findByText('Uygun şubeleri değiştir');
    await actor.selectOptions(screen.getByLabelText('Toplu işlem'), 'inherit');
    expect(screen.queryByText('Uygun şubeleri değiştir')).toBeNull();
    await actor.click(screen.getByText('Değişikliği önizle'));
    await actor.click(await screen.findByText('Uygun şubeleri değiştir'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Onayla ve uygula'));
    expect(await screen.findByText(/Merkez ayarı değişti/)).toBeVisible();
    expect(api.find('POST', apply)[0].body).toEqual({ targets: [{ branchId: second.id, revision: 3 }], key: 'SALES', blocked: false });
    expect(api.find('POST', apply)).toHaveLength(1);
    expect(screen.queryByText('Uygun şubeleri değiştir')).toBeNull();
    expect(screen.queryByText('Toplu değişikliği geri al')).toBeNull();
  });

  it('geri almada çakışma varsa yeniden yazmaz ve önce atlanan şubeleri seçmez', async () => {
    let writes = 0;
    const { api, actor } = await start({
      ['POST ' + apply]: () => ++writes === 1
        ? { items: [{ ...item, revision: 4, blocked: true, enabled: false }] }
        : reply(409, { message: 'Şube ayarı değişti.' }),
    });
    await actor.click(screen.getByText('Bu sayfadan en fazla 25 seç'));
    await actor.click(screen.getByText('Değişikliği önizle'));
    await actor.click(await screen.findByText('Uygun şubeleri değiştir'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Onayla ve uygula'));
    await actor.click(await screen.findByText('Toplu değişikliği geri al'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Onayla ve geri al'));
    expect(await screen.findByText(/Geri alma uygulanmadı/)).toBeVisible();
    expect(screen.getByLabelText('Toplu işlem')).toHaveValue('inherit');
    expect(screen.getByLabelText('Karaali · Kadıköy')).toBeChecked();
    expect(screen.getByLabelText('Karaali · Merkez')).not.toBeChecked();
    expect(screen.getByLabelText('Karaali · İskele')).not.toBeChecked();
    expect(api.find('POST', apply)).toHaveLength(2);
  });

  it('aramada seçimleri korur ve 25 şubeyi aşmaz', async () => {
    const branches = Array.from({ length: 25 }, (_, i) => ({ ...first, id: 'br-' + i, name: 'Şube ' + i }));
    const { api, actor } = await start({ 'GET /me/branches': [...branches, third] });
    await actor.click(screen.getByText('Bu sayfadan en fazla 25 seç'));
    await actor.type(screen.getByLabelText('İşletme veya şube ara'), 'iskele');
    expect(screen.getByLabelText('Karaali · İskele')).toBeDisabled();
    await actor.click(screen.getByText('Değişikliği önizle'));
    expect(api.find('POST', preview)[0].body.branchIds).toHaveLength(25);
    expect(await screen.findByText(/Önizleme alınamadı/)).toBeVisible();
    expect(api.find('POST', apply)).toHaveLength(0);
  });
});
