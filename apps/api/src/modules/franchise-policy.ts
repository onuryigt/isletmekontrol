import { isModuleKey, type ModuleKey } from './modules';

export type FranchisePayer = 'MASTER' | 'BRANCH';
type Verdict = 'DENY' | 'REQUEST_APPROVAL' | 'AWAIT_PAYMENT' | 'ALLOW';

/** Sunucunun doğruladığı durum. İstemciden ödeme, onay veya rol kabul edilmez. */
export interface FranchiseInput {
  module: ModuleKey;
  payer: FranchisePayer;
  allowed: boolean;
  mandatory?: boolean;
  approvalRequired: boolean;
  /** İlgili hesap ve modül için geçerli, ödenmiş abonelik. Deneme hakkı dahil edilmez. */
  entitled: boolean;
  enabled: boolean;
  isOwner: boolean;
  /** Şubenin kalan harcama yetkisi ve aboneliğin tamamı için onaylanacak tutar. */
  limitKurus?: number;
  costKurus?: number;
  accountId?: string;
  branchId?: string;
}

const validAmount = (amount: number | undefined) =>
  amount === undefined || (Number.isSafeInteger(amount) && amount >= 0);

function validInput(p: FranchiseInput) {
  return isModuleKey(p.module) && ['MASTER', 'BRANCH'].includes(p.payer) &&
    [p.isOwner, p.allowed, p.approvalRequired, p.enabled, p.entitled].every(v => typeof v === 'boolean') &&
    (p.mandatory === undefined || typeof p.mandatory === 'boolean') &&
    !(p.mandatory && !p.allowed) && validAmount(p.limitKurus) && validAmount(p.costKurus);
}

/** Salt okunur önizleme. ALLOW yalnız ilke uygunluğudur, tahsilat veya yeni hak oluşturmaz. */
export function decideFranchise(p: FranchiseInput) {
  const mode = !p.allowed ? 'FORBIDDEN' : p.mandatory ? 'MANDATORY' : 'OPTIONAL';
  const result = (decision: Verdict, reason: string) => ({
    decision, reason, payer: p.payer,
    entitled: decision === 'ALLOW' && p.entitled,
    audit: {
      accountId: p.accountId ?? null, branchId: p.branchId ?? null, module: p.module,
      mode, payer: p.payer, decision, enabled: p.enabled, paid: p.entitled,
    },
  });
  if (!validInput(p)) return result('DENY', 'Şube kuralı veya tutar geçersiz.');
  if (!p.allowed) return result('DENY', 'Merkez bu modülü şubeye kapattı.');
  if (!p.isOwner) {
    if (p.approvalRequired) return result('REQUEST_APPROVAL', 'Merkez onayı gerekiyor.');
    if (!p.entitled && p.payer === 'MASTER') return result('REQUEST_APPROVAL', 'Merkez adına satın alma için merkez onayı gerekiyor.');
    if (!p.entitled && p.limitKurus !== undefined && (p.costKurus === undefined || p.costKurus > p.limitKurus)) {
      return result('REQUEST_APPROVAL', 'Tutar şubenin harcama sınırı içinde doğrulanamadı.');
    }
  }
  if (!p.entitled) return result('AWAIT_PAYMENT', 'Ödeme doğrulanınca kullanım hakkı oluşur.');
  if (!p.enabled && p.mandatory) return result('ALLOW', 'Zorunlu modül için kullanım hakkı var. Etkinleştirme bekleniyor.');
  return result('ALLOW', p.enabled ? 'Modül kullanımda.' : 'Modül etkinleştirilebilir.');
}

type Target = { accountId: string; branchId: string; module: ModuleKey };
type Actor = {
  userId: string;
  accountId: string;
  role: 'MASTER' | 'BRANCH' | 'PLATFORM' | 'SUPPORT';
  branchIds: readonly string[];
};
type Action = 'SET_POLICY' | 'REQUEST' | 'APPROVE' | 'REJECT' | 'CHECKOUT' | 'ENABLE' | 'DISABLE' | 'OVERRIDE' | 'SUPPORT_VIEW';

