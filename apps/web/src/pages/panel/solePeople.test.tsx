import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { SoleJob } from '../../lib/solePeople';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';

const job = (over: Partial<SoleJob> = {}): SoleJob => ({ kind: 'OPEN', station: null, person: { membershipId: 'm1', name: 'Ali Bir' }, days: 20, personDays: 18, leave: null, backup: { membershipId: 'm2', name: 'Veli İki', days: 2 }, ...over });
const open = (items: SoleJob[]) => renderApp('/panel/vardiya', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /shifts': [], [`GET /branches/${BRANCH_ID}/staff`]: [], 'GET /shifts/sole-people': { items } } });
const bar = job({ kind: 'STATION', station: { id: 's1', name: 'Bar' }, backup: null, personDays: 20 });

describe('yedeği olmayan işler', () => {
  it('yaklaşan izin varsa açık gelir, ötekiler istenince görünür', async () => {
    const { api } = open([job({ leave: { from: '2027-02-10', to: '2027-02-12', pending: true } }), bar]);
    const list = await screen.findByRole('list', { name: 'Yedeği olmayan işler' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(list).toHaveTextContent(/Şubeyi açma · Ali Bir.*arası için izin istedi\. Son sekiz haftada bakılan 20 günün 18 gününde bu işteydi\. Bu işi yapmış öteki kişi: Veli İki \(2 gün\)\./);
    await userEvent.click(screen.getByRole('button', { name: 'Ayrıntıyı göster' }));
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent('Bar istasyonu · Ali BirSon sekiz haftada bakılan 20 günün 20 gününde bu işteydi. Bu işi başka yapan olmadı.');
    expect(api.find('GET', '/shifts/sole-people')[0].query.get('branchId')).toBe(BRANCH_ID);
  });
  it('izin günlerine başka biri yazılmışsa yeniden sorulmaz', async () => {
    open([job({ leave: { from: '2027-02-10', to: '2027-02-12', pending: false, covered: true } }), bar]);
    await userEvent.click(await screen.findByRole('button', { name: 'Ayrıntıyı göster' }));
    expect(screen.queryByText(/Yerine kim bakacak/)).toBeNull();
    expect(screen.getByRole('list', { name: 'Yedeği olmayan işler' })).toHaveTextContent('arasında izinli. O günlere başka biri yazılmış.');
  });
  it('izin yoksa tek satırdır', async () => {
    open([job(), bar]);
    expect(await screen.findByText('Hep aynı kişinin yaptığı işler var: Şubeyi açma, Bar istasyonu.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Yedeği olmayan işler' })).not.toBeInTheDocument();
  });
});
