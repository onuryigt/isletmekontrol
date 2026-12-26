/**
 * Ekran etiketleri tek yerde. Metinler docs/pos-cevrimdisi.md sözleşmesinden
 * ve mevcut POS ekranlarından (PairScreen, PinScreen, TopBar, CatalogPane,
 * TicketPanel, FloorScreen, StatusScreens) alınmıştır. Arayüz değişince
 * yalnız burası güncellenir.
 */
export const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const TEXT = {
  // Eşleme / PIN / durum ekranları
  pairCode: 'Eşleme kodu',
  pairSubmit: 'Eşle',
  whoSells: 'Kim satış yapıyor?',
  pinPad: 'PIN tuş takımı',
  pinBack: 'Personel seçimine dön',
  lock: 'Ekranı kilitle',
  openFailed: 'Satış ekranı açılamadı',
  unpair: 'Eşlemeyi kaldır',
  // Satış ekranı
  products: 'Ürünler',
  lines: 'Kalemler',
  ticketPanel: 'Adisyon',
  quickSale: 'Hızlı satış',
  floor: 'Masa planı',
  tables: 'Masalar',
  // Bağlantı (POS-10a)
  online: 'Çevrimiçi',
  weak: 'Bağlantı zayıf',
  offline: 'Çevrimdışı',
  queued: 'Kuyrukta',
  queuedCount: /Kuyrukta \d+ işlem/,
  connPanel: 'Bağlantı',
  sendNow: 'Şimdi gönder',
  testMode: 'Çevrimdışını dene',
  needsInternet: 'İnternet gerekli',
  syncLog: 'Eşitleme günlüğü',
  openConflict: 'Çakışmayı aç',
  /** "Vazgeç" ve "Sunucudakini koru" ikinci dokunuşla onaylanır ("…: onayla"). */
  confirmSuffix: ': onayla',
  // Çakışma (POS-10a §3)
  conflictLineChanged: /Kalem başka cihazda değişti/,
  conflictClosed: /Adisyon başka cihazda kapandı/,
  conflictLocked: /Adisyonu .+ düzenliyor/,
  conflictTable: /Masa başka cihazda açıldı/,
  applyMine: 'Benim değişikliğimi uygula',
  keepServer: 'Sunucudakini koru',
  moveToNew: /(Kuyruktaki ürünleri )?[Yy]eni adisyona aktar/,
  addToTableTicket: 'Masadaki adisyona ekle',
  takeover: 'Devral',
  discard: 'Vazgeç',
  // Çevrimdışı PIN (§6) — sözleşmede kesin metin yok: anlamı yakalayan desenler
  pinWrong: /PIN hatalı|hatalı PIN|yanlış/i,
  pinNeverHere: /Bu cihazda çevrimdışı giriş için önce internet varken/,
  staffOfflineOk: 'çevrimdışı girebilir',
  staffOfflineNo: 'çevrimdışı giremez',
  // POS-10b: çevrimdışı nakit ödeme
  payCash: 'Nakit ile öde',
  cashDialog: 'Nakit ile ödeme',
  payQueued: /^Ödemeyi al \(kuyruğa\)/,
  paidDialog: 'Ödeme alındı',
  queuedClose: /Kapandı \(kuyrukta\)/,
  changeDue: 'Verilecek para üstü',
  change: 'Para üstü',
  newSale: /^Yeni satış/,
};

const CONN_RE = new RegExp(`(${[TEXT.online, TEXT.weak, TEXT.offline].map(esc).join('|')})`);