export interface FranchiseAction {
  target: Target;
  actor: Actor;
  action: Action;
  /** Bu hedef için veritabanından okunan geçerli kural ve abonelik. */
  policy: Omit<FranchiseInput, 'module' | 'isOwner' | 'accountId' | 'branchId'>;
  /** Onay veya ret sırasında sunucunun kilitlediği açık talep. */
  pending?: Target & { requestedBy: string; payer: FranchisePayer };
  /** Güncel talep için sunucudan gelen, aynı tutara ve ödeme tarafına bağlı merkez onayı. */
  approved?: Target & { requestedBy: string; approvedBy: string; payer: FranchisePayer; costKurus: number; expiresAtMs: number };
  reason?: string;
  /** Yalnız ilgili destek görevlisine tanımlanmış, iptal edilmemiş okuma izni. */
  support?: Target & { userId: string; expiresAtMs: number; revoked: boolean };
  nowMs: number;
}

function sameTarget(a: Target, b: Target) {
  return a.accountId === b.accountId && a.branchId === b.branchId && a.module === b.module;
}

/**
 * Yazma öncesi karar. Çağıran işlem sunucu tarafında kapsamı ve güncel kaydı yükler,
 * dönen denetim kaydını değişiklik ile aynı işlemde saklar. Ödeme ve hak tesisi
 * bu işlevden yapılamaz. Platform istisnası yalnız kural değişikliğine izin verir.
 */
export function authorizeFranchise(input: FranchiseAction) {
  const { actor, action, target, policy, pending, approved, support, nowMs } = input;
  const master = actor.role === 'MASTER';
  const p = { ...policy, ...target, isOwner: master };
  const result = (allowed: boolean, reason: string, overrideReason?: string) => ({
    allowed, reason,
    audit: {
      ...target, action, actorId: actor.userId, role: actor.role, allowed,
      payer: policy.payer, reason, overrideReason: overrideReason ?? null,
    },
  });
  const deny = (message = 'Bu işlem için yetkiniz yok.') => result(false, message);
  if (!actor.userId || !target.accountId || !target.branchId || actor.accountId !== target.accountId ||
      (!master && !actor.branchIds.includes(target.branchId)) || !validInput(p)) return deny();

  if (actor.role === 'SUPPORT') {
    if (action !== 'SUPPORT_VIEW' || !support || support.revoked !== false || support.userId !== actor.userId ||
        !sameTarget(support, target) || !Number.isSafeInteger(nowMs) || nowMs < 0 ||
        !Number.isSafeInteger(support.expiresAtMs) || support.expiresAtMs <= nowMs) return deny();
    return result(true, 'Süreli destek izniyle yalnızca görüntülenebilir.');
  }
  if (actor.role === 'PLATFORM') {
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (action !== 'OVERRIDE' || reason.length < 10 || reason.length > 500 || /[\r\n]/.test(reason)) {
      return deny('Platform istisnası için açıklayıcı bir gerekçe gerekiyor.');
    }
    return result(true, 'Gerekçeli kural değişikliği denetim kaydı ile yapılabilir.', reason);
  }
  if (!master && actor.role !== 'BRANCH') return deny();
  if (action === 'SET_POLICY') return master ? result(true, 'Merkez şube kuralını düzenleyebilir.') : deny();
  if (action === 'DISABLE') return policy.mandatory ? deny('Zorunlu modül kapatılamaz.') : result(true, 'Modül kapatılabilir.');
  if (action === 'APPROVE' || action === 'REJECT') {
    if (!master || !pending || !pending.requestedBy || pending.requestedBy === actor.userId ||
        !sameTarget(pending, target) || pending.payer !== policy.payer || (action === 'APPROVE' && !policy.allowed)) return deny();
    return result(true, 'Merkez talebi karara bağlayabilir. Ödeme ayrıca doğrulanır.');
  }
  const hasApproval = actor.role === 'BRANCH' && approved && sameTarget(approved, target) &&
    approved.requestedBy === actor.userId && !!approved.approvedBy && approved.approvedBy !== actor.userId &&
    approved.payer === policy.payer && policy.costKurus !== undefined && approved.costKurus === policy.costKurus &&
    Number.isSafeInteger(nowMs) && nowMs >= 0 && Number.isSafeInteger(approved.expiresAtMs) && approved.expiresAtMs > nowMs;
  const preview = decideFranchise(hasApproval ? { ...p, approvalRequired: false, limitKurus: undefined } : p);
  if (action === 'REQUEST' && !hasApproval && !master && preview.decision === 'REQUEST_APPROVAL') return result(true, preview.reason);
  if (action === 'CHECKOUT' && actor.role === policy.payer && preview.decision === 'AWAIT_PAYMENT' &&
      policy.costKurus !== undefined) return result(true, preview.reason);
  if (action === 'ENABLE' && preview.decision === 'ALLOW') return result(true, preview.reason);
  return deny();
}
