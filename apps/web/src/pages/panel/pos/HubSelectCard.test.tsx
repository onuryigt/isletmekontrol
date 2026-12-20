import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const HUB = '/pos/branches/' + BRANCH_ID + '/hub';
const T1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const T3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const view = (hub: string | null) => ({
  hub: hub ? { terminalId: hub, name: hub === T1 ? 'Bar kasası' : 'Salon kasası', epoch: 2, addresses: [], port: 47613, reportedAt: null, rotatedAt: null } : null,
  candidates: [
    { id: T1, name: 'Bar kasası', eligible: true, reason: null },
    { id: T2, name: 'Salon kasası', eligible: true, reason: null },
    { id: T3, name: 'Garson tableti', eligible: false, reason: 'Kasa uygulaması yok.' },
  ],
});

function setup(routes: Record<string, Route>) {
  const owner = ownerAccess();
  const access: MyAccess = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } };
  return renderApp('/panel/satis-ekrani/terminaller', {
    accountId: ACCOUNT_ID,
    token: 'test',
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Örnek' }],
      'GET /pos/terminals': [],
      'GET /pos/staff': [],
      ...routes,
    },
  });
}

describe('Ana kasa seçimi', () => {
  it('yalnız uygun terminaller seçilir; kuyruk doluysa açık uyarı ve bilinçli onayla değiştirir', async () => {
    const actor = userEvent.setup();
    let current: string | null = T1;
    const { api } = setup({
      ['GET ' + HUB]: () => view(current),
      ['PUT ' + HUB]: (r: { body: { terminalId: string | null; force?: boolean } }) => {
        if (!r.body.force) return reply(409, { statusCode: 409, code: 'POS_HUB_QUEUE_NOT_EMPTY', message: 'Kuyruk dolu.', pending: 4 });
        current = r.body.terminalId;
        return view(current);
      },
    });
    const card = (await screen.findByText('Ana kasa')).closest('.MuiPaper-root') as HTMLElement;
    expect((await within(card).findAllByText('Bar kasası'))[0]).toBeVisible();
    await actor.click(within(card).getByRole('combobox', { name: 'Ana kasa olacak terminal' }));
    expect(screen.getByRole('option', { name: /Garson tableti/ })).toHaveAttribute('aria-disabled', 'true');
    await actor.click(screen.getByRole('option', { name: 'Salon kasası' }));
    await actor.click(within(card).getByRole('button', { name: 'Kaydet' }));

    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/4 işlem henüz buluta ulaşmadı/)).toBeVisible();
    expect(api.find('PUT', HUB)).toHaveLength(1);
    expect(api.find('PUT', HUB)[0].body).toEqual({ terminalId: T2 });
    await actor.click(dialog.getByRole('button', { name: 'Bilerek değiştir' }));
    await waitFor(() => expect(api.find('PUT', HUB)).toHaveLength(2));
    expect(api.find('PUT', HUB)[1].body).toEqual({ terminalId: T2, force: true });
    expect(api.find('PUT', HUB)[1].headers['X-Account-Id']).toBe(ACCOUNT_ID);
    expect(await screen.findByText(/Ana kasa kaydedildi/)).toBeVisible();
  });

  it('vazgeçince değiştirmez; ana kasayı kaldırmak da seçilebilir', async () => {
    const actor = userEvent.setup();
    const { api } = setup({
      ['GET ' + HUB]: view(T1),
      ['PUT ' + HUB]: reply(409, { statusCode: 409, code: 'POS_HUB_QUEUE_NOT_EMPTY', message: 'Kuyruk dolu.' }),
    });
    const card = (await screen.findByText('Ana kasa')).closest('.MuiPaper-root') as HTMLElement;
    await actor.click(await within(card).findByRole('combobox', { name: 'Ana kasa olacak terminal' }));
    await actor.click(screen.getByRole('option', { name: 'Ana kasa yok' }));
    await actor.click(within(card).getByRole('button', { name: 'Kaydet' }));
    const dialog = within(await screen.findByRole('dialog'));
    await actor.click(dialog.getByText('Vazgeç'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.find('PUT', HUB).map((c) => c.body)).toEqual([{ terminalId: null }]);
  });

  it('eski sunucuda (uç yok) ayar görünmez', async () => {
    setup({});
    expect(await screen.findByText('Terminaller')).toBeVisible();
    await waitFor(() => expect(screen.queryByText('Ana kasa olacak terminal')).toBeNull());
  });
});
