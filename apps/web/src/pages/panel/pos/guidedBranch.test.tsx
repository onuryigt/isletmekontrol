import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { POS_PATHS } from '../../../lib/posPanel';
import { writeSharedBranch } from '../../../lib/sharedBranch';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const SECOND = '66666666-6666-4666-8666-666666666666';
const SECOND_BUSINESS = '77777777-7777-4777-8777-777777777777';
const LOST = '88888888-8888-4888-8888-888888888888';
const QR = '/panel/satis-ekrani/paket/menu';
const names: Record<string, string> = { [BRANCH_ID]: 'Merkez', [SECOND]: 'Bahçe' };
const link = (sube: string, isletme: string, rehber = '1') => '?sube=' + sube + '&isletme=' + isletme + '&rehber=' + rehber;

function open(path: string) {
  const owner = ownerAccess();
  const access: MyAccess = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } };
  return renderApp(path, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [
        { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Kafe' },
        { id: SECOND, name: 'Bahçe', businessId: SECOND_BUSINESS, businessName: 'Fırın' },
      ],
      'GET /pos/floor-plan': (r: FakeRequest) => {
        const id = r.query.get('branchId')!;
        return { branch: { id, name: names[id], businessId: BUSINESS_ID }, defaultColorRules: [], areas: [] };
      },
    },
  });
}
type Calls = { calls: FakeRequest[] };
/** Verilen şubeye giden bütün istekler: yolda, sorguda ya da gövdede. */
const callsTo = (api: Calls, id: string) => api.calls.filter(c => (c.path + '?' + c.query + JSON.stringify(c.body ?? '')).includes(id));

describe('Kurulum rehberinden gelen şube bağlantısı', () => {
  it.each([
    { reason: 'yetkisi kalkmış şube', page: POS_PATHS.floor, search: link(LOST, BUSINESS_ID) },
    { reason: 'yetkisi kalkmış şube (QR menü)', page: QR, search: link(LOST, BUSINESS_ID) },
    { reason: 'başka işletmeyle eşleşen şube', page: POS_PATHS.floor, search: link(SECOND, BUSINESS_ID) },
    { reason: 'işletmesi yazmayan bağlantı', page: POS_PATHS.floor, search: '?sube=' + SECOND + '&rehber=1' },
    { reason: 'şubesi yazmayan bağlantı', page: POS_PATHS.floor, search: '?isletme=' + BUSINESS_ID + '&rehber=1' },
    { reason: 'iki şube yazan bağlantı', page: POS_PATHS.floor, search: link(SECOND, SECOND_BUSINESS) + '&sube=' + BRANCH_ID },
    { reason: 'iki işletme yazan bağlantı', page: POS_PATHS.floor, search: link(SECOND, SECOND_BUSINESS) + '&isletme=' + BUSINESS_ID },
    { reason: 'bilinmeyen rehber sürümü', page: POS_PATHS.floor, search: link(SECOND, SECOND_BUSINESS, '2') },
  ])('$reason: hiçbir şubeyi açmaz, kurulum rehberine döndürür', async ({ page, search }) => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = open(page + search);
    expect(await screen.findByText('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kurulum rehberi' })).toHaveAttribute('href', '/panel?kurulum=1');
    expect(screen.queryByRole('combobox', { name: 'Şube' })).toBeNull();
    for (const id of [LOST, BRANCH_ID, SECOND]) expect(callsTo(api, id)).toEqual([]);
  });

  it.each([POS_PATHS.floor, QR])('geçerli bağlantı son seçilen şubeyi değil yazan şubeyi açar (%s)', async page => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = open(page + link(SECOND, SECOND_BUSINESS));
    expect(await screen.findByRole('combobox', { name: 'Şube' })).toHaveTextContent('Bahçe');
    await waitFor(() => expect(callsTo(api, SECOND).length).toBeGreaterThan(0));
    expect(callsTo(api, BRANCH_ID)).toEqual([]);
  });

  it('rehberden gelen ekranda şube değişince adres ve istekler yeni şubeye geçer', async () => {
    const user = userEvent.setup();
    const { api } = open(POS_PATHS.floor + link(SECOND, SECOND_BUSINESS));
    await user.click(await screen.findByRole('combobox', { name: 'Şube' }));
    await user.click(screen.getByRole('option', { name: /Merkez/ }));
    expect(await screen.findByText(/^Merkez şubesinde henüz bölüm yok/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', link(BRANCH_ID, BUSINESS_ID));
    expect(api.find('GET', '/pos/floor-plan').map(c => c.query.get('branchId'))).toEqual([SECOND, BRANCH_ID]);
  });

  it('rehber işareti olmayan eski bağlantıda erişilemeyen şube sorgulanmaz', async () => {
    const { api } = open(POS_PATHS.floor + '?sube=' + LOST);
    expect(await screen.findByText(/^Merkez şubesinde henüz bölüm yok/)).toBeInTheDocument();
    expect(callsTo(api, LOST)).toEqual([]);
  });
});
