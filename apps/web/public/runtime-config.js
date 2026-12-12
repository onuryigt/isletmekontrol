// Geliştirme ayarı. Üretimde bu dosyayı sunucu (deploy/Caddyfile) kendi
// ortam değişkenlerinden üretir: WEB_SENTRY_DSN boşsa hata takibi kapalı.
window.__APP_ERROR_DSN__ = '';
window.__APP_RELEASE__ = 'gelistirme';
window.__APP_ENV__ = 'development';
