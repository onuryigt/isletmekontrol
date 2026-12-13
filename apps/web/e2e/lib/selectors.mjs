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
  // Çakışma (POS-10a §3)
  conflictLineChanged: /Kalem başka cihazda değişti/,
  conflictClosed: /Adisyon başka cihazda (kapandı|iptal edildi)/,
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
  pinNeverHere: /(bu cihazda|daha önce).*(giriş|çevrimiçi)|çevrimdışı giriş(i)? (yapılamaz|için)/i,
};

const CONN_RE = new RegExp(`(${[TEXT.online, TEXT.weak, TEXT.offline].map(esc).join('|')})`);

export const sel = {
  /** Üst çubuktaki bağlantı göstergesi (role=status, metinli). */
  conn: (page) => page.getByRole('status').filter({ hasText: CONN_RE }).first(),
  /** Göstergeye dokunulacak öğe (düğme ise düğme, değilse göstergenin kendisi). */
  connButton: (page) => page.getByRole('button', { name: CONN_RE }).or(sel.conn(page)).first(),
  /** Kalem üzerindeki "Kuyrukta" rozeti (tam metin). */
  queuedBadge: (page) => page.getByText(TEXT.queued, { exact: true }),
  queuedCounter: (page) => page.getByText(TEXT.queuedCount),
  products: (page) => page.getByRole('list', { name: TEXT.products }),
  product: (page, name) => sel.products(page).getByRole('button', { name: new RegExp(`^${esc(name)},`) }),
  qtyPlus: (page, name) => sel.lines(page).getByRole('button', { name: `${name} adedini artır` }),
  qtyMinus: (page, name) => sel.lines(page).getByRole('button', { name: `${name} adedini azalt` }),
  /** Kilit bandındaki "Devral" (salt okunur adisyon). */
  leaseTakeover: (page) => page.getByRole('button', { name: 'Devral', exact: true }),
  lines: (page) => page.getByRole('list', { name: TEXT.lines }),
  line: (page, name) => sel.lines(page).getByRole('listitem').filter({ hasText: new RegExp(`^${esc(name)}`) }),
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
  /** Çakışma ekranı: diyalog ya da "Çakışma" adlı bölge; içinde §3 seçeneklerinden biri. */
  conflict: (page) =>
    page
      .getByRole('dialog')
      .or(page.getByRole('region', { name: /Çakışma/i }))
      .filter({ has: page.getByRole('button', { name: /Benim değişikliğimi uygula|Sunucudakini koru|adisyona aktar|Masadaki adisyona ekle|Devral|Vazgeç/ }) })
      .first(),
  conflictAction: (page, name) => sel.conflict(page).getByRole('button', { name: typeof name === 'string' ? new RegExp(`^${esc(name)}`) : name }),
  connPanel: (page) => page.getByRole('dialog', { name: new RegExp(TEXT.connPanel) }).or(page.getByRole('region', { name: new RegExp(TEXT.connPanel) })).first(),
};
