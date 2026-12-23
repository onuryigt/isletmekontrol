/* Ana adreste /sw.js yerine bu verilir (kurallar.caddy). Uygulamanın hizmet çalışanı olduğu gibi yüklenir,
   ama yalnız uygulamanın kendi yollarına karışır. Yoksa bağlantı kopunca tanıtım sayfalarının yerine
   uygulamanın saklı kopyası, yani eski tanıtım sayfası açılırdı. */
const UYGULAMA = @@UYGULAMA@@;
self.addEventListener('fetch', (event) => {
  const yol = new URL(event.request.url).pathname;
  if (event.request.mode === 'navigate' && !UYGULAMA.some((u) => yol === u || yol.startsWith(u + '/'))) event.stopImmediatePropagation();
});
importScripts('/sw.js?asil=1');
