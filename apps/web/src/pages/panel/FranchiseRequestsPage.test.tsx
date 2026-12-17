import { screen, waitFor, within } from '@testing-library/react';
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
      ['POST ' + path]: () => { sent = true; return { item }; },
    });
    await user.selectOptions(await screen.findByLabelText('Talep edilen modül'), 'POS');
    const button = screen.getByText('Merkeze gönder');
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('İhtiyaç gerekçesi'), ' Salon için kasa ');
    await user.click(button);
    await screen.findByText('Benim talebim');
    expect(api.find('GET', path).every(r => r.query.get('branchId') === BRANCH_ID)).toBe(true);
    expect(api.find('POST', path)[0].body).toEqual({ branchId: BRANCH_ID, module: 'POS', reason: item.reason });
    expect(screen.queryByText('Onayla')).toBeNull();
    expect(screen.queryByText('Reddet')).toBeNull();
    expect(screen.queryByLabelText('Talep edilen modül')).toBeNull();
    expect(screen.queryByText('Aboneliği incele')).toBeNull();
  });

  it.each(['APPROVED', 'REJECTED'])('merkez gerekçesiyle %s kararı verir, başka yazma isteği göndermez', async result => {
    const user = userEvent.setup();
    const approved = result === 'APPROVED';
    let done = false;
    const api = setup(ownerAccess(), {
      ['GET ' + path]: () => ({ items: done ? [{ ...item, status: result, decisionNote: 'Karar metni' }] : [item], modules: [] }),
      ['POST ' + decision]: () => { done = true; return { item }; },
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
