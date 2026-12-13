import { canSeeActivity, categoryOfAction, scopeIdsOf, subjectOf, visibleCategories } from './activity';

const viewer = (scopes: Record<string, string>, opts: { owner?: boolean; branches?: string[]; businesses?: string[] } = {}) => ({
  isOwner: !!opts.owner,
  userId: 'me',
  scopeOf: (p: string) => scopes[p] ?? null,
  coversBranch: (p: string, b: { id: string; businessId: string }) =>
    scopes[p] === 'ACCOUNT' || (scopes[p] === 'BUSINESS' && (opts.businesses ?? []).includes(b.businessId)) || (scopes[p] === 'BRANCH' && (opts.branches ?? []).includes(b.id)),
  coversBusiness: (p: string, id: string) => scopes[p] === 'ACCOUNT' || (scopes[p] === 'BUSINESS' && (opts.businesses ?? []).includes(id)),
});

describe('durum akışı görünürlüğü', () => {
  const row = (action: string, branch: { id: string; businessId: string } | null = null, actor: string | null = 'other') => ({ action, actorUserId: actor, branch, businessId: branch?.businessId ?? null });

  it('işlem önekini kategoriye bağlar', () => {
    expect(categoryOfAction('stock.waste_created').key).toBe('stock');
    expect(categoryOfAction('ledger.invoice_approved').key).toBe('finance');
    expect(categoryOfAction('yeni_bir_sey.oldu').key).toBe('other');
  });

  it('sahip her şeyi, kişi kendi işlemini görür', () => {
    expect(canSeeActivity(viewer({}, { owner: true }), row('billing.paid'))).toBe(true);
    expect(canSeeActivity(viewer({}), row('billing.paid', null, 'me'))).toBe(true);
    expect(canSeeActivity(viewer({ ACCOUNT_MANAGE: 'ACCOUNT' }), row('yeni.islem'))).toBe(false);
  });

  it('şube kapsamı: yalnızca kendi şubesinin satırları; şubesiz satır hesap kapsamı ister', () => {
    const v = viewer({ STOCK_VIEW: 'BRANCH' }, { branches: ['b1'] });
    expect(canSeeActivity(v, row('stock.entry_created', { id: 'b1', businessId: 'x' }))).toBe(true);
    expect(canSeeActivity(v, row('stock.entry_created', { id: 'b2', businessId: 'x' }))).toBe(false);
    expect(canSeeActivity(v, row('stock.product_created'))).toBe(false);
    expect(canSeeActivity(viewer({ STOCK_VIEW: 'ACCOUNT' }), row('stock.product_created'))).toBe(true);
    expect(canSeeActivity(viewer({ STOCK_VIEW: 'OWN' }), row('stock.product_created'))).toBe(false);
    expect(canSeeActivity(viewer({ SALES_VIEW: 'ACCOUNT' }), row('stock.product_created'))).toBe(false);
  });

  it('işletme kapsamı', () => {
    const v = viewer({ FINANCE_VIEW: 'BUSINESS' }, { businesses: ['x'] });
    expect(canSeeActivity(v, { action: 'ledger.party_created', actorUserId: null, branch: null, businessId: 'x' })).toBe(true);
    expect(canSeeActivity(v, { action: 'ledger.party_created', actorUserId: null, branch: null, businessId: 'y' })).toBe(false);
  });

  it('görünür kategoriler, konu ve kapsam kimlikleri', () => {
    expect(visibleCategories(viewer({ TASK_VIEW: 'BRANCH' })).map((c) => c.key)).toEqual(['tasks']);
    expect(visibleCategories(viewer({}, { owner: true })).some((c) => c.key === 'other')).toBe(true);
    expect(subjectOf({ password: 'x', name: ' Un ' })).toBe('Un');
    expect(subjectOf({ token: 'x' })).toBeNull();
    expect(scopeIdsOf({ branchId: 'not-uuid', businessId: '0b9f0c6e-6b1d-4a43-9d5e-1f3a3c3b2a10' })).toEqual({ branchId: null, businessId: '0b9f0c6e-6b1d-4a43-9d5e-1f3a3c3b2a10' });
  });
});
