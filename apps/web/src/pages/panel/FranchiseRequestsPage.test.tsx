import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, branch, ownerAccess, reply, signedInRoutes, staffAccess, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const path = '/modules/franchise-requests';
const decision = path + '/a1/decision';
const item = {
  id: 'a1', branchId: BRANCH_ID, businessName: 'Karaali', branchName: 'Merkez',
  module: 'POS', moduleLabel: 'Kasa', payer: 'MASTER', reason: 'Salon için kasa', status: 'PENDING',
  mine: false, canDecide: true, canApprove: true, createdAt: '2026-04-01T08:00:00Z',
};
const modules = [{ key: 'POS', label: 'Kasa', payer: 'MASTER' }];
function setup(access = ownerAccess(), extra: Record<string, Route> = {}) {
  return renderApp('/panel/market/talepler', {
    token: 'tok', accountId: ACCOUNT_ID, routes: {
      ...signedInRoutes(access), 'GET /me/branches': [{ ...branch, businessName: 'Karaali' }],
      ['GET ' + path]: { items: [item], modules }, ...extra,
    },
  }).api;
}
describe('Franchise talepleri', () => {
  it('yetkisiz kullanıcı talep listesine erişemez', async () => {
    const api = setup(staffAccess());
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/m'));
    expect(api.find('GET', path)).toHaveLength(0);
  });

  it('şube yöneticisi yalnızca kendi şubesine gerekçeli talep açar, karar veremez', async () => {
    const access = staffAccess();
    access.permissions.POS_MANAGE = 'BRANCH';
    const user = userEvent.setup();
    let sent = false;
    const api = setup(access, {
      ['GET ' + path]: () => ({ items: sent ? [{ ...item, mine: true }] : [], modules }),
      ['POST ' + path]: () => { sent = true; return { item: { ...item, mine: true } }; },
    });
    await user.selectOptions(await screen.findByLabelText('Talep edilen modül'), 'POS');
    const button = screen.getByText('Merkeze gönder');
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('İhtiyaç gerekçesi'), ' Salon için kasa ');
    await user.click(button);
    await screen.findByText('Benim talebim');
    expect(api.find('GET', path).every(r => r.query.get('branchId') === BRANCH_ID)).toBe(true);
    expect(api.find('POST', path)[0].body).toEqual({ branchId: BRANCH_ID, module: 'POS', expectedPayer: 'MASTER', reason: item.reason });
    expect(screen.queryByText('Onayla')).toBeNull();
    expect(screen.queryByText('Reddet')).toBeNull();
    expect(screen.queryByLabelText('Talep edilen modül')).toBeNull();
    expect(screen.queryByText('Aboneliği incele')).toBeNull();
  });

  it('ödeyen taraf yenilemede değişince gerekçeyi korur ve modülün yeniden seçilmesini ister', async () => {
    const access = staffAccess();
    access.permissions.POS_MANAGE = 'BRANCH';
    const user = userEvent.setup();
    let payer = 'MASTER';
    const api = setup(access, {
      ['GET ' + path]: () => ({ items: [], modules: [{ ...modules[0], payer }] }),
    });
    const select = await screen.findByLabelText('Talep edilen modül');
    await user.selectOptions(select, 'POS');
    await user.type(screen.getByLabelText('İhtiyaç gerekçesi'), item.reason);
    const send = screen.getByText('Merkeze gönder');
    expect(send).toBeEnabled();
    payer = 'BRANCH';
    await user.click(screen.getByText('Yenile'));
    await screen.findByText(/Ödemeyi üstlenen taraf değişti/);
    expect(send).toBeDisabled();
    expect(select).toHaveValue('');
    expect(screen.getByLabelText('İhtiyaç gerekçesi')).toHaveValue(item.reason);
    await user.selectOptions(select, 'POS');
    expect(screen.getByText('Ödemeyi üstlenen taraf · Şube')).toBeVisible();
    expect(send).toBeEnabled();
    expect(api.find('POST', path)).toHaveLength(0);
  });

  it('şubeye ait olmayan talepleri göstermez ve karar vermez', async () => {
    const user = userEvent.setup();
    const api = setup(ownerAccess(), {
      ['GET ' + path]: { items: [{ ...item, branchId: 'other' }], modules: [] },
    });
    await user.selectOptions(await screen.findByLabelText('Talep şubesi'), BRANCH_ID);
    await screen.findByText(/Talepler seçili şubeyle eşleşmiyor/);
    expect(screen.queryByText(item.reason)).toBeNull();
    expect(screen.queryByText('Onayla')).toBeNull();
    expect(api.find('POST', decision)).toHaveLength(0);
  });

  it.each([true, false])('seçili şube kaybolursa kalan şubeyi kendiliğinden açmaz, ilk seçim otomatik %s', async auto => {
    const access = staffAccess();
    access.permissions.POS_MANAGE = 'BRANCH';
    const user = userEvent.setup();
    const first = { ...branch, businessName: 'Karaali' };
    const other = { ...first, id: 'other', name: 'Sahil' };
    let branches = auto ? [first] : [first, other];
    const api = setup(access, {
      'GET /me/branches': () => branches,
      ['GET ' + path]: { items: [], modules },
    });
    const select = await screen.findByLabelText('Talep şubesi');
    if (!auto) await user.selectOptions(select, BRANCH_ID);
    await user.type(await screen.findByLabelText('İhtiyaç gerekçesi'), 'Eski şube');
    branches = [other];
    await act(async () => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    expect(await screen.findByText(/Seçili şube artık listede yok/)).toBeVisible();
    expect(screen.queryByLabelText('İhtiyaç gerekçesi')).toBeNull();
    expect(api.find('GET', path).every(r => r.query.get('branchId') === BRANCH_ID)).toBe(true);
    await user.selectOptions(screen.getByLabelText('Talep şubesi'), 'other');
    expect(await screen.findByLabelText('İhtiyaç gerekçesi')).toHaveValue('');
    expect(api.find('GET', path).at(-1)?.query.get('branchId')).toBe('other');
  });

  it('başka şubenin kaydı dönerse başarı göstermez ve listeyi yeniler', async () => {
    const user = userEvent.setup();
    const api = setup(ownerAccess(), {
      ['POST ' + decision]: { item: { ...item, status: 'APPROVED', branchId: 'other', decisionNote: 'Talep uygun' } },
    });
    await user.click(await screen.findByText('Onayla'));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Şubeye yanıt'), 'Talep uygun');
    await user.click(dialog.getByText('Onayı kaydet'));
    expect(await dialog.findByText(/Karar doğrulanamadı/)).toBeVisible();
    expect(screen.queryByText(/Talep onaylandı/)).toBeNull();
    await waitFor(() => expect(api.find('GET', path).length).toBeGreaterThan(1));
    expect(api.find('POST', decision)).toHaveLength(1);
  });

  it.each(['APPROVED', 'REJECTED'])('merkez gerekçesiyle %s kararı verir, başka yazma isteği göndermez', async result => {
    const user = userEvent.setup();
    const approved = result === 'APPROVED';
    let done = false;
    const api = setup(ownerAccess(), {
      ['GET ' + path]: () => ({ items: done ? [{ ...item, status: result, decisionNote: 'Karar metni' }] : [item], modules: [] }),
      ['POST ' + decision]: () => { done = true; return { item: { ...item, status: result, decisionNote: 'Karar metni' } }; },
    });
    await user.click(await screen.findByText(approved ? 'Onayla' : 'Reddet'));
    const dialog = within(await screen.findByRole('dialog'));
    const save = dialog.getByText(approved ? 'Onayı kaydet' : 'Reddi kaydet');
    expect(save).toBeDisabled();
    await user.type(dialog.getByLabelText('Şubeye yanıt'), ' Karar metni ');
    await user.click(save);
    await screen.findByText('Karar metni');
    expect(api.find('GET', path)[0].query.has('branchId')).toBe(false);
    expect(api.calls.filter(c => c.method !== 'GET')).toHaveLength(1);
    expect(api.find('POST', decision)[0].body).toEqual({ decision: result, note: 'Karar metni' });
    expect(!!screen.queryByText('Aboneliği incele')).toBe(approved);
  });

  it('merkez kendi talebine karar veremez ve koşulları değişen talebi onaylayamaz', async () => {
    setup(ownerAccess(), { ['GET ' + path]: { items: [{ ...item, mine: true }, { ...item, id: 'a2', canApprove: false }], modules: [] } });
    await screen.findByText('Benim talebim');
    expect(screen.getByText('Onayla')).toBeDisabled();
    expect(screen.getByText('Reddet')).toBeEnabled();
  });
});

it('şube kuralı değiştiğinde çatışmayı gösterir ve ikinci onayı önler', async () => {
  let stale = false;
  const u = userEvent.setup();
  const api = setup(ownerAccess(), {
    ['GET ' + path]: () => ({ items: [{ ...item, canApprove: !stale }], modules: [] }),
    ['POST ' + decision]: () => {
      stale = true;
      return reply(409, { message: 'Şube kuralı değişti.' });
    },
  });
  await u.click(await screen.findByText('Onayla'));
  const dialog = within(await screen.findByRole('dialog'));
  await u.type(dialog.getByLabelText('Şubeye yanıt'), 'Talep uygun');
  await u.click(dialog.getByText('Onayı kaydet'));
  await dialog.findByText('Şube kuralı değişti.');
  await waitFor(() => expect(dialog.getByText('Onayı kaydet')).toBeDisabled());
  expect(api.find('POST', decision)).toHaveLength(1);
  expect(screen.queryByText('Aboneliği incele')).toBeNull();
});
