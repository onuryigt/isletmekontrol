/**
 * Platform işlem kaydı: yöneticinin yaptığı her şey (görüntülemeler dahil).
 *
 * Kayıt işlemle aynı veritabanı işleminde yazılır. Uygulama rolü bu tabloyu
 * güncelleyemez ve silemez; satır düzeyi güvenlik yalnızca yöneticinin
 * kendi adına kayıt eklemesine izin verir.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';

export const PLATFORM_ACTIONS = {
  'hq.activated': 'HQ sahibi doğrulandı ve ekip erişimi ayrıldı',
  'hq.deactivated': 'HQ ve Team kapatıldı, önceki yönetim adresine dönüldü',
  'market.rollout.view': 'Ürün açıklamasının şube dağıtımı görüntülendi',
  'market.rollout.change': 'Şubedeki ürün açıklamasının sürümü değiştirildi',
  'channels.profiles': 'Gönderim profilleri görüntülendi',
  'channels.snapshot': 'Gönderim profili kaydedildi',
  'channels.activate': 'Gönderim profili etkinleştirildi',
  'channels.remove': 'Gönderim profili silindi',
  'market.studio.view': 'Ürün dosyaları görüntülendi',
  'market.studio.save': 'Ürün taslağı kaydedildi',
  'market.studio.test': 'Ürün dosyaları sınandı',
  'market.studio.publish': 'Ürün dosya sürümü onaylandı',
  'market.studio.restore': 'Geçmiş sürümden taslak oluşturuldu',
  'settings.viewed': 'Platform çalışma ayarları görüntülendi',
  'settings.updated': 'Platform çalışma ayarları değiştirildi',
  'support.mail_viewed': 'Destek postası ayarları görüntülendi',
  'support.mail_saved': 'Destek postası ayarları değiştirildi',
  'market.billing_viewed': 'Satıcı bilgileri ve tahsilat durumu görüntülendi',
  'market.billing_updated': 'Satıcı bilgileri veya abonelik alımı ayarları değiştirildi',
  'channels.viewed': 'İletişim ayarları görüntülendi',
  'channels.saved': 'İletişim ayarları güncellendi',
  'channels.test': 'Deneme gönderimi istendi',
  'channels.result': 'Deneme gönderimi sonuçlandı',
  'channels.phone_verification': 'Kayıtta SMS doğrulaması değiştirildi',
  'diagnostics.viewed': 'Sistem tanılama kayıtları görüntülendi',
  'diagnostics.started': 'Hesap için süreli hata ayıklama başladı',
  'diagnostics.stopped': 'Hesap için hata ayıklama durduruldu',
  'market.viewed': 'Market kataloğu ve fiyat tarifesi görüntülendi',
  'market.published': 'Market fiyatları ve satış izinleri yayımlandı',
  'franchise.viewed': 'Franchise kuralları görüntülendi',
  'franchise.updated': 'Franchise kuralı firma yöneticisi tarafından değiştirildi',
  'coupon.listed': 'Abonelik indirim kodları görüntülendi',
  'coupon.created': 'Abonelik indirim kodu oluşturuldu',
  'coupon.disabled': 'Abonelik indirim kodu kapatıldı',
  'delivery.listed': 'Şubelerin uzaktan ayar izinleri görüntülendi',
  'delivery.updated': 'Paket servis ayarları şubenin izniyle güncellendi',
  'staff.listed': 'Şirket personeli listelendi',
  'staff.created': 'Şirket personeli eklendi',
  'staff.updated': 'Personel erişimi güncellendi ve yönetim oturumları sonlandırıldı',
  'session.started': 'Yönetici oturumu açıldı (2FA)',
  'session.denied': 'Yönetici oturumu reddedildi (yanlış kod)',
  '2fa.setup_started': '2FA kurulumu başlatıldı',
  '2fa.enabled': '2FA açıldı',
  'pos_health.viewed': 'Şubelerin kasa ve cihaz sağlık bilgileri görüntülendi',
  'pos_rollout.viewed': 'Kasa yayın durumu görüntülendi',
  'pos_rollout.terminals': 'Kasa sürümleri görüntülendi',
  'pos_rollout.updated': 'Kasa özelliklerinin yayın kapsamı güncellendi',
  'ai.credits_viewed': 'Yapay zekâ kredi özeti görüntülendi',
  'ai.credits_granted': 'Hesaba ek yapay zekâ kredisi yüklendi',
  'ai.viewed': 'Kurulum asistanı ayarları görüntülendi',
  'ai.saved': 'Kurulum asistanı ayarları değişti',
  'ai.removed': 'Kurulum asistanı devre dışı bırakıldı',
  'ai.models_listed': 'Yapay zekâ model listesi sorgulandı',
  'ai.tested': 'Model erişimi denemesi başlatıldı',
  'ai.probe_result': 'Model erişimi denemesi sonuçlandı',
  'overview.viewed': 'Özet görüntülendi',
  'accounts.listed': 'Hesap listesi görüntülendi',
  'account.viewed': 'Hesap ayrıntısı görüntülendi',
  'payments.listed': 'Ödemeler görüntülendi',
  'invoices.listed': 'Faturalar görüntülendi',
  'notices.listed': 'E-posta hataları görüntülendi',
  'audit.listed': 'Platform işlem kaydı görüntülendi',
  'account.audit_trail_viewed': 'Müşterinin kendi işlem geçmişi görüntülendi',
  'account.trial_extended': 'Deneme süresi uzatıldı',
  'account.free_listed': 'Ücretsiz süreler görüntülendi',
  'account.free_granted': 'Ücretsiz süre tanımlandı',
  'account.free_revoked': 'Ücretsiz süre geri alındı',
  'account.suspended': 'Hesap askıya alındı',
  'account.business_model_changed': 'Hesabın işletme türü değiştirildi',
  'account.restored': 'Hesap askıdan çıkarıldı',
  'notice.resent': 'E-posta yeniden gönderime alındı',
  'invoice.retried': 'Fatura yeniden denemeye alındı',
  'invoice.marked_issued': 'Fatura elle kesildi olarak işaretlendi',
  'payment.settled': 'Bekleyen ödeme elle sonuçlandırıldı',
  'view.denied': 'Destek kodu kabul edilmedi',
  'view.started': 'Salt okunur görüntüleme başladı',
  'view.ended': 'Salt okunur görüntüleme bitti',
  'view.request': 'Görüntüleme sırasında sayfa açıldı',
  // Destek kutusu (54. aşama)
  'support.listed': 'Destek talepleri görüntülendi',
  'support.viewed': 'Destek talebi görüntülendi',
  'support.replied': 'Destek talebi yanıtlandı',
  'feedback.listed': 'Öneri kutusu görüntülendi',
  'feedback.status_changed': 'Önerinin durumu değişti',
  'support.status_changed': 'Destek talebinin durumu değişti',
  'support.attachment_viewed': 'Destek talebinin eki açıldı',
  // Yenilikler (51. aşama)
  'release_note.created': 'Yenilik taslağı oluşturuldu',
  'release_note.updated': 'Yenilik düzenlendi',
  'release_note.published': 'Yenilik yayımlandı',
  'release_note.unpublished': 'Yenilik taslağa alındı',
  'release_note.archived': 'Yenilik arşivlendi',
  'release_note.restored': 'Yenilik arşivden çıkarıldı',
  'release_note.deleted': 'Yenilik taslağı silindi',
  'release_note.notified': 'Yenilik bildirimi hesaplara gönderildi',
  // İndirme merkezi
  'download.created': 'İndirme merkezine sürüm taslağı eklendi',
  'download.updated': 'İndirme merkezi sürüm bilgisi düzenlendi',
  'download.file_uploaded': 'İndirme merkezine sürüm dosyası yüklendi',
  'download.published': 'İndirme merkezinde sürüm yayımlandı',
  'download.withdrawn': 'İndirme merkezinde sürüm geri çekildi',
  'download.deleted': 'İndirme merkezinden sürüm taslağı silindi',
  // Sunucudaki scripts/platform-admin.js komutları
  'cli.admin_added': 'Sunucudan yönetici eklendi',
  'cli.admin_created': 'Sunucudan işletmesiz yönetici açıldı',
  'cli.password_link': 'Sunucudan parola belirleme bağlantısı üretildi',
  'cli.admin_removed': 'Sunucudan yönetici kaldırıldı',
  'cli.2fa_reset': 'Sunucudan 2FA sıfırlandı',
} as const;

export type PlatformAction = keyof typeof PLATFORM_ACTIONS;

export interface PlatformAuditEntry {
  action: PlatformAction;
  accountId?: string | null;
  targetType?: string;
  targetId?: string | null;
  reason?: string | null;
  meta?: Record<string, unknown>;
}

export async function platformAudit(tx: Tx, actorUserId: string, entry: PlatformAuditEntry) {
  const req = currentRequestMeta();
  await tx.platformAuditLog.create({
    data: {
      actorUserId,
      action: entry.action,
      accountId: entry.accountId ?? null,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      reason: entry.reason ?? null,
      meta: (entry.meta ?? {}) as Prisma.InputJsonValue,
      ip: req.ip ?? null,
      userAgent: req.userAgent ? req.userAgent.slice(0, 300) : null,
    },
  });
}
