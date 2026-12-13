/**
 * 54. aşama tablolarının KVKK dökümüne katkısı. privacy.service yalnızca
 * birer satırla çağırır; gizli değerler (bağlantı özetleri, dosya yolları)
 * dökümde yer almaz.
 */
import type { Tx } from '../db/prisma.service';


/** Kişisel döküm: kişinin oturumları, e-posta değişiklikleri ve güvenlik olayları. */
export async function ownAccountSettingsExport(tx: Tx, userId: string) {
  const [sessions, emailChanges, securityEvents] = await Promise.all([
    tx.userSession.findMany({ where: { userId }, omit: { userId: true }, orderBy: { createdAt: 'asc' } }),
    tx.emailChangeRequest.findMany({ where: { userId }, omit: { userId: true, secretHash: true, attempts: true }, orderBy: { createdAt: 'asc' } }),
    tx.userSecurityEvent.findMany({ where: { userId }, omit: { userId: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  return { sessions, emailChanges, securityEvents };
}

/** Hesap dökümü: kişiye özel izinler, destek yazışmaları, çalışma saatleri, İK karnesi ayarları. */
export async function accountSettingsExport(tx: Tx) {
  const [permissionOverrides, supportTickets, supportMessages, supportAttachments, branchWorkingHours, hrScoreSettings] = await Promise.all([
    tx.memberPermissionOverride.findMany({ orderBy: { createdAt: 'asc' } }),
    tx.supportTicket.findMany({ omit: { replySecretHash: true }, orderBy: { createdAt: 'asc' } }),
    tx.supportMessage.findMany({ orderBy: { createdAt: 'asc' } }),
    tx.supportAttachment.findMany({ omit: { storageKey: true }, orderBy: { createdAt: 'asc' } }),
    tx.branchWorkingHours.findMany({ orderBy: [{ branchId: 'asc' }, { weekday: 'asc' }] }),
    tx.hrScoreSettings.findMany({ orderBy: { createdAt: 'asc' } }),
  ]);
  return { permissionOverrides, supportTickets, supportMessages, supportAttachments, branchWorkingHours, hrScoreSettings };
}
