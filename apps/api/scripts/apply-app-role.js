/**
 * Migration sonrası, uygulamanın çalışırken kullandığı veritabanı rolüne
 * tablo yetkilerini verir.
 *
 * Neden ayrı rol: migration'ları çalıştıran rol tabloların sahibidir ve
 * genelde süper kullanıcıdır; süper kullanıcılar satır düzeyi güvenliğe
 * takılmaz. Uygulama bu yüzden yetkisi kısıtlı ayrı bir rolle bağlanır.
 *
 * Rolün kendisi ortam kurulurken bir kez oluşturulur:
 *   CREATE ROLE isletme_app LOGIN PASSWORD '...' NOSUPERUSER NOBYPASSRLS;
 *
 * Kullanım: DATABASE_URL=<sahip rol> APP_DB_ROLE=isletme_app node scripts/apply-app-role.js
 */
const { PrismaClient } = require('@prisma/client');

async function applyAppRole(databaseUrl, role) {
  if (!/^[a-z_][a-z0-9_]*$/.test(role)) {
    throw new Error(`Geçersiz rol adı: ${role}`);
  }
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const r = `"${role}"`;
    const statements = [
      `GRANT USAGE ON SCHEMA public TO ${r}`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${r}`,
      `REVOKE INSERT, DELETE, TRUNCATE ON TABLE "platform_operating_settings" FROM ${r}`,
      `REVOKE INSERT, DELETE, TRUNCATE ON TABLE "platform_market_tariff" FROM ${r}`,
      `REVOKE DELETE, TRUNCATE, UPDATE ON TABLE "platform_product_rollouts" FROM ${r}`,
      `GRANT UPDATE (revision,active_revision,previous_revision,description,previous_description,updated_at) ON TABLE "platform_product_rollouts" TO ${r}`,
      `REVOKE DELETE, TRUNCATE, UPDATE ON TABLE "platform_product_snapshots", "platform_product_runs" FROM ${r}`,
      `REVOKE INSERT, DELETE, TRUNCATE ON TABLE "platform_billing_config" FROM ${r}`,
      `GRANT EXECUTE ON FUNCTION market_billing_defaults() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION market_renewal_shapes() TO ${r}`,
      `REVOKE UPDATE, TRUNCATE ON TABLE "platform_channel_profiles" FROM ${r}`,
      `REVOKE INSERT, DELETE, TRUNCATE ON TABLE "platform_channels" FROM ${r}`,
      `REVOKE INSERT, DELETE, TRUNCATE ON TABLE "platform_support_mail" FROM ${r}`,
      `REVOKE DELETE, TRUNCATE, UPDATE ON TABLE "market_installations" FROM ${r}`,
      `GRANT UPDATE (version, previous_version, enabled, revision, updated_at) ON TABLE "market_installations" TO ${r}`,
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "open_api_keys" FROM ${r}`,
      `GRANT UPDATE (revoked_at) ON TABLE "open_api_keys" TO ${r}`,
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "billing_coupons" FROM ${r}`,
      `GRANT UPDATE(disabled_at) ON TABLE "billing_coupons" TO ${r}`,
      `GRANT EXECUTE ON FUNCTION billing_coupon_lookup(text) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_account_free_until(uuid[]) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION open_api_resolve(text) TO ${r}`,
      `REVOKE DELETE, TRUNCATE, UPDATE ON TABLE "franchise_module_requests" FROM ${r}`,
      `GRANT UPDATE (status,decision_note,decided_by,decided_at) ON TABLE "franchise_module_requests" TO ${r}`,
      `REVOKE DELETE, TRUNCATE, UPDATE ON TABLE "franchise_module_rules" FROM ${r}`,
      `GRANT UPDATE (payer, approval_required, allowed, mandatory, revision, updated_at) ON TABLE "franchise_module_rules" TO ${r}`,
      `REVOKE ALL ON TABLE "_prisma_migrations" FROM ${r}`,
      `GRANT EXECUTE ON FUNCTION app_current_account_id(), app_current_user_id() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION billing_due_account_ids(timestamp, timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION billing_stuck_payments(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION account_deletion_due_ids(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION sales_api_key_resolve(text) TO ${r}`,
      // Hugin Cloud Link cihaz anahtarı (docs/pos-yazarkasa.md).
      `GRANT EXECUTE ON FUNCTION pos_fiscal_cloud_key_resolve(text) TO ${r}`,
      // 52. aşama: kasa anahtarı ret kaydı, veri API'si anahtarı ve kayıt temizliği.
      `GRANT EXECUTE ON FUNCTION sales_api_key_lookup(text), api_key_resolve(text), api_logs_prune(timestamp) TO ${r}`,
      // Dış olay bildirimi: sırası gelen alıcılar ve 30 günlük kayıt temizliği.
      `GRANT EXECUTE ON FUNCTION webhook_due_endpoints(timestamp, integer), webhook_deliveries_prune(timestamp), api_write_requests_prune(timestamp) TO ${r}`,
      // Menü değişikliği bildirimi ve zamanı gelen fiyatların uygulanması.
      `GRANT EXECUTE ON FUNCTION pos_menu_changes_due(timestamp, timestamp, integer), pos_due_price_businesses(timestamp, integer) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION pos_auto_rate_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION kiosk_pairing_resolve(text), kiosk_device_resolve(text) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION sales_target_alert_account_ids() TO ${r}`,
      // u-rapor-isletme: aylık ciro bütçesi sapma kontrolü.
      `GRANT EXECUTE ON FUNCTION revenue_budget_account_ids(integer, integer) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION stock_lot_expiry_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION pos_hub_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION pos_delivery_due_accounts() TO ${r}`,
      // Şikâyet süre aşımı devri zamanlayıcısı (qr2).
      `GRANT EXECUTE ON FUNCTION pos_complaint_due_accounts() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION pos_marketplace_due(), pos_channel_requests_prune(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION pos_fiscal_due_accounts() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION notification_outbox_due_account_ids(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION assistant_brief_due_account_ids(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION assistant_monthly_due_account_ids(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION billing_job_account_ids(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION shift_request_open_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION task_recurrence_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION fixed_shift_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION ack_document_account_ids() TO ${r}`,
      // Belge okundu onayı kayıtları (45. aşama) yalnızca eklenir ve okunur.
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "ack_document_confirmations" FROM ${r}`,
      `GRANT EXECUTE ON FUNCTION personnel_document_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION branch_document_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION product_launch_due_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION probation_due_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION finance_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION open_break_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION scheduled_notice_account_ids(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION inspection_schedule_account_ids() TO ${r}`,
      // u-personel: eğitim oturumu hatırlatmasının hesap listesi.
      `GRANT EXECUTE ON FUNCTION training_reminder_account_ids(timestamp, timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION ai_connection_resolve(text) TO ${r}`,
      // qr2: özel menü adresi çözümü.
      `GRANT EXECUTE ON FUNCTION pos_qr_slug_resolve(text), pos_qr_slug_foreign(text) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION weekly_summary_account_ids() TO ${r}`,
      // Stok hareket defteri (49. aşama) yalnızca eklenir ve okunur; düzeltme ters hareketle yapılır.
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "stock_movements" FROM ${r}`,
      // Parti payları (Kardo üstünlük turu, stok) yalnızca eklenir ve okunur.
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "stock_lot_allocations" FROM ${r}`,
      // Üretim (ikinci tur): iş emri olayları yalnızca eklenir ve okunur.
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "production_work_order_events" FROM ${r}`,
      // rapor3: kişinin rapor kısayolları ve şube royalty oranları (yukarıdaki genel izin de kapsar; açıkça yazıldı).
      `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "report_shortcuts", "branch_royalty_rates" TO ${r}`,
      // rapor3: rapor dosyaları kuyruğu ve abonelik zamanlayıcısı; teslim kaydı yalnızca eklenir ve okunur.
      `GRANT EXECUTE ON FUNCTION report_job_account_ids(timestamp) TO ${r}`,
      // Arka planda hazırlanan asistan yanıtları: zamanlayıcı yalnız hesap kimliklerini görür.
      `GRANT EXECUTE ON FUNCTION ai_run_account_ids() TO ${r}`,
      // Merkez ofis: dönem sonu taslakları için yalnız ücret kalemi olan hesaplar görülür.
      `GRANT EXECUTE ON FUNCTION franchise_fee_account_ids() TO ${r}`,
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "report_deliveries" FROM ${r}`,
      // 54. aşama: destek yazışması yalnızca eklenir ve okunur. Güvenlik olayları
      // değiştirilemez; yalnızca kişi kendi hesabını silince (KVKK) silinir.
      `REVOKE UPDATE, TRUNCATE ON TABLE "user_security_events" FROM ${r}`,
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "support_messages" FROM ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_support_tickets(text, text, int, int), platform_support_ticket_account(uuid) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION support_ticket_account(uuid) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_product_feedback(text, text, text, int, int), platform_product_feedback_account(uuid) TO ${r}`,
      // İşlem kaydı yalnızca eklenir ve okunur: uygulama değiştiremez, silemez.
      // (Hesap silinince kayıtlar veritabanının kendi zincirleme silmesiyle gider.)
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "audit_logs" FROM ${r}`,
      // Doğrudan yetki yazılamaz. Personel değişikliği yalnızca ADMIN denetimli fonksiyondan geçer.
      `GRANT EXECUTE ON FUNCTION platform_staff_list(), platform_staff_save(text, uuid, text, boolean) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION onboarding_ai_prices(), onboarding_ai_config(uuid) TO ${r}`,
      // k4-sadakat (5): sürücü panelde mühürlü platform anahtarını okur.
      `GRANT EXECUTE ON FUNCTION platform_ai_key_sealed() TO ${r}`,
      `REVOKE INSERT, DELETE, TRUNCATE ON TABLE "platform_ai_settings" FROM ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_is_admin(), platform_require_admin() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION release_note_account_ids() TO ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_accounts(text, text, timestamp, int, int) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_account_names(uuid[]) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_account_models(uuid[]) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_payments(text, int, int), platform_invoices(text, int, int), platform_failed_notices(text, int, int) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION pos_rollout_for_account(), platform_pos_reports(), platform_pos_readiness(integer), platform_pos_pilots_valid(uuid[]) TO ${r}`,
      `REVOKE INSERT, DELETE, TRUNCATE ON TABLE "platform_pos_rollout" FROM ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_overview(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION support_access_owner(), support_access_resolve(text), support_access_consume(text), support_access_sessions(boolean) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION platform_view_session_check(uuid) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION support_access_consume_scoped(text), platform_view_session_check_scoped(uuid), support_access_session_scopes() TO ${r}`,
      `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "platform_hq_owner" FROM ${r}`,
      `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "platform_admins" FROM ${r}`,
      `GRANT UPDATE ("totp_secret", "totp_pending_secret", "totp_enabled_at", "totp_last_step", "last_session_at", "updated_at") ON TABLE "platform_admins" TO ${r}`,
      // Platform işlem kaydı da yalnızca eklenir.
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "platform_audit_logs" FROM ${r}`,
      `REVOKE DELETE, TRUNCATE ON TABLE "platform_view_sessions" FROM ${r}`,
      // POS-1: satış terminali çözümü; adisyon olay günlüğü yalnızca eklenir ve okunur.
      `GRANT EXECUTE ON FUNCTION pos_approval_due_accounts(timestamp) TO ${r}`,
      `GRANT EXECUTE ON FUNCTION pos_terminal_pairing_resolve(text), pos_terminal_resolve(text), pos_caller_resolve(text, boolean) TO ${r}`,
      `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "pos_ticket_events" FROM ${r}`,
      // POS-6: numaratör TV ekranı gizli anahtarla (hesap seçilmeden) çözülür.
      `GRANT EXECUTE ON FUNCTION pos_board_resolve(text), pos_print_queue_account_ids() TO ${r}`,
      // Kurumsal yemek: tablolar genel GRANT ile açık; kullanım kaydı silinmez (geri alma cari hareketinde).
      `GRANT SELECT, INSERT, UPDATE ON TABLE "corporate_companies", "corporate_employees", "corporate_meal_usages" TO ${r}`,
      `REVOKE DELETE, TRUNCATE ON TABLE "corporate_meal_usages" FROM ${r}`,
      // Muhasebe aktarımı: zamanlayıcı yalnız otomatik aktarımı açık hesapları görür; günlük ve aktarım kaydı silinmez.
      `GRANT EXECUTE ON FUNCTION pos_accounting_due_accounts() TO ${r}`,
      `REVOKE DELETE, TRUNCATE ON TABLE "pos_accounting_runs", "pos_accounting_transfers" FROM ${r}`,
      // Müşteri uygulaması: zamanlayıcı yalnız kuyrukta kampanyası, etkin otomatik kuralı ya da süresi dolmuş hediye kodu olan hesapları görür.
      `GRANT EXECUTE ON FUNCTION mobile_due_accounts() TO ${r}`,
      // u-muhasebe: KDV oranı değişikliği zamanlayıcısı yalnız günü gelmiş değişikliği olan hesapları görür.
      `GRANT EXECUTE ON FUNCTION pos_tax_change_due_accounts(date) TO ${r}`,
      // Menü: tükendi işaretinin kendiliğinden açılması; zamanlayıcı yalnız açılma zamanı gelmiş hesapları görür.
      `GRANT EXECUTE ON FUNCTION pos_stock_out_reopen_account_ids() TO ${r}`,
      // Açık kalan kasa uyarısı: yalnız hesap kimlikleri.
      `GRANT EXECUTE ON FUNCTION pos_open_till_account_ids() TO ${r}`,
      // İş günü bitince açık kalan adisyon bildirimi: yalnız hesap kimlikleri.
      `GRANT EXECUTE ON FUNCTION pos_open_ticket_account_ids(timestamp) TO ${r}`,
      // Rezervasyon e-postaları: yalnız haberi ya da silinme zamanı gelmiş kayıtların kimlikleri.
      `GRANT EXECUTE ON FUNCTION pos_reservation_mail_due(timestamp) TO ${r}`,
      // Kasada biriken nakit uyarısı: yalnız hesap kimlikleri.
      `GRANT EXECUTE ON FUNCTION pos_till_cash_account_ids() TO ${r}`,
      // Eski sürümün kapattığı iş günlerinin satırını tamamlar (docs/pos-8.md "Kasa ve gün").
      `GRANT EXECUTE ON FUNCTION pos_drawer_days_backfill() TO ${r}`,
      // k4-sadakat: doğum günü kutlaması zamanlayıcısı yalnız kutlaması açık programı olan hesapları görür.
      `GRANT EXECUTE ON FUNCTION loyalty_birthday_due_accounts() TO ${r}`,
    ];
    for (const sql of statements) await db.$executeRawUnsafe(sql);
  } finally {
    await db.$disconnect();
  }
}

module.exports = { applyAppRole };

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  const role = process.env.APP_DB_ROLE || 'isletme_app';
  if (!url) {
    console.error('DATABASE_URL gerekli');
    process.exit(1);
  }
  applyAppRole(url, role)
    .then(() => console.log(`Yetkiler verildi: ${role}`))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
