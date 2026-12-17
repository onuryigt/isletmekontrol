const button = document.querySelector('#install')
const help = document.querySelector('#install-help')
const state = document.querySelector('#cache-state')
const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const safari = /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent)
const steps = appleMobile ? [
  'Bu sayfayı Safari’de açın ve Paylaş simgesine dokunun.',
  'Ana Ekrana Ekle’yi seçin. Gerekirse menüyü aşağı kaydırın.',
  'Varsa Web Uygulaması Olarak Aç seçeneğini etkinleştirin, ardından Ekle’ye dokunun.'
] : safari ? [
  'Safari’de Dosya menüsünden Dock’a Ekle’yi seçin.',
  'Ekle’yi seçip kasayı Dock’tan açın. Bu seçenek macOS Sonoma ve sonrasında bulunur.'
] : /Android/.test(navigator.userAgent) ? [
  'Chrome’da sağ üstteki üç nokta menüsünü açın.',
  'Ana ekrana ekle’yi seçin ve Uygulamayı yükle’ye dokunun.'
] : [
  'Chrome veya Edge’de adres çubuğundaki yükleme simgesini seçin.',
  'Simge görünmüyorsa tarayıcı menüsünden bu sayfayı uygulama olarak yükleme seçeneğini arayın.'
]
for (const step of steps) {
  const li = document.createElement('li')
  li.textContent = step
  document.querySelector('#steps').append(li)
}
let promptEvent
button.hidden = !!navigator.standalone || matchMedia('(display-mode: standalone)').matches
window.addEventListener('beforeinstallprompt', e => {e.preventDefault(); promptEvent = e})
window.addEventListener('appinstalled', () => {button.hidden = true; promptEvent = null})
button.onclick = async () => {
  if (promptEvent) {
    const request = promptEvent
    promptEvent = null
    try { await request.prompt(); return } catch {}
  }
  help.showModal()
}
document.querySelector('#close-help').onclick = () => help.close()
state.textContent = 'Çevrimdışı kullanım için bağlantıyı açık tutun.'
if (location.hostname!=='kasa.invalid' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/kasa-sw.js').then(reg => {
    const check = () => {
      if (reg.active) state.textContent = 'Kasa bu cihazda çevrimdışı açılmaya hazır.'
      else if (!reg.installing && !reg.waiting) state.textContent = 'Kasayı açmak için internet bağlantısı gerekiyor.'
    }
    reg.installing?.addEventListener('statechange',check)
    check()
    navigator.serviceWorker.ready.then(check)
  }).catch(()=>{state.textContent = 'Çevrimdışı hazırlık tamamlanamadı. İnternet bağlantınızı kontrol edin.'})
} else state.textContent = 'Bu tarayıcıda çevrimdışı açılış desteklenmiyor.'
