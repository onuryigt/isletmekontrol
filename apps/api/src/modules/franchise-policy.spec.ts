import { authorizeFranchise, decideFranchise, FranchiseAction, FranchiseInput } from './franchise-policy';

const target = { accountId: 'company', branchId: 'store', module: 'POS' as const };
const policy = {
  payer: 'BRANCH' as const, allowed: true, approvalRequired: false, entitled: false,
  enabled: false, costKurus: 500, limitKurus: 500,
};
const branch = { accountId: 'company', userId: 'franchisee', role: 'BRANCH' as const, branchIds: ['store'] };
const master = { ...branch, role: 'MASTER' as const, userId: 'owner', branchIds: [] };
const preview = (overrides: Partial<FranchiseInput> = {}) => decideFranchise({
  ...target, ...policy, isOwner: false, ...overrides,
});
const act = (action: FranchiseAction['action'], overrides: Partial<FranchiseAction> = {}) =>
  authorizeFranchise({ actor: branch, action, policy, target, nowMs: 100, ...overrides });

describe('Franchise modül kararı', () => {
  it('zorunlu veya denemede açık modüle ödeme olmadan hak vermez', () => {
    for (const enabled of [true, false]) {
      expect(preview({ mandatory: true, enabled })).toMatchObject({ decision: 'AWAIT_PAYMENT', entitled: false });
    }
    expect(preview({ entitled: true })).toMatchObject({ decision: 'ALLOW', entitled: true });
    expect(act('ENABLE').allowed).toBe(false);
    expect(act('ENABLE', { policy: { ...policy, entitled: true } }).allowed).toBe(true);
    expect(act('DISABLE', { policy: { ...policy, mandatory: true } }).allowed).toBe(false);
    expect(act('DISABLE').allowed).toBe(true);
  });

  it('merkez yasağını sahip, ödeme, limit veya zorunlu seçimiyle atlamaz', () => {
    expect(preview({ allowed: false, isOwner: true, entitled: true })).toMatchObject({ decision: 'DENY', entitled: false });
    expect(preview({ allowed: false, mandatory: true }).decision).toBe('DENY');
    expect(act('SET_POLICY').allowed).toBe(false);
    expect(act('SET_POLICY', { actor: master }).allowed).toBe(true);
    expect(act('REQUEST', { policy: { ...policy, allowed: false } }).allowed).toBe(false);
  });

  it('şube limitini ve ödeme tarafını ayırır', () => {
    expect(act('CHECKOUT').allowed).toBe(true);
    expect(act('CHECKOUT', { actor: master }).allowed).toBe(false);
    expect(preview({ costKurus: 501 }).decision).toBe('REQUEST_APPROVAL');
    expect(preview({ costKurus: undefined }).decision).toBe('REQUEST_APPROVAL');
    expect(preview({ limitKurus: undefined }).decision).toBe('AWAIT_PAYMENT');
    expect(preview({ approvalRequired: true }).decision).toBe('REQUEST_APPROVAL');
    const central = { ...policy, payer: 'MASTER' as const };
    expect(act('REQUEST', { policy: central }).allowed).toBe(true);
    expect(act('CHECKOUT', { policy: central }).allowed).toBe(false);
    expect(act('CHECKOUT', { policy: central, actor: master }).allowed).toBe(true);
    expect(act('CHECKOUT', { policy: { ...policy, entitled: true } }).allowed).toBe(false);
    for (const costKurus of [NaN, -1, 3.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(preview({ costKurus }).decision).toBe('DENY');
    }
  });

  it('talep sahibinin kendi talebini onaylamasını ve farklı kapsama taşınmasını engeller', () => {
    const pending = { ...target, requestedBy: branch.userId, payer: policy.payer };
    expect(act('APPROVE', { actor: master, pending }).allowed).toBe(true);
    expect(act('REJECT', { actor: master, pending }).allowed).toBe(true);
    expect(act('APPROVE', { pending }).allowed).toBe(false);
    for (const change of [{ requestedBy: master.userId }, { branchId: 'else' }, { accountId: 'else' },
      { module: 'AI' as const }, { payer: 'MASTER' as const }]) {
      expect(act('APPROVE', { actor: master, pending: { ...pending, ...change } }).allowed).toBe(false);
    }
  });

  it('merkez onayı yalnız aynı şube ve tutar için geçerlidir, ödeme yerine geçmez', () => {
    const approved = { ...target, requestedBy: branch.userId, approvedBy: master.userId,
      payer: policy.payer, costKurus: 500, expiresAtMs: 101 };
    const gated = { ...policy, approvalRequired: true, limitKurus: 100 };
    expect(act('CHECKOUT', { policy: gated, approved }).allowed).toBe(true);
    expect(act('ENABLE', { policy: gated, approved }).allowed).toBe(false);
    for (const change of [{ branchId: 'other' }, { approvedBy: branch.userId }, { costKurus: 501 }, { expiresAtMs: 100 }]) {
      expect(act('CHECKOUT', { policy: gated, approved: { ...approved, ...change } }).allowed).toBe(false);
    }
  });

  it('hesap ve şube sınırlarını tüm rollerde korur', () => {
    expect(act('SET_POLICY', { actor: { ...master, accountId: 'other' } }).allowed).toBe(false);
    expect(act('CHECKOUT', { actor: { ...branch, branchIds: ['other'] } }).allowed).toBe(false);
    expect(act('CHECKOUT', { actor: { ...branch, accountId: 'other' } }).allowed).toBe(false);
  });

  it('platforma gerekçeli ve kayıtlı kural değişikliği dışında hak tanımaz', () => {
    const actor = { ...branch, role: 'PLATFORM' as const };
    const reason = 'Şube sahibinin kayıtlı düzeltme talebi';
    expect(act('OVERRIDE', { actor, reason })).toMatchObject({
      allowed: true, audit: { ...target, action: 'OVERRIDE', actorId: actor.userId, overrideReason: reason },
    });
    expect(act('OVERRIDE', { actor, reason: '           ' }).allowed).toBe(false);
    expect(act('OVERRIDE', { actor: { ...actor, branchIds: [] }, reason }).allowed).toBe(false);
    expect(act('OVERRIDE', { actor: master, reason }).allowed).toBe(false);
    expect(act('ENABLE', { actor, reason, policy: { ...policy, entitled: true } }).allowed).toBe(false);
    expect(act('CHECKOUT', { actor, reason }).allowed).toBe(false);
  });

  it('destek görevlisi yalnız geçerli iznin verildiği şube ve modülü görüntüler', () => {
    const actor = { ...branch, role: 'SUPPORT' as const };
    const support = { ...target, userId: actor.userId, expiresAtMs: 101, revoked: false };
    expect(act('SUPPORT_VIEW', { actor, support }).allowed).toBe(true);
    expect(act('SUPPORT_VIEW', { actor }).allowed).toBe(false);
    for (const change of [{ expiresAtMs: 100 }, { revoked: true }, { userId: 'other' },
      { accountId: 'other' }, { branchId: 'other' }, { module: 'AI' as const }]) {
      expect(act('SUPPORT_VIEW', { actor, support: { ...support, ...change } }).allowed).toBe(false);
    }
    expect(act('DISABLE', { actor, support }).allowed).toBe(false);
    expect(act('OVERRIDE', { actor, support, reason: 'Destek talebi' }).allowed).toBe(false);
  });
});
