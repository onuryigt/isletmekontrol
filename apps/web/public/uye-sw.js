/*
 * Müşteri uygulamasının hizmet çalışanı (kapsam: /uye). Yalnız tarayıcı
 * bildirimini gösterir ve tıklanınca uygulamayı açar; önbelleğe veri almaz.
 * Açılma, imzalı belirteçle sunucuya bildirilir (gönderim kaydındaki "açıldı").
 */
/** API kökü kayıt adresinden gelir (`/uye-sw.js?api=...`); yoksa aynı sitede /api. */
const API = (() => {
  const raw = new URL(self.location.href).searchParams.get('api') || '/api';
  try {
    const u = new URL(raw, self.location.origin);
    return u.protocol === 'https:' || u.origin === self.location.origin ? u.href.replace(/\/$/, '') : '/api';
  } catch {
    return '/api';
  }
})();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

function safeUrl(raw) {
  try {
    const u = new URL(raw || '/uye', self.location.origin);
    return u.origin === self.location.origin || u.protocol === 'https:' ? u.href : self.location.origin + '/uye';
  } catch {
    return self.location.origin + '/uye';
  }
}

/** Bildirim görseli: kendi dosyamız ya da https adresi; başkası gösterilmez. */
function safeImage(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const u = new URL(raw, self.location.origin);
    return u.origin === self.location.origin || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

self.addEventListener('push', event => {
  let data;
  try { data = event.data ? event.data.json() : null; } catch { return; }
  if (!data || data.kind !== 'MOBILE_APP' || typeof data.title !== 'string') return;
  const image = safeImage(data.image);
  event.waitUntil(self.registration.showNotification(data.title.slice(0, 80), {
    body: typeof data.body === 'string' ? data.body.slice(0, 240) : '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    ...(image ? { image } : {}),
    data: { url: safeUrl(data.url), open: typeof data.open === 'string' ? data.open : '' },
  }));
});

self.addEventListener('notificationclick', event => {
  const data = event.notification.data || {};
  event.notification.close();
  event.waitUntil((async () => {
    if (data.open) {
      try {
        await fetch(API + '/mobile-app/push/opened', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: data.open }) });
      } catch { /* çevrimdışı: sayılmaz */ }
    }
    const tabs = await self.clients.matchAll({ type: 'window' });
    const tab = tabs.find(c => new URL(c.url).pathname.startsWith('/uye'));
    if (tab) { await tab.focus(); return; }
    await self.clients.openWindow(data.url || '/uye');
  })());
});
