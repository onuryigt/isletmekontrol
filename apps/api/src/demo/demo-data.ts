/**
 * Demo verisinin sabit içeriği: işletme, şubeler, kişiler, menü.
 *
 * Hepsi uydurmadır; gerçek bir kişi ya da işletmeyle ilgisi yoktur. Adresler
 * İzmir'de semt düzeyindedir, e-postalar `.test` alan adındadır (gerçek
 * posta kutusuna gitmez).
 */

export const DEMO_DOMAIN = 'kiyikahve.test';
export const DEMO_OWNER_EMAIL = `demo@${DEMO_DOMAIN}`;
export const DEMO_PASSWORD = 'Demo-Kiyi-2026';
export const DEMO_BUSINESS = 'Kıyı Kahve & Mutfak';
export const DEMO_OWNER_NAME = 'Selin Kaya';
export const DEMO_OWNER_PHONE = '05000000001';

/** Şubenin hesaplamada kullanılan yerel saat farkı (İstanbul, yaz saati yok). */
export const TZ_OFFSET_MIN = 180;

export interface DemoBranch {
  key: 'alsancak' | 'bornova' | 'karsiyaka';
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  /** Ortalama günlük fiş sayısı (hafta içi, ölçeksiz). */
  receipts: number;
}

export const BRANCHES: DemoBranch[] = [
  { key: 'alsancak', name: 'Alsancak', address: 'Kıbrıs Şehitleri Cd., Alsancak, Konak / İzmir', latitude: 38.4371, longitude: 27.1428, receipts: 185 },
  { key: 'bornova', name: 'Bornova', address: 'Küçükpark, Bornova / İzmir', latitude: 38.4626, longitude: 27.2166, receipts: 140 },
  { key: 'karsiyaka', name: 'Karşıyaka', address: 'Karşıyaka Çarşı, Karşıyaka / İzmir', latitude: 38.4569, longitude: 27.1126, receipts: 160 },
];

/** Pozisyon: hazır rol şablonu ya da işletmenin kendi tanımladığı rol. */
export type Position = 'BRANCH_MANAGER' | 'SHIFT_LEAD' | 'Barista' | 'Garson' | 'Mutfak' | 'Kasiyer';

export const CUSTOM_POSITIONS = ['Barista', 'Garson', 'Mutfak', 'Kasiyer'] as const;

export interface DemoPerson {
  name: string;
  branch: DemoBranch['key'];
  position: Position;
  /** Aylık brüt (TL) ya da saatlik ücret. */
  pay: { type: 'MONTHLY'; amount: number } | { type: 'HOURLY'; amount: number };
  /** Kasada görünen garson kodu (yalnızca satış yapanlar). */
  posCode?: string;
}

/** Her şubede sıra aynı: müdür, vardiya sorumlusu, barista, garson, mutfak, kasiyer. */
export const PEOPLE: DemoPerson[] = [
  { name: 'Mert Yılmaz', branch: 'alsancak', position: 'BRANCH_MANAGER', pay: { type: 'MONTHLY', amount: 48000 } },
  { name: 'Ece Demir', branch: 'alsancak', position: 'SHIFT_LEAD', pay: { type: 'MONTHLY', amount: 36000 }, posCode: 'A02' },
  { name: 'Can Şahin', branch: 'alsancak', position: 'Barista', pay: { type: 'HOURLY', amount: 130 }, posCode: 'A03' },
  { name: 'Zeynep Aydın', branch: 'alsancak', position: 'Garson', pay: { type: 'HOURLY', amount: 120 }, posCode: 'A04' },
  { name: 'Burak Çelik', branch: 'alsancak', position: 'Mutfak', pay: { type: 'HOURLY', amount: 140 } },
  { name: 'Elif Koç', branch: 'alsancak', position: 'Kasiyer', pay: { type: 'HOURLY', amount: 120 }, posCode: 'A06' },

  { name: 'Emre Kurt', branch: 'bornova', position: 'BRANCH_MANAGER', pay: { type: 'MONTHLY', amount: 46000 } },
  { name: 'Deniz Öztürk', branch: 'bornova', position: 'SHIFT_LEAD', pay: { type: 'MONTHLY', amount: 35000 }, posCode: 'B02' },
  { name: 'Ayşe Arslan', branch: 'bornova', position: 'Barista', pay: { type: 'HOURLY', amount: 128 }, posCode: 'B03' },
  { name: 'Kaan Doğan', branch: 'bornova', position: 'Garson', pay: { type: 'HOURLY', amount: 118 }, posCode: 'B04' },
  { name: 'Selin Yıldız', branch: 'bornova', position: 'Mutfak', pay: { type: 'HOURLY', amount: 138 } },
  { name: 'Oğuz Aslan', branch: 'bornova', position: 'Kasiyer', pay: { type: 'HOURLY', amount: 118 }, posCode: 'B06' },

  { name: 'Hakan Polat', branch: 'karsiyaka', position: 'BRANCH_MANAGER', pay: { type: 'MONTHLY', amount: 46000 } },
  { name: 'Gizem Erdoğan', branch: 'karsiyaka', position: 'SHIFT_LEAD', pay: { type: 'MONTHLY', amount: 35000 }, posCode: 'K02' },
  { name: 'Berk Kılıç', branch: 'karsiyaka', position: 'Barista', pay: { type: 'HOURLY', amount: 128 }, posCode: 'K03' },
  { name: 'Merve Özkan', branch: 'karsiyaka', position: 'Garson', pay: { type: 'HOURLY', amount: 118 }, posCode: 'K04' },
  { name: 'Tolga Acar', branch: 'karsiyaka', position: 'Mutfak', pay: { type: 'HOURLY', amount: 138 } },
  { name: 'İrem Şimşek', branch: 'karsiyaka', position: 'Kasiyer', pay: { type: 'HOURLY', amount: 118 }, posCode: 'K06' },
];

