/**
 * k-merkez: finans modülü kapalıyken merkez ofis menü satırı gizli, bağlantıyla
 * gelince "modül kapalı" anlatılır; franchise günlük raporu (satış izni) durur.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { BusinessModel, MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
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
});
