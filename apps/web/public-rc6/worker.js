// Build inserts the content hash and a closed list of static files.
const cacheName = 'rc6-demo-' + VERSION
const paths = new Set(FILES)
const screens = new Set(['/','/satis','/satis/paket','/m/kurye'])
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    // Reuse the page's immutable build assets instead of transferring them twice on install.
    FILES.map(path=>new Request(path,{
      cache:/^\/assets\/.+-[a-zA-Z0-9_-]{8}\.\w+$/.test(path)?'force-cache':'reload',
      credentials:'omit',
    }))
  )).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil((async()=>{
    for(const name of await caches.keys()){
      if(name.startsWith('rc6-demo-') && name !== cacheName) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if(event.request.method !== 'GET' || url.origin !== self.location.origin) return
  const screen = event.request.mode === 'navigate' && screens.has(url.pathname.replace(/\/$/,'') || '/')
  const file = screen ? '/' : url.pathname
  if(!paths.has(file)) return
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(file)) || fetch(event.request)
  ))
})