/** İşletme genelinde çalışan yönetici (vardiyası yok). */
export const BUSINESS_MANAGER = { name: 'Cem Taşkın', pay: { type: 'MONTHLY' as const, amount: 62000 } };

export interface MenuItem {
  code: string;
  name: string;
  category: string;
  price: number;
  /** KDV yüzde. */
  tax: number;
  /** Seçilme ağırlığı. */
  weight: number;
  /** Satıldığı saatler [başlangıç, bitiş) yerel saat. */
  hours?: [number, number];
}

export const MENU: MenuItem[] = [
  { code: 'SI01', name: 'Türk Kahvesi', category: 'Sıcak İçecekler', price: 85, tax: 10, weight: 8 },
  { code: 'SI02', name: 'Latte', category: 'Sıcak İçecekler', price: 135, tax: 10, weight: 10 },
  { code: 'SI03', name: 'Cappuccino', category: 'Sıcak İçecekler', price: 130, tax: 10, weight: 7 },
  { code: 'SI04', name: 'Filtre Kahve', category: 'Sıcak İçecekler', price: 110, tax: 10, weight: 6 },
  { code: 'SI05', name: 'Americano', category: 'Sıcak İçecekler', price: 120, tax: 10, weight: 5 },
  { code: 'SI06', name: 'Çay', category: 'Sıcak İçecekler', price: 35, tax: 10, weight: 12 },
  { code: 'SO01', name: 'Buzlu Latte', category: 'Soğuk İçecekler', price: 145, tax: 10, weight: 6 },
  { code: 'SO02', name: 'Ev Yapımı Limonata', category: 'Soğuk İçecekler', price: 110, tax: 10, weight: 4 },
  { code: 'SO03', name: 'Taze Portakal Suyu', category: 'Soğuk İçecekler', price: 125, tax: 10, weight: 3 },
  { code: 'KH01', name: 'Serpme Kahvaltı (2 kişilik)', category: 'Kahvaltı', price: 890, tax: 10, weight: 3, hours: [8, 14] },
  { code: 'KH02', name: 'Menemen', category: 'Kahvaltı', price: 240, tax: 10, weight: 4, hours: [8, 15] },
  { code: 'KH03', name: 'Avokadolu Tost', category: 'Kahvaltı', price: 265, tax: 10, weight: 3, hours: [8, 17] },
  { code: 'AY01', name: 'Tavuklu Sezar Salata', category: 'Ana Yemek', price: 345, tax: 10, weight: 3, hours: [11, 23] },
  { code: 'AY02', name: 'Izgara Köfte', category: 'Ana Yemek', price: 420, tax: 10, weight: 3, hours: [11, 23] },
  { code: 'AY03', name: 'Fettuccine Alfredo', category: 'Ana Yemek', price: 380, tax: 10, weight: 2, hours: [11, 23] },
  { code: 'TT01', name: 'Cheesecake', category: 'Tatlı', price: 210, tax: 10, weight: 5 },
  { code: 'TT02', name: 'San Sebastian', category: 'Tatlı', price: 230, tax: 10, weight: 4 },
  { code: 'TT03', name: 'Brownie', category: 'Tatlı', price: 165, tax: 10, weight: 3 },
  { code: 'FR01', name: 'Kruvasan', category: 'Fırın', price: 95, tax: 10, weight: 5, hours: [8, 18] },
  { code: 'PR01', name: 'Paket Kahve 250 g', category: 'Perakende', price: 420, tax: 20, weight: 1 },
];

export const CATEGORIES = [...new Set(MENU.map((m) => m.category))];

/** Gün içi fiş yoğunluğu, 08:00'den 22:00'ye saat başına ağırlık. */
export const HOUR_WEIGHTS = [6, 9, 8, 6, 9, 10, 7, 5, 5, 6, 8, 9, 8, 6, 3];

/** Haftanın günü çarpanı (getUTCDay sırası: pazar = 0). */
export const WEEKDAY_FACTOR = [1.25, 0.85, 0.9, 0.95, 1.0, 1.15, 1.35];

/** Kasadaki ödeme adları: eşleme ekranında gerçekçi görünsün. Satış ekranının hazır yöntemleriyle aynı yazılır. */
export const PAYMENT_LABELS = { cash: 'Nakit', card: 'Kredi kartı', meal: 'Multinet' };