export const sel = {
  /** Üst çubuktaki bağlantı göstergesi (role=status, metinli). */
  conn: (page) => page.getByRole('status').filter({ hasText: CONN_RE }).first(),
  /** Göstergeye dokunulacak öğe (düğme ise düğme, değilse göstergenin kendisi). */
  connButton: (page) => page.getByRole('button', { name: /^Bağlantı: / }),
  /** Kalem üzerindeki "Kuyrukta" rozeti (tam metin). */
  queuedBadge: (page) => page.getByText(TEXT.queued, { exact: true }),
  queuedCounter: (page) => page.getByText(TEXT.queuedCount),
  products: (page) => page.getByRole('list', { name: TEXT.products }),
  product: (page, name) => sel.products(page).getByRole('button', { name: new RegExp(`^${esc(name)},`) }),
  /** Kalemin kendisi; dokununca adet, not ve çıkar düğmeleri açılır. */
  lineButton: (page, name) => sel.lines(page).getByRole('button', { name: new RegExp(`^${esc(name)}, `) }),
  qtyPlus: (page, name) => sel.lines(page).getByRole('button', { name: `${name} adedini artır` }),
  qtyMinus: (page, name) => sel.lines(page).getByRole('button', { name: `${name} adedini azalt` }),
  /** Kilit bandındaki "Devral" (salt okunur adisyon). */
  leaseTakeover: (page) => page.getByRole('button', { name: 'Devral', exact: true }),
  lines: (page) => page.getByRole('list', { name: TEXT.lines }),
  line: (page, name) => sel.lines(page).getByRole('listitem').filter({ has: page.getByRole('button', { name: new RegExp(`^${esc(name)}, `) }) }),
  ticketTitle: (page) => page.getByRole('complementary', { name: TEXT.ticketPanel }).getByRole('heading', { level: 2 }),
  table: (page, name) => page.getByRole('button', { name: new RegExp(`^(Salon, )?${esc(name)},`) }),
  quickSale: (page) => page.getByRole('button', { name: TEXT.quickSale }),
  floorTab: (page) => page.getByRole('button', { name: TEXT.tables, exact: true }),
  lockButton: (page) => page.getByRole('button', { name: TEXT.lock }),
  pinPad: (page) => page.getByRole('group', { name: TEXT.pinPad }),
  staffButton: (page, name) => page.getByRole('button', { name: new RegExp(`^${esc(name)}`) }),
  errorScreen: (page) => page.getByRole('main', { name: TEXT.openFailed }),
  unpair: (page) => page.getByRole('button', { name: TEXT.unpair }),
  alert: (page) => page.getByRole('alert'),
  /** Çakışma ekranı (ConflictDialog): "Çakışma: N işlem gönderilemedi" başlıklı diyalog. */
  conflict: (page) => page.getByRole('dialog', { name: /^Çakışma/ }),
  conflictAction: (page, name) => sel.conflict(page).getByRole('button', { name: typeof name === 'string' ? new RegExp(`^${esc(name)}`) : name }),
  /** Çakışma bildirimindeki düğme (OfflineLayer). */
  conflictToast: (page) => page.getByRole('button', { name: TEXT.openConflict }),
  /** Bağlantı paneli (sağ çekmece): eşitleme günlüğü ve "Çakışmaları aç (N)". */
  connPanel: (page) => page.getByRole('region', { name: TEXT.syncLog }),
  panelConflicts: (page) => page.getByRole('button', { name: /^Çakışmaları aç/ }),
  /** Panelin (sağ çekmece) kapat düğmesi; bildirimlerin "Kapat"ı ile karışmasın diye çekmeceyle sınırlı. */
  panelClose: (page) => page.locator('.MuiDrawer-paper').getByRole('button', { name: 'Kapat', exact: true }),
  // POS-10b
  payCash: (page) => page.getByRole('button', { name: TEXT.payCash, exact: true }),
  cashDialog: (page) => page.getByRole('dialog', { name: TEXT.cashDialog }),
  /** Nakit diyaloğundaki hazır tutar düğmeleri ("₺200,00 alındı"). */
  tenderButtons: (page) => sel.cashDialog(page).getByRole('button', { name: /^₺[\d.]+,\d{2} alındı$/ }),
  payQueued: (page) => sel.cashDialog(page).getByRole('button', { name: TEXT.payQueued }),
  paidDialog: (page) => page.getByRole('dialog', { name: TEXT.paidDialog }),
};
