/**
 * İşlem kaydı (audit log): kim, ne zaman, hangi hassas işlemi yaptı.
 *
 * Kayıt, işlemin kendisiyle aynı veritabanı işlemi (transaction) içinde
 * yazılır: işlem geri alınırsa kayıt da oluşmaz, kayıt yazılamazsa işlem de
 * olmaz. Uygulama rolü bu tabloyu güncelleyemez ve silemez
 * (scripts/apply-app-role.js).
 *
 * `meta` alanına parola, jeton, kart bilgisi gibi gizli değerler YAZILMAZ;
 * yalnızca neyin değiştiğini anlatan kısa bilgiler (eski/yeni rol adı gibi).
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';

/** Kaydedilen işlemler. Yeni bir hassas işlem eklenince buraya da eklenir. */
export const AUDIT_ACTIONS = {
  'account.created': 'Hesap açıldı',
  'demo.seeded': 'Demo verisi yüklendi',
  'account.updated': 'Hesap bilgileri değişti',
  'account.exported': 'Hesap verileri dışa aktarıldı',
  'account.closure_requested': 'Hesap kapatma istendi',
  'account.closure_cancelled': 'Hesap kapatma geri alındı',
  'member.joined': 'Kişi davetle katıldı',
  'member.updated': 'Kişinin rolü veya birimleri değişti',
  'member.removed': 'Kişi hesaptan çıkarıldı',
  'member.self_deleted': 'Kişi kendi hesabını sildi',
  'member.employment_updated': 'Kişinin işe giriş tarihi veya mesai ayarı değişti',
  'member.departed': 'Kişinin işten çıkışı kaydedildi',
  'member.rehired': 'Ayrılan kişi yeniden işe alındı',
  'account.ownership_transferred': 'Hesap sahipliği devredildi',
  'personnel.profile_updated': 'Özlük bilgileri değişti',
  'personnel.sensitive_viewed': 'Kimlik numarası ve banka bilgileri açık görüntülendi',
  'personnel.photo_updated': 'Personel fotoğrafı değişti',
  'personnel.record_created': 'Kişi dosyasına not, uyarı ya da teşekkür eklendi',
  'personnel.record_updated': 'Kişi dosyasındaki kayıt değişti',
  'personnel.record_deleted': 'Kişi dosyasındaki kayıt silindi',
  'personnel.document_type_created': 'Belge türü eklendi',
  'personnel.document_type_updated': 'Belge türü değişti',
  'personnel.document_type_archived': 'Belge türü kaldırıldı',
  'personnel.document_created': 'Kişiye belge eklendi',
  'personnel.document_updated': 'Kişinin belgesi değişti',
  'personnel.document_deleted': 'Kişinin belgesi silindi',
  'personnel.change_submitted': 'Çalışan özlük bilgisi değişikliği gönderdi',
  'personnel.change_decided': 'Çalışanın gönderdiği özlük bilgisi sonuçlandı',
  'invitation.created': 'Davet gönderildi',
  'invitation.revoked': 'Davet iptal edildi',
  'role.created': 'Rol eklendi',
  'role.updated': 'Rol değişti',
  'role.deleted': 'Rol silindi',
  'business.created': 'İşletme eklendi',
  'business.updated': 'İşletme bilgileri değişti',
  'branch.created': 'Şube eklendi',
  'branch.updated': 'Şube bilgileri değişti',
  'branch.archived': 'Şube arşivlendi',
  'branch.restored': 'Şube arşivden çıkarıldı',
  'branch.quiet_hours_set': 'Şubenin sessiz saatleri değişti',
  'attendance.created': 'Mesai kaydı elle eklendi',
  'attendance.updated': 'Mesai kaydı düzeltildi',
  'attendance.clock_out_missing': 'Çıkışı yapılmamış mesai kaydı kapatıldı',
  'attendance.deleted': 'Mesai kaydı silindi',
  'kiosk.created': 'Giriş-çıkış kioskü eklendi',
  'kiosk.updated': 'Giriş-çıkış kioskünün adı değişti',
  'kiosk.pairing_code_created': 'Kiosk için yeni eşleştirme kodu üretildi',
  'kiosk.paired': 'Kiosk cihazı eşleştirildi',
  'kiosk.revoked': 'Giriş-çıkış kioskü kaldırıldı',
  'attendance_break.created': 'Mola elle eklendi',
  'attendance_break.updated': 'Mola düzeltildi',
  'attendance_break.deleted': 'Mola silindi',
  'break_type.created': 'Mola türü eklendi',
  'break_type.updated': 'Mola türü değişti',
  'break_type.archived': 'Mola türü kaldırıldı',
  'leave.decided': 'İzin talebi sonuçlandı',
  'shift_request.decided': 'Vardiya değişikliği talebi sonuçlandı',
  'shift_request.approved_partly': 'Şubeler arası vardiya talebi bir şube adına onaylandı',
  'open_shift.created': 'Açık vardiya yayınlandı',
  'open_shift.filled': 'Açık vardiyaya kişi seçildi',
  'open_shift.cancelled': 'Açık vardiya yayından kaldırıldı',
  'shift_template.created': 'Vardiya şablonu eklendi',
  'shift_template.updated': 'Vardiya şablonu değişti',
  'shift_template.deleted': 'Vardiya şablonu silindi',
  'shift_template.applied': 'Vardiya şablonu bir haftaya uygulandı',
  'shift_week.copied': 'Bir haftanın vardiyaları başka haftaya kopyalandı',
  'billing.profile_updated': 'Fatura bilgileri değişti',
  'billing.subscribed': 'Abonelik başlatıldı',
  'billing.branches_changed': 'Abonelik şube sayısı değişti',
  'billing.period_changed': 'Abonelik dönemi değişti',
  'billing.modules_changed': 'Abonelikteki modüller değişti',
  'billing.cancelled': 'Abonelik iptal edildi',
  'billing.resumed': 'Abonelik iptali geri alındı',
  'billing.card_update_started': 'Kart değiştirme başlatıldı',
  'billing.renewal_retried': 'Yenileme ödemesi elle denendi',
  'report.exported': 'Rapor indirildi',
  'sales.source_created': 'Satış kaynağı eklendi',
  'sales.source_updated': 'Satış kaynağı değişti',
  'sales.source_archived': 'Satış kaynağı kapatıldı',
  'sales.api_key_created': 'Kasa bağlantı anahtarı oluşturuldu',
  'sales.api_key_revoked': 'Kasa bağlantı anahtarı iptal edildi',
  'sales.imported': 'Satış dosyası içe aktarıldı',
  'sales.import_undone': 'Satış içe aktarımı geri alındı',
  'payroll.rate_set': 'Personel ücreti girildi veya değişti',
  'payroll.rate_deleted': 'Personel ücreti kaydı silindi',
  'timesheet.settings_updated': 'Puantaj ve fazla mesai ayarı değişti',
  'timesheet.holiday_added': 'Resmi tatil günü eklendi',
  'timesheet.holiday_removed': 'Resmi tatil günü kaldırıldı',
  'timesheet.rest_day_set': 'Kişinin hafta tatili günü değişti',
  'sales.target_set': 'Şube ciro hedefi girildi veya değişti',
  'sales.target_deleted': 'Şube ciro hedefi kaldırıldı',
  'sales.alert_settings_set': 'Şubenin şüpheli işlem kuralları değişti',
  'sales.alert_settings_reset': 'Şubenin şüpheli işlem kuralları varsayılana döndü',
  'sales.reviewed': 'Şüpheli fiş incelendi',
  'sales.review_cleared': 'Fiş incelemesi geri alındı',
  'onboarding.step_completed': 'Kurulum adımı tamamlandı',
  'onboarding.step_skipped': 'Kurulum adımı atlandı',
  'module.enabled': 'Modül açıldı',
  'module.disabled': 'Modül kapatıldı',
  'count.submitted': 'Gün sonu sayımı girildi',
  'count.voided': 'Gün sonu sayımı geçersiz sayıldı',
  'count_template.created': 'Sayım şablonu oluşturuldu',
  'count_template.updated': 'Sayım şablonu değişti',
  'count_template.archived': 'Sayım şablonu kaldırıldı',
  'bonus_plan.created': 'Prim planı oluşturuldu',
  'bonus_plan.updated': 'Prim planı değişti',
  'bonus_plan.archived': 'Prim planı kaldırıldı',
  'bonus.paid': 'Prim hakedişi ödendi işaretlendi',
  'bonus.unpaid': 'Prim hakedişinin ödendi işareti geri alındı',
  'bonus.points_adjusted': 'Elle puan verildi',
  'pos.connection_created': 'Kasa bağlantısı eklendi',
  'pos.connection_updated': 'Kasa bağlantısı ayarları değişti',
  'pos.connection_secret_changed': 'Kasa bağlantısının anahtarı değişti',
  'pos.sync_run': 'Kasadan satış elle çekildi',
  'pos.mapping_changed': 'Kasa eşlemesi değişti',
  'pos.rescan': 'Kasa eşlemeleri geçmiş satışlardan tarandı',
  'pos.category_created': 'Ürün kategorisi eklendi',
  'pos.category_updated': 'Ürün kategorisi değişti',
  'pos.category_archived': 'Ürün kategorisi kaldırıldı',
  'pos.day_close_saved': 'Gün sonu (Z) raporu girildi',
  'pos.day_close_deleted': 'Gün sonu (Z) raporu silindi',
  'ack_document.created': 'Onaya sunulacak belge oluşturuldu',
  'ack_document.updated': 'Belgenin ayarları ya da hedef kitlesi değişti',
  'ack_document.published': 'Belge yayınlandı',
  'ack_document.version_published': 'Belgenin yeni sürümü yayınlandı',
  'ack_document.archived': 'Belge arşivlendi',
  'ack_document.restored': 'Belge arşivden çıkarıldı',
  'ack_document.deleted': 'Yayınlanmamış belge taslağı silindi',
  'ack_document.confirmed': 'Belge için okundu onayı verildi',
  'ack_document.responded': 'Belgeye soru ya da itiraz yazıldı',
  'ack_document.answered': 'Belge sorusu ya da itirazı yanıtlandı',
  'ack_document.reminded': 'Onay bekleyenlere hatırlatma gönderildi',
  'ack_document.records_exported': 'Belge onay kayıtları indirildi',
  'ack_document_type.created': 'Belge türü eklendi',
  'ack_document_type.archived': 'Belge türü kaldırıldı',
  // Platform destek ekibinin bu hesapta yaptığı işlemler (kişi adı yerine "Destek ekibi" görünür).
  'platform.trial_extended': 'Destek ekibi deneme süresini uzattı',
  'platform.suspended': 'Destek ekibi hesabı askıya aldı',
  'platform.restored': 'Destek ekibi hesabı yeniden açtı',
  'platform.view_started': 'Destek ekibi hesabı salt okunur görüntülemeye başladı',
  'platform.view_ended': 'Destek ekibi salt okunur görüntülemeyi bitirdi',
  'platform.invoice_retried': 'Destek ekibi faturayı yeniden denedi',
  'platform.invoice_marked_issued': 'Destek ekibi faturayı elle kesildi olarak işaretledi',
  'platform.notice_resent': 'Destek ekibi abonelik e-postasını yeniden gönderdi',
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export interface AuditActor {
  accountId: string;
  userId?: string | null;
}

export interface AuditEntry {
  action: AuditAction;
  entityType?: string;
  entityId?: string | null;
  meta?: Record<string, unknown>;
}

export async function audit(tx: Tx, actor: AuditActor, entry: AuditEntry) {
  const req = currentRequestMeta();
  await tx.auditLog.create({
    data: {
      accountId: actor.accountId,
      actorUserId: actor.userId ?? null,
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      meta: (entry.meta ?? {}) as Prisma.InputJsonValue,
      ip: req.ip ?? null,
      userAgent: req.userAgent ? req.userAgent.slice(0, 300) : null,
    },
  });
}
