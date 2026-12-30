/**
 * Hazır sebeplerin terminalin dilindeki adı. İşletmenin kendi yazdığı sebep
 * olduğu gibi kalır; kayda her zaman listedeki ad gider.
 */
const NAMES: Record<string, string> = {
  'Adres bulunamadı': 'Address not found',
  'Adres hizmet dışında': 'Address outside service area',
  'Kurye bulunamadı': 'No courier available',
  'Ürün tükendi': 'Item sold out',
  'Açık fiyatlı ürün': 'Open-price item',
  'Bozuk / bayat': 'Spoiled / stale',
  Deneme: 'Test',
  Diğer: 'Other',
  'Fiyat hatalı': 'Wrong price',
  'Gecikme telafisi': 'Compensation for delay',
  'Geç geldi': 'Arrived late',
  'Hatalı tahsilat': 'Charged incorrectly',
  'Müşteri ayrıldı': 'Customer left',
  'Müşteri beğenmedi': 'Customer did not like it',
  'Müşteri iade etti': 'Returned by customer',
  'Müşteri itirazı': 'Customer dispute',
  'Müşteri vazgeçti': 'Customer changed their mind',
  'Müşteri yöntemi değiştirdi': 'Customer changed the method',
  'Müşteri şikâyeti': 'Customer complaint',
  Pazarlık: 'Negotiated price',
  Personel: 'Staff',
  'Personel yemeği': 'Staff meal',
  'Sadık müşteri': 'Loyal customer',
  'Sahip / ortak': 'Owner / partner',
  'Yanlış adisyon': 'Wrong ticket',
  'Yanlış giriş': 'Entered by mistake',
  'Yanlış hazırlandı': 'Prepared incorrectly',
  'Yanlış kapatıldı': 'Closed by mistake',
  'Yanlış tutar': 'Wrong amount',
  'Yanlış yöntem': 'Wrong method',
  'Yanlış yöntem seçildi': 'Wrong method selected',
  'Yanlış ürün': 'Wrong item',
  'Yere düştü / döküldü': 'Dropped / spilled',
  'Ödeme düzeltme': 'Payment correction',
  'Ödeme yanlış alındı': 'Payment taken incorrectly',
  'Ödemeden ayrıldı': 'Left without paying',
  'Ürün eklenecek': 'Items to be added',
  'Ürün hatalı': 'Faulty item',
  'Ürün kusurlu': 'Defective item',
  'İkram (müşteri memnuniyeti)': 'Complimentary (customer satisfaction)',
  'İşletme hesabı': 'House account',
  'İşletme ikramı': 'On the house',
  Şikâyet: 'Complaint',
  'Şikâyet telafisi': 'Compensation for complaint',
};
export const REASON_NAMES = NAMES;

export const reasonLabel = (name: string, t: (tr: string, en: string) => string) => (Object.hasOwn(NAMES, name) ? t(name, NAMES[name]) : name);

/** Garson çağrısının adı kayda Türkçe yazılır; ekranda terminalin dilinde görünür. */
export const CALL_NAMES: Record<string, string> = { Garson: 'Waiter', Su: 'Water', Hesap: 'Bill', Diğer: 'Other' };
export const callLabel = (name: string, t: (tr: string, en: string) => string) => Object.hasOwn(CALL_NAMES, name) ? t(name, CALL_NAMES[name]) : name;
