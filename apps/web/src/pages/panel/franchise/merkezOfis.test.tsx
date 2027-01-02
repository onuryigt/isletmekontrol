/**
 * k-merkez: finans modülü kapalıyken merkez ofis menü satırı gizli, bağlantıyla
 * gelince "modül kapalı" anlatılır; franchise günlük raporu (satış izni) durur.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { BusinessModel, MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { telefonGenisligi } from '../../../test/telefon';
import { navFor } from '../PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

/** Sunucunun yaptığı gibi: modül açıkken finans izinleri gelir. */
function chain(model: BusinessModel = 'FRANCHISE'): MyAccess {
  const a = ownerAccess();
  return { ...a, account: { ...a.account, businessModel: model }, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' } };
}

/** Sunucunun yaptığı gibi: modül kapalıysa finans izinleri gelmez. */
function financeOff(): MyAccess {
  const a = chain();
  delete a.permissions.FINANCE_VIEW;
  delete a.permissions.FINANCE_MANAGE;
  a.modules = { ...(a.modules ?? {}), FINANCE: false };
  return a;
}

const labels = (a: MyAccess) => navFor(a).groups.flatMap((g) => g.items.map((i) => i.label));

describe('merkez ofis muhasebesi ve finans modülü', () => {
  it('modül açıkken şubeli hesapta menüde; tek işletmede yok', () => {
    expect(labels(chain())).toContain('Merkez ofis muhasebesi');
    expect(labels(chain('SINGLE'))).not.toContain('Merkez ofis muhasebesi');
  });

  it('modül kapalıyken menü satırı gizli; günlük rapor kalır', () => {
    const items = labels(financeOff());
    expect(items).not.toContain('Merkez ofis muhasebesi');
    expect(items).toContain('Franchise günlük raporu');
  });

  it('modül izinleri dursa bile modül kapalıysa satır gizli', () => {
    const a = chain();
    a.modules = { ...(a.modules ?? {}), FINANCE: false };
    expect(labels(a)).not.toContain('Merkez ofis muhasebesi');
  });

  it('bağlantıyla gelince 403 yerine "modül kapalı" anlatılır', async () => {
    renderApp('/panel/finans/merkez-ofis', { ...signedIn, routes: signedInRoutes(financeOff()) });
    expect(await screen.findByText(/modülü bu hesapta kapalı/)).toBeInTheDocument();
  });

  const cari = {
    totals: { receivable: 125_000, payable: 40_000, net: 85_000, disputed: 0 },
    rows: [
      { branchId: 's1', branchName: 'Alsancak', businessName: 'Kıyı', debit: 125_000, credit: 0, balance: 125_000, lastEntryDate: '2026-11-12', draftBills: 0, lastAck: null, canManage: true },
      { branchId: 's2', branchName: 'Bornova', businessName: 'Kıyı', debit: 0, credit: 40_000, balance: -40_000, lastEntryDate: '2026-11-12', draftBills: 0, lastAck: null, canManage: true },
    ],
  };
  const ekstre = (from: string, to: string, lines: unknown[]) => ({ branch: { id: 's1', name: 'Alsancak', businessName: 'Kıyı' }, from, to, opening: 0, debit: 0, credit: 0, closing: 0, lines, ack: null, canManage: true, canAnswer: false });

  describe('telefonda', () => {
  telefonGenisligi();
  it('kimin borçlu olduğu yazıyla söylenir, boş kalemler durmaz', async () => {
    renderApp('/panel/finans/merkez-ofis', { ...signedIn, routes: { ...signedInRoutes(chain()), 'GET /franchise-office/balances': cari } });
    expect(await screen.findByText('Merkeze borcu')).toBeInTheDocument();
    expect(screen.getByText('Merkezden alacağı')).toBeInTheDocument();
    expect(screen.queryByText('Taslak fatura')).toBeNull();
  });
  });

  it('ekstre son hareketin ayıyla açılır; hareketsiz aydan o aya geçilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/merkez-ofis', { ...signedIn, routes: { ...signedInRoutes(chain()), 'GET /franchise-office/balances': cari, 'GET /franchise-office/branches/s1/statement': ekstre('2026-11-01', '2026-11-30', []) } });
    const son = () => api.find('GET', '/franchise-office/branches/s1/statement').at(-1)!.query.toString();
    await user.click(await screen.findByRole('button', { name: 'Alsancak ekstresi' }));
    expect(await screen.findByText('Bu dönemde hareket yok')).toBeInTheDocument();
    expect(son()).toContain('from=2026-11-01&to=2026-11-30');
    await user.click(screen.getByRole('button', { name: 'Bu ay' }));
    await user.click(await screen.findByRole('button', { name: 'O ayı aç' }));
    expect(screen.getByLabelText('Başlangıç')).toHaveValue('2026-11-01');
    expect(screen.queryByRole('button', { name: 'O ayı aç' })).toBeNull();
  });
});
