/**
 * "Bu sayfayı neden göremiyorum?" (üstünlük turu, kabuk 80): yetkisi ya da
 * modülü olmadığı için açamadığı sayfada kişiye nedeni sunucunun gözünden
 * anlatılır ve hesap sahibine tek dokunuşla erişim isteği gönderilir.
 *
 * Kurallar sunucuda zorlanır: kişi izne zaten sahipse ve modül açıksa istek
 * reddedilir (sahibe boş istek gitmez); aynı kişi aynı sayfa için 24 saatte
 * bir kez istek gönderebilir; hesap sahibi kendine istek gönderemez. İstek
 * hesap bildirimidir: sahip sessize alamaz.
 */
import { BadRequestException } from '@nestjs/common';

import { Access } from '../access/access';
import { getPermission } from '../access/permissions';
import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { getModule, isModuleKey, ModuleKey, moduleOfPermission } from '../modules/modules';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';

export const ACCESS_REQUEST_KIND = 'ACCESS_REQUEST';
/** Aynı kişi aynı sayfa için bu süre içinde ikinci istek gönderemez. */
export const ACCESS_REQUEST_COOLDOWN_MS = 24 * 3_600_000;

export interface AccessNeed {
  /** Sayfanın gerektirdiği izinler (biri yeter). */
  permissions: string[];
  /** Sayfanın ayrıca gerektirdiği modül. */
  module?: string | null;
  /** Yalnız hesap sahibinin sayfası. */
  ownerOnly?: boolean;
}

export interface AccessExplanation {
  roleName: string;
  /** Kişinin karşılamadığı nedenler, insan diliyle. */
  reasons: { code: 'PERMISSION' | 'MODULE' | 'OWNER_ONLY'; text: string }[];
  /** İstek gönderilebilir mi; değilse neden. */
  canRequest: boolean;
  blockedBy: 'ALREADY_HAS' | 'IS_OWNER' | 'OWNER_ONLY' | null;
}

function validNeed(need: AccessNeed): { permissions: string[]; module: ModuleKey | null } {
  const permissions = [...new Set(need.permissions)];
  for (const p of permissions) if (!getPermission(p)) throw new BadRequestException(tmsg('Bilinmeyen izin: {izin}', { izin: p }));
  if (need.module && !isModuleKey(need.module)) throw new BadRequestException(tmsg('Bilinmeyen modül: {modul}', { modul: need.module }));
  return { permissions, module: (need.module as ModuleKey | null | undefined) ?? null };
}

/**
 * Kişinin bu sayfayı neden açamadığını sunucudaki gerçek yetkisine göre anlatır.
 * `lang`: neden metinlerinin dili (varsayılan Türkçe).
 */
export function explainAccess(access: Access, roleName: string, need: AccessNeed, lang: Lang = 'tr'): AccessExplanation {
  const { permissions, module } = validNeed(need);
  const reasons: AccessExplanation['reasons'] = [];
  if (need.ownerOnly) {
    if (!access.isOwner) reasons.push({ code: 'OWNER_ONLY', text: t(lang, 'Bu sayfayı yalnız hesap sahibi açabilir; abonelik ve ödeme bilgilerini içerir.') });
    return { roleName, reasons, canRequest: false, blockedBy: access.isOwner ? 'IS_OWNER' : 'OWNER_ONLY' };
  }
  // İzinler kapalı bir modüle bağlıysa modül de nedendir (ör. Satış ve kasa kapalı).
  const modules = new Set<ModuleKey>();
  if (module) modules.add(module);
  for (const p of permissions) {
    const m = moduleOfPermission(p);
    if (m) modules.add(m);
  }
  const offModules = [...modules].filter((m) => !access.moduleEnabled(m));
  for (const m of offModules) {
    reasons.push({ code: 'MODULE', text: t(lang, '"{modul}" modülü bu hesapta kapalı. Açmak hesap sahibinin işidir.', { modul: getModule(m)?.label ?? m }) });
  }
  // Rolünde olup modülü kapalı olduğu için geçmeyen izin rol eksiği değildir; nedeni yukarıda yazıldı.
  const hasPermission = permissions.length === 0 || permissions.some((p) => access.has(p) || !!access.blockedByModule(p));
  if (!hasPermission) {
    const labels = permissions.map((p) => `"${getPermission(p)?.label ?? p}"`).join(` ${t(lang, 'ya da')} `);
    reasons.push({ code: 'PERMISSION', text: t(lang, 'Rolünüz ({rol}) bu sayfa için gereken {izinler} iznini içermiyor.', { rol: roleName, izinler: labels }) });
  }
  if (access.isOwner) return { roleName, reasons, canRequest: false, blockedBy: 'IS_OWNER' };
  if (!reasons.length) return { roleName, reasons, canRequest: false, blockedBy: 'ALREADY_HAS' };
  return { roleName, reasons, canRequest: true, blockedBy: null };
}

export async function roleNameOf(tx: Tx, access: Access): Promise<string> {
  const m = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { role: { select: { name: true } } } });
  return m?.role.name ?? '';
}

/** Hesap sahibi üyelikleri (etkin). */
export async function ownerMemberships(tx: Tx): Promise<string[]> {
  const rows = await tx.membership.findMany({ where: { status: 'ACTIVE', role: { isOwner: true } }, select: { id: true } });
  return rows.map((r) => r.id);
}

/** Bekleme süresi içinde aynı sayfa için istek gönderilmiş mi? */
export async function recentRequest(tx: Tx, access: Access, path: string, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - ACCESS_REQUEST_COOLDOWN_MS);
  const row = await tx.auditLog.findFirst({
    where: { action: 'access.requested', entityType: 'MEMBER', entityId: access.membershipId, createdAt: { gte: since }, meta: { path: ['path'], equals: path } },
    select: { id: true },
  });
  return !!row;
}

export async function auditRequest(tx: Tx, access: Access, path: string, need: AccessNeed, owners: number) {
  await audit(tx, access, {
    action: 'access.requested',
    entityType: 'MEMBER',
    entityId: access.membershipId,
    meta: { path, permissions: need.permissions, module: need.module ?? null, owners },
  });
}
