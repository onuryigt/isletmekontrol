/*
 * Hizmet çalışanı (service worker): personel mobil web görünümü ana ekrana
 * eklendiğinde uygulama gibi açılsın ve bağlantı koptuğunda kabuk yüklensin.
 *
 * Kurallar:
 * - /api isteklerine HİÇ dokunulmaz (veri her zaman canlı, önbellekte kişisel veri tutulmaz;
 *   satış ekranının çevrimdışı verisi IndexedDB'de, bkz. docs/pos-cevrimdisi.md).
 * - Sayfa geçişleri önce ağdan, ağ yoksa önbellekteki index.html'den (/satis dahil).
 * - /assets altındaki dosyalar adında özet taşır; önbellekten, yoksa ağdan.
 * - POS-10a: kurulumda ve her başarılı sayfa açılışında index.html'in bağladığı
 *   varlıklar ve satış ekranının (/satis) tembel yüklenen parçası ile onun
 *   bağımlılıkları önceden önbelleğe alınır: internet yokken /satis açılabilsin.
 */
const VERSION = 'v2';
const SHELL = `shell-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const RESERVE = 'pos-reserve-v1';
const PRECACHE = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon.svg'];
/** Satış ekranının tembel parçaları (Vite: `assets/PosScreenPage-<özet>.js`). */
const SALE_CHUNK = /(?:assets\/|\.\/)(PosScreenPage-[\w-]+\.js)/g;
/** Vite, satışın ve ortak bileşenlerin stilini JS import yerine bağımlılık listesine koyar. */
const SALE_STYLE = /["'](?:assets\/|\.\/)((?:PosScreenPage|shared)-[\w-]+\.css)["']/g;
/** Bir parçanın durağan içe aktarımları (`from"./x.js"`, `import"./x.js"`). */
const STATIC_IMPORT = /(?:from|import)\s*["']\.\/([\w.-]+\.(?:js|css))["']/g;
/** index.html'deki /assets bağlantıları. */
const HTML_ASSET = /(?:src|href)=["'](\/assets\/[\w./-]+\.(?:js|css))["']/g;
const MAX_FILES = 300;

function matches(re, text) {
  const out = [];
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) out.push(m[1]);
  return out;
}

/** index.html + bağladığı varlıklar + satış ekranı parçaları (ve bağımlılıkları) önbelleğe. */
let pendingCache = Promise.resolve();
function precacheApp(htmlResponse) {
  pendingCache = pendingCache.catch(() => undefined).then(() => cacheVersion(htmlResponse));
  return pendingCache;
}

async function cacheVersion(htmlResponse) {
  const res = htmlResponse || (await fetch('/index.html', { cache: 'no-cache' }));
  if (!res || !res.ok) return;
  const html = await res.clone().text();
  const shell = await caches.open(SHELL);
  // Yalnız tüm bağımlılıklar hazır olduğunda son çalışan sürümü değiştir.
  let complete = true;
  const reserve = await caches.open(RESERVE);
  const assets = await caches.open(ASSETS);
  const queue = matches(HTML_ASSET, html);
  const seen = new Set();
  while (queue.length && seen.size < MAX_FILES) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    let hit = await assets.match(url);
    if (!hit) {
      try {
        const r = await fetch(url);
        if (!r.ok || r.headers.get('content-type')?.includes('text/html')) { complete = false; continue; }
        await assets.put(url, r.clone());
        hit = r;
      } catch {
        complete = false;
        continue;
      }
    }
    if (!(await reserve.match(url))) await reserve.put(url, hit.clone());
    if (!url.endsWith('.js')) continue;
    const text = await hit.text();
    for (const name of matches(STATIC_IMPORT, text)) queue.push(`/assets/${name}`);
    for (const name of matches(SALE_STYLE, text)) queue.push(`/assets/${name}`);
    for (const name of matches(SALE_CHUNK, text)) queue.push(`/assets/${name}`);
  }
  if (!complete || queue.length || !seen.size) return;
  await reserve.put('/index.html', res.clone());
  await shell.put('/index.html', res.clone());
  for (const key of await reserve.keys()) {
    const path = new URL(key.url).pathname;
    if (path.startsWith('/assets/') && !seen.has(path)) await reserve.delete(key);
  }
}

async function offlinePage() {
  try {
    const hit = await caches.match('/index.html');
    if (hit) return hit;
  } catch { /* Geçici depoda önbellek tümüyle kapanabilir. */ }
  return new Response('<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Satış ekranı</title><h1>Bağlantı gerekli</h1><p>Bu cihazda satış ekranının yerel kopyası bulunamadı. İnternet gelince yeniden deneyin.</p><a href="">Yeniden dene</a></html>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' }, status: 503 });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(PRECACHE))
      .then(() => precacheApp().catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('shell-') || k.startsWith('assets-')) && k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Yeni sürüm yayınlandıysa varlıklar arka planda tazelenir.
          if (res.ok) event.waitUntil(precacheApp(res.clone()).catch(() => undefined));
          return res.status >= 500 && url.pathname.startsWith('/satis') ? offlinePage() : res;
        })
        .catch(offlinePage),
    );
    return;
  }

  // PIN ekranındaki varsayılan simge kesikken de açılsın. İşletmeye
  // ait görseller ve parametreli istekler bu listeye dahil değil.
  if (!url.search && url.pathname.startsWith('/icons/') && PRECACHE.includes(url.pathname)) {
    event.respondWith(
      caches.open(SHELL).then(cache => cache.match(req)).catch(() => undefined)
        .then(hit => hit || fetch(req)),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).catch(() => undefined).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(ASSETS).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});

// Açma adresi yalnız hesap ve talep kimliğinden kurulur. Bildirimdeki
// serbest bağlantıyı izleme, arka planda karar verme.
const approvalOpens = new Map();
const approvalPath = '/panel/satis-ekrani/onaylar';
const approvalUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Açık ekrana yalnız tür ve kimlikler gider. Ön plandaki uyarı, kullanıcının
// incelediği talebi değiştirmez. Cihaz kaydı ve iletim sağlayıcıya aittir.
self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  const data = payload?.data ?? payload;
  if (!approvalUuid.test(data?.accountId)) return;
  const approval = data.kind === 'POS_APPROVAL';
  if (approval ? !approvalUuid.test(data.id) :
      !['POS_DRAWER_OPEN', 'POS_DELIVERY', 'SALES_SUSPICIOUS'].includes(data.kind) || !approvalUuid.test(data.userId)) return;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window' });
    for (const tab of tabs) {
      if (new URL(tab.url).pathname !== approvalPath || tab.visibilityState !== 'visible') continue;
      tab.postMessage({ kind: data.kind, accountId: data.accountId, ...(approval ? { id: data.id, refreshOnly: true } : { userId: data.userId }) });
    }
  })());
});

self.addEventListener('notificationclick', event => {
  const data = event.notification.data;
  if (data?.kind !== 'POS_APPROVAL' || !approvalUuid.test(data.id) || !approvalUuid.test(data.accountId)) return;
  event.notification.close();
  const key = data.accountId + '/' + data.id;
  const now = Date.now();
  for (const [id, at] of approvalOpens) if (now - at >= 3000) approvalOpens.delete(id);
  if (approvalOpens.has(key)) return;
  approvalOpens.set(key, now);
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window' });
    const tab = tabs.find(client => new URL(client.url).pathname === approvalPath);
    if (tab) {
      tab.postMessage({ kind: data.kind, id: data.id, accountId: data.accountId });
      await tab.focus();
    } else {
      await self.clients.openWindow(approvalPath + '?id=' + data.id + '&hesap=' + data.accountId);
    }
  })());
});
